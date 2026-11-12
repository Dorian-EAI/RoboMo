// ===== Embedding Domain — 语义编码器 =====
// RoboMo v6.1 隐空间基建 V1
// 支持 DINOv2 / CLIP / V-JEPA 等模型的图像/文本/视频特征提取
// 当前为 mock 实现，后续接入真实模型

import type {
  ImageEmbeddingOptions,
  TextEmbeddingOptions,
  VideoEmbeddingOptions,
  EmbeddingResult,
  EmbeddingModel,
} from '../types';

// 模型维度配置
const MODEL_DIMENSIONS: Record<EmbeddingModel, number> = {
  'dinov2-vitb14': 768,
  'dinov2-vitl14': 1024,
  'clip-vitb32': 512,
  'clip-vitl14': 768,
  'vjepa-2': 768,
  'multilingual-e5': 1024,
};

// 生成确定性的伪随机向量（用于 mock，保证相同输入得到相同输出）
function generateDeterministicVector(seed: string, dimension: number): Float32Array {
  const vector = new Float32Array(dimension);
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i);
    hash |= 0;
  }

  // 使用简单的伪随机生成器
  let state = Math.abs(hash) || 1;
  for (let i = 0; i < dimension; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    vector[i] = (state / 0x7fffffff) * 2 - 1; // [-1, 1]
  }

  // L2 归一化
  let norm = 0;
  for (let i = 0; i < dimension; i++) {
    norm += vector[i] * vector[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimension; i++) {
      vector[i] /= norm;
    }
  }

  return vector;
}

// 从 image Blob/dataURL 生成种子字符串
function getImageSeed(image: Blob | string): string {
  if (typeof image === 'string') {
    // dataURL 或 URL，取前 200 个字符作为种子
    return image.substring(0, 200);
  }
  // Blob，用 size + type 作为粗略种子
  return `blob_${image.size}_${image.type}`;
}

/**
 * 图像语义编码
 * 将图像编码为归一化特征向量
 */
export async function embedImage(options: ImageEmbeddingOptions): Promise<EmbeddingResult> {
  const startTime = performance.now();
  const model = options.model ?? 'dinov2-vitb14';
  const dimension = MODEL_DIMENSIONS[model];
  const normalize = options.normalize ?? true;

  // Mock: 生成确定性伪随机向量
  const seed = `img_${model}_${getImageSeed(options.image)}`;
  let vector = generateDeterministicVector(seed, dimension);

  // 已在生成时归一化，这里保留开关接口
  if (!normalize) {
    // 反归一化（乘以一个固定尺度）
    const scale = 10;
    for (let i = 0; i < vector.length; i++) {
      vector[i] *= scale;
    }
  }

  // 模拟计算延迟（10-50ms）
  await new Promise(r => setTimeout(r, 10 + Math.random() * 40));

  return {
    vector,
    dimension,
    model,
    modelVersion: 'mock-v1.0',
    extractionTimeMs: performance.now() - startTime,
    creditsUsed: 0, // 本地模型不消耗学分
  };
}

/**
 * 文本语义编码
 * 将文本编码为归一化特征向量（与图像空间对齐，用 CLIP 或文本专用模型）
 */
export async function embedText(options: TextEmbeddingOptions): Promise<EmbeddingResult> {
  const startTime = performance.now();
  const model = options.model ?? 'clip-vitb32';
  const dimension = MODEL_DIMENSIONS[model];
  const normalize = options.normalize ?? true;

  // Mock: 基于文本内容生成确定性向量
  const seed = `txt_${model}_${options.text}`;
  let vector = generateDeterministicVector(seed, dimension);

  if (!normalize) {
    const scale = 10;
    for (let i = 0; i < vector.length; i++) {
      vector[i] *= scale;
    }
  }

  // 模拟计算延迟（5-20ms）
  await new Promise(r => setTimeout(r, 5 + Math.random() * 15));

  return {
    vector,
    dimension,
    model,
    modelVersion: 'mock-v1.0',
    extractionTimeMs: performance.now() - startTime,
    creditsUsed: 0,
  };
}

/**
 * 视频语义编码
 * 将多帧视频编码为时序特征向量
 */
export async function embedVideo(options: VideoEmbeddingOptions): Promise<EmbeddingResult> {
  const startTime = performance.now();
  const model = options.model ?? 'dinov2-vitb14';
  const dimension = MODEL_DIMENSIONS[model];
  const pooling = options.pooling ?? 'mean';

  // Mock: 对每帧编码后池化
  const frameVectors: Float32Array[] = [];
  for (const frame of options.frames) {
    const seed = `vid_${model}_${getImageSeed(frame)}`;
    frameVectors.push(generateDeterministicVector(seed, dimension));
  }

  let vector: Float32Array;
  if (pooling === 'mean' && frameVectors.length > 0) {
    vector = new Float32Array(dimension);
    for (let i = 0; i < dimension; i++) {
      let sum = 0;
      for (const fv of frameVectors) {
        sum += fv[i];
      }
      vector[i] = sum / frameVectors.length;
    }
    // 重新归一化
    let norm = 0;
    for (let i = 0; i < dimension; i++) {
      norm += vector[i] * vector[i];
    }
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < dimension; i++) {
        vector[i] /= norm;
      }
    }
  } else if (frameVectors.length > 0) {
    vector = frameVectors[0]; // fallback: 第一帧
  } else {
    vector = new Float32Array(dimension);
  }

  // 模拟计算延迟
  await new Promise(r => setTimeout(r, 20 + options.frames.length * 10));

  return {
    vector,
    dimension,
    model,
    modelVersion: 'mock-v1.0',
    extractionTimeMs: performance.now() - startTime,
    creditsUsed: 0,
  };
}

// 导出对象，保持与其他 domain 一致的风格
export const embeddingAI = {
  image: embedImage,
  text: embedText,
  video: embedVideo,
};
