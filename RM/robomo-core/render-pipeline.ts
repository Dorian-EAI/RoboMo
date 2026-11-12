// RoboMo 三层渲染流水线 - 从 Poseforge pipeline.ts 改造而来
// 核心复用：Job 持久化 + 成本估算 + 断点续传 + 三层架构
// 改造：角色生成 → 机器人渲染，增加 Flux/Kling 支持

import type { JointState } from "./joint-engine";
import type { RobotTimeline, RobotSegmentInfo } from "./robot-timeline";
import { segmentKey } from "./robot-timeline";

// ============== 类型定义 ==============

/** 渲染任务类型 */
export type RenderJobKind =
  | "keyframeEnhance"   // 关键帧 AI 画质增强（第二层）
  | "videoInterpolate"  // 视频插值（第三层）
  | "sceneGenerate"     // 场景生成
  | "meshTexture";      // 模型材质生成

/** 任务状态 */
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

/** 渲染任务记录 - 类似 Poseforge 的 JobRow */
export interface RenderJob {
  id: string;
  kind: RenderJobKind;
  status: JobStatus;
  robotId: string;
  inputsHash: string;         // 输入哈希（用于缓存去重）
  outputAssetId?: string;     // 输出资产 ID
  providerTaskId?: string;    // 第三方任务 ID（用于断点续传）
  provider?: string;          // 使用的服务商（gemini/kling/flux）
  model?: string;             // 使用的模型
  error?: string;
  progress?: number;          // 0-100
  costEstimate?: number;      // 预估成本（USD）
  costActual?: number;        // 实际成本
  attempts: number;
  meta?: string;              // JSON 元数据（用于恢复任务）
  createdAt: number;
  updatedAt: number;
}

/** 三层渲染配置 */
export interface RenderConfig {
  // 第一层：WebGL 实时预览
  layer1: {
    width: number;
    height: number;
    quality: "low" | "medium" | "high";
  };
  // 第二层：关键帧 AI 增强
  layer2: {
    enabled: boolean;
    provider: "gemini" | "flux" | "kling";
    model: string;
    width: number;
    height: number;
    prompt: string;
  };
  // 第三层：AI 视频插值
  layer3: {
    enabled: boolean;
    provider: "veo" | "kling" | "runway";
    model: string;
    fps: number;
    fastMode: boolean;
  };
}

// ============== 默认配置 ==============

export const DEFAULT_RENDER_CONFIG: RenderConfig = {
  layer1: {
    width: 1280,
    height: 720,
    quality: "medium",
  },
  layer2: {
    enabled: true,
    provider: "gemini",
    model: "gemini-2.5-flash-image",
    width: 1920,
    height: 1080,
    prompt: "",
  },
  layer3: {
    enabled: true,
    provider: "veo",
    model: "veo-3",
    fps: 30,
    fastMode: false,
  },
};

// ============== Prompt 模板 ==============
// 从 Poseforge 的 PROMPTS 改造：角色描述 → 机器人描述

export const ROBOT_PROMPTS = {
  // 关键帧画质增强 prompt
  enhanceKeyframe: (robotName: string, extraPrompt = "") =>
    `Enhance this 3D render of a ${robotName} industrial robot into a photorealistic product shot. ` +
    `Keep the EXACT robot pose, proportions, and structure — only improve materials, lighting, and background. ` +
    `Studio lighting, clean modern background, high-end product photography style. ` +
    `The robot must look identical in structure and pose. ` +
    `${extraPrompt}`,

  // 视频插值 prompt
  videoInterpolate: (robotName: string, action = "") =>
    `A ${robotName} industrial robot performing a smooth motion. ` +
    `${action ? `Action: ${action}. ` : ""}` +
    `Maintain consistent robot identity, proportions, and structure throughout the video. ` +
    `Smooth motion, cinematic quality, studio lighting.`,

  // 场景生成 prompt
  sceneGenerate: (robotName: string, scene: string) =>
    `A photorealistic scene featuring a ${robotName} industrial robot. ` +
    `Scene: ${scene}. ` +
    `The robot maintains its exact design, colors, and proportions. ` +
    `Cinematic lighting, high quality render.`,
};

// ============== 成本估算 ==============
// 复用 Poseforge 的 COST_HINTS 思路

export const COST_ESTIMATES: Record<string, number | null> = {
  keyframeEnhance_gemini: 0.04,      // Gemini nano-banana 图像生成
  keyframeEnhance_flux: 0.02,         // Flux 图像生成（估算）
  keyframeEnhance_kling: 0.03,        // Kling 图像生成（估算）
  videoInterpolate_veo: 2.0,          // Veo 视频（$1-3 中间值）
  videoInterpolate_kling: 1.5,        // Kling 视频（估算）
  videoInterpolate_runway: 2.5,       // Runway 视频（估算）
  meshTexture_meshy: null,            // Meshy 按点数计费
};

/**
 * 估算完整时间线的渲染成本
 */
