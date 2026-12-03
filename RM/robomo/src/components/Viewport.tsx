import { useEffect, useMemo, useRef, useState } from 'react';
import { Target, AlertTriangle, Zap, MonitorPlay, Layers, Move3d, Video } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { useAppStore } from '../store';
import { buildRobotArm, applyJointAngles, type RobotRig3D } from '../robot/robot-model';
import {
  buildURDFRobot, computeURDFPlacement, disposeURDFVisualResources,
  loadURDFVisualResources, setURDFJointAngle,
  type URDFRig, type URDFVisualResources,
} from '../robot/urdf-loader';
import { initPhysics, stepPhysics, createGround, createPickableObject, disposePhysics, getPhysicsWorld } from '../robot/physics-engine';
import { getCachedGLTF, getCachedArticulated, setArticulatedJointValues, type GLTFModelInfo } from '../robot/gltf-loader';
import { getPresetById, applyEnvironmentPreset, environmentPresets } from '../robot/environment-presets';
import { sampleRootMotion, type CameraState } from '../robot/robot-timeline';
import { createThreeMesh, updateMeshFromObject } from '../scene/scene-manager';
import { buildColliderVisualization, createColliderMesh } from '../robot/collider-visualization';
import { computeGraspQuality, type GraspQualityResult } from '../robot/grasp-quality';
import { computeInverseDynamics } from '../robot/dynamics';
import { PHYSICS_LEVELS } from '../robot/physics-ir';
import { applyExportSceneSnapshotFrame, captureExportSceneSnapshot, type ExportSceneSnapshot } from '../robot/export-scene-snapshot';

// ===== 工具函数 =====

/**
 * 时间线给的是角度（工作台约定：prismatic 也按度存），
 * 铰接资产要米/弧度，所以统一 ×π/180 再写进节点。
 */
function applyArticulatedFromJointState(jointState: Record<string, number>) {
  const cached = getCachedArticulated();
  if (!cached) return;
  const values: Record<string, number> = {};
  for (const joint of cached.rig.joints) {
    values[joint.name] = (jointState[joint.name] ?? 0) * Math.PI / 180;
  }
  setArticulatedJointValues(values);
}

/**
 * 力矩负载比 → 颜色（热力图映射）
 * @param ratio 0-1
 * @returns hex color string
 */
function getTorqueColor(ratio: number): string {
  // 0.0 蓝色 → 0.5 绿色 → 0.8 黄色 → 1.0 红色
  const clamp = Math.max(0, Math.min(1, ratio));
  let r = 0, g = 0, b = 0;

  if (clamp < 0.5) {
    // 蓝 → 绿
    const t = clamp / 0.5;
    r = Math.round(34 + (34 - 34) * t);
    g = Math.round(197 + (211 - 197) * t);
    b = Math.round(94 + (34 - 94) * t);
  } else if (clamp < 0.8) {
    // 绿 → 黄
    const t = (clamp - 0.5) / 0.3;
    r = Math.round(34 + (234 - 34) * t);
    g = Math.round(211 + (179 - 211) * t);
    b = Math.round(34 + (8 - 34) * t);
  } else {
    // 黄 → 红
    const t = (clamp - 0.8) / 0.2;
    r = Math.round(234 + (239 - 234) * t);
    g = Math.round(179 + (68 - 179) * t);
    b = Math.round(8 + (68 - 8) * t);
  }

  return `rgb(${r}, ${g}, ${b})`;
}

interface ViewportProps {
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
}

