import {
  ModelTaskLedger,
  TaskLedgerError,
  canonicalJson,
  sha256Json,
  type TaskArtifact,
  type TaskRecord,
} from './task-ledger';

export const QA_EVIDENCE_SCHEMA = 'robomo.model-task-qa-evidence/1.0';

export interface QAIssueSnapshot {
  id: string;
  type: string;
  severity: 'pass' | 'warning' | 'error' | 'skipped';
  joint?: string;
  object?: string;
  time?: number;
  timeRange?: [number, number];
  message: string;
  detail?: string;
  value?: number;
  limit?: number;
}

export interface QAReportSnapshot {
  duration: number;
  generatedAt: number;
  overall: string;
  issues: QAIssueSnapshot[];
}

export interface QASceneSnapshot {
  projectId: string;
  revision: number;
  assetId: string;
  assetSha256: string;
  durationSeconds: number;
  fps: number;
  frameCount: number;
  joints: string[];
}

export interface QAEvidence {
  schema: typeof QA_EVIDENCE_SCHEMA;
  id: string;
  taskId: string;
  taskRevision: number;
  requestSha256: string;
  recordSha256: string;
  operationId: string;
  provider: { name: string; model: string; version: string };
  scene: {
    projectId: string;
    revision: number;
    assetId: string;
    assetSha256: string;
    snapshotSha256: string;
    durationSeconds: number;
    fps: number;
    frameCount: number;
  };
  navigation: {
    available: true;
    frameIndex: number;
    timeSeconds: number;
    endFrameIndex?: number;
    jointId?: string;
    objectId?: string;
  };
  issue: QAIssueSnapshot;
  reportSha256: string;
  inputs: Array<{ id: string; role: string; sha256: string; uri?: string }>;
  artifacts: Array<{
    id: string;
    kind: string;
    mediaType: string;
    sha256: string;
    byteLength: number;
  }>;
  generatedAt: number;
  visualOnly: true;
  engineeringValidation: false;
}

export interface QAEvidenceStore {
  getEvidence(id: string): Promise<QAEvidence | undefined>;
  listEvidence(): Promise<QAEvidence[]>;
  saveEvidence(expectedRevision: number, evidence: QAEvidence): Promise<boolean>;
}

export function cloneQAEvidence(evidence: QAEvidence): QAEvidence {
  return structuredClone(evidence);
}

function field(value: unknown, label: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TaskLedgerError('invalid-qa', `${label} 无效`);
  }
  return value;
}

function validateScene(scene: QASceneSnapshot, task: TaskRecord): void {
  field(scene.projectId, 'QA 项目 ID');
  field(scene.assetId, 'QA 场景资产 ID');
  if (!/^[a-f\d]{64}$/.test(scene.assetSha256 ?? '')) throw new TaskLedgerError('invalid-qa', 'QA 场景资产哈希无效');
  if (scene.projectId !== task.scene.projectId || scene.revision !== task.scene.revision
      || scene.assetId !== task.scene.assetId || scene.assetSha256 !== task.scene.assetSha256) {
    throw new TaskLedgerError('scene-version-mismatch', 'QA 场景版本与模型输入不一致');
  }
  if (!Number.isFinite(scene.durationSeconds) || scene.durationSeconds <= 0
      || !Number.isFinite(scene.fps) || scene.fps <= 0 || scene.fps > 240
      || !Number.isSafeInteger(scene.frameCount) || scene.frameCount < 2) {
    throw new TaskLedgerError('invalid-qa', 'QA 时间轴参数无效');
  }
  const expectedLastTime = (scene.frameCount - 1) / scene.fps;
  if (Math.abs(expectedLastTime - scene.durationSeconds) > 1e-6 * Math.max(1, scene.durationSeconds)) {
    throw new TaskLedgerError('invalid-qa', 'QA 帧数与时长/FPS 不一致');
  }
  if (!Array.isArray(scene.joints)) throw new TaskLedgerError('invalid-qa', 'QA 关节清单无效');
  const joints = new Set<string>();
  for (const joint of scene.joints) {
    field(joint, 'QA 关节 ID');
    if (joints.has(joint)) throw new TaskLedgerError('invalid-qa', 'QA 关节 ID 重复');
    joints.add(joint);
  }
}

