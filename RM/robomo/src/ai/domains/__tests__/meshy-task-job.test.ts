import { MeshyTextTo3DJob, type MeshyJobOptions, type MeshyTransport } from '../meshy-task-job';
import { InMemoryTaskLedgerStore, ModelTaskLedger } from '../../core/task-ledger';

let assertions = 0;
function assert(condition: unknown, message: string): asserts condition {
  assertions++;
  if (!condition) throw new Error(message);
}

function glbBytes(): Uint8Array {
  const source = new TextEncoder().encode('{"asset":{"version":"2.0"},"scene":0,"scenes":[{}]}');
  const bytes = new Uint8Array(28 + Math.ceil(source.length / 4) * 4);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('glTF'));
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(20, bytes.length - 28, true);
  view.setUint32(24, 0x4e4f534a, true);
  bytes.fill(0x20, 28);
  bytes.set(source, 28);
  return bytes;
}

function transport(overrides: Partial<MeshyTransport> = {}): MeshyTransport {
  return {
    create: async () => ({ taskId: 'provider-op-1' }),
    poll: async () => ({ status: 'SUCCEEDED', progress: 100, modelUrl: 'https://cdn.example/model.glb?signature=secret' }),
    download: async () => glbBytes(),
    cancel: async () => {},
    ...overrides,
  };
}

const options = (
  store: InMemoryTaskLedgerStore,
  transportOverrides: Partial<MeshyTransport> = {},
  jobOverrides: Partial<MeshyJobOptions> = {},
) => ({
  prompt: 'synthetic cabinet', apiKey: 'synthetic-key', baseUrl: 'https://meshy.example',
  store, transport: transport(transportOverrides), pollIntervalMs: 1,
  ...jobOverrides,
});

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const startedAt = Date.now();
  while (!(await predicate())) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('等待条件超时');
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

{
  const store = new InMemoryTaskLedgerStore();
  const job = MeshyTextTo3DJob.create(options(store));
  const result = await job.wait();
  assert(result.source === 'meshy' && result.glbBuffer instanceof ArrayBuffer, '真实适配器返回 GLB');
  const tasks = await new ModelTaskLedger(store).listTasks();
  assert(tasks.length === 1 && tasks[0].status === 'succeeded', '任务与产物原子入库');
  assert(tasks[0].artifactIds.includes(`${tasks[0].id}-glb`), '必需产物已引用');
  assert(!JSON.stringify(tasks).includes('synthetic-key') && !JSON.stringify(tasks).includes('signature=secret'), '密钥与签名 URL 不持久化');
  const resumed = await MeshyTextTo3DJob.resume(job.id, options(store));
  assert((await resumed.wait()).name === job.id, '成功任务刷新恢复不重复创建');
}

{
  const store = new InMemoryTaskLedgerStore();
  let creates = 0;
  const job = MeshyTextTo3DJob.create(options(store, { create: async () => { creates++; throw new TypeError('network failed'); } }));
  await job.wait().then(() => { throw new Error('应失败'); }, () => {});
  while ((await new ModelTaskLedger(store).listTasks())[0]?.status === 'submitting') {
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  const duplicate = MeshyTextTo3DJob.create(options(store));
  await duplicate.wait().then(() => { throw new Error('应拒绝重复提交'); }, () => {});
  const task = (await new ModelTaskLedger(store).listTasks())[0];
  assert(creates === 1 && task.status === 'create-unknown', '创建歧义不自动重发');
  await new ModelTaskLedger(store).recoverOperation(job.id, 'recovered-op');
  const recovered = await MeshyTextTo3DJob.resume(job.id, options(store, {
    poll: async () => ({ status: 'SUCCEEDED', progress: 100, modelUrl: 'https://meshy.example/model.glb' }),
  }));
  await recovered.wait();
  assert(creates === 1, '显式恢复不重新创建');
}

{
  const store = new InMemoryTaskLedgerStore();
  let polls = 0;
  const job = MeshyTextTo3DJob.create(options(store, { poll: async () => ({ status: 'RUNNING', progress: ++polls * 10 }) }));
  await new Promise(resolve => setTimeout(resolve, 15));
  await job.cancel();
  assert(job.status === 'cancelled', '本地取消终态');
  assert((await new ModelTaskLedger(store).getTask(job.id)).cancellation.kind === 'acknowledged', '远端取消确认独立记录');
}

{
  const store = new InMemoryTaskLedgerStore();
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => ({ status: 'RUNNING', progress: 10 }),
    cancel: async () => { throw new Error('remote rejected'); },
  }));
  while (!(await new ModelTaskLedger(store).listTasks()).length) {
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  while ((await new ModelTaskLedger(store).getTask(job.id)).status === 'submitting') {
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  await job.cancel();
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(task.status === 'cancelled' && task.cancellation.kind === 'failed', '取消失败不回滚本地取消');
}

{
  const store = new InMemoryTaskLedgerStore();
  const job = MeshyTextTo3DJob.create(options(store, { download: async () => new Uint8Array([1, 2, 3]) }));
  await job.wait().then(() => { throw new Error('坏 GLB 应失败'); }, () => {});
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(task.status === 'failed' && task.artifactIds.length === 0, '坏产物不进入成功引用');
}

{
  const store = new InMemoryTaskLedgerStore();
  let polls = 0;
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => {
      polls++;
      if (polls <= 2) throw new TypeError('temporary network failure');
      return { status: 'SUCCEEDED', progress: 100, modelUrl: 'https://meshy.example/model.glb' };
    },
  }, { pollRetryLimit: 3, pollRetryBaseMs: 1, pollRetryMaxMs: 1 }));
  await job.wait();
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(polls === 3 && task.status === 'succeeded', '瞬时轮询失败按退避恢复并成功入库');
}

