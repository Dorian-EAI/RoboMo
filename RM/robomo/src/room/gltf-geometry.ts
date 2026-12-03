const COMPONENT_BYTES: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
const ACCESSOR_COMPONENTS: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};
const ACCESSOR_COLUMNS: Record<string, number> = { MAT2: 2, MAT3: 3, MAT4: 4 };

interface GltfBufferInfo {
  byteLength: number;
  binaryOffset: number | null;
}

interface GltfBufferViewInfo {
  buffer: number;
  byteOffset: number;
  byteLength: number;
  byteStride?: number;
  target?: number;
}

interface GltfAccessorInfo {
  componentType: number;
  type: string;
  componentBytes: number;
  elementBytes: number;
  normalized: boolean;
  count: number;
  bufferView?: number;
  byteStride?: number;
  byteOffset?: number;
  sparseValuesByteOffset?: number;
  sparse: boolean;
  min?: number[];
  max?: number[];
}

function fail(message: string): never {
  throw new Error(message);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function embeddedDataLength(value: unknown, kind: 'buffer' | 'image'): number | null {
  if (typeof value !== 'string' || !/^data:/i.test(value)
    || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const comma = value.indexOf(',');
  if (comma < 0 || comma === value.length - 1) return null;
  const metadata = value.slice(5, comma).split(';');
  const mime = metadata.shift()!.toLowerCase();
  if (kind === 'buffer'
    ? mime !== 'application/octet-stream' && mime !== 'application/gltf-buffer'
    : mime !== 'image/png' && mime !== 'image/jpeg') return null;
  if (metadata.length > 1 || metadata.some(parameter => parameter.toLowerCase() !== 'base64')) return null;
  const base64 = metadata.length === 1;
  const payload = value.slice(comma + 1);
  if (!payload) return null;
  if (!base64) return percentDecodedByteLength(payload);
  let decoded: string;
  try {
    decoded = decodeURIComponent(payload);
  } catch {
    return null;
  }
  if (!decoded) return null;
  if (!/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(decoded)) return null;
  try {
    return atob(decoded).length;
  } catch {
    return null;
  }
}

function percentDecodedByteLength(value: string): number | null {
  let length = 0;
  for (let offset = 0; offset < value.length;) {
    if (value[offset] === '%') {
      if (!/^[\da-f]{2}$/i.test(value.slice(offset + 1, offset + 3))) return null;
      length++;
      offset += 3;
      continue;
    }
    const codePoint = value.codePointAt(offset)!;
    const character = String.fromCodePoint(codePoint);
    length += new TextEncoder().encode(character).byteLength;
    offset += character.length;
  }
  return length;
}

function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label} 无效`);
  return value;
}

function positiveInteger(value: unknown, label: string): number {
  const result = nonNegativeInteger(value, label);
  if (result === 0) fail(`${label} 必须为正整数`);
  return result;
}

function checkedRange(offset: number, length: number, limit: number, label: string): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)
    || offset > limit || length > limit - offset) fail(`${label} 超出范围`);
}

function viewIndex(value: unknown, collection: { length: number }, label: string): number {
  const index = nonNegativeInteger(value, label);
  if (index >= collection.length) fail(`${label} 引用无效`);
  return index;
}

function accessorIndex(value: unknown, accessors: GltfAccessorInfo[], label: string): number {
  const index = nonNegativeInteger(value, label);
  if (index >= accessors.length) fail(`${label} 引用无效`);
  return index;
}

function accessorAlignment(accessor: GltfAccessorInfo): number {
  return ACCESSOR_COLUMNS[accessor.type] ? 4 : accessor.componentBytes;
}

interface GltfVertexViewUsage {
  stride?: number;
  accessors: Set<number>;
}

function recordVertexView(
  usages: Map<number, GltfVertexViewUsage>,
  index: number,
  accessor: GltfAccessorInfo,
): void {
  if (accessor.bufferView === undefined) return;
  const usage = usages.get(accessor.bufferView) ?? { stride: accessor.byteStride, accessors: new Set<number>() };
  usage.accessors.add(index);
  usages.set(accessor.bufferView, usage);
}

function validateSparseRange(
  sparse: Record<string, unknown>,
  accessor: GltfAccessorInfo,
  views: GltfBufferViewInfo[],
  kind: 'indices' | 'values',
): { count: number; byteOffset: number } {
  if (!record(sparse[kind])) fail(`视觉 GLB sparse.${kind} 无效`);
  const part = sparse[kind];
  const view = views[viewIndex(part.bufferView, views, `sparse.${kind}.bufferView`)];
  if (view.byteStride !== undefined) fail(`视觉 GLB sparse.${kind} 不得使用 byteStride`);
  if (view.target !== undefined) fail(`视觉 GLB sparse.${kind} 不得使用 target`);
  const byteOffset = part.byteOffset === undefined ? 0 : nonNegativeInteger(part.byteOffset, `sparse.${kind}.byteOffset`);
  let componentBytes = accessor.componentBytes;
  let elementBytes = accessor.elementBytes;
  let alignment = accessorAlignment(accessor);
  if (kind === 'indices') {
    if (part.componentType !== 5121 && part.componentType !== 5123 && part.componentType !== 5125) {
      fail('视觉 GLB sparse.indices.componentType 无效');
    }
    componentBytes = COMPONENT_BYTES[part.componentType];
    elementBytes = componentBytes;
    alignment = componentBytes;
  }
  if (byteOffset % componentBytes !== 0) fail(`视觉 GLB sparse.${kind}.byteOffset 未对齐`);
  if ((view.byteOffset + byteOffset) % alignment !== 0) fail(`视觉 GLB sparse.${kind} 未对齐`);
  const count = positiveInteger(sparse.count, '视觉 GLB sparse.count');
  if (kind === 'values' && ACCESSOR_COLUMNS[accessor.type] && count > 1 && elementBytes % 4 !== 0) {
    fail('视觉 GLB sparse.values 矩阵步长未按 4 字节对齐');
  }
  checkedRange(byteOffset, count * elementBytes, view.byteLength, `视觉 GLB sparse.${kind}`);
  return { count, byteOffset };
}

function validateAttribute(accessor: GltfAccessorInfo, semantic: string, morph = false): void {
  const unsignedNormalized = accessor.normalized
    && (accessor.componentType === 5121 || accessor.componentType === 5123);
  const float = accessor.componentType === 5126 && !accessor.normalized;
  const indexed = /^(TEXCOORD|COLOR|JOINTS|WEIGHTS)_\d+$/.test(semantic);
  let valid = true;
  if (semantic === 'POSITION' || semantic === 'NORMAL') {
    valid = accessor.type === 'VEC3' && float;
  } else if (semantic === 'TANGENT') {
    valid = accessor.type === (morph ? 'VEC3' : 'VEC4') && float;
  } else if (indexed) {
    const family = semantic.split('_')[0];
    if (family === 'JOINTS') {
      valid = accessor.type === 'VEC4' && !accessor.normalized
        && (accessor.componentType === 5121 || accessor.componentType === 5123);
    } else {
      const expectedType = family === 'TEXCOORD' ? 'VEC2' : 'VEC4';
      const color = family === 'COLOR' && accessor.type === 'VEC3';
      valid = (accessor.type === expectedType || color) && (float || unsignedNormalized);
    }
  } else {
    valid = /^_[A-Za-z\d_.-]+$/.test(semantic);
  }
  if (!valid) {
    const known = semantic === 'POSITION' || semantic === 'NORMAL' || semantic === 'TANGENT' || indexed;
    fail(known ? `视觉 GLB ${semantic} accessor 类型无效` : `视觉 GLB 属性语义无效：${semantic}`);
  }
  if ((accessor.byteOffset ?? 0) % 4 !== 0
    || (accessor.sparseValuesByteOffset !== undefined
      && accessor.sparseValuesByteOffset % 4 !== 0)) {
    fail(`视觉 GLB ${semantic} 顶点数据未按 4 字节对齐`);
  }
}

function validatePrimitive(
  primitive: Record<string, unknown>,
  accessors: GltfAccessorInfo[],
  materials: unknown[],
  vertexViews: Map<number, GltfVertexViewUsage>,
): void {
  if (!record(primitive.attributes) || !Object.keys(primitive.attributes).length) {
    fail('视觉 GLB primitive.attributes 无效');
  }
  const attributes = primitive.attributes;
  let vertexCount: number | undefined;
  for (const [semantic, value] of Object.entries(attributes)) {
    const index = accessorIndex(value, accessors, `属性 ${semantic}`);
    const accessor = accessors[index];
    validateAttribute(accessor, semantic);
    if (vertexCount === undefined) vertexCount = accessor.count;
    if (vertexCount !== accessor.count) fail(`视觉 GLB 属性 ${semantic} 顶点数不一致`);
    recordVertexView(vertexViews, index, accessor);
  }
  const position = accessors[accessorIndex(attributes.POSITION, accessors, '属性 POSITION')];
  if (!position.min || !position.max) fail('视觉 GLB POSITION accessor 缺少 min/max');
  if (primitive.indices !== undefined) {
    const indices = accessors[accessorIndex(primitive.indices, accessors, 'primitive.indices')];
    if (indices.type !== 'SCALAR' || indices.normalized
      || (indices.componentType !== 5121 && indices.componentType !== 5123 && indices.componentType !== 5125)) {
      fail('视觉 GLB primitive.indices accessor 类型无效');
    }
  }
  if (primitive.mode !== undefined
    && (typeof primitive.mode !== 'number' || !Number.isInteger(primitive.mode)
      || primitive.mode < 0 || primitive.mode > 6)) {
    fail('视觉 GLB primitive.mode 无效');
  }
  const mode = primitive.mode === undefined ? 4 : primitive.mode as number;
  const elementCount = primitive.indices === undefined
    ? position.count
    : accessors[accessorIndex(primitive.indices, accessors, 'primitive.indices')].count;
  if ((mode === 1 && elementCount % 2 !== 0)
    || (mode === 4 && elementCount % 3 !== 0)
    || ((mode === 2 || mode === 3) && elementCount < 2)
    || ((mode === 5 || mode === 6) && elementCount < 3)) {
    fail('视觉 GLB primitive 图元元素数量无效');
  }
  if (primitive.material !== undefined) {
    const material = nonNegativeInteger(primitive.material, 'primitive.material');
    if (material >= materials.length) fail('视觉 GLB primitive.material 引用无效');
  }
  if (primitive.targets !== undefined) {
    if (!Array.isArray(primitive.targets)) fail('视觉 GLB primitive.targets 无效');
    for (const target of primitive.targets) {
      if (!record(target) || !Object.keys(target).length) fail('视觉 GLB morph target 无效');
      for (const [semantic, value] of Object.entries(target)) {
        if (semantic !== 'POSITION' && semantic !== 'NORMAL' && semantic !== 'TANGENT'
          && !/^(TEXCOORD|COLOR)_\d+$/.test(semantic) && !/^_[A-Za-z\d_.-]+$/.test(semantic)) {
          fail(`视觉 GLB morph target 语义无效：${semantic}`);
        }
        if (!(semantic in attributes)) fail(`视觉 GLB morph target ${semantic} 缺少基础属性`);
        const index = accessorIndex(value, accessors, `morph target ${semantic}`);
        const accessor = accessors[index];
        validateAttribute(accessor, semantic, true);
        recordVertexView(vertexViews, index, accessor);
        if (accessor.count !== position.count) fail(`视觉 GLB morph target ${semantic} 顶点数不一致`);
      }
    }
  }
}

function validateTextureInfo(
  value: unknown,
  textures: unknown[],
  label: string,
): void {
  if (!record(value)) fail(`视觉 GLB ${label} 无效`);
  const index = nonNegativeInteger(value.index, `${label}.index`);
  if (index >= textures.length) fail(`视觉 GLB ${label}.index 引用无效`);
}

function validateMaterialTextures(
  material: Record<string, unknown>,
  textures: unknown[],
  materialIndex: number,
): void {
  const label = `materials[${materialIndex}]`;
  const pbr = material.pbrMetallicRoughness;
  if (pbr !== undefined) {
    if (!record(pbr)) fail(`视觉 GLB ${label}.pbrMetallicRoughness 无效`);
    for (const field of ['baseColorTexture', 'metallicRoughnessTexture']) {
      if (pbr[field] !== undefined) validateTextureInfo(pbr[field], textures, `${label}.pbrMetallicRoughness.${field}`);
    }
  }
  for (const field of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) {
    if (material[field] !== undefined) validateTextureInfo(material[field], textures, `${label}.${field}`);
  }
}

function validateSamplers(samplers: unknown[]): void {
  const filters: Record<string, number[]> = {
    magFilter: [9728, 9729],
    minFilter: [9728, 9729, 9984, 9985, 9986, 9987],
    wrapS: [33071, 33648, 10497],
    wrapT: [33071, 33648, 10497],
  };
  for (const [index, sampler] of samplers.entries()) {
    if (!record(sampler)) fail(`视觉 GLB samplers[${index}] 无效`);
    for (const [field, allowed] of Object.entries(filters)) {
      if (sampler[field] !== undefined && !allowed.includes(sampler[field] as number)) {
        fail(`视觉 GLB samplers[${index}].${field} 无效`);
      }
    }
  }
}

export function validateGltfGeometry(gltf: Record<string, unknown>, binaryByteLength: number): void {
  if (!Array.isArray(gltf.buffers) || !gltf.buffers.length) fail('视觉 GLB buffers 无效');
  const buffers: GltfBufferInfo[] = [];
  let implicitBuffers = 0;
  for (const buffer of gltf.buffers) {
    if (!record(buffer)) fail('视觉 GLB buffer 定义无效');
    const byteLength = positiveInteger(buffer.byteLength, '视觉 GLB buffer.byteLength');
    if (buffer.uri === undefined) {
      implicitBuffers++;
      const byteOffset = buffer.byteOffset === undefined
        ? 0 : nonNegativeInteger(buffer.byteOffset, '视觉 GLB buffer.byteOffset');
      if (byteOffset % 4 !== 0) fail('视觉 GLB 隐式 buffer.byteOffset 未对齐');
      if (byteOffset > binaryByteLength || byteLength > binaryByteLength - byteOffset) {
        fail('视觉 GLB 内嵌 buffer 超出 BIN chunk');
      }
      buffers.push({ byteLength, binaryOffset: byteOffset });
    } else {
      if (buffer.byteOffset !== undefined) fail('视觉 GLB data URI buffer 不得声明 byteOffset');
      const decodedLength = embeddedDataLength(buffer.uri, 'buffer');
      if (decodedLength === null) fail('视觉 GLB 不得引用外部 buffer');
      if (decodedLength !== byteLength) fail('视觉 GLB data URI buffer 长度不匹配');
      buffers.push({ byteLength, binaryOffset: null });
    }
  }
  if (implicitBuffers > 1) fail('视觉 GLB 不得声明多个隐式 BIN buffer');

  const views: GltfBufferViewInfo[] = [];
  if (gltf.bufferViews !== undefined) {
    if (!Array.isArray(gltf.bufferViews)) fail('视觉 GLB bufferViews 无效');
    for (const view of gltf.bufferViews) {
      if (!record(view)) fail('视觉 GLB bufferView 定义无效');
      const buffer = viewIndex(view.buffer, buffers, 'bufferView.buffer');
      const byteOffset = view.byteOffset === undefined
        ? 0 : nonNegativeInteger(view.byteOffset, 'bufferView.byteOffset');
      const byteLength = positiveInteger(view.byteLength, 'bufferView.byteLength');
      const bufferInfo = buffers[buffer];
      checkedRange(byteOffset, byteLength, bufferInfo.byteLength, '视觉 GLB bufferView');
      let byteStride: number | undefined;
      if (view.byteStride !== undefined) {
        byteStride = nonNegativeInteger(view.byteStride, 'bufferView.byteStride');
        if (byteStride < 4 || byteStride > 252 || byteStride % 4 !== 0) {
          fail('视觉 GLB bufferView.byteStride 无效');
        }
      }
      let target: number | undefined;
      if (view.target !== undefined) {
        target = nonNegativeInteger(view.target, 'bufferView.target');
        if (target !== 34962 && target !== 34963) fail('视觉 GLB bufferView.target 无效');
        if (target === 34963 && byteStride !== undefined) fail('视觉 GLB 索引 bufferView 不得声明 byteStride');
      }
      views.push({ buffer, byteOffset, byteLength, byteStride, target });
    }
  }

  const accessors: GltfAccessorInfo[] = [];
  if (gltf.accessors !== undefined) {
    if (!Array.isArray(gltf.accessors)) fail('视觉 GLB accessors 无效');
    for (const accessor of gltf.accessors) {
      if (!record(accessor)) fail('视觉 GLB accessor 定义无效');
      const type = accessor.type;
      if (typeof type !== 'string' || !ACCESSOR_COMPONENTS[type]) fail('视觉 GLB accessor.type 无效');
      const components = ACCESSOR_COMPONENTS[type];
      const componentType = accessor.componentType;
      if (typeof componentType !== 'number') fail('视觉 GLB accessor.componentType 无效');
      const componentBytes = COMPONENT_BYTES[componentType];
      if (!componentBytes) fail('视觉 GLB accessor.componentType 无效');
      const count = positiveInteger(accessor.count, '视觉 GLB accessor.count');
      if (accessor.normalized !== undefined && typeof accessor.normalized !== 'boolean') {
        fail('视觉 GLB accessor.normalized 无效');
      }
      const normalized = accessor.normalized === true;
      if (normalized && ![5120, 5121, 5122, 5123].includes(componentType)) {
        fail('视觉 GLB accessor.normalized 类型无效');
      }
      const columns = ACCESSOR_COLUMNS[type] ?? 0;
      if (columns && normalized) fail('视觉 GLB 矩阵 accessor 不得归一化');
      const columnComponents = components / (columns || 1);
      const columnBytes = columns
        ? Math.ceil(columnComponents * componentBytes / 4) * 4
        : components * componentBytes;
      const elementBytes = columns
        ? (columns - 1) * columnBytes + columnComponents * componentBytes
        : components * componentBytes;
      const info: GltfAccessorInfo = {
        componentType, type, componentBytes,
        elementBytes, normalized, count, sparse: accessor.sparse !== undefined,
      };
      const alignment = accessorAlignment(info);
      const hasBufferView = accessor.bufferView !== undefined;
      if (!hasBufferView && accessor.sparse === undefined) fail('视觉 GLB accessor 缺少数据来源');
      if (!hasBufferView && accessor.byteOffset !== undefined) fail('视觉 GLB 无 bufferView 的 accessor 不得声明 byteOffset');
      if (hasBufferView) {
        const view = views[viewIndex(accessor.bufferView, views, 'accessor.bufferView')];
        const byteOffset = accessor.byteOffset === undefined
          ? 0 : nonNegativeInteger(accessor.byteOffset, 'accessor.byteOffset');
        if (byteOffset % componentBytes !== 0) fail('视觉 GLB accessor 未对齐');
        if ((view.byteOffset + byteOffset) % alignment !== 0) fail('视觉 GLB accessor 未对齐');
        info.bufferView = accessor.bufferView as number;
        info.byteStride = view.byteStride;
        info.byteOffset = byteOffset;
        const stride = view.byteStride ?? info.elementBytes;
        if (columns && count > 1 && stride % 4 !== 0) fail('视觉 GLB 矩阵 accessor 步长未按 4 字节对齐');
        if (stride < info.elementBytes) fail('视觉 GLB bufferView.byteStride 小于 accessor 元素');
        const size = (count - 1) * stride + info.elementBytes;
        if (!Number.isSafeInteger(size)) fail('视觉 GLB accessor 数据范围过大');
        checkedRange(byteOffset, size, view.byteLength, '视觉 GLB accessor');
      }
      if (accessor.sparse !== undefined) {
        if (!record(accessor.sparse)) fail('视觉 GLB accessor.sparse 无效');
        const indices = validateSparseRange(accessor.sparse, info, views, 'indices');
        const values = validateSparseRange(accessor.sparse, info, views, 'values');
        info.sparseValuesByteOffset = values.byteOffset;
        if (indices.count > count) fail('视觉 GLB accessor.sparse.count 超过 accessor.count');
      }
      for (const bound of ['min', 'max']) {
        const value = accessor[bound];
        if (value === undefined) continue;
        if (!Array.isArray(value) || value.length !== components || !value.every(finite)) {
          fail(`视觉 GLB accessor.${bound} 无效`);
        }
        info[bound as 'min' | 'max'] = value as number[];
      }
      accessors.push(info);
    }
  }

  if (!Array.isArray(gltf.meshes)) fail('视觉 GLB meshes 无效');
  const materials = gltf.materials === undefined ? [] : gltf.materials;
  if (!Array.isArray(materials) || !materials.every(record)) fail('视觉 GLB materials 无效');
  const images = gltf.images === undefined ? [] : gltf.images;
  if (!Array.isArray(images)) fail('视觉 GLB images 无效');
  const samplers = gltf.samplers === undefined ? [] : gltf.samplers;
  if (!Array.isArray(samplers)) fail('视觉 GLB samplers 无效');
  validateSamplers(samplers);
  const textures = gltf.textures === undefined ? [] : gltf.textures;
  if (!Array.isArray(textures)) fail('视觉 GLB textures 无效');
  for (const [index, texture] of textures.entries()) {
    if (!record(texture)) fail(`视觉 GLB textures[${index}] 无效`);
    const source = nonNegativeInteger(texture.source, `textures[${index}].source`);
    if (source >= images.length) fail(`视觉 GLB textures[${index}].source 引用无效`);
    if (texture.sampler !== undefined) {
      const sampler = nonNegativeInteger(texture.sampler, `textures[${index}].sampler`);
      if (sampler >= samplers.length) fail(`视觉 GLB textures[${index}].sampler 引用无效`);
    }
  }
  for (const [index, material] of materials.entries()) {
    validateMaterialTextures(material as Record<string, unknown>, textures, index);
  }
  const vertexViews = new Map<number, GltfVertexViewUsage>();
  for (const mesh of gltf.meshes) {
    if (!record(mesh) || !Array.isArray(mesh.primitives)) fail('视觉 GLB mesh 定义无效');
    for (const primitive of mesh.primitives) {
      if (!record(primitive)) fail('视觉 GLB primitive 定义无效');
      validatePrimitive(primitive, accessors, materials, vertexViews);
    }
  }
  for (const usage of vertexViews.values()) {
    if (usage.accessors.size > 1 && usage.stride === undefined) {
      fail('视觉 GLB 共享 bufferView 的顶点属性必须声明 byteStride');
    }
  }

  for (const image of images) {
    if (!record(image)) fail('视觉 GLB image 定义无效');
    const hasUri = image.uri !== undefined;
    const hasBufferView = image.bufferView !== undefined;
    if (hasUri === hasBufferView) fail('视觉 GLB image 必须且只能声明 uri 或 bufferView');
    if (hasUri && embeddedDataLength(image.uri, 'image') === null) {
      fail('视觉 GLB 不得引用外部 image');
    }
    if (hasBufferView) {
      const view = views[viewIndex(image.bufferView, views, 'image bufferView')];
      if (image.mimeType !== 'image/png' && image.mimeType !== 'image/jpeg') {
        fail('视觉 GLB image.mimeType 无效');
      }
      if (view.byteStride !== undefined || view.target !== undefined) {
        fail('视觉 GLB image bufferView 不得声明 byteStride 或 target');
      }
    }
  }
}
