// ===== RoboMo ROS1 Bag I/O =====
// ROS1 bag v2.0 二进制格式读写（不压缩 chunk），纯前端可运行
// 消息类型：sensor_msgs/JointState（关节角一律弧度，RoboMo 内部为度，导入导出时换算）

import type { RobotTimeline } from './robot-timeline';

// ===== 二进制辅助 =====

const enc = new TextEncoder();
const dec = new TextDecoder();

function u8(v: number): Uint8Array { const b = new Uint8Array(1); b[0] = v; return b; }
function u32(v: number): Uint8Array { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; }
function u64(v: number): Uint8Array {
  const b = new Uint8Array(8); const dv = new DataView(b.buffer);
  dv.setUint32(0, v >>> 0, true);
  dv.setUint32(4, Math.floor(v / 0x100000000), true);
  return b;
}
function f64(v: number): Uint8Array { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return b; }
function rosString(s: string): Uint8Array {
  const body = enc.encode(s);
  const out = new Uint8Array(4 + body.length);
  out.set(u32(body.length), 0);
  out.set(body, 4);
  return out;
}

/** 单个 header 字段：u32(len) + "name=value"（数值字段 value 为原始小端字节） */
function headerField(name: string, value: Uint8Array | string): Uint8Array {
  const valBytes = typeof value === 'string' ? enc.encode(value) : value;
  const eq = enc.encode('=');
  const nameBytes = enc.encode(name);
  const body = new Uint8Array(nameBytes.length + eq.length + valBytes.length);
  body.set(nameBytes, 0);
  body.set(eq, nameBytes.length);
  body.set(valBytes, nameBytes.length + eq.length);
  const out = new Uint8Array(4 + body.length);
  out.set(u32(body.length), 0);
  out.set(body, 4);
  return out;
}

