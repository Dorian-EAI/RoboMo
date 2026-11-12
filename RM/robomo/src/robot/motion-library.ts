// 动作模板库
import type { JointState } from './joint-engine';
import { robomoAI } from '../ai';

export type MotionCategory = "presentation" | "greeting" | "demonstration" | "motion" | "dance" | "industrial";
export type RobotType = "6dof_arm" | "7dof_arm" | "scara" | "delta" | "mobile" | "humanoid";

export interface MotionTemplate {
  id: string; name: string; category: MotionCategory; tags: string[];
  description: string;
  keyframes: Array<{ time: number; jointState: JointState }>;
  robotTypes: RobotType[]; duration: number; loopable?: boolean;
}

export const MOTION_LIBRARY: MotionTemplate[] = [
  { id: "m-zero", name: "零位", category: "presentation", tags: ["基础","复位"], description: "所有关节回到零位",
    keyframes: [{time:0, jointState:{joint_1:0,joint_2:0,joint_3:0,joint_4:0,joint_5:0,joint_6:0}}],
    robotTypes: ["6dof_arm","7dof_arm"], duration: 0 },
  { id: "m-ready", name: "就绪姿态", category: "presentation", tags: ["基础","待机"], description: "手臂抬起，可立即工作",
    keyframes: [{time:0, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}}],
    robotTypes: ["6dof_arm","7dof_arm"], duration: 0 },
  { id: "m-folded", name: "折叠姿态", category: "presentation", tags: ["基础","紧凑"], description: "紧凑折叠",
    keyframes: [{time:0, jointState:{joint_1:0,joint_2:-90,joint_3:90,joint_4:0,joint_5:0,joint_6:0}}],
    robotTypes: ["6dof_arm","7dof_arm"], duration: 0 },

  { id: "m-wave", name: "挥手", category: "greeting", tags: ["交互","欢迎"], description: "末端左右摆动",
    keyframes: [
      {time:0.0, jointState:{joint_1:0,joint_2:-60,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
      {time:0.5, jointState:{joint_1:0,joint_2:-60,joint_3:30,joint_4:0,joint_5:0,joint_6:45}},
      {time:1.0, jointState:{joint_1:0,joint_2:-60,joint_3:30,joint_4:0,joint_5:0,joint_6:-45}},
      {time:1.5, jointState:{joint_1:0,joint_2:-60,joint_3:30,joint_4:0,joint_5:0,joint_6:45}},
      {time:2.0, jointState:{joint_1:0,joint_2:-60,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 2, loopable: true },
  { id: "m-nod", name: "点头", category: "greeting", tags: ["交互","回应"], description: "末端上下移动",
    keyframes: [
      {time:0.0, jointState:{joint_1:0,joint_2:-50,joint_3:40,joint_4:0,joint_5:0,joint_6:0}},
      {time:0.3, jointState:{joint_1:0,joint_2:-60,joint_3:40,joint_4:0,joint_5:0,joint_6:0}},
      {time:0.6, jointState:{joint_1:0,joint_2:-45,joint_3:40,joint_4:0,joint_5:0,joint_6:0}},
      {time:0.9, jointState:{joint_1:0,joint_2:-60,joint_3:40,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.2, jointState:{joint_1:0,joint_2:-50,joint_3:40,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 1.2 },

  { id: "m-axis-showcase", name: "全轴展示", category: "demonstration", tags: ["功能演示","宣发"], description: "依次展示每个关节",
    keyframes: [
      {time:0, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:1, jointState:{joint_1:45,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:2, jointState:{joint_1:-45,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:3, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:4, jointState:{joint_1:0,joint_2:-20,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:5, jointState:{joint_1:0,joint_2:-80,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:6, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:7, jointState:{joint_1:0,joint_2:-45,joint_3:20,joint_4:0,joint_5:0,joint_6:0}},
      {time:8, jointState:{joint_1:0,joint_2:-45,joint_3:80,joint_4:0,joint_5:0,joint_6:0}},
      {time:9, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:10, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:-60,joint_5:0,joint_6:0}},
      {time:11, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:60,joint_5:0,joint_6:0}},
      {time:12, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:13, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:-45,joint_6:0}},
      {time:14, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:45,joint_6:0}},
      {time:15, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
      {time:16, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:-90}},
      {time:17, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:90}},
      {time:18, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 18 },
  { id: "m-pick-place", name: "抓取放置", category: "demonstration", tags: ["功能演示","抓取"], description: "模拟抓取放置",
    keyframes: [
      {time:0.0, jointState:{joint_1:-30,joint_2:-60,joint_3:60,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.0, jointState:{joint_1:-30,joint_2:-80,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.5, jointState:{joint_1:-30,joint_2:-40,joint_3:50,joint_4:0,joint_5:0,joint_6:0}},
      {time:2.5, jointState:{joint_1:30,joint_2:-40,joint_3:50,joint_4:0,joint_5:0,joint_6:0}},
      {time:3.5, jointState:{joint_1:30,joint_2:-80,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
      {time:4.0, jointState:{joint_1:30,joint_2:-40,joint_3:50,joint_4:0,joint_5:0,joint_6:0}},
      {time:5.0, jointState:{joint_1:0,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 5 },

  { id: "m-smooth-arc", name: "平滑弧线", category: "motion", tags: ["运动","平滑"], description: "末端沿平滑弧线运动",
    keyframes: [
      {time:0.0, jointState:{joint_1:-60,joint_2:-30,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.0, jointState:{joint_1:-30,joint_2:-60,joint_3:60,joint_4:0,joint_5:0,joint_6:0}},
      {time:2.0, jointState:{joint_1:0,joint_2:-70,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
      {time:3.0, jointState:{joint_1:30,joint_2:-60,joint_3:60,joint_4:0,joint_5:0,joint_6:0}},
      {time:4.0, jointState:{joint_1:60,joint_2:-30,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 4, loopable: true },
  { id: "m-vertical-lift", name: "垂直升降", category: "motion", tags: ["运动","垂直"], description: "末端垂直上下",
    keyframes: [
      {time:0.0, jointState:{joint_1:0,joint_2:-30,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.5, jointState:{joint_1:0,joint_2:-80,joint_3:80,joint_4:0,joint_5:0,joint_6:0}},
      {time:3.0, jointState:{joint_1:0,joint_2:-30,joint_3:30,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 3, loopable: true },

  { id: "m-disco", name: "迪斯科", category: "dance", tags: ["趣味","舞蹈"], description: "有节奏的摆动",
    keyframes: [
      {time:0.0, jointState:{joint_1:-30,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:30}},
      {time:0.5, jointState:{joint_1:30,joint_2:-55,joint_3:55,joint_4:0,joint_5:0,joint_6:-30}},
      {time:1.0, jointState:{joint_1:-30,joint_2:-45,joint_3:45,joint_4:0,joint_5:0,joint_6:30}},
      {time:1.5, jointState:{joint_1:30,joint_2:-55,joint_3:55,joint_4:0,joint_5:0,joint_6:-30}},
      {time:2.0, jointState:{joint_1:0,joint_2:-50,joint_3:50,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 2, loopable: true },

  { id: "m-welding", name: "焊接路径", category: "industrial", tags: ["工业","焊接"], description: "模拟直线焊接",
    keyframes: [
      {time:0.0, jointState:{joint_1:-40,joint_2:-70,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
      {time:3.0, jointState:{joint_1:40,joint_2:-70,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 3 },
  { id: "m-screw", name: "拧螺丝", category: "industrial", tags: ["工业","装配"], description: "模拟拧螺丝",
    keyframes: [
      {time:0.0, jointState:{joint_1:0,joint_2:-60,joint_3:60,joint_4:0,joint_5:0,joint_6:0}},
      {time:1.0, jointState:{joint_1:0,joint_2:-80,joint_3:70,joint_4:0,joint_5:0,joint_6:0}},
      {time:2.0, jointState:{joint_1:0,joint_2:-80,joint_3:70,joint_4:0,joint_5:0,joint_6:360}},
      {time:3.0, jointState:{joint_1:0,joint_2:-80,joint_3:70,joint_4:0,joint_5:0,joint_6:720}},
      {time:4.0, jointState:{joint_1:0,joint_2:-60,joint_3:60,joint_4:0,joint_5:0,joint_6:0}},
    ], robotTypes: ["6dof_arm","7dof_arm"], duration: 4 },
];

export function getMotionsByCategory(c: MotionCategory) { return MOTION_LIBRARY.filter(m => m.category === c); }
export function getMotionsForRobot(r: RobotType) { return MOTION_LIBRARY.filter(m => m.robotTypes.includes(r)); }

export function getAllCategories(): Array<{ category: MotionCategory; label: string; count: number }> {
  const labels: Record<MotionCategory, string> = {
    presentation: "展示姿态", greeting: "打招呼", demonstration: "功能演示",
    motion: "运动", dance: "趣味舞蹈", industrial: "工业动作",
  };
  return (Object.keys(labels) as MotionCategory[]).map(c => ({
    category: c, label: labels[c], count: MOTION_LIBRARY.filter(m => m.category === c).length,
  }));
}

// ============================================================
// 语义检索（v6.1 新增：隐空间表征学习应用）
// ============================================================

export interface SemanticSearchResult {
  template: MotionTemplate;
  similarity: number;  // 0-1，越高越相似
  matchReason?: string;
}

// 动作库向量索引是否已构建
let motionIndexBuilt = false;

/**
 * 确保动作库向量索引已构建（懒加载）
 * 用动作名称 + 描述 + 标签 + 分类生成文本嵌入，构建向量索引
 */
async function ensureMotionIndex(): Promise<void> {
  if (motionIndexBuilt) return;

  // 为每个动作模板生成文本嵌入
  const items = [];
  for (const motion of MOTION_LIBRARY) {
    // 组合语义丰富的描述文本
    const text = `${motion.name} ${motion.description} ${motion.tags.join(' ')} ${motion.category}`;
    const embedding = await robomoAI.embedding.text({
      text,
      model: 'clip-vitb32',
    });
    items.push({
      id: motion.id,
      vector: embedding.vector,
      metadata: {
        name: motion.name,
        category: motion.category,
        description: motion.description,
        tags: motion.tags,
        duration: motion.duration,
      },
    });
  }

  // 构建向量索引
  await robomoAI.retrieval.buildIndex({
    indexName: 'motion-library',
    items,
    metric: 'cosine',
  });

  motionIndexBuilt = true;
}

/**
 * 语义搜索动作模板
 * 用自然语言描述查找最相关的动作
 *
 * @param query 自然语言查询，如"一个挥手打招呼的动作"
 * @param options.topK 返回前 K 个结果
 * @param options.category 可选分类过滤
 * @param options.robotType 可选机器人类型过滤
 */
export async function searchMotionsSemantic(
  query: string,
  options: {
    topK?: number;
    category?: MotionCategory;
    robotType?: RobotType;
  } = {}
): Promise<SemanticSearchResult[]> {
  await ensureMotionIndex();

  const topK = options.topK ?? 6;

  // 执行向量检索
  const queryEmbedding = await robomoAI.embedding.text({
    text: query,
    model: 'clip-vitb32',
  });

  const searchResult = await robomoAI.retrieval.search({
    query: queryEmbedding.vector,
    indexName: 'motion-library',
    topK: topK * 2, // 多取一些，留给出过滤
    threshold: 0.25,
  });

  // 映射回动作模板
  let results: SemanticSearchResult[] = searchResult.items
    .map(item => {
      const template = MOTION_LIBRARY.find(m => m.id === item.id);
      if (!template) return null;
      return {
        template,
        similarity: item.score,
      };
    })
    .filter((r): r is SemanticSearchResult => r !== null);

  // 机器人类型过滤
  if (options.robotType) {
    results = results.filter(r => r.template.robotTypes.includes(options.robotType!));
  }

  // 分类过滤
  if (options.category) {
    results = results.filter(r => r.template.category === options.category);
  }

  return results.slice(0, topK);
}

/**
 * 查找与给定动作最相似的动作
 * 用于"找类似动作"的场景
 */
export async function findSimilarMotions(
  motionId: string,
  options: { topK?: number; sameCategory?: boolean } = {}
): Promise<SemanticSearchResult[]> {
  const motion = MOTION_LIBRARY.find(m => m.id === motionId);
  if (!motion) return [];

  // 用动作本身的描述作为查询
  const query = `${motion.name} ${motion.description} ${motion.tags.join(' ')}`;
  const results = await searchMotionsSemantic(query, {
    topK: (options.topK ?? 5) + 1,
    category: options.sameCategory ? motion.category : undefined,
  });

  // 排除自身
  return results.filter(r => r.template.id !== motionId);
}

/**
 * 重置动作库索引（测试/调试用）
 */
export function _resetMotionIndex(): void {
  motionIndexBuilt = false;
}
