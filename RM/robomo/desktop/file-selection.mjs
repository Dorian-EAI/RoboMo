import { basename, extname } from 'node:path';

const PROJECT_EXTENSIONS = new Set(['.json']);
const MESH_EXTENSIONS = new Set(['.stl', '.glb']);
const ALLOWED_EXTENSIONS = new Set([...PROJECT_EXTENSIONS, ...MESH_EXTENSIONS]);

export function sanitizeDownloadFilename(filename) {
  const clean = basename(String(filename ?? '')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return clean || 'robomo-export';
}

export function selectProjectFiles(paths) {
  const unique = [...new Set(paths)];
  const unsupported = unique.filter(path => !ALLOWED_EXTENSIONS.has(extname(path).toLowerCase()));
  if (unsupported.length > 0) {
    throw new Error(`不支持的文件：${unsupported.map(path => basename(path)).join('、')}`);
  }

  const projects = unique.filter(path => PROJECT_EXTENSIONS.has(extname(path).toLowerCase()));
  if (projects.length !== 1) {
    throw new Error('请选择一个 .robomo.json 项目文件，可同时选择同名 STL / GLB 网格。');
  }

  const meshes = unique.filter(path => MESH_EXTENSIONS.has(extname(path).toLowerCase()));
  const meshNames = meshes.map(path => basename(path));
  if (new Set(meshNames.map(name => name.toLowerCase())).size !== meshNames.length) {
    throw new Error('网格文件名重复，无法匹配视觉源。');
  }

  return { project: projects[0], meshes, ordered: [projects[0], ...meshes] };
}
