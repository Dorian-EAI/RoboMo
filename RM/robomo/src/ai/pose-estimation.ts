// ===== 姿态估计 (Pose Estimation) =====
// Beta 版本：模拟姿态估计，将图片映射为机器人关节角度
// 正式版将接入视觉模型 + IK 求解

import type { RobotConfig } from '../store';

export interface PoseEstimateResult {
  success: boolean;
  jointAngles: Record<string, number>; // 角度制
  confidence: number; // 0-1
  landmarks?: Array<{
    x: number;
    y: number;
    z?: number;
    visibility: number;
  }>;
  error?: string;
}

export interface PoseEstimateOptions {
  robotType?: string;
  algorithm?: 'ik-solver' | 'template-match' | 'ai-model';
}

/**
 * Beta 版姿态估计：根据图片特征点模拟关节角度
 * 实际生产中应接入视觉模型（如 MediaPipe + IK）
 */
export async function estimatePoseFromImage(
  imageFile: File,
  robot: RobotConfig,
  options: PoseEstimateOptions = { algorithm: 'template-match' },
): Promise<PoseEstimateResult> {
  // 模拟处理延迟
  await new Promise(resolve => setTimeout(resolve, 1500 + Math.random() * 1000));

  try {
    // 从图片获取基础数据（实际会用视觉模型）
    const imgData = await analyzeImage(imageFile);

    // 根据机器人类型和图片特征计算关节角度
    const jointAngles = computeJointAngles(imgData, robot);

    return {
      success: true,
      jointAngles,
      confidence: 0.75 + Math.random() * 0.2,
      landmarks: generateMockLandmarks(robot),
    };
  } catch (err) {
    return {
      success: false,
      jointAngles: {},
      confidence: 0,
      error: (err as Error).message,
    };
  }
}

async function analyzeImage(file: File): Promise<{
  brightness: number;
  aspectRatio: number;
  dominantColor: string;
  edgeDensity: number;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('无法创建画布'));
        return;
      }

      const w = 64;
      const h = 64;
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);

      try {
        const data = ctx.getImageData(0, 0, w, h).data;
        let totalBrightness = 0;
        let rSum = 0, gSum = 0, bSum = 0;
        let edgeCount = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
          totalBrightness += brightness;
          rSum += r;
          gSum += g;
          bSum += b;

          // 简单边缘检测：与右侧像素对比
          const x = (i / 4) % w;
          if (x < w - 1) {
            const nextBrightness = 0.299 * data[i + 4] + 0.587 * data[i + 5] + 0.114 * data[i + 6];
            if (Math.abs(brightness - nextBrightness) > 30) edgeCount++;
          }
        }

        const pixelCount = w * h;
        const avgBrightness = totalBrightness / pixelCount;
        const dominantColor = `rgb(${Math.round(rSum / pixelCount)}, ${Math.round(gSum / pixelCount)}, ${Math.round(bSum / pixelCount)})`;
        const edgeDensity = edgeCount / pixelCount;

        resolve({
          brightness: avgBrightness / 255,
          aspectRatio: img.width / img.height,
          dominantColor,
          edgeDensity,
        });
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = URL.createObjectURL(file);
  });
}

function computeJointAngles(
  imgData: { brightness: number; aspectRatio: number; edgeDensity: number },
  robot: RobotConfig,
): Record<string, number> {
  const angles: Record<string, number> = {};

  // 根据图片特征生成"看起来合理"的关节角度
  // Beta 版：基于图片亮度和边缘密度做伪随机映射
  const seed = imgData.brightness * 1000 + imgData.edgeDensity * 500;

  for (let i = 0; i < robot.joints.length; i++) {
    const joint = robot.joints[i];
    const range = joint.upper - joint.lower;

    // 用图片特征作为种子生成角度
    const t = ((seed * (i + 1) * 0.618) % 100) / 100;
    const angle = joint.lower + t * range * 0.8 + range * 0.1; // 限制在 10%-90% 范围内

    angles[joint.key] = Math.round(angle * 10) / 10;
  }

  return angles;
}

function generateMockLandmarks(robot: RobotConfig) {
  const count = Math.min(robot.joints.length + 2, 10);
  return Array.from({ length: count }, (_, i) => ({
    x: 0.2 + (i / count) * 0.6 + (Math.random() - 0.5) * 0.1,
    y: 0.3 + Math.sin(i * 0.8) * 0.3 + (Math.random() - 0.5) * 0.1,
    z: Math.random() * 0.5,
    visibility: 0.7 + Math.random() * 0.3,
  }));
}
