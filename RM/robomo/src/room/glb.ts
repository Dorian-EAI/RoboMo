export interface ParsedGLB {
  gltf: Record<string, unknown>;
  binaryByteLength: number;
}

function fail(message: string): never {
  throw new Error(message);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateJson(value: unknown, depth = 0): void {
  if (depth > 128) fail('GLB JSON 层级过深');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('GLB JSON 含非有限数');
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(item => validateJson(item, depth + 1));
    return;
  }
  if (!record(value)) fail('GLB JSON 含非法值');
  Object.entries(value).forEach(([key, item]) => validateJson(item, depth + 1));
}

export function parseGLB(input: ArrayBuffer | Uint8Array): ParsedGLB {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const byteLength = bytes.byteLength;
  if (byteLength < 20) fail('GLB 容器过短');
  const view = new DataView(bytes.buffer, bytes.byteOffset, byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) fail('GLB magic 无效');
  if (view.getUint32(4, true) !== 2) fail('GLB 版本无效');
  if (view.getUint32(8, true) !== byteLength) fail('GLB 声明长度无效');

  let offset = 12;
  let chunkIndex = 0;
  let json: Record<string, unknown> | null = null;
  let binaryByteLength = 0;
  let hasBinary = false;
  while (offset < byteLength) {
    if (offset + 8 > byteLength) fail('GLB chunk 头越界');
    const length = view.getUint32(offset, true);
    const kind = view.getUint32(offset + 4, true);
    offset += 8;
    if (length % 4 !== 0) fail('GLB chunk 长度未按 4 字节对齐');
    if (offset + length > byteLength) fail('GLB chunk 越界');
    if (chunkIndex === 0 && kind !== 0x4e4f534a) fail('GLB JSON chunk 必须为首个 chunk');
    if (kind === 0x4e4f534a) {
      if (json) fail('GLB 含重复 JSON chunk');
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes.buffer, bytes.byteOffset + offset, length));
      } catch {
        fail('GLB JSON chunk 不是有效 UTF-8');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        fail('GLB JSON chunk 解析失败');
      }
      if (!record(parsed)) fail('GLB JSON chunk 不是对象');
      validateJson(parsed);
      json = parsed;
    } else if (kind === 0x004e4942) {
      if (hasBinary) fail('GLB 含重复 BIN chunk');
      hasBinary = true;
      binaryByteLength = length;
    }
    offset += length;
    chunkIndex++;
  }
  if (!json) fail('GLB 缺少 JSON chunk');
  return { gltf: json, binaryByteLength };
}
