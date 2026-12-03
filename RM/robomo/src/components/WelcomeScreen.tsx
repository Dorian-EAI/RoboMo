import { useState, useEffect, useRef } from 'react';
import {
  Bot, X, Sparkles, SlidersHorizontal, Ruler, FolderOpen,
  Film, Clock, Loader, Inbox, Rocket, Zap, BarChart3,
  Lightbulb, Search, Hand, Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '../store';
import { PROMOTIONAL_TEMPLATES, TEMPLATE_CATEGORIES } from '../robot/promo-templates';

interface WelcomeScreenProps {
  onClose: () => void;
}

interface LocalProject {
  id: string;
  name: string;
  updatedAt: number;
  duration: number;
  thumbnail?: string;
  robotName: string;
}

export function WelcomeScreen({ onClose }: WelcomeScreenProps) {
  const newProject = useAppStore(s => s.newProject);
  const loadProject = useAppStore(s => s.loadProject);
  const loadProjectFromLocal = useAppStore(s => s.loadProjectFromLocal);
  const listLocalProjects = useAppStore(s => s.listLocalProjects);
  const deleteLocalProject = useAppStore(s => s.deleteLocalProject);
  const applyPromoTemplate = useAppStore(s => s.applyPromoTemplate);
  const setUIMode = useAppStore(s => s.setUIMode);

  const [tab, setTab] = useState<'start' | 'templates' | 'recent'>('start');
  const [localProjects, setLocalProjects] = useState<LocalProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedCat, setSelectedCat] = useState('all');
  const urdfInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);

  const TEMPLATE_ICON_MAP: Record<string, LucideIcon> = {
    Sparkles, Rocket, Film, BarChart3, Zap, Lightbulb,
    Search, Hand, Smartphone,
  };
  const getTemplateIcon = (key: string) => TEMPLATE_ICON_MAP[key] || Sparkles;

  // 加载本地项目列表
  const refreshLocalProjects = async () => {
    setLoadingProjects(true);
    try {
      const projects = await listLocalProjects();
      setLocalProjects(projects.map((p: any) => ({
        id: p.id,
        name: p.name,
        updatedAt: p.updatedAt,
        duration: p.duration,
        thumbnail: p.thumbnail,
        robotName: p.robotName,
      })));
    } catch {
      // IndexedDB 可能不可用
    } finally {
      setLoadingProjects(false);
    }
  };

  useEffect(() => {
    if (tab === 'recent') {
      refreshLocalProjects();
    }
  }, [tab]);

  const handleNewBlank = (mode: 'simple' | 'pro') => {
    setUIMode(mode);
    newProject();
    onClose();
  };

  const handleURDFClick = () => {
    urdfInputRef.current?.click();
  };

  const handleURDFChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      alert('URDF 导入功能：请在左侧「模型源」面板中上传 URDF 文件');
      newProject();
      onClose();
    }
    e.target.value = '';
  };

  const handleOpenProject = () => {
    projectInputRef.current?.click();
  };

  const handleProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await loadProject(file);
      onClose();
    }
    e.target.value = '';
  };

  const handleOpenLocalProject = async (id: string) => {
    try {
      await loadProjectFromLocal(id);
      onClose();
    } catch (err) {
      alert('打开项目失败：' + (err as Error).message);
    }
  };

  const handleDeleteLocal = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('确定删除此项目？此操作不可撤销。')) return;
    await deleteLocalProject(id);
    refreshLocalProjects();
  };

  const handleTemplate = (templateId: string) => {
    newProject();
    setTimeout(() => {
      applyPromoTemplate(templateId);
      onClose();
    }, 50);
  };

  const filteredTemplates = selectedCat === 'all'
    ? PROMOTIONAL_TEMPLATES
    : PROMOTIONAL_TEMPLATES.filter(t => t.category === selectedCat);

  return (
    <div className="welcome-overlay glass-overlay" onClick={onClose}>
      <div className="welcome-dialog glass-panel" onClick={e => e.stopPropagation()}>
        {/* 头部 */}
        <div className="welcome-header">
          <div className="welcome-logo">
            <div className="welcome-logo-icon"><img src="/robomo-logo.svg" alt="RoboMo — Robotic Motion Movie" style={{ width: 32, height: 32, objectFit: 'contain' }} /></div>
            <div>
              <div className="welcome-title gradient-text">RoboMo</div>
              <div className="welcome-subtitle">Robotic Motion Movie · 从机器运动到影像创作</div>
            </div>
          </div>
          <button className="welcome-close neu-btn" onClick={onClose} title="关闭"><X size={18} strokeWidth={1.8} /></button>
        </div>

        {/* 标签 */}
        <div className="welcome-tabs">
          <button className={`welcome-tab ${tab==='start'?'active':''}`} onClick={() => setTab('start')}>
            快速开始
            {tab==='start' && <span className="welcome-tab-underline" />}
          </button>
          <button className={`welcome-tab ${tab==='templates'?'active':''}`} onClick={() => setTab('templates')}>
            模板库
            {tab==='templates' && <span className="welcome-tab-underline" />}
          </button>
          <button className={`welcome-tab ${tab==='recent'?'active':''}`} onClick={() => setTab('recent')}>
            我的项目
            {tab==='recent' && <span className="welcome-tab-underline" />}
          </button>
        </div>

        {/* 内容 */}
        <div className="welcome-content glass-inset">
          {tab === 'start' && (
            <div className="welcome-start">
              <div className="start-grid">
                {/* 新建空白 - 简单模式 */}
                <div className="start-card glass-card" onClick={() => handleNewBlank('simple')}>
                  <div className="start-card-icon"><Sparkles size={28} strokeWidth={1.8} /></div>
                  <div className="start-card-title">简单模式</div>
                  <div className="start-card-desc">
                    模板化操作，快速出片<br/>
                    适合运营 / 市场人员
                  </div>
                  <div className="start-card-tag">推荐新手</div>
                </div>

                {/* 新建空白 - 专业模式 */}
                <div className="start-card glass-card" onClick={() => handleNewBlank('pro')}>
                  <div className="start-card-icon"><SlidersHorizontal size={28} strokeWidth={1.8} /></div>
                  <div className="start-card-title">专业模式</div>
                  <div className="start-card-desc">
                    完整关节控制 + IK + 物理<br/>
                    适合机器人工程师
                  </div>
                  <div className="start-card-tag pro-tag">高级</div>
                </div>

                {/* 从 URDF 导入 */}
                <div className="start-card glass-card" onClick={handleURDFClick}>
                  <div className="start-card-icon"><Ruler size={28} strokeWidth={1.8} /></div>
                  <div className="start-card-title">导入 URDF</div>
                  <div className="start-card-desc">
                    加载真实机器人模型<br/>
                    支持 .urdf / .xacro
                  </div>
                  <div className="start-card-tag">工程</div>
                </div>

                {/* 打开项目 */}
                <div className="start-card glass-card" onClick={handleOpenProject}>
                  <div className="start-card-icon"><FolderOpen size={28} strokeWidth={1.8} /></div>
                  <div className="start-card-title">打开项目文件</div>
                  <div className="start-card-desc">
                    打开 .robomo.json 项目文件<br/>
                    从其他设备导入
                  </div>
                  <div className="start-card-tag">本地文件</div>
                </div>
              </div>

              <div className="welcome-divider">
                <span>或</span>
              </div>

              <div className="welcome-actions">
                <button className="btn btn-primary neu-btn-primary" onClick={() => setTab('templates')}>
                  <Film size={16} strokeWidth={1.8} style={{ marginRight: 6, verticalAlign: 'middle' }} />从宣发模板开始
                </button>
                {localProjects.length > 0 && (
                  <button className="btn neu-btn" onClick={() => setTab('recent')}>
                    <Clock size={16} strokeWidth={1.8} style={{ marginRight: 6, verticalAlign: 'middle' }} />查看我的项目
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'templates' && (
            <div className="welcome-templates">
              <div className="template-cat-row">
                <button className={`cat-chip ${selectedCat==='all'?'active':''}`} onClick={() => setSelectedCat('all')}>
                  全部
                </button>
                {TEMPLATE_CATEGORIES.map(cat => {
                  const IconComp = getTemplateIcon(cat.icon);
                  return (
                    <button key={cat.id} className={`cat-chip ${selectedCat===cat.id?'active':''}`}
                      onClick={() => setSelectedCat(cat.id)}>
                      <IconComp size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{cat.name}
                    </button>
                  );
                })}
              </div>
              <div className="template-grid">
                {filteredTemplates.map(t => {
                  const IconComp = getTemplateIcon(t.icon);
                  return (
                    <div key={t.id} className="template-card glass-card" onClick={() => handleTemplate(t.id)}>
                      <div className="template-card-icon"><IconComp size={22} strokeWidth={1.8} /></div>
                    <div className="template-card-name">{t.name}</div>
                    <div className="template-card-desc">{t.description}</div>
                    <div className="template-card-meta">
                      <span><Clock size={10} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:2}} />{t.duration}s</span>
                      <span><Sparkles size={10} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:2}} />{t.effects.length} 特效</span>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'recent' && (
            <div className="welcome-recent">
              {loadingProjects ? (
                <div className="empty-state">
                  <div style={{fontSize:32, marginBottom:12, animation:'pulse-glow 1s infinite'}}><Loader size={32} strokeWidth={1.8} className="spin-icon" /></div>
                  <div style={{fontSize:13, color:'var(--text-secondary)'}}>加载中...</div>
                </div>
              ) : localProjects.length === 0 ? (
                <div className="empty-state">
                  <div style={{fontSize:48, marginBottom:16}}><Inbox size={48} strokeWidth={1.8} /></div>
                  <div style={{fontSize:14, color:'var(--text-secondary)', marginBottom:8}}>暂无本地项目</div>
                  <div style={{fontSize:12, color:'var(--text-muted)'}}>创建项目后点击「保存到本地」即可存储</div>
                </div>
              ) : (
                <div className="project-grid">
                  {localProjects.map(p => (
                    <div key={p.id} className="project-card glass-card" onClick={() => handleOpenLocalProject(p.id)}>
                      <div className="project-thumb">
                        {p.thumbnail ? (
                          <img src={p.thumbnail} alt={p.name} />
                        ) : (
                          <div className="project-thumb-placeholder"><Bot size={36} strokeWidth={1.8} /></div>
                        )}
                        <button className="project-delete" onClick={(e) => handleDeleteLocal(e, p.id)}
                          title="删除项目"><X size={14} strokeWidth={1.8} /></button>
                      </div>
                      <div className="project-info">
                        <div className="project-card-name">{p.name}</div>
                        <div className="project-card-meta">
                          <span>{p.duration?.toFixed?.(1) || '?'}s</span>
                          <span>·</span>
                          <span>{p.robotName || '机器人'}</span>
                        </div>
                        <div className="project-card-time mono">
                          {new Date(p.updatedAt).toLocaleString('zh-CN')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div style={{marginTop:16, textAlign:'center', display:'flex', gap:8, justifyContent:'center'}}>
                <button className="btn btn-sm neu-btn" onClick={handleOpenProject}>
                  <FolderOpen size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />导入项目文件
                </button>
                <button className="btn btn-sm btn-primary neu-btn-primary" onClick={() => { newProject(); onClose(); }}>
                  <Sparkles size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />新建项目
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 底部 */}
        <div className="welcome-footer">
          <div className="footer-version mono">RoboMo v1.0.0-beta</div>
          <div className="footer-links">
            <a href="#" onClick={e => { e.preventDefault(); alert('文档即将上线'); }}>使用文档</a>
            <a href="#" onClick={e => { e.preventDefault(); alert('反馈通道即将上线'); }}>问题反馈</a>
          </div>
        </div>

        <input
          ref={urdfInputRef}
          type="file"
          accept=".urdf,.xacro,.xml"
          style={{display:'none'}}
          onChange={handleURDFChange}
        />
        <input
          ref={projectInputRef}
          type="file"
          accept=".robomo.json,.json"
          style={{display:'none'}}
          onChange={handleProjectFile}
        />
      </div>
    </div>
  );
}
