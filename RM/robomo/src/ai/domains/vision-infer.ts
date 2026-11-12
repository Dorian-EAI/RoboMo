// ===== Vision Inference Domain — 视觉推断任务头 =====
// RoboMo v6.1 隐空间基建 V1
// 基于冻结的视觉编码器 + 轻量分类/回归头，做下游推断任务
// 当前为 mock 实现，后续训练真实任务头

import type {
  MaterialInferOptions,
  MaterialInferResult,
  MaterialCategory,
  RoleInferOptions,
  RoleInferResult,
  FunctionalRole,
} from '../types';
import { embeddingAI } from './embedding';

// ============================================================
// 材料推断
// ============================================================

const MATERIAL_CATEGORIES: MaterialCategory[] = [
  'metal', 'plastic', 'glass', 'wood', 'fabric',
  'rubber', 'ceramic', 'paper', 'stone', 'unknown',
];

const MATERIAL_KEYWORDS: Record<MaterialCategory, string[]> = {
  metal: ['金属', '铝', '钢', '铁', '铜', '不锈钢', '银色', '光泽', 'metal', 'aluminum', 'steel'],
  plastic: ['塑料', '塑胶', '聚合物', '亚克力', 'PVC', 'plastic', 'polymer'],
  glass: ['玻璃', '透明', '反光', 'glass', 'transparent'],
  wood: ['木材', '木质', '木纹', '木头', 'wood', 'wooden', 'grain'],
  fabric: ['布料', '织物', '纺织', '布', 'fabric', 'cloth', 'textile'],
  rubber: ['橡胶', '弹性', '黑色', 'rubber', 'elastic'],
  ceramic: ['陶瓷', '瓷', '釉面', 'ceramic', 'porcelain'],
  paper: ['纸张', '纸', '纸质', 'paper', 'cardboard'],
  stone: ['石材', '石头', '混凝土', '大理石', 'stone', 'concrete', 'marble'],
  unknown: ['未知', '不确定', 'unknown', 'unidentified'],
};

/**
 * 从图像推断物体材料类别
 * 基于 DINOv2 特征 + 轻量分类头（mock：用启发式 + 关键词模拟）
 */
export async function inferMaterial(options: MaterialInferOptions): Promise<MaterialInferResult> {
  const startTime = performance.now();

  // 获取图像特征
  const embedding = await embeddingAI.image({
    image: options.image,
    model: 'dinov2-vitb14',
  });

  // Mock: 基于特征向量的统计特性生成伪分类结果
  // 真实实现中，这里会加载训练好的分类头权重并做前向推理
  const vector = embedding.vector;

  // 计算向量的一些统计量作为伪特征
  let mean = 0;
  let variance = 0;
  let maxVal = -Infinity;
  let minVal = Infinity;
  for (let i = 0; i < vector.length; i++) {
    mean += vector[i];
    maxVal = Math.max(maxVal, vector[i]);
    minVal = Math.min(minVal, vector[i]);
  }
  mean /= vector.length;
  for (let i = 0; i < vector.length; i++) {
    variance += (vector[i] - mean) ** 2;
  }
  variance /= vector.length;

  // 基于伪特征生成材料概率（确定性）
  const scores: Array<{ category: MaterialCategory; score: number }> = [];
  const seed = Math.floor(Math.abs(mean * 1000 + variance * 100));

  for (let i = 0; i < MATERIAL_CATEGORIES.length; i++) {
    // 伪随机分数，基于索引和种子
    const pseudo = Math.sin(seed + i * 1.5) * 0.5 + 0.5;
    // 加入一些变化
    const score = 0.3 + pseudo * 0.7 * (0.8 + ((i * 7) % 5) * 0.05);
    scores.push({ category: MATERIAL_CATEGORIES[i], score: Math.min(1, Math.max(0, score)) });
  }

  // 排序
  scores.sort((a, b) => b.score - a.score);

  // 归一化前 Top-K
  const topK = options.topK ?? 3;
  const topScores = scores.slice(0, topK);
  const total = topScores.reduce((sum, s) => sum + s.score, 0);
  const normalizedTop = topScores.map(s => ({ ...s, score: s.score / total }));

  // 模拟推理延迟
  await new Promise(r => setTimeout(r, 15 + Math.random() * 20));

  return {
    predicted: normalizedTop[0].category,
    confidence: normalizedTop[0].score,
    topK: normalizedTop,
    model: 'dinov2-vitb14 + material-head-v1 (mock)',
    inferenceTimeMs: performance.now() - startTime,
    creditsUsed: 0,
  };
}

// ============================================================
// 功能角色推断
// ============================================================

const FUNCTIONAL_ROLES: FunctionalRole[] = [
  'part', 'worktable', 'conveyor', 'feeder',
  'fixture', 'obstacle', 'sensor', 'tool',
];

const ROLE_DESCRIPTIONS: Record<FunctionalRole, string> = {
  part: '被操作的工件，零件，产品',
  worktable: '工作台，操作台，放置工件的平面',
  conveyor: '传送带，输送线，移动装置',
  feeder: '料仓，供料器，上料装置',
  fixture: '夹具，固定装置，定位器',
  obstacle: '障碍物，阻挡物',
  sensor: '传感器，检测装置，相机',
  tool: '工具，末端执行器，操作装置',
  unknown: '未知物体',
};

/**
 * 从视觉推断物体功能角色
 * 基于 DINOv2/CLIP 特征 + 分类头，可结合场景上下文
 */
export async function inferRole(options: RoleInferOptions): Promise<RoleInferResult> {
  const startTime = performance.now();

  // 获取图像特征
  const imageEmbedding = await embeddingAI.image({
    image: options.image,
    model: 'clip-vitb32',
  });

  // Mock: 计算与各角色描述文本的相似度（零样本分类）
  const scores: Array<{ role: FunctionalRole; score: number }> = [];

  for (const role of FUNCTIONAL_ROLES) {
    const desc = ROLE_DESCRIPTIONS[role];
    // 如果有场景上下文，加入描述
    const fullDesc = options.sceneContext
      ? `${options.sceneContext} ${desc}`
      : desc;

    const textEmbedding = await embeddingAI.text({
      text: fullDesc,
      model: 'clip-vitb32',
    });

    // 计算余弦相似度
    let dot = 0;
    const len = Math.min(imageEmbedding.vector.length, textEmbedding.vector.length);
    for (let i = 0; i < len; i++) {
      dot += imageEmbedding.vector[i] * textEmbedding.vector[i];
    }
    // 映射到 0-1 范围
    const score = (dot + 1) / 2;
    scores.push({ role, score });
  }

  // 排序
  scores.sort((a, b) => b.score - a.score);

  const topK = options.topK ?? 3;
  const topScores = scores.slice(0, topK);

  // 模拟推理延迟
  await new Promise(r => setTimeout(r, 20 + Math.random() * 25));

  return {
    predicted: topScores[0].role,
    confidence: topScores[0].score,
    topK: topScores,
    model: 'clip-vitb32 zero-shot + role-head-v1 (mock)',
    inferenceTimeMs: performance.now() - startTime,
    creditsUsed: 0,
  };
}

// 导出对象
export const visionInferAI = {
  material: inferMaterial,
  role: inferRole,
};
