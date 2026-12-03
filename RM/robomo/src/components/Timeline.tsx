import { useRef, useState, useEffect, useMemo } from 'react';
import {
  Undo2, Redo2, SkipBack, Play, Pause, SkipForward, Repeat,
  Camera, Trash2, Magnet, ClipboardList, Pin, Diamond,
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut,
  PanelRightClose, PanelRightOpen,
} from 'lucide-react';
import { useAppStore } from '../store';
import type { Track } from '../robot/robot-timeline';

export function Timeline() {
  const timeline = useAppStore(s => s.timeline);
  const uiMode = useAppStore(s => s.uiMode);
  const currentTime = useAppStore(s => s.currentTime);
  const isPlaying = useAppStore(s => s.isPlaying);
  const selectedKeyframe = useAppStore(s => s.selectedKeyframe);
  const playSpeed = useAppStore(s => s.playSpeed);
  const loopPlay = useAppStore(s => s.loopPlay);
  const toggleLoop = useAppStore(s => s.toggleLoop);
  const canUndo = useAppStore(s => s.canUndo);
  const canRedo = useAppStore(s => s.canRedo);
  const lastUndoLabel = useAppStore(s => s.lastUndoLabel);
  const lastRedoLabel = useAppStore(s => s.lastRedoLabel);

  const setCurrentTime = useAppStore(s => s.setCurrentTime);
  const togglePlay = useAppStore(s => s.togglePlay);
  const addKeyframe = useAppStore(s => s.addKeyframeAtCurrent);
  const addCameraKeyframe = useAppStore(s => s.addCameraKeyframeAtCurrent);
  const deleteSelected = useAppStore(s => s.deleteSelectedKeyframes);
  const goToPrevKf = useAppStore(s => s.goToPrevKeyframe);
  const goToNextKf = useAppStore(s => s.goToNextKeyframe);
  const selectKeyframe = useAppStore(s => s.selectKeyframe);
  const moveKeyframe = useAppStore(s => s.moveKeyframe);
  const moveSelectedKeyframes = useAppStore(s => s.moveSelectedKeyframes);
  const copySelectedKeyframes = useAppStore(s => s.copySelectedKeyframes);
  const pasteKeyframes = useAppStore(s => s.pasteKeyframes);
  const selectedKeyframes = useAppStore(s => s.selectedKeyframes);
  const clipboardKeyframes = useAppStore(s => s.clipboardKeyframes);
  const undo = useAppStore(s => s.undo);
  const redo = useAppStore(s => s.redo);

  const trackRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ startTime: number; startX: number; moved: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(0);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [draggingPlayhead, setDraggingPlayhead] = useState(false);
  const [draggingKf, setDraggingKf] = useState<{ trackId: string; kfId: string } | null>(null);
  const [showEditor, setShowEditor] = useState(true);

  const duration = Math.max(timeline.duration, 2);
  const viewDuration = duration / zoom;
  const viewStart = pan * viewDuration;

  const jointTracks = useMemo(() => timeline.getTracksByType('joint'), [timeline]);
  const cameraTracks = useMemo(() => timeline.getTracksByType('camera'), [timeline]);

  const formatTime = (t: number) => {
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const ms = Math.floor((t % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
  };

  const timeToX = (t: number) => ((t - viewStart) / viewDuration) * 100;
  const xToTime = (x: number, width: number) => viewStart + (x / width) * viewDuration;

  // Generate ruler ticks
  const rulerTicks = useMemo(() => {
    const ticks: { time: number; major: boolean; label: string }[] = [];
    const step = viewDuration <= 2 ? 0.2 : viewDuration <= 5 ? 0.5 : viewDuration <= 10 ? 1 : viewDuration <= 30 ? 2 : 5;
    const minorSteps = viewDuration <= 2 ? 5 : viewDuration <= 10 ? 5 : 4;

    const start = Math.floor(viewStart / step) * step;
    const end = viewStart + viewDuration + step;

    for (let t = start; t <= end; t += step) {
      if (t < 0 || t > duration) continue;
      ticks.push({ time: t, major: true, label: `${t.toFixed(step < 1 ? 1 : 0)}s` });

      for (let i = 1; i < minorSteps; i++) {
        const minorT = t + (step * i) / minorSteps;
        if (minorT > duration) break;
        if (minorT >= 0) {
          ticks.push({ time: minorT, major: false, label: '' });
        }
      }
    }
    return ticks;
  }, [viewStart, viewDuration, duration]);

  const handleTrackClick = (e: React.MouseEvent) => {
    if (!trackRef.current || draggingKf) return;
    const rect = trackRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const t = Math.max(0, Math.min(duration, xToTime(x, rect.width)));
    setCurrentTime(t);
  };

  const handlePlayheadDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraggingPlayhead(true);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const delta = e.deltaY > 0 ? 0.85 : 1.18;
      const newZoom = Math.max(1, Math.min(10, zoom * delta));
      setZoom(newZoom);
      if (newZoom === 1) setPan(0);
    } else {
      const r = trackRef.current?.getBoundingClientRect();
      if (!r) return;
      const deltaPan = e.deltaX / r.width / zoom;
      setPan(Math.max(0, Math.min(Math.max(0, zoom - 1), pan + deltaPan)));
    }
  };

  const onKfDragStart = (e: React.MouseEvent, trackId: string, kfId: string) => {
    e.stopPropagation();
    const isMulti = selectedKeyframes.some(s => s.trackId === trackId && s.keyframeId === kfId);
    if (!isMulti) {
      // 点击未选中的关键帧：单击选中，Ctrl 加选
      selectKeyframe(trackId, kfId, e.ctrlKey || e.metaKey);
    }
    setDraggingKf({ trackId, kfId });
    if (trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      dragStartRef.current = {
        startTime: e.ctrlKey || e.metaKey ? 0 : xToTime(e.clientX - rect.left, rect.width),
        startX: e.clientX,
        moved: false,
      };
    }
  };

  useEffect(() => {
    if (!draggingPlayhead && !draggingKf) return;

    const onMove = (e: MouseEvent) => {
      if (!trackRef.current) return;
      const rect = trackRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const t = Math.max(0, Math.min(duration, xToTime(x, rect.width)));

      if (draggingPlayhead) {
        setCurrentTime(t);
      } else if (draggingKf) {
        let snapped = t;
        if (snapEnabled) {
          const frameDur = 1 / timeline.fps;
          snapped = Math.round(t / frameDur) * frameDur;
          snapped = Math.max(0, Math.min(duration, snapped));
        }

        if (selectedKeyframes.length > 1 && dragStartRef.current) {
          // 批量移动
          const delta = snapped - dragStartRef.current.startTime;
          if (Math.abs(delta) > 0.001) {
            dragStartRef.current.startTime = snapped;
            dragStartRef.current.moved = true;
            moveSelectedKeyframes(delta);
          }
        } else {
          moveKeyframe(draggingKf.trackId, draggingKf.kfId, snapped);
        }
      }
    };

    const onUp = () => {
      setDraggingPlayhead(false);
      setDraggingKf(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [draggingPlayhead, draggingKf, duration, viewStart, viewDuration, setCurrentTime, moveKeyframe]);

  const playheadPct = timeToX(currentTime);

  return (
    <div className="timeline">
      <div className="timeline__controls">
        {/* 左侧：撤销重做 + 播放 + 循环吸附 */}
        <div className="timeline__ctrl-left">
          <button
            className="tl-btn"
            onClick={undo}
            disabled={!canUndo}
            title={lastUndoLabel ? `撤销: ${lastUndoLabel}` : '撤销'}
          >
            <Undo2 size={13} strokeWidth={1.8} />
          </button>
          <button
            className="tl-btn"
            onClick={redo}
            disabled={!canRedo}
            title={lastRedoLabel ? `重做: ${lastRedoLabel}` : '重做'}
          >
            <Redo2 size={13} strokeWidth={1.8} />
          </button>

          <div className="tl-divider" />

          <button className="tl-btn" onClick={() => setCurrentTime(0)} title="回到开始 (Home)">
            <SkipBack size={13} strokeWidth={1.8} />
          </button>
          <button className="tl-btn" onClick={goToPrevKf} title="上一个关键帧 (←)">
            <ChevronLeft size={13} strokeWidth={1.8} />
          </button>
          <button
            className="tl-btn tl-btn--play"
            onClick={togglePlay}
            title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
          >
            {isPlaying ? <Pause size={15} strokeWidth={1.8} /> : <Play size={15} strokeWidth={1.8} />}
          </button>
          <button className="tl-btn" onClick={goToNextKf} title="下一个关键帧 (→)">
            <ChevronRight size={13} strokeWidth={1.8} />
          </button>
          <button className="tl-btn" onClick={() => setCurrentTime(duration)} title="跳到结尾 (End)">
            <SkipForward size={13} strokeWidth={1.8} />
          </button>

          <div className="tl-divider" />

          <button
            className={`tl-btn ${loopPlay ? 'tl-btn--on' : ''}`}
            onClick={toggleLoop}
            title={loopPlay ? '循环播放：开 (L)' : '循环播放：关 (L)'}
            style={{ opacity: loopPlay ? 1 : 0.55 }}
          >
            <Repeat size={13} strokeWidth={1.8} />
          </button>
          <button
            className={`tl-btn ${snapEnabled ? 'tl-btn--on' : ''}`}
            onClick={() => setSnapEnabled(!snapEnabled)}
            title={snapEnabled ? '吸附到帧（已开启）' : '吸附到帧（已关闭）'}
            style={{ opacity: snapEnabled ? 1 : 0.55 }}
          >
            <Magnet size={13} strokeWidth={1.8} />
          </button>
        </div>

        {/* 右侧：时间 / 倍速 / 缩放 / 关键帧编辑 */}
        <div className="timeline__ctrl-right">
          <span className="time-display mono">
            <strong>{formatTime(currentTime)}</strong>
            <span className="time-label">/ {formatTime(duration)}</span>
          </span>

          <select
            value={playSpeed}
            onChange={(e) => useAppStore.setState({ playSpeed: parseFloat(e.target.value) })}
            className="tl-select mono"
            title="播放速度"
          >
            <option value={0.25}>0.25x</option>
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>

          <div className="tl-divider" />

          <button
            className="tl-btn"
            onClick={() => {
              const nz = Math.max(1, zoom * 0.7);
              setZoom(nz);
              if (nz === 1) setPan(0);
            }}
            title="缩小"
          >
            <ZoomOut size={13} strokeWidth={1.8} />
          </button>
          <span className="zoom-label mono">{zoom.toFixed(1)}x</span>
          <button
            className="tl-btn"
            onClick={() => setZoom(Math.min(10, zoom * 1.5))}
            title="放大"
          >
            <ZoomIn size={13} strokeWidth={1.8} />
          </button>

          <div className="tl-divider" />

          <button className="tl-btn" onClick={addKeyframe} title="添加关节关键帧 (K)">
            <Diamond size={13} strokeWidth={1.8} />
          </button>
          <button className="tl-btn" onClick={addCameraKeyframe} title="添加相机关键帧">
            <Camera size={13} strokeWidth={1.8} />
          </button>
          <button
            className="tl-btn"
            onClick={deleteSelected}
            disabled={selectedKeyframes.length === 0 && !selectedKeyframe}
            title="删除选中的关键帧 (Del)"
            style={{ color: 'var(--state-error)', opacity: (selectedKeyframes.length === 0 && !selectedKeyframe) ? 0.35 : 0.85 }}
          >
            <Trash2 size={13} strokeWidth={1.8} />
          </button>
          <button
            className="tl-btn"
            onClick={copySelectedKeyframes}
            disabled={selectedKeyframes.length === 0}
            title="复制选中的关键帧 (Ctrl+C)"
            style={{ opacity: selectedKeyframes.length === 0 ? 0.35 : 1 }}
          >
            <ClipboardList size={13} strokeWidth={1.8} />
          </button>
          <button
            className="tl-btn"
            onClick={() => pasteKeyframes()}
            disabled={!clipboardKeyframes || clipboardKeyframes.length === 0}
            title="粘贴关键帧到当前时间 (Ctrl+V)"
            style={{ opacity: (!clipboardKeyframes || clipboardKeyframes.length === 0) ? 0.35 : 1 }}
          >
            <Pin size={13} strokeWidth={1.8} />
          </button>

          <div className="tl-divider" />

          <button
            className="tl-btn"
            onClick={() => setShowEditor(!showEditor)}
            title={showEditor ? '隐藏编辑器' : '显示编辑器'}
          >
            {showEditor ? <PanelRightClose size={13} strokeWidth={1.8} /> : <PanelRightOpen size={13} strokeWidth={1.8} />}
          </button>
        </div>
      </div>

      <div className="timeline-body glass-inset">
        <div
          className="timeline-track-area"
          onWheel={handleWheel}
        >
          {/* Ruler */}
          <div className="timeline-ruler">
            {rulerTicks.map((tick, i) => (
              <div
                key={i}
                className={tick.major ? 'timeline-ruler-tick' : 'timeline-ruler-minor'}
                style={{ left: `${timeToX(tick.time)}%` }}
              >
                {tick.major && tick.label && (
                  <span className="timeline-ruler-tick-label mono">{tick.label}</span>
                )}
              </div>
            ))}
          </div>

          {/* Track rows */}
          <div
            ref={trackRef}
            className="timeline-tracks-container"
            onClick={handleTrackClick}
          >
            {/* Frame grid */}
            {snapEnabled && zoom >= 2 && (
              <div className="frame-grid">
                {Array.from({ length: Math.ceil(viewDuration * timeline.fps) + 1 }).map((_, i) => {
                  const t = viewStart + i / timeline.fps;
                  if (t > duration) return null;
                  const isKeyFrame = i % Math.round(timeline.fps) === 0;
                  return (
                    <div
                      key={i}
                      className={`frame-grid-line ${isKeyFrame ? 'major' : 'minor'}`}
                      style={{ left: `${timeToX(t)}%` }}
                    />
                  );
                })}
              </div>
            )}

            {/* Joint tracks */}
            {jointTracks.map((track: Track) => (
              <TrackRow
                key={track.id}
                track={track}
                timeToX={timeToX}
                onKfDragStart={onKfDragStart}
                selectedKfIds={new Set(
                  selectedKeyframes
                    .filter(s => s.trackId === track.id)
                    .map(s => s.keyframeId)
                )}
                selectKf={(kfId, additive) => selectKeyframe(track.id, kfId, additive)}
                isCamera={false}
              />
            ))}

            {/* Camera track */}
            {cameraTracks.map((track: Track) => (
              <TrackRow
                key={track.id}
                track={track}
                timeToX={timeToX}
                onKfDragStart={onKfDragStart}
                selectedKfIds={new Set(
                  selectedKeyframes
                    .filter(s => s.trackId === track.id)
                    .map(s => s.keyframeId)
                )}
                selectKf={(kfId, additive) => selectKeyframe(track.id, kfId, additive)}
                isCamera={true}
              />
            ))}

            {/* Playhead */}
            {playheadPct >= 0 && playheadPct <= 100 && (
              <div
                className="timeline-playhead"
                style={{ left: `${playheadPct}%` }}
                onMouseDown={handlePlayheadDown}
              >
                <div className="playhead-top" />
                <div className="playhead-line" />
              </div>
            )}
          </div>
        </div>

        {/* Keyframe Editor */}
        {showEditor && uiMode === 'pro' && selectedKeyframes.length > 1 && (
          <div className="kf-editor glass-panel">
            <div className="kf-editor-header">
              <span className="panel-header-icon"><Diamond size={14} strokeWidth={1.8} /></span>
              <span className="panel-header-title">已选中 {selectedKeyframes.length} 个关键帧</span>
            </div>
            <div style={{padding: 12, fontSize: 12, color: 'var(--text-secondary)'}}>
              <div style={{marginBottom: 8}}>可执行以下操作：</div>
              <div style={{lineHeight: 1.8}}>
                • 拖动：批量移动时间位置<br/>
                • Delete / Backspace：批量删除<br/>
                • Ctrl+C：复制选中关键帧<br/>
                • Ctrl+V：粘贴到当前时间
              </div>
            </div>
          </div>
        )}
        {showEditor && uiMode === 'pro' && selectedKeyframe && selectedKeyframes.length <= 1 && (
          <KeyframeEditor />
        )}
        {showEditor && uiMode === 'simple' && selectedKeyframe && (
          <div className="kf-editor glass-panel">
            <div className="kf-editor-header">
              <span className="panel-header-icon"><Diamond size={14} strokeWidth={1.8} /></span>
              <span>关键帧已选中</span>
            </div>
            <div className="kf-editor-body glass-inset">
              <div className="hint-text" style={{ lineHeight: 1.5 }}>
                简单模式只显示关键帧标记；按 Tab 切换到专业模式编辑数值、缓动与曲线。
              </div>
            </div>
          </div>
        )}
        {showEditor && !selectedKeyframe && selectedKeyframes.length === 0 && (
          <div className="kf-editor glass-panel">
            <div className="kf-editor-header">
              <span className="panel-header-icon"><Diamond size={14} strokeWidth={1.8} /></span>
              <span>关键帧编辑器</span>
            </div>
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
              选择一个关键帧进行编辑
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ===== Track Row Component =====

function TrackRow({
  track,
  timeToX,
  onKfDragStart,
  selectedKfIds,
  selectKf,
  isCamera,
}: {
  track: Track;
  timeToX: (t: number) => number;
  onKfDragStart: (e: React.MouseEvent, trackId: string, kfId: string) => void;
  selectedKfIds: Set<string>;
  selectKf: (kfId: string, additive: boolean) => void;
  isCamera: boolean;
}) {
  return (
    <div className="timeline-track-row">
      <div className="track-label" style={{ color: track.color }}>
        {isCamera ? <Camera size={14} strokeWidth={1.8} /> : track.name.slice(0, 3)}
      </div>
      <div className="track-content">
        <div className="timeline-keyframes">
          {track.keyframes.map((kf) => {
            const left = timeToX(kf.time);
            if (left < -5 || left > 105) return null;
            const isSelected = selectedKfIds.has(kf.id);
            return (
              <div
                key={kf.id}
                className={`keyframe-diamond ${isSelected ? 'selected' : ''} ${isCamera ? 'camera-kf' : ''}`}
                style={{
                  left: `${left}%`,
                  background: isSelected
                    ? 'linear-gradient(135deg, #f59e0b, #f97316)'
                    : isCamera
                      ? 'linear-gradient(135deg, #8b5cf6, #ec4899)'
                      : track.color || 'var(--gradient-brand)',
                  boxShadow: isSelected ? '0 0 8px rgba(245, 158, 11, 0.6)' : undefined,
                }}
                onMouseDown={(e) => onKfDragStart(e, track.id, kf.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  selectKf(kf.id, e.ctrlKey || e.metaKey);
                }}
                title={`${track.name}: ${kf.time.toFixed(2)}s`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ===== Keyframe Editor =====

function KeyframeEditor() {
  const timeline = useAppStore((s) => s.timeline);
  const selected = useAppStore((s) => s.selectedKeyframe);
  const updateSelectedKeyframeValue = useAppStore((s) => s.updateSelectedKeyframeValue);
  const robot = useAppStore((s) => s.robot);

  if (!selected) return null;

  const track = timeline.getTrack(selected.trackId);
  if (!track) return null;

  const kf = track.keyframes.find((k) => k.id === selected.keyframeId);
  if (!kf) return null;

  const isJointTrack = track.type === 'joint';
  const isCameraTrack = track.type === 'camera';
  const selectedJoint = isJointTrack
    ? robot.joints.find(joint => joint.key === track.targetId)
    : undefined;
  const selectedValue = typeof kf.value === 'number' ? kf.value : 0;
  const prismatic = selectedJoint?.type === 'prismatic';

  return (
    <div className="kf-editor glass-panel">
      <div className="kf-editor-header">
        <span className="panel-header-icon"><Diamond size={14} strokeWidth={1.8} /></span>
        <span>关键帧 · {kf.time.toFixed(2)}s</span>
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          {track.name}
        </span>
      </div>
      <div className="kf-editor-body glass-inset">
        {isJointTrack && (
          <div className="kf-editor-section">
            <div className="kf-editor-section-title">关节位置</div>
            <div className="kf-joint-grid">
              <div className="kf-joint-item">
                <span className="kf-joint-name">{selectedJoint?.name ?? track.targetId}</span>
                <input
                  type="number"
                  className="input-num"
                  aria-label="选中关键帧关节值"
                  step={prismatic ? 0.001 : 0.1}
                  value={prismatic ? Math.round(selectedValue * 1000) / 1000 : Math.round(selectedValue * 10) / 10}
                  onChange={(e) => updateSelectedKeyframeValue(parseFloat(e.target.value))}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <span className="kf-joint-unit">{prismatic ? 'm' : '°'}</span>
              </div>
            </div>
          </div>
        )}

        {isCameraTrack && (
          <div className="kf-editor-section">
            <div className="kf-editor-section-title">相机参数</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <div className="kf-joint-name" style={{ marginBottom: 4 }}>位置 X</div>
                <input
                  type="number"
                  className="input-num"
                  step="0.1"
                  value={kf.value.position[0].toFixed(2)}
                  readOnly
                />
              </div>
              <div>
                <div className="kf-joint-name" style={{ marginBottom: 4 }}>位置 Y</div>
                <input
                  type="number"
                  className="input-num"
                  step="0.1"
                  value={kf.value.position[1].toFixed(2)}
                  readOnly
                />
              </div>
              <div>
                <div className="kf-joint-name" style={{ marginBottom: 4 }}>位置 Z</div>
                <input
                  type="number"
                  className="input-num"
                  step="0.1"
                  value={kf.value.position[2].toFixed(2)}
                  readOnly
                />
              </div>
              <div>
                <div className="kf-joint-name" style={{ marginBottom: 4 }}>FOV</div>
                <input
                  type="number"
                  className="input-num"
                  value={kf.value.fov.toFixed(0)}
                  readOnly
                />
              </div>
            </div>
          </div>
        )}

        <div className="kf-editor-section">
          <div className="kf-editor-section-title">缓动</div>
          <div className="sub-tabs">
            {['easeInOut', 'linear', 'easeIn', 'easeOut', 'bezier'].map((e) => (
              <button
                key={e}
                className={`sub-tab ${kf.easing === e ? 'active' : ''}`}
                onClick={() => {
                  useAppStore.getState().setSelectedKeyframeEasing(
                    e as any,
                    e === 'bezier' ? (kf.bezierHandle ?? [0.42, 0, 0.58, 1]) : undefined,
                  );
                }}
              >
                {e}
              </button>
            ))}
          </div>
          {kf.easing === 'bezier' && (
            <div style={{ marginTop: 10 }}>
              <div className="kf-editor-section-title">贝塞尔手柄</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {(['X1', 'Y1', 'X2', 'Y2'] as const).map((label, index) => {
                  const handle = kf.bezierHandle ?? [0.42, 0, 0.58, 1];
                  return (
                    <label key={label} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span className="kf-joint-name">{label}</span>
                      <input
                        type="number"
                        className="input-num"
                        step="0.01"
                        value={handle[index]}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (!Number.isFinite(value)) return;
                          const next = [...handle] as [number, number, number, number];
                          next[index] = value;
                          useAppStore.getState().setSelectedKeyframeBezierHandle(next);
                        }}
                      />
                    </label>
                  );
                })}
              </div>
              <div className="hint-text" style={{ marginTop: 6 }}>x∈[0,1]，y 可超出以做回弹</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
