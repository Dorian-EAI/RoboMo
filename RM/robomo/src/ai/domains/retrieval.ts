// ===== Retrieval Domain — 向量检索引擎 =====
// RoboMo v6.1 隐空间基建 V1
// 基于余弦相似度的 Top-K 向量检索，支持多索引管理
// 当前为纯 JS 实现（线性扫描 + 优化），后续可接入 FAISS / hnswlib

import type {
  VectorSearchOptions,
  VectorSearchResult,
  VectorSearchResultItem,
  BuildIndexOptions,
  BuildIndexResult,
  ActionSearchOptions,
  ActionSearchResult,
  AssetSearchOptions,
  AssetSearchResult,
  TemplateRecommendOptions,
  TemplateRecommendResult,
} from '../types';
import { embeddingAI } from './embedding';

// ============================================================
// 底层向量索引（内存实现）
// ============================================================

interface VectorIndexItem {
  id: string;
  vector: Float32Array;
  metadata?: Record<string, any>;
}

class VectorIndex {
  name: string;
  dimension: number;
  items: VectorIndexItem[] = [];
  metric: 'cosine' | 'euclidean' | 'dotproduct';

  constructor(name: string, dimension: number, metric: 'cosine' | 'euclidean' | 'dotproduct' = 'cosine') {
    this.name = name;
    this.dimension = dimension;
    this.metric = metric;
  }

  add(item: VectorIndexItem): void {
    if (item.vector.length !== this.dimension) {
      throw new Error(`Vector dimension mismatch: expected ${this.dimension}, got ${item.vector.length}`);
    }
    // 检查是否已存在，存在则更新
    const existingIdx = this.items.findIndex(i => i.id === item.id);
    if (existingIdx >= 0) {
      this.items[existingIdx] = item;
    } else {
      this.items.push(item);
    }
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex(i => i.id === id);
    if (idx >= 0) {
      this.items.splice(idx, 1);
      return true;
    }
    return false;
  }

  /**
   * 余弦相似度计算（优化版）
   * 假设两个向量都是 L2 归一化的
   */
  private cosineSimilarity(a: Float32Array, b: Float32Array): number {
    let dot = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
    }
    return dot; // 归一化向量的点积 = 余弦相似度
  }

  /**
   * Top-K 检索
   */
  search(query: Float32Array, topK: number, threshold = 0): VectorSearchResultItem[] {
    const results: Array<{ id: string; score: number; metadata?: Record<string, any> }> = [];

    for (const item of this.items) {
      let score: number;
      if (this.metric === 'cosine') {
        score = this.cosineSimilarity(query, item.vector);
      } else if (this.metric === 'dotproduct') {
        score = this.cosineSimilarity(query, item.vector); // 暂时用同样实现
      } else {
        // 欧氏距离转换为相似度
        let dist = 0;
        const len = Math.min(query.length, item.vector.length);
        for (let i = 0; i < len; i++) {
          const diff = query[i] - item.vector[i];
          dist += diff * diff;
        }
        score = 1 / (1 + Math.sqrt(dist));
      }

      if (score >= threshold) {
        results.push({ id: item.id, score, metadata: item.metadata });
      }
    }

    // 按分数降序排序，取 Top-K
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }
}

// 全局索引注册表
const indexRegistry = new Map<string, VectorIndex>();

function getOrCreateIndex(name: string, dimension?: number, metric?: string): VectorIndex {
  let index = indexRegistry.get(name);
  if (!index) {
    if (dimension === undefined) {
      throw new Error(`Index "${name}" does not exist, and dimension was not provided`);
    }
    index = new VectorIndex(name, dimension, metric as any || 'cosine');
    indexRegistry.set(name, index);
  }
  return index;
}

// ============================================================
// 基础向量检索 API
// ============================================================

/**
 * 构建/重建向量索引
 */
