import type { URDFRobot } from './urdf-loader';
import { ROOM_INTERACTION_SCHEMA, type RoomInteractionInput } from './room-interaction';

function cabinetURDF(): URDFRobot {
  return {
    name: 'synthetic_cabinet',
    rootLink: 'cabinet',
    materials: new Map(),
    links: new Map([
      ['cabinet', { name: 'cabinet', visuals: [], collisions: [] }],
      ['door', { name: 'door', visuals: [], collisions: [] }],
    ]),
    joints: new Map([
      ['door_hinge', {
        name: 'door_hinge',
        type: 'revolute',
        parent: 'cabinet',
        child: 'door',
        origin: { xyz: [0.38, -0.31, 0.5], rpy: [0, 0, 0] },
        axis: [0, 0, 1],
        limit: { lower: 0, upper: Math.PI / 2 },
      }],
    ]),
  };
}

function robotURDF(): URDFRobot {
  return {
    name: 'synthetic_two_link_arm',
    rootLink: 'base_link',
    materials: new Map(),
    links: new Map([
      ['base_link', { name: 'base_link', visuals: [], collisions: [] }],
      ['upper_arm_link', { name: 'upper_arm_link', visuals: [], collisions: [] }],
      ['forearm_link', { name: 'forearm_link', visuals: [], collisions: [] }],
    ]),
    joints: new Map([
      ['shoulder_joint', {
        name: 'shoulder_joint',
        type: 'revolute',
        parent: 'base_link',
        child: 'upper_arm_link',
        origin: { xyz: [0, 0, 0.25], rpy: [0, 0, 0] },
        axis: [0, 1, 0],
        limit: { lower: -1.4, upper: 1.4 },
      }],
      ['elbow_joint', {
        name: 'elbow_joint',
        type: 'revolute',
        parent: 'upper_arm_link',
        child: 'forearm_link',
        origin: { xyz: [0, 0, 0.75], rpy: [0, 0, 0] },
        axis: [0, 1, 0],
        limit: { lower: -1.6, upper: 1.6 },
      }],
    ]),
  };
}

function baseScenario(): RoomInteractionInput {
  return {
    schema: ROOM_INTERACTION_SCHEMA,
    scenarioId: 'normal',
    room: { min: [-2, 0, -1], max: [2.5, 2.5, 3] },
    supports: [{ id: 'floor', bounds: { min: [-2, -0.2, -1], max: [2.5, 0, 3] } }],
    assets: [{
      id: 'synthetic-cabinet-v1',
      urdf: cabinetURDF(),
      fixedProxy: { link: 'cabinet', bounds: { min: [-0.4, -0.25, 0], max: [0.4, 0.25, 1] } },
    }],
    instances: [
      { id: 'cabinet-target', assetId: 'synthetic-cabinet-v1', supportId: 'floor', position: [0, 0, 0], yaw: 0 },
      { id: 'cabinet-passive', assetId: 'synthetic-cabinet-v1', supportId: 'floor', position: [1.4, 0, 0], yaw: 0 },
    ],
    obstacles: [],
    robot: {
      id: 'synthetic-arm-v1',
      urdf: robotURDF(),
      basePosition: [0.06, 0, 1.3],
      approachStart: [0.06, 0, 1.9],
      baseYaw: Math.PI / 2,
      footprintHalfExtents: [0.24, 0.125, 0.24],
      initialJointPositions: { shoulder_joint: 0, elbow_joint: 0 },
      endLink: 'forearm_link',
      tcp: [0, 0, 0.64],
    },
    operation: {
      id: 'open-target-door',
      instanceId: 'cabinet-target',
      jointName: 'door_hinge',
      movingProxy: { link: 'door', bounds: { min: [-0.36, -0.08, -0.4], max: [0, 0.02, 0.4] } },
      graspPointLocal: [-0.32, -0.06, 0.1],
      initialValue: 0,
      finalValue: Math.PI / 2,
    },
    options: { samples: 65, clearance: 0.03 },
  };
}

export function createRoomInteractionFixtures(): RoomInteractionInput[] {
  const normal = baseScenario();
  const doorBlocked = baseScenario();
  doorBlocked.scenarioId = 'door-blocked';
  doorBlocked.obstacles = [{
    id: 'door-stop',
    bounds: { min: [0.38, 0, 0.56], max: [0.5, 1, 0.72] },
  }];

  const approachBlocked = baseScenario();
  approachBlocked.scenarioId = 'approach-blocked';
  approachBlocked.obstacles = [{
    id: 'route-barrier',
    bounds: { min: [-0.09, 0, 1.5], max: [0.21, 0.25, 1.7] },
  }];

  const baseRelocated = baseScenario();
  baseRelocated.scenarioId = 'base-relocated-reachable';
  baseRelocated.robot.basePosition = [0.9, 0, 0.9];
  baseRelocated.robot.approachStart = [0.9, 0, 1.7];
  baseRelocated.robot.baseYaw = Math.atan2(0.53, -0.84);

  const baseTooFar = baseScenario();
  baseTooFar.scenarioId = 'base-relocated-unreachable';
  baseTooFar.robot.basePosition = [1.9, 0, 0.9];
  baseTooFar.robot.approachStart = [1.9, 0, 1.7];
  baseTooFar.robot.baseYaw = Math.atan2(0.53, -1.84);

  return [normal, doorBlocked, approachBlocked, baseRelocated, baseTooFar];
}

export function cloneRoomInteractionInput(input: RoomInteractionInput): RoomInteractionInput {
  return structuredClone(input);
}