function validateIssue(issue: QAIssueSnapshot): void {
  field(issue.id, 'QA 问题 ID');
  field(issue.type, 'QA 问题类型');
  field(issue.message, 'QA 问题消息', 2048);
  if (!['pass', 'warning', 'error', 'skipped'].includes(issue.severity)) {
    throw new TaskLedgerError('invalid-qa', 'QA 严重级别无效');
  }
  if (issue.joint !== undefined) field(issue.joint, 'QA 关节 ID');
  if (issue.object !== undefined) field(issue.object, 'QA 对象 ID');
  for (const value of [issue.time, issue.value, issue.limit]) {
    if (value !== undefined && !Number.isFinite(value)) throw new TaskLedgerError('invalid-qa', 'QA 数值非有限');
  }
  if (issue.time !== undefined && issue.time < 0) throw new TaskLedgerError('invalid-qa', 'QA 时间无效');
  if (issue.timeRange !== undefined) {
    if (!Array.isArray(issue.timeRange) || issue.timeRange.length !== 2
        || !issue.timeRange.every(Number.isFinite) || issue.timeRange[0] < 0
        || issue.timeRange[1] < issue.timeRange[0]) {
      throw new TaskLedgerError('invalid-qa', 'QA 时间区间无效');
    }
  }
}

function frameAt(time: number, fps: number, frameCount: number, label: string): number {
  const frame = Math.round(time * fps);
  if (frame < 0 || frame >= frameCount) throw new TaskLedgerError('qa-frame-out-of-range', `${label} 超出时间轴帧范围`);
  return frame;
}

export async function createQAEvidence(
  ledger: ModelTaskLedger,
  input: {
    id: string;
    taskId: string;
    report: QAReportSnapshot;
    issueId: string;
    scene: QASceneSnapshot;
    generatedAt?: number;
  },
): Promise<QAEvidence> {
  field(input.id, 'QA 证据 ID');
  const task = await ledger.getTask(input.taskId);
  if (task.status !== 'succeeded') throw new TaskLedgerError('task-not-succeeded', '只有成功且产物齐备的任务可生成 QA 证据');
  if (!task.operationId || !task.providerTerminal) throw new TaskLedgerError('invalid-task', '成功任务缺 operation 或终态绑定');
  validateScene(input.scene, task);
  if (!input.report || !Array.isArray(input.report.issues)
      || !Number.isFinite(input.report.duration) || input.report.duration <= 0
      || !Number.isSafeInteger(input.report.generatedAt)) {
    throw new TaskLedgerError('invalid-qa', 'QA 报告无效');
  }
  if (Math.abs(input.report.duration - input.scene.durationSeconds) > 1e-6 * Math.max(1, input.scene.durationSeconds)) {
    throw new TaskLedgerError('invalid-qa', 'QA 报告时长与场景不一致');
  }
  const issueIds = new Set<string>();
  for (const issue of input.report.issues) {
    validateIssue(issue);
    if (issueIds.has(issue.id)) throw new TaskLedgerError('invalid-qa', 'QA 问题 ID 重复');
    issueIds.add(issue.id);
  }
  const issue = input.report.issues.find(item => item.id === input.issueId);
  if (!issue) throw new TaskLedgerError('not-found', 'QA 问题不存在');
  if (issue.joint && !input.scene.joints.includes(issue.joint)) {
    throw new TaskLedgerError('joint-version-mismatch', 'QA 关节不属于当前场景版本');
  }
  const startTime = issue.time ?? issue.timeRange?.[0];
  if (startTime === undefined) throw new TaskLedgerError('qa-no-time-anchor', 'QA 问题没有时间锚点，不能声明可跳转');
  if (startTime < 0 || startTime > input.scene.durationSeconds) {
    throw new TaskLedgerError('qa-frame-out-of-range', 'QA 问题时间超出时间轴');
  }
  if (issue.timeRange && issue.timeRange[1] > input.scene.durationSeconds) {
    throw new TaskLedgerError('qa-frame-out-of-range', 'QA 问题区间超出时间轴');
  }
  if (issue.time !== undefined && issue.timeRange && (issue.time < issue.timeRange[0] || issue.time > issue.timeRange[1])) {
    throw new TaskLedgerError('invalid-qa', 'QA 单点时间不在问题区间内');
  }
  const frameIndex = frameAt(startTime, input.scene.fps, input.scene.frameCount, 'QA 起始时间');
  const endFrameIndex = issue.timeRange === undefined
    ? undefined
    : frameAt(issue.timeRange[1], input.scene.fps, input.scene.frameCount, 'QA 结束时间');
  if (endFrameIndex !== undefined && endFrameIndex < frameIndex) {
    throw new TaskLedgerError('invalid-qa', 'QA 区间末帧早于起始帧');
  }
  const artifacts: TaskArtifact[] = [];
  for (const artifactId of task.artifactIds) {
    const artifact = await ledger.getArtifact(artifactId);
    if (artifact.taskId !== task.id || artifact.status !== 'verified') {
      throw new TaskLedgerError('artifact-not-verified', 'QA 证据引用未验证产物');
    }
    artifacts.push(artifact);
  }
  for (const expected of task.expectedArtifacts.filter(item => item.required)) {
    const artifact = artifacts.find(item => item.id === expected.id);
    if (!artifact || artifact.kind !== expected.kind || artifact.mediaType !== expected.mediaType
        || (expected.sha256 !== undefined && expected.sha256 !== artifact.sha256)) {
      throw new TaskLedgerError('artifact-contract-mismatch', 'QA 产物与任务声明不一致');
    }
  }
  const reportSha256 = await sha256Json(input.report);
  const snapshotSha256 = await sha256Json(input.scene);
  const evidence: QAEvidence = {
    schema: QA_EVIDENCE_SCHEMA,
    id: input.id,
    taskId: task.id,
    taskRevision: task.revision,
    requestSha256: task.requestSha256,
    recordSha256: '',
    operationId: task.operationId,
    provider: structuredClone(task.provider),
    scene: {
      projectId: task.scene.projectId,
      revision: task.scene.revision,
      assetId: task.scene.assetId,
      assetSha256: task.scene.assetSha256,
      snapshotSha256,
      durationSeconds: input.scene.durationSeconds,
      fps: input.scene.fps,
      frameCount: input.scene.frameCount,
    },
    navigation: {
      available: true,
      frameIndex,
      timeSeconds: frameIndex / input.scene.fps,
      ...(endFrameIndex === undefined ? {} : { endFrameIndex }),
      ...(issue.joint === undefined ? {} : { jointId: issue.joint }),
      ...(issue.object === undefined ? {} : { objectId: issue.object }),
    },
    issue: structuredClone(issue),
    reportSha256,
    inputs: task.inputs.map(asset => structuredClone(asset)),
    artifacts: artifacts.map(artifact => ({
      id: artifact.id,
      kind: artifact.kind,
      mediaType: artifact.mediaType,
      sha256: artifact.sha256,
      byteLength: artifact.byteLength,
    })),
    generatedAt: input.generatedAt ?? Date.now(),
    visualOnly: true,
    engineeringValidation: false,
  };
  const { recordSha256: _recordSha256, ...payload } = evidence;
  evidence.recordSha256 = await sha256Json(payload);
  validateQAEvidence(evidence);
  return evidence;
}

