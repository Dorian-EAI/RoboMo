import { useState, useRef, useEffect, useMemo } from 'react';
import {
  Dna, FolderOpen, Box, X, Check, Microscope, Settings,
  Target, Mic, Bot, Zap, Camera, Film, Sparkles,
  Package, Palette, Info, ArrowUp, Dumbbell, Save,
  Plus, RotateCcw, Download, AlertTriangle, Clock,
  Lightbulb, BarChart3, FileEdit, Loader, Wrench,
  XCircle, SkipForward, ThumbsUp, Trash2, Magnet,
  ClipboardList, Pin, ChevronUp, ChevronDown, Ruler,
  CheckCircle, Rocket, Tent, Square, Triangle, Circle,
  Search, Hand, Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '../store';
import { parseURDF, generateSampleURDF } from '../robot/urdf-loader';
import { startPoseCapture, stopPoseCapture, initPoseCapture, type MappedJointAngles } from '../robot/pose-capture';
import { loadAndCacheGLB, clearCachedGLTF, cacheGLBFromBuffer, getCachedArticulated, getCachedGLTF, loadAndCacheGLBFromUrl } from '../robot/gltf-loader';
import { robomoAI } from '../ai';
import { PROMOTIONAL_TEMPLATES, TEMPLATE_CATEGORIES, applyPromotionalTemplate } from '../robot/promo-templates';
import { PHYSICS_LEVELS, getNextLevelInfo, SOURCE_COLORS, SOURCE_LABELS } from '../robot/physics-ir';
import { MATERIAL_LIBRARY, type FunctionalRole } from '../robot/physics-ir';
import { ROLE_META } from '../robot/semantic-inference';
import { calibrationReportToMarkdown } from '../robot/physics-calibration';

export function LeftPanel() {
  const robot = useAppStore(s => s.robot);
  const jointState = useAppStore(s => s.jointState);
  const setJointValue = useAppStore(s => s.setJointValue);
  const resetJoints = useAppStore(s => s.resetJoints);
  const addKf = useAppStore(s => s.addKeyframeAtCurrent);
  const robotMode = useAppStore(s => s.robotMode);
  const kbMatch = useAppStore(s => s.physicsIR.kbMatch);
  const setRobotMode = useAppStore(s => s.setRobotMode);
  const loadURDF = useAppStore(s => s.loadURDF);
  const ikMode = useAppStore(s => s.ikMode);
  const setIKMode = useAppStore(s => s.setIKMode);
  const solveIK = useAppStore(s => s.solveIKToTarget);
  const ikSingularity = useAppStore(s => s.ikSingularityScore);
  const ikError = useAppStore(s => s.ikError);
  const poseActive = useAppStore(s => s.poseCaptureActive);
  const setPoseActive = useAppStore(s => s.setPoseCaptureActive);
  const physicsEnabled = useAppStore(s => s.physicsEnabled);
  const setPhysicsEnabled = useAppStore(s => s.setPhysicsEnabled);
  const physicsIR = useAppStore(s => s.physicsIR);
  const physicsCompletionRunning = useAppStore(s => s.physicsCompletionRunning);
  const physicsCompletionProgress = useAppStore(s => s.physicsCompletionProgress);
  const physicsCompletionSteps = useAppStore(s => s.physicsCompletionSteps);
  const runPhysicsCompletion = useAppStore(s => s.runPhysicsCompletion);
  const setPhysicsSimulator = useAppStore(s => s.setPhysicsSimulator);
  const switchSimulator = useAppStore(s => s.switchSimulator);
  const simulatorSwitching = useAppStore(s => s.simulatorSwitching);
  const inferSemanticRoles = useAppStore(s => s.inferSemanticRoles);
  const semanticInference = useAppStore(s => s.semanticInference);
  const setObjectRole = useAppStore(s => s.setObjectRole);
  const getObjectRole = useAppStore(s => s.getObjectRole);
  const calibratePhysicsFromURDF = useAppStore(s => s.calibratePhysicsFromURDF);
  const calibratePhysicsFromMeasured = useAppStore(s => s.calibratePhysicsFromMeasured);
  const calibratePhysicsFromKnowledgeBase = useAppStore(s => s.calibratePhysicsFromKnowledgeBase);
  const calibrationReport = useAppStore(s => s.calibrationReport);
  const clearCalibrationReport = useAppStore(s => s.clearCalibrationReport);
  const calibrateFileRef = useRef<HTMLInputElement>(null);
  const [exp, setExp] = useState({ model: true, mocap: true, physics: true, ik: true, joints: true, presets: true, poseEst: false, templates: true, effects: true, objects: true, env: true, info: true });
  const [posePreview, setPosePreview] = useState<string | null>(null);
  const [poseEstimating, setPoseEstimating] = useState(false);
  const [poseResult, setPoseResult] = useState<any>(null);
  const [levelPulseKey, setLevelPulseKey] = useState(0); // 等级跃迁动画 key
  const poseInputRef = useRef<HTMLInputElement>(null);

  // 监听物理等级变化，触发跃迁动画
  const prevLevelRef = useRef(physicsIR.level);
  useEffect(() => {
    if (physicsIR.level > prevLevelRef.current) {
      setLevelPulseKey(k => k + 1);
    }
    prevLevelRef.current = physicsIR.level;
  }, [physicsIR.level]);

  // IK 奇异状态等级
  const ikSingularityLevel = useMemo(() => {
    if (ikSingularity < 0.3) return 'safe';
    if (ikSingularity < 0.7) return 'warning';
    return 'danger';
  }, [ikSingularity]);

  const handlePoseFile = async (file: File) => {
    const url = URL.createObjectURL(file);
    setPosePreview(url);
    setPoseEstimating(true);
    setPoseResult(null);

    try {
      const { estimatePoseFromImage } = await import('../ai/pose-estimation');
      const result = await estimatePoseFromImage(file, robot);
      setPoseResult(result);
    } catch (err) {
      alert('姿态估计失败：' + (err as Error).message);
    } finally {
      setPoseEstimating(false);
    }
  };

  const applyPoseResult = () => {
    if (!poseResult?.success) return;
    for (const [key, val] of Object.entries(poseResult.jointAngles)) {
      setJointValue(key, Number(val));
    }
  };
  const [templateCat, setTemplateCat] = useState('all');
  const [customTemplates, setCustomTemplates] = useState<any[]>([]);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newTemplateIcon, setNewTemplateIcon] = useState('Palette');
  const [newTemplateCat, setNewTemplateCat] = useState('custom');
  const [newTemplateDesc, setNewTemplateDesc] = useState('');

  // 加载自定义模板
  useEffect(() => {
    try {
      const saved = localStorage.getItem('robomo-custom-templates');
      if (saved) setCustomTemplates(JSON.parse(saved));
    } catch {}
  }, []);

  const saveAsTemplate = () => {
    if (!newTemplateName.trim()) {
      alert('请输入模板名称');
      return;
    }

    const template = {
      id: 'custom-' + Date.now(),
      name: newTemplateName.trim(),
      description: newTemplateDesc.trim() || '自定义模板',
      icon: newTemplateIcon,
      category: newTemplateCat as any,
      duration: timeline.duration,
      isCustom: true,
      // 保存当前时间线快照
      _snapshot: {
        tracks: JSON.parse(JSON.stringify(timeline.tracks)),
        effects: JSON.parse(JSON.stringify(effects)),
        duration: timeline.duration,
      },
    };

    const updated = [...customTemplates, template];
    setCustomTemplates(updated);
    localStorage.setItem('robomo-custom-templates', JSON.stringify(updated));

    setShowSaveTemplate(false);
    setNewTemplateName('');
    setNewTemplateDesc('');
    alert('模板已保存！');
  };

  const applyCustomTemplate = (template: any) => {
    if (!template._snapshot) return;
    // 应用自定义模板（简化版：直接替换时间线轨道）
    const newTl = timeline.clone();
    newTl.tracks = JSON.parse(JSON.stringify(template._snapshot.tracks));
    newTl.duration = template._snapshot.duration;

    setTimeline(newTl);
    setEffects(template._snapshot.effects || []);
    useAppStore.getState().setCurrentTime(0);
  };

  const deleteCustomTemplate = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('确定删除此自定义模板？')) return;
    const updated = customTemplates.filter(t => t.id !== id);
    setCustomTemplates(updated);
    localStorage.setItem('robomo-custom-templates', JSON.stringify(updated));
  };
  const [mocapLoading, setMocapLoading] = useState(false);
  const [mocapError, setMocapError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const gltfFileRef = useRef<HTMLInputElement>(null);
  const [gltfLoading, setGltfLoading] = useState(false);
  const [gltfError, setGltfError] = useState<string | null>(null);
  const [ikTargetFields, setIkTargetFields] = useState(['0', '0.5', '0']);
  const [ikTCPFields, setIkTCPFields] = useState(['0', '0', '0']);
  const [ikEndLink, setIkEndLink] = useState('');
  const gltfModel = useAppStore(s => s.gltfModel);
  const setGLTFModel = useAppStore(s => s.setGLTFModel);
  const [articulated, setArticulated] = useState<ReturnType<typeof getCachedArticulated>>(null);
  const environmentPreset = useAppStore(s => s.environmentPreset);
  const setEnvironmentPreset = useAppStore(s => s.setEnvironmentPreset);
  const sceneObjects = useAppStore(s => s.sceneObjects);
  const selectedSceneObjectId = useAppStore(s => s.selectedSceneObjectId);
  const addSceneObject = useAppStore(s => s.addSceneObject);
  const removeSceneObject = useAppStore(s => s.removeSceneObject);
  const selectSceneObject = useAppStore(s => s.selectSceneObject);
  const updateSceneObject = useAppStore(s => s.updateSceneObject);
  const selectedObject = useAppStore(s => s.sceneObjects.find(o => o.id === s.selectedSceneObjectId) ?? null);
  const effects = useAppStore(s => s.effects);
  const toggleEffect = useAppStore(s => s.toggleEffect);
  const setEffects = useAppStore(s => s.setEffects);
  const timeline = useAppStore(s => s.timeline);
  const setTimeline = useAppStore(s => s.setTimeline);
  const applyTemplateToTimeline = useAppStore(s => s.applyPromoTemplate);
  const uiMode = useAppStore(s => s.uiMode);

  const presets = [
    { name: '零位', Icon: ArrowUp, vals: robot.joints.reduce((a: Record<string,number>, j) => ({ ...a, [j.key]: 0 }), {}) },
    { name: '就绪', Icon: Dumbbell, vals: robot.joints.length >= 3 ? { [robot.joints[0].key]: 0, [robot.joints[1].key]: -45, [robot.joints[2].key]: 45 } : {} },
    { name: '折叠', Icon: Package, vals: robot.joints.length >= 3 ? { [robot.joints[0].key]: 0, [robot.joints[1].key]: -90, [robot.joints[2].key]: 90 } : {} },
  ];

  const TEMPLATE_ICON_OPTIONS: Array<{ key: string; Icon: LucideIcon }> = [
    { key: 'Palette', Icon: Palette },
    { key: 'Rocket', Icon: Rocket },
    { key: 'Film', Icon: Film },
    { key: 'BarChart3', Icon: BarChart3 },
    { key: 'Zap', Icon: Zap },
    { key: 'Target', Icon: Target },
    { key: 'Sparkles', Icon: Sparkles },
    { key: 'Camera', Icon: Camera },
    { key: 'Lightbulb', Icon: Lightbulb },
    { key: 'Tent', Icon: Tent },
    { key: 'Search', Icon: Search },
    { key: 'Hand', Icon: Hand },
    { key: 'Smartphone', Icon: Smartphone },
  ];

  const getTemplateIcon = (iconKey: string) => {
    const found = TEMPLATE_ICON_OPTIONS.find(o => o.key === iconKey);
    return found ? found.Icon : Sparkles;
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      try {
        const urdf = parseURDF(text);
        loadURDF(urdf);
      } catch (err) {
        alert('URDF 解析失败：' + (err as Error).message);
      }
    };
    reader.readAsText(file);
  };

  const loadSampleURDF = () => {
    const urdf = parseURDF(generateSampleURDF());
    loadURDF(urdf);
  };

  const syncArticulated = () => {
    setArticulated(getCachedArticulated());
  };

  /** 把第一个可动关节写成 0 → 限位 → 0 的时间线轨道，用于预览与导出 */
  const writeArticulatedDemo = () => {
    if (!articulated) return;
    const joint = articulated.rig.joints.find(item => item.type !== 'fixed');
    if (!joint?.limit) return;
    const limitDegrees = (joint.limit.upper ?? 0) * 180 / Math.PI;
    const next = timeline.clone();
    next.duration = 2;
    let track = next.getTracksByType('joint').find(item => item.targetId === joint.name);
    if (!track) {
      track = next.addTrack({
        id: `joint-${joint.name}`,
        type: 'joint',
        name: joint.name,
        targetId: joint.name,
        color: '#2563eb',
      });
    }
    track.keyframes = [];
    next.addKeyframe(track.id, 0, 0);
    next.addKeyframe(track.id, 1, limitDegrees);
    next.addKeyframe(track.id, 2, 0);

    // 相机按资产包围盒取景：导出时 frameProvider 优先用时间线里的相机帧
    const cameraTrack = next.getTracksByType('camera')[0];
    const info = getCachedGLTF().info;
    if (cameraTrack && info) {
      const [sx, sy, sz] = info.size;
      const [cx, cy, cz] = info.center;
      const distance = Math.max(sx, sy, sz) * 1.7;
      cameraTrack.keyframes = [];
      next.addKeyframe(cameraTrack.id, 0, {
        position: [cx + distance * 0.5, cy + distance * 0.3, cz + distance * 0.85],
        target: [cx, cy, cz],
        up: [0, 1, 0],
        fov: 40,
      });
    }

    setTimeline(next);
    useAppStore.getState().setCurrentTime(0);
  };

  const handleGLTFFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGltfLoading(true);
    setGltfError(null);
    try {
      const info = await loadAndCacheGLB(file);
      setGLTFModel(info.name);
      syncArticulated();
    } catch (err) {
      console.error('GLTF 加载失败', err);
      setGltfError((err as Error).message);
      clearCachedGLTF();
      setGLTFModel(null);
      setArticulated(null);
    } finally {
      setGltfLoading(false);
    }
  };

  const loadArticulatedSample = async () => {
    setGltfLoading(true);
    setGltfError(null);
    try {
      const info = await loadAndCacheGLBFromUrl('/models/heron-t0059-cabinet.glb', 'heron-t0059-cabinet');
      setGLTFModel(info.name);
      syncArticulated();
    } catch (err) {
      setGltfError((err as Error).message);
      clearCachedGLTF();
      setGLTFModel(null);
      setArticulated(null);
    } finally {
      setGltfLoading(false);
    }
  };

  const removeGLTF = () => {
    clearCachedGLTF();
    setGLTFModel(null);
    setArticulated(null);
    if (gltfFileRef.current) gltfFileRef.current.value = '';
  };

  // ===== Meshy AI 生成模型 =====
  const [meshyPrompt, setMeshyPrompt] = useState('小型桌面机械臂，蓝色金属质感');
  const [meshyArtStyle, setMeshyArtStyle] = useState<'realistic' | 'sculpture'>('realistic');
  const [meshyRunning, setMeshyRunning] = useState(false);
  const [meshyProgress, setMeshyProgress] = useState(0);
  const [meshyMessage, setMeshyMessage] = useState<string | null>(null);
  const [meshyError, setMeshyError] = useState<string | null>(null);

  const handleMeshyGenerate = async () => {
    if (meshyRunning || !meshyPrompt.trim()) return;
    setMeshyRunning(true);
    setMeshyError(null);
    setMeshyProgress(0);
    setMeshyMessage('提交生成任务…');
    try {
      const job = robomoAI.model.textTo3D({ prompt: meshyPrompt, artStyle: meshyArtStyle });
      const offProgress = job.onProgress(p => setMeshyProgress(p));
      const result = await job.wait();
      offProgress();

      setMeshyProgress(100);
      setMeshyMessage(result.isMock
        ? '模拟模型已生成；请打开任务中心显式应用到当前项目。'
        : '模型已入库；请打开任务中心显式应用到当前项目。');
    } catch (err: any) {
      console.error('Meshy 生成失败', err);
      setMeshyError(err?.message ?? '生成失败，请重试');
      setMeshyMessage(null);
    } finally {
      setMeshyRunning(false);
    }
  };

  // ===== 物理校准（Level 4 → 5） =====
  const handleMeasuredCalibrationFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const report = calibratePhysicsFromMeasured(data);
      if (report.fields.length === 0) {
        alert(`校准数据无可识别字段：\n${report.warnings.join('\n')}`);
      }
    } catch (err) {
      alert('实测校准数据解析失败：' + (err as Error).message);
    } finally {
      if (calibrateFileRef.current) calibrateFileRef.current.value = '';
    }
  };

  const downloadCalibrationReport = () => {
    if (!calibrationReport) return;
    const md = calibrationReportToMarkdown(calibrationReport, robot.name);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calibration-report-${robot.name}-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePoseCapture = async () => {
    if (poseActive) {
      stopPoseCapture();
      setPoseActive(false);
      setMocapError(null);
      return;
    }
    setMocapLoading(true);
    setMocapError(null);
    try {
      await initPoseCapture();
      await startPoseCapture((pose: MappedJointAngles | null) => {
        if (pose) {
          const s = useAppStore.getState();
          if (!s.ikMode) {
            const newJS = { ...s.jointState };
            for (const [k, v] of Object.entries(pose)) {
              newJS[k] = v;
            }
            useAppStore.setState({ jointState: newJS });
          }
        }
      });
      setPoseActive(true);
    } catch (err) {
      console.error('动捕启动失败', err);
      setMocapError((err as Error).message);
    } finally {
      setMocapLoading(false);
    }
  };

  const ikTargetNumbers = ikTargetFields.map(value => Number(value));
  const ikTCPNumbers = ikTCPFields.map(value => value.trim() === '' ? 0 : Number(value));
  const ikCoordinatesValid = ikTargetNumbers.every(Number.isFinite) && ikTCPNumbers.every(Number.isFinite);
  const solveIKCoordinates = () => {
    if (!ikCoordinatesValid) return;
    solveIK(ikTargetNumbers as [number, number, number], {
      endLink: ikEndLink.trim() || undefined,
      tcp: ikTCPNumbers as [number, number, number],
    });
  };

  useEffect(() => {
    return () => {
      if (poseActive) stopPoseCapture();
    };
  }, []);

  return (
    <div className={`left-panel glass-panel ${uiMode === 'simple' ? 'simple-mode' : 'pro-mode'}`}>
      {uiMode === 'simple' && (
        <div className="panel-section">
          <div className="section__header">
            <span className="section__icon"><Box size={16} strokeWidth={1.8} /></span>
            <span className="section__title">模型导入</span>
          </div>
          <div className="section__body">
            <div className="hint-text" style={{ marginBottom: 8 }}>
              当前：{robot.name} · {robotMode === 'urdf' ? 'URDF' : '程序化'}
            </div>
            <div className="btn-group-horizontal" style={{ marginBottom: 8 }}>
              <button className="btn btn-sm neu-btn" style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => fileRef.current?.click()}>
                <FolderOpen size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />导入 URDF
              </button>
              <button className="btn btn-sm neu-btn" style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => gltfFileRef.current?.click()} disabled={gltfLoading}>
                {gltfLoading
                  ? <Loader size={14} strokeWidth={1.8} className="spin-icon" style={{ marginRight: 6 }} />
                  : <Box size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />}导入 GLB
              </button>
            </div>
            <button className="btn btn-sm neu-btn" style={{ width: '100%', justifyContent: 'center' }}
              onClick={loadSampleURDF}>
              <Dna size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />载入 URDF 示例
            </button>
            {gltfError && (
              <div className="error-text" style={{ marginTop: 8 }}>
                <AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{gltfError}
              </div>
            )}
          </div>
        </div>
      )}
      <div className={`panel-section ${uiMode === 'simple' ? 'hidden-simple' : ''}`}>
        <div className="section__header" onClick={() => setExp(e => ({...e, model: !e.model}))}>
          <span className="section__icon"><Dna size={16} strokeWidth={1.8} /></span>
          <span className="section__title">模型源</span>
          <span className="section__chevron">{exp.model?'▾':'▸'}</span>
        </div>
        {exp.model && (
          <div className="section__body">
            <div className="btn-group-horizontal" style={{ marginBottom: 10 }}>
              <button className={`btn btn-sm neu-btn ${robotMode==='procedural'?'btn-primary neu-btn-primary':''}`}
                style={{flex:1, justifyContent:'center'}}
                onClick={() => setRobotMode('procedural')}>程序化</button>
              <button className={`btn btn-sm neu-btn ${robotMode==='urdf'?'btn-primary neu-btn-primary':''}`}
                style={{flex:1, justifyContent:'center'}}
                onClick={() => loadSampleURDF()}>URDF 示例</button>
            </div>
            <input ref={fileRef} type="file" accept=".urdf,.xml" style={{display:'none'}} onChange={handleFile} />
            <button className="btn btn-sm neu-btn" style={{width:'100%', justifyContent:'center'}}
              onClick={() => fileRef.current?.click()}>
              <FolderOpen size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />导入 URDF 文件
            </button>
            <div style={{height:8}}/>
            <input ref={gltfFileRef} type="file" accept=".glb,.gltf" style={{display:'none'}} onChange={handleGLTFFile} />
            <button className={`btn btn-sm neu-btn ${gltfModel?'btn-primary neu-btn-primary':''}`} style={{width:'100%', justifyContent:'center'}}
              onClick={() => gltfFileRef.current?.click()}
              disabled={gltfLoading}>
              {gltfLoading ? <><Loader size={14} strokeWidth={1.8} className="spin-icon" style={{ marginRight: 6 }} />加载中...</> :
               gltfModel ? <><Check size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />GLTF 已加载</> :
               <><Box size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />导入 GLB/GLTF 模型</>}
            </button>
            {gltfModel && (
              <button className="btn btn-sm neu-btn" style={{width:'100%', justifyContent:'center', marginTop:4}}
                onClick={removeGLTF}>
                <X size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />移除 GLTF 模型
              </button>
            )}
            {gltfError && (
              <div className="error-text" style={{marginTop:8}}><AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{gltfError}</div>
            )}
            <div className="hint-text" style={{marginTop:8}}>
              支持标准 glTF 2.0 / GLB 格式模型
            </div>
            <button className="btn btn-sm neu-btn" style={{width:'100%', justifyContent:'center', marginTop:6}}
              onClick={loadArticulatedSample} disabled={gltfLoading}>
              <Box size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />载入铰接示例（储物柜）
            </button>

            {articulated && (
              <div style={{marginTop:10}}>
                <div className="section-subtitle" style={{marginBottom:4}}>
                  铰接关节 · {articulated.rig.asset_id}（{articulated.rig.report.movable_joint_count} 可动）
                </div>
                <div className="hint-text" style={{marginBottom:6}}>
                  枢轴/轴向/限位取自资产 extras；{articulated.rig.report.length_unit_inference}
                </div>
                {articulated.rig.joints.filter(joint => joint.type !== 'fixed').map(joint => {
                  const revolute = joint.type === 'revolute' || joint.type === 'continuous';
                  // 时间线统一按“度”存（prismatic 也是），显示时再换回米
                  const degrees = jointState[joint.name] ?? 0;
                  const min = (joint.limit?.lower ?? 0) * 180 / Math.PI;
                  const max = (joint.limit?.upper ?? (revolute ? Math.PI / 2 : 0.1)) * 180 / Math.PI;
                  return (
                    <div key={joint.name} className="joint-row" style={{display:'block', padding:'5px 0'}}>
                      <div style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:6}}>
                        <span className="joint-row__name" title={joint.name}
                          style={{flex:'1 1 auto', minWidth:0, width:'auto', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>
                          {joint.name}
                        </span>
                        <span className="joint-row__value" style={{flex:'0 0 auto', width:'auto'}}>
                          {revolute ? `${degrees.toFixed(1)}°` : `${(degrees * Math.PI / 180).toFixed(3)} m`}
                        </span>
                      </div>
                      <input type="range" className="joint-row__slider"
                        style={{width:'100%', marginTop:4}}
                        min={min} max={max} step={revolute ? 1 : 0.1}
                        value={degrees}
                        onChange={e => setJointValue(joint.name, parseFloat(e.target.value))} />
                    </div>
                  );
                })}
                <div style={{display:'flex', gap:6, marginTop:4}}>
                  <button className="btn btn-sm neu-btn" style={{flex:1, justifyContent:'center'}}
                    onClick={() => {
                      for (const joint of articulated.rig.joints) setJointValue(joint.name, 0);
                    }}>
                    <RotateCcw size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />全部闭合
                  </button>
                  <button className="btn btn-sm neu-btn" style={{flex:1, justifyContent:'center'}}
                    onClick={writeArticulatedDemo}>
                    <Zap size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />开合动画
                  </button>
                </div>
              </div>
            )}

            {/* Meshy AI 生成模型 */}
            <div className="panel-divider" style={{ margin: '12px 0' }} />
            <div className="section-subtitle" style={{ marginBottom: 6 }}>AI 生成模型（Meshy）</div>
            <textarea
              className="input-sm"
              style={{ width: '100%', minHeight: 48, resize: 'vertical', marginBottom: 6 }}
              placeholder="描述要生成的机器人，如：小型桌面机械臂，蓝色金属质感"
              value={meshyPrompt}
              onChange={e => setMeshyPrompt(e.target.value)}
              disabled={meshyRunning}
            />
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <select
                className="input-sm"
                style={{ flex: 1 }}
                value={meshyArtStyle}
                onChange={e => setMeshyArtStyle(e.target.value as 'realistic' | 'sculpture')}
                disabled={meshyRunning}>
                <option value="realistic">写实风格</option>
                <option value="sculpture">雕塑风格</option>
              </select>
              <button
                className="btn btn-sm neu-btn-primary"
                style={{ justifyContent: 'center', minWidth: 88 }}
                onClick={handleMeshyGenerate}
                disabled={meshyRunning || !meshyPrompt.trim()}>
                {meshyRunning ? <><Loader size={14} strokeWidth={1.8} className="spin-icon" style={{ marginRight: 6 }} />生成中…</> : <><Sparkles size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />生成模型</>}
              </button>
            </div>
            {meshyRunning && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ height: 4, borderRadius: 2, background: 'var(--border-color)', overflow: 'hidden' }}>
                  <div style={{
                    height: '100%',
                    width: `${meshyProgress}%`,
                    background: 'linear-gradient(90deg, #6366f1, #a855f7)',
                    transition: 'width 0.3s ease',
                  }} />
                </div>
              </div>
            )}
            {meshyMessage && (
              <div className="hint-text" style={{ marginBottom: 4 }}><Info size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{meshyMessage}</div>
            )}
            {meshyError && (
              <div className="error-text" style={{ marginBottom: 4 }}><AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{meshyError}</div>
            )}
            <div className="hint-text" style={{ fontSize: 10 }}>
              未配置 API Key 时使用内置程序化模拟；结果先进入任务中心，由你显式应用
            </div>
          </div>
        )}
      </div>

      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, physics: !e.physics}))}>
          <span className="section__icon"><Microscope size={16} strokeWidth={1.8} /></span>
          <span className="section__title">物理理解层</span>
          <span
            className="physics-level-badge"
            style={{
              backgroundColor: PHYSICS_LEVELS[physicsIR.level]?.color + '20',
              color: PHYSICS_LEVELS[physicsIR.level]?.color,
              borderColor: PHYSICS_LEVELS[physicsIR.level]?.color,
            }}
          >
            L{physicsIR.level} · {PHYSICS_LEVELS[physicsIR.level]?.shortName}
          </span>
          <span className="section__chevron">{exp.physics?'▾':'▸'}</span>
        </div>
        {exp.physics && (
          <div className="section__body">
            {/* 六级等级条 */}
            <div className="physics-level-ladder">
              {PHYSICS_LEVELS.map((lv, idx) => {
                const reached = idx <= physicsIR.level;
                const isCurrent = idx === physicsIR.level;
                const nextInfo = getNextLevelInfo(physicsIR.level);
                const canAuto = idx === physicsIR.level + 1 && nextInfo.canAutoComplete;
                return (
                  <div
                    key={lv.level}
                    className={`physics-level-item ${reached ? 'reached' : 'locked'} ${isCurrent ? 'current' : ''}`}
                    style={{
                      borderColor: reached ? lv.color : 'var(--border-color)',
                      backgroundColor: isCurrent ? lv.color + '15' : 'transparent',
                    }}
                    title={`Level ${lv.level}: ${lv.name} — ${lv.description}`}
                  >
                    <span
                      className={`physics-level-dot ${isCurrent ? 'pulse-dot' : ''}`}
                      key={isCurrent ? `dot-${levelPulseKey}` : `dot-${lv.level}`}
                      style={{
                        backgroundColor: reached ? lv.color : 'var(--border-color)',
                        boxShadow: isCurrent ? `0 0 0 0 ${lv.color}` : 'none',
                      }}
                    />
                    <span className="physics-level-name">{lv.shortName}</span>
                    {isCurrent && <span className="physics-level-current-mark">◀</span>}
                    {canAuto && <span className="physics-level-up-arrow">↑</span>}
                  </div>
                );
              })}
            </div>

            {/* 当前等级说明 */}
            <div className="physics-level-info" style={{ marginBottom: 12 }}>
              <div className="physics-level-title">
                <strong style={{ color: PHYSICS_LEVELS[physicsIR.level]?.color }}>
                  Level {physicsIR.level}: {PHYSICS_LEVELS[physicsIR.level]?.name}
                </strong>
              </div>
              <div className="hint-text">{PHYSICS_LEVELS[physicsIR.level]?.description}</div>
            </div>

            {/* 一键补全按钮 */}
            {physicsIR.level < 3 && (
              <button
                className="btn btn-sm btn-primary neu-btn-primary"
                style={{ width: '100%', justifyContent: 'center', marginBottom: 12 }}
                onClick={() => runPhysicsCompletion()}
                disabled={physicsCompletionRunning}
              >
                {physicsCompletionRunning ? (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Settings size={14} strokeWidth={1.8} className="spin-icon" />
                    物理补全中... {physicsCompletionProgress}%
                  </span>
                ) : (
                  <><Sparkles size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />一键补全物理属性</>
                )}
              </button>
            )}

            {/* 补全进度步骤 */}
            {physicsCompletionRunning && physicsCompletionSteps.length > 0 && (
              <div className="physics-completion-steps" style={{ marginBottom: 12 }}>
                {physicsCompletionSteps.map((step, i) => (
                  <div key={i} className={`completion-step ${step.status}`}>
                    <span className="completion-step-icon">
                      {step.status === 'done' ? <Check size={12} strokeWidth={1.8} /> : step.status === 'running' ? <Loader size={12} strokeWidth={1.8} className="spin-icon" /> : step.status === 'error' ? <XCircle size={12} strokeWidth={1.8} /> : <SkipForward size={12} strokeWidth={1.8} />}
                    </span>
                    <span className="completion-step-name">{step.name}</span>
                    {step.detail && <span className="completion-step-detail">{step.detail}</span>}
                  </div>
                ))}
              </div>
            )}

            {/* 功能语义推断（Level 3 → 4） */}
            {sceneObjects.length > 0 && physicsIR.level >= 2 && (
              <div style={{ marginBottom: 12 }}>
                <button
                  className="btn btn-sm neu-btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => inferSemanticRoles()}
                  title="基于几何规则与场景上下文识别物体功能角色（工件/工作台/料仓…）"
                >
                  <Target size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />推断功能语义
                </button>
                {semanticInference && (
                  <div className="hint-text" style={{ marginTop: 6, fontSize: 11 }}>
                    已识别 {semanticInference.inferredCount}/{Object.keys(semanticInference.objects).length} 个物体 ·
                    物体总质量 {semanticInference.totalMass.toFixed(2)} kg
                    {semanticInference.newLevel > physicsIR.level - 1 && semanticInference.newLevel >= 4 && ' · 达到语义级 (L4)'}
                  </div>
                )}
              </div>
            )}

            {/* 物理校准（L4 → L5） */}
            <div style={{ marginBottom: 12 }}>
              <div className="section-subtitle" style={{ marginBottom: 8 }}>物理校准（L5）</div>
              {robotMode === 'urdf' && (
                <button
                  className="btn btn-sm neu-btn"
                  style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
                  onClick={() => calibratePhysicsFromURDF()}
                  title="用 URDF 中的 inertial / effort / dynamics 官方数据覆盖估计值"
                >
                  <Ruler size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />从 URDF 官方数据校准
                </button>
              )}
              <input ref={calibrateFileRef} type="file" accept=".json" style={{ display: 'none' }} onChange={handleMeasuredCalibrationFile} />
              <button
                className="btn btn-sm neu-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => calibrateFileRef.current?.click()}
                title="导入实测校准 JSON（robot / links / joints），来源标记为实测，最高可信"
              >
                <BarChart3 size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />导入实测校准数据 (JSON)
              </button>

              {calibrationReport && (
                <div className="glass-inset" style={{ marginTop: 8, padding: 8, borderRadius: 8 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    {calibrationReport.method === 'urdf' ? 'URDF 校准报告' : '实测校准报告'}
                    <span style={{ color: '#22c55e' }}> · 校准后 L{calibrationReport.levelAfter}</span>
                  </div>
                  <div className="hint-text" style={{ fontSize: 11 }}>
                    {calibrationReport.fields.length} 个字段 · 连杆 {calibrationReport.linksCalibrated.length} · 关节 {calibrationReport.jointsCalibrated.length}
                    {calibrationReport.totalMass > 0 && <> · 总质量 {calibrationReport.totalMass.toFixed(2)} kg</>}
                  </div>
                  {calibrationReport.fields.filter(f => f.deviation != null).sort((a, b) => (b.deviation ?? 0) - (a.deviation ?? 0)).slice(0, 3).map(f => (
                    <div key={f.path} className="hint-text" style={{ fontSize: 10, color: '#f97316' }}>
                      {f.path}: {(f.oldValue ?? 0).toPrecision(3)} → {f.newValue.toPrecision(3)} {f.unit}（偏差 {((f.deviation ?? 0) * 100).toFixed(0)}%）
                    </div>
                  ))}
                  {calibrationReport.warnings.map((w, i) => (
                    <div key={i} className="hint-text" style={{ fontSize: 10, color: '#eab308' }}><AlertTriangle size={10} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />{w}</div>
                  ))}
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <button className="btn btn-sm neu-btn" style={{ flex: 1, justifyContent: 'center', fontSize: 11 }} onClick={downloadCalibrationReport}>
                      <Download size={12} strokeWidth={1.8} style={{ marginRight: 4 }} />下载报告
                    </button>
                    <button className="btn btn-sm neu-btn" style={{ justifyContent: 'center', fontSize: 11 }} onClick={clearCalibrationReport}>
                      关闭
                    </button>
                  </div>
                </div>
              )}

              {!calibrationReport && physicsIR.calibration?.calibrated && (
                <div className="hint-text" style={{ fontSize: 11, marginTop: 6 }}>
                  <Check size={11} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />已校准：{physicsIR.calibration.method}
                  {physicsIR.calibration.calibrationDate && <>（{physicsIR.calibration.calibrationDate.slice(0, 10)}）</>}
                </div>
              )}
            </div>

            {/* 子功能开关 */}
            <div className="physics-features">
              <div className="section-subtitle" style={{ marginBottom: 8 }}>物理功能</div>

              <div className={`feature-switch ${physicsIR.level >= 1 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>碰撞检测</span>
                  <span className="feature-badge l1">L1</span>
                </label>
                <input
                  type="checkbox"
                  checked={physicsEnabled && physicsIR.level >= 1}
                  onChange={e => setPhysicsEnabled(e.target.checked)}
                  disabled={physicsIR.level < 1}
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 1 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>显示碰撞体</span>
                  <span className="feature-badge l1">L1</span>
                </label>
                <input
                  type="checkbox"
                  checked={effects.some(e => e.type === 'collision-view' && e.enabled)}
                  disabled={physicsIR.level < 1}
                  onChange={e => {
                    const exists = effects.find(ef => ef.type === 'collision-view');
                    if (e.target.checked) {
                      if (exists) {
                        toggleEffect(exists.id);
                      } else {
                        setEffects([
                          ...effects,
                          { id: 'collision-view-auto', type: 'collision-view', target: 'all-links', startTime: 0, endTime: 999, params: { style: 'wireframe' }, enabled: true },
                        ]);
                      }
                    } else {
                      if (exists) toggleEffect(exists.id);
                    }
                  }}
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 3 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>动力学校验</span>
                  <span className="feature-badge l3">L3</span>
                </label>
                <input
                  type="checkbox"
                  checked={physicsIR.level >= 3}
                  disabled={physicsIR.level < 3}
                  readOnly
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 3 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>力矩热力图</span>
                  <span className="feature-badge l3">L3</span>
                </label>
                <input
                  type="checkbox"
                  checked={effects.some(e => e.type === 'torque-heatmap' && e.enabled)}
                  disabled={physicsIR.level < 3}
                  onChange={e => {
                    const exists = effects.find(ef => ef.type === 'torque-heatmap');
                    if (e.target.checked) {
                      if (exists) {
                        toggleEffect(exists.id);
                      } else {
                        setEffects([
                          ...effects,
                          { id: 'torque-heatmap-auto', type: 'torque-heatmap', target: 'all-joints', startTime: 0, endTime: 999, params: { colormap: 'jet' }, enabled: true },
                        ]);
                      }
                    } else {
                      if (exists) toggleEffect(exists.id);
                    }
                  }}
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 3 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>重心轨迹</span>
                  <span className="feature-badge l3">L3</span>
                </label>
                <input
                  type="checkbox"
                  checked={effects.some(e => e.type === 'com-trail' && e.enabled)}
                  disabled={physicsIR.level < 3}
                  onChange={e => {
                    const exists = effects.find(ef => ef.type === 'com-trail');
                    if (e.target.checked) {
                      if (exists) {
                        toggleEffect(exists.id);
                      } else {
                        setEffects([
                          ...effects,
                          { id: 'com-trail-auto', type: 'com-trail', target: 'center-of-mass', startTime: 0, endTime: 999, params: { fade: true, color: '#a855f7' }, enabled: true },
                        ]);
                      }
                    } else {
                      if (exists) toggleEffect(exists.id);
                    }
                  }}
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 4 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>抓取质量</span>
                  <span className="feature-badge l4">L4</span>
                </label>
                <input
                  type="checkbox"
                  checked={effects.some(e => e.type === 'grasp-quality' && e.enabled)}
                  disabled={physicsIR.level < 4}
                  onChange={e => {
                    const exists = effects.find(ef => ef.type === 'grasp-quality');
                    if (e.target.checked) {
                      if (exists) {
                        toggleEffect(exists.id);
                      } else {
                        setEffects([
                          ...effects,
                          { id: 'grasp-quality-auto', type: 'grasp-quality', target: 'end-effector', startTime: 0, endTime: 999, params: { mode: 'manipulability' }, enabled: true },
                        ]);
                      }
                    } else {
                      if (exists) toggleEffect(exists.id);
                    }
                  }}
                />
              </div>

              <div className={`feature-switch ${physicsIR.level >= 4 ? '' : 'disabled'}`}>
                <label className="switch-label">
                  <span>功能语义</span>
                  <span className="feature-badge l4">L4</span>
                </label>
                <input
                  type="checkbox"
                  checked={physicsIR.level >= 4}
                  disabled={physicsIR.level < 4}
                  readOnly
                />
              </div>
            </div>

            {/* 仿真器选择 */}
            <div style={{ marginTop: 12 }}>
              <div className="section-subtitle" style={{ marginBottom: 8 }}>仿真器</div>
              <select
                className="input-sm"
                style={{ width: '100%' }}
                value={physicsIR.simulator?.engine || 'builtin'}
                onChange={async e => {
                  await switchSimulator(e.target.value as any);
                }}
                disabled={physicsIR.level < 3 || simulatorSwitching}
              >
                <option value="builtin">内置轻量</option>
                <option value="mujoco">MuJoCo (WASM)</option>
                <option value="gazebo">Gazebo (远端)</option>
                <option value="isaac">Isaac Sim (云端)</option>
              </select>
              <div className="hint-text" style={{ marginTop: 4 }}>
                {simulatorSwitching
                  ? '正在切换仿真器…'
                  : physicsIR.level < 3
                    ? '需达到动力学级（Level 3）以上使用'
                    : physicsIR.simulator?.engine === 'builtin'
                      ? '内置碰撞检测，不支持完整动力学'
                      : `使用 ${physicsIR.simulator?.engine} 做精确物理计算`}
              </div>
            </div>

            {/* 来源信息 */}
            {physicsIR.completion?.hasCompleted && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-color)' }}>
                <div className="section-subtitle" style={{ marginBottom: 6 }}>补全信息</div>
                <div className="info-list">
                  <div>
                    方法：<code style={{ fontSize: 11 }}>{physicsIR.completion.method}</code>
                  </div>
                  <div>
                    准确度：<span style={{ color: '#f97316' }}>约 {(physicsIR.completion.estimatedAccuracy * 100).toFixed(0)}%</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    估计值仅供参考，建议导入 URDF 校准
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className={`panel-section ${uiMode === 'simple' ? 'hidden-simple' : ''}`}>
        <div className="section__header" onClick={() => setExp(e => ({...e, ik: !e.ik}))}>
          <span className="section__icon"><Target size={16} strokeWidth={1.8} /></span>
          <span className="section__title">逆运动学 IK</span>
          <span className="section__chevron">{exp.ik?'▾':'▸'}</span>
        </div>
        {exp.ik && (
          <div className="section__body">
            <button className={`btn btn-sm neu-btn ${ikMode?'btn-primary neu-btn-primary':''}`}
              style={{width:'100%', justifyContent:'center'}}
              onClick={() => setIKMode(!ikMode)}>
              {ikMode ? <><Check size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />IK 模式已开启</> : <><Target size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />开启 IK 模式</>}
            </button>
            <div className="hint-text" style={{marginTop:8, lineHeight:1.5}}>
              {ikMode
                ? '点击视口地面参考平面，机械臂将自动移动到目标点'
                : '开启后，可通过点击场景来控制机械臂末端位置'}
            </div>

            {robotMode === 'urdf' && ikMode && (
              <div className="ik-info-box glass-inset">
                <div className="ik-info-title">URDF 坐标目标</div>
                <label style={{display:'block', fontSize:11, marginBottom:4}}>末端连杆（留空自动选择）</label>
                <input className="input-num" aria-label="IK 末端连杆" value={ikEndLink}
                  placeholder="自动选择最深末端" onChange={e => setIkEndLink(e.target.value)}
                  style={{width:'100%', marginBottom:8}} />
                <label style={{display:'block', fontSize:11, marginBottom:4}}>目标 XYZ（显示坐标，米）</label>
                <div style={{display:'flex', gap:6, marginBottom:8}}>
                  {ikTargetFields.map((value, index) => (
                    <input key={index} className="input-num" type="number" step="0.01" required
                      aria-label={`IK 目标 ${['X', 'Y', 'Z'][index]}`} value={value}
                      onChange={e => setIkTargetFields(fields => fields.map((item, i) => i === index ? e.target.value : item))}
                      style={{flex:1, minWidth:0}} />
                  ))}
                </div>
                <label style={{display:'block', fontSize:11, marginBottom:4}}>TCP（末端连杆本地 URDF 坐标，米）</label>
                <div style={{display:'flex', gap:6, marginBottom:8}}>
                  {ikTCPFields.map((value, index) => (
                    <input key={index} className="input-num" type="number" step="0.01"
                      aria-label={`IK TCP ${['X', 'Y', 'Z'][index]}`} value={value}
                      onChange={e => setIkTCPFields(fields => fields.map((item, i) => i === index ? e.target.value : item))}
                      style={{flex:1, minWidth:0}} />
                  ))}
                </div>
                <button className="btn btn-sm neu-btn" style={{width:'100%'}}
                  disabled={!ikCoordinatesValid} onClick={solveIKCoordinates}>求解坐标目标</button>
                {ikError && (
                  <div className="error-text" role="alert" style={{marginTop:8, lineHeight:1.4}}>
                    <AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{ikError}
                  </div>
                )}
              </div>
            )}

            <div className="ik-info-box glass-inset">
              <div className="ik-info-title">算法信息</div>
              <div className="ik-info-row">
                <span>求解算法</span>
                <span className="ik-info-val">{robotMode === 'urdf' ? 'URDF 树 + DLS' : '解析法 + DLS 回退'}</span>
              </div>
              <div className="ik-info-row">
                <span>奇异处理</span>
                <span className="ik-info-val ok">自适应阻尼</span>
              </div>
              <div className="ik-info-row">
                <span>关节限位</span>
                <span className="ik-info-val ok">{robotMode === 'urdf' ? '硬限位夹紧' : '软限位夹紧'}</span>
              </div>
            </div>

            {ikError && robotMode !== 'urdf' && (
              <div className="error-text" role="alert" style={{marginTop:8, lineHeight:1.4}}>
                <AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{ikError}
              </div>
            )}

            {ikMode && (
              <div className="ik-singularity">
                <div className="ik-singularity-label">
                  <span>奇异状态</span>
                  <span className={`singularity-indicator singularity-${ikSingularityLevel}`}>
                    {ikSingularityLevel === 'safe' ? <><CheckCircle size={12} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />安全</> : ikSingularityLevel === 'warning' ? <><AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />接近奇异</> : <><XCircle size={12} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />奇异区</>}
                  </span>
                </div>
                <div className="singularity-bar">
                  <div
                    className={`singularity-fill singularity-fill-${ikSingularityLevel}`}
                    style={{ width: `${ikSingularity * 100}%` }}
                  />
                </div>
                <div className="hint-text" style={{marginTop:4}}>
                  奇异区域关节速度会自动阻尼，保证运动平滑
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className={`panel-section ${uiMode === 'simple' ? 'hidden-simple' : ''}`}>
        <div className="section__header" onClick={() => setExp(e => ({...e, mocap: !e.mocap}))}>
          <span className="section__icon"><Mic size={16} strokeWidth={1.8} /></span>
          <span className="section__title">动作捕捉</span>
          <span className="section__chevron">{exp.mocap?'▾':'▸'}</span>
        </div>
        {exp.mocap && (
          <div className="section__body">
            <button className={`btn btn-sm neu-btn ${poseActive?'btn-primary neu-btn-primary':''}`}
              style={{width:'100%', justifyContent:'center'}}
              onClick={handlePoseCapture}
              disabled={mocapLoading}>
              {mocapLoading ? <><Loader size={14} strokeWidth={1.8} className="spin-icon" style={{ marginRight: 6 }} />加载中...</> :
               poseActive ? <><Square size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />停止动捕</> :
               <><Mic size={14} strokeWidth={1.8} style={{ marginRight: 6 }} />开启动作捕捉</>}
            </button>
            {mocapError && (
              <div className="error-text" style={{marginTop:8, lineHeight:1.4}}>
                <AlertTriangle size={12} strokeWidth={1.8} style={{ marginRight: 4, verticalAlign: 'middle' }} />{mocapError}
              </div>
            )}
            <div className="hint-text" style={{marginTop:8, lineHeight:1.5}}>
              {poseActive
                ? '用你的右臂控制机械臂运动'
                : '开启摄像头，用姿势实时驱动机械臂'}
            </div>
            <div className="info-list" style={{marginTop:8}}>
              <div>• MediaPipe Pose Landmarker</div>
              <div>• 右臂 → 6 轴映射</div>
              <div>• 需要摄像头权限</div>
            </div>
          </div>
        )}
      </div>

      <div className={`panel-section ${uiMode === 'simple' ? 'hidden-simple' : ''}`}>
        <div className="section__header" onClick={() => setExp(e => ({...e, joints: !e.joints}))}>
          <span className="section__icon"><Bot size={16} strokeWidth={1.8} /></span>
          <span className="section__title">关节控制</span>
          <span className="section__chevron">{exp.joints?'▾':'▸'}</span>
        </div>
        {exp.joints && (
          <div className="section__body" style={{maxHeight: '220px', overflowY: 'auto'}}>
            {robot.joints.map(j => {
              const prismatic = j.type === 'prismatic';
              return (
              <div key={j.key} className="joint-row">
                <div className="joint-row__inner">
                  <span className="joint-row__name">{j.name}</span>
                  <span className="joint-row__value">{(jointState[j.key]??0).toFixed(prismatic ? 3 : 1)}{prismatic ? 'm' : '°'}</span>
                </div>
                {j.type === 'continuous' ? (
                  <input
                    type="number"
                    className="joint-row__slider"
                    aria-label={`${j.name} 连续关节位置（度）`}
                    step="0.5"
                    value={jointState[j.key] ?? 0}
                    onChange={e => setJointValue(j.key, parseFloat(e.target.value))}
                  />
                ) : (
                  <input
                    type="range"
                    className="joint-row__slider"
                    min={j.lower}
                    max={j.upper}
                    step={prismatic ? 0.001 : 0.5}
                    value={jointState[j.key] ?? 0}
                    onChange={e => setJointValue(j.key, parseFloat(e.target.value))}
                  />
                )}
              </div>
              );
            })}
            <div style={{height:8}}/>
            <button className="btn btn-sm neu-btn" style={{width:'100%', justifyContent:'center'}} onClick={resetJoints}>
              <RotateCcw size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />复位到零位
            </button>
          </div>
        )}
      </div>

      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, presets: !e.presets}))}>
          <span className="section__icon"><Zap size={16} strokeWidth={1.8} /></span>
          <span className="section__title">快速姿势</span>
          <span className="section__chevron">{exp.presets?'▾':'▸'}</span>
        </div>
        {exp.presets && (
          <div className="section__body">
            <div className="pose-grid">
              {presets.map(p => (
                <button key={p.name} className="pose-btn" onClick={() => {
                  for (const [k,v] of Object.entries(p.vals)) setJointValue(k, Number(v));
                }} title={p.name}>
                  <p.Icon size={20} strokeWidth={1.8} />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
            <div style={{height:10}}/>
            <button className="btn btn-primary btn-sm neu-btn-primary" style={{width:'100%', justifyContent:'center'}} onClick={addKf}>
              <Plus size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />添加关键帧
            </button>
          </div>
        )}
      </div>

      {/* ===== 姿态估计 ===== */}
      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, poseEst: !e.poseEst}))}>
          <span className="section__icon"><Camera size={16} strokeWidth={1.8} /></span>
          <span className="section__title">姿态估计</span>
          <span className="ai-badge" style={{marginLeft:'auto'}}>Beta</span>
          <span className="section__chevron" style={{marginLeft:6}}>{exp.poseEst?'▾':'▸'}</span>
        </div>
        {exp.poseEst && (
          <div className="section__body">
            <div className="hint-text" style={{marginBottom:10, lineHeight:1.6}}>
              上传图片，AI 自动识别姿态并映射到机器人关节角度
            </div>
            <div
              className="pose-dropzone"
              onClick={() => poseInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); }}
              onDrop={e => {
                e.preventDefault();
                const file = e.dataTransfer.files[0];
                if (file && file.type.startsWith('image/')) handlePoseFile(file);
              }}>
              {posePreview ? (
                <img src={posePreview} alt="姿态预览" style={{maxWidth:'100%', maxHeight:120, borderRadius:8}}/>
              ) : (
                <div className="pose-dropzone-content">
                  <div className="pose-dropzone-icon"><Camera size={32} strokeWidth={1.8} /></div>
                  <div className="pose-dropzone-text">点击或拖拽上传图片</div>
                  <div className="pose-dropzone-hint">支持 JPG / PNG</div>
                </div>
              )}
            </div>
            <input
              ref={poseInputRef}
              type="file"
              accept="image/*"
              style={{display:'none'}}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) handlePoseFile(file);
                e.target.value = '';
              }}
            />
            {poseEstimating && (
              <div className="ai-loading" style={{marginTop:10}}>
                <div className="ai-loading-text"><Bot size={14} strokeWidth={1.8} style={{ marginRight: 6, verticalAlign: 'middle' }} />AI 正在分析姿态...</div>
                <div className="ai-loading-bar">
                  <div className="ai-loading-fill"/>
                </div>
              </div>
            )}
            {poseResult && !poseEstimating && (
              <div style={{marginTop:10}}>
                <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8}}>
                  <span className="label-sm">置信度</span>
                  <span className="confidence-value">
                    {(poseResult.confidence * 100).toFixed(0)}%
                  </span>
                </div>
                <button className="btn btn-primary btn-sm neu-btn-primary" style={{width:'100%', justifyContent:'center'}}
                  onClick={applyPoseResult}
                  disabled={!poseResult.success}>
                  <Sparkles size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />应用到机器人
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== 宣发模板 ===== */}
      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, templates: !e.templates}))}>
          <span className="section__icon"><Film size={16} strokeWidth={1.8} /></span>
          <span className="section__title">宣发模板</span>
          <span className="section__chevron">{exp.templates?'▾':'▸'}</span>
        </div>
        {exp.templates && (
          <div className="section__body">
            <div className="template-cat-row" style={{marginBottom:10}}>
              <button
                className={`cat-chip ${templateCat === 'all' ? 'active' : ''}`}
                onClick={() => setTemplateCat('all')}>
                全部
              </button>
              {TEMPLATE_CATEGORIES.map(cat => (
                <button key={cat.id}
                  className={`cat-chip ${templateCat === cat.id ? 'active' : ''}`}
                  onClick={() => setTemplateCat(cat.id)}>
                  {cat.icon} {cat.name}
                </button>
              ))}
              {customTemplates.length > 0 && (
                <button
                  className={`cat-chip ${templateCat === 'custom' ? 'active' : ''}`}
                  onClick={() => setTemplateCat('custom')}>
                  <Save size={10} strokeWidth={1.8} style={{ marginRight: 2, verticalAlign: 'middle' }} />我的
                </button>
              )}
            </div>

            {/* 保存为模板按钮 */}
            <button className="btn btn-sm btn-ghost neu-btn" style={{width:'100%', marginBottom:8, justifyContent:'center'}}
              onClick={() => setShowSaveTemplate(!showSaveTemplate)}>
              <Save size={14} strokeWidth={1.8} style={{ marginRight: 4 }} />保存当前为模板
            </button>

            {/* 保存模板表单 */}
            {showSaveTemplate && (
              <div className="save-template-form glass-inset">
                <div className="label-sm">模板名称</div>
                <input type="text" className="input-sm" placeholder="输入模板名称"
                  value={newTemplateName} onChange={e => setNewTemplateName(e.target.value)} />
                <div className="label-sm">图标</div>
                <div className="emoji-picker" style={{marginBottom:8}}>
                  {TEMPLATE_ICON_OPTIONS.map(({ key, Icon }) => (
                    <button key={key}
                      className={`emoji-btn ${newTemplateIcon === key ? 'active' : ''}`}
                      onClick={() => setNewTemplateIcon(key)}>
                      <Icon size={16} strokeWidth={1.8} />
                    </button>
                  ))}
                </div>
                <div className="label-sm">描述</div>
                <input type="text" className="input-sm" placeholder="简短描述（可选）"
                  value={newTemplateDesc} onChange={e => setNewTemplateDesc(e.target.value)} />
                <div style={{display:'flex', gap:6, marginTop:10}}>
                  <button className="btn btn-sm neu-btn" style={{flex:1, justifyContent:'center'}}
                    onClick={() => setShowSaveTemplate(false)}>
                    取消
                  </button>
                  <button className="btn btn-sm btn-primary neu-btn-primary" style={{flex:1, justifyContent:'center'}}
                    onClick={saveAsTemplate}>
                    保存
                  </button>
                </div>
              </div>
            )}

            <div className="template-list">
              {templateCat === 'custom' ? (
                customTemplates.length === 0 ? (
                  <div className="empty-state">
                    暂无自定义模板<br/>点击上方「保存当前为模板」
                  </div>
                ) : (
                  customTemplates.map(t => {
                    const IconComp = getTemplateIcon(t.icon);
                    return (
                      <div key={t.id} className="tpl-card"
                        onClick={() => applyCustomTemplate(t)}>
                        <div className="tpl-card__icon"><IconComp size={24} strokeWidth={1.8} /></div>
                        <div className="tpl-card__info">
                          <div className="tpl-card__name">{t.name}</div>
                          <div className="tpl-card__desc">{t.description}</div>
                          <div className="tpl-card__meta">
                            <span>{t.duration?.toFixed?.(1) || '?'}s</span>
                            <span>·</span>
                            <span>自定义</span>
                          </div>
                        </div>
                        <button className="template-delete" onClick={(e) => deleteCustomTemplate(e, t.id)}
                          title="删除"><X size={12} strokeWidth={1.8} /></button>
                      </div>
                    );
                  })
                )
              ) : (
                PROMOTIONAL_TEMPLATES
                  .filter(t => templateCat === 'all' || t.category === templateCat)
                  .map(t => {
                    const IconComp = getTemplateIcon(t.icon);
                    return (
                      <div key={t.id} className="tpl-card"
                        onClick={() => applyTemplateToTimeline(t.id)}>
                        <div className="tpl-card__icon"><IconComp size={20} strokeWidth={1.8} /></div>
                      <div className="tpl-card__info">
                        <div className="tpl-card__name">{t.name}</div>
                        <div className="tpl-card__desc">{t.description}</div>
                        <div className="tpl-card__meta">
                          <span>{t.duration}s</span>
                          <span>·</span>
                          <span>{t.effects.filter(e=>e.enabled).length} 个特效</span>
                        </div>
                      </div>
                    </div>
                    );
                  })
              )}
            </div>
          </div>
        )}
      </div>

      {/* ===== 数据特效 ===== */}
      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, effects: !e.effects}))}>
          <span className="section__icon"><Sparkles size={16} strokeWidth={1.8} /></span>
          <span className="section__title">数据特效</span>
          <span className="section__chevron">{exp.effects?'▾':'▸'}</span>
        </div>
        {exp.effects && (
          <div className="section__body">
            {effects.length === 0 ? (
              <div className="empty-state" style={{padding:8}}>
                应用宣发模板可自动添加特效
              </div>
            ) : (
              <div className="effect-list">
                {effects.map(eff => (
                  <div key={eff.id}
                    className={`effect-item glass-card ${eff.enabled ? 'enabled' : ''}`}
                    onClick={() => toggleEffect(eff.id)}>
                    <span className="effect-icon">
                      {eff.type === 'trail' ? <Zap size={14} strokeWidth={1.8} /> :
                       eff.type === 'glow' ? <Sparkles size={14} strokeWidth={1.8} /> :
                       eff.type === 'joint-data' ? <BarChart3 size={14} strokeWidth={1.8} /> :
                       eff.type === 'workspace' ? <Circle size={14} strokeWidth={1.8} /> :
                       eff.type === 'text-overlay' ? <FileEdit size={14} strokeWidth={1.8} /> :
                       eff.type === 'speed-line' ? <Zap size={14} strokeWidth={1.8} /> :
                       <Sparkles size={14} strokeWidth={1.8} />}
                    </span>
                    <span className="effect-name">
                      {eff.type === 'trail' ? '末端轨迹' : eff.type === 'glow' ? '末端发光' : eff.type === 'joint-data' ? '关节数据' : eff.type === 'workspace' ? '工作空间' : eff.type === 'text-overlay' ? '文字叠加' : eff.type === 'speed-line' ? '速度线' : eff.type}
                    </span>
                    <span className={`effect-toggle ${eff.enabled ? 'on' : ''}`}>
                      {eff.enabled ? '●' : '○'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="effect-add-grid" style={{marginTop:10}}>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    { id: 'trail-manual', type: 'trail', target: 'end-effector', startTime: 0, endTime: 999, params: { color: '#8b5cf6', width: 2, fade: true }, enabled: true },
                  ]);
                }}>
                <Zap size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />轨迹线
              </button>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    ...effects,
                    { id: `glow-${Date.now()}`, type: 'glow', target: 'end-effector', startTime: 0, endTime: 999, params: { color: '#f59e0b', intensity: 0.6 }, enabled: true },
                  ]);
                }}>
                <Sparkles size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />发光
              </button>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    ...effects,
                    { id: `ws-${Date.now()}`, type: 'workspace', startTime: 0, endTime: 999, params: { color: '#06b6d4' }, enabled: true },
                  ]);
                }}>
                <Circle size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />工作空间
              </button>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    ...effects,
                    { id: `jd-${Date.now()}`, type: 'joint-data', startTime: 0, endTime: 999, params: {}, enabled: true },
                  ]);
                }}>
                <BarChart3 size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />关节数据
              </button>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    ...effects,
                    { id: `text-${Date.now()}`, type: 'text-overlay', startTime: 0, endTime: 999, params: { title: 'ROBOMO', subtitle: '机器人运动可视化', position: 'center' }, enabled: true },
                  ]);
                }}>
                <FileEdit size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />文字叠加
              </button>
              <button className="btn btn-sm neu-btn effect-add-btn"
                onClick={() => {
                  setEffects([
                    ...effects,
                    { id: `speed-${Date.now()}`, type: 'speed-line', startTime: 0, endTime: 999, params: { density: 'medium' }, enabled: true },
                  ]);
                }}>
                <Zap size={12} strokeWidth={1.8} style={{ marginRight: 2 }} />速度线
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, objects: !e.objects}))}>
          <span className="section__icon"><Package size={16} strokeWidth={1.8} /></span>
          <span className="section__title">场景物体</span>
          <span className="section__chevron">{exp.objects?'▾':'▸'}</span>
        </div>
        {exp.objects && (
          <div className="section__body">
            <div className="object-grid" style={{marginBottom:12}}>
              {[
                { type: 'box', name: '立方体', Icon: Package },
                { type: 'sphere', name: '球体', Icon: Circle },
                { type: 'cylinder', name: '圆柱', Icon: Box },
                { type: 'plane', name: '平面', Icon: Square },
                { type: 'cone', name: '圆锥', Icon: Triangle },
                { type: 'torus', name: '圆环', Icon: Circle },
              ].map(item => (
                <button key={item.type} className="btn btn-sm neu-btn object-add-btn"
                  onClick={() => addSceneObject(item.type as any)}>
                  <item.Icon size={18} strokeWidth={1.8} />
                  <span style={{fontSize:10}}>{item.name}</span>
                </button>
              ))}
            </div>
            {sceneObjects.length > 0 && (
              <div className="scene-object-list">
                {sceneObjects.map(obj => {
                  const role = getObjectRole(obj.id);
                  const meta = ROLE_META[role];
                  return (
                    <div key={obj.id}
                      className={`scene-object-item glass-card ${selectedSceneObjectId === obj.id ? 'selected' : ''}`}
                      onClick={() => selectSceneObject(obj.id)}
                      title={role !== 'unknown' ? `功能角色：${meta.label}` : '未识别功能角色'}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span style={{ fontSize: 12 }}>{meta.icon}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{obj.name}</span>
                      </span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ fontSize: 10, color: meta.color }}>{meta.label}</span>
                        <button className="icon-btn-sm"
                          onClick={(e) => { e.stopPropagation(); removeSceneObject(obj.id); }}
                          title="删除"><X size={12} strokeWidth={1.8} /></button>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {sceneObjects.length === 0 && (
              <div className="empty-state" style={{padding:8}}>
                暂无场景物体
              </div>
            )}
            {selectedObject && (
              <div className="panel-divider" style={{margin:'12px 0'}}/>
            )}
            {selectedObject && (
              <div>
                <div className="label-sm">选中物体</div>
                <div style={{marginBottom:10, fontSize:12, fontWeight:600, color:'var(--text-primary)'}}>
                  {selectedObject.name}
                </div>
                <div style={{marginBottom:10}}>
                  <div className="label-sm">功能角色（Level 4 语义）</div>
                  <select
                    className="input-sm"
                    style={{ width: '100%' }}
                    value={getObjectRole(selectedObject.id)}
                    onChange={e => setObjectRole(selectedObject.id, e.target.value as FunctionalRole)}>
                    {(Object.keys(ROLE_META) as FunctionalRole[]).map(role => (
                      <option key={role} value={role}>
                        {ROLE_META[role].icon} {ROLE_META[role].label}{role !== 'unknown' ? '' : '（待识别）'}
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const objPhys = physicsIR.objects?.[selectedObject.id];
                    if (!objPhys?.functional) return null;
                    return (
                      <div className="hint-text" style={{ marginTop: 4, fontSize: 11 }}>
                        来源：{objPhys.functional.role.source === 'manual'
                          ? '手动标注'
                          : `规则推断（置信度 ${((objPhys.functional.confidence ?? 0) * 100).toFixed(0)}%）`}
                        {objPhys.mass && (
                          <> · 质量 {objPhys.mass.value.toFixed(2)} kg</>
                        )}
                      </div>
                    );
                  })()}
                  {semanticInference?.objects[selectedObject.id]?.reasons?.length && (
                    <div className="hint-text" style={{ marginTop: 2, fontSize: 10, opacity: 0.8 }}>
                      {semanticInference.objects[selectedObject.id].reasons.join('；')}
                    </div>
                  )}
                </div>
                <div style={{marginBottom:10}}>
                  <div className="label-sm">颜色</div>
                  <div className="color-picker">
                    {['#6b7280','#ef4444','#f59e0b','#10b981','#3b82f6','#8b5cf6','#ec4899','#ffffff'].map(color => (
                      <button key={color}
                        className={`color-swatch ${selectedObject.material.color === color ? 'active' : ''}`}
                        style={{background: color}}
                        onClick={() => updateSceneObject(selectedObject.id, { material: { ...selectedObject.material, color } })}
                        title={color}
                      />
                    ))}
                  </div>
                </div>
                <div style={{marginBottom:10}}>
                  <div className="label-sm">粗糙度: {selectedObject.material.roughness.toFixed(2)}</div>
                  <input type="range" min="0" max="1" step="0.05"
                    value={selectedObject.material.roughness}
                    onChange={(e) => updateSceneObject(selectedObject.id, { material: { ...selectedObject.material, roughness: parseFloat(e.target.value) } })}
                    style={{width:'100%'}}
                  />
                </div>
                <div style={{marginBottom:10}}>
                  <div className="label-sm">金属度: {selectedObject.material.metalness.toFixed(2)}</div>
                  <input type="range" min="0" max="1" step="0.05"
                    value={selectedObject.material.metalness}
                    onChange={(e) => updateSceneObject(selectedObject.id, { material: { ...selectedObject.material, metalness: parseFloat(e.target.value) } })}
                    style={{width:'100%'}}
                  />
                </div>
                <div>
                  <div className="label-sm">位置</div>
                  <div className="position-inputs">
                    <input type="number" step="0.1" className="input-sm"
                      value={selectedObject.position[0].toFixed(2)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!isNaN(val)) updateSceneObject(selectedObject.id, { position: [val, selectedObject.position[1], selectedObject.position[2]] });
                      }}
                      style={{textAlign:'center'}} title="X" />
                    <input type="number" step="0.1" className="input-sm"
                      value={selectedObject.position[1].toFixed(2)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!isNaN(val)) updateSceneObject(selectedObject.id, { position: [selectedObject.position[0], val, selectedObject.position[2]] });
                      }}
                      style={{textAlign:'center'}} title="Y" />
                    <input type="number" step="0.1" className="input-sm"
                      value={selectedObject.position[2].toFixed(2)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!isNaN(val)) updateSceneObject(selectedObject.id, { position: [selectedObject.position[0], selectedObject.position[1], val] });
                      }}
                      style={{textAlign:'center'}} title="Z" />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="section">
        <div className="section__header" onClick={() => setExp(e => ({...e, env: !e.env}))}>
          <span className="section__icon"><Palette size={16} strokeWidth={1.8} /></span>
          <span className="section__title">环境风格</span>
          <span className="section__chevron">{exp.env?'▾':'▸'}</span>
        </div>
        {exp.env && (
          <div className="section__body">
            <div className="env-grid">
              {[
                { id: 'studio', name: '工作室', Icon: Lightbulb },
                { id: 'tech-blue', name: '科技蓝', Icon: Circle },
                { id: 'industrial', name: '工业橙', Icon: Circle },
                { id: 'neon-purple', name: '霓虹紫', Icon: Circle },
                { id: 'minimal-white', name: '简约白', Icon: Circle },
                { id: 'sunset', name: '日落金', Icon: Circle },
              ].map(p => (
                <div key={p.id}
                  className={`env-swatch ${environmentPreset === p.id ? 'env-swatch--active' : ''}`}
                  onClick={() => setEnvironmentPreset(p.id)}
                  title={p.name}>
                  <div className="env-swatch__dot"><p.Icon size={24} strokeWidth={1.8} /></div>
                  <div className="env-swatch__name">{p.name}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className={`panel-section ${uiMode === 'simple' ? 'hidden-simple' : ''}`} style={{flex:1, overflowY:'auto'}}>
        <div className="section__header" onClick={() => setExp(e => ({...e, info: !e.info}))}>
          <span className="section__icon"><Info size={16} strokeWidth={1.8} /></span>
          <span className="section__title">模型信息</span>
          <span className="section__chevron">{exp.info?'▾':'▸'}</span>
        </div>
        {exp.info && (
          <div className="section__body">
            <div className="info-grid">
              <div className="info-row">
                <span className="info-label">名称</span>
                <span className="info-value">{robot.name}</span>
              </div>
              <div className="info-row">
                <span className="info-label">类型</span>
                <span className="info-value">{robot.type === 'urdf' ? 'URDF 导入' : robot.type}</span>
              </div>
              <div className="info-row">
                <span className="info-label">关节数</span>
                <span className="info-value mono">{robot.joints.length}</span>
              </div>
            </div>
            <div className="hint-text" style={{marginTop:8}}>
              {robotMode === 'urdf' ? '由 URDF 文件解析生成' : '示例模型 · 程序化生成'}
            </div>
            {kbMatch && (
              <div className="glass-inset" style={{ marginTop: 8, padding: 8, borderRadius: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 2 }}>
                  🏷️ 识别到官方机型：{kbMatch.brand} {kbMatch.model}
                  <span style={{ color: '#22c55e' }}> · 置信 {Math.round(kbMatch.confidence * 100)}%</span>
                </div>
                <div className="hint-text" style={{ fontSize: 11 }}>
                  知识库已填充 {kbMatch.appliedFields} 个物理字段（官方参数先验，不覆盖 URDF/实测数据）
                </div>
                {!physicsIR.calibration?.calibrated && (
                  <button
                    className="btn btn-sm neu-btn"
                    style={{ marginTop: 6, justifyContent: 'center', fontSize: 11, width: '100%' }}
                    onClick={() => calibratePhysicsFromKnowledgeBase()}
                    title="将官方数据手册参数采纳为校准源，解锁 Level 5（工程可信）"
                  >
                    ✅ 采纳为校准源（L5）· 官方数据手册
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
