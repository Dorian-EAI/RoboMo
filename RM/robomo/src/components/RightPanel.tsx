import { useState, useRef, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import {
  Film, Camera, Search, Upload, Video, Sparkles, RotateCcw,
  Microscope, CheckCircle, AlertTriangle, XCircle, X, Info,
  ClipboardList, Ruler, Zap, Target, BarChart3, Settings,
  FileText, Dna, Construction, Bot, ArrowUp, Dumbbell,
  Package, Hand, ThumbsUp, PersonStanding, Pointer,
  MoveHorizontal, Circle, MoveVertical, Grab, Music,
  Bug, Flame, Wrench, Palette, Building2, Loader, Atom,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '../store';
import { MOTION_LIBRARY, getAllCategories } from '../robot/motion-library';
import { generateCameraShot } from '../robot/robot-timeline';
import type { CameraState, ShotTemplate } from '../robot/robot-timeline';
import { exportVideo, downloadBlob, getQualitySize, exportFromFrames, type ExportFormat, type ExportQuality, type ExportOrientation } from '../robot/video-export';
import { robomoAI } from '../ai';
import { runQualityControl, type QCReport } from '../robot/quality-control';
import { buildExportPlan, formatBytes } from '../robot/export-plan';

type ShotDef = { name: string; template: 'orbit' | 'push_in' | 'pull_out' | 'pan_left' | 'pan_right' | 'follow' | 'fixed'; duration: number };

type QCInputs = Pick<ReturnType<typeof useAppStore.getState>, 'robot' | 'timeline' | 'physicsIR' | 'sceneObjects'>;

const SHOT_TEMPLATES: ShotDef[] = [
  { name: '全景环绕', template: 'orbit', duration: 3 },
  { name: '推进特写', template: 'push_in', duration: 2 },
  { name: '拉远展示', template: 'pull_out', duration: 2 },
  { name: '左横移', template: 'pan_left', duration: 2 },
  { name: '右横移', template: 'pan_right', duration: 2 },
];

const MOTION_ICONS: Record<string, LucideIcon> = {
  'm-zero': ArrowUp, 'm-ready': Dumbbell, 'm-folded': Package,
  'm-wave': Hand, 'm-nod': ThumbsUp, 'm-bow': PersonStanding,
  'm-point': Pointer, 'm-sweep': MoveHorizontal, 'm-circle': Circle,
  'm-updown': MoveVertical, 'm-rotate': RotateCcw, 'm-reach': Grab,
  'm-dance1': Music, 'm-dance2': Music, 'm-wiggle': Bug,
  'm-weld': Flame, 'm-pickplace': Package, 'm-assemble': Wrench,
};

export function RightPanel() {
  const [tab, setTab] = useState<'motions' | 'shots' | 'qc' | 'export'>('motions');
  const [motionCat, setMotionCat] = useState<string>('all');
  const [qcResult, setQcResult] = useState<{ report: QCReport; inputs: QCInputs } | null>(null);
  const [qcError, setQcError] = useState<string>('');
  const [precision, setPrecision] = useState<any>(null);
  const [qcLoading, setQcLoading] = useState(false);
  const [delivery, setDelivery] = useState<{
    phase: 'idle' | 'saving' | 'saved' | 'cancelled' | 'failed' | 'download-started';
    message: string;
    path?: string;
    filename?: string;
  }>({ phase: 'idle', message: '' });
  const pendingSaveRef = useRef<{ blob: Blob; filename: string } | null>(null);
  const exportRunningRef = useRef(false);
  useEffect(() => {
    const openExport = () => setTab('export');
    window.addEventListener('robomo:open-export', openExport);
    return () => window.removeEventListener('robomo:open-export', openExport);
  }, []);
  const applyTemplate = useAppStore(s => s.applyMotionTemplate);
  const ikTarget = useAppStore(s => s.ikTarget);
  const [rlGenState, setRlGenState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [rlGenInfo, setRlGenInfo] = useState('');
  const applyCameraShot = useAppStore(s => s.applyCameraShot);
  const robot = useAppStore(s => s.robot);
  const exp = useAppStore(s => s.exportState);
  const setFormat = useAppStore(s => s.setExportFormat);
  const setQuality = useAppStore(s => s.setExportQuality);
  const setFps = useAppStore(s => s.setExportFps);
  const setOrientation = useAppStore(s => s.setExportOrientation);
  const setWatermarkEnabled = useAppStore(s => s.setWatermarkEnabled);
  const setWatermarkText = useAppStore(s => s.setWatermarkText);
  const setWatermarkPosition = useAppStore(s => s.setWatermarkPosition);
  const setAIEnhance = useAppStore(s => s.setAIEnhance);
  const setAIEnhanceQuality = useAppStore(s => s.setAIEnhanceQuality);
  const setAIStyle = useAppStore(s => s.setAIStyle);
  const setAIInterpolate = useAppStore(s => s.setAIInterpolate);
  const setAIInterpolateModel = useAppStore(s => s.setAIInterpolateModel);
  const setKeyframeFps = useAppStore(s => s.setKeyframeFps);
  const startExport = useAppStore(s => s.startExport);
  const updateProgress = useAppStore(s => s.updateExportProgress);
  const finishExport = useAppStore(s => s.finishExport);
  const setPreviewRange = useAppStore(s => s.setPreviewRange);
  const setExportRange = useAppStore(s => s.setExportRange);
  const tl = useAppStore(s => s.timeline);
  const uiMode = useAppStore(s => s.uiMode);
  const curTime = useAppStore(s => s.currentTime);
  const projectDuration = tl.tracks.some(t => t.enabled && t.keyframes.length > 0) ? tl.duration : 2;
  const exportRange = exp.exportRange ?? { start: 0, end: projectDuration };
  const previewRange = exp.previewRange ?? { start: 0, end: projectDuration };
  const exportPlanResult = useMemo(() => {
    try {
      return { plan: buildExportPlan({ ...exp, outputFps: exp.fps, projectDuration, range: exportRange }), error: '' };
    } catch (error) {
      return { plan: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [exp.format, exp.quality, exp.fps, exp.orientation, projectDuration, exportRange.start, exportRange.end]);
  const sceneObjects = useAppStore(s => s.sceneObjects);
  const physicsIR = useAppStore(s => s.physicsIR);
  const qcReport = qcResult?.inputs.timeline === tl && qcResult.inputs.robot === robot
    && qcResult.inputs.physicsIR === physicsIR && qcResult.inputs.sceneObjects === sceneObjects
    ? qcResult.report : null;
  const envPreset = useAppStore(s => s.environmentPreset);
  const effects = useAppStore(s => s.effects);
  const cats = getAllCategories();

  const applyMotion = (m: typeof MOTION_LIBRARY[number]) => {
    const mapped = m.keyframes.map(kf => {
      const js: Record<string, number> = {};
      for (const [k, v] of Object.entries(kf.jointState)) {
        if (robot.joints.some(j => j.key === k)) {
          js[k] = Number(v);
        }
      }
      return { time: kf.time, jointState: js };
    });
    applyTemplate(mapped);
  };

  const applyShot = (shot: ShotDef) => {
    applyCameraShot(shot.template as ShotTemplate, shot.duration, undefined, camDistance, camHeight);
  };

  const handleExportEngJSON = () => {
    import('../robot/engineering-export').then(({ downloadEngineeringData }) => {
      downloadEngineeringData(tl, robot, sceneObjects, envPreset, 'json');
    });
  };

  const handleExportEngCSV = () => {
    import('../robot/engineering-export').then(({ downloadEngineeringData }) => {
      downloadEngineeringData(tl, robot, sceneObjects, envPreset, 'csv');
    });
  };

  const handleExportSceneSpec = async () => {
    try {
      const state = useAppStore.getState();
      const name = state.projectName || 'robomo-project';
      if (state.agentSceneSpec) {
        const { exportAgentSceneSpec } = await import('../robot/agent-scenespec');
        const spec = exportAgentSceneSpec(state.agentSceneSpec, state.timeline, state.jointState, state.cameraState, {
          physics_ir: state.physicsIR,
          environment_preset: state.environmentPreset,
          environment_overrides: state.environmentOverrides,
          scene_objects: state.sceneObjects,
          effects: state.effects,
        }, state.urdfPlacementOffset ?? [0, 0, 0], state.urdfRobot);
        downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), name + '.scenespec.json');
      } else {
        const { downloadSceneSpec } = await import('../robot/scenespec');
        downloadSceneSpec(name, state.robot, state.timeline, state.sceneObjects, state.environmentPreset, state.effects, state.environmentOverrides);
      }
    } catch (error) {
      alert('SceneSpec 导出失败：' + (error as Error).message);
    }
  };

  // ===== RL 运动生成（CEM 轨迹优化）=====
  const handleRLMotion = () => {
    const s = useAppStore.getState();
    if (!s.ikTarget) {
      alert('请先在专业模式开启 IK 拖拽，在视口点击一个目标点，再来生成运动');
      return;
    }
    setRlGenState('running');
    setRlGenInfo('CEM 优化中…');
    // 同步计算在主线程约 50-200ms（60 群体 × 30 轮 × 6 路径点），可接受
    setTimeout(() => {
      import('../robot/motion-optimize').then(({ generateMotionToTarget }) => {
        try {
          const result = generateMotionToTarget(s.robot, s.jointState, s.ikTarget!);
          applyTemplate(result.keyframes);
          setRlGenState('done');
          setRlGenInfo(
            (result.success ? '已生成并写入时间线' : '未精确到达（写入最近轨迹）')
            + ` · 末端误差 ${(result.endError * 1000).toFixed(1)}mm · ${result.iterations} 轮 CEM`,
          );
        } catch (err) {
          console.error('[RL 运动生成]', err);
          setRlGenState('error');
          setRlGenInfo((err as Error).message || '未知错误');
        }
      });
    }, 0);
  };

  const handleExportMJCF = () => {
    import('../robot/mjcf-export').then(({ downloadMJCF }) => {
      const s = useAppStore.getState();
      downloadMJCF({ robot, physics: s.physicsIR, sceneObjects, urdf: s.urdfRobot, modelName: s.projectName || robot.name });
    });
  };

  // ===== ROS Bag 导出 / 导入 =====
  const handleExportRosbag = () => {
    import('../robot/rosbag-io').then(({ downloadJointStateBag }) => {
      downloadJointStateBag(tl);
    });
  };

  const handleImportRosbag = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.bag';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const { parseRosbag, jointStateMessagesToKeyframes, deserializeJointState, JOINT_STATE_TYPE } =
          await import('../robot/rosbag-io');
        const bag = parseRosbag(buf);
        const jsMsgs = bag.messages
          .filter(m => bag.connections.find(c => m.topic === c.topic && c.type === JOINT_STATE_TYPE))
          .map(m => deserializeJointState(m.data, 0))
          .sort((a, b) => a.t - b.t);
        if (jsMsgs.length === 0) {
          alert('bag 中未找到 sensor_msgs/JointState 消息');
          return;
        }
        applyTemplate(jointStateMessagesToKeyframes(jsMsgs));
        alert(`已导入 ${jsMsgs.length} 帧 JointState（${bag.connections.length} 个连接），时间线已重建`);
      } catch (err) {
        console.error('[ROS bag 导入]', err);
        alert('导入失败：' + (err as Error).message);
      }
    };
    input.click();
  };

  const handleExportGazeboBundle = () => {
    import('../robot/gazebo-adapter').then(({ downloadGazeboBundle }) => {
      const s = useAppStore.getState();
      downloadGazeboBundle({
        robot,
        physics: s.physicsIR,
        sceneObjects,
        modelName: s.projectName || robot.name,
        timeline: tl,
      });
    });
  };

  // ===== 仿真验证闭环（离线预检 + headless 运行时包）=====
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
  // 远程实时控制（rosbridge 收 RemoteCommand → store 即时生效）
  const remoteClientRef = useRef<{ disconnect(): void; connected: boolean; publish(t: string, m: unknown): boolean; publishJointState(t: string, n: string[], p: number[]): void } | null>(null);
  const [remoteUrl, setRemoteUrl] = useState('ws://localhost:9090');
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remoteStatus, setRemoteStatus] = useState('');
  const handleExportVerifyBundle = () => {
    import('../robot/gazebo-verify').then(({ downloadVerifyBundle }) => {
      const s = useAppStore.getState();
      downloadVerifyBundle({
        robot,
        physics: s.physicsIR,
        sceneObjects,
        modelName: s.projectName || robot.name,
        timeline: tl,
      }).then(report => {
        const errs = report.issues.filter(i => i.severity === 'error').length;
        const warns = report.issues.filter(i => i.severity === 'warning').length;
        setVerifyInfo(
          (report.pass ? '✅ 离线预检通过' : '❌ 离线预检未通过') +
            `（${report.metrics.frames} 帧）` +
            (errs ? ` · 错误 ${errs}` : '') +
            (warns ? ` · 警告 ${warns}` : '') +
            '，headless 验证脚本已随包导出',
        );
        setTimeout(() => setVerifyInfo(null), 6000);
      });
    });
  };

  const handleExportSDF = () => {
    import('../robot/sdf-export').then(({ downloadSDF }) => {
      const s = useAppStore.getState();
      downloadSDF({ robot, physics: s.physicsIR, sceneObjects, modelName: s.projectName || robot.name });
    });
  };

  // ===== 场景代码化（演进方向第 1 条：代码即模型）=====
  const handleExportSceneCode = () => {
    import('../robot/scene-code-export').then(({ downloadSceneCode }) => {
      downloadSceneCode({ robot, sceneObjects, timeline: tl, modelName: useAppStore.getState().projectName || robot.name });
    });
  };

  const handleRemoteToggle = async () => {
    if (remoteClientRef.current) {
      remoteClientRef.current.disconnect();
      remoteClientRef.current = null;
      setRemoteConnected(false);
      setRemoteStatus('已断开');
      return;
    }
    const { RosBridgeClient } = await import('../robot/ros-bridge');
    const client = new RosBridgeClient(remoteUrl, undefined, {
      onStatus: (st) => {
        if (st === 'closed' && remoteClientRef.current) {
          remoteClientRef.current = null;
          setRemoteConnected(false);
          setRemoteStatus('连接已关闭');
        }
      },
    });
    try {
      await client.connect();
    } catch (e) {
      setRemoteStatus('连接失败：' + (e as Error).message);
      return;
    }
    remoteClientRef.current = client as never;
    setRemoteConnected(true);
    setRemoteStatus('已连接 · 监听 /robomo/cmd');
    client.advertise('/robomo/ack', 'robomo/cmd_ack'); // publish 前必须 advertise
    client.subscribe('/robomo/cmd', (msg) => {
      try {
        const cmd = typeof msg === 'string' ? JSON.parse(msg) : msg;
        const r = useAppStore.getState().applyRemoteCommand(cmd as never);
        client.publish('/robomo/ack', { ok: r.ok, message: r.message });
        setRemoteStatus((r.ok ? '✓ ' : '✗ ') + r.message);
      } catch (err) {
        setRemoteStatus('命令异常：' + String(err));
      }
    });
    // 2Hz 关节状态反馈
    const keys = robot.joints.map(j => j.key);
    const iv = setInterval(() => {
      if (!remoteClientRef.current || !client.connected) { clearInterval(iv); return; }
      const js = useAppStore.getState().jointState;
      client.publishJointState('/robomo/joint_states', keys, keys.map(k => js[k] ?? 0));
    }, 500);
  };

  // ===== 远程接入（演进方向第 5 条：接口分层，API 优先 → MCP → GUI）=====
  const handleExportRemoteAccess = () => {
    import('../robot/mcp-pack').then(({ downloadRemoteAccessBundle }) => {
      const s = useAppStore.getState();
      downloadRemoteAccessBundle({
        robot,
        timeline: tl,
        jointState: s.jointState,
        projectName: s.projectName || robot.name,
      });
    });
  };

  const handleExportBlender = () => {
    import('../robot/blender-export').then(({ downloadBlenderScript }) => {
      const s = useAppStore.getState();
      downloadBlenderScript({
        robot,
        timeline: tl,
        sceneObjects,
        projectName: s.projectName || robot.name,
        fps: s.exportState?.fps ?? 30,
      });
    });
  };

  const runQC = async () => {
    setQcLoading(true);
    const { robot, timeline, physicsIR, sceneObjects } = useAppStore.getState();
    try {
      // quality-control 已被 store 静态引入，动态 import 无分包效果，直接静态使用
      const report = runQualityControl({ robot, timeline, physics: physicsIR, sceneObjects });
      setQcResult({ report, inputs: { robot, timeline, physicsIR, sceneObjects } });
      setQcError('');
      // 轨迹级精度校验（演进方向第 6 条）：失败不影响 QC 主结果
      try {
        const { analyzePrecision } = await import('../robot/trajectory-precision');
        setPrecision(analyzePrecision({ robot, physics: physicsIR, timeline }));
      } catch (pe) {
        console.error('[QC precision]', pe);
        setPrecision(null);
      }
    } catch (err) {
      // 防止 QC 异常打崩整个 RightPanel（Bug#6 白屏教训）
      console.error('[QC]', err);
      setQcResult(null);
      setQcError((err as Error)?.message || String(err));
    } finally {
      setQcLoading(false);
    }
  };

  // ===== MuJoCo 仿真预览（独立实例，不干扰全局仿真器） =====
  const [mjSimStatus, setMjSimStatus] = useState<'off' | 'loading' | 'running' | 'error'>('off');
  const [mjSimInfo, setMjSimInfo] = useState('');
  const [mjCollisionText, setMjCollisionText] = useState('');
  const mjSimRef = useRef<{ sim: any; raf: number } | null>(null);

  const stopMjSim = () => {
    if (mjSimRef.current) {
      cancelAnimationFrame(mjSimRef.current.raf);
      try { mjSimRef.current.sim.dispose(); } catch { /* 句柄可能已失效 */ }
      mjSimRef.current = null;
    }
    setMjSimStatus('off');
    setMjSimInfo('');
    setMjCollisionText('');
  };

  const toggleMjSim = async () => {
    if (mjSimStatus === 'running' || mjSimStatus === 'loading') { stopMjSim(); return; }
    setMjSimStatus('loading');
    setMjSimInfo('加载 MuJoCo WASM…');
    try {
      const { buildMJCF } = await import('../robot/mjcf-export');
      const { MuJoCoSimulator } = await import('../simulator/mujoco-simulator');
      const s = useAppStore.getState();
      const sim: any = new MuJoCoSimulator();
      await sim.init();
      if (!sim.isInitialized()) throw new Error('MuJoCo WASM 初始化失败（详见控制台）');
      setMjSimInfo('编译 MJCF 模型…');
      const xml = buildMJCF({ robot, physics: s.physicsIR, sceneObjects, urdf: s.urdfRobot, modelName: s.projectName || robot.name });
      await sim.loadModelFromXML(xml);
      if (!sim.isRealPhysics()) throw new Error('MJCF 编译失败（详见控制台）');
      setMjSimStatus('running');
      setMjSimInfo(`真实物理运行中 · 关节 ${sim.getJointCount()} · 动态物体 ${sim.getFreeBodyNames?.().length ?? 0} · 播放头位姿为伺服目标`);
      setMjSimRefAndRun(sim);
    } catch (err) {
      console.error('[MuJoCo 预览]', err);
      setMjSimStatus('error');
      setMjSimInfo((err as Error).message || '未知错误');
    }
  };

  const setMjSimRefAndRun = (sim: any) => {
    const dt = 1 / 60;
    const modeledJoints = robot.type === 'urdf' ? robot.joints : robot.joints.slice(0, 5);
    // 场景动态物体（与 MJCF 导出同口径：非 static 且非 plane → freejoint）
    const st0 = useAppStore.getState();
    const dynamicObjects = st0.sceneObjects.filter(
      (o) => o.visible && !(st0.physicsIR.objects?.[o.id]?.isStatic ?? o.type === 'plane'),
    );
    const mjNameOf = (obj: { name: string }) => obj.name.replace(/\s+/g, '_');
    let frame = 0;
    let graspedName: string | null = null;
    const tick = () => {
      if (!mjSimRef.current) return;
      const st = useAppStore.getState();
      // 播放头位姿（度）→ 关节目标 → PD 伺服 → 角度回写视口
      const targets = st.timeline.getJointStateAtTime(st.currentTime) as Record<string, number>;
      for (const j of modeledJoints) sim.setJointTarget(j.key, targets[j.name || j.key] ?? 0);
      sim.step(dt);
      for (const j of modeledJoints) {
        const q = sim.getJointPosition(j.key);
        if (Number.isFinite(q)) st.setJointValue(j.key, Math.max(j.lower ?? -360, Math.min(j.upper ?? 360, q)));
      }
      // 抓取联动：末端接近物体（<12cm）自动吸附；拉距过大（>30cm）断开
      const eePos: THREE.Vector3 | null = sim.getLinkPosition?.('end_effector') ?? null;
      if (eePos) {
        if (!graspedName) {
          for (const obj of dynamicObjects) {
            const body = sim.getBodyState(mjNameOf(obj));
            if (body && body.position.distanceTo(eePos) < 0.12) {
              if (sim.graspBody(mjNameOf(obj))) graspedName = mjNameOf(obj);
              break;
            }
          }
        } else {
          const held = sim.getBodyState(graspedName);
          if (!held || held.position.distanceTo(eePos) > 0.3) {
            sim.releaseBody();
            graspedName = null;
          }
        }
      }
      // 场景动态物体位姿回写（30Hz，避免每帧重建 sceneObjects 数组）
      if (frame % 2 === 0) {
        for (const obj of dynamicObjects) {
          const body = sim.getBodyState(mjNameOf(obj));
          if (!body) continue;
          const eul = new THREE.Euler().setFromQuaternion(body.rotation, 'XYZ');
          st.updateSceneObject(obj.id, {
            position: [body.position.x, body.position.y, body.position.z],
            rotation: [eul.x, eul.y, eul.z],
          });
        }
      }
      // 碰撞事件摘要（5Hz），抓取状态置顶
      if (frame % 12 === 0) {
        const events: Array<{ bodyA: string; bodyB: string }> = sim.getCollisionEvents?.() ?? [];
        const pairs = new Set<string>();
        for (const ev of events) {
          if (ev.bodyA === ev.bodyB) continue;
          pairs.add([ev.bodyA, ev.bodyB].sort().join(' ⇄ '));
          if (pairs.size >= 3) break;
        }
        const graspPart = graspedName ? `已抓取 ${graspedName}` : '';
        const contactPart = pairs.size ? `接触：${[...pairs].join('、')}` : '';
        setMjCollisionText([graspPart, contactPart].filter(Boolean).join(' · '));
      }
      frame++;
      mjSimRef.current.raf = requestAnimationFrame(tick);
    };
    mjSimRef.current = { sim, raf: requestAnimationFrame(tick) };
  };

  useEffect(() => () => stopMjSim(), []);

  // 镜头序列
  const [cameraShots, setCameraShots] = useState<Array<{
    id: string;
    name: string;
    type: string;
    duration: number;
  }>>([
    { id: 'shot-1', name: '环绕展示', type: 'orbit', duration: 5 },
  ]);
  const [camDistance, setCamDistance] = useState(1.8);
  const [camHeight, setCamHeight] = useState(0.6);

  const addCameraShotToSequence = () => {
    const templates = ['orbit', 'push_in', 'pull_out', 'pan_left', 'pan_right', 'fixed', 'follow'];
    const names = ['环绕', '推进', '拉出', '左摇', '右摇', '固定', '跟随'];
    const idx = cameraShots.length % templates.length;
    setCameraShots([...cameraShots, {
      id: 'shot-' + Date.now(),
      name: names[idx] + '镜头',
      type: templates[idx],
      duration: 4,
    }]);
  };

  const removeShot = (idx: number) => {
    setCameraShots(cameraShots.filter((_, i) => i !== idx));
  };

  const moveShotUp = (idx: number) => {
    if (idx === 0) return;
    const arr = [...cameraShots];
    [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
    setCameraShots(arr);
  };

  const moveShotDown = (idx: number) => {
    if (idx >= cameraShots.length - 1) return;
    const arr = [...cameraShots];
    [arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]];
    setCameraShots(arr);
  };

  const applyShotSequence = () => {
    // 清空现有关键帧，按镜头序列生成
    const camTracks = tl.getTracksByType('camera');
    if (camTracks.length === 0) return;

    const trackId = camTracks[0].id;
    // 先清空（通过创建新时间线）
    const newTl = tl.clone();
    const camTrack = newTl.getTracksByType('camera')[0];
    if (camTrack) {
      camTrack.keyframes = [];

      let currentTime = 0;
      for (const shot of cameraShots) {
        const keyframes = generateCameraShot(shot.type as any, shot.duration);
        for (const kf of keyframes) {
          newTl.addKeyframe(trackId, currentTime + kf.time, kf.value, kf.easing);
        }
        currentTime += shot.duration;
      }

      newTl.duration = Math.max(newTl.duration, currentTime);
      useAppStore.getState().setTimeline(newTl);
      useAppStore.getState().setCurrentTime(0);
    }
  };

  const deliverBlob = async (blob: Blob, filename: string) => {
    pendingSaveRef.current = { blob, filename };
    setDelivery({ phase: 'saving', message: '编码完成，等待保存…' });
    updateProgress(99, '等待保存...');
    const result = await downloadBlob(blob, filename);
    if (result.status === 'saved') {
      pendingSaveRef.current = null;
      setDelivery({ phase: 'saved', message: '视频已保存', path: result.path, filename });
      finishExport('已保存');
    } else if (result.status === 'cancelled') {
      setDelivery({ phase: 'cancelled', message: '已取消保存，编码结果已保留，可重试保存。' });
      finishExport('已取消保存');
    } else if (result.status === 'failed') {
      setDelivery({ phase: 'failed', message: `保存失败：${result.error}` });
      finishExport('保存失败');
    } else {
      pendingSaveRef.current = null;
      setDelivery({ phase: 'download-started', message: `已开始浏览器下载：${filename}`, filename });
      finishExport('已开始下载');
    }
  };

  const retrySave = async () => {
    const pending = pendingSaveRef.current;
    if (!pending || exportRunningRef.current) return;
    exportRunningRef.current = true;
    startExport();
    try {
      await deliverBlob(pending.blob, pending.filename);
    } finally {
      exportRunningRef.current = false;
    }
  };

  const handleExport = async () => {
    if (exportRunningRef.current || exp.isExporting || !exportPlanResult.plan) return;
    exportRunningRef.current = true;
    pendingSaveRef.current = null;
    setDelivery({ phase: 'idle', message: '' });
    startExport();
    try {
      const state = useAppStore.getState();
      const timeline = state.timeline.clone();
      const baseJointState = { ...state.jointState };
      const fallbackCamera = {
        ...state.cameraState,
        position: [...state.cameraState.position] as [number, number, number],
        target: [...state.cameraState.target] as [number, number, number],
        up: state.cameraState.up ? [...state.cameraState.up] as [number, number, number] : undefined,
      };
      const captureSnapshot = (window as any).__captureExportScene;
      const renderSnapshot = (window as any).__renderExportFrame;
      if (!captureSnapshot || !renderSnapshot) throw new Error('导出快照渲染器未就绪');
      const snapshot = captureSnapshot(timeline);
      const renderFn = (js: Record<string, number>, cam: CameraState, w: number, h: number, time = 0) =>
        renderSnapshot(snapshot, js, cam, w, h, time);
      const size = getQualitySize(exp.quality, exp.orientation);

      // Helper: load image from data URL
      const loadImage = (src: string): Promise<HTMLImageElement> =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        });

      const plan = buildExportPlan({ ...exp, outputFps: exp.fps, projectDuration, range: exportRange });
      const duration = plan.duration;

      // AI 补帧模式：渲染关键帧 → AI 增强 → AI 插值补全 → 合成视频
      if (exp.aiInterpolate) {
        updateProgress(3, 'AI 补帧模式...');
        const keyframeFps = Math.min(exp.keyframeFps, exp.fps);
        const totalKeyframes = Math.min(plan.frameCount, Math.ceil(duration * keyframeFps) + 1);
        const keyframes: string[] = [];

        // 步骤 1：渲染关键帧
        updateProgress(5, `渲染关键帧 (0/${totalKeyframes})`);
        for (let i = 0; i < totalKeyframes; i++) {
          const time = Math.min(plan.range.end - 1 / plan.outputFps, plan.range.start + i / keyframeFps);
          const js = timeline.getJointStateAtTime(time);
          const cam = timeline.getCameraStateAtTime(time) ?? fallbackCamera;

          const mergedJS = { ...baseJointState };
          for (const [k, v] of Object.entries(js)) {
            mergedJS[k] = v;
          }

          let frame = renderFn(mergedJS, cam, size.w, size.h, time);

          // 可选：AI 增强关键帧
          if (exp.aiEnhance) {
            const enhanceJob = robomoAI.image.enhance({
              image: frame,
              quality: exp.aiEnhanceQuality,
              style: exp.aiStyle,
            });
            const result = await enhanceJob.wait();
            frame = result.image;
          }

          keyframes.push(frame);

          const pct = 5 + Math.round((i / totalKeyframes) * 35);
          updateProgress(pct, `渲染关键帧 (${i + 1}/${totalKeyframes})`);
        }

        // 步骤 2：AI 插值生成完整帧序列
        updateProgress(42, 'AI 插值补帧中...');
        const allFrames: string[] = [];
        const totalFrames = plan.frameCount;

        for (let i = 0; i < totalFrames; i++) {
          const exactTime = i / plan.outputFps;
          const kfIndex = exactTime * keyframeFps;
          const kf1Idx = Math.floor(kfIndex);
          const kf2Idx = Math.min(kf1Idx + 1, totalKeyframes - 1);

          if (kf1Idx === kf2Idx || kf1Idx >= keyframes.length - 1) {
            allFrames.push(keyframes[Math.min(kf1Idx, keyframes.length - 1)]);
          } else {
            const alpha = (kfIndex - kf1Idx);
            // 使用 Canvas 做帧混合
            const canvas = document.createElement('canvas');
            canvas.width = size.w;
            canvas.height = size.h;
            const ctx = canvas.getContext('2d')!;

            const img1 = await loadImage(keyframes[kf1Idx]);
            const img2 = await loadImage(keyframes[kf2Idx]);

            // 缓动插值
            const eased = alpha < 0.5
              ? 2 * alpha * alpha
              : 1 - Math.pow(-2 * alpha + 2, 2) / 2;

            ctx.globalAlpha = 1 - eased;
            ctx.drawImage(img1, 0, 0, size.w, size.h);
            ctx.globalAlpha = eased;
            ctx.drawImage(img2, 0, 0, size.w, size.h);
            ctx.globalAlpha = 1;

            allFrames.push(canvas.toDataURL('image/png'));
          }

          if (i % 5 === 0 || i === totalFrames - 1) {
            const pct = 42 + Math.round((i / totalFrames) * 48);
            updateProgress(pct, `AI 补帧 (${i + 1}/${totalFrames})`);
          }
        }

        // 步骤 3：使用 ffmpeg 合成
        updateProgress(92, '合成视频...');
        const watermarkOpt = exp.watermark.enabled
          ? { text: exp.watermark.text, position: exp.watermark.position }
          : undefined;
        const blob = await exportFromFrames(allFrames, {
          format: exp.format,
          quality: exp.quality,
          fps: exp.fps,
          orientation: exp.orientation,
          watermark: watermarkOpt,
          onProgress: (p, stage) => {
            const scaledP = 92 + Math.round(p * 0.08);
            updateProgress(scaledP, stage);
          },
        });

        const filename = `robomo-ai-${Date.now()}.${exp.format}`;
        await deliverBlob(blob, filename);
        return;
      }

      // 普通模式 / AI 增强模式：逐帧渲染
      let frameProvider: (time: number, w: number, h: number) => string | Promise<string>;

      if (exp.aiEnhance) {
        updateProgress(5, 'AI 初始化...');
        frameProvider = async (time, width, height) => {
          const js = timeline.getJointStateAtTime(time);
          const cam = timeline.getCameraStateAtTime(time) ?? fallbackCamera;

          const mergedJS = { ...baseJointState };
          for (const [k, v] of Object.entries(js)) {
            mergedJS[k] = v;
          }

          const rawFrame = renderFn(mergedJS, cam, width, height, time);
          const enhanceJob = robomoAI.image.enhance({
            image: rawFrame,
            quality: exp.aiEnhanceQuality,
            style: exp.aiStyle,
          });

          const result = await enhanceJob.wait();
          return result.image;
        };
      } else {
        frameProvider = (time, width, height) => {
          const js = timeline.getJointStateAtTime(time);
          const cam = timeline.getCameraStateAtTime(time) ?? fallbackCamera;

          const mergedJS = { ...baseJointState };
          for (const [k, v] of Object.entries(js)) {
            mergedJS[k] = v;
          }

          return renderFn(mergedJS, cam, width, height, time);
        };
      }

      const watermarkOpt = exp.watermark.enabled
        ? { text: exp.watermark.text, position: exp.watermark.position }
        : undefined;
      const blob = await exportVideo(
        frameProvider,
        {
          format: exp.format,
          quality: exp.quality,
          fps: exp.fps,
          duration,
          range: plan.range,
          orientation: exp.orientation,
          watermark: watermarkOpt,
          onProgress: (p, stage) => updateProgress(p, stage),
        }
      );
      const filename = `robomo-${Date.now()}.${exp.format}`;
      await deliverBlob(blob, filename);
    } catch (err) {
      console.error('导出失败', err);
      pendingSaveRef.current = null;
      setDelivery({ phase: 'failed', message: '导出失败：' + (err as Error).message });
      finishExport('导出失败');
      alert('导出失败：' + (err as Error).message);
    } finally {
      exportRunningRef.current = false;
    }
  };

  return (
    <div className="panel panel--right">
      <div className="right-tabs">
        <button className={`panel-tab ${tab==='motions'?'active':''}`} onClick={() => setTab('motions')}>
          <span className="right-tab-icon"><Film size={14} strokeWidth={1.8} /></span>动作库
        </button>
        <button className={`panel-tab ${tab==='shots'?'active':''}`} onClick={() => setTab('shots')}>
          <span className="right-tab-icon"><Camera size={14} strokeWidth={1.8} /></span>运镜
        </button>
        <button className={`panel-tab ${tab==='qc'?'active':''}`} onClick={() => { setTab('qc'); if (!qcReport) runQC(); }}>
          <span className="right-tab-icon"><Search size={14} strokeWidth={1.8} /></span>质检
        </button>
        <button className={`panel-tab ${tab==='export'?'active':''}`} onClick={() => setTab('export')}>
          <span className="right-tab-icon"><Upload size={14} strokeWidth={1.8} /></span>导出
        </button>
      </div>
      <div className="panel__content">
        {tab === 'motions' && (
          <div className="tab-scroll">
            <div className="chip-group">
              <button className={`chip ${motionCat === 'all' ? 'chip--active' : ''}`} onClick={() => setMotionCat('all')}>全部</button>
              {cats.map(c => (
                <button key={c.category} className={`chip ${motionCat === c.category ? 'chip--active' : ''}`} onClick={() => setMotionCat(c.category)}>{c.label}</button>
              ))}
            </div>
            <div className="tpl-card" onClick={handleRLMotion}
              title="用 CEM 轨迹优化从当前位姿生成到 IK 目标的运动（需先在 IK 模式点击目标点）">
              <div className="tpl-card__icon" style={{ background: 'linear-gradient(135deg, #8b5cf6, #06b6d4)' }}>
                <Sparkles size={20} strokeWidth={1.8} />
              </div>
              <div className="tpl-card__info">
                <div className="tpl-card__name">RL 运动生成（CEM）{ikTarget ? ' → IK 目标' : ''}</div>
                <div className="tpl-card__meta">
                  <span>{rlGenState === 'running' ? '优化中…' : rlGenInfo || (ikTarget ? '点击生成并写入时间线' : '先在 IK 模式点击目标点')}</span>
                </div>
              </div>
            </div>
            {MOTION_LIBRARY.filter(m => motionCat === 'all' || m.category === motionCat).map(m => {
              const IconComp = MOTION_ICONS[m.id] || Bot;
              return (
                <div key={m.id} className="tpl-card" onClick={() => applyMotion(m)} title={m.description}>
                  <div className="tpl-card__icon"><IconComp size={20} strokeWidth={1.8} /></div>
                  <div className="tpl-card__info">
                    <div className="tpl-card__name">{m.name}</div>
                    <div className="tpl-card__meta">
                      <span>{m.description || m.keyframes.length + ' 关键帧'}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {tab === 'shots' && (
          <div className="tab-scroll">
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Video size={16} strokeWidth={1.8} /></span>
                <span className="section__title">运镜模板</span>
              </div>
              <div className="section__body">
                <div className="pose-grid">
                  {(uiMode === 'simple' ? SHOT_TEMPLATES.slice(0, 4) : SHOT_TEMPLATES).map(s => (
                    <div key={s.name} className="tpl-card" onClick={() => applyShot(s)}>
                      <div className="tpl-card__icon"><Video size={24} strokeWidth={1.8} /></div>
                      <div className="tpl-card__name">{s.name}</div>
                    </div>
                  ))}
                </div>
                <div className="hint-text" style={{marginTop:8}}>
                  运镜模板会自动生成相机关键帧，配合时间线播放
                </div>
                {uiMode === 'simple' && (
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label className="label-sm">距离 {camDistance.toFixed(1)}</label>
                    <input type="range" min="0.8" max="3" step="0.1" value={camDistance}
                      onChange={event => setCamDistance(Number(event.target.value))} />
                    <label className="label-sm">高度 {camHeight.toFixed(1)}</label>
                    <input type="range" min="0.1" max="1.5" step="0.1" value={camHeight}
                      onChange={event => setCamHeight(Number(event.target.value))} />
                  </div>
                )}
              </div>
            </div>

            {uiMode === 'pro' && (
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Film size={16} strokeWidth={1.8} /></span>
                <span className="section__title">镜头序列</span>
                <button className="btn btn-xs neu-btn" onClick={addCameraShotToSequence}>+ 添加</button>
              </div>
              <div className="section__body">
                {cameraShots.length === 0 ? (
                  <div className="empty-state">
                    暂无镜头<br/>点击上方「+ 添加」创建多机位序列
                  </div>
                ) : (
                  <div className="shot-sequence">
                    {cameraShots.map((shot, idx) => (
                      <div key={shot.id} className="shot-seq-item glass-card">
                        <div className="shot-seq-num">{idx + 1}</div>
                        <div className="shot-seq-body">
                          <div className="shot-seq-name">{shot.name}</div>
                          <div className="shot-seq-meta">
                            {shot.duration.toFixed(1)}s · {shot.type}
                          </div>
                        </div>
                        <div className="shot-seq-actions">
                          {idx > 0 && (
                            <button className="shot-seq-btn" onClick={() => moveShotUp(idx)} title="上移">↑</button>
                          )}
                          {idx < cameraShots.length - 1 && (
                            <button className="shot-seq-btn" onClick={() => moveShotDown(idx)} title="下移">↓</button>
                          )}
                          <button className="shot-seq-btn delete" onClick={() => removeShot(idx)} title="删除"><X size={12} strokeWidth={1.8} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {cameraShots.length > 0 && (
                  <div style={{marginTop:10}}>
                    <div className="label-sm" style={{marginBottom:6}}>
                      总时长：<span className="mono">{cameraShots.reduce((a, s) => a + s.duration, 0).toFixed(1)}s</span>
                    </div>
                    <button className="btn btn-primary btn-sm neu-btn-primary" style={{width:'100%', justifyContent:'center'}}
                      onClick={applyShotSequence}>
                      <Sparkles size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />应用到时间线
                    </button>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        )}
        {tab === 'qc' && (
          <div className="tab-scroll">
            {uiMode === 'pro' && (
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Atom size={16} strokeWidth={1.8} /></span>
                <span className="section__title">MuJoCo 仿真预览</span>
                <span className="ai-badge"><Wrench size={10} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} /> Beta</span>
              </div>
              <div className="section__body">
                <div className="hint-text" style={{marginBottom:8, lineHeight:1.5}}>
                  将 PhysicsIR 编译为 MJCF，交给真实 MuJoCo WASM 物理步进：播放头位姿作为关节伺服目标，关节角与场景动态物体（下落/碰撞）实时回写视口。
                </div>
                <button
                  className={`btn btn-sm neu-btn ${mjSimStatus === 'running' ? 'btn-ghost' : 'neu-btn-primary'}`}
                  style={{ justifyContent: 'center', width: '100%' }}
                  onClick={toggleMjSim}
                  disabled={mjSimStatus === 'loading'}>
                  {mjSimStatus === 'loading'
                    ? <><Loader size={12} strokeWidth={1.8} style={{ marginRight: 4, animation: 'spin 1s linear infinite' }} />加载中…</>
                    : mjSimStatus === 'running'
                      ? <><XCircle size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />停止仿真</>
                      : <><Atom size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />启动真实物理</>}
                </button>
                {mjSimInfo && (
                  <div className="hint-text" style={{ marginTop: 6, lineHeight: 1.5, color: mjSimStatus === 'error' ? 'var(--danger, #e5484d)' : undefined }}>
                    {mjSimInfo}
                  </div>
                )}
                {mjSimStatus === 'running' && mjCollisionText && (
                  <div className="hint-text" style={{ marginTop: 4, lineHeight: 1.5, color: 'var(--warning, #f5a623)' }}>
                    {mjCollisionText}
                  </div>
                )}
              </div>
            </div>
            )}
            <div className="panel-divider" style={{ margin: '12px 0' }} />
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Search size={16} strokeWidth={1.8} /></span>
                <span className="section__title">质量检查</span>
                {uiMode === 'pro' && qcReport && (
                  <button className="btn btn-xs neu-btn" onClick={() => {
                    downloadBlob(new Blob([JSON.stringify(qcReport, null, 2)], { type: 'application/json' }), 'qa-report.json');
                  }}>下载报告</button>
                )}
                <button className="btn btn-xs neu-btn" onClick={runQC} disabled={qcLoading}>
                  {qcLoading ? '检查中...' : <><RotateCcw size={12} strokeWidth={1.8} style={{ marginRight: 2 }} /> 重新检查</>}
                </button>
              </div>
              <div className="section__body">
                {qcLoading && (
                  <div className="empty-state">
                    <div className="qc-loading-icon"><Microscope size={32} strokeWidth={1.8} /></div>
                    <div style={{fontSize:13, color:'var(--text-secondary)'}}>正在分析运动数据...</div>
                  </div>
                )}
                {!qcLoading && qcReport && (
                  <>
                    <div className={`qc-overall qc-${qcReport.overall}`}>
                      <div className="qc-icon">
                        {qcReport.overall === 'error' ? <XCircle size={28} strokeWidth={1.8} /> : qcReport.warningCount || qcReport.skippedCount ? <AlertTriangle size={28} strokeWidth={1.8} /> : <CheckCircle size={28} strokeWidth={1.8} />}
                      </div>
                      <div>
                        <div className="qc-title">
                          {qcReport.overall === 'error' ? '存在错误' : qcReport.warningCount ? '存在警告' : qcReport.skippedCount ? '有检查跳过' : '全部通过'}
                        </div>
                        <div className="qc-sub">
                          {qcReport.totalChecks} 项检查 · 时长 {qcReport.duration.toFixed(1)}s
                        </div>
                      </div>
                    </div>

                    <div className="qc-stats">
                      <div className="qc-stat">
                        <div className="qc-stat-num" style={{color:'var(--success)'}}>{qcReport.passCount}</div>
                        <div className="qc-stat-label">通过</div>
                      </div>
                      <div className="qc-stat">
                        <div className="qc-stat-num" style={{color:'var(--warning)'}}>{qcReport.warningCount}</div>
                        <div className="qc-stat-label">警告</div>
                      </div>
                      <div className="qc-stat">
                        <div className="qc-stat-num" style={{color:'var(--danger)'}}>{qcReport.errorCount}</div>
                        <div className="qc-stat-label">错误</div>
                      </div>
                      <div className="qc-stat">
                        <div className="qc-stat-num">{qcReport.skippedCount}</div>
                        <div className="qc-stat-label">跳过</div>
                      </div>
                    </div>

                    {uiMode === 'simple' && (
                      <div className="hint-text" style={{marginTop:10, lineHeight:1.5}}>
                        简单模式只显示质检总览；按 Tab 切换专业模式查看速度曲线、轨迹精度与问题详情。
                      </div>
                    )}

                    {/* 速度曲线 */}
                    {uiMode === 'pro' && qcReport.velocityData && qcReport.velocityData.length > 0 && (
                      <div style={{marginTop: 12}}>
                        <div className="label-sm" style={{marginBottom:8}}>关节速度曲线</div>
                        <div className="velocity-chart">
                          <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="velocity-svg">
                            {/* 网格线 */}
                            <line x1="0" y1="20" x2="300" y2="20" stroke="rgba(255,255,255,0.06)" strokeWidth="0.5"/>
                            <line x1="0" y1="40" x2="300" y2="40" stroke="rgba(255,255,255,0.06)" strokeWidth="0.5"/>
                            <line x1="0" y1="60" x2="300" y2="60" stroke="rgba(255,255,255,0.06)" strokeWidth="0.5"/>
                            {/* 速度曲线 */}
                            {qcReport.velocityData.slice(0, 4).filter((v: any) => Array.isArray(v.speedCurve)).map((v: any, vi: number) => {
                              const maxV = Math.max(...(qcReport.velocityData ?? []).map((d: any) => d.maxSpeed), 1);
                              const points = v.speedCurve.map((p: any, i: number) => {
                                const x = (p.time / qcReport.duration) * 300;
                                const y = 75 - (p.speed / maxV) * 65;
                                return `${x.toFixed(1)},${y.toFixed(1)}`;
                              }).join(' ');
                              const colors = ['#06b6d4', '#8b5cf6', '#f59e0b', '#10b981'];
                              return (
                                <polyline
                                  key={vi}
                                  points={points}
                                  fill="none"
                                  stroke={colors[vi % colors.length]}
                                  strokeWidth="1.5"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.85"
                                />
                              );
                            })}
                          </svg>
                          {/* 图例 */}
                          <div className="velocity-legend">
                            {qcReport.velocityData.slice(0, 4).map((v: any, vi: number) => {
                              const colors = ['#06b6d4', '#8b5cf6', '#f59e0b', '#10b981'];
                              return (
                                <div key={vi} className="velocity-legend-item">
                                  <span className="velocity-legend-dot" style={{background: colors[vi % colors.length]}}/>
                                  <span>{v.jointName}</span>
                                  <span className="velocity-legend-val">{(v.maxSpeed ?? 0).toFixed(0)}°/s</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 轨迹精度（演进方向第 6 条） */}
                    {uiMode === 'pro' && !qcLoading && precision && (
                      <div style={{marginTop: 12}}>
                        <div className="label-sm" style={{marginBottom:8, display:'flex', justifyContent:'space-between'}}>
                          <span>轨迹精度</span>
                          <span style={{color: precision.score >= 80 ? 'var(--success,#30a46c)' : precision.score >= 60 ? 'var(--warning,#f5a524)' : 'var(--danger,#e5484d)'}}>
                            {precision.score} / 100
                          </span>
                        </div>
                        {/* 每关节限位余量 */}
                        <div style={{display:'flex', flexDirection:'column', gap:4, marginBottom:8}}>
                          {precision.perJoint.map((j: any) => (
                            <div key={j.key} style={{display:'flex', alignItems:'center', gap:6, fontSize:10}}>
                              <span style={{width:52, color:'var(--tx-3,#888)'}}>{j.key}</span>
                              <div style={{flex:1, height:4, background:'rgba(255,255,255,0.08)', borderRadius:2, overflow:'hidden'}}>
                                <div style={{
                                  width: `${Math.min(100, j.marginPct)}%`, height:'100%',
                                  background: j.limitViolation ? 'var(--danger,#e5484d)' : j.marginPct < 5 ? 'var(--warning,#f5a524)' : 'var(--success,#30a46c)',
                                }}/>
                              </div>
                              <span style={{width:56, textAlign:'right', color:'var(--tx-3,#888)'}}>
                                余 {j.marginDeg.toFixed(0)}° · {j.velocityPct.toFixed(0)}%
                              </span>
                            </div>
                          ))}
                        </div>
                        {/* 可操作度曲线（奇异点） */}
                        {precision.manipulability.length > 1 && (
                          <div className="velocity-chart">
                            <svg viewBox="0 0 300 50" preserveAspectRatio="none" className="velocity-svg">
                              <line x1="0" y1="42.5" x2="300" y2="42.5" stroke="var(--danger,#e5484d)" strokeWidth="0.5" strokeDasharray="3 3" opacity="0.6"/>
                              <polyline
                                points={precision.manipulability.map((p: any, i: number) => {
                                  const x = (i / (precision.manipulability.length - 1)) * 300;
                                  const y = 47 - p.m * 42;
                                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                                }).join(' ')}
                                fill="none" stroke="#8b5cf6" strokeWidth="1.5" strokeLinejoin="round" opacity="0.9"
                              />
                            </svg>
                            <div className="velocity-legend">
                              <div className="velocity-legend-item">
                                <span className="velocity-legend-dot" style={{background:'#8b5cf6'}}/>
                                <span>可操作度</span>
                                <span className="velocity-legend-val">最低 {(precision.minManipulability * 100).toFixed(0)}%</span>
                              </div>
                              <div className="velocity-legend-item">
                                <span>末端抖动</span>
                                <span className="velocity-legend-val">{precision.tcp.jitterPct.toFixed(0)}%</span>
                              </div>
                            </div>
                          </div>
                        )}
                        {/* 精度问题 */}
                        {precision.issues.length > 0 && (
                          <div style={{marginTop:6, display:'flex', flexDirection:'column', gap:4}}>
                            {precision.issues.map((iss: any, ii: number) => (
                              <div key={ii} className="hint-text" style={{color:'var(--warning,#f5a524)', lineHeight:1.4}}>
                                · {iss.message}
                              </div>
                            ))}
                          </div>
                        )}
                        {precision.issues.length === 0 && (
                          <div className="hint-text" style={{lineHeight:1.4}}>· 限位余量充足、无奇异位形、节奏平稳</div>
                        )}
                      </div>
                    )}

                    {uiMode === 'pro' && qcReport.issues.length > 0 && (
                      <div style={{marginTop:12}}>
                        <div className="label-sm" style={{marginBottom:8}}>问题详情</div>
                        <div className="qc-issues">
                          {qcReport.issues.map((issue: any) => (
                            <div key={issue.id} className={`qc-issue qc-issue-${issue.severity} glass-card`}>
                              <div className="qc-issue-icon">
                                {issue.severity === 'error' ? <XCircle size={18} strokeWidth={1.8} /> : issue.severity === 'warning' ? <AlertTriangle size={18} strokeWidth={1.8} /> : <Info size={18} strokeWidth={1.8} />}
                              </div>
                              <div className="qc-issue-body">
                                <div className="qc-issue-title">{issue.message}</div>
                                <div className="qc-issue-detail">{issue.detail}</div>
                                {issue.fixHint && issue.severity !== 'pass' && (
                                  <div className="qc-issue-detail" style={{ color: 'var(--accent, #5b8def)', marginTop: 2 }}>💡 {issue.fixHint}</div>
                                )}
                                {issue.time !== undefined && (
                                  <div className="qc-issue-time mono">@ {issue.time.toFixed(2)}s</div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {qcReport.issues.length === 0 && (
                      <div className="qc-pass">
                        <Sparkles size={18} strokeWidth={1.8} style={{ marginRight: 6, verticalAlign: 'middle' }} />未发现问题，运动轨迹安全
                      </div>
                    )}
                  </>
                )}
                {!qcLoading && !qcReport && (
                  <div className="empty-state">
                    {qcError && <div className="hint-text" style={{color:'var(--danger,#e5484d)', marginBottom:8}}>检查失败：{qcError}</div>}
                    <button className="btn btn-primary neu-btn-primary" onClick={runQC}>开始检查</button>
                  </div>
                )}
              </div>
            </div>

            {uiMode === 'pro' && (
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><ClipboardList size={16} strokeWidth={1.8} /></span>
                <span className="section__title">检查项说明</span>
              </div>
              <div className="section__body">
                <div className="qc-check-list">
                  <div className="qc-check-item glass-card">
                    <span className="qc-check-icon"><Ruler size={20} strokeWidth={1.8} /></span>
                    <div>
                      <div className="qc-check-name">关节限位</div>
                      <div className="qc-check-desc">检查各关节角度是否超出物理限位</div>
                    </div>
                  </div>
                  <div className="qc-check-item glass-card">
                    <span className="qc-check-icon"><Zap size={20} strokeWidth={1.8} /></span>
                    <div>
                      <div className="qc-check-name">关节速度</div>
                      <div className="qc-check-desc">检查关节角速度是否在安全范围内</div>
                    </div>
                  </div>
                  <div className="qc-check-item glass-card">
                    <span className="qc-check-icon"><Target size={20} strokeWidth={1.8} /></span>
                    <div>
                      <div className="qc-check-name">奇异性</div>
                      <div className="qc-check-desc">检测腕奇异等运动学奇异位形</div>
                    </div>
                  </div>
                  <div className="qc-check-item glass-card">
                    <span className="qc-check-icon"><BarChart3 size={20} strokeWidth={1.8} /></span>
                    <div>
                      <div className="qc-check-name">时间线</div>
                      <div className="qc-check-desc">检查关键帧完整性和相机设置</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            )}
          </div>
        )}
        {tab === 'export' && (
          <div className="tab-scroll">
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Settings size={16} strokeWidth={1.8} /></span>
                <span className="section__title">导出设置</span>
              </div>
              <div className="section__body">
                <div className="export-section">
                  <div className="label-sm">导出预设</div>
                  <div className="segmented-control">
                    {[
                      { label: '720p30', quality: '720p' as const, fps: 30 },
                      { label: '1080p30', quality: '1080p' as const, fps: 30 },
                      { label: '4K60', quality: '4k' as const, fps: 60 },
                    ].map(preset => (
                      <button key={preset.label} className={`seg-btn ${exp.quality === preset.quality && exp.fps === preset.fps ? 'active' : ''}`}
                        onClick={() => { setQuality(preset.quality); setFps(preset.fps); }}>
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="hint-text" style={{ marginTop: 6 }}>预设只调整输出参数，不修改项目帧率或时长。</div>
                </div>
                <div className="export-section">
                  <div className="label-sm">输出格式</div>
                  <div className="segmented-control">
                    {(['mp4','gif','webm'] as ExportFormat[]).map(f => (
                      <button key={f} className={`seg-btn ${exp.format===f?'active':''}`}
                        onClick={() => setFormat(f)}>{f.toUpperCase()}</button>
                    ))}
                  </div>
                </div>
                <div className="export-section">
                  <div className="label-sm">分辨率</div>
                  <div className="segmented-control">
                    {(['720p','1080p','4k'] as ExportQuality[]).map(q => (
                      <button key={q} className={`seg-btn ${exp.quality===q?'active':''}`}
                        onClick={() => setQuality(q)}>{q.toUpperCase()}</button>
                    ))}
                  </div>
                </div>
                <div className="export-section">
                  <div className="label-sm">帧率</div>
                  <div className="segmented-control">
                    {[24,30,60].map(fps => (
                      <button key={fps} className={`seg-btn ${exp.fps===fps?'active':''}`}
                        onClick={() => setFps(fps)}>{fps} fps</button>
                    ))}
                  </div>
                </div>
                <div className="export-section">
                  <div className="label-sm">画幅比例</div>
                  <div className="segmented-control">
                    {([
                      { key: 'landscape', label: '横屏', icon: '▭' },
                      { key: 'portrait', label: '竖屏', icon: '▯' },
                      { key: 'square', label: '方形', icon: '▢' },
                    ] as { key: ExportOrientation; label: string; icon: string }[]).map(o => (
                      <button key={o.key} className={`seg-btn ${exp.orientation===o.key?'active':''}`}
                        onClick={() => setOrientation(o.key)}>
                        {o.icon} {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="export-section">
                  <div className="label-sm" style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                    <span>水印</span>
                  </div>
                  <div style={{display:'flex', gap:6, marginBottom:10}}>
                    <button className={`btn btn-sm neu-btn ${exp.watermark.enabled?'btn-primary neu-btn-primary':''}`}
                      style={{flex:1, justifyContent:'center'}}
                      onClick={() => setWatermarkEnabled(!exp.watermark.enabled)}>
                      {exp.watermark.enabled ? '✓ 已开启' : '添加水印'}
                    </button>
                  </div>
                  {exp.watermark.enabled && (
                    <>
                      <input
                        type="text"
                        className="input-sm"
                        value={exp.watermark.text}
                        onChange={(e) => setWatermarkText(e.target.value)}
                        placeholder="水印文字"
                        style={{marginBottom:10, width:'100%'}}
                      />
                      <div className="label-sm">位置</div>
                      <div className="position-grid">
                        {(['top-left','top-right','bottom-left','bottom-right','center'] as const).map(pos => (
                          <button key={pos} className={`btn btn-sm neu-btn ${exp.watermark.position===pos?'btn-primary neu-btn-primary':''}`}
                            style={{justifyContent:'center', fontSize:10}}
                            onClick={() => setWatermarkPosition(pos)}>
                            {pos === 'top-left' ? '↖' : pos === 'top-right' ? '↗' : pos === 'bottom-left' ? '↙' : pos === 'bottom-right' ? '↘' : '⊙'}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <div className="panel-divider" style={{margin:'8px 0'}}/>
                <div className="export-section">
                  <div className="label-sm" style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                    <span>AI 增强</span>
                    <span className="ai-badge">✨ Beta</span>
                  </div>
                  <div style={{display:'flex', gap:6, marginBottom:10}}>
                    <button className={`btn btn-sm neu-btn ${exp.aiEnhance?'btn-primary neu-btn-primary':''}`}
                      style={{flex:1, justifyContent:'center'}}
                      onClick={() => setAIEnhance(!exp.aiEnhance)}>
                      {exp.aiEnhance ? '✓ 已开启' : '开启增强'}
                    </button>
                  </div>
                  {exp.aiEnhance && (
                    <>
                      <div className="label-sm">增强质量</div>
                      <div className="segmented-control" style={{marginBottom:10}}>
                        {(['low','medium','high','ultra'] as const).map(q => (
                          <button key={q} className={`seg-btn ${exp.aiEnhanceQuality===q?'active':''}`}
                            onClick={() => setAIEnhanceQuality(q)}>
                            {q === 'low' ? '标准' : q === 'medium' ? '清晰' : q === 'high' ? '超清' : '极致'}
                          </button>
                        ))}
                      </div>
                      <div className="label-sm">风格</div>
                      <div className="segmented-control">
                        {([
                          { key: 'realistic', label: '写实', Icon: Camera },
                          { key: 'cinematic', label: '电影', Icon: Film },
                          { key: 'anime', label: '动漫', Icon: Palette },
                          { key: 'cyberpunk', label: '赛博', Icon: Building2 },
                        ] as const).map(s => (
                          <button key={s.key} className={`seg-btn ${exp.aiStyle===s.key?'active':''}`}
                            onClick={() => setAIStyle(s.key)}>
                            <s.Icon size={12} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} /> {s.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <div className="panel-divider" style={{margin:'8px 0'}}/>
                <div className="export-section">
                  <div className="label-sm" style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                    <span>AI 补帧</span>
                    <span className="ai-badge">⚡ Pro</span>
                  </div>
                  <div style={{display:'flex', gap:6, marginBottom:10}}>
                    <button className={`btn btn-sm neu-btn ${exp.aiInterpolate?'btn-primary neu-btn-primary':''}`}
                      style={{flex:1, justifyContent:'center'}}
                      onClick={() => setAIInterpolate(!exp.aiInterpolate)}>
                      {exp.aiInterpolate ? '✓ 已开启' : '开启补帧'}
                    </button>
                  </div>
                  {exp.aiInterpolate && (
                    <>
                      <div className="hint-text" style={{marginBottom:10, lineHeight:1.5}}>
                        仅渲染关键帧，AI 自动补全中间帧，大幅提升导出速度
                      </div>
                      <div className="label-sm">关键帧密度</div>
                      <div className="segmented-control" style={{marginBottom:10}}>
                        {[4, 6, 8, 12].map(kfps => (
                          <button key={kfps} className={`seg-btn ${exp.keyframeFps===kfps?'active':''}`}
                            onClick={() => setKeyframeFps(kfps)}>
                            {kfps} fps
                          </button>
                        ))}
                      </div>
                      <div className="label-sm">插值模型</div>
                      <div className="segmented-control">
                        {([
                          { key: 'rife', label: 'RIFE' },
                          { key: 'veo', label: 'Veo' },
                          { key: 'kling', label: '可灵' },
                        ] as const).map(m => (
                          <button key={m.key} className={`seg-btn ${exp.aiInterpolateModel===m.key?'active':''}`}
                            onClick={() => setAIInterpolateModel(m.key)}>
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <div className="export-section">
                  <div className="label-sm">预览范围（秒）</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input aria-label="预览开始秒数" className="input-sm" type="number" min="0" max={projectDuration} step="0.01" value={previewRange.start}
                      onChange={e => setPreviewRange({ ...previewRange, start: Number(e.target.value) })} />
                    <span>至</span>
                    <input aria-label="预览结束秒数" className="input-sm" type="number" min="0" max={projectDuration} step="0.01" value={previewRange.end}
                      onChange={e => setPreviewRange({ ...previewRange, end: Number(e.target.value) })} />
                    <button className="btn btn-sm neu-btn" onClick={() => setPreviewRange(null)}>全程</button>
                  </div>
                  <div className="hint-text" style={{ marginTop: 6 }}>预览只影响播放；项目 {tl.duration.toFixed(2)} 秒 / {tl.fps} fps 保持不变。</div>
                </div>
                <div className="export-section">
                  <div className="label-sm">导出范围（结束时间不含）</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input aria-label="导出开始秒数" className="input-sm" type="number" min="0" max={projectDuration} step="0.01" value={exportRange.start}
                      onChange={e => setExportRange({ ...exportRange, start: Number(e.target.value) })} />
                    <span>至</span>
                    <input aria-label="导出结束秒数" className="input-sm" type="number" min="0" max={projectDuration} step="0.01" value={exportRange.end}
                      onChange={e => setExportRange({ ...exportRange, end: Number(e.target.value) })} />
                    <button className="btn btn-sm neu-btn" onClick={() => setExportRange(null)}>全程</button>
                  </div>
                </div>
                <div className="export-duration mono" style={{ lineHeight: 1.7 }}>
                  {exportPlanResult.plan ? (
                    <>帧数 <strong data-testid="export-frame-count">{exportPlanResult.plan.frameCount}</strong> · {exportPlanResult.plan.width}×{exportPlanResult.plan.height}<br />
                      首帧 {exportPlanResult.plan.range.start.toFixed(3)}s · 末帧 {(exportPlanResult.plan.range.start + (exportPlanResult.plan.frameCount - 1) / exp.fps).toFixed(3)}s<br />
                      预计 {formatBytes(exportPlanResult.plan.estimatedBytes)}（按 {exportPlanResult.plan.bitrateMbps} Mbps 估算）</>
                  ) : <span style={{ color: '#dc2626' }}>{exportPlanResult.error}</span>}
                </div>
                {!tl.tracks.some(t => t.enabled && t.keyframes.length > 0) && <div className="hint-text">当前无关键帧，将使用当前状态生成 2 秒视频。</div>}
                <button className="btn btn-primary btn-full neu-btn-primary"
                  onClick={handleExport}
                  disabled={exp.isExporting || !exportPlanResult.plan}>
                  <Film size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />
                  {exp.isExporting ? `${exp.progress}% ${exp.stage}` : '导出视频'}
                </button>
                {exp.isExporting && (
                    <div className="export-progress">
                      <div className="export-progress-fill" style={{width:`${exp.progress}%`}}/>
                    </div>
                  )}
                {delivery.phase !== 'idle' && (
                  <div role="status" style={{
                    marginTop: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: delivery.phase === 'failed' ? 'rgba(239,68,68,0.12)' : 'rgba(34,197,94,0.10)',
                    color: delivery.phase === 'failed' ? '#dc2626' : 'var(--text-secondary)',
                    fontSize: 12,
                    lineHeight: 1.5,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {delivery.phase === 'failed' ? <AlertTriangle size={14} /> : <CheckCircle size={14} />}
                      <span>{delivery.message}</span>
                    </div>
                    {delivery.path && <div className="mono" style={{ marginTop: 6, wordBreak: 'break-all', opacity: 0.8 }}>{delivery.path}</div>}
                    {delivery.filename && !delivery.path && <div className="mono" style={{ marginTop: 6, wordBreak: 'break-all', opacity: 0.8 }}>{delivery.filename}</div>}
                    {delivery.phase === 'saved' && delivery.path && (window as any).robomoDesktop && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                        <button className="btn btn-sm neu-btn" onClick={() => {
                          const desktop = (window as any).robomoDesktop;
                          void Promise.resolve(desktop.openSavedFile(delivery.path)).catch(error => {
                            setDelivery(current => ({ ...current, phase: 'failed', message: `打开失败：${error instanceof Error ? error.message : String(error)}` }));
                          });
                        }}>打开产物</button>
                        <button className="btn btn-sm neu-btn" onClick={() => {
                          const desktop = (window as any).robomoDesktop;
                          void Promise.resolve(desktop.revealSavedFile(delivery.path)).catch(error => {
                            setDelivery(current => ({ ...current, phase: 'failed', message: `Finder 定位失败：${error instanceof Error ? error.message : String(error)}` }));
                          });
                        }}>Finder 定位</button>
                      </div>
                    )}
                    {(delivery.phase === 'cancelled' || delivery.phase === 'failed') && pendingSaveRef.current && (
                      <button className="btn btn-sm neu-btn" style={{ marginTop: 8, justifyContent: 'center' }} onClick={retrySave}>
                        重试保存
                      </button>
                    )}
                  </div>
                )}
                <div className="panel-divider" style={{margin:'12px 0'}}/>
                <div>
                  <div className="label-sm" style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                    <span>工程数据</span>
                    <span className="ai-badge"><Wrench size={10} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} /> Beta</span>
                  </div>
                  <div className="hint-text" style={{marginBottom:10, lineHeight:1.5}}>
                    导出关节轨迹、相机路径等工程格式数据
                  </div>
                  <div style={{display:'flex', flexDirection:'column', gap:6}}>
                    <div style={{display:'flex', gap:6}}>
                      <button className="btn btn-sm neu-btn" style={{flex:1, justifyContent:'center'}}
                        onClick={handleExportEngJSON}>
                        <FileText size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />轨迹 JSON
                      </button>
                      <button className="btn btn-sm neu-btn" style={{flex:1, justifyContent:'center'}}
                        onClick={handleExportEngCSV}>
                        <BarChart3 size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />轨迹 CSV
                      </button>
                    </div>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportSceneSpec}>
                      <Ruler size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />SceneSpec JSON（完整中间表示）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportMJCF}
                      title="导出 MuJoCo MJCF 模型（含 PhysicsIR 校准后的限位/惯量/力矩）">
                      <Dna size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />MuJoCo MJCF（仿真模型）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportSDF}
                      title="导出 SDF 1.9 模型（Gazebo 可直接加载，含 PhysicsIR 校准后的限位/惯量/力矩）">
                      <Dna size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />Gazebo SDF（仿真模型）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportGazeboBundle}
                      title="导出 Gazebo 仿真启动包：world（物理+关节控制器）+ 时间线轨迹回放脚本 + ROS2 桥接 + README">
                      <Package size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />Gazebo 仿真包（world+脚本）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportVerifyBundle}
                      title="仿真验证闭环：先离线预检（限位/速度/加速度/FK/可达域），再导出 headless 一键验证包（回放+实测比对+JSON 报告）">
                      <Package size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />仿真验证包（headless）
                    </button>
                    {verifyInfo && (
                      <div style={{fontSize:11, color:'var(--tx-3, #888)', lineHeight:1.5, padding:'2px 4px'}}>{verifyInfo}</div>
                    )}
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportSceneCode}
                      title="场景代码化：把当前场景+机器人+时间线编译为自包含 Three.js 单文件 HTML，几何与动画全部由代码运行时生成（无模型文件）">
                      <Film size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />场景代码（Three.js 单文件）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportRosbag}
                      title="把时间线导出为 ROS1 bag（sensor_msgs/JointState，弧度），rosbag play 可直接回放">
                      <Package size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />ROS Bag（轨迹）
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleImportRosbag}
                      title="导入 ROS1 bag 中的 JointState 消息，重建关节时间线（弧度→度自动换算）">
                      <Package size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />导入 ROS Bag
                    </button>
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportRemoteAccess}
                      title="远程接入包：MCP stdio server（零依赖单文件，读写 project.json）+ rosbridge 对接说明 + 工具清单。接口分层：ROS API 优先、MCP 次之">
                      <Package size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />远程接入包（MCP+ROS）
                    </button>

                    <div style={{ display: 'flex', gap: 4, padding: '2px 4px 0' }}>
                      <input
                        value={remoteUrl}
                        onChange={e => setRemoteUrl(e.target.value)}
                        disabled={remoteConnected}
                        placeholder="ws://localhost:9090"
                        style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--bd-1, #ddd)', background: 'var(--bg-2, #fafafa)', color: 'var(--tx-1, #333)' }}
                      />
                      <button className="btn btn-sm btn-ghost neu-btn" style={{ justifyContent: 'center', whiteSpace: 'nowrap' }}
                        onClick={handleRemoteToggle}
                        title="连接 rosbridge_suite（ws://…:9090），实时接收 /robomo/cmd 上的 RemoteCommand 并立即写入时间线；/robomo/joint_states 2Hz 回读">
                        {remoteConnected ? '断开' : '连接 ROS'}
                      </button>
                    </div>
                    {remoteStatus && (
                      <div style={{ fontSize: 11, color: 'var(--tx-3, #888)', lineHeight: 1.5, padding: '2px 6px', wordBreak: 'break-all' }}>{remoteStatus}</div>
                    )}
                    <button className="btn btn-sm btn-ghost neu-btn" style={{justifyContent:'center'}}
                      onClick={handleExportBlender}
                      title="导出自包含 bpy 脚本，在 Blender 中运行重建场景与动画，用 Cycles 离线渲染">
                      <Film size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />Blender 脚本（离线渲染）
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="section">
              <div className="section__header">
                <span className="section__icon"><Construction size={16} strokeWidth={1.8} /></span>
                <span className="section__title">三层渲染架构</span>
              </div>
              <div className="section__body">
                <div className="render-layers">
                  <div className="render-layer">
                    <div className="render-layer-num" style={{background:'linear-gradient(135deg, #06b6d4, #22d3ee)'}}>1</div>
                    <div className="render-layer-info">
                      <div className="render-layer-title">WebGL 实时渲染</div>
                      <div className="render-layer-desc">Three.js + PBR 材质 · 60fps 预览</div>
                    </div>
                  </div>
                  <div className="render-layer">
                    <div className="render-layer-num" style={{background:'linear-gradient(135deg, #8b5cf6, #a78bfa)'}}>2</div>
                    <div className="render-layer-info">
                      <div className="render-layer-title">AI 关键帧增强</div>
                      <div className="render-layer-desc">细节增强 · 材质优化 · 光影调整</div>
                    </div>
                  </div>
                  <div className="render-layer">
                    <div className="render-layer-num" style={{background:'linear-gradient(135deg, #ec4899, #f472b6)'}}>3</div>
                    <div className="render-layer-info">
                      <div className="render-layer-title">AI 视频插值</div>
                      <div className="render-layer-desc">帧插值 · 运动模糊 · 24→120fps</div>
                    </div>
                  </div>
                </div>
                <div className="hint-text" style={{marginTop:10, fontStyle:'italic'}}>
                  当前版本：Layer 1 已实现 · Layer 2/3 规划中
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