function packHeader(fields: Array<[string, Uint8Array | string]>): Uint8Array {
  const parts = fields.map(([n, v]) => headerField(n, v));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(4 + total);
  out.set(u32(total), 0);
  let off = 4;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function record(header: Uint8Array, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + header.length + 4 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, header.length, true);
  out.set(header, 4);
  dv.setUint32(4 + header.length, data.length, true);
  out.set(data, 8 + header.length);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function secondsToStamp(t: number): { sec: number; nsec: number } {
  const sec = Math.floor(t);
  const nsec = Math.round((t - sec) * 1e9);
  return nsec >= 1e9 ? { sec: sec + 1, nsec: 0 } : { sec, nsec };
}

// ===== sensor_msgs/JointState 序列化 =====

// sensor_msgs/JointState 官方 md5（genpy 生成的 _md5sum；已按 genmsg 算法本地复算验证：
// Header md5 替换进 stripped 定义文本后 md5 = 此值）
export const JOINT_STATE_MD5 = '3066dcd76a6cfaef579bd0f34173e9fd';
export const JOINT_STATE_TYPE = 'sensor_msgs/JointState';
export const JOINT_STATE_DEFINITION = [
  'std_msgs/Header header',
  'string[] name',
  'float64[] position',
  'float64[] velocity',
  'float64[] effort',
  '='.repeat(80),
  'MSG: std_msgs/Header',
  'uint32 seq',
  'time stamp',
  'string frame_id',
].join('\n');

export interface SerializedJointState {
  t: number;                 // 秒（bag 内为相对时间，可非负）
  names: string[];
  position: number[];        // 弧度
  velocity: number[];        // 弧度/s（可空）
}

/** 序列化 sensor_msgs/JointState 消息体（不含 bag 包装） */
export function serializeJointState(msg: SerializedJointState): Uint8Array {
  const { sec, nsec } = secondsToStamp(msg.t);
  const parts: Uint8Array[] = [
    u32(0),            // seq
    u32(sec), u32(nsec),
    rosString('robomo'), // frame_id
    u32(msg.names.length),
  ];
  for (const n of msg.names) parts.push(rosString(n));
  parts.push(u32(msg.position.length));
  for (const v of msg.position) parts.push(f64(v));
  parts.push(u32(msg.velocity.length));
  for (const v of msg.velocity) parts.push(f64(v));
  parts.push(u32(0)); // effort 空
  return concat(parts);
}

/** 反序列化 JointState（从 MessageData 载荷） */
export function deserializeJointState(buf: Uint8Array, off = 0): SerializedJointState {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = off;
  p += 4;                              // seq
  const sec = dv.getUint32(p, true); p += 4;
  const nsec = dv.getUint32(p, true); p += 4;
  const t = sec + nsec / 1e9;
  const fidLen = dv.getUint32(p, true); p += 4 + fidLen; // frame_id
  const readStrArr = (): string[] => {
    const n = dv.getUint32(p, true); p += 4;
    const arr: string[] = [];
    for (let i = 0; i < n; i++) { const l = dv.getUint32(p, true); p += 4; arr.push(dec.decode(buf.subarray(p, p + l))); p += l; }
    return arr;
  };
  const readF64Arr = (): number[] => {
    const n = dv.getUint32(p, true); p += 4;
    const arr: number[] = [];
    for (let i = 0; i < n; i++) { arr.push(dv.getFloat64(p, true)); p += 8; }
    return arr;
  };
  const names = readStrArr();
  const position = readF64Arr();
  const velocity = readF64Arr();
  return { t, names, position, velocity };
}

// ===== Bag 写入 =====

export interface BagTopicInput {
  topic: string;
  messages: Array<{ t: number; data: Uint8Array }>;
  type: string;
  md5: string;
  messageDefinition: string;
}

/**
 * 写 ROS1 bag v2.0（单 chunk、compression=none）。
 * 布局：magic → BagHeader(op=3) → Chunk(op=5) → ConnectionIndex(op=4)×N → ChunkInfo(op=6) → BagEnd(op=1)
 */
export function writeRosbag(topics: BagTopicInput[]): Uint8Array {
  const magic = enc.encode('#ROSBAG V2.0\n');
  const connCount = topics.length;
  const chunkCount = 1;

  // 1) Bag header（index_pos 先占位，组装完再回填）
  const bagHeaderHeader = packHeader([
    ['op', u8(3)],
    ['index_pos', u64(0)], // 回填
    ['conn_count', u32(connCount)],
    ['chunk_count', u32(chunkCount)],
  ]);
  const bagHeaderRecord = record(bagHeaderHeader, new Uint8Array(0));
  // Bug#9 修复：index_pos 值的绝对偏移 = magic + 记录len前缀(4) + op字段(4+1)
  //   + index_pos 字段len前缀(4) + 字段名"index_pos="(10)。原实现把「记录内相对偏移」
  //   误当绝对偏移且漏了字段名长度，回填写进了记录长度前缀，整个文件结构被砸坏。
  // 精确偏移 = magic(13) + 记录len前缀(4) + packHeader块len前缀(4)
  //   + op字段(4+len + 4+"op=\x03") + index_pos字段len前缀(4) + 字段名(10)
  const indexPosValueOffset = 13 + 4 + 4 + 8 + 4 + 'index_pos='.length; // = 43

  // 2) Chunk 数据：Connection 记录 + MessageData 记录
  const chunkParts: Uint8Array[] = [];
  const connRecords: Uint8Array[] = [];
  const msgRecords: Uint8Array[][] = [];
  const msgOffsets: number[][] = []; // 每连接每消息在 chunk data 内的 offset

  topics.forEach((topic, conn) => {
    const connRec = record(
      packHeader([['op', u8(7)], ['conn', u32(conn)], ['topic', topic.topic]]),
      packHeader([
        ['type', topic.type],
        ['md5sum', topic.md5],
        ['message_definition', topic.messageDefinition],
      ]),
    );
    connRecords.push(connRec);
    msgRecords.push([]);
    msgOffsets.push([]);
  });

  // 先放全部 Connection 记录，再放 MessageData（offset 从 chunk data 起点算）
  let cursor = connRecords.reduce((a, r) => a + r.length, 0);
  topics.forEach((topic, conn) => {
    for (const m of topic.messages) {
      const { sec, nsec } = secondsToStamp(m.t);
      const rec = record(
        packHeader([['op', u8(2)], ['conn', u32(conn)], ['time', concat([u32(sec), u32(nsec)])]]),
        m.data,
      );
      msgOffsets[conn].push(cursor);
      msgRecords[conn].push(rec);
      cursor += rec.length;
    }
  });

  for (const r of connRecords) chunkParts.push(r);
  for (const list of msgRecords) for (const r of list) chunkParts.push(r);
  const chunkData = concat(chunkParts);

  const chunkRecord = record(
    packHeader([['op', u8(5)], ['compression', 'none'], ['size', u64(chunkData.length)]]),
    chunkData,
  );

  // 3) ConnectionIndex 记录（op=4, ver=1）
  const indexRecords = topics.map((topic, conn) => {
    const entries = concat(topic.messages.map((m, mi) => {
      const { sec, nsec } = secondsToStamp(m.t);
      return concat([u32(sec), u32(nsec), u32(msgOffsets[conn][mi])]);
    }));
    return record(
      packHeader([['op', u8(4)], ['conn', u32(conn)], ['topic', topic.topic], ['ver', u32(1)], ['count', u32(topic.messages.length)]]),
      entries,
    );
  });

  // 4) ChunkInfo 记录（op=6, ver=1）：chunk 位置 + 起止时间 + 各连接消息数
  let minSec = Infinity, maxSec = -Infinity;
  for (const topic of topics) for (const m of topic.messages) {
    if (m.t < minSec) minSec = m.t;
    if (m.t > maxSec) maxSec = m.t;
  }
  if (!isFinite(minSec)) { minSec = 0; maxSec = 0; }
  const s0 = secondsToStamp(minSec), s1 = secondsToStamp(maxSec);
  const chunkInfoData = concat(topics.map((_, conn) => concat([u32(conn), u32(topics[conn].messages.length)])));
  const chunkInfoRecord = record(
    packHeader([
      ['op', u8(6)], ['ver', u32(1)],
      ['chunk_pos', u64(magic.length + bagHeaderRecord.length)],
      ['start_time', concat([u32(s0.sec), u32(s0.nsec)])],
      ['end_time', concat([u32(s1.sec), u32(s1.nsec)])],
      ['count', u32(topics.reduce((a, t) => a + t.messages.length, 0))],
    ]),
    chunkInfoData,
  );

  const bagEndRecord = record(packHeader([['op', u8(1)]]), new Uint8Array(0));

  // index_pos = 第一个 ConnectionIndex 记录的位置
  const indexPos = magic.length + bagHeaderRecord.length + chunkRecord.length;

  const out = concat([
    magic, bagHeaderRecord, chunkRecord, ...indexRecords, chunkInfoRecord, bagEndRecord,
  ]);
  // 回填 index_pos
  new DataView(out.buffer).setBigUint64(indexPosValueOffset, BigInt(indexPos), true);
  return out;
}

// ===== Bag 读取 =====

export interface ParsedBagMessage {
  topic: string;
  t: number;
  data: Uint8Array;
}

export interface ParsedBag {
  connections: Array<{ topic: string; type: string; md5: string }>;
  messages: ParsedBagMessage[];
  duration: number; // 秒
}

function readHeaderFields(buf: Uint8Array, start: number, end: number): Map<string, Uint8Array> {
  const fields = new Map<string, Uint8Array>();
  let p = start;
  while (p < end) {
    const len = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(p, true);
    p += 4;
    const body = buf.subarray(p, p + len);
    p += len;
    const eq = body.indexOf(enc.encode('=')[0]);
    fields.set(dec.decode(body.subarray(0, eq)), body.subarray(eq + 1));
  }
  return fields;
}

function numField(fields: Map<string, Uint8Array>, name: string, size: number): number {
  const v = fields.get(name);
  if (!v) throw new Error(`bag header 缺少字段 ${name}`);
  const dv = new DataView(v.buffer, v.byteOffset, v.byteLength);
  return size === 8 ? Number(dv.getBigUint64(0, true)) : dv.getUint32(0, true);
}

/**
 * 解析 ROS1 bag（支持 compression=none；bzip2/lz4 抛出明确错误）。
 * 自描述顺序遍历：BagHeader → Chunk → ConnectionIndex → ChunkInfo → BagEnd
 */
export function parseRosbag(buf: Uint8Array): ParsedBag {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;

  const magic = dec.decode(buf.subarray(0, 13));
  if (magic !== '#ROSBAG V2.0\n') throw new Error('不是 ROS1 bag 文件（magic 不匹配）');
  p = 13;

  const connections: ParsedBag['connections'] = [];
  const connByIndex = new Map<number, { topic: string }>();
  const messages: ParsedBagMessage[] = [];
  let maxT = 0;
  let sawChunk = false;

  while (p < buf.byteLength) {
    const headerLen = dv.getUint32(p, true); p += 4;
    const headerEnd = p + headerLen;
    // packHeader 输出自带 4 字节「字段总长」前缀，字段从 p+4 开始
    const fields = readHeaderFields(buf, p + 4, headerEnd);
    p = headerEnd;
    const dataLen = dv.getUint32(p, true); p += 4;
    const dataStart = p;
    const dataEnd = p + dataLen;

    const op = fields.get('op')?.[0];
    if (op === 3) { p = dataEnd; continue; }          // BagHeader
    if (op === 5) {                                    // Chunk
      sawChunk = true;
      const compression = dec.decode(fields.get('compression')!);
      if (compression !== 'none') throw new Error(`暂不支持 ${compression} 压缩的 bag（请用 rosbag reindex/压缩为 none）`);
      // 顺序扫描 chunk 内部记录
      let q = dataStart;
      while (q < dataEnd) {
        const qhLen = dv.getUint32(q, true); q += 4;
        // 同上：跳过 4 字节字段总长前缀
        const qFields = readHeaderFields(buf, q + 4, q + qhLen);
        q += qhLen;
        const qdLen = dv.getUint32(q, true); q += 4;
        const qOp = qFields.get('op')?.[0];
        if (qOp === 7) { // Connection：登记类型（连接的 data 里是 type/md5sum）
          const conn = numField(qFields, 'conn', 4);
          const topic = dec.decode(qFields.get('topic')!);
          // Connection 的 data 同样是 packHeader 块（自带 4B 总长前缀）
          const connData = readHeaderFields(buf, q + 4, q + qdLen);
          connByIndex.set(conn, { topic });
          connections.push({
            topic,
            type: dec.decode(connData.get('type') ?? new Uint8Array(0)),
            md5: dec.decode(connData.get('md5sum') ?? new Uint8Array(0)),
          });
        } else if (qOp === 2) { // MessageData（time 在 header 字段：8 字节 sec+nsec）
          const conn = numField(qFields, 'conn', 4);
          const timeField = qFields.get('time')!;
          const tSec = dv.getUint32(timeField.byteOffset, true);
          const tNsec = dv.getUint32(timeField.byteOffset + 4, true);
          const t = tSec + tNsec / 1e9;
          const info = connByIndex.get(conn);
          const data = buf.slice(q, q + qdLen);
          messages.push({ topic: info?.topic ?? '', t, data });
          if (t > maxT) maxT = t;
        }
        q += qdLen;
      }
      p = dataEnd;
      continue;
    }
    // op=4 ConnectionIndex / op=6 ChunkInfo / op=1 BagEnd：跳过数据即可
    if (op === 1) break;
    p = dataEnd;
  }

  void sawChunk;
  return { connections, messages, duration: maxT };
}

// ===== RoboMo 时间线 ↔ bag 转换 =====

export interface BagExportOptions {
  timeline: RobotTimeline;
  topic?: string;
  fps?: number;
  /** 度→弧度换算（RoboMo 关节为度） */
}

/** 时间线 → JointState 消息序列（速度用有限差分，弧度） */
export function timelineToJointStateMessages(
  timeline: RobotTimeline,
  opts: { fps?: number } = {},
): SerializedJointState[] {
  const fps = opts.fps ?? timeline.fps ?? 30;
  const jointTracks = timeline.getTracksByType('joint');
  const names = jointTracks.map(t => t.targetId);
  const frames: SerializedJointState[] = [];
  const total = Math.max(1, Math.round(timeline.duration * fps));
  let prev: number[] | null = null;
  for (let i = 0; i <= total; i++) {
    const t = i / fps;
    const state = timeline.getJointStateAtTime(t);
    const pos = names.map(n => ((state as Record<string, number>)[n] ?? 0) * Math.PI / 180); // deg→rad
    const vel = prev ? pos.map((v, k) => (v - prev![k]) * fps) : names.map(() => 0);
    frames.push({ t, names, position: pos, velocity: vel });
    prev = pos;
  }
  return frames;
}

/** JointState 消息序列 → 时间线关键帧（弧度→度），供 applyMotionTemplate 直接消费 */
export function jointStateMessagesToKeyframes(
  messages: Array<{ t: number; names: string[]; position: number[] }>,
): Array<{ time: number; jointState: Record<string, number> }> {
  return messages.map(m => {
    const jointState: Record<string, number> = {};
    m.names.forEach((n, i) => {
      jointState[n] = (m.position[i] ?? 0) * 180 / Math.PI; // rad→deg
    });
    return { time: m.t, jointState };
  });
}

/** 导出时间线为 ROS1 bag 文件（浏览器下载） */
export function downloadJointStateBag(timeline: RobotTimeline, topic = '/robomo/joint_states'): void {
  const frames = timelineToJointStateMessages(timeline);
  const bag = writeRosbag([{
    topic,
    messages: frames.map(f => ({ t: f.t, data: serializeJointState(f) })),
    type: JOINT_STATE_TYPE,
    md5: JOINT_STATE_MD5,
    messageDefinition: JOINT_STATE_DEFINITION,
  }]);
  const blob = new Blob([bag.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'robomo_trajectory.bag';
  a.click();
  URL.revokeObjectURL(url);
}
