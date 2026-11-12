// ===== RoboMo AI SDK Types =====

export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface AIError {
  code: string;
  message: string;
  details?: any;
}

// ===== Image =====

export interface ImageEnhanceOptions {
  image: Blob | string;
  quality?: 'low' | 'medium' | 'high' | 'ultra';
  style?: 'realistic' | 'cinematic' | 'anime' | 'cyberpunk';
  prompt?: string;
  controlNet?: boolean;
}

export interface ImageEnhanceResult {
  image: string; // data URL
  width: number;
  height: number;
  creditsUsed: number;
}

export interface ImageStyleOptions {
  image: Blob | string;
  style: string;
  prompt?: string;
  strength?: number;
}

// ===== Video =====

export interface VideoInterpolateOptions {
  startFrame: Blob | string;
  endFrame: Blob | string;
  duration: number;
  fps?: number;
  quality?: '720p' | '1080p' | '4k';
  model?: 'veo' | 'kling' | 'rife';
}

export interface VideoInterpolateResult {
  videoUrl: string;
  duration: number;
  fps: number;
  creditsUsed: number;
}

export interface VideoBatchOptions {
  frames: (Blob | string)[];
  segmentDuration: number[];
  fps?: number;
  quality?: '720p' | '1080p' | '4k';
  onProgress?: (totalProgress: number, segmentIndex: number) => void;
}

export interface VideoBatchResult {
  videoUrl: string;
  totalDuration: number;
  segments: number;
  creditsUsed: number;
}

// ===== Pose =====

export interface PoseEstimateOptions {
  image: Blob | string;
  model?: 'mediapipe' | 'vip-hero';
  includeDepth?: boolean;
}

export interface PoseLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface PoseEstimateResult {
  landmarks: PoseLandmark[];
  landmarks3d?: PoseLandmark[];
  confidence: number;
  creditsUsed: number;
}

// ===== Vision =====

export interface DepthEstimateOptions {
  image: Blob | string;
  quality?: 'fast' | 'high';
}

export interface DepthEstimateResult {
  depthMap: string; // data URL of depth image
  creditsUsed: number;
}

// ===== Reconstruct =====

export interface ReconstructOptions {
  image: Blob | string;
  mode?: 'pointcloud' | 'mesh';
}

export interface ReconstructResult {
  meshUrl?: string;
  pointCount?: number;
  creditsUsed: number;
}

// ===== Embedding — 语义编码 =====

export type EmbeddingModel =
  | 'dinov2-vitb14'      // DINOv2 ViT-B/14（图像，主模型）
  | 'dinov2-vitl14'      // DINOv2 ViT-L/14（图像，高精度）
  | 'clip-vitb32'        // CLIP ViT-B/32（图文对齐）
  | 'clip-vitl14'        // CLIP ViT-L/14（图文对齐，高精度）
  | 'vjepa-2'            // V-JEPA v2（视频时序特征）
  | 'multilingual-e5';   // Multilingual-E5（纯文本）

export interface ImageEmbeddingOptions {
  image: Blob | string;
  model?: EmbeddingModel;
  normalize?: boolean;   // 是否 L2 归一化（默认 true）
}

export interface TextEmbeddingOptions {
  text: string;
  model?: EmbeddingModel;
  normalize?: boolean;
}

export interface VideoEmbeddingOptions {
  frames: (Blob | string)[];
  model?: EmbeddingModel;
  pooling?: 'mean' | 'max' | 'cls' | 'temporal';
}

export interface EmbeddingResult {
  vector: Float32Array;
  dimension: number;
  model: EmbeddingModel;
  modelVersion?: string;
  extractionTimeMs?: number;
  creditsUsed: number;
}

// ===== Retrieval — 向量检索 =====

export interface VectorSearchOptions {
  query: Float32Array;
  indexName: string;
  topK?: number;
  threshold?: number;      // 相似度阈值（0-1）
  filter?: Record<string, any>;
}

export interface VectorSearchResultItem {
  id: string;
  score: number;           // 余弦相似度（0-1）
  metadata?: Record<string, any>;
}

