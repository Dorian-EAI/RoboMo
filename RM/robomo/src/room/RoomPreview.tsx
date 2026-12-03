import { useEffect, useRef, useState } from 'react';
import { Box, Download, FolderOpen, Pause, Play, X } from 'lucide-react';
import { createRoomRuntime, type RoomRuntime } from './room-runtime';
import { roomSampleIndices, type RoomProjectionReport } from './room-package';

interface RoomPreviewProps {
  open: boolean;
  onClose: () => void;
}

type Status = 'empty' | 'loading' | 'ready' | 'error';

function downloadJson(value: unknown, filename: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function RoomPreview({ open, onClose }: RoomPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const runtimeRef = useRef<RoomRuntime | null>(null);
  const loadToken = useRef(0);
  const [status, setStatus] = useState<Status>('empty');
  const [error, setError] = useState('');
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [report, setReport] = useState<RoomProjectionReport | null>(null);
  const [captureColors, setCaptureColors] = useState<number | null>(null);

  useEffect(() => {
    if (open) return;
    loadToken.current++;
    runtimeRef.current?.dispose();
    runtimeRef.current = null;
    setPlaying(false);
    setStatus('empty');
    setError('');
    setReport(null);
    setCaptureColors(null);
    setFrameIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const runtime = runtimeRef.current;
  const frameCount = runtime?.package.frames.timeline.frameCount ?? 0;
  const fps = runtime?.package.frames.timeline.fps ?? 24;
  const samples = runtime ? roomSampleIndices(runtime.package.frames) : [];

  useEffect(() => {
    if (status === 'ready') runtimeRef.current?.setFrame(frameIndex);
  }, [frameIndex, status]);

  useEffect(() => {
    if (!playing || status !== 'ready') return;
    const timer = window.setInterval(() => {
      setFrameIndex(index => (index + 1) % frameCount);
    }, 1000 / fps);
    return () => window.clearInterval(timer);
  }, [playing, status, frameCount, fps]);

  if (!open) return null;

  const loadFiles = async (files: File[]) => {
    const token = ++loadToken.current;
    setStatus('loading');
    setError('');
    setReport(null);
    setCaptureColors(null);
    setPlaying(false);
    runtimeRef.current?.dispose();
    runtimeRef.current = null;
    try {
      if (!containerRef.current) throw new Error('预览容器尚未就绪');
      const inputs = await Promise.all(files.map(async file => ({
        name: file.name,
        path: file.webkitRelativePath || file.name,
        bytes: await file.arrayBuffer(),
      })));
      const next = await createRoomRuntime(containerRef.current, inputs);
      if (token !== loadToken.current) {
        next.dispose();
        return;
      }
      runtimeRef.current = next;
      setFrameIndex(0);
      setStatus('ready');
    } catch (cause) {
      if (token !== loadToken.current) return;
      setStatus('error');
      setError((cause as Error).message);
    }
  };

  const exportReport = () => {
    if (!runtimeRef.current) return;
    const next = runtimeRef.current.projectionReport();
    runtimeRef.current.setFrame(frameIndex);
    setReport(next);
    downloadJson(next, 'room-preview-projection.json');
  };

  const capture = async () => {
    if (!runtimeRef.current) return;
    const result = await runtimeRef.current.capture();
    setCaptureColors(result.distinctColors);
    const anchor = document.createElement('a');
    anchor.href = result.dataUrl;
    anchor.download = `room-frame-${String(frameIndex).padStart(4, '0')}.png`;
    anchor.click();
  };

  const currentFrame = runtime?.package.frames.frames[frameIndex];

  return (
    <div className="room-preview-overlay" role="dialog" aria-modal="true" aria-label="Antara 房间只读预览">
      <div className="room-preview-dialog">
        <header className="room-preview-header">
          <div className="room-preview-title">
            <span className="room-preview-icon"><Box size={17} /></span>
            <div>
              <strong>Antara 房间预览</strong>
              <span>独立视觉入口 · 不写入机器人项目</span>
            </div>
          </div>
          <div className="room-preview-header-actions">
            <span className="room-preview-badge">VISUAL ONLY</span>
            <button className="icon-btn" title="关闭房间预览" onClick={onClose}><X size={16} /></button>
          </div>
        </header>

        <div className="room-preview-toolbar">
          <input
            ref={node => {
              inputRef.current = node;
              node?.setAttribute('webkitdirectory', '');
              node?.setAttribute('directory', '');
            }}
            type="file"
            multiple
            accept=".json,.glb,.bin,.png,.jpg,.jpeg,.webp,.ktx2"
            style={{ display: 'none' }}
            onChange={event => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (files.length) void loadFiles(files);
            }}
          />
          <button className="btn btn--primary" onClick={() => inputRef.current?.click()} disabled={status === 'loading'}>
            <FolderOpen size={14} /> {status === 'loading' ? '校验与加载中…' : '选择房间包目录'}
          </button>
          {runtime && <span className="room-preview-package">{runtime.package.glbPath} · {runtime.package.sidecar.assets.length} 件家具</span>}
          <div className="room-preview-toolbar-spacer" />
          {runtime && <>
            <button className="btn btn--ghost" onClick={exportReport}><Download size={14} /> 投影报告</button>
            <button className="btn btn--ghost" onClick={() => void capture()}>导出当前帧</button>
          </>}
        </div>

        <div className="room-preview-body">
          <div className="room-preview-stage">
            <div ref={containerRef} className="room-preview-canvas" data-testid="room-preview-stage" />
            {status !== 'ready' && <div className={`room-preview-empty ${status === 'error' ? 'room-preview-empty--error' : ''}`} data-testid="room-preview-status">
              <Box size={30} />
              <strong>{status === 'loading' ? '正在校验房间包' : status === 'error' ? '房间包加载失败' : '选择一个 Antara 房间包'}</strong>
              <span>{status === 'loading' ? '校验 frames、sidecar、GLB 哈希、根集合与外部依赖…'
                : status === 'error' ? error
                  : '目录需包含 frames/1.0、deform.assets/1.0 或 1.1、sidecar 指定的 merged GLB 及其贴图。'}</span>
            </div>}
            <div className="room-preview-watermark">示意动画 · 非判定链证据</div>
          </div>

          <aside className="room-preview-inspector">
            <section>
              <h3>包契约</h3>
              <dl>
                <div><dt>Frames</dt><dd>{runtime?.package.frames.schema ?? '—'}</dd></div>
                <div><dt>Sidecar</dt><dd>{runtime?.package.sidecar.schema ?? '—'}</dd></div>
                <div><dt>坐标</dt><dd>Rx(+90°) · 米制</dd></div>
                <div><dt>环境</dt><dd>frames 单独构建 · 1 份</dd></div>
                <div><dt>GLB 依赖</dt><dd>{runtime ? `${runtime.package.dependencies.length} 个外部资源` : '—'}</dd></div>
              </dl>
            </section>
            <section>
              <h3>视觉 QA</h3>
              <dl>
                <div><dt>身份 / 哈希</dt><dd className="state-success">{runtime ? '精确匹配' : '待加载'}</dd></div>
                <div><dt>投影采样</dt><dd>{report ? `${report.samples.length} 帧 / ${report.assetIds.length} ID` : '未导出'}</dd></div>
                <div><dt>非空像素</dt><dd>{captureColors === null ? '未检测' : captureColors > 20 ? `${captureColors} 色 · 通过` : `${captureColors} 色 · 失败`}</dd></div>
              </dl>
            </section>
            <p className="room-preview-note">预览只消费视觉包，不修改 Antara 资产集合，不生成 verdict。投影报告用于 Web / Blender 几何对拍，不代表工程验证。</p>
          </aside>
        </div>

        {runtime && <footer className="room-preview-timeline">
          <button className="icon-btn" title={playing ? '暂停' : '播放'} onClick={() => setPlaying(value => !value)}>
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span className="room-preview-frame-label">{frameIndex + 1} / {frameCount}</span>
          <input
            aria-label="房间预览帧"
            type="range"
            min={0}
            max={frameCount - 1}
            value={frameIndex}
            onChange={event => { setPlaying(false); setFrameIndex(Number(event.target.value)); }}
          />
          <span className="room-preview-time">{currentFrame?.tVideo.toFixed(2)} s</span>
          <div className="room-preview-samples">
            {samples.map(index => (
              <button key={index} className={`btn btn-xs ${index === frameIndex ? 'btn-active' : ''}`} onClick={() => { setPlaying(false); setFrameIndex(index); }}>
                {index === 0 ? '首' : index === frameCount - 1 ? '尾' : index === Math.floor((frameCount - 1) / 2) ? '中' : `S${runtime.package.frames.frames[index].activeStep + 1}`}·{index}
              </button>
            ))}
          </div>
        </footer>}
      </div>
    </div>
  );
}
