export const MUJOCO_TRACE_SCHEMA = 'robomo.simulator.mujoco-trace/1.0';

export type MuJoCoTraceNumber = number | 'NaN' | 'Infinity' | '-Infinity';
export type MuJoCoTraceJointType = 'free' | 'ball' | 'slide' | 'hinge';
export type MuJoCoTraceStatus = 'recording' | 'completed' | 'failed';

export interface MuJoCoTraceJoint {
  name: string;
  type: MuJoCoTraceJointType;
  qpos: MuJoCoTraceNumber[];
  qvel: MuJoCoTraceNumber[];
  limit?: [MuJoCoTraceNumber, MuJoCoTraceNumber];
  target?: MuJoCoTraceNumber;
  control?: MuJoCoTraceNumber;
  appliedForce: MuJoCoTraceNumber[];
}

export interface MuJoCoTraceContact {
  geomA: string;
  geomB: string;
  bodyA: string;
  bodyB: string;
  position: [MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber];
  normal: [MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber];
  frame: [MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber, MuJoCoTraceNumber];
  distance: MuJoCoTraceNumber;
  penetration: MuJoCoTraceNumber;
  normalForce?: MuJoCoTraceNumber;
}

export interface MuJoCoTraceStep {
  index: number;
  dtSeconds: number;
  timeSeconds: number;
  simulationTimeSeconds: number;
  joints: MuJoCoTraceJoint[];
  contacts: MuJoCoTraceContact[];
}

export interface MuJoCoTraceFailureFrame {
  reason: string;
  details?: Record<string, string | number | boolean | null>;
  stepIndex: number;
  timeSeconds: number;
  simulationTimeSeconds: number;
  qpos: MuJoCoTraceNumber[];
  qvel: MuJoCoTraceNumber[];
  joints: MuJoCoTraceJoint[];
  contacts: MuJoCoTraceContact[];
}

export interface MuJoCoTrace {
  schema: typeof MUJOCO_TRACE_SCHEMA;
  engine: string;
  model: string;
  coordinateSystem: 'mujoco-z-up';
  timestepSeconds: number;
  status: MuJoCoTraceStatus;
  steps: MuJoCoTraceStep[];
  failureFrames: MuJoCoTraceFailureFrame[];
}

export interface MuJoCoTraceMetadata {
  engine: string;
  model: string;
}

export class MuJoCoTraceRecorder {
  private readonly _trace: MuJoCoTrace;

  constructor(timestepSeconds: number, metadata: MuJoCoTraceMetadata) {
    this._trace = {
      schema: MUJOCO_TRACE_SCHEMA,
      engine: metadata.engine,
      model: metadata.model,
      coordinateSystem: 'mujoco-z-up',
      timestepSeconds,
      status: 'recording',
      steps: [],
      failureFrames: [],
    };
  }

  record(step: MuJoCoTraceStep): void {
    if (this._trace.status !== 'recording') return;
    this._trace.steps.push(step);
  }

  captureFailure(frame: Omit<MuJoCoTraceFailureFrame, 'stepIndex' | 'timeSeconds' | 'simulationTimeSeconds'>, stepIndex: number, timeSeconds: number, simulationTimeSeconds: number): void {
    if (this._trace.status !== 'recording') return;
    this._trace.failureFrames.push({ ...frame, stepIndex, timeSeconds, simulationTimeSeconds });
  }

  fail(reason: string, frame: Omit<MuJoCoTraceFailureFrame, 'reason' | 'stepIndex' | 'timeSeconds' | 'simulationTimeSeconds'>, stepIndex: number, timeSeconds: number, simulationTimeSeconds: number): void {
    if (this._trace.status !== 'recording') return;
    this.captureFailure({ reason, ...frame }, stepIndex, timeSeconds, simulationTimeSeconds);
    this._trace.status = 'failed';
  }

  finish(): MuJoCoTrace {
    if (this._trace.status === 'recording') this._trace.status = 'completed';
    return this._trace;
  }
}
