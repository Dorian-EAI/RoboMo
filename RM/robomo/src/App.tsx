import { useCallback, useRef, useEffect, useState } from 'react';
import {
  FileText, FolderOpen, Folder, Pencil, Save, Upload,
  SlidersHorizontal, Sparkles, Brain, Settings, Check, Box, ListTodo
} from 'lucide-react';
import { Viewport } from './components/Viewport';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { Timeline } from './components/Timeline';
import { SettingsDialog } from './components/SettingsDialog';
import { WelcomeScreen } from './components/WelcomeScreen';
import { LatentLab } from './components/LatentLab';
import { RoomPreview } from './room/RoomPreview';
import { TaskCenter } from './components/TaskCenter';
import { useAppStore } from './store';

export default function App() {
  const openSettings = useAppStore(s => s.openSettings);
  const saveProject = useAppStore(s => s.saveProject);
  const loadProject = useAppStore(s => s.loadProject);
  const newProject = useAppStore(s => s.newProject);
  const toggleUIMode = useAppStore(s => s.toggleUIMode);
  const uiMode = useAppStore(s => s.uiMode);
  const projectName = useAppStore(s => s.projectName);
  const setProjectName = useAppStore(s => s.setProjectName);
  const saveProjectToLocal = useAppStore(s => s.saveProjectToLocal);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const [savingLocal, setSavingLocal] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [tempName, setTempName] = useState('');
  const [showLatentLab, setShowLatentLab] = useState(false);
  const [showRoomPreview, setShowRoomPreview] = useState(false);
  const [showTaskCenter, setShowTaskCenter] = useState(false);
  const closeTaskCenter = useCallback(() => setShowTaskCenter(false), []);

  // 首次加载显示欢迎页
  useEffect(() => {
    const hasSeen = localStorage.getItem('robomo-welcome-seen');
    if (!hasSeen) {
      setShowWelcome(true);
      localStorage.setItem('robomo-welcome-seen', '1');
    }
  }, []);

  const handleNew = () => {
    setShowWelcome(true);
  };

  const handleSaveLocal = async () => {
    setSavingLocal(true);
    try {
      await saveProjectToLocal(viewportCanvasRef.current);
      // 保存成功提示
      const btn = document.createElement('div');
      btn.textContent = '✅ 已保存到本地';
      btn.style.cssText = 'position:fixed;top:50px;left:50%;transform:translateX(-50%);background:var(--success);color:white;padding:8px 16px;border-radius:8px;z-index:9999;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
      document.body.appendChild(btn);
      setTimeout(() => btn.remove(), 1500);
    } catch (err) {
      alert('保存失败：' + (err as Error).message);
    } finally {
      setSavingLocal(false);
    }
  };

  const startEditName = () => {
    setTempName(projectName);
    setEditingName(true);
  };

  const finishEditName = () => {
    if (tempName.trim()) {
      setProjectName(tempName.trim());
    }
    setEditingName(false);
  };

  const handleLoad = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    const file = files.find(candidate => /\.json$/i.test(candidate.name));
    if (file) {
      try {
        await loadProject(file, files.filter(candidate => /\.(stl|glb)$/i.test(candidate.name)));
      } catch (err) {
        alert('加载项目失败：' + (err as Error).message);
      }
    }
    e.target.value = '';
  };

  // 全局快捷键
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showRoomPreview || showLatentLab || showTaskCenter) return;
      const state = useAppStore.getState();

      // Ctrl/Cmd + Z: 撤销
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        state.undo();
        return;
      }

      // Ctrl/Cmd + Shift + Z: 重做
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && e.shiftKey) {
        e.preventDefault();
        state.redo();
        return;
      }

      // Ctrl/Cmd + E: 打开导出面板
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'e' || e.key === 'E')) {
        const target = e.target as HTMLElement | null;
        if (showWelcome || state.isSettingsOpen || target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('robomo:open-export'));
        return;
      }

      // Ctrl/Cmd + S: 保存项目
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        state.saveProject();
        return;
      }

      // Space: 播放/暂停
      if (e.code === 'Space' && !e.target || (e.target as HTMLElement)?.tagName !== 'INPUT') {
        if (e.code === 'Space') {
          e.preventDefault();
          state.togglePlay();
          return;
        }
      }

      // Tab: 切换简单/专业模式
      if (e.key === 'Tab' && !(e.target as HTMLElement)?.closest('input, textarea')) {
        e.preventDefault();
        state.toggleUIMode();
        return;
      }

      // K: 添加关键帧
      if (e.key === 'k' || e.key === 'K') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.addKeyframeAtCurrent();
          return;
        }
      }

      // Delete/Backspace: 删除选中关键帧
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          if (state.selectedKeyframes.length > 0 || state.selectedKeyframe) {
            state.deleteSelectedKeyframes();
          }
          return;
        }
      }

      // Ctrl+C: 复制选中关键帧
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          if (state.selectedKeyframes.length > 0) {
            state.copySelectedKeyframes();
          }
          return;
        }
      }

      // Ctrl+V: 粘贴关键帧
      if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          if (state.clipboardKeyframes) {
            state.pasteKeyframes();
          }
          return;
        }
      }

      // 0: 复位关节
      if (e.key === '0') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.resetJoints();
          return;
        }
      }

      // L: 切换循环播放
      if (e.key === 'l' || e.key === 'L') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.toggleLoop();
          return;
        }
      }

      // Home: 跳到开始
      if (e.key === 'Home') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.setCurrentTime(0);
          return;
        }
      }

      // End: 跳到结尾
      if (e.key === 'End') {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.setCurrentTime(state.timeline.duration);
          return;
        }
      }

      // 左箭头: 上一个关键帧
      if (e.key === 'ArrowLeft' && !e.shiftKey) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.goToPrevKeyframe();
          return;
        }
      }

      // 右箭头: 下一个关键帧
      if (e.key === 'ArrowRight' && !e.shiftKey) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          state.goToNextKeyframe();
          return;
        }
      }

      // Shift + 左箭头: 后退 0.1s
      if (e.key === 'ArrowLeft' && e.shiftKey) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          const newTime = Math.max(0, state.currentTime - 0.1);
          state.setCurrentTime(newTime);
          return;
        }
      }

      // Shift + 右箭头: 前进 0.1s
      if (e.key === 'ArrowRight' && e.shiftKey) {
        if (!(e.target as HTMLElement)?.closest('input, textarea')) {
          e.preventDefault();
          const newTime = Math.min(state.timeline.duration, state.currentTime + 0.1);
          state.setCurrentTime(newTime);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showRoomPreview, showLatentLab, showWelcome, showTaskCenter]);

  return (
    <div className="app">
      <div className="app-ambient-pink" />
      <div className="topbar">
        <div className="topbar__left">
          <div className="brand">
            <img src="/robomo-logo.svg" alt="RoboMo — Robotic Motion Movie" className="brand__logo" />
            <span className="brand__name">RoboMo</span>
            <span className="brand__badge">v1.0 Beta</span>
          </div>
          <button className="icon-btn" title="新建项目" onClick={handleNew}>
            <FileText size={16} strokeWidth={1.8} />
          </button>
          <button className="icon-btn" title="打开项目" onClick={handleLoad}>
            <FolderOpen size={16} strokeWidth={1.8} />
          </button>
          {editingName ? (
            <input
              className="project-name-input"
              value={tempName}
              onChange={e => setTempName(e.target.value)}
              onBlur={finishEditName}
              onKeyDown={e => { if (e.key === 'Enter') finishEditName(); if (e.key === 'Escape') setEditingName(false); }}
              autoFocus
            />
          ) : (
            <div className="project-name" onClick={startEditName} title="点击重命名">
              {projectName}
            </div>
          )}
          <button className="btn btn--ghost" onClick={handleSaveLocal} disabled={savingLocal}>
            <Save size={14} strokeWidth={1.8} />
            {savingLocal ? '保存中' : '保存'}
          </button>
          <button className="btn btn--primary" onClick={saveProject}>
            <Upload size={14} strokeWidth={1.8} />
            导出
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".robomo.json,.json,.stl,.glb"
            multiple
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
        <div className="topbar__right">
          <div className="status-dots">
            <div className="status-dot status-dot--ok" title="渲染就绪"></div>
            <div className="status-dot status-dot--info" title="本地存储已启用"></div>
          </div>
          <div className="mode-toggle">
            <button className={`mode-toggle__btn ${uiMode === 'simple' ? 'mode-toggle__btn--active' : ''}`} onClick={toggleUIMode}>
              <Sparkles size={14} strokeWidth={1.8} />
              简单
            </button>
            <button className={`mode-toggle__btn ${uiMode === 'pro' ? 'mode-toggle__btn--active' : ''}`} onClick={toggleUIMode}>
              <SlidersHorizontal size={14} strokeWidth={1.8} />
              专业
            </button>
          </div>
          <button className="icon-btn" title="Antara 房间预览" onClick={() => setShowRoomPreview(true)}>
            <Box size={16} strokeWidth={1.8} />
          </button>
          <button className="icon-btn" title="任务中心" onClick={() => setShowTaskCenter(true)}>
            <ListTodo size={16} strokeWidth={1.8} />
          </button>
          <button className="icon-btn" title="AI 实验室" onClick={() => setShowLatentLab(true)}>
            <Brain size={16} strokeWidth={1.8} />
          </button>
          <button className="icon-btn" title="设置" onClick={openSettings}>
            <Settings size={16} strokeWidth={1.8} />
          </button>
        </div>
      </div>
      <div className="workspace">
        <LeftPanel />
        <Viewport canvasRef={viewportCanvasRef} />
        <RightPanel />
      </div>
      <Timeline />
      <SettingsDialog />
      <LatentLab open={showLatentLab} onClose={() => setShowLatentLab(false)} />
      <RoomPreview open={showRoomPreview} onClose={() => setShowRoomPreview(false)} />
      <TaskCenter open={showTaskCenter} onClose={closeTaskCenter} />
      {showWelcome && <WelcomeScreen onClose={() => setShowWelcome(false)} />}
    </div>
  );
}