{
  const store = new InMemoryTaskLedgerStore();
  let polls = 0;
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => { polls++; throw new TypeError('persistent network failure'); },
  }, { pollRetryLimit: 2, pollRetryBaseMs: 1, pollRetryMaxMs: 1 }));
  await job.wait().then(() => { throw new Error('应失败'); }, () => {});
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(polls === 3 && task.status === 'failed' && task.error?.code === 'meshy_poll_failed', '瞬时失败重试有界并终态失败');
  assert(task.artifactIds.length === 0, '轮询失败不注册产物');
}

{
  const store = new InMemoryTaskLedgerStore();
  let polls = 0;
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => { polls++; throw Object.assign(new Error('bad request'), { status: 400 }); },
  }, { pollRetryLimit: 5, pollRetryBaseMs: 1, pollRetryMaxMs: 1 }));
  await job.wait().then(() => { throw new Error('应失败'); }, () => {});
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(polls === 1 && task.error?.code === 'meshy_poll_failed', '非瞬时 HTTP 失败不重试');
}

{
  const store = new InMemoryTaskLedgerStore();
  let polls = 0;
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => { polls++; throw new TypeError('temporary network failure'); },
  }, { pollRetryLimit: 5, pollRetryBaseMs: 40, pollRetryMaxMs: 40 }));
  await waitUntil(() => polls === 1);
  await new Promise(resolve => setTimeout(resolve, 5));
  await job.cancel();
  await new Promise(resolve => setTimeout(resolve, 60));
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(job.status === 'cancelled' && task.status === 'cancelled' && polls === 1, '退避等待可被取消且不再轮询');
}

{
  const store = new InMemoryTaskLedgerStore();
  const started = deferred<void>();
  const receipt = deferred<Awaited<ReturnType<MeshyTransport['poll']>>>();
  let downloads = 0;
  const job = MeshyTextTo3DJob.create(options(store, {
    poll: async () => { started.resolve(); return receipt.promise; },
    download: async () => { downloads++; return glbBytes(); },
  }));
  await started.promise;
  await job.cancel();
  receipt.resolve({ status: 'SUCCEEDED', progress: 100, modelUrl: 'https://meshy.example/model.glb' });
  await new Promise(resolve => setTimeout(resolve, 10));
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(job.status === 'cancelled' && task.status === 'cancelled' && downloads === 0, '取消后迟到的成功回执不下载');
  assert(task.artifactIds.length === 0, '取消后迟到回执不注册产物');
}

{
  const store = new InMemoryTaskLedgerStore();
  const started = deferred<void>();
  const bytes = deferred<Uint8Array>();
  const job = MeshyTextTo3DJob.create(options(store, {
    download: async () => { started.resolve(); return bytes.promise; },
  }));
  await started.promise;
  await job.cancel();
  bytes.resolve(glbBytes());
  await new Promise(resolve => setTimeout(resolve, 10));
  const task = await new ModelTaskLedger(store).getTask(job.id);
  assert(job.status === 'cancelled' && task.status === 'cancelled', '下载期间取消保持本地终态');
  assert(task.artifactIds.length === 0 && !(await store.getArtifact(`${task.id}-glb`)), '下载期间取消不写产物');
}

{
  const store = new InMemoryTaskLedgerStore();
  let creates = 0;
  const first = MeshyTextTo3DJob.create(options(store, {
    create: async () => { creates++; return { taskId: 'provider-running' }; },
    poll: async () => ({ status: 'RUNNING', progress: 10 }),
  }, { pollIntervalMs: 1000 }));
  const ledger = new ModelTaskLedger(store);
  await waitUntil(async () => {
    try { return (await ledger.getTask(first.id)).status === 'running'; } catch { return false; }
  });
  first.dispose();
  let polls = 0;
  const resumed = await MeshyTextTo3DJob.resume(first.id, options(store, {
    create: async () => { creates++; return { taskId: 'duplicate' }; },
    poll: async () => {
      polls++;
      if (polls === 1) throw new TypeError('temporary network failure');
      return { status: 'SUCCEEDED', progress: 100, modelUrl: 'https://meshy.example/model.glb' };
    },
  }, { pollRetryLimit: 2, pollRetryBaseMs: 1, pollRetryMaxMs: 1 }));
  await resumed.wait();
  const task = await ledger.getTask(first.id);
  assert(creates === 1 && polls === 2 && task.status === 'succeeded', '恢复运行中任务的轮询失败不会被误判为创建歧义');
}

{
  const store = new InMemoryTaskLedgerStore();
  const scene = { projectId: 'project-a', revision: 3, assetId: 'cabinet', assetSha256: 'a'.repeat(64) };
  const first = MeshyTextTo3DJob.create(options(store, {}, { scene }));
  await first.wait();
  const second = MeshyTextTo3DJob.create(options(store, {}, {
    scene: { ...scene, projectId: 'project-b' },
  }));
  await second.wait();
  const tasks = await new ModelTaskLedger(store).listTasks();
  assert(first.id !== second.id && tasks.length === 2, '跨项目相同提示词创建独立任务');
  assert(tasks.every(task => task.artifactIds.length === 1 && task.artifactIds[0] === `${task.id}-glb`), '每任务使用唯一产物 ID');
  assert((await new ModelTaskLedger(store).getTask(first.id)).scene.projectId === 'project-a', '迟到结果保留原项目身份');
  const resumed = await MeshyTextTo3DJob.resume(first.id, options(store));
  assert(resumed.id === first.id, '恢复任务身份不漂移');
}

console.log(JSON.stringify({ passed: true, assertions }));
