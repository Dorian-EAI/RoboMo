// MediaPipe 姿势捕捉 → 机械臂关节映射
// tasks-vision 体积大（~1MB min），按需动态导入：仅在用户开启动作捕捉时加载
import type { PoseLandmarker } from '@mediapipe/tasks-vision';

export interface PoseResult {
  landmarks: Array<{ x: number; y: number; z: number; visibility?: number }>;
  timestamp: number;
}

export interface MappedJointAngles {
  joint_1: number; // 腰转
  joint_2: number; // 肩
  joint_3: number; // 肘
  joint_4: number; // 腕1
  joint_5: number; // 腕2
  joint_6: number; // 法兰
}

let landmarker: PoseLandmarker | null = null;
let videoEl: HTMLVideoElement | null = null;
let stream: MediaStream | null = null;
let isRunning = false;
let onPoseCallback: ((pose: MappedJointAngles | null) => void) | null = null;
let rafId: number = 0;

/**
 * 初始化 MediaPipe Pose Landmarker
 */
export async function initPoseCapture(): Promise<void> {
  if (landmarker) return;

  const { FilesetResolver, PoseLandmarker: PL } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
  );

  landmarker = await PL.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

/**
 * 启动摄像头并开始姿势捕捉
 */
export async function startPoseCapture(
  callback: (pose: MappedJointAngles | null) => void
): Promise<HTMLVideoElement> {
  if (!landmarker) await initPoseCapture();

  onPoseCallback = callback;

  // 获取摄像头
  stream = await navigator.mediaDevices.getUserMedia({
    video: { width: 640, height: 480, facingMode: 'user' },
    audio: false,
  });

  videoEl = document.createElement('video');
  videoEl.srcObject = stream;
  videoEl.style.display = 'none';
  videoEl.setAttribute('playsinline', 'true');
  document.body.appendChild(videoEl);

  await new Promise<void>((resolve) => {
    videoEl!.onloadedmetadata = () => {
      videoEl!.play();
      resolve();
    };
  });

  isRunning = true;
  detectLoop();

  return videoEl;
}

/**
 * 停止姿势捕捉
 */
export function stopPoseCapture(): void {
  isRunning = false;
  if (rafId) cancelAnimationFrame(rafId);
  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  if (videoEl) {
    videoEl.remove();
    videoEl = null;
  }
  onPoseCallback = null;
}

/**
 * 检测循环
 */
function detectLoop() {
  if (!isRunning || !landmarker || !videoEl) return;

  if (videoEl.readyState >= 2) {
    const startTimeMs = performance.now();
    const result = landmarker.detectForVideo(videoEl, startTimeMs);

    if (result.landmarks && result.landmarks.length > 0) {
      const mapped = mapPoseToRobot(result.landmarks[0]);
      onPoseCallback?.(mapped);
    } else {
      onPoseCallback?.(null);
    }
  }

  rafId = requestAnimationFrame(detectLoop);
}

/**
 * 将人体姿势关键点映射到机械臂关节角度
 * 使用右臂控制机械臂
 * 关键点索引：
 *   11: 左肩, 12: 右肩, 13: 左肘, 14: 右肘
 *   15: 左腕, 16: 右腕, 23: 左髋, 24: 右髋
 */
function mapPoseToRobot(landmarks: Array<{ x: number; y: number; z: number; visibility?: number }>): MappedJointAngles | null {
  // 检查关键点可见性
  const rightShoulder = landmarks[12];
  const rightElbow = landmarks[14];
  const rightWrist = landmarks[16];

  if (!rightShoulder || !rightElbow || !rightWrist) return null;
  if ((rightShoulder.visibility ?? 0) < 0.3) return null;
  if ((rightElbow.visibility ?? 0) < 0.3) return null;
  if ((rightWrist.visibility ?? 0) < 0.3) return null;

  // MediaPipe 坐标：x=0~1 (左→右), y=0~1 (上→下), z=相对深度
  // 镜像翻转（因为用户面对摄像头）
  const shoulder = { x: 1 - rightShoulder.x, y: rightShoulder.y, z: -rightShoulder.z };
  const elbow = { x: 1 - rightElbow.x, y: rightElbow.y, z: -rightElbow.z };
  const wrist = { x: 1 - rightWrist.x, y: rightWrist.y, z: -rightWrist.z };

  // 计算向量
  const upperArm = {
    x: elbow.x - shoulder.x,
    y: elbow.y - shoulder.y,
    z: elbow.z - shoulder.z,
  };
  const forearm = {
    x: wrist.x - elbow.x,
    y: wrist.y - elbow.y,
    z: wrist.z - elbow.z,
  };

  // J1: 腰转 - 根据肩膀与身体中线的偏移估算
  // 简化：用手腕的 x 位置来控制旋转
  const j1 = (wrist.x - 0.5) * 180; // -90 ~ 90 度
  const clampedJ1 = Math.max(-170, Math.min(170, j1));

  // J2: 肩 - 大臂相对于竖直方向的角度
  // 在 y-z 平面计算（侧面视角）
  const upperArmLen = Math.sqrt(upperArm.y ** 2 + upperArm.z ** 2 + upperArm.x ** 2);
  if (upperArmLen < 0.01) return null;

  // 大臂抬起角度（0 = 下垂，90 = 水平）
  const shoulderElev = Math.asin(-upperArm.y / upperArmLen) * 180 / Math.PI;
  // 映射到机械臂 J2（零位时手臂向上，负值为向前弯曲）
  const j2 = -(shoulderElev - 90); // 90度抬起 → J2=0, 下垂 → J2=-90
  const clampedJ2 = Math.max(-120, Math.min(120, j2));

  // J3: 肘 - 大臂和小臂的夹角
  const dot = upperArm.x * forearm.x + upperArm.y * forearm.y + upperArm.z * forearm.z;
  const forearmLen = Math.sqrt(forearm.x ** 2 + forearm.y ** 2 + forearm.z ** 2);
  if (forearmLen < 0.01) return null;

  const cosAngle = dot / (upperArmLen * forearmLen);
  const angle = Math.acos(Math.max(-1, Math.min(1, cosAngle))) * 180 / Math.PI;
  // 映射到 J3（0 = 伸直，正值 = 弯曲）
  const j3 = 180 - angle;
  const clampedJ3 = Math.max(-150, Math.min(150, j3));

  // J4, J5, J6: 腕部 - 简化处理，用手腕的方向
  const j4 = 0; // 腕旋转
  const j5 = 0; // 腕弯曲
  const j6 = 0; // 法兰

  return {
    joint_1: clampedJ1,
    joint_2: clampedJ2,
    joint_3: clampedJ3,
    joint_4: j4,
    joint_5: j5,
    joint_6: j6,
  };
}

/**
 * 获取视频元素（用于预览）
 */
export function getPoseVideoElement(): HTMLVideoElement | null {
  return videoEl;
}

/**
 * 检查是否正在运行
 */
export function isPoseCaptureRunning(): boolean {
  return isRunning;
}