export async function buildIndex(options: BuildIndexOptions): Promise<BuildIndexResult> {
  const startTime = performance.now();

  if (options.items.length === 0) {
    throw new Error('Cannot build index with 0 items');
  }

  const dimension = options.items[0].vector.length;
  const index = new VectorIndex(options.indexName, dimension, options.metric || 'cosine');

  for (const item of options.items) {
    index.add({
      id: item.id,
      vector: item.vector,
      metadata: item.metadata,
    });
  }

  indexRegistry.set(options.indexName, index);

  // 模拟构建延迟
  await new Promise(r => setTimeout(r, 5 + options.items.length * 0.5));

  return {
    indexName: options.indexName,
    itemCount: index.size(),
    dimension,
    buildTimeMs: performance.now() - startTime,
  };
}

/**
 * 向量相似度检索
 */
export async function vectorSearch(options: VectorSearchOptions): Promise<VectorSearchResult> {
  const startTime = performance.now();
  const index = getOrCreateIndex(options.indexName);

  const topK = options.topK ?? 10;
  const threshold = options.threshold ?? 0;

  let items = index.search(options.query, topK, threshold);

  // 应用过滤条件
  if (options.filter && Object.keys(options.filter).length > 0) {
    items = items.filter(item => {
      if (!item.metadata) return false;
      for (const [key, value] of Object.entries(options.filter!)) {
        if (item.metadata[key] !== value) return false;
      }
      return true;
    });
  }

  return {
    items,
    total: items.length,
    indexName: options.indexName,
    queryTimeMs: performance.now() - startTime,
  };
}

// ============================================================
// 高层封装：动作语义检索
// ============================================================

// Mock 动作库数据
const MOCK_ACTIONS = [
  { id: 'wave', name: '挥手打招呼', category: 'greeting', description: '机器人抬起手臂左右挥动，友好的打招呼动作' },
  { id: 'point', name: '指向展示', category: 'presentation', description: '末端执行器指向特定方向，用于指示或展示' },
  { id: 'pick_place', name: '抓取搬运', category: 'manipulation', description: '从A点抓取物体，移动到B点放下' },
  { id: 'assembly', name: '装配动作', category: 'manipulation', description: '将零件组装到指定位置，含对位和插入' },
  { id: 'welding', name: '焊接演示', category: 'industrial', description: '焊枪沿焊缝移动，典型工业焊接轨迹' },
  { id: 'inspect', name: '检测巡检', category: 'inspection', description: '末端携带传感器沿路径移动检测' },
  { id: 'sorting', name: '分拣动作', category: 'manipulation', description: '从传送带上抓取物体，分类放置到不同位置' },
  { id: 'palletizing', name: '码垛堆叠', category: 'logistics', description: '将箱子整齐码放到托盘上' },
  { id: 'dance', name: '舞蹈动作', category: 'entertainment', description: '节奏感强的舞蹈动作，适合表演场景' },
  { id: 'spin_show', name: '旋转展示', category: 'presentation', description: '机器人全身旋转，全方位展示外观' },
  { id: 'home_pose', name: '回归零位', category: 'utility', description: '所有关节回到初始零位姿态' },
  { id: 'handshake', name: '握手动作', category: 'interaction', description: '伸出手臂与人握手的交互动作' },
];

// 预计算动作文本的向量（mock）
async function getActionVector(id: string, description: string): Promise<Float32Array> {
  const result = await embeddingAI.text({ text: description, model: 'clip-vitb32' });
  return result.vector;
}

// 初始化动作索引（懒加载）
let actionsIndexBuilt = false;

async function ensureActionsIndex(): Promise<void> {
  if (actionsIndexBuilt) return;

  const items = [];
  for (const action of MOCK_ACTIONS) {
    const vector = await getActionVector(action.id, action.description);
    items.push({
      id: action.id,
      vector,
      metadata: { name: action.name, category: action.category, description: action.description },
    });
  }

  await buildIndex({
    indexName: 'actions',
    items,
    metric: 'cosine',
  });

  actionsIndexBuilt = true;
}

/**
 * 动作语义检索
 * 用自然语言描述检索动作库中的相似动作
 */
