/// <reference types="vite/client" />
// 视频导出引擎 v2 - ffmpeg.wasm + 多格式 + 横竖屏 + 水印 + 批量拼接
// ffmpeg.wasm 体积大（~400KB min），按需动态导入：仅在用户点击导出视频时加载
import type { FFmpeg } from '@ffmpeg/ffmpeg';

export type ExportFormat = 'mp4' | 'gif' | 'webm';
export type ExportQuality = '720p' | '1080p' | '4k';
export type ExportOrientation = 'landscape' | 'portrait' | 'square';

export interface WatermarkOptions {
  text?: string;
  image?: string; // data URL
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  opacity?: number;
  fontSize?: number;
  color?: string;
}

export interface ExportOptions {
  format: ExportFormat;
  quality: ExportQuality;
  fps: number;
  duration: number;
  orientation?: ExportOrientation;
  crf?: number;
  watermark?: WatermarkOptions;
  onProgress?: (percent: number, stage: string) => void;
}

export interface FrameProvider {
  (time: number, width: number, height: number): string | Promise<string>;
}

export interface ConcatOptions {
  format: ExportFormat;
  quality: ExportQuality;
  fps: number;
  onProgress?: (percent: number, stage: string) => void;
}

const QUALITY_SIZES: Record<ExportQuality, { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '4k': { w: 3840, h: 2160 },
};

function getExportSize(quality: ExportQuality, orientation: ExportOrientation = 'landscape'): { w: number; h: number } {
  const base = QUALITY_SIZES[quality];
  switch (orientation) {
    case 'portrait':
      return { w: base.h, h: base.w };
    case 'square': {
      const s = Math.min(base.w, base.h);
      return { w: s, h: s };
    }
    default:
      return base;
  }
}

// ffmpeg.wasm 单例
let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoaded = false;

async function loadFFmpeg(onProgress?: (p: number, s: string) => void): Promise<FFmpeg> {
  if (ffmpegLoaded && ffmpegInstance) return ffmpegInstance;
  onProgress?.(0, '加载编码器...');
  const [{ FFmpeg: FF }, { default: core }, { default: wasm }] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/core?url'),
    import('@ffmpeg/core/wasm?url'),
  ]);
  const ffmpeg = new FF();
  ffmpeg.on('progress', ({ progress }) => {
    onProgress?.(Math.round(progress * 100), '编码中...');
  });
  ffmpeg.on('log', ({ message }) => {
    console.debug('[ffmpeg]', message);
  });
  await ffmpeg.load({
    coreURL: new URL(core, window.location.href).href,
    wasmURL: new URL(wasm, window.location.href).href,
  });
  ffmpegInstance = ffmpeg;
  ffmpegLoaded = true;
  onProgress?.(10, '编码器就绪');
  return ffmpeg;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getMimeType(format: ExportFormat): string {
  switch (format) {
    case 'mp4': return 'video/mp4';
    case 'gif': return 'image/gif';
    case 'webm': return 'video/webm';
  }
}

function getWatermarkFilter(watermark: WatermarkOptions, w: number, h: number): string {
  const margin = Math.round(Math.min(w, h) * 0.03);
  const fontSize = watermark.fontSize || Math.round(Math.min(w, h) * 0.03);
  const color = watermark.color || 'white';
  const opacity = watermark.opacity ?? 0.7;

  let x = '', y = '';
  switch (watermark.position) {
    case 'top-left':
      x = `${margin}`; y = `${margin + fontSize}`;
      break;
    case 'top-right':
      x = `w-text_w-${margin}`; y = `${margin + fontSize}`;
      break;
    case 'bottom-left':
      x = `${margin}`; y = `h-text_h-${margin}`;
      break;
    case 'bottom-right':
      x = `w-text_w-${margin}`; y = `h-text_h-${margin}`;
      break;
    case 'center':
      x = `(w-text_w)/2`; y = `(h+text_h)/2`;
      break;
  }

  if (watermark.text) {
    const alphaHex = Math.round(opacity * 255).toString(16).padStart(2, '0');
    const colorWithAlpha = `${color}@${opacity}`;
    return `drawtext=text='${watermark.text}':x=${x}:y=${y}:fontsize=${fontSize}:fontcolor=${colorWithAlpha}:borderw=2:bordercolor=black@0.5`;
  }

  return '';
}

