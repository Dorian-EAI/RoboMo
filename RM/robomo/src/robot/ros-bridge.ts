/**
 * ros-bridge.ts — rosbridge v2 (JSON over WebSocket) 客户端骨架
 *
 * 对接 rosbridge_suite（ros2 run rosbridge_server rosbridge_websocket）。
 * 浏览器直连 ws://<ros-host>:9090 即可 advertise/publish/subscribe，
 * 无需 roslibjs 依赖。接口分层策略里「有 API 走 API」的第一优先通道。
 */

/** 可注入的 WebSocket 最小接口（测试用假 socket 替换） */
export interface BridgeSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  readyState: number;
}

export type SocketFactory = (url: string) => BridgeSocket;

const defaultSocketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as BridgeSocket;

interface BridgeCallbacks {
  onStatus?: (status: 'connecting' | 'open' | 'closed' | 'error') => void;
}

export class RosBridgeClient {
  private socket: BridgeSocket | null = null;
  private subscribed = new Map<string, (msg: unknown) => void>();
  private advertised = new Set<string>();

  constructor(
    private url: string,
    private socketFactory: SocketFactory = defaultSocketFactory,
    private cb: BridgeCallbacks = {},
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.cb.onStatus?.('connecting');
      const socket = this.socketFactory(this.url);
      this.socket = socket;
      socket.onopen = () => {
        this.cb.onStatus?.('open');
        // 重连后恢复 advertise/subscribe 状态
        for (const [topic, handler] of this.subscribed) this.sendSubscribe(topic, handler);
        resolve();
      };
      socket.onmessage = (ev) => this.handleMessage(ev.data);
      socket.onclose = () => {
        this.advertised.clear();
        this.cb.onStatus?.('closed');
      };
      socket.onerror = () => {
        this.cb.onStatus?.('error');
        reject(new Error(`rosbridge 连接失败：${this.url}`));
      };
    });
  }

  disconnect() {
    this.socket?.close();
    this.socket = null;
    this.advertised.clear();
    this.subscribed.clear();
  }

  private handleMessage(data: string) {
    try {
      const msg = JSON.parse(data) as { op?: string; topic?: string; msg?: unknown };
      if (msg.op === 'publish' && msg.topic) {
        this.subscribed.get(msg.topic)?.(msg.msg);
      }
    } catch {
      /* 非 JSON 帧忽略 */
    }
  }

  private sendRaw(obj: unknown): boolean {
    if (!this.socket || this.socket.readyState !== 1) return false;
    this.socket.send(JSON.stringify(obj));
    return true;
  }

  /** 声明发布者（topic 类型如 sensor_msgs/msg/JointState） */
  advertise(topic: string, type: string): boolean {
    if (this.advertised.has(topic)) return true;
    const ok = this.sendRaw({ op: 'advertise', id: `adv:${topic}`, topic, type });
    if (ok) this.advertised.add(topic);
    return ok;
  }

  publish(topic: string, msg: unknown): boolean {
    if (!this.advertised.has(topic)) return false;
    return this.sendRaw({ op: 'publish', id: `pub:${topic}:${Date.now()}`, topic, msg });
  }

  private sendSubscribe(topic: string, handler: (msg: unknown) => void) {
    this.sendRaw({ op: 'subscribe', id: `sub:${topic}`, topic, type: 'sensor_msgs/msg/JointState' });
    this.subscribed.set(topic, handler);
  }

  subscribe(topic: string, handler: (msg: unknown) => void): boolean {
    if (this.subscribed.has(topic)) return false;
    this.sendSubscribe(topic, handler);
    return this.connected;
  }

  unsubscribe(topic: string) {
    this.sendRaw({ op: 'unsubscribe', id: `unsub:${topic}`, topic });
    this.subscribed.delete(topic);
  }

  /** 发布单帧 JointState（角度 ° → 弧度） */
  publishJointState(topic: string, names: string[], positionsDeg: number[], stamp?: { sec: number; nsec: number }) {
    this.advertise(topic, 'sensor_msgs/msg/JointState');
    this.publish(topic, {
      header: { stamp: stamp ?? { sec: Math.floor(Date.now() / 1000), nsec: 0 }, frame_id: 'robomo' },
      name: names,
      position: positionsDeg.map(d => (d * Math.PI) / 180),
      velocity: [],
      effort: [],
    });
  }

  get connected() {
    return this.socket?.readyState === 1;
  }
}

/** rosbridge 对接说明（随远程接入包导出） */
export function buildRosBridgeReadme(modelName: string, jointKeys: string[]): string {
  return `# RoboMo ↔ ROS rosbridge 对接（接口分层：API 优先）

## 1. 启动 rosbridge
\`\`\`bash
sudo apt install ros-${'$'}ROS_DISTRO-rosbridge-suite
ros2 run rosbridge_server rosbridge_websocket   # 默认 ws://0.0.0.0:9090
\`\`\`

## 2. 浏览器端（RoboMo 内置客户端）
\`\`\`ts
import { RosBridgeClient } from './robot/ros-bridge';
const ros = new RosBridgeClient('ws://localhost:9090');
await ros.connect();
// 实时发布关节角（度 → rosbridge 自动转 ROS 消息，position 为弧度）
ros.publishJointState('/${modelName}/joint_states', ${JSON.stringify(jointKeys)}, [0, 30, -15, 0, 0, 0]);
// 订阅外部指令
ros.subscribe('/${modelName}/cmd', (msg) => { /* 映射为 RemoteCommand */ });
\`\`\`

## 3. 命令语义
所有远程通道（rosbridge / MCP）共用 \`remote-ops.ts\` 的 RemoteCommand：
get_state / set_joint / add_keyframe / delete_keyframe / set_duration /
clear_track / sample / check_limits。角度单位统一为度，限位自动收窄。

## 4. 与 Gazebo 联动
先用「Gazebo 仿真包」导出 world（ros_gz_bridge 已配置），再：
\`\`\`bash
gz topic -l                          # 查看 /<model>/<joint>/cmd 话题
ros2 topic echo /<model>/joint_state # 实测关节角（配合仿真验证包比对）
\`\`\`
`;
}