export function estimateTimelineCost(
  timeline: RobotTimeline,
  config: RenderConfig,
): { total: number; breakdown: Record<string, number> } {
  const breakdown: Record<string, number> = {};
  let total = 0;

  const keyframeCount = timeline.keyframes.length;
  const segmentCount = Math.max(0, keyframeCount - 1);

  // 第二层：关键帧增强
  if (config.layer2.enabled && keyframeCount > 0) {
    const key = `keyframeEnhance_${config.layer2.provider}`;
    const cost = (COST_ESTIMATES[key] ?? 0.04) * keyframeCount;
    breakdown[key] = cost;
    total += cost;
  }

  // 第三层：视频插值
  if (config.layer3.enabled && segmentCount > 0) {
    const key = `videoInterpolate_${config.layer3.provider}`;
    const cost = (COST_ESTIMATES[key] ?? 2.0) * segmentCount;
    breakdown[key] = cost;
    total += cost;
  }

  return { total, breakdown };
}

// ============== 缓存哈希 ==============
// 复用 Poseforge 的 inputsHash 思路：相同输入返回缓存结果

/**
 * 计算关键帧增强的输入哈希
 * 用于缓存去重
 */
export async function hashKeyframeInputs(
  renderDataUri: string,
  refImageUri: string | null,
  prompt: string,
  model: string,
): Promise<string> {
  const data = JSON.stringify({
    render: renderDataUri.slice(0, 1000), // 只取前 1000 字符参与哈希（base64 太长）
    ref: refImageUri?.slice(0, 1000) ?? null,
    prompt,
    model,
  });
  const buffer = new TextEncoder().encode(data);
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ============== 三层渲染主流程 ==============

/**
 * 第一层渲染：WebGL 离屏渲染
 * 这一层在前端 Three.js 场景中完成
 * 输入：关节状态 + 相机状态
 * 输出：rendered data URI
 */
export type Layer1Renderer = (
  jointState: JointState,
  cameraState: { position: [number, number, number]; target: [number, number, number] },
  width: number,
  height: number,
) => Promise<string>; // 返回 data URL

/**
 * 第二层渲染：AI 关键帧增强
 * 复用 Poseforge 的 geminiGenerateImage 模式
 */
export interface Layer2Options {
  apiKey: string;
  provider: "gemini" | "flux" | "kling";
  model: string;
  prompt: string;
  renderImage: string;    // WebGL 渲染图（data URI）
  refImage?: string;      // 参考图（机器人原始图）
  width: number;
  height: number;
  onProgress?: (progress: number) => void;
}

/**
 * 第三层渲染：AI 视频插值
 * 复用 Poseforge 的 Veo 模式：首尾帧锚定
 */
export interface Layer3Options {
  apiKey: string;
  provider: "veo" | "kling" | "runway";
  model: string;
  prompt: string;
  firstFrame: string;     // 起始帧（data URI）
  lastFrame: string;      // 结束帧（data URI）
  fps: number;
  fastMode: boolean;
  onProgress?: (progress: number) => void;
}

// ============== 完整流水线执行 ==============

/**
 * 执行单条时间线的完整三层渲染
 *
 * 流程：
 * 1. 对每个关键帧：Layer 1 (WebGL) → Layer 2 (AI 增强)
 * 2. 对每两个关键帧：Layer 3 (AI 视频插值)
 * 3. ffmpeg.wasm 拼接所有片段
 *
 * 复用 Poseforge 的 pipeline 执行模式
 */
export async function renderTimeline(
  timeline: RobotTimeline,
  config: RenderConfig,
  options: {
    layer1Renderer: Layer1Renderer;
    layer2Enhancer?: (opts: Layer2Options) => Promise<string>;
    layer3Interpolator?: (opts: Layer3Options) => Promise<Blob>;
    videoStitcher?: (clips: Blob[]) => Promise<Blob>;
    refImage?: string;
    robotName: string;
    onProgress?: (phase: string, detail: string, fraction: number) => void;
    shouldCancel?: () => boolean;
  },
): Promise<Blob> {
  const {
    layer1Renderer,
    layer2Enhancer,
    layer3Interpolator,
    videoStitcher,
    refImage,
    robotName,
    onProgress,
    shouldCancel,
  } = options;

  const keyframes = timeline.keyframes;
  if (keyframes.length === 0) throw new Error("时间线上没有关键帧");

  // ===== Step 1: 渲染所有关键帧 =====
  const enhancedFrames: string[] = [];

  for (let i = 0; i < keyframes.length; i++) {
    if (shouldCancel?.()) throw new Error("已取消");

    const kf = keyframes[i];
    onProgress?.("keyframes", `渲染关键帧 ${i + 1}/${keyframes.length}`, i / keyframes.length);

    // Layer 1: WebGL 渲染
    const glRender = await layer1Renderer(
      kf.jointState,
      kf.cameraState,
      config.layer1.width,
      config.layer1.height,
    );

    // Layer 2: AI 增强（如果启用且有增强器）
    if (config.layer2.enabled && layer2Enhancer) {
      const enhanced = await layer2Enhancer({
        apiKey: "", // 实际使用时从设置中获取
        provider: config.layer2.provider as "gemini",
        model: config.layer2.model,
        prompt: ROBOT_PROMPTS.enhanceKeyframe(robotName, config.layer2.prompt),
        renderImage: glRender,
        refImage,
        width: config.layer2.width,
        height: config.layer2.height,
        onProgress: (p) => onProgress?.(`keyframe_${i}`, `AI 增强中`, (i + p / 100) / keyframes.length),
      });
      enhancedFrames.push(enhanced);
    } else {
      enhancedFrames.push(glRender);
    }
  }

  // ===== Step 2: 生成视频片段 =====
  const videoClips: Blob[] = [];

  if (config.layer3.enabled && layer3Interpolator && keyframes.length >= 2) {
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (shouldCancel?.()) throw new Error("已取消");

      onProgress?.(
        "segments",
        `生成视频片段 ${i + 1}/${keyframes.length - 1}`,
        (keyframes.length + i) / (keyframes.length * 2 - 1),
      );

      const clip = await layer3Interpolator({
        apiKey: "",
        provider: config.layer3.provider as "veo",
        model: config.layer3.model,
        prompt: ROBOT_PROMPTS.videoInterpolate(robotName),
        firstFrame: enhancedFrames[i],
        lastFrame: enhancedFrames[i + 1],
        fps: config.layer3.fps,
        fastMode: config.layer3.fastMode,
        onProgress: (p) =>
          onProgress?.(
            `segment_${i}`,
            `视频插值中`,
            (keyframes.length + i + p / 100) / (keyframes.length * 2 - 1),
          ),
      });
      videoClips.push(clip);
    }
  }

  // ===== Step 3: 拼接视频 =====
  onProgress?.("stitching", "拼接视频片段", 0.95);

  if (videoStitcher && videoClips.length > 0) {
    const finalVideo = await videoStitcher(videoClips);
    onProgress?.("done", "完成", 1.0);
    return finalVideo;
  }

  // 如果没有视频片段，返回空 Blob（实际项目中应该有错误处理）
  onProgress?.("done", "完成（只有关键帧）", 1.0);
  return new Blob();
}

