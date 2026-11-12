// 程序化生成 6 轴机械臂 + 正向运动学
import * as THREE from 'three';
import type { JointState, RobotJointKey } from './joint-engine';
import type { RobotConfig } from '../store';

export interface RobotRig3D {
  root: THREE.Group;
  joints: Map<RobotJointKey, THREE.Object3D>;
  links: THREE.Mesh[];
  endEffector: THREE.Group;
}

export function buildRobotArm(config: RobotConfig): RobotRig3D {
  const root = new THREE.Group();
  root.name = 'robot-root';
  const joints = new Map<RobotJointKey, THREE.Object3D>();
  const links: THREE.Mesh[] = [];

  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.35 });
  const linkMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x06b6d4, metalness: 0.9, roughness: 0.15, emissive: 0x0891b2, emissiveIntensity: 0.4 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.2 });

  // 底座
  const baseGroup = new THREE.Group();
  root.add(baseGroup);
  const baseCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, config.baseHeight, 24), baseMat);
  baseCyl.position.y = config.baseHeight/2;
  baseCyl.castShadow = true; baseCyl.receiveShadow = true;
  baseGroup.add(baseCyl); links.push(baseCyl);
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.015, 8, 32), accentMat);
  baseRing.rotation.x = Math.PI/2; baseRing.position.y = config.baseHeight;
  baseGroup.add(baseRing);

  // J1 腰转
  const j1 = new THREE.Group(); j1.name = 'joint_1'; j1.position.y = config.baseHeight;
  baseGroup.add(j1); joints.set('joint_1', j1);
  const j1h = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.06, 24), jointMat);
  j1h.position.y = 0.03; j1h.castShadow = true; j1.add(j1h); links.push(j1h);
  const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.15, 0.06), linkMat);
  shoulder.position.y = 0.1 + config.linkLengths.shoulder*0.2; shoulder.castShadow = true;
  j1.add(shoulder); links.push(shoulder);

  // J2 肩
  const j2 = new THREE.Group(); j2.name = 'joint_2';
  j2.position.y = config.baseHeight + config.linkLengths.shoulder;
  j1.add(j2); joints.set('joint_2', j2);
  const j2h = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 16), jointMat);
  j2h.castShadow = true; j2.add(j2h); links.push(j2h);

  // 大臂
  const upperArm = new THREE.Group(); j2.add(upperArm);
  const ua = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, config.linkLengths.upperarm-0.06, 6, 12), linkMat);
  ua.position.y = config.linkLengths.upperarm/2; ua.castShadow = true;
  upperArm.add(ua); links.push(ua);
  const uaStripe = new THREE.Mesh(new THREE.BoxGeometry(0.005, config.linkLengths.upperarm*0.8, 0.04), accentMat);
  uaStripe.position.set(0.035, config.linkLengths.upperarm/2, 0);
  upperArm.add(uaStripe);

  // J3 肘
  const j3 = new THREE.Group(); j3.name = 'joint_3';
  j3.position.y = config.linkLengths.upperarm;
  upperArm.add(j3); joints.set('joint_3', j3);
  const j3h = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 16), jointMat);
  j3h.castShadow = true; j3.add(j3h); links.push(j3h);

  // 小臂
  const forearm = new THREE.Group(); j3.add(forearm);
  const fa = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, config.linkLengths.forearm-0.05, 6, 12), linkMat);
  fa.position.y = config.linkLengths.forearm/2; fa.castShadow = true;
  forearm.add(fa); links.push(fa);
  const faStripe = new THREE.Mesh(new THREE.BoxGeometry(0.004, config.linkLengths.forearm*0.75, 0.035), accentMat);
  faStripe.position.set(0.03, config.linkLengths.forearm/2, 0);
  forearm.add(faStripe);

  // J4 腕1
  const j4 = new THREE.Group(); j4.name = 'joint_4';
  j4.position.y = config.linkLengths.forearm;
  forearm.add(j4); joints.set('joint_4', j4);
  const j4h = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 16), jointMat);
  j4h.castShadow = true; j4.add(j4h); links.push(j4h);

  // 腕部
  const wrist = new THREE.Group(); j4.add(wrist);
  // Bug#7 配套：胶囊含端盖总高 = len+2r，原 len=wrist-0.04 时顶端盖侵入 j6 法兰 20mm（自碰撞误报）；
// 收短至 len=wrist-0.09，顶端距法兰底留 5mm 间隙
const wr = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, config.linkLengths.wrist-0.09, 6, 12), linkMat);
  wr.position.y = config.linkLengths.wrist/2; wr.castShadow = true;
  wrist.add(wr); links.push(wr);

  // J5 腕2
  const j5 = new THREE.Group(); j5.name = 'joint_5';
  j5.position.y = config.linkLengths.wrist;
  wrist.add(j5); joints.set('joint_5', j5);
  const j5h = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 16), jointMat);
  j5h.castShadow = true; j5.add(j5h); links.push(j5h);

  // J6 法兰
  const j6 = new THREE.Group(); j6.name = 'joint_6';
  j5.add(j6); joints.set('joint_6', j6);
  const j6h = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.03, 16), jointMat);
  j6h.castShadow = true; j6.add(j6h); links.push(j6h);

  // 末端
  const endEffector = new THREE.Group(); endEffector.name = 'end_effector';
  endEffector.position.y = 0.02; j6.add(endEffector);
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.01, 16), accentMat);
  flange.castShadow = true; endEffector.add(flange);
  const gBase = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.015, 0.04), jointMat);
  gBase.position.y = 0.02; gBase.castShadow = true; endEffector.add(gBase);
  const fL = new THREE.Mesh(new THREE.BoxGeometry(0.008, config.linkLengths.endeffector, 0.012), accentMat);
  fL.position.set(-0.015, 0.02+config.linkLengths.endeffector/2, 0); fL.castShadow = true; endEffector.add(fL);
  const fR = new THREE.Mesh(new THREE.BoxGeometry(0.008, config.linkLengths.endeffector, 0.012), accentMat);
  fR.position.set(0.015, 0.02+config.linkLengths.endeffector/2, 0); fR.castShadow = true; endEffector.add(fR);

  return { root, joints, links, endEffector };
}

export function applyJointAngles(rig: RobotRig3D, js: JointState) {
  rig.joints.get('joint_1')?.rotation.set(0, ((js.joint_1??0)*Math.PI)/180, 0);
  rig.joints.get('joint_2')?.rotation.set(0, 0, ((js.joint_2??0)*Math.PI)/180);
  rig.joints.get('joint_3')?.rotation.set(0, 0, ((js.joint_3??0)*Math.PI)/180);
  rig.joints.get('joint_4')?.rotation.set(((js.joint_4??0)*Math.PI)/180, 0, 0);
  rig.joints.get('joint_5')?.rotation.set(0, 0, ((js.joint_5??0)*Math.PI)/180);
  rig.joints.get('joint_6')?.rotation.set(((js.joint_6??0)*Math.PI)/180, 0, 0);
}