export async function searchActions(options: ActionSearchOptions): Promise<ActionSearchResult> {
  const startTime = performance.now();
  await ensureActionsIndex();

  // 文本 → 向量
  const queryEmbedding = await embeddingAI.text({
    text: options.query,
    model: 'clip-vitb32',
  });

  // 向量检索
  const searchResult = await vectorSearch({
    query: queryEmbedding.vector,
    indexName: 'actions',
    topK: options.topK ?? 5,
    threshold: 0.3,
    filter: options.category ? { category: options.category } : undefined,
  });

  // 组装结果
  const actions = searchResult.items.map(item => ({
    id: item.id,
    name: item.metadata?.name || item.id,
    category: item.metadata?.category || 'uncategorized',
    description: item.metadata?.description || '',
    similarity: item.score,
  }));

  return {
    actions,
    total: actions.length,
    queryTimeMs: performance.now() - startTime,
  };
}

// ============================================================
// 高层封装：3D 资产语义检索
// ============================================================

const MOCK_ASSETS = [
  { id: 'robot_arm_6dof', name: '六轴机械臂', type: 'robot', description: '通用六自由度工业机械臂' },
  { id: 'robot_scara', name: 'SCARA 机器人', type: 'robot', description: '水平多关节 SCARA 机器人，适用于装配' },
  { id: 'robot_delta', name: 'Delta 并联机器人', type: 'robot', description: '高速并联机器人，适用于分拣' },
  { id: 'worktable_01', name: '标准工作台', type: 'object', description: '长方形工业工作台，铝合金台面' },
  { id: 'conveyor_01', name: '皮带传送带', type: 'object', description: '标准皮带输送线，可调速' },
  { id: 'feeder_01', name: '振动料仓', type: 'object', description: '振动盘式自动上料装置' },
  { id: 'box_01', name: '包装箱', type: 'object', description: '标准尺寸纸质包装箱' },
  { id: 'part_cylinder', name: '圆柱形工件', type: 'object', description: '金属圆柱形加工零件' },
  { id: 'part_cube', name: '立方体工件', type: 'object', description: '方块形工件，用于抓取演示' },
  { id: 'env_factory', name: '工厂车间', type: 'environment', description: '典型工业工厂内部环境' },
  { id: 'env_lab', name: '实验室场景', type: 'environment', description: '现代科技实验室环境' },
  { id: 'env_showroom', name: '展厅环境', type: 'environment', description: '产品展示厅，专业灯光' },
];

let assetsIndexBuilt = false;

async function ensureAssetsIndex(): Promise<void> {
  if (assetsIndexBuilt) return;

  const items = [];
  for (const asset of MOCK_ASSETS) {
    const result = await embeddingAI.text({ text: asset.description, model: 'clip-vitb32' });
    items.push({
      id: asset.id,
      vector: result.vector,
      metadata: { name: asset.name, type: asset.type, description: asset.description },
    });
  }

  await buildIndex({
    indexName: 'assets',
    items,
    metric: 'cosine',
  });

  assetsIndexBuilt = true;
}

/**
 * 3D 资产语义检索
 */
export async function searchAssets(options: AssetSearchOptions): Promise<AssetSearchResult> {
  const startTime = performance.now();
  await ensureAssetsIndex();

  const queryEmbedding = await embeddingAI.text({
    text: options.query,
    model: 'clip-vitb32',
  });

  const searchResult = await vectorSearch({
    query: queryEmbedding.vector,
    indexName: 'assets',
    topK: options.topK ?? 6,
    threshold: 0.2,
    filter: options.type && options.type !== 'all' ? { type: options.type } : undefined,
  });

  const assets = searchResult.items.map(item => ({
    id: item.id,
    name: item.metadata?.name || item.id,
    type: item.metadata?.type || 'object',
    description: item.metadata?.description || '',
    similarity: item.score,
  }));

  return {
    assets,
    total: assets.length,
  };
}

// ============================================================
// 高层封装：模板智能推荐
// ============================================================

