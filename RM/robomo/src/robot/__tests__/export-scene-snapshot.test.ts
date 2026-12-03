import * as THREE from 'three';
import { buildRobotArm, applyJointAngles, type RobotRig3D } from '../robot-model';
import { captureExportSceneSnapshot, applyExportSceneSnapshotFrame } from '../export-scene-snapshot';
import { RobotTimeline } from '../robot-timeline';
import type { URDFRig } from '../urdf-loader';
import type { ArticulatedRig } from '../articulated-glb';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function close(actual: number, expected: number, tolerance = 1e-10) {
  assert(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

function proceduralFixture() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.01, 100);
  const root = new THREE.Group();
  root.name = 'robot-root';
  scene.add(root);
  const rig = buildRobotArm({
    baseHeight: 0.1,
    linkLengths: { shoulder: 0.12, upperarm: 0.24, forearm: 0.2, wrist: 0.08, endeffector: 0.06 },
  } as any);
  root.add(rig.root);
  applyJointAngles(rig, { joint_1: 10, joint_2: 20, joint_3: 30, joint_4: 40, joint_5: 50, joint_6: 60 });
  const timeline = new RobotTimeline('snapshot');
  timeline.tracks = [{
    id: 'root-track', name: 'root', type: 'object', targetId: '__root__', enabled: true, locked: false,
    keyframes: [
      { id: 'a', time: 0, value: { x: 1, y: 2, z: 3, yaw: 0.1 }, easing: 'linear' },
      { id: 'b', time: 2, value: { x: 3, y: 2, z: 3, yaw: 0.3 }, easing: 'linear' },
    ],
  }] as any;
  return { scene, camera, root, rig, timeline };
}

{
  const { scene, camera, root, rig, timeline } = proceduralFixture();
  const snapshot = captureExportSceneSnapshot({ scene, camera, robotRoot: root, proceduralRig: rig, urdfRig: null, articulated: null, timeline });
  const sourceJoint = rig.joints.get('joint_2')!;
  const sourceRotation = sourceJoint.rotation.z;
  (timeline.tracks[0].keyframes[0] as any).value.x = 999;
  root.position.set(50, 50, 50);
  const lateEdit = new THREE.Object3D();
  lateEdit.name = 'late-edit';
  scene.add(lateEdit);

  applyExportSceneSnapshotFrame(snapshot, { joint_2: 75 }, {
    position: [4, 5, 6], target: [0, 0, 0], up: [0, 1, 0], fov: 60,
  }, 0);

  close(sourceJoint.rotation.z, sourceRotation);
  close(root.position.x, 50);
  close(snapshot.proceduralRig!.joints.get('joint_2')!.rotation.z, 75 * Math.PI / 180);
  close(snapshot.robotRoot!.position.x, 1);
  close(snapshot.robotRoot!.position.y, 2);
  close(snapshot.robotRoot!.rotation.y, 0.1);
  assert(!snapshot.scene.getObjectByName('late-edit'), '快照不应包含导出开始后的场景编辑');
  close(snapshot.camera.fov, 60);
  console.log('程序化机构快照隔离通过');
}

{
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const root = new THREE.Group();
  root.name = 'robot-root';
  const link = new THREE.Group();
  link.name = 'link_base';
  const joint = new THREE.Group();
  joint.name = 'joint_shoulder';
  link.add(joint);
  root.add(link);
  scene.add(root);
  const urdfRig: URDFRig = {
    urdf: { name: 'fixture', links: [], joints: [] } as any,
    root,
    joints: new Map([['shoulder', {
      object: joint,
      joint: { name: 'shoulder', type: 'revolute', parent: 'base', child: 'arm', axis: [0, 0, 1] },
      value: 0,
    }]]),
    linkMeshes: new Map([['base', link]]),
  };
  const snapshot = captureExportSceneSnapshot({
    scene, camera, robotRoot: root, proceduralRig: null, urdfRig, articulated: null, timeline: new RobotTimeline('urdf'),
  });
  applyExportSceneSnapshotFrame(snapshot, { shoulder: 90 }, { position: [0, 0, 1], target: [0, 0, 0], fov: 45 }, 0);
  close(joint.rotation.z, 0);
  const expected = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  close(snapshot.urdfRig!.joints.get('shoulder')!.object.quaternion.angleTo(expected), 0);
  console.log('URDF 机构快照隔离通过');
}

{
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const root = new THREE.Group();
  root.name = 'articulated';
  const link = new THREE.Group();
  link.name = 'link__drawer';
  const motion = new THREE.Group();
  motion.name = 'joint_motion__drawer';
  link.add(motion);
  root.add(link);
  scene.add(root);
  const rig = {
    joints: [{ name: 'drawer', type: 'prismatic', motion_node: 'joint_motion__drawer', axis: [1, 0, 0] }],
  } as unknown as ArticulatedRig;
  const snapshot = captureExportSceneSnapshot({
    scene, camera, robotRoot: root, proceduralRig: null, urdfRig: null, articulated: { root, rig }, timeline: new RobotTimeline('glb'),
  });
  applyExportSceneSnapshotFrame(snapshot, { drawer: 180 }, { position: [0, 0, 1], target: [0, 0, 0], fov: 45 }, 0);
  close(motion.position.x, 0);
  close((snapshot.articulated!.root.getObjectByName('joint_motion__drawer') as THREE.Object3D).position.x, Math.PI);
  console.log('铰接 GLB 快照隔离通过');
}
