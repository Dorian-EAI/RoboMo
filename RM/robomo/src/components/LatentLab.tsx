// ===== LatentLab — 隐空间表征学习演示实验室 =====
// RoboMo v6.1 新增：交互式体验语义检索、模板推荐、视觉推断等隐空间能力
// 类似 SettingsDialog 的浮层面板，可从顶栏打开

import { useState, useCallback } from 'react';
import {
  Brain, X, Lightbulb, Search, Target, Eye, Palette,
  Loader, Sparkles, Film, Box, Tag, CircleX,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { robomoAI } from '../ai';
import {
  searchMotionsSemantic,
  MOTION_LIBRARY,
  getAllCategories,
} from '../robot/motion-library';
import {
  recommendTemplates,
  matchAmbience,
  PROMOTIONAL_TEMPLATES,
  TEMPLATE_CATEGORIES,
} from '../robot/promo-templates';
import type { MotionCategory } from '../robot/motion-library';

interface LatentLabProps {
  open: boolean;
  onClose: () => void;
}

type TabKey = 'motion-search' | 'template-recommend' | 'vision-infer' | 'ambience';

const TABS: Array<{ key: TabKey; label: string; Icon: LucideIcon; desc: string }> = [
  { key: 'motion-search', label: '动作语义检索', Icon: Search, desc: '用自然语言找动作' },
  { key: 'template-recommend', label: '模板智能推荐', Icon: Target, desc: '场景匹配模板' },
  { key: 'vision-infer', label: '视觉推断', Icon: Eye, desc: '材料/角色识别' },
  { key: 'ambience', label: '氛围匹配', Icon: Palette, desc: '环境风格推荐' },
];

export function LatentLab({ open, onClose }: LatentLabProps) {
  const [tab, setTab] = useState<TabKey>('motion-search');

  if (!open) return null;

  return (
    <div className="latent-lab-overlay" onClick={onClose}>
      <div className="latent-lab-modal" onClick={e => e.stopPropagation()}>
        <div className="latent-lab-header">
          <div className="latent-lab-title">
            <span className="latent-lab-icon"><Brain size={28} strokeWidth={1.8} /></span>
            <div>
              <h2>隐空间实验室</h2>
              <p>体验基于 DINOv2 / CLIP 的语义检索与视觉推断能力</p>
            </div>
          </div>
          <button className="latent-lab-close" onClick={onClose}><X size={18} strokeWidth={1.8} /></button>
        </div>

        <div className="latent-lab-tabs">
          {TABS.map(t => (
            <button
              key={t.key}
              className={`latent-lab-tab ${tab === t.key ? 'active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              <span className="tab-icon"><t.Icon size={18} strokeWidth={1.8} /></span>
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </div>

        <div className="latent-lab-content">
          {tab === 'motion-search' && <MotionSearchDemo />}
          {tab === 'template-recommend' && <TemplateRecommendDemo />}
          {tab === 'vision-infer' && <VisionInferDemo />}
          {tab === 'ambience' && <AmbienceMatchDemo />}
        </div>

        <div className="latent-lab-footer">
          <span className="lab-hint">
            <Lightbulb size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />当前为 Mock 版本，接入真实 DINOv2 / CLIP 模型后效果更精准
          </span>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// 动作语义检索演示
// ============================================================

function MotionSearchDemo() {
  const [query, setQuery] = useState('一个挥手打招呼的动作');
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<MotionCategory | 'all'>('all');

  const categories = getAllCategories();

  const quickQueries = [
    '挥手打招呼',
    '抓取搬运',
    '焊接演示',
    '舞蹈动作',
    '全轴展示',
    '螺旋拧螺丝',
  ];

  const doSearch = useCallback(async () => {
    if (!query.trim()) return;
    setLoading(true);
    setSearched(true);
    try {
      const res = await searchMotionsSemantic(query.trim(), {
        topK: 6,
        category: selectedCategory === 'all' ? undefined : selectedCategory,
      });
      setResults(res);
    } catch (err) {
      console.error('Motion search failed:', err);
    } finally {
      setLoading(false);
    }
  }, [query, selectedCategory]);

  return (
    <div className="lab-section">
      <div className="lab-section-header">
        <h3><Search size={20} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:6}} />动作语义检索</h3>
        <p>用自然语言描述你想要的动作，系统在隐空间中找到最相似的动作模板</p>
      </div>

      <div className="lab-search-row">
        <input
          type="text"
          className="lab-search-input"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && doSearch()}
          placeholder="描述动作，如：一个挥手打招呼的动作"
        />
        <button
          className="btn btn-primary"
          onClick={doSearch}
          disabled={loading || !query.trim()}
        >
          {loading ? '检索中...' : '搜索'}
        </button>
      </div>

      <div className="lab-quick-queries">
        <span className="quick-label">试试：</span>
        {quickQueries.map(q => (
          <button
            key={q}
            className="quick-chip"
            onClick={() => { setQuery(q); }}
          >
            {q}
          </button>
        ))}
      </div>

      <div className="lab-filter-row">
        <span className="filter-label">分类过滤：</span>
        <button
          className={`filter-chip ${selectedCategory === 'all' ? 'active' : ''}`}
          onClick={() => setSelectedCategory('all')}
        >
          全部 ({MOTION_LIBRARY.length})
        </button>
        {categories.map(cat => (
          <button
            key={cat.category}
            className={`filter-chip ${selectedCategory === cat.category ? 'active' : ''}`}
            onClick={() => setSelectedCategory(cat.category)}
          >
            {cat.label} ({cat.count})
          </button>
        ))}
      </div>

      <div className="lab-results">
        {loading && <div className="lab-loading"><Loader size={16} strokeWidth={1.8} className="spin-icon" style={{verticalAlign:'middle', marginRight:6}} />正在隐空间中检索...</div>}

        {!loading && !searched && (
          <div className="lab-empty">
            <div className="empty-icon"><Search size={32} strokeWidth={1.8} /></div>
            <p>输入动作描述，体验语义检索</p>
            <p className="empty-hint">
              动作库共 {MOTION_LIBRARY.length} 个动作模板，支持模糊语义匹配
            </p>
          </div>
        )}

        {!loading && searched && results.length === 0 && (
          <div className="lab-empty">
            <div className="empty-icon"><CircleX size={32} strokeWidth={1.8} /></div>
            <p>没有找到匹配的动作</p>
            <p className="empty-hint">试试换个描述词，或取消分类过滤</p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <div className="result-grid">
            {results.map((r, idx) => (
              <div key={r.template.id} className="result-card">
                <div className="result-rank">#{idx + 1}</div>
                <div className="result-info">
                  <div className="result-name">{r.template.name}</div>
                  <div className="result-meta">
                    <span className="result-cat">
                      {categories.find(c => c.category === r.template.category)?.label || r.template.category}
                    </span>
                    <span className="result-dur">{r.template.duration}s</span>
                  </div>
                  <div className="result-desc">{r.template.description}</div>
                </div>
                <div className="result-score">
                  <div className="score-bar">
                    <div
                      className="score-fill"
                      style={{ width: `${r.similarity * 100}%` }}
                    />
                  </div>
                  <span className="score-text">{(r.similarity * 100).toFixed(0)}%</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// 模板智能推荐演示
// ============================================================

function TemplateRecommendDemo() {
  const [sceneType, setSceneType] = useState('产品发布');
  const [actionType, setActionType] = useState('抓取搬运');
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const sceneOptions = ['产品发布', '客户演示', '社媒短视频', '参数展示', '工业现场', '实验室'];
  const actionOptions = ['抓取搬运', '焊接', '装配', '检测巡检', '全轴展示', '码垛'];

  const doRecommend = useCallback(async () => {
    setLoading(true);
    setSearched(true);
    try {
      const res = await recommendTemplates({
        sceneType,
        actionType,
        topK: 4,
      });
      setResults(res);
    } catch (err) {
      console.error('Template recommend failed:', err);
    } finally {
      setLoading(false);
    }
  }, [sceneType, actionType]);

  return (
    <div className="lab-section">
      <div className="lab-section-header">
        <h3><Target size={20} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:6}} />宣发模板智能推荐</h3>
        <p>告诉我们你的场景和动作，AI 为你匹配最合适的宣发模板</p>
      </div>

      <div className="lab-form-row">
        <div className="lab-form-item">
          <label>场景类型</label>
          <div className="chip-group">
            {sceneOptions.map(s => (
              <button
                key={s}
                className={`option-chip ${sceneType === s ? 'active' : ''}`}
                onClick={() => setSceneType(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="lab-form-row">
        <div className="lab-form-item">
          <label>动作类型</label>
          <div className="chip-group">
            {actionOptions.map(a => (
              <button
                key={a}
                className={`option-chip ${actionType === a ? 'active' : ''}`}
                onClick={() => setActionType(a)}
              >
                {a}
              </button>
            ))}
          </div>
        </div>
      </div>

      <button
        className="btn btn-primary btn-block"
        onClick={doRecommend}
        disabled={loading}
      >
        {loading ? '推荐中...' : <><Sparkles size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />智能推荐模板</>}
      </button>

      <div className="lab-results">
        {!loading && !searched && (
          <div className="lab-empty">
            <div className="empty-icon"><Target size={32} strokeWidth={1.8} /></div>
            <p>选择场景和动作，获取个性化推荐</p>
          </div>
        )}

        {loading && <div className="lab-loading"><Loader size={16} strokeWidth={1.8} className="spin-icon" style={{verticalAlign:'middle', marginRight:6}} />正在匹配最佳模板...</div>}

        {!loading && searched && results.length > 0 && (
          <div className="template-results">
            {results.map((r, idx) => (
              <div key={r.template.id} className="template-card">
                <div className="template-badge">推荐 #{idx + 1}</div>
                <div className="template-icon">{r.template.icon || <Film size={24} strokeWidth={1.8} />}</div>
                <div className="template-name">{r.template.name}</div>
                <div className="template-cat">
                  {TEMPLATE_CATEGORIES.find(c => c.id === r.template.category)?.name || r.template.category}
                </div>
                <div className="template-desc">{r.template.description}</div>
                <div className="template-match">
                  <div className="match-score">
                    <span className="match-value">{(r.matchScore * 100).toFixed(0)}%</span>
                    <span className="match-label">匹配度</span>
                  </div>
                  <div className="match-reason">{r.matchReason}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// 视觉推断演示
// ============================================================

function VisionInferDemo() {
  const [inferType, setInferType] = useState<'material' | 'role'>('material');
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  // Mock 图像选择（用颜色块代表不同物体图像）
  const mockImages = [
    { id: 'metal', name: '金属零件', color: 'linear-gradient(135deg, #71717a, #a1a1aa)', tags: ['钢', '银色', '工业'] },
    { id: 'plastic', name: '塑料外壳', color: 'linear-gradient(135deg, #e5e7eb, #f3f4f6)', tags: ['白色', '光滑', 'ABS'] },
    { id: 'wood', name: '木质工作台', color: 'linear-gradient(135deg, #a16207, #ca8a04)', tags: ['木纹', '棕色', '自然'] },
    { id: 'glass', name: '玻璃罩', color: 'linear-gradient(135deg, #e0f2fe, #bae6fd)', tags: ['透明', '反光', '玻璃'] },
  ];

  const [selectedImage, setSelectedImage] = useState('metal');

  const doInfer = useCallback(async () => {
    setLoading(true);
    setSearched(true);
    try {
      // Mock 图像 data URL（用一个简单的占位图）
      const mockDataUrl = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Crect width='200' height='200' fill='%23${selectedImage === 'metal' ? '71717a' : selectedImage === 'plastic' ? 'e5e7eb' : selectedImage === 'wood' ? 'a16207' : 'e0f2fe'}'/%3E%3C/svg%3E`;

      if (inferType === 'material') {
        const res = await robomoAI.visionInfer.material({
          image: mockDataUrl,
          topK: 5,
        });
        setResult(res);
      } else {
        const res = await robomoAI.visionInfer.role({
          image: mockDataUrl,
          topK: 5,
          sceneContext: '工业机器人工作场景',
        });
        setResult(res);
      }
    } catch (err) {
      console.error('Vision infer failed:', err);
    } finally {
      setLoading(false);
    }
  }, [inferType, selectedImage]);

  return (
    <div className="lab-section">
      <div className="lab-section-header">
        <h3><Eye size={20} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:6}} />视觉推断</h3>
        <p>基于 DINOv2 视觉编码器 + 轻量任务头，从图像推断物体材料和功能角色</p>
      </div>

      <div className="lab-toggle-row">
        <button
          className={`toggle-btn ${inferType === 'material' ? 'active' : ''}`}
          onClick={() => { setInferType('material'); setSearched(false); setResult(null); }}
        >
          <Box size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />材料推断
        </button>
        <button
          className={`toggle-btn ${inferType === 'role' ? 'active' : ''}`}
          onClick={() => { setInferType('role'); setSearched(false); setResult(null); }}
        >
          <Tag size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />角色推断
        </button>
      </div>

      <div className="lab-form-item">
        <label>选择测试图像</label>
        <div className="image-grid">
          {mockImages.map(img => (
            <button
              key={img.id}
              className={`image-option ${selectedImage === img.id ? 'selected' : ''}`}
              onClick={() => setSelectedImage(img.id)}
            >
              <div className="image-preview" style={{ background: img.color }} />
              <span className="image-name">{img.name}</span>
            </button>
          ))}
        </div>
      </div>

      <button
        className="btn btn-primary btn-block"
        onClick={doInfer}
        disabled={loading}
      >
        {loading ? '推断中...' : <><Search size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />开始{inferType === 'material' ? '材料' : '角色'}推断</>}
      </button>

      <div className="lab-results">
        {!loading && !searched && (
          <div className="lab-empty">
            <div className="empty-icon"><Eye size={32} strokeWidth={1.8} /></div>
            <p>选择图像，体验视觉推断</p>
            <p className="empty-hint">
              基于冻结的视觉编码器 + 训练好的分类头
            </p>
          </div>
        )}

        {loading && <div className="lab-loading"><Loader size={16} strokeWidth={1.8} className="spin-icon" style={{verticalAlign:'middle', marginRight:6}} />正在提取视觉特征并推断...</div>}

        {!loading && searched && result && (
          <div className="infer-result">
            <div className="infer-main">
              <div className="infer-predicted">
                <span className="infer-label">预测结果</span>
                <span className="infer-value">
                  {inferType === 'material' ? result.predicted : result.predicted}
                </span>
                <span className="infer-conf">
                  置信度 {(result.confidence * 100).toFixed(0)}%
                </span>
              </div>
            </div>

            <div className="infer-topk">
              <div className="infer-topk-title">Top-K 排行</div>
              {result.topK?.map((item: any, idx: number) => (
                <div key={idx} className="infer-topk-item">
                  <span className="topk-rank">#{idx + 1}</span>
                  <span className="topk-name">
                    {inferType === 'material' ? item.category : item.role}
                  </span>
                  <div className="topk-bar">
                    <div
                      className="topk-fill"
                      style={{ width: `${item.score * 100}%` }}
                    />
                  </div>
                  <span className="topk-score">{(item.score * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>

            <div className="infer-model">
              模型：{result.model}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// 环境氛围匹配演示
// ============================================================

function AmbienceMatchDemo() {
  const [sceneDesc, setSceneDesc] = useState('产品发布视频，科技感，现代工业');
  const [actionType, setActionType] = useState('全轴展示');
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const scenePresets = [
    { label: '科技发布', value: '产品发布视频，科技感，未来感' },
    { label: '工业现场', value: '工厂车间，工业制造，生产线' },
    { label: '社媒短视频', value: '抖音短视频，快节奏，炫酷' },
    { label: '实验室', value: '科研实验室，干净精密，医疗检测' },
  ];

  const doMatch = useCallback(async () => {
    setLoading(true);
    setSearched(true);
    try {
      const res = await matchAmbience(sceneDesc, actionType);
      setResults(res);
    } catch (err) {
      console.error('Ambience match failed:', err);
    } finally {
      setLoading(false);
    }
  }, [sceneDesc, actionType]);

  const styleColors: Record<string, string> = {
    'tech-blue': 'linear-gradient(135deg, #1e40af, #3b82f6)',
    'warm-orange': 'linear-gradient(135deg, #c2410c, #f97316)',
    'factory': 'linear-gradient(135deg, #44403c, #78716c)',
    'lab': 'linear-gradient(135deg, #f1f5f9, #e2e8f0)',
    'showroom': 'linear-gradient(135deg, #1e293b, #334155)',
    'nature-green': 'linear-gradient(135deg, #166534, #22c55e)',
    'dark-mode': 'linear-gradient(135deg, #0f172a, #1e293b)',
  };

  return (
    <div className="lab-section">
      <div className="lab-section-header">
        <h3><Palette size={20} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:6}} />环境氛围智能匹配</h3>
        <p>根据场景内容和动作类型，自动推荐最合适的环境风格和光照</p>
      </div>

      <div className="lab-form-item">
        <label>场景描述</label>
        <input
          type="text"
          className="lab-input"
          value={sceneDesc}
          onChange={e => setSceneDesc(e.target.value)}
          placeholder="描述你的场景氛围"
        />
      </div>

      <div className="lab-quick-queries">
        <span className="quick-label">快速选择：</span>
        {scenePresets.map(p => (
          <button
            key={p.label}
            className="quick-chip"
            onClick={() => setSceneDesc(p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="lab-form-item">
        <label>动作类型</label>
        <input
          type="text"
          className="lab-input"
          value={actionType}
          onChange={e => setActionType(e.target.value)}
          placeholder="如：抓取搬运、焊接、展示"
        />
      </div>

      <button
        className="btn btn-primary btn-block"
        onClick={doMatch}
        disabled={loading || !sceneDesc.trim()}
      >
        {loading ? '匹配中...' : <><Palette size={14} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:4}} />匹配环境风格</>}
      </button>

      <div className="lab-results">
        {!loading && !searched && (
          <div className="lab-empty">
            <div className="empty-icon"><Palette size={32} strokeWidth={1.8} /></div>
            <p>输入场景描述，获取环境风格推荐</p>
          </div>
        )}

        {loading && <div className="lab-loading"><Loader size={16} strokeWidth={1.8} className="spin-icon" style={{verticalAlign:'middle', marginRight:6}} />正在匹配最佳氛围...</div>}

        {!loading && searched && results.length > 0 && (
          <div className="ambience-results">
            {results.map((r, idx) => (
              <div key={r.style} className={`ambience-card ${idx === 0 ? 'top' : ''}`}>
                <div
                  className="ambience-preview"
                  style={{ background: styleColors[r.style] || '#666' }}
                >
                  {idx === 0 && <span className="ambience-top-badge">最佳匹配</span>}
                </div>
                <div className="ambience-info">
                  <div className="ambience-name">{r.name}</div>
                  <div className="ambience-reason">{r.matchReason}</div>
                  <div className="ambience-score">
                    <div className="score-bar small">
                      <div
                        className="score-fill"
                        style={{ width: `${r.matchScore * 100}%` }}
                      />
                    </div>
                    <span>{(r.matchScore * 100).toFixed(0)}%</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
