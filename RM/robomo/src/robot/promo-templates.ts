// ===== 宣发组合模板 V1 =====
// 动作模板 + 镜头模板 + 特效配置 的组合模板

import type { MotionTemplate } from './motion-library';
import { MOTION_LIBRARY } from './motion-library';
import { generateCameraShot } from './robot-timeline';
import type { ShotTemplate } from './robot-timeline';
import { robomoAI } from '../ai';

type MotionKeyframe = MotionTemplate['keyframes'][number];

export interface PromotionalTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: 'product' | 'demo' | 'param' | 'social';
  duration: number;
  motion: {
    libraryId?: string; // 引用 motion-library 中的动作
    keyframes?: MotionKeyframe[]; // 或直接定义关键帧
  };
  camera: {
    shot: ShotTemplate | string; // 镜头模板 ID 或 ShotTemplate
  };
  effects: TemplateEffect[];
  exportPreset: {
    orientation?: 'landscape' | 'portrait' | 'square';
    quality?: '720p' | '1080p' | '4k';
  };
}

export interface TemplateEffect {
  id: string;
  type: 'trail' | 'joint-data' | 'workspace' | 'text-overlay' | 'speed-line' | 'glow' | 'torque-heatmap' | 'grasp-quality' | 'com-trail' | 'collision-view';
  target?: string;
  startTime: number;
  endTime: number;
  params: Record<string, any>;
  enabled: boolean;
}

