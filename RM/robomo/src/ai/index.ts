// ===== RoboMo AI SDK Entry =====
// createRoboMoAI() — 统一入口

import { imageAI } from './domains/image';
import { videoAI } from './domains/video';
import { modelAI } from './domains/model3d';
import { embeddingAI } from './domains/embedding';
import { retrievalAI } from './domains/retrieval';
import { visionInferAI } from './domains/vision-infer';
import type { AIJob } from './types';
import type {
  ImageEnhanceOptions,
  ImageEnhanceResult,
  ImageStyleOptions,
  VideoInterpolateOptions,
  VideoInterpolateResult,
  VideoBatchOptions,
  VideoBatchResult,
  ImageEmbeddingOptions,
  TextEmbeddingOptions,
  VideoEmbeddingOptions,
  EmbeddingResult,
  VectorSearchOptions,
  VectorSearchResult,
  BuildIndexOptions,
  BuildIndexResult,
  ActionSearchOptions,
  ActionSearchResult,
  AssetSearchOptions,
  AssetSearchResult,
  TemplateRecommendOptions,
  TemplateRecommendResult,
  MaterialInferOptions,
  MaterialInferResult,
  RoleInferOptions,
  RoleInferResult,
} from './types';
import type { TextTo3DOptions, TextTo3DResult } from './domains/model3d';

export interface RoboMoAIConfig {
  apiKey?: string;
  baseUrl?: string;
  useMock?: boolean;
}

export interface RoboMoAI {
  image: {
    enhance: (options: ImageEnhanceOptions) => AIJob<ImageEnhanceResult>;
    style: (options: ImageStyleOptions) => AIJob<ImageEnhanceResult>;
  };
  video: {
    interpolate: (options: VideoInterpolateOptions) => AIJob<VideoInterpolateResult>;
    batchInterpolate: (options: VideoBatchOptions) => Promise<VideoBatchResult>;
  };
  model: {
    /** 文字生成 3D 模型（Meshy，无 Key 自动降级为程序化模拟） */
    textTo3D: (options: TextTo3DOptions) => AIJob<TextTo3DResult>;
    /** 按持久任务 ID 恢复同一 Meshy operation，不重复创建 */
    resumeTextTo3D: (taskId: string, options: TextTo3DOptions) => Promise<AIJob<TextTo3DResult>>;
    /** 人工确认 provider operation 后解除 create-unknown */
    recoverTextTo3DOperation: (taskId: string, operationId: string) => Promise<void>;
  };
  embedding: {
    /** 图像 → 特征向量（DINOv2/CLIP） */
    image: (options: ImageEmbeddingOptions) => Promise<EmbeddingResult>;
    /** 文本 → 特征向量（CLIP/E5） */
    text: (options: TextEmbeddingOptions) => Promise<EmbeddingResult>;
    /** 视频帧 → 时序特征向量（V-JEPA/DINOv2） */
    video: (options: VideoEmbeddingOptions) => Promise<EmbeddingResult>;
  };
  retrieval: {
    /** 向量相似度 Top-K 检索 */
    search: (options: VectorSearchOptions) => Promise<VectorSearchResult>;
    /** 构建/更新向量索引 */
    buildIndex: (options: BuildIndexOptions) => Promise<BuildIndexResult>;
    /** 动作库语义检索 */
    searchActions: (options: ActionSearchOptions) => Promise<ActionSearchResult>;
    /** 3D 资产语义检索 */
    searchAssets: (options: AssetSearchOptions) => Promise<AssetSearchResult>;
    /** 宣发模板智能推荐 */
    recommendTemplates: (options: TemplateRecommendOptions) => Promise<TemplateRecommendResult>;
  };
  visionInfer: {
    /** 视觉推断物体材料类别 */
    material: (options: MaterialInferOptions) => Promise<MaterialInferResult>;
    /** 视觉推断物体功能角色 */
    role: (options: RoleInferOptions) => Promise<RoleInferResult>;
  };
}

export function createRoboMoAI(config: RoboMoAIConfig = {}): RoboMoAI {
  const useMock = config.useMock ?? true; // 默认使用模拟版

  if (useMock) {
    return {
      image: imageAI,
      video: videoAI,
      model: modelAI,
      embedding: embeddingAI,
      retrieval: retrievalAI,
      visionInfer: visionInferAI,
    };
  }

  // Real API client (placeholder for future implementation)
  return {
    image: imageAI,
    video: videoAI,
    model: modelAI,
    embedding: embeddingAI,
    retrieval: retrievalAI,
    visionInfer: visionInferAI,
  };
}

// Default instance
export const robomoAI = createRoboMoAI({ useMock: true });

// Re-export types
export * from './types';
export type { TextTo3DOptions, TextTo3DResult } from './domains/model3d';
export { MESHY_API_KEY_STORAGE } from './domains/model3d';