export function validateQAEvidence(evidence: QAEvidence): void {
  if (!evidence || evidence.schema !== QA_EVIDENCE_SCHEMA
      || !evidence.operationId || !evidence.navigation?.available || evidence.visualOnly !== true
      || evidence.engineeringValidation !== false) {
    throw new TaskLedgerError('invalid-qa-record', 'QA 证据记录无效');
  }
  field(evidence.id, 'QA 证据 ID');
  field(evidence.taskId, 'QA 任务 ID');
  field(evidence.operationId, 'QA operation ID');
  if (!/^[a-f\d]{64}$/.test(evidence.requestSha256 ?? '')
      || !/^[a-f\d]{64}$/.test(evidence.recordSha256 ?? '')
      || !/^[a-f\d]{64}$/.test(evidence.reportSha256 ?? '')
      || !/^[a-f\d]{64}$/.test(evidence.scene?.snapshotSha256 ?? '')) {
    throw new TaskLedgerError('invalid-qa-record', 'QA 证据哈希无效');
  }
  if (!Number.isSafeInteger(evidence.taskRevision) || evidence.taskRevision < 1
      || !Number.isSafeInteger(evidence.generatedAt)
      || !Number.isSafeInteger(evidence.navigation.frameIndex)
      || evidence.navigation.frameIndex < 0
      || evidence.navigation.frameIndex >= evidence.scene.frameCount) {
    throw new TaskLedgerError('invalid-qa-record', 'QA 证据版本或帧无效');
  }
  canonicalJson(evidence);
}

export async function validateQAEvidenceForStorage(evidence: QAEvidence): Promise<void> {
  validateQAEvidence(evidence);
  const { recordSha256, ...payload } = evidence;
  delete (payload as QAEvidence & { revision?: number }).revision;
  if (await sha256Json(payload) !== recordSha256) {
    throw new TaskLedgerError('invalid-qa-record', 'QA 证据记录摘要与内容不符');
  }
}

export class InMemoryQAEvidenceStore implements QAEvidenceStore {
  private records = new Map<string, { revision: number; evidence: QAEvidence }>();

  async getEvidence(id: string): Promise<QAEvidence | undefined> {
    const record = this.records.get(id);
    if (!record) return undefined;
    await validateQAEvidenceForStorage(record.evidence);
    return cloneQAEvidence(record.evidence);
  }

  async listEvidence(): Promise<QAEvidence[]> {
    const records = [...this.records.values()];
    for (const record of records) await validateQAEvidenceForStorage(record.evidence);
    return records.map(record => cloneQAEvidence(record.evidence));
  }

  async saveEvidence(expectedRevision: number, evidence: QAEvidence): Promise<boolean> {
    const snapshot = cloneQAEvidence(evidence);
    await validateQAEvidenceForStorage(snapshot);
    const existing = this.records.get(snapshot.id);
    if ((existing?.revision ?? 0) !== expectedRevision) return false;
    this.records.set(snapshot.id, { revision: expectedRevision + 1, evidence: snapshot });
    return true;
  }
}