export const PROMOTIONAL_TEMPLATES: PromotionalTemplate[] = [
  // ===== 产品发布 =====
  {
    id: 'product-launch',
    name: '产品发布',
    description: '环绕展示 + 推进特写 + 末端轨迹线，适合新品发布',
    icon: 'Rocket',
    category: 'product',
    duration: 15,
    motion: {
      libraryId: 'full-range-demo',
    },
    camera: {
      shot: 'orbit',
    },
    effects: [
      {
        id: 'trail-1',
        type: 'trail',
        target: 'end-effector',
        startTime: 2,
        endTime: 13,
        params: { color: '#8b5cf6', width: 3, fade: true },
        enabled: true,
      },
      {
        id: 'glow-1',
        type: 'glow',
        target: 'end-effector',
        startTime: 0,
        endTime: 15,
        params: { color: '#f59e0b', intensity: 0.6 },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },
  {
    id: 'close-up-demo',
    name: '特写展示',
    description: '推进镜头 + 末端慢动作，展示细节工艺',
    icon: 'Search',
    category: 'product',
    duration: 10,
    motion: {
      libraryId: 'joint-by-axis',
    },
    camera: {
      shot: 'push-in',
    },
    effects: [
      {
        id: 'glow-1',
        type: 'glow',
        target: 'end-effector',
        startTime: 0,
        endTime: 10,
        params: { color: '#3b82f6', intensity: 0.5 },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },

  // ===== 功能演示 =====
  {
    id: 'pick-place',
    name: '抓取演示',
    description: '抓取放置动作 + 跟随镜头 + 关节数据显示',
    icon: 'Hand',
    category: 'demo',
    duration: 10,
    motion: {
      libraryId: 'pick-place',
    },
    camera: {
      shot: 'follow',
    },
    effects: [
      {
        id: 'trail-1',
        type: 'trail',
        target: 'end-effector',
        startTime: 1,
        endTime: 9,
        params: { color: '#10b981', width: 2, fade: false },
        enabled: true,
      },
      {
        id: 'joint-data-1',
        type: 'joint-data',
        target: 'j2s6s300_joint_6',
        startTime: 0,
        endTime: 10,
        params: { position: 'top-right', showAngle: true, showSpeed: true },
        enabled: false,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },
  {
    id: 'speed-demo',
    name: '速度演示',
    description: '快速运动 + 速度线特效，展示运动性能',
    icon: 'Zap',
    category: 'demo',
    duration: 8,
    motion: {
      libraryId: 'fast-move',
    },
    camera: {
      shot: 'dynamic',
    },
    effects: [
      {
        id: 'speed-line-1',
        type: 'speed-line',
        startTime: 1,
        endTime: 7,
        params: { count: 20, color: 'rgba(255,255,255,0.6)' },
        enabled: true,
      },
      {
        id: 'trail-1',
        type: 'trail',
        target: 'end-effector',
        startTime: 0,
        endTime: 8,
        params: { color: '#f59e0b', width: 4, fade: true },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },

  // ===== 参数展示 =====
  {
    id: 'param-showcase',
    name: '参数展示',
    description: '逐关节运动 + 固定机位 + 关节数据面板',
    icon: 'BarChart3',
    category: 'param',
    duration: 20,
    motion: {
      libraryId: 'joint-by-axis',
    },
    camera: {
      shot: 'static-front',
    },
    effects: [
      {
        id: 'joint-data-all',
        type: 'joint-data',
        target: 'all',
        startTime: 0,
        endTime: 20,
        params: { position: 'left', showAngle: true, showSpeed: false },
        enabled: true,
      },
      {
        id: 'workspace-1',
        type: 'workspace',
        startTime: 15,
        endTime: 20,
        params: { color: 'rgba(99, 102, 241, 0.2)', wireframe: true },
        enabled: false,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },
  {
    id: 'workspace-demo',
    name: '工作空间',
    description: '全行程运动 + 工作空间可视化',
    icon: 'Sparkles',
    category: 'param',
    duration: 12,
    motion: {
      libraryId: 'full-range-demo',
    },
    camera: {
      shot: 'orbit',
    },
    effects: [
      {
        id: 'workspace-1',
        type: 'workspace',
        startTime: 0,
        endTime: 12,
        params: { color: 'rgba(139, 92, 246, 0.15)', wireframe: true },
        enabled: true,
      },
      {
        id: 'trail-1',
        type: 'trail',
        target: 'end-effector',
        startTime: 2,
        endTime: 10,
        params: { color: '#ec4899', width: 2, fade: true },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'landscape',
      quality: '1080p',
    },
  },

  // ===== 社媒短视频 =====
  {
    id: 'social-hook',
    name: '社媒短视频',
    description: 'Hook + 亮点 + CTA，9:16 竖版，适合抖音/小红书',
    icon: 'Smartphone',
    category: 'social',
    duration: 15,
    motion: {
      libraryId: 'dance-gentle',
    },
    camera: {
      shot: 'dynamic',
    },
    effects: [
      {
        id: 'text-1',
        type: 'text-overlay',
        startTime: 0,
        endTime: 3,
        params: { text: '这台机器人...', fontSize: 48, position: 'center' },
        enabled: true,
      },
      {
        id: 'text-2',
        type: 'text-overlay',
        startTime: 3,
        endTime: 8,
        params: { text: '居然这么灵活！', fontSize: 42, position: 'bottom-third' },
        enabled: true,
      },
      {
        id: 'text-3',
        type: 'text-overlay',
        startTime: 11,
        endTime: 15,
        params: { text: '关注看更多 ↓', fontSize: 36, position: 'bottom' },
        enabled: true,
      },
      {
        id: 'glow-1',
        type: 'glow',
        target: 'end-effector',
        startTime: 0,
        endTime: 15,
        params: { color: '#ec4899', intensity: 0.7 },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'portrait',
      quality: '1080p',
    },
  },
  {
    id: 'social-showcase',
    name: '竖屏展示',
    description: '竖版环绕展示 + 文字标题，适合短视频平台',
    icon: 'Film',
    category: 'social',
    duration: 12,
    motion: {
      libraryId: 'wave-hello',
    },
    camera: {
      shot: 'orbit',
    },
    effects: [
      {
        id: 'text-title',
        type: 'text-overlay',
        startTime: 0,
        endTime: 4,
        params: { text: '6 轴机械臂', fontSize: 44, position: 'top' },
        enabled: true,
      },
      {
        id: 'text-sub',
        type: 'text-overlay',
        startTime: 4,
        endTime: 12,
        params: { text: '灵活 精准 高效', fontSize: 32, position: 'bottom' },
        enabled: true,
      },
      {
        id: 'trail-1',
        type: 'trail',
        target: 'end-effector',
        startTime: 2,
        endTime: 10,
        params: { color: '#8b5cf6', width: 3, fade: true },
        enabled: true,
      },
    ],
    exportPreset: {
      orientation: 'portrait',
      quality: '1080p',
    },
  },
];

export function getTemplatesByCategory(category: string): PromotionalTemplate[] {
  if (category === 'all') return PROMOTIONAL_TEMPLATES;
  return PROMOTIONAL_TEMPLATES.filter(t => t.category === category);
}

export const TEMPLATE_CATEGORIES = [
  { id: 'all', name: '全部', icon: 'Sparkles' },
  { id: 'product', name: '产品发布', icon: 'Rocket' },
  { id: 'demo', name: '功能演示', icon: 'Lightbulb' },
  { id: 'param', name: '参数展示', icon: 'BarChart3' },
  { id: 'social', name: '社媒短视频', icon: 'Smartphone' },
];

/**
 * 应用宣发模板到时间线
 */
export function applyPromotionalTemplate(
  template: PromotionalTemplate,
  timeline: any, // RobotTimeline
  jointNames: string[],
): { timeline: any; effects: TemplateEffect[] } {
  const newTl = timeline.clone();
  newTl.duration = template.duration;

  // 清空现有关键帧
  for (const track of newTl.tracks) {
    track.keyframes = [];
  }

  // 应用动作关键帧
  let motionKeyframes: MotionKeyframe[] = [];
  if (template.motion.libraryId) {
    const motion = MOTION_LIBRARY.find(m => m.id === template.motion.libraryId);
    if (motion) {
      motionKeyframes = motion.keyframes;
    }
  } else if (template.motion.keyframes) {
    motionKeyframes = template.motion.keyframes;
  }

  // 缩放关键帧到模板时长
  if (motionKeyframes.length > 0) {
    const maxTime = Math.max(...motionKeyframes.map(k => k.time));
    const scaleFactor = maxTime > 0 ? template.duration / maxTime : 1;

    for (const kf of motionKeyframes) {
      const scaledTime = kf.time * scaleFactor;
      for (const [jointName, value] of Object.entries(kf.jointState as any)) {
        const tracks = newTl.getTracksByType('joint');
        const track = tracks.find((t: any) => t.name === jointName || t.targetJoint === jointName);
        if (track) {
          newTl.addKeyframe(track.id, scaledTime, value, 'easeInOut');
        }
      }
    }
  }

  // 应用相机模板
  if (template.camera.shot) {
    const shotId = template.camera.shot;
    const camKeyframes = generateCameraShot(shotId as any, template.duration);
    const camTracks = newTl.getTracksByType('camera');
    if (camTracks.length > 0) {
      for (const kf of camKeyframes) {
        newTl.addKeyframe(camTracks[0].id, kf.time, kf.value, kf.easing);
      }
    }
  }

  return {
    timeline: newTl,
    effects: template.effects.map(e => ({ ...e })),
  };
}

// ============================================================
// 模板智能推荐（v6.1 新增：隐空间表征学习应用）
// ============================================================

export interface TemplateRecommendResult {
  template: PromotionalTemplate;
  matchScore: number;     // 0-1，匹配度
  matchReason: string;    // 推荐理由
}

// 模板向量索引是否已构建
let templateIndexBuilt = false;

// 模板分类标签映射（用于语义增强）
const CATEGORY_LABELS: Record<string, string> = {
  product: '产品发布 新品上市 宣发 炫酷出场',
  demo: '功能演示 操作展示 抓取搬运 焊接装配',
  param: '参数展示 性能参数 负载能力 工作空间 精度演示',
  social: '社媒短视频 抖音 卡点 变装 挑战 快节奏',
};

async function ensureTemplateIndex(): Promise<void> {
  if (templateIndexBuilt) return;

  const items = [];
  for (const tpl of PROMOTIONAL_TEMPLATES) {
    // 组合丰富的语义文本
    const categoryText = CATEGORY_LABELS[tpl.category] || tpl.category;
    const text = `${tpl.name} ${tpl.description} ${categoryText} ${tpl.duration}秒`;
    const embedding = await robomoAI.embedding.text({
      text,
      model: 'clip-vitb32',
    });
    items.push({
      id: tpl.id,
      vector: embedding.vector,
      metadata: {
        name: tpl.name,
        category: tpl.category,
        description: tpl.description,
        duration: tpl.duration,
      },
    });
  }

  await robomoAI.retrieval.buildIndex({
    indexName: 'promo-templates',
    items,
    metric: 'cosine',
  });

  templateIndexBuilt = true;
}

/**
 * 根据场景上下文智能推荐宣发模板
 *
 * @param options.sceneType 场景类型（如：产品发布、客户演示、社媒营销等）
 * @param options.robotType 机器人类型
 * @param options.actionType 动作类型（如：抓取、焊接、展示）
 * @param options.targetAudience 目标受众
 * @param options.preferredDuration 期望时长
 * @param options.topK 返回前 K 个推荐
 */
export async function recommendTemplates(
  options: {
    sceneType?: string;
    robotType?: string;
    actionType?: string;
    targetAudience?: string;
    preferredDuration?: number;
    topK?: number;
    category?: string;
  } = {}
): Promise<TemplateRecommendResult[]> {
  await ensureTemplateIndex();

  const topK = options.topK ?? 4;

  // 组装查询文本
  const queryParts: string[] = [];
  if (options.sceneType) queryParts.push(options.sceneType);
  if (options.actionType) queryParts.push(options.actionType);
  if (options.targetAudience) queryParts.push(options.targetAudience);
  if (options.robotType) queryParts.push(options.robotType);

  const queryText = queryParts.length > 0
    ? queryParts.join(' ')
    : '产品宣发视频 机器人展示';

  const queryEmbedding = await robomoAI.embedding.text({
    text: queryText,
    model: 'clip-vitb32',
  });

  const searchResult = await robomoAI.retrieval.search({
    query: queryEmbedding.vector,
    indexName: 'promo-templates',
    topK: topK * 2,
    threshold: 0.2,
  });

  // 映射回模板并生成推荐理由
  let results: TemplateRecommendResult[] = searchResult.items
    .map(item => {
      const template = PROMOTIONAL_TEMPLATES.find(t => t.id === item.id);
      if (!template) return null;

      // 生成推荐理由
      let reason = '综合匹配';
      if (options.sceneType) {
        const cat = CATEGORY_LABELS[template.category];
        if (cat && cat.length > 0) {
          reason = `场景类型匹配（${TEMPLATE_CATEGORIES.find(c => c.id === template.category)?.name || template.category}）`;
        }
      } else if (options.actionType) {
        reason = '动作类型相关';
      }

      // 时长惩罚（如果指定了期望时长）
      let score = item.score;
      if (options.preferredDuration && template.duration > 0) {
        const durationDiff = Math.abs(template.duration - options.preferredDuration) / options.preferredDuration;
        score = score * (1 - Math.min(durationDiff, 0.5) * 0.3);
      }

      return {
        template,
        matchScore: Math.min(1, Math.max(0, score)),
        matchReason: reason,
      };
    })
    .filter((r): r is TemplateRecommendResult => r !== null);

  // 分类过滤
  if (options.category && options.category !== 'all') {
    results = results.filter(r => r.template.category === options.category);
  }

  return results.slice(0, topK);
}

/**
 * 获取与当前模板相似的模板
 */
export async function findSimilarTemplates(
  templateId: string,
  options: { topK?: number } = {}
): Promise<TemplateRecommendResult[]> {
  const template = PROMOTIONAL_TEMPLATES.find(t => t.id === templateId);
  if (!template) return [];

  const results = await recommendTemplates({
    sceneType: template.description,
    topK: (options.topK ?? 4) + 1,
  });

  return results.filter(r => r.template.id !== templateId);
}

/**
 * 环境氛围智能匹配
 * 根据场景内容和动作类型推荐环境风格
 */
export interface AmbienceMatch {
  style: string;
  name: string;
  matchScore: number;
  matchReason: string;
}

const AMBIENCE_STYLES = [
  { id: 'tech-blue', name: '科技蓝', keywords: '科技 未来 蓝色 高端 产品发布 现代' },
  { id: 'warm-orange', name: '活力橙', keywords: '活力 温暖 橙色 创意 年轻 社媒' },
  { id: 'factory', name: '工业工厂', keywords: '工厂 工业 车间 制造 生产 焊接 机械' },
  { id: 'lab', name: '实验室', keywords: '实验室 科研 白色 干净 精密 检测 医疗' },
  { id: 'showroom', name: '展厅', keywords: '展厅 展示 专业 灯光 高端 发布会' },
  { id: 'nature-green', name: '自然绿', keywords: '自然 绿色 环保 清新 户外 农业' },
  { id: 'dark-mode', name: '暗黑模式', keywords: '暗黑 炫酷 游戏 电竞 神秘 赛博' },
];

export async function matchAmbience(
  sceneDescription: string,
  actionType?: string
): Promise<AmbienceMatch[]> {
  const query = `${sceneDescription} ${actionType || ''}`.trim();
  const queryEmbedding = await robomoAI.embedding.text({
    text: query,
    model: 'clip-vitb32',
  });

  const results: AmbienceMatch[] = [];
  for (const style of AMBIENCE_STYLES) {
    const styleEmbedding = await robomoAI.embedding.text({
      text: style.keywords,
      model: 'clip-vitb32',
    });

    // 计算余弦相似度
    let dot = 0;
    const len = Math.min(queryEmbedding.vector.length, styleEmbedding.vector.length);
    for (let i = 0; i < len; i++) {
      dot += queryEmbedding.vector[i] * styleEmbedding.vector[i];
    }
    const score = (dot + 1) / 2; // 映射到 0-1

    results.push({
      style: style.id,
      name: style.name,
      matchScore: score,
      matchReason: score > 0.6 ? '高度匹配' : score > 0.5 ? '推荐' : '可选',
    });
  }

  results.sort((a, b) => b.matchScore - a.matchScore);
  return results;
}

/**
 * 重置模板索引（测试用）
 */
export function _resetTemplateIndex(): void {
  templateIndexBuilt = false;
}