// ============== 任务恢复 ==============
// 复用 Poseforge 的 resumePendingJobs 逻辑

/**
 * 恢复挂起的渲染任务（刷新页面后）
 * 类似 Poseforge 的 resumePendingJobs
 */
export async function resumeRenderJobs(
  jobs: RenderJob[],
  handlers: Partial<Record<RenderJobKind, (job: RenderJob) => Promise<void>>>,
): Promise<void> {
  const pending = jobs.filter((j) =>
    ["queued", "running"].includes(j.status) && j.providerTaskId,
  );

  for (const job of pending) {
    const handler = handlers[job.kind];
    if (handler) {
      try {
        await handler(job);
      } catch {
        // 恢复失败，标记为失败
        job.status = "failed";
        job.error = "恢复失败";
      }
    }
  }
}

// ============== 质量检查 ==============
// 对应 PRD FR-09：双重质检

export interface QualityCheckResult {
  passed: boolean;
  issues: Array<{
    level: "error" | "warning" | "info";
    code: string;
    message: string;
  }>;
}

/**
 * 数值质检（关节限位、速度等）
 * 对应 PRD 中的"数值模块按版本化容差检查限位、阻断级穿透、速度、出框"
 */
export function numericalQualityCheck(
  timeline: RobotTimeline,
  jointLimits: Record<string, { lower: number; upper: number; maxVelocity?: number }>,
): QualityCheckResult {
  const issues: QualityCheckResult["issues"] = [];

  // 检查关键帧关节限位
  for (const kf of timeline.keyframes) {
    for (const [joint, value] of Object.entries(kf.jointState)) {
      const limit = jointLimits[joint];
      if (!limit) continue;
      if (value < limit.lower || value > limit.upper) {
        issues.push({
          level: "error",
          code: "JOINT_LIMIT_VIOLATION",
          message: `关键帧 ${kf.time.toFixed(1)}s: 关节 ${joint} 超出限位 (${value.toFixed(1)}°，范围 ${limit.lower}°~${limit.upper}°)`,
        });
      }
    }
  }

  // 检查关节速度
  for (let i = 0; i < timeline.keyframes.length - 1; i++) {
    const a = timeline.keyframes[i];
    const b = timeline.keyframes[i + 1];
    const dt = b.time - a.time;
    if (dt <= 0) continue;

    for (const [joint, valueA] of Object.entries(a.jointState)) {
      const valueB = b.jointState[joint as keyof typeof b.jointState] ?? valueA;
      const velocity = Math.abs((valueB - valueA) / dt);
      const maxVel = jointLimits[joint]?.maxVelocity;
      if (maxVel && velocity > maxVel) {
        issues.push({
          level: "warning",
          code: "JOINT_VELOCITY_WARNING",
          message: `片段 ${a.time.toFixed(1)}s-${b.time.toFixed(1)}s: 关节 ${joint} 速度 ${velocity.toFixed(1)}°/s 超过建议值 ${maxVel}°/s`,
        });
      }
    }
  }

  return {
    passed: issues.filter((i) => i.level === "error").length === 0,
    issues,
  };
}
