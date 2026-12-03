import * as THREE from 'three';
import { applyJointAngles, type RobotRig3D } from './robot-model';
import { setURDFJointAngle, type URDFRig } from './urdf-loader';
import { applyArticulatedJointPose, type ArticulatedRig } from './articulated-glb';
import { sampleRootMotion, type CameraState, type RobotTimeline } from './robot-timeline';

export interface ExportSceneSnapshot {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  robotRoot: THREE.Group | null;
  proceduralRig: RobotRig3D | null;
  urdfRig: URDFRig | null;
  articulated: { root: THREE.Object3D; rig: ArticulatedRig } | null;
  timeline: RobotTimeline;
}

interface CaptureExportSceneInput {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  robotRoot: THREE.Group | null;
  proceduralRig: RobotRig3D | null;
  urdfRig: URDFRig | null;
  articulated: { root: THREE.Object3D; rig: ArticulatedRig } | null;
  timeline: RobotTimeline;
}

function clonedCounterpart(original: THREE.Object3D, sourceRoot: THREE.Object3D, clonedRoot: THREE.Object3D): THREE.Object3D {
  const path: number[] = [];
  let current: THREE.Object3D | null = original;
  while (current && current !== sourceRoot) {
    if (!current.parent) throw new Error('导出场景对象不在当前场景树中');
    path.unshift(current.parent.children.indexOf(current));
    current = current.parent;
  }
  if (current !== sourceRoot) throw new Error('导出场景对象不在当前场景树中');
  let cloned: THREE.Object3D = clonedRoot;
  for (const index of path) cloned = cloned.children[index];
  return cloned;
}

function cloneProceduralRig(source: RobotRig3D, scene: THREE.Scene, sourceScene: THREE.Scene, robotRoot: THREE.Group): RobotRig3D {
  const root = clonedCounterpart(source.root, sourceScene, scene) as THREE.Group;
  const joints: RobotRig3D['joints'] = new Map();
  for (const key of ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5', 'joint_6'] as const) {
    const joint = root.getObjectByName(key);
    if (!joint) throw new Error(`导出快照缺少程序化关节 ${key}`);
    joints.set(key, joint);
  }
  const links: THREE.Mesh[] = [];
  root.traverse(object => {
    if ((object as THREE.Mesh).isMesh) links.push(object as THREE.Mesh);
  });
  const endEffector = root.getObjectByName('end_effector') as THREE.Group | null;
  if (!endEffector) throw new Error('导出快照缺少末端执行器');
  if (root !== robotRoot && !root.children.length) throw new Error('导出快照的程序化机构为空');
  return { root, joints, links, endEffector };
}

function cloneURDFRig(source: URDFRig, scene: THREE.Scene, sourceScene: THREE.Scene): URDFRig {
  const root = clonedCounterpart(source.root, sourceScene, scene) as THREE.Group;
  const joints: URDFRig['joints'] = new Map();
  for (const [name, entry] of source.joints) {
    const object = root.getObjectByName(`joint_${name}`);
    if (!object) throw new Error(`导出快照缺少 URDF 关节 ${name}`);
    joints.set(name, { ...entry, object, value: 0 });
  }
  const linkMeshes: URDFRig['linkMeshes'] = new Map();
  for (const name of source.linkMeshes.keys()) {
    const object = root.getObjectByName(`link_${name}`);
    if (!object) throw new Error(`导出快照缺少 URDF 连杆 ${name}`);
    linkMeshes.set(name, object);
  }
  return { urdf: source.urdf, root, joints, linkMeshes };
}

export function captureExportSceneSnapshot(input: CaptureExportSceneInput): ExportSceneSnapshot {
  input.scene.updateMatrixWorld(true);
  const scene = input.scene.clone(true) as THREE.Scene;
  const camera = input.camera.clone();
  const robotRoot = input.robotRoot
    ? clonedCounterpart(input.robotRoot, input.scene, scene) as THREE.Group
    : null;
  const proceduralRig = input.proceduralRig && robotRoot
    ? cloneProceduralRig(input.proceduralRig, scene, input.scene, robotRoot)
    : null;
  const urdfRig = input.urdfRig ? cloneURDFRig(input.urdfRig, scene, input.scene) : null;
  let articulated: ExportSceneSnapshot['articulated'] = null;
  if (input.articulated) {
    const root = clonedCounterpart(input.articulated.root, input.scene, scene);
    for (const joint of input.articulated.rig.joints) {
      if (!root.getObjectByName(joint.motion_node)) {
        throw new Error(`导出快照缺少铰接关节节点 ${joint.motion_node}`);
      }
    }
    articulated = { root, rig: input.articulated.rig };
  }
  return { scene, camera, robotRoot, proceduralRig, urdfRig, articulated, timeline: input.timeline.clone() };
}

export function applyExportSceneSnapshotFrame(
  snapshot: ExportSceneSnapshot,
  jointState: Record<string, number>,
  cameraState: CameraState,
  time: number,
): void {
  if (snapshot.robotRoot) {
    const rootMotion = sampleRootMotion(snapshot.timeline, time);
    snapshot.robotRoot.position.set(rootMotion?.x ?? 0, rootMotion?.y ?? 0, rootMotion?.z ?? 0);
    snapshot.robotRoot.rotation.y = rootMotion?.yaw ?? 0;
  }
  if (snapshot.proceduralRig) {
    applyJointAngles(snapshot.proceduralRig, jointState);
  } else if (snapshot.urdfRig) {
    for (const [name] of snapshot.urdfRig.joints) {
      setURDFJointAngle(snapshot.urdfRig, name, (jointState[name] ?? 0) * Math.PI / 180);
    }
  }
  if (snapshot.articulated) {
    const values: Record<string, number> = {};
    for (const joint of snapshot.articulated.rig.joints) {
      values[joint.name] = (jointState[joint.name] ?? 0) * Math.PI / 180;
    }
    const { skipped } = applyArticulatedJointPose(snapshot.articulated.root, snapshot.articulated.rig, values);
    if (skipped.length) throw new Error(`导出快照无法应用铰接关节：${skipped.join(', ')}`);
  }
  snapshot.camera.position.set(...cameraState.position);
  snapshot.camera.up.set(...(cameraState.up ?? [0, 1, 0]));
  snapshot.camera.lookAt(...cameraState.target);
  snapshot.camera.fov = cameraState.fov;
  snapshot.scene.updateMatrixWorld(true);
}
