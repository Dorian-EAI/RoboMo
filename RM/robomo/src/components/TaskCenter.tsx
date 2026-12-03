import { useCallback, useEffect, useState } from 'react';
import { X, RefreshCw, Play, Square, RotateCcw, Download, AlertTriangle } from 'lucide-react';
import { ModelTaskLedger, type TaskRecord, type TaskLedgerStore } from '../ai/core/task-ledger';
import { createIndexedDBTaskLedgerStore } from '../ai/core/task-ledger-indexeddb';
import { MeshyTextTo3DJob } from '../ai/domains/meshy-task-job';
import { useAppStore } from '../store';
import { sha256Bytes } from '../robot/sha256';

const statusLabels: Record<TaskRecord['status'], string> = {
  submitting: '提交中', queued: '排队中', running: '运行中', validating: '校验中',
  succeeded: '已完成', failed: '失败', cancelled: '已取消', 'create-unknown': '创建结果未知',
};

const cancellationLabels: Record<TaskRecord['cancellation']['kind'], string> = {
  none: '', requested: '取消请求中', acknowledged: '远端已确认', failed: '远端取消失败',
};

function elapsed(task: TaskRecord): string {
  return `${Math.max(0, (task.updatedAt - task.createdAt) / 1000).toFixed(1)}s`;
}