export function Viewport({ canvasRef }: ViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const robotGroupRef = useRef<THREE.Group | null>(null);
  const rigRef = useRef<RobotRig3D | null>(null);
  const urdfRigRef = useRef<URDFRig | null>(null);
  const animFrameRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false); // Bug#5：供挂载型 effect 内监听读取最新值

  const robot = useAppStore(s => s.robot);
  const jointState = useAppStore(s => s.jointState);
  const cameraState = useAppStore(s => s.cameraState);
  const setCamera = useAppStore(s => s.setCameraState);
  const currentTime = useAppStore(s => s.currentTime);
  const isPlaying = useAppStore(s => s.isPlaying);
  const playSpeed = useAppStore(s => s.playSpeed);
  const loopPlay = useAppStore(s => s.loopPlay);
  const setTime = useAppStore(s => s.setCurrentTime);
  const tl = useAppStore(s => s.timeline);
  const robotMode = useAppStore(s => s.robotMode);
  const urdfRobot = useAppStore(s => s.urdfRobot);
  const ikMode = useAppStore(s => s.ikMode);
  // Bug#5：挂载型 effect 内的 canvas click 监听闭包捕获首帧 ikMode/isDragging，
  // 导致 IK 点击永不触发；用 ref 每次渲染同步最新值
  const ikModeRef = useRef(ikMode);
  ikModeRef.current = ikMode;
  const collisionState = useAppStore(s => s.collisionState);
  const ikTarget = useAppStore(s => s.ikTarget);
  const solveIK = useAppStore(s => s.solveIKToTarget);
  const physicsEnabled = useAppStore(s => s.physicsEnabled);
  const showJointLabels = useAppStore(s => s.settings.showJointLabels);
  const showCameraPath = useAppStore(s => s.settings.showCameraPath);
  const labelsContainerRef = useRef<HTMLDivElement>(null);
  const labelItemsRef = useRef<Array<{ name: string; obj: THREE.Object3D }>>([]);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const ikTargetRef = useRef<THREE.Mesh | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const groundPlaneRef = useRef(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
  const physicsMeshesRef = useRef<Map<string, THREE.Object3D>>(new Map());
  const physicsInitRef = useRef(false);
  const gltfModelRef = useRef<THREE.Group | null>(null);
  const gltfInfoRef = useRef<GLTFModelInfo | null>(null);
  const urdfResourcesRef = useRef<URDFVisualResources | null>(null);
  const setGLTFModel = useAppStore(s => s.setGLTFModel);
  const environmentPreset = useAppStore(s => s.environmentPreset);
  const setEnvironmentPreset = useAppStore(s => s.setEnvironmentPreset);
  const sceneObjects = useAppStore(s => s.sceneObjects);
  const sceneLightsRef = useRef<{
    ambient: THREE.AmbientLight | null;
    keyLight: THREE.DirectionalLight | null;
    fillLight: THREE.Light | null;
    rimLight: THREE.Light | null;
    ground: THREE.Mesh | null;
  }>({ ambient: null, keyLight: null, fillLight: null, rimLight: null, ground: null });
  const cameraPathRef = useRef<THREE.Line | null>(null);
  const cameraKfMarkersRef = useRef<THREE.Group | null>(null);
  const sceneObjectsGroupRef = useRef<THREE.Group | null>(null);
  const sceneMeshMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const effectsGroupRef = useRef<THREE.Group | null>(null);
  const endEffectorTrailRef = useRef<THREE.Line | null>(null);
  const endEffectorTrailPointsRef = useRef<THREE.Vector3[]>([]);
  const comTrailRef = useRef<THREE.Line | null>(null);
  const comTrailPointsRef = useRef<THREE.Vector3[]>([]);
  const endEffectorGlowRef = useRef<THREE.Mesh | null>(null);
  const lastCollisionCheckRef = useRef<number>(0);
  const prevJointStateRef = useRef<Record<string, number>>({});
  const prevSpeedRef = useRef<Record<string, number>>({});
  const collisionModuleRef = useRef<typeof import('../robot/collision-detection') | null>(null);
  const showCollisionWarning = true; // 可配置是否显示碰撞警告
  const workspaceMeshRef = useRef<THREE.Mesh | null>(null);
  const workspaceInnerMeshRef = useRef<THREE.Mesh | null>(null);
  const jointDataLabelsRef = useRef<HTMLDivElement | null>(null);
  const torqueHeatmapRef = useRef<HTMLDivElement | null>(null);
  const graspQualityRef = useRef<HTMLDivElement | null>(null);
  const graspQualityResultRef = useRef<GraspQualityResult | null>(null);
  const lastGraspCalcRef = useRef(0);
  const lastTorqueCalcRef = useRef(0);
  const torqueLoadRatioRef = useRef<Record<string, number>>({});
  const torquePrevStateRef = useRef<Record<string, number>>({});
  const torquePrevSpeedRef = useRef<Record<string, number>>({});
  const colliderVisGroupRef = useRef<THREE.Group | null>(null);
  const colliderMeshesRef = useRef<Map<string, THREE.Group>>(new Map());
  const textOverlayRef = useRef<HTMLDivElement | null>(null);
  const speedLinesRef = useRef<HTMLDivElement | null>(null);
  const effects = useAppStore(s => s.effects);
  const physicsIR = useAppStore(s => s.physicsIR);

  // 初始化场景
  useEffect(() => {
    if (!containerRef.current) return;

    // 预加载碰撞检测模块
    import('../robot/collision-detection').then(mod => {
      collisionModuleRef.current = mod;
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f8ff);
    scene.fog = null;
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    camera.position.set(0, 0.8, 2.2);
    camera.lookAt(0, 0.3, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;
    if (canvasRef) canvasRef.current = renderer.domElement;

    // 灯光 — Cyber Glass 赛博风格
    const ambient = new THREE.AmbientLight(0x1a1a2e, 0.8);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xe8f4ff, 1.0);
    keyLight.position.set(3, 5, 3);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -3;
    keyLight.shadow.camera.right = 3;
    keyLight.shadow.camera.top = 3;
    keyLight.shadow.camera.bottom = -3;
    scene.add(keyLight);
    // 青色补光（赛博主色）
    const cyanFill = new THREE.PointLight(0x06b6d4, 0.6, 6, 2);
    cyanFill.position.set(-1.5, 1.5, 1);
    scene.add(cyanFill);
    // 紫色轮廓光（赛博强调色）
    const violetRim = new THREE.PointLight(0x8b5cf6, 0.5, 5, 2);
    violetRim.position.set(1.5, 2, -1.5);
    scene.add(violetRim);
    // 粉色氛围光（赛博第三色）
    const pinkAmbient = new THREE.PointLight(0xec4899, 0.25, 4, 2);
    pinkAmbient.position.set(0, 0.5, 1.5);
    scene.add(pinkAmbient);

    // 地面 — 深色赛博风格
    const groundGeo = new THREE.CircleGeometry(4, 64);
    const groundMat = new THREE.MeshStandardMaterial({ 
      color: 0x0a0f1e, 
      roughness: 0.85, 
      metalness: 0.15,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // 保存灯光引用
    sceneLightsRef.current = {
      ambient,
      keyLight,
      fillLight: cyanFill,
      rimLight: violetRim,
      ground,
    };

    // 应用初始环境预设
    const initialPreset = getPresetById(environmentPreset) || environmentPresets[0];
    applyEnvironmentPreset(scene, initialPreset, {
      ambient,
      keyLight,
      fillLight: cyanFill,
      rimLight: violetRim,
    });
    // 应用地面材质
    const groundStdMat = groundMat as THREE.MeshStandardMaterial;
    groundStdMat.color.setHex(initialPreset.ground.color);
    groundStdMat.metalness = initialPreset.ground.metalness;
    groundStdMat.roughness = initialPreset.ground.roughness;

    // 网格 — 蓝紫双色
    const grid = new THREE.GridHelper(4, 20, 0x3b82f6, 0xc7d2fe);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    scene.add(grid);

    // IK 目标标记 — 品牌蓝
    const ikMarkerGeo = new THREE.SphereGeometry(0.03, 16, 16);
    const ikMarkerMat = new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.9 });
    const ikMarker = new THREE.Mesh(ikMarkerGeo, ikMarkerMat);
    ikMarker.visible = false;
    ikMarker.name = 'ik-target';
    scene.add(ikMarker);
    ikTargetRef.current = ikMarker;

    // IK 目标环
    const ikRingGeo = new THREE.RingGeometry(0.04, 0.06, 32);
    const ikRingMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
    const ikRing = new THREE.Mesh(ikRingGeo, ikRingMat);
    ikRing.rotation.x = -Math.PI / 2;
    ikRing.visible = false;
    ikRing.name = 'ik-target-ring';
    scene.add(ikRing);
    (ikMarker as any).ring = ikRing;

    // ===== 相机路径可视化 =====
    const camPathMat = new THREE.LineBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.6,
    });
    const camPathGeo = new THREE.BufferGeometry();
    const cameraPath = new THREE.Line(camPathGeo, camPathMat);
    cameraPath.visible = false;
    cameraPath.name = 'camera-path';
    scene.add(cameraPath);
    cameraPathRef.current = cameraPath;

    // 相机关键帧标记组
    const camKfMarkers = new THREE.Group();
    camKfMarkers.visible = false;
    camKfMarkers.name = 'camera-kf-markers';
    scene.add(camKfMarkers);
    cameraKfMarkersRef.current = camKfMarkers;

    // 场景物体组
    const sceneObjectsGroup = new THREE.Group();
    sceneObjectsGroup.name = 'scene-objects';
    scene.add(sceneObjectsGroup);
    sceneObjectsGroupRef.current = sceneObjectsGroup;

    // 特效组
    const effectsGroup = new THREE.Group();
    effectsGroup.name = 'effects';
    scene.add(effectsGroup);
    effectsGroupRef.current = effectsGroup;

    // 碰撞体可视化组
    const colliderVisGroup = new THREE.Group();
    colliderVisGroup.name = 'collider-visualization';
    colliderVisGroup.visible = false;
    scene.add(colliderVisGroup);
    colliderVisGroupRef.current = colliderVisGroup;

    // 末端轨迹线
    const trailGeo = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.8,
      linewidth: 2,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    effectsGroup.add(trailLine);
    endEffectorTrailRef.current = trailLine;

    // 重心轨迹线
    const comTrailGeo = new THREE.BufferGeometry();
    const comTrailMat = new THREE.LineBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.7,
      linewidth: 2,
    });
    const comTrailLine = new THREE.Line(comTrailGeo, comTrailMat);
    comTrailLine.visible = false;
    effectsGroup.add(comTrailLine);
    comTrailRef.current = comTrailLine;

    // 末端发光效果
    const glowGeo = new THREE.SphereGeometry(0.04, 24, 24);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.6,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    effectsGroup.add(glow);
    endEffectorGlowRef.current = glow;

    // 工作空间可视化（外球）
    const wsGeo = new THREE.SphereGeometry(1, 32, 16);
    const wsMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      wireframe: false,
    });
    const wsMesh = new THREE.Mesh(wsGeo, wsMat);
    wsMesh.visible = false;
    effectsGroup.add(wsMesh);
    workspaceMeshRef.current = wsMesh;

    // 工作空间线框
    const wsWireGeo = new THREE.SphereGeometry(1, 16, 8);
    const wsWireMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.15,
      wireframe: true,
    });
    const wsWireMesh = new THREE.Mesh(wsWireGeo, wsWireMat);
    wsWireMesh.visible = false;
    effectsGroup.add(wsWireMesh);
    workspaceInnerMeshRef.current = wsWireMesh;

    // 机器人组
    const robotGroup = new THREE.Group();
    scene.add(robotGroup);
    robotGroupRef.current = robotGroup;

    // 控制器
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.3, 0);
    controls.minDistance = 0.5;
    controls.maxDistance = 8;
    controls.maxPolarAngle = Math.PI / 2 + 0.2;
    controlsRef.current = controls;

    controls.addEventListener('start', () => { setIsDragging(true); isDraggingRef.current = true; });
    controls.addEventListener('end', () => { setIsDragging(false); isDraggingRef.current = false; });

    // IK 点击交互
    const handleCanvasClick = (e: MouseEvent) => {
      // Bug#5 修复：读 ref 而非闭包捕获的首帧值
      if (!ikModeRef.current || !cameraRef.current || !rendererRef.current || !containerRef.current) return;
      if (isDraggingRef.current) return; // 拖动时不触发

      const rect = containerRef.current.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );

      raycasterRef.current.setFromCamera(mouse, cameraRef.current);
      const intersectPoint = new THREE.Vector3();
      if (raycasterRef.current.ray.intersectPlane(groundPlaneRef.current, intersectPoint)) {
        if (useAppStore.getState().robotMode === 'procedural') {
          const maxDist = 1.5;
          const dist = Math.sqrt(intersectPoint.x ** 2 + intersectPoint.z ** 2);
          if (dist > maxDist) {
            const scale = maxDist / dist;
            intersectPoint.x *= scale;
            intersectPoint.z *= scale;
          }
          intersectPoint.y = Math.max(0, Math.min(1.5, intersectPoint.y));
        }
        solveIK([intersectPoint.x, intersectPoint.y, intersectPoint.z]);
      }
    };

    renderer.domElement.addEventListener('click', handleCanvasClick);

    const handleResize = () => {
      if (!containerRef.current || !renderer || !camera) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    handleResize();
    window.addEventListener('resize', handleResize);

    // 动画循环
    const animate = (t: number) => {
      animFrameRef.current = requestAnimationFrame(animate);
      const dt = (t - lastTimeRef.current) / 1000;
      lastTimeRef.current = t;
      const s = useAppStore.getState(); // 每帧读取最新状态（特效/物理等级等）

      // 播放控制（必须读 s 里的最新值：这个 animate 挂在空依赖 effect 上，
      // 直接用外层 isPlaying/playSpeed/loopPlay 会永远拿到首帧的 false/1/false）
      if (s.isPlaying) {
        const previewRange = s.exportState.previewRange;
        const rangeStart = previewRange?.start ?? 0;
        const rangeEnd = previewRange?.end ?? s.timeline.duration;
        const newTime = s.currentTime + dt * s.playSpeed;
        if (newTime >= rangeEnd) {
          if (s.loopPlay) {
            setTime(rangeStart);
          } else {
            setTime(rangeEnd);
            useAppStore.setState({ isPlaying: false });
          }
        } else {
          setTime(newTime);
        }
      }

      // 物理步进
      if (physicsEnabled && physicsInitRef.current && physicsMeshesRef.current.size > 0) {
        const fixedDt = Math.min(dt, 1/30);
        stepPhysics(fixedDt, physicsMeshesRef.current);
      }

      controls.update();

      // 整机根运动
      if (robotGroupRef.current) {
        const rootMotion = sampleRootMotion(s.timeline, s.currentTime);
        robotGroupRef.current.position.set(rootMotion?.x ?? 0, rootMotion?.y ?? 0, rootMotion?.z ?? 0);
        robotGroupRef.current.rotation.y = rootMotion?.yaw ?? 0;
      }

      // 更新关节标签位置
      if (showJointLabels && labelsContainerRef.current) {
        const labels = labelsContainerRef.current.children;
        const items = labelItemsRef.current;
        if (items.length === labels.length && items.length > 0) {
          const rect = containerRef.current?.getBoundingClientRect();
          if (rect) {
            const v = new THREE.Vector3();
            for (let i = 0; i < items.length; i++) {
              items[i].obj.getWorldPosition(v);
              v.project(camera);
              const x = (v.x * 0.5 + 0.5) * rect.width;
              const y = (-v.y * 0.5 + 0.5) * rect.height;
              const el = labels[i] as HTMLElement;
              if (v.z < 1) {
                el.style.display = 'block';
                el.style.transform = `translate(${x}px, ${y}px)`;
              } else {
                el.style.display = 'none';
              }
            }
          }
        }
      }

      // ===== 数据特效更新 =====
      const trailEffect = s.effects.find(e => e.type === 'trail' && e.enabled);
      const glowEffect = s.effects.find(e => e.type === 'glow' && e.enabled);
      const trailLine = endEffectorTrailRef.current;
      const glowMesh = endEffectorGlowRef.current;

      if (trailLine) {
        trailLine.visible = !!trailEffect;
        if (trailEffect && robotGroupRef.current) {
          // 找到末端位置（用最后一个关节子节点的位置近似）
          const endPos = new THREE.Vector3();
          let lastChild: THREE.Object3D | null = null;
          robotGroupRef.current.traverse((child) => {
            if (child instanceof THREE.Mesh && child.name !== 'floor' && child.name !== 'grid') {
              lastChild = child;
            }
          });
          if (lastChild) {
            (lastChild as THREE.Object3D).getWorldPosition(endPos);

            // 添加到轨迹点
            const points = endEffectorTrailPointsRef.current;
            const lastPoint = points[points.length - 1];
            if (!lastPoint || lastPoint.distanceTo(endPos) > 0.005) {
              points.push(endPos.clone());
              // 限制轨迹点数量
              const maxPoints = trailEffect.params?.fade ? 200 : 500;
              if (points.length > maxPoints) {
                points.shift();
              }
            }

            if (points.length > 1) {
              trailLine.geometry.dispose();
              trailLine.geometry = new THREE.BufferGeometry().setFromPoints(points);
            }
          }
        }
        // 未播放时不积累轨迹
        if (!isPlaying && trailEffect) {
          // 保持当前轨迹
        }
      }

      if (glowMesh) {
        glowMesh.visible = !!glowEffect;
        if (glowEffect && robotGroupRef.current) {
          const endPos = new THREE.Vector3();
          let lastChild: THREE.Object3D | null = null;
          robotGroupRef.current.traverse((child) => {
            if (child instanceof THREE.Mesh && child.name !== 'floor' && child.name !== 'grid') {
              lastChild = child;
            }
          });
          if (lastChild) {
            (lastChild as THREE.Object3D).getWorldPosition(endPos);
            glowMesh.position.copy(endPos);
            // 呼吸效果
            const pulse = 1 + Math.sin(Date.now() * 0.003) * 0.2;
            glowMesh.scale.setScalar(pulse);
          }
        }
      }

      // ===== 重心轨迹特效 =====
      const comTrailEffect = s.effects.find(e => e.type === 'com-trail' && e.enabled);
      const comTrailLine = comTrailRef.current;
      if (comTrailLine) {
        const canShow = comTrailEffect && s.physicsIR.level >= 3 && rigRef.current;
        comTrailLine.visible = !!canShow;

        if (canShow) {
          // 计算整体重心（各 link 质量加权平均，简化版）
          const totalMass = Object.values(s.physicsIR.links).reduce(
            (sum, l) => sum + (l.mass?.value ?? 0),
            0
          );

          if (totalMass > 0) {
            const comWorld = new THREE.Vector3();
            const joints = rigRef.current!.joints as Map<string, THREE.Object3D>;

            const linkToJoint: Record<string, string> = {
              base_link: 'joint_0_base',
              link_1: 'joint_1',
              link_2: 'joint_2',
              link_3: 'joint_3',
              link_4: 'joint_4',
              link_5: 'joint_5',
              link_6: 'joint_6',
            };

            Object.values(s.physicsIR.links).forEach((link) => {
              const jointKey = linkToJoint[link.id];
              const jointObj = jointKey ? joints.get(jointKey) : null;
              if (!jointObj) return;

              const mass = link.mass?.value ?? 0;
              const worldPos = new THREE.Vector3();
              jointObj.getWorldPosition(worldPos);
              comWorld.addScaledVector(worldPos, mass / totalMass);
            });

            // 添加到轨迹点
            const points = comTrailPointsRef.current;
            const lastPoint = points[points.length - 1];
            if (!lastPoint || lastPoint.distanceTo(comWorld) > 0.003) {
              points.push(comWorld.clone());
              const maxPoints = comTrailEffect?.params?.fade ? 150 : 300;
              if (points.length > maxPoints) {
                points.shift();
              }
            }

            if (points.length > 1) {
              comTrailLine.geometry.dispose();
              comTrailLine.geometry = new THREE.BufferGeometry().setFromPoints(points);
            }
          }
        } else if (!comTrailEffect) {
          // 关闭时清空轨迹
          comTrailPointsRef.current = [];
        }
      }

      // ===== 工作空间特效 =====
      const wsEffect = s.effects.find(e => e.type === 'workspace' && e.enabled);
      const wsOuter = workspaceMeshRef.current;
      const wsInner = workspaceInnerMeshRef.current;

      if (wsOuter && wsInner) {
        const showWS = !!wsEffect;
        wsOuter.visible = showWS;
        wsInner.visible = showWS;

        if (showWS && robot) {
          const L = robot.linkLengths;
          const maxReach = L.upperarm + L.forearm + L.wrist + L.endeffector;
          const minReach = Math.abs(L.upperarm - L.forearm - L.wrist - L.endeffector);

          wsOuter.scale.setScalar(maxReach);
          wsInner.scale.setScalar(minReach);

          const color = wsEffect.params?.color ? new THREE.Color(wsEffect.params.color) : new THREE.Color(0x06b6d4);
          (wsOuter.material as THREE.MeshBasicMaterial).color.copy(color);
          (wsInner.material as THREE.MeshBasicMaterial).color.copy(color);

          // 缓慢旋转增加动感
          wsOuter.rotation.y += 0.001;
          wsInner.rotation.y -= 0.0015;
        }
      }

      // ===== 关节数据特效 =====
      const jdEffect = s.effects.find(e => e.type === 'joint-data' && e.enabled);
      if (jointDataLabelsRef.current) {
        jointDataLabelsRef.current.style.display = jdEffect ? 'block' : 'none';

        if (jdEffect && rigRef.current && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const labels = jointDataLabelsRef.current.children;
          const joints = rigRef.current.joints;
          let idx = 0;

          joints.forEach((jointObj, key) => {
            if (idx >= labels.length) return;
            const worldPos = new THREE.Vector3();
            jointObj.getWorldPosition(worldPos);

            const v = worldPos.clone().project(camera);
            const x = (v.x * 0.5 + 0.5) * rect.width;
            const y = (-v.y * 0.5 + 0.5) * rect.height;

            const el = labels[idx] as HTMLElement;
            if (v.z < 1) {
              el.style.display = 'block';
              el.style.transform = `translate(${x}px, ${y}px)`;

              // 更新关节角度数值
              const joint = robot.joints.find(item => item.key === key);
              const prismatic = joint?.type === 'prismatic';
              const value = jointState[key] ?? 0;
              const display = prismatic ? value.toFixed(3) : value.toFixed(1);
              const nameEl = el.querySelector('.joint-data-name');
              const valEl = el.querySelector('.joint-data-value');
              if (nameEl) nameEl.textContent = key.replace('joint_', 'J');
              if (valEl) valEl.textContent = `${display}${prismatic ? 'm' : '°'}`;
            } else {
              el.style.display = 'none';
            }
            idx++;
          });
        }
      }

      // ===== 力矩热力图特效 =====
      const torqueEffect = s.effects.find(e => e.type === 'torque-heatmap' && e.enabled);
      if (torqueHeatmapRef.current) {
        const canShow = torqueEffect && s.physicsIR.level >= 3;
        torqueHeatmapRef.current.style.display = canShow ? 'block' : 'none';

        if (canShow && rigRef.current && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const labels = torqueHeatmapRef.current.children;
          const joints = rigRef.current.joints;
          let idx = 0;

          // 实时逆动力学（限频，跳过离心项）：重力负载 + 关节速度/加速度动态项
          // 使用独立的历史 ref，避免污染关节标签区域的速度统计
          const nowMs = performance.now();
          if (nowMs - lastTorqueCalcRef.current > 120) {
            lastTorqueCalcRef.current = nowMs;
            const st = useAppStore.getState();
            const vel: Record<string, number> = {};
            const acc: Record<string, number> = {};
            for (const j of st.robot.joints) {
              const prevVal = torquePrevStateRef.current?.[j.key] ?? st.jointState[j.key] ?? 0;
              const speedDeg = ((st.jointState[j.key] ?? 0) - prevVal) * 60; // deg/s @60fps
              vel[j.key] = speedDeg;
              acc[j.key] = (speedDeg - (torquePrevSpeedRef.current?.[j.key] ?? 0)) * 60; // deg/s²
            }
            const result = computeInverseDynamics({
              robotConfig: st.robot,
              physics: st.physicsIR,
              jointState: st.jointState,
              jointVelocity: vel,
              jointAcceleration: acc,
              includeCentrifugal: false,
            });
            // 缓存各关节 |τ|/limit 负载比
            torqueLoadRatioRef.current = {};
            for (const [k, tau] of Object.entries(result.torques)) {
              const limit = st.physicsIR.joints[k]?.torqueLimit?.value ?? 0;
              torqueLoadRatioRef.current[k] = limit > 0 ? Math.min(1, Math.abs(tau) / limit) : 0;
            }
            torquePrevSpeedRef.current = vel;
            torquePrevStateRef.current = { ...st.jointState };
          }
          const loadRatios = torqueLoadRatioRef.current;

          joints.forEach((jointObj, key) => {
            if (idx >= labels.length) return;
            const worldPos = new THREE.Vector3();
            jointObj.getWorldPosition(worldPos);

            const v = worldPos.clone().project(camera);
            const x = (v.x * 0.5 + 0.5) * rect.width;
            const y = (-v.y * 0.5 + 0.5) * rect.height;

            const el = labels[idx] as HTMLElement;
            if (v.z < 1) {
              el.style.display = 'flex';
              el.style.transform = `translate(${x}px, ${y}px)`;

              // 数值逆动力学负载比（重力 + 动态），限频 120ms 更新
              const torqueLimit = s.physicsIR.joints[key]?.torqueLimit?.value || 10;
              const loadRatio = Math.min(1, loadRatios[key] ?? 0);

              // 颜色映射：蓝→绿→黄→红
              const color = getTorqueColor(loadRatio);

              const dotEl = el.querySelector('.torque-heat-dot') as HTMLElement;
              const valEl = el.querySelector('.torque-heat-value') as HTMLElement;
              if (dotEl) {
                dotEl.style.backgroundColor = color;
                dotEl.style.boxShadow = `0 0 12px ${color}`;
                dotEl.style.transform = `scale(${0.8 + loadRatio * 0.6})`;
              }
              if (valEl) {
                valEl.textContent = `${(loadRatio * 100).toFixed(0)}%`;
                valEl.style.color = color;
              }
            } else {
              el.style.display = 'none';
            }
            idx++;
          });
        }
      }

      // ===== 抓取质量指示器 =====
      const graspEffect = s.effects.find(e => e.type === 'grasp-quality' && e.enabled);
      if (graspQualityRef.current) {
        const canShow = graspEffect && s.physicsIR.level >= 4 && rigRef.current;
        graspQualityRef.current.style.display = canShow ? 'flex' : 'none';

        if (canShow && containerRef.current) {
          // 找到末端执行器
          const endEffector = rigRef.current!.endEffector;
          const worldPos = new THREE.Vector3();
          endEffector.getWorldPosition(worldPos);

          const v = worldPos.clone().project(camera);
          const rect = containerRef.current.getBoundingClientRect();
          const x = (v.x * 0.5 + 0.5) * rect.width;
          const y = (-v.y * 0.5 + 0.5) * rect.height;

          if (v.z < 1) {
            graspQualityRef.current.style.transform = `translate(${x}px, ${y}px)`;
            graspQualityRef.current.style.display = 'flex';

            // 真实五维评分（PRD 4.4.3）：接触点/力封闭/重心/摩擦/稳定 + 雅可比可操作性
            // 数值雅可比有一定开销，限频 120ms 重算一次
            const nowMs = performance.now();
            if (nowMs - lastGraspCalcRef.current > 120) {
              lastGraspCalcRef.current = nowMs;
              const st = useAppStore.getState();
              graspQualityResultRef.current = computeGraspQuality({
                endEffectorPos: worldPos,
                sceneObjects: st.sceneObjects,
                physics: st.physicsIR,
                robotConfig: st.robot,
                jointState: st.jointState,
              });
            }

            const result = graspQualityResultRef.current;
            const color = result?.color ?? '#64748b';
            const ringFill = graspQualityRef.current.querySelector('.grasp-quality-fill') as HTMLElement;
            const valEl = graspQualityRef.current.querySelector('.grasp-quality-value') as HTMLElement;
            const ring = graspQualityRef.current.querySelector('.grasp-quality-ring') as HTMLElement;
            const labelEl = graspQualityRef.current.querySelector('.grasp-quality-label') as HTMLElement;

            if (ringFill && result) {
              ringFill.style.background = `conic-gradient(${color} ${result.score * 3.6}deg, rgba(255,255,255,0.1) 0deg)`;
            }
            if (valEl && result) {
              valEl.textContent = result.grade === 'none' ? '—' : `${result.score}`;
              valEl.style.color = color;
            }
            if (labelEl && result) {
              labelEl.textContent = result.grade === 'none' ? '抓取质量' : `抓取质量·${result.gradeLabel}`;
            }
            if (ring) {
              ring.style.borderColor = color;
              ring.style.boxShadow = `0 0 20px ${color}40`;
            }
          } else {
            graspQualityRef.current.style.display = 'none';
          }
        }
      }

      // ===== 碰撞体可视化位置同步 =====
      if (colliderVisGroupRef.current?.visible && rigRef.current) {
        const joints = rigRef.current.joints as Map<string, THREE.Object3D>;
        colliderMeshesRef.current.forEach((colGroup, jointKey) => {
          const jointObj = joints.get(jointKey);
          if (!jointObj) return;
          const worldPos = new THREE.Vector3();
          const worldQuat = new THREE.Quaternion();
          jointObj.getWorldPosition(worldPos);
          jointObj.getWorldQuaternion(worldQuat);
          colGroup.position.copy(worldPos);
          colGroup.quaternion.copy(worldQuat);
        });
      }

      // ===== 实时碰撞检测 =====
      if (rigRef.current && collisionModuleRef.current) {
        const frame = Math.floor(Date.now() / 200); // 5Hz 检测频率
        if (lastCollisionCheckRef.current !== frame) {
          lastCollisionCheckRef.current = frame;
          try {
            const result = collisionModuleRef.current.checkSelfCollision(rigRef.current.joints, robot, 0.015);
            const prev = useAppStore.getState().collisionState;
            if (result.hasCollision !== prev.hasCollision ||
                result.pairs.length !== prev.pairs.length) {
              useAppStore.setState({
                collisionState: {
                  hasCollision: result.hasCollision,
                  pairs: result.pairs.map(p => ({ objectA: p.objectA, objectB: p.objectB, severity: p.severity })),
                  minDistance: result.minDistance,
                },
              });
            }
          } catch {
            // ignore
          }
        }
      }

      // ===== 文字叠加特效 =====
      const textEffect = s.effects.find(e => e.type === 'text-overlay' && e.enabled);
      if (textOverlayRef.current) {
        if (textEffect) {
          textOverlayRef.current.style.display = 'flex';
          const titleEl = textOverlayRef.current.querySelector('.text-overlay-title');
          const subEl = textOverlayRef.current.querySelector('.text-overlay-subtitle');
          if (titleEl && textEffect.params?.title !== undefined) {
            titleEl.textContent = textEffect.params.title;
          }
          if (subEl && textEffect.params?.subtitle !== undefined) {
            subEl.textContent = textEffect.params.subtitle;
          }
          // 位置
          const position = textEffect.params?.position || 'center';
          textOverlayRef.current.className = `text-overlay text-overlay-${position}`;
        } else {
          textOverlayRef.current.style.display = 'none';
        }
      }

      // ===== 速度线特效 =====
      const speedEffect = s.effects.find(e => e.type === 'speed-line' && e.enabled);
      if (speedLinesRef.current) {
        if (speedEffect && isPlaying) {
          speedLinesRef.current.style.display = 'block';
          speedLinesRef.current.style.opacity = '0.5';
        } else {
          speedLinesRef.current.style.display = 'none';
        }
      }

      // 更新 prev refs（用于力矩计算）
      if (rigRef.current) {
        const nextSpeed: Record<string, number> = {};
        rigRef.current.joints.forEach((_j, key) => {
          const speed = Math.abs(
            (jointState[key] || 0) - (prevJointStateRef.current?.[key] || 0)
          ) * 60;
          nextSpeed[key] = speed;
        });
        prevSpeedRef.current = nextSpeed;
        prevJointStateRef.current = { ...jointState };
      }

      renderer.render(scene, camera);
    };
    animFrameRef.current = requestAnimationFrame(animate);

    // 窗口大小调整
    const ro = new ResizeObserver(handleResize);
    ro.observe(containerRef.current);

    return () => {
      cancelAnimationFrame(animFrameRef.current);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('click', handleCanvasClick);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      disposePhysics();
      physicsInitRef.current = false;
      if (containerRef.current && renderer.domElement.parentNode === containerRef.current) {
        containerRef.current.removeChild(renderer.domElement);
      }
    };
  }, []);

  // 切换 URDF / 程序化模型
  useEffect(() => {
    if (!robotGroupRef.current || !sceneRef.current) return;
    const group = robotGroupRef.current;
    let cancelled = false;

    while (group.children.length > 0) group.remove(group.children[0]);

    /** 用解析好的模型构建机器人并居中、抬到地面 */
    const buildURDFIntoGroup = (resources: URDFVisualResources) => {
      if (!urdfRobot) return;
      const urdfRig = buildURDFRobot(urdfRobot, resources.meshCache, resources.glbSources);
      // 居中并抬到地面；放置偏移发布到 store：交换格式相机是 spec 坐标，显示与导出都按它换算
      const placement = computeURDFPlacement(urdfRig);
      urdfRig.root.position.set(...placement);
      useAppStore.setState({ urdfPlacementOffset: placement });
      const box = new THREE.Box3().setFromObject(urdfRig.root);
      group.add(urdfRig.root);
      urdfRigRef.current = urdfRig;
      rigRef.current = null;
      urdfResourcesRef.current = resources;
      // 调整相机距离
      if (cameraRef.current && controlsRef.current && !useAppStore.getState().timeline.getCameraStateAtTime(0)) {
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);
        const dist = maxDim * 2.5;
        cameraRef.current.position.set(0, size.y * 0.6, dist);
        controlsRef.current.target.set(0, size.y * 0.4, 0);
        controlsRef.current.update();
      }
    };

    if (robotMode === 'urdf' && urdfRobot) {
      loadURDFVisualResources(urdfRobot).then(resources => {
        if (cancelled || !robotGroupRef.current) {
          disposeURDFVisualResources(resources);
          return;
        }
        while (group.children.length > 0) group.remove(group.children[0]);
        buildURDFIntoGroup(resources);
      }).catch(error => {
        if (!cancelled) console.error('URDF 视觉资源加载失败：', error);
      });
    } else {
      const rig = buildRobotArm(robot);
      applyJointAngles(rig, jointState as any);
      group.add(rig.root);
      rigRef.current = rig;
      urdfRigRef.current = null;
      urdfResourcesRef.current = null;
    }

    return () => {
      cancelled = true;
      if (urdfResourcesRef.current) {
        disposeURDFVisualResources(urdfResourcesRef.current);
        urdfResourcesRef.current = null;
      }
    };
  }, [robotMode, urdfRobot, robot]);

  // 更新关节标签数据
  useEffect(() => {
    const items: Array<{ name: string; obj: THREE.Object3D }> = [];
    if (robotMode === 'urdf' && urdfRigRef.current) {
      urdfRigRef.current.joints.forEach((info, name) => {
        items.push({ name, obj: info.object });
      });
    } else if (rigRef.current) {
      rigRef.current.joints.forEach((obj, key) => {
        const jointDef = robot.joints.find(j => j.key === key);
        items.push({ name: jointDef?.name || key, obj });
      });
    }
    labelItemsRef.current = items;
    setLabelNames(items.map(i => i.name));
  }, [robotMode, urdfRobot, robot]);

  // 关节角度更新
  useEffect(() => {
    if (rigRef.current) {
      applyJointAngles(rigRef.current, jointState as any);
    } else if (urdfRigRef.current) {
      for (const [name, entry] of urdfRigRef.current.joints) {
        setURDFJointAngle(urdfRigRef.current, name,
          entry.joint.type === 'prismatic' ? (jointState[name] ?? 0) : (jointState[name] ?? 0) * Math.PI / 180);
      }
    }
    applyArticulatedFromJointState(jointState);
  }, [jointState]);

  // IK 目标点更新
  useEffect(() => {
    if (!ikTargetRef.current) return;
    const marker = ikTargetRef.current;
    const ring = (marker as any).ring as THREE.Mesh | undefined;
    if (ikMode && ikTarget) {
      marker.visible = true;
      marker.position.set(ikTarget[0], ikTarget[1], ikTarget[2]);
      if (ring) {
        ring.visible = true;
        ring.position.set(ikTarget[0], 0.001, ikTarget[2]);
      }
    } else {
      marker.visible = false;
      if (ring) ring.visible = false;
    }
  }, [ikMode, ikTarget]);

  // 物理引擎开关
  useEffect(() => {
    if (!sceneRef.current) return;
    const scene = sceneRef.current;

    if (physicsEnabled) {
      // 初始化物理世界
      initPhysics().then(() => {
        physicsInitRef.current = true;
        createGround(4);

        // 创建几个可交互的盒子
        const positions: [number, number, number][] = [
          [0.2, 0.5, 0.2],
          [-0.2, 0.8, 0.1],
          [0.1, 1.0, -0.15],
        ];
        positions.forEach((pos, i) => {
          const name = `box_${i}`;
          const { mesh } = createPickableObject(name, pos, 'box', 0.06);
          scene.add(mesh);
          physicsMeshesRef.current.set(name, mesh);
        });
      });
    } else {
      // 移除物理物体
      physicsMeshesRef.current.forEach((mesh, name) => {
        scene.remove(mesh);
      });
      physicsMeshesRef.current.clear();
      disposePhysics();
      physicsInitRef.current = false;
    }
  }, [physicsEnabled]);

  // 碰撞体可视化更新
  const showColliders = effects.some(e => e.type === 'collision-view' && e.enabled);
  useEffect(() => {
    if (!colliderVisGroupRef.current || !rigRef.current) return;
    const group = colliderVisGroupRef.current;
    const rig = rigRef.current;

    // 清空旧的
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
    colliderMeshesRef.current.clear();

    if (!showColliders || physicsIR.level < 1) {
      group.visible = false;
      return;
    }

    group.visible = true;

    // 遍历 physicsIR.links，找到对应的关节
    const linkToJoint: Record<string, string> = {
      base_link: 'joint_0_base',
      link_1: 'joint_1',
      link_2: 'joint_2',
      link_3: 'joint_3',
      link_4: 'joint_4',
      link_5: 'joint_5',
      link_6: 'joint_6',
      end_effector: 'joint_6', // 末端跟随最后一个关节
    };

    Object.values(physicsIR.links).forEach((link) => {
      if (!link.colliders || link.colliders.length === 0) return;

      const jointKey = linkToJoint[link.id] ?? link.id;
      const joints = rig.joints as Map<string, THREE.Object3D>;
      const jointObj = joints.get(jointKey);
      if (!jointObj) return;

      // 为每个 link 创建碰撞体组（位置相对于关节）
      const linkColliderGroup = new THREE.Group();
      linkColliderGroup.name = `col-${link.id}`;

      link.colliders.forEach((col) => {
        const colGroup = createColliderMesh(col);
        linkColliderGroup.add(colGroup);
      });

      // 将碰撞体组加入场景，位置在动画循环中跟随关节更新
      group.add(linkColliderGroup);
      (colliderMeshesRef.current as Map<string, THREE.Group>).set(jointKey, linkColliderGroup);
    });
  }, [showColliders, physicsIR, physicsIR.level]);

  // GLTF 模型加载
  const gltfModel = useAppStore(s => s.gltfModel);
  useEffect(() => {
    if (!sceneRef.current) return;
    const scene = sceneRef.current;
    const robotGroup = robotGroupRef.current;

    // 移除旧的 GLTF 模型
    if (gltfModelRef.current) {
      if (robotGroup) robotGroup.remove(gltfModelRef.current);
      gltfModelRef.current = null;
      gltfInfoRef.current = null;
    }

    if (gltfModel) {
      const { group, info } = getCachedGLTF();
      if (group) {
        gltfModelRef.current = group;
        gltfInfoRef.current = info;
        // 添加到机器人组或场景中
        if (robotGroup) {
          robotGroup.add(group);
        } else {
          scene.add(group);
        }
      }
    }
  }, [gltfModel]);

  // 环境预设切换
  useEffect(() => {
    if (!sceneRef.current) return;
    const preset = getPresetById(environmentPreset);
    if (!preset) return;

    const lights = sceneLightsRef.current;
    applyEnvironmentPreset(sceneRef.current, preset, {
      ambient: lights.ambient ?? undefined,
      keyLight: lights.keyLight ?? undefined,
      fillLight: lights.fillLight ?? undefined,
      rimLight: lights.rimLight ?? undefined,
    });

    // 强制浅色背景（玻璃新拟态风格）
    sceneRef.current.background = new THREE.Color(0xf5f8ff);
    sceneRef.current.fog = null;

    // 更新地面材质
    if (lights.ground) {
      const mat = lights.ground.material as THREE.MeshStandardMaterial;
      mat.color.setHex(preset.ground.color);
      mat.metalness = preset.ground.metalness;
      mat.roughness = preset.ground.roughness;
      mat.needsUpdate = true;
    }

    // 更新机器人材质（如果是程序化模型）
    if (robotGroupRef.current) {
      const robotGroup = robotGroupRef.current;
      robotGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (mat.isMeshStandardMaterial) {
            // 只修改非关节球体的材质（关节球用强调色）
            if (mesh.name.startsWith('joint_')) {
              mat.color.setHex(preset.accent.color);
              mat.emissive.setHex(preset.accent.color);
              mat.emissiveIntensity = 0.4;
            } else {
              mat.color.setHex(preset.robot.color);
              mat.metalness = preset.robot.metalness;
              mat.roughness = preset.robot.roughness;
              if (preset.robot.emissive !== undefined) {
                mat.emissive.setHex(preset.robot.emissive);
                mat.emissiveIntensity = preset.robot.emissiveIntensity ?? 0;
              }
            }
            mat.needsUpdate = true;
          }
        }
      });
    }
  }, [environmentPreset]);

  // Apply timeline camera on seek/import. Manual orbit updates the camera only
  // when there is no animated camera at the current playhead.
  const cameraTimeline = useAppStore(s => s.timeline);
  const sampledCamera = useMemo(() => cameraTimeline.getCameraStateAtTime(currentTime), [cameraTimeline, currentTime]);
  const animatedCamera = sampledCamera !== null;
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !sampledCamera || isDragging) return;
    camera.position.set(...sampledCamera.position);
    camera.up.set(...(sampledCamera.up ?? [0, 1, 0]));
    camera.fov = sampledCamera.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...sampledCamera.target);
    controls.update();
  }, [sampledCamera, isDragging]);

  useEffect(() => {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls || animatedCamera || isDragging) return;
    setCamera({
      position: cam.position.toArray(),
      target: controls.target.toArray(),
      fov: cam.fov,
    });
  }, [cameraState.position[0], animatedCamera, isDragging, setCamera]);

  // 播放状态变化时清除轨迹
  useEffect(() => {
    if (!isPlaying) {
      // 暂停时不清除，停止到 0 时清除
    }
  }, [isPlaying]);

  // currentTime 回到 0 时清除轨迹
  useEffect(() => {
    if (currentTime === 0) {
      endEffectorTrailPointsRef.current = [];
      const trailLine = endEffectorTrailRef.current;
      if (trailLine) {
        trailLine.geometry.dispose();
        trailLine.geometry = new THREE.BufferGeometry();
      }
      // 同时清除重心轨迹
      comTrailPointsRef.current = [];
      const comLine = comTrailRef.current;
      if (comLine) {
        comLine.geometry.dispose();
        comLine.geometry = new THREE.BufferGeometry();
      }
    }
  }, [currentTime]);

  // ===== 场景物体同步 =====
  useEffect(() => {
    const group = sceneObjectsGroupRef.current;
    const meshMap = sceneMeshMapRef.current;
    if (!group) return;

    // 移除已删除的物体
    const currentIds = new Set(sceneObjects.map(o => o.id));
    for (const [id, mesh] of meshMap) {
      if (!currentIds.has(id)) {
        group.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        meshMap.delete(id);
      }
    }

    // 添加/更新物体
    for (const obj of sceneObjects) {
      let mesh = meshMap.get(obj.id);
      if (!mesh) {
        mesh = createThreeMesh(obj);
        group.add(mesh);
        meshMap.set(obj.id, mesh);
      } else {
        updateMeshFromObject(mesh, obj);
      }
    }
  }, [sceneObjects]);

  // ===== 相机路径可视化更新 =====
  useEffect(() => {
    const camPath = cameraPathRef.current;
    const camKfGroup = cameraKfMarkersRef.current;
    if (!camPath || !camKfGroup) return;

    if (!showCameraPath) {
      camPath.visible = false;
      camKfGroup.visible = false;
      return;
    }

    const camTracks = tl.getTracksByType('camera');
    if (camTracks.length === 0) {
      camPath.visible = false;
      camKfGroup.visible = false;
      return;
    }

    const camTrack = camTracks[0];
    const kfs = camTrack.keyframes;

    if (kfs.length < 2) {
      camPath.visible = false;
    } else {
      // Build smooth curve through keyframe positions
      const points: THREE.Vector3[] = [];
      for (const kf of kfs) {
        points.push(new THREE.Vector3(
          kf.value.position[0],
          kf.value.position[1],
          kf.value.position[2],
        ));
      }

      // Use CatmullRom curve for smooth path
      const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
      const curvePoints = curve.getPoints(100);
      camPath.geometry.dispose();
      camPath.geometry = new THREE.BufferGeometry().setFromPoints(curvePoints);
      camPath.visible = true;
    }

    // Update keyframe markers
    camKfGroup.clear();
    for (const kf of kfs) {
      const markerGeo = new THREE.SphereGeometry(0.025, 12, 12);
      const markerMat = new THREE.MeshBasicMaterial({
        color: 0x8b5cf6,
        transparent: true,
        opacity: 0.9,
      });
      const marker = new THREE.Mesh(markerGeo, markerMat);
      marker.position.set(
        kf.value.position[0],
        kf.value.position[1],
        kf.value.position[2],
      );

      // Add glow ring
      const ringGeo = new THREE.RingGeometry(0.03, 0.045, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xec4899,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.lookAt(0, kf.value.position[1], 0);
      marker.add(ring);

      // Add lookAt line
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(
          kf.value.target[0] - kf.value.position[0],
          kf.value.target[1] - kf.value.position[1],
          kf.value.target[2] - kf.value.position[2],
        ),
      ]);
      const lineMat = new THREE.LineDashedMaterial({
        color: 0xec4899,
        transparent: true,
        opacity: 0.4,
        dashSize: 0.05,
        gapSize: 0.03,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.computeLineDistances();
      marker.add(line);

      camKfGroup.add(marker);
    }
    camKfGroup.visible = kfs.length > 0;
  }, [tl, showCameraPath]);

  // 导出使用独立场景快照，不读取或改写工作台实时状态。
  useEffect(() => {
    const globals = window as any;
    globals.__captureExportScene = (timeline = useAppStore.getState().timeline): ExportSceneSnapshot => {
      if (!sceneRef.current || !cameraRef.current) throw new Error('导出场景尚未就绪');
      const cached = getCachedArticulated();
      return captureExportSceneSnapshot({
        scene: sceneRef.current,
        camera: cameraRef.current,
        robotRoot: robotGroupRef.current,
        proceduralRig: rigRef.current,
        urdfRig: urdfRigRef.current,
        articulated: cached ? { root: cached.root, rig: cached.rig } : null,
        timeline,
      });
    };
    globals.__renderExportFrame = (
      snapshot: ExportSceneSnapshot,
      js: Record<string, number>,
      cam: CameraState,
      w: number,
      h: number,
      time = 0,
    ): string => {
      const renderer = rendererRef.current;
      if (!renderer) return '';
      const prevSize = renderer.getSize(new THREE.Vector2());
      const prevPixelRatio = renderer.getPixelRatio();
      try {
        applyExportSceneSnapshotFrame(snapshot, js, cam, time);
        snapshot.camera.aspect = w / h;
        snapshot.camera.updateProjectionMatrix();
        renderer.setPixelRatio(1);
        renderer.setSize(w, h, false);
        renderer.render(snapshot.scene, snapshot.camera);
        return renderer.domElement.toDataURL('image/png');
      } finally {
        renderer.setPixelRatio(prevPixelRatio);
        renderer.setSize(prevSize.x, prevSize.y, false);
      }
    };
    return () => {
      delete globals.__captureExportScene;
      delete globals.__renderExportFrame;
    };
  }, []);

  // HUD 胶囊标签数据
  const envPreset = getPresetById(environmentPreset);
  const environmentPresetLabel = envPreset ? `${envPreset.name}环境` : '工作室环境';
  const physicsLevel = typeof physicsIR?.level === 'number' ? physicsIR.level : 0;
  const physicsLevelName = PHYSICS_LEVELS[physicsLevel]?.name ?? 'Visual Proxy';
  const exportQualityLabel = useAppStore(s => s.exportState?.quality ?? '1080p');

  return (
    <div className="viewport viewport--workspace">
      {/* HUD 角标 */}
      <div className="hud-corner hud-corner-tl" />
      <div className="hud-corner hud-corner-tr" />
      <div className="hud-corner hud-corner-bl" />
      <div className="hud-corner hud-corner-br" />

      <div ref={containerRef} className="viewport-canvas" />

      {/* 关节标签 */}
      {showJointLabels && (
        <div ref={labelsContainerRef} className="joint-labels">
          {labelNames.map((name) => (
            <div key={name} className="joint-label">
              <span className="joint-label-dot"/>
              <span className="joint-label-text">{name}</span>
            </div>
          ))}
        </div>
      )}

      {/* 关节数据标签 */}
      <div ref={jointDataLabelsRef} className="joint-data-labels" style={{display:'none'}}>
        {robot.joints.slice(0, 6).map((j) => (
          <div key={j.key} className="joint-data-label">
            <span className="joint-data-name">{j.key.replace('joint_', 'J')}</span>
            <span className="joint-data-value">0.0°</span>
          </div>
        ))}
      </div>

      {/* 力矩热力图标签 */}
      <div ref={torqueHeatmapRef} className="torque-heatmap-labels" style={{display:'none'}}>
        {robot.joints.slice(0, 6).map((j) => (
          <div key={j.key} className="torque-heatmap-label">
            <div className="torque-heat-dot" />
            <span className="torque-heat-value">—</span>
          </div>
        ))}
      </div>

      {/* 抓取质量指示器 */}
      <div ref={graspQualityRef} className="grasp-quality-indicator" style={{display:'none'}}>
        <div className="grasp-quality-ring">
          <div className="grasp-quality-fill" />
        </div>
        <div className="grasp-quality-value">—</div>
        <div className="grasp-quality-label">抓取质量</div>
      </div>

      {/* 文字叠加 */}
      <div ref={textOverlayRef} className="text-overlay text-overlay-center" style={{display:'none'}}>
        <div className="text-overlay-title">ROBOMO</div>
        <div className="text-overlay-subtitle">机器人运动可视化</div>
      </div>

      {/* 速度线 */}
      <div ref={speedLinesRef} className="speed-lines" style={{display:'none'}}>
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="speed-line" style={{
            left: `${(i * 8.33) % 100}%`,
            top: `${(i * 13.7) % 100}%`,
            animationDelay: `${i * 0.1}s`,
            height: `${40 + (i % 5) * 20}px`,
          }}/>
        ))}
      </div>

      {/* HUD — 四角胶囊（设计稿 vp-chip 规格） */}
      <div className="vp-overlay vp-top-left">
        <div className="vp-chip vp-chip--brand">
          <MonitorPlay size={13} strokeWidth={1.8} />
          {environmentPresetLabel}
        </div>
      </div>
      <div className="vp-overlay vp-top-right">
        <div className="vp-chip vp-chip--accent">
          <Layers size={13} strokeWidth={1.8} />
          Level {physicsLevel} · {physicsLevelName}
        </div>
      </div>
      <div className="vp-overlay vp-bottom-left">
        <div className="vp-chip">
          <Move3d size={13} strokeWidth={1.8} />
          左键旋转 · 右键平移 · 滚轮缩放
        </div>
      </div>
      <div className="vp-overlay vp-bottom-right">
        <div className="vp-chip vp-chip--brand">
          <Video size={13} strokeWidth={1.8} />
          {exportQualityLabel} · 30fps
        </div>
      </div>

      {/* 状态徽标（IK / 碰撞提示），顶部居中 */}
      <div className="viewport-overlay">
        <div className="viewport-info">
          {ikMode && (
            <span className="info-badge" style={{ background: 'rgba(16,185,129,0.12)', color: '#059669' }}>
              <Target size={11} strokeWidth={1.8} style={{ verticalAlign: 'middle' }} /> IK 模式
            </span>
          )}
          {collisionState.hasCollision && (
            <span className="info-badge" style={{ background: 'rgba(239,68,68,0.12)', color: '#dc2626', animation: 'pulse 0.8s infinite' }}>
              <AlertTriangle size={11} strokeWidth={1.8} style={{ verticalAlign: 'middle' }} /> 碰撞警告
            </span>
          )}
          {!collisionState.hasCollision && collisionState.pairs.length > 0 && collisionState.pairs.some(p => p.severity === 'warning') && (
            <span className="info-badge" style={{ background: 'rgba(245,158,11,0.12)', color: '#d97706' }}>
              <Zap size={11} strokeWidth={1.8} style={{ verticalAlign: 'middle' }} /> 接近碰撞
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
