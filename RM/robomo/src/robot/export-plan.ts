import type { ExportFormat, ExportOrientation, ExportQuality } from './video-export';

export interface TimeRange {
  start: number;
  end: number;
}

export interface ExportPlanInput {
  quality: ExportQuality;
  orientation: ExportOrientation;
  format: ExportFormat;
  outputFps: number;
  projectDuration: number;
  range?: TimeRange | null;
}

export interface ExportPlan {
  range: TimeRange;
  duration: number;
  outputFps: number;
  frameCount: number;
  width: number;
  height: number;
  estimatedBytes: number;
  bitrateMbps: number;
}

const SIZES: Record<ExportQuality, { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '4k': { w: 3840, h: 2160 },
};

const BITRATES: Record<ExportFormat, Record<ExportQuality, number>> = {
  mp4: { '720p': 5, '1080p': 10, '4k': 35 },
  webm: { '720p': 4, '1080p': 8, '4k': 28 },
  gif: { '720p': 2, '1080p': 4, '4k': 12 },
};

export function getExportDimensions(quality: ExportQuality, orientation: ExportOrientation) {
  const base = SIZES[quality];
  if (orientation === 'portrait') return { width: base.h, height: base.w };
  if (orientation === 'square') return { width: base.h, height: base.h };
  return { width: base.w, height: base.h };
}

export function buildExportPlan(input: ExportPlanInput): ExportPlan {
  const { quality, orientation, format, outputFps, projectDuration } = input;
  if (!Number.isFinite(projectDuration) || projectDuration <= 0) throw new Error('项目时长无效');
  if (!Number.isInteger(outputFps) || outputFps < 1 || outputFps > 120) throw new Error('输出帧率必须为 1–120 的整数');
  const range = input.range ?? { start: 0, end: projectDuration };
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) throw new Error('导出范围必须是有限数值');
  if (range.start < -1e-9 || range.end > projectDuration + 1e-9) throw new Error('导出范围超出项目时长');
  if (range.end <= range.start) throw new Error('导出范围结束时间必须大于开始时间');
  const start = Math.max(0, range.start);
  const end = Math.min(projectDuration, range.end);
  const duration = end - start;
  const frameCount = Math.max(1, Math.ceil(duration * outputFps - 1e-9));
  const { width, height } = getExportDimensions(quality, orientation);
  const bitrateMbps = BITRATES[format][quality];
  return {
    range: { start, end }, duration, outputFps, frameCount, width, height, bitrateMbps,
    estimatedBytes: Math.ceil((bitrateMbps * 1_000_000 * frameCount) / outputFps / 8),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
