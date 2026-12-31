#!/usr/bin/env node
/**
 * P1-4 合成契约检查（无真实模型输出）。
 *
 * 只读现有双端视频与 SceneSpec，产出「要把 RoboMo 镜头喂给 Cosmos Transfer 2.5
 * 还差什么」的可复核数字。不生成模型输出，不宣称结构保持已验证。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const evidenceDir = resolve(here, 'evidence');
const manifestPath = join(here, 'synthetic-manifest.json');

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function probe(video) {
  const info = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,nb_frames,r_frame_rate',
    '-of', 'json', video,
  ], { encoding: 'utf8' })).streams[0];
  return {
    video,
    codec: info.codec_name,
    width: Number(info.width),
    height: Number(info.height),
    frames: Number(info.nb_frames),
    fps: (() => {
      const [num, den] = (info.r_frame_rate ?? '0/1').split('/').map(Number);
      return den ? num / den : num;
    })(),
  };
}

const clips = {
  web: probe(join(repoRoot, '.screenshots', 'heron-shot', 'heron-web.mp4')),
  blender: probe(join(repoRoot, '.screenshots', 'heron-shot', 'blender', 'preview.mp4')),
  blender_glb: probe(join(repoRoot, '.screenshots', 'heron-glb', 'blender', 'preview.mp4')),
};

const specs = {
  aabb: join(repoRoot, '.screenshots', 'heron-shot', 'scene_spec.json'),
  glb: join(repoRoot, '.screenshots', 'heron-glb', 'blender', 'scene_spec.json'),
};
const specHashes = Object.fromEntries(
  Object.entries(specs).map(([name, path]) => [name, { path, sha256: sha256(path) }]),
);

// Cosmos Transfer 2.5 官方推理文档：720p / 16 fps / 93 帧一个 chunk；
// 121 帧输入会切成两个 93 帧 chunk；distilled edge 严格要求 93 帧。
const target = { width: 1280, height: 720, fps: 16, chunkFrames: 93, distilledFrames: 93 };
const gaps = Object.fromEntries(Object.entries(clips).map(([name, clip]) => {
  const duration = clip.frames / clip.fps;
  // 必须先按时长重采样到 16 fps，再和 93 帧 chunk 比；直接拿原始帧数比会低估缺口。
  const resampledFrames = Math.round(duration * target.fps);
  return [name, {
    scale_x: +(target.width / clip.width).toFixed(4),
    scale_y: +(target.height / clip.height).toFixed(4),
    frame_rate_ratio: +(target.fps / clip.fps).toFixed(4),
    duration_seconds: +duration.toFixed(4),
    frames_at_16fps: resampledFrames,
    frames_to_chunk: target.chunkFrames - resampledFrames,
    chunk_count: Math.ceil(resampledFrames / target.chunkFrames),
  }];
}));

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const required = ['contract_version', 'source_scene', 'video', 'controls', 'camera_audit', 'provenance'];
for (const key of required) assert.ok(key in manifest, `manifest 缺字段 ${key}`);
assert.equal(manifest.contract_version, '1.0');
assert.equal(manifest.video.width, target.width);
assert.equal(manifest.video.height, target.height);
assert.equal(manifest.video.fps, target.fps);
assert.ok(manifest.video.frames >= target.chunkFrames);
assert.ok(manifest.controls.depth && manifest.controls.seg, '至少要有 depth + seg 控制通道');
assert.equal(manifest.provenance.real_model_output, false, '本轮不得宣称真实模型输出');
assert.equal(specHashes.aabb.sha256, manifest.source_scene.spec_sha256, 'AABB spec 哈希不一致');

const evidence = {
  generated_at: new Date().toISOString(),
  source: {
    cosmos_transfer25: 'https://github.com/nvidia-cosmos/cosmos-transfer2.5/blob/main/docs/inference.md',
    controlnet_spec_fields: ['video_path', 'output_dir', 'prompt_path', 'guidance',
      'depth.control_path', 'depth.control_weight', 'seg.control_path', 'seg.control_weight',
      'edge.control_path', 'vis.control_weight', 'mask_path', 'num_steps'],
    notes: 'camera_audit 不是 Cosmos 输入字段；Transfer 2.5 只吃 RGB + 控制视频 + prompt。',
  },
  target,
  clips,
  gaps,
  spec_hashes: specHashes,
  contract_validation: 'passed',
  verdict: {
    real_model_output: false,
    structure_preservation_verified: false,
    blockers: [
      '现有片段 2 s，不足 Transfer 2.5 的 93 帧 @16 fps（5.8125 s）chunk；distilled edge 严格要求 93 帧',
      'Web 1080p 需降采样到 720p，Blender 360p 需升采样到 720p，重采样本身会改变轮廓像素',
      '没有 RGB/depth/seg/mask 成对控制通道；depth/seg 可选择模型现场计算，但那就失去 Ground Truth 对照',
      '没有真实 Cosmos 输出，五类结构指标无法计算',
    ],
  },
};

writeFileSync(join(evidenceDir, 'cosmos-bridge-evidence.json'),
  JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({
  clips: Object.fromEntries(Object.entries(clips).map(([k, v]) =>
    [k, `${v.width}x${v.height} ${v.fps}fps ${v.frames}帧`])),
  gaps: Object.fromEntries(Object.entries(gaps).map(([k, v]) =>
    [k, `→720p16fps 缩放 ${v.scale_x}x / 帧率比 ${v.frame_rate_ratio} / 16fps 后 ${v.frames_at_16fps} 帧 / 距 93 帧差 ${v.frames_to_chunk}`])),
  contract: evidence.contract_validation,
  real_model_output: false,
  evidence: join(evidenceDir, 'cosmos-bridge-evidence.json'),
}, null, 2));
