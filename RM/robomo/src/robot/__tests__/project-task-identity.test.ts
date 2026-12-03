import { useAppStore } from '../../store';
import { sha256Hex } from '../sha256';

let assertions = 0;
function assert(condition: unknown, message: string): asserts condition {
  assertions++;
  if (!condition) throw new Error(message);
}

{
  const state = useAppStore.getState();
  state.newProject();
  const firstId = useAppStore.getState().currentProjectId;
  assert(firstId, '新项目生成稳定项目 ID');
  const initialRevision = useAppStore.getState().projectRevision;
  useAppStore.getState().setJointValue('joint_1', 20);
  const context = useAppStore.getState().getTaskSceneContext();
  assert(context.projectId === firstId && context.revision === initialRevision + 1, '任务上下文绑定项目与单调修订');
  assert(/^[a-f0-9]{64}$/.test(context.assetSha256), '场景输入具有规范化 SHA-256');

  useAppStore.getState().setPhysicsIR({ ...useAppStore.getState().physicsIR, level: 2 });
  useAppStore.getState().undo();
  assert(useAppStore.getState().physicsIR.level !== 2, '撤销恢复物理快照');
  useAppStore.getState().redo();
  assert(useAppStore.getState().physicsIR.level === 2, '重做恢复物理快照');

  const before = useAppStore.getState().projectRevision;
  await useAppStore.getState().applyProjectModelAsset({
    id: 'bad-model', name: 'bad.glb', sha256: '0'.repeat(64), bytes: new Uint8Array([1, 2, 3]).buffer,
  }).then(() => { throw new Error('应拒绝坏哈希'); }, () => {});
  assert(useAppStore.getState().projectRevision === before && useAppStore.getState().gltfAsset === null, '坏资产不改变项目');

  useAppStore.getState().newProject();
  assert(useAppStore.getState().currentProjectId !== firstId, '新建项目不复用旧项目 ID');
  assert(useAppStore.getState().projectRevision === 1, '新建项目重置修订');
  assert(useAppStore.getState().getTaskSceneContext().assetSha256 === sha256Hex(JSON.stringify({
    robot: useAppStore.getState().robot,
    jointState: useAppStore.getState().jointState,
    timeline: useAppStore.getState().timeline,
    sceneObjects: useAppStore.getState().sceneObjects,
    physicsIR: useAppStore.getState().physicsIR,
    gltfAsset: null,
  })), '相同新项目输入产生相同场景摘要');
}

console.log(JSON.stringify({ passed: true, assertions }));