export interface VectorSearchResult {
  items: VectorSearchResultItem[];
  total: number;
  indexName: string;
  queryTimeMs?: number;
}

export interface BuildIndexOptions {
  indexName: string;
  items: Array<{
    id: string;
    vector: Float32Array;
    metadata?: Record<string, any>;
  }>;
  metric?: 'cosine' | 'euclidean' | 'dotproduct';
}

export interface BuildIndexResult {
  indexName: string;
  itemCount: number;
  dimension: number;
  buildTimeMs?: number;
}

// 动作语义检索（封装）
export interface ActionSearchOptions {
  query: string;              // 自然语言描述
  topK?: number;
  category?: string;          // 可选分类过滤
}

export interface ActionSearchResult {
  actions: Array<{
    id: string;
    name: string;
    category: string;
    description: string;
    similarity: number;
    previewUrl?: string;
  }>;
  total: number;
  queryTimeMs?: number;
}

// 3D 资产语义检索（封装）
export interface AssetSearchOptions {
  query: string;              // 自然语言描述
  topK?: number;
  type?: 'robot' | 'object' | 'environment' | 'all';
}

export interface AssetSearchResult {
  assets: Array<{
    id: string;
    name: string;
    type: string;
    description: string;
    similarity: number;
    thumbnailUrl?: string;
  }>;
  total: number;
}

// 模板智能推荐（封装）
export interface TemplateRecommendOptions {
  sceneDescription?: string;   // 场景描述
  robotType?: string;          // 机器人类型
  actionType?: string;         // 动作类型
  topK?: number;
}

export interface TemplateRecommendResult {
  templates: Array<{
    id: string;
    name: string;
    category: string;
    description: string;
    matchScore: number;
    matchReason: string;
    thumbnailUrl?: string;
  }>;
  total: number;
}

// ===== Vision Inference — 视觉推断任务头 =====

export type MaterialCategory =
  | 'metal' | 'plastic' | 'glass' | 'wood' | 'fabric'
  | 'rubber' | 'ceramic' | 'paper' | 'stone' | 'unknown';

export interface MaterialInferOptions {
  image: Blob | string;
  bbox?: [number, number, number, number];   // 可选裁剪区域 [x,y,w,h]
  topK?: number;
}

export interface MaterialInferResult {
  predicted: MaterialCategory;
  confidence: number;
  topK: Array<{ category: MaterialCategory; score: number }>;
  model: string;
  inferenceTimeMs?: number;
  creditsUsed: number;
}

export type FunctionalRole =
  | 'part' | 'worktable' | 'conveyor' | 'feeder'
  | 'fixture' | 'obstacle' | 'sensor' | 'tool'
  | 'unknown';

export interface RoleInferOptions {
  image: Blob | string;
  bbox?: [number, number, number, number];
  topK?: number;
  sceneContext?: string;      // 场景上下文描述
}

export interface RoleInferResult {
  predicted: FunctionalRole;
  confidence: number;
  topK: Array<{ role: FunctionalRole; score: number }>;
  model: string;
  inferenceTimeMs?: number;
  creditsUsed: number;
}

// ===== Usage =====

export interface UsageInfo {
  totalCredits: number;
  usedCredits: number;
  remainingCredits: number;
  plan: 'free' | 'pro' | 'enterprise';
  history: UsageRecord[];
}

export interface UsageRecord {
  id: string;
  capability: string;
  creditsUsed: number;
  timestamp: string;
  status: JobStatus;
}

// ===== Job =====

export interface JobInfo<T = any> {
  id: string;
  capability: string;
  status: JobStatus;
  progress: number;
  result?: T;
  error?: AIError;
  createdAt: string;
  updatedAt: string;
}

// ===== AIJob Interface =====

export interface AIJob<TOutput = any> {
  id: string;
  capability: string;
  status: JobStatus;
  progress: number;

  wait(): Promise<TOutput>;
  cancel(): Promise<void>;
  onProgress(callback: (progress: number) => void): () => void;
  onComplete(callback: (result: TOutput) => void): () => void;
  onError(callback: (error: AIError) => void): () => void;
  dispose(): void;
}