const MOCK_TEMPLATES = [
  { id: 'cool_intro', name: '炫酷出场', category: '产品发布', description: '机器人从黑暗中走出，灯光渐亮，环绕运镜', actionType: 'showcase' },
  { id: 'orbit_show', name: '环绕展示', category: '产品发布', description: '360度环绕运镜，全方位展示机器人外观', actionType: 'showcase' },
  { id: 'feature_beat', name: '功能卡点', category: '产品发布', description: '节奏卡点式功能展示，每帧一个亮点', actionType: 'showcase' },
  { id: 'pick_demo', name: '抓取演示', category: '功能演示', description: '完整的抓取-搬运-放置动作演示', actionType: 'manipulation' },
  { id: 'weld_demo', name: '焊接演示', category: '功能演示', description: '工业焊接轨迹演示，含火花特效', actionType: 'industrial' },
  { id: 'workspace_show', name: '工作空间展示', category: '参数展示', description: '半透明工作空间云图 + 极限位置演示', actionType: 'showcase' },
  { id: 'payload_demo', name: '负载能力演示', category: '参数展示', description: '额定负载下的运动演示 + 力矩热力图', actionType: 'manipulation' },
  { id: 'short_tiktok', name: '15秒卡点', category: '社媒短视频', description: '适合短视频平台的快节奏卡点视频', actionType: 'showcase' },
];

let templatesIndexBuilt = false;

async function ensureTemplatesIndex(): Promise<void> {
  if (templatesIndexBuilt) return;

  const items = [];
  for (const tpl of MOCK_TEMPLATES) {
    const text = `${tpl.name} ${tpl.description} ${tpl.category} ${tpl.actionType}`;
    const result = await embeddingAI.text({ text, model: 'clip-vitb32' });
    items.push({
      id: tpl.id,
      vector: result.vector,
      metadata: { name: tpl.name, category: tpl.category, description: tpl.description, actionType: tpl.actionType },
    });
  }

  await buildIndex({
    indexName: 'templates',
    items,
    metric: 'cosine',
  });

  templatesIndexBuilt = true;
}

/**
 * 宣发模板智能推荐
 */
export async function recommendTemplates(options: TemplateRecommendOptions): Promise<TemplateRecommendResult> {
  const startTime = performance.now();
  await ensureTemplatesIndex();

  // 组装查询文本
  const queryParts: string[] = [];
  if (options.sceneDescription) queryParts.push(options.sceneDescription);
  if (options.robotType) queryParts.push(options.robotType);
  if (options.actionType) queryParts.push(options.actionType);

  const queryText = queryParts.length > 0 ? queryParts.join(' ') : '产品宣发视频';

  const queryEmbedding = await embeddingAI.text({
    text: queryText,
    model: 'clip-vitb32',
  });

  const searchResult = await vectorSearch({
    query: queryEmbedding.vector,
    indexName: 'templates',
    topK: options.topK ?? 4,
    threshold: 0.2,
  });

  const templates = searchResult.items.map(item => {
    const meta = item.metadata || {};
    // 生成匹配理由（mock）
    let reason = '综合匹配';
    if (options.actionType && meta.actionType === options.actionType) {
      reason = '动作类型匹配';
    } else if (options.sceneDescription) {
      reason = '场景描述匹配';
    } else if (options.robotType) {
      reason = '机器人类型匹配';
    }

    return {
      id: item.id,
      name: meta.name || item.id,
      category: meta.category || 'uncategorized',
      description: meta.description || '',
      matchScore: item.score,
      matchReason: reason,
    };
  });

  return {
    templates,
    total: templates.length,
  };
}

// 导出对象
export const retrievalAI = {
  // 基础 API
  buildIndex,
  search: vectorSearch,
  // 封装 API
  searchActions,
  searchAssets,
  recommendTemplates,
  // 内部工具（测试用）
  _getIndex: (name: string) => indexRegistry.get(name),
  _clearIndex: (name: string) => { indexRegistry.delete(name); actionsIndexBuilt = false; assetsIndexBuilt = false; templatesIndexBuilt = false; },
};