export function TaskCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const currentProjectId = useAppStore(s => s.currentProjectId);
  const projectRevision = useAppStore(s => s.projectRevision);
  const projectName = useAppStore(s => s.projectName);

  const ledger = useCallback((store?: TaskLedgerStore) => new ModelTaskLedger(store ?? createIndexedDBTaskLedgerStore()), []);

  const refresh = useCallback(async () => {
    try {
      setTasks(await ledger().listTasks());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [ledger]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, refresh]);

  const run = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    setMessage(null);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  const apply = async (task: TaskRecord, newProject: boolean) => {
    const artifactId = task.expectedArtifacts.find(item => item.kind === 'glb')?.id;
    if (!artifactId) throw new Error('任务没有可应用的 GLB 产物');
    const sameProject = currentProjectId === task.scene.projectId;
    if (!sameProject && !window.confirm(`该结果属于项目“${task.scene.projectId}”，当前项目是“${projectName}”。仍要应用到当前项目吗？`)) return;
    if (sameProject && task.scene.revision !== projectRevision && !window.confirm(`结果基于修订 ${task.scene.revision}，当前项目已到修订 ${projectRevision}。仍要应用吗？`)) return;
    if (newProject && !window.confirm('先新建项目，再载入该模型？当前项目会保留在本地。')) return;
    await run(task.id, async () => {
      const artifact = await ledger().getArtifact(artifactId);
      if (!artifact) throw new Error('任务产物不存在或尚未写入');
      if (sha256Bytes(new Uint8Array(artifact.bytes)) !== artifact.sha256) throw new Error('产物哈希校验失败');
      if (newProject) useAppStore.getState().newProject();
      await useAppStore.getState().applyProjectModelAsset({
        id: artifact.id,
        name: `${task.id}.glb`,
        sha256: artifact.sha256,
        bytes: artifact.bytes.slice().buffer as ArrayBuffer,
        artifactId: artifact.id,
        taskId: task.id,
      });
      setMessage(newProject ? '已在新项目打开模型' : '模型已应用到当前项目，可撤销');
    });
  };

  if (!open) return null;

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal task-center" role="dialog" aria-modal="true" aria-label="任务中心">
        <header className="task-center__header">
          <div>
            <h2>任务中心</h2>
            <p>结果只入库，不会自动修改当前项目。</p>
          </div>
          <div className="task-center__header-actions">
            <button className="icon-btn" title="刷新" onClick={() => void refresh()}><RefreshCw size={16} /></button>
            <button className="icon-btn" title="关闭" onClick={onClose}><X size={18} /></button>
          </div>
        </header>
        <div className="task-center__project">
          当前项目：<strong>{projectName}</strong><span>修订 {projectRevision}</span>
        </div>
        {(error || message) && <div className={`task-center__notice ${error ? 'task-center__notice--error' : ''}`} role="status">{error ?? message}</div>}
        <div className="task-center__list">
          {!tasks.length && !error && <div className="task-center__empty">暂无持久模型任务</div>}
          {tasks.map(task => {
            const sameProject = task.scene.projectId === currentProjectId;
            const canResume = ['running', 'queued', 'validating', 'create-unknown'].includes(task.status);
            const canCancel = ['submitting', 'queued', 'running', 'validating'].includes(task.status);
            return (
              <article className="task-card" key={task.id} data-task-id={task.id}>
                <div className="task-card__top">
                  <span className={`task-status task-status--${task.status}`}>{statusLabels[task.status]}</span>
                  <span className="task-card__provider">{task.provider.name} · {task.provider.model}</span>
                  <span className="task-card__time">{elapsed(task)}</span>
                </div>
                <h3 title={task.id}>{task.id}</h3>
                <dl>
                  <div><dt>来源项目</dt><dd title={task.scene.projectId}>{sameProject ? '当前项目' : task.scene.projectId}</dd></div>
                  <div><dt>提交修订</dt><dd>{task.scene.revision}{sameProject && task.scene.revision !== projectRevision ? '（已过期）' : ''}</dd></div>
                  <div><dt>输入</dt><dd>{String((task.request as Record<string, unknown>)?.prompt ?? '模型生成')}</dd></div>
                  <div><dt>Operation</dt><dd>{task.operationId ?? '—'}</dd></div>
                  {task.cancellation.kind !== 'none' && <div><dt>取消</dt><dd>{cancellationLabels[task.cancellation.kind]}{task.cancellation.error?.message ? `：${task.cancellation.error.message}` : ''}</dd></div>}
                  {task.error && <div><dt>错误</dt><dd>{task.error.code}：{task.error.message}</dd></div>}
                </dl>
                <div className="task-card__actions">
                  {canResume && task.operationId && <button disabled={busyId === task.id} onClick={() => void run(task.id, async () => {
                    const job = await MeshyTextTo3DJob.resume(task.id, { prompt: '', apiKey: localStorage.getItem('robomo_meshy_api_key') ?? '' });
                    await job.wait();
                    setMessage('任务已恢复并完成');
                  })}><Play size={13} />恢复</button>}
                  {task.status === 'create-unknown' && <button disabled={busyId === task.id} onClick={() => void run(task.id, async () => {
                    const operationId = window.prompt('输入已确认的 Meshy operation ID');
                    if (!operationId?.trim()) return;
                    const { modelAI } = await import('../ai/domains/model3d');
                    await modelAI.recoverTextTo3DOperation(task.id, operationId.trim());
                    setMessage('Operation 已恢复，请点击恢复继续轮询');
                  })}><RotateCcw size={13} />绑定 Operation</button>}
                  {canCancel && <button disabled={busyId === task.id} onClick={() => void run(task.id, async () => {
                    const job = await MeshyTextTo3DJob.resume(task.id, { prompt: '', apiKey: localStorage.getItem('robomo_meshy_api_key') ?? '' });
                    await job.cancel();
                    setMessage('已请求取消；远端确认状态以卡片为准');
                  })}><Square size={13} />取消</button>}
                  {task.status === 'succeeded' && <>
                    <button disabled={busyId === task.id} onClick={() => void apply(task, false)}><Download size={13} />应用到当前项目</button>
                    <button disabled={busyId === task.id} onClick={() => void apply(task, true)}>在新项目打开</button>
                  </>}
                </div>
                {task.status === 'create-unknown' && <p className="task-card__warning"><AlertTriangle size={13} />禁止自动重发；必须先绑定已确认的 Operation。</p>}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