/**
 * 导出视频 - 使用 ffmpeg.wasm
 */
export async function exportVideo(
  frameProvider: FrameProvider,
  options: ExportOptions,
): Promise<Blob> {
  const { format, quality, fps, duration, crf = 23, orientation = 'landscape', watermark, onProgress } = options;
  const { w, h } = getExportSize(quality, orientation);
  const totalFrames = Math.ceil(fps * duration);

  const ffmpeg = await loadFFmpeg(onProgress);

  const frameFiles: string[] = [];
  const outputFile = `output.${format}`;
  try {
    // 生成所有帧
    onProgress?.(15, `渲染帧 (0/${totalFrames})`);

    for (let i = 0; i < totalFrames; i++) {
      const time = i / fps;
      const dataUrl = await frameProvider(time, w, h);
      const fileName = `frame_${String(i).padStart(6, '0')}.png`;
      frameFiles.push(fileName);
      await ffmpeg.writeFile(fileName, dataUrlToUint8Array(dataUrl));

      if (i % 5 === 0 || i === totalFrames - 1) {
        const pct = 15 + Math.round((i / totalFrames) * 55);
        onProgress?.(pct, `渲染帧 (${i + 1}/${totalFrames})`);
      }
    }

    onProgress?.(75, '合成视频...');

    // Build filter chain
    const vfFilters: string[] = [];
    if (watermark && watermark.text) {
      vfFilters.push(getWatermarkFilter(watermark, w, h));
    }
    const vfArg = vfFilters.length > 0 ? ['-vf', vfFilters.join(',')] : [];

    let exitCode: number;
    if (format === 'gif') {
      const gifFilters = `fps=${fps},scale=${w}:${h}:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
      const allFilters = vfFilters.length > 0 ? `${vfFilters.join(',')},${gifFilters}` : gifFilters;
      exitCode = await ffmpeg.exec([
        '-framerate', String(fps),
        '-i', 'frame_%06d.png',
        '-vf', allFilters,
        '-loop', '0',
        outputFile,
      ]);
    } else if (format === 'webm') {
      exitCode = await ffmpeg.exec([
        '-framerate', String(fps),
        '-i', 'frame_%06d.png',
        ...vfArg,
        '-c:v', 'libvpx-vp9',
        '-crf', String(crf),
        '-b:v', '0',
        '-row-mt', '1',
        outputFile,
      ]);
    } else {
      // MP4 (H.264)
      exitCode = await ffmpeg.exec([
        '-framerate', String(fps),
        '-i', 'frame_%06d.png',
        ...vfArg,
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        outputFile,
      ]);
    }

    if (exitCode !== 0) throw new Error('FFmpeg 编码失败，退出码 ' + exitCode);
    onProgress?.(95, '读取结果...');
    const data = await ffmpeg.readFile(outputFile);
    if (!(data instanceof Uint8Array) || data.length === 0) throw new Error('视频编码结果为空');
    const blob = new Blob([Uint8Array.from(data)], { type: getMimeType(format) });

    onProgress?.(100, '完成');
    return blob;
  } finally {
    await Promise.allSettled([...frameFiles, outputFile].map(file => ffmpeg.deleteFile(file)));
  }
}

/**
 * 拼接多段视频
 * @param videoBlobs 视频片段 Blob 数组
 * @param options 拼接选项
 */
export async function concatVideos(
  videoBlobs: Blob[],
  options: ConcatOptions,
): Promise<Blob> {
  const { format, fps, onProgress } = options;
  const ffmpeg = await loadFFmpeg(onProgress);

  if (videoBlobs.length === 0) throw new Error('没有视频片段可拼接');
  if (videoBlobs.length === 1) return videoBlobs[0];

  onProgress?.(20, '准备拼接...');

  // Write all video segments
  const inputFiles: string[] = [];
  for (let i = 0; i < videoBlobs.length; i++) {
    const fileName = `seg_${String(i).padStart(3, '0')}.${format}`;
    const arrayBuffer = await videoBlobs[i].arrayBuffer();
    await ffmpeg.writeFile(fileName, new Uint8Array(arrayBuffer));
    inputFiles.push(fileName);
  }

  // Create concat list file
  const listContent = inputFiles.map(f => `file '${f}'`).join('\n');
  await ffmpeg.writeFile('concat_list.txt', new TextEncoder().encode(listContent));

  onProgress?.(40, '拼接中...');

  const outputFile = `concatenated.${format}`;

  if (format === 'mp4') {
    await ffmpeg.exec([
      '-f', 'concat',
      '-safe', '0',
      '-i', 'concat_list.txt',
      '-c', 'copy',
      outputFile,
    ]);
  } else {
    // Re-encode for webm/gif
    await ffmpeg.exec([
      '-f', 'concat',
      '-safe', '0',
      '-i', 'concat_list.txt',
      outputFile,
    ]);
  }

  onProgress?.(90, '读取结果...');
  const data = await ffmpeg.readFile(outputFile);
  const blob = new Blob([new Uint8Array(data as any) as any], { type: getMimeType(format) });

  // Cleanup
  for (const f of inputFiles) {
    try { await ffmpeg.deleteFile(f); } catch {}
  }
  try { await ffmpeg.deleteFile('concat_list.txt'); } catch {}
  try { await ffmpeg.deleteFile(outputFile); } catch {}

  onProgress?.(100, '拼接完成');
  return blob;
}

/**
 * 从帧数组直接导出视频（用于 AI 补帧后的帧序列）
 */
export async function exportFromFrames(
  frames: string[], // data URLs
  options: Omit<ExportOptions, 'duration' | 'onProgress'> & {
    onProgress?: (percent: number, stage: string) => void;
  },
): Promise<Blob> {
  const { format, quality, fps, orientation = 'landscape', crf = 23, watermark, onProgress } = options;
  const { w, h } = getExportSize(quality, orientation);

  const ffmpeg = await loadFFmpeg(onProgress);

  onProgress?.(20, '写入帧数据...');
  const frameFiles: string[] = [];

  for (let i = 0; i < frames.length; i++) {
    const fileName = `frame_${String(i).padStart(6, '0')}.png`;
    await ffmpeg.writeFile(fileName, dataUrlToUint8Array(frames[i]));
    frameFiles.push(fileName);

    if (i % 10 === 0 || i === frames.length - 1) {
      const pct = 20 + Math.round((i / frames.length) * 40);
      onProgress?.(pct, `写入帧 (${i + 1}/${frames.length})`);
    }
  }

  onProgress?.(65, '合成视频...');

  const outputFile = `output.${format}`;
  const vfFilters: string[] = [];
  if (watermark && watermark.text) {
    vfFilters.push(getWatermarkFilter(watermark, w, h));
  }
  const vfArg = vfFilters.length > 0 ? ['-vf', vfFilters.join(',')] : [];

  if (format === 'gif') {
    const gifFilters = `fps=${fps},scale=${w}:${h}:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
    const allFilters = vfFilters.length > 0 ? `${vfFilters.join(',')},${gifFilters}` : gifFilters;
    await ffmpeg.exec([
      '-framerate', String(fps),
      '-i', 'frame_%06d.png',
      '-vf', allFilters,
      '-loop', '0',
      outputFile,
    ]);
  } else if (format === 'webm') {
    await ffmpeg.exec([
      '-framerate', String(fps),
      '-i', 'frame_%06d.png',
      ...vfArg,
      '-c:v', 'libvpx-vp9',
      '-crf', String(crf),
      '-b:v', '0',
      '-row-mt', '1',
      outputFile,
    ]);
  } else {
    await ffmpeg.exec([
      '-framerate', String(fps),
      '-i', 'frame_%06d.png',
      ...vfArg,
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', String(crf),
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputFile,
    ]);
  }

  onProgress?.(95, '读取结果...');
  const data = await ffmpeg.readFile(outputFile);
  const blob = new Blob([new Uint8Array(data as any) as any], { type: getMimeType(format) });

  for (const f of frameFiles) {
    try { await ffmpeg.deleteFile(f); } catch {}
  }
  try { await ffmpeg.deleteFile(outputFile); } catch {}

  onProgress?.(100, '完成');
  return blob;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getQualitySize(q: ExportQuality, orientation: ExportOrientation = 'landscape') {
  return getExportSize(q, orientation);
}
