// ===== AI Image Domain — Simulated =====
// 模拟版图像增强：使用 Canvas 滤镜模拟 AI 增强效果

import { AIJobImpl } from '../core/job';
import type { AIJob, ImageEnhanceOptions, ImageEnhanceResult, ImageStyleOptions } from '../types';

let jobCounter = 0;

function generateJobId(): string {
  jobCounter++;
  return `img-job-${Date.now()}-${jobCounter}`;
}

async function blobToImage(blob: Blob | string): Promise<HTMLImageElement> {
  const url = typeof blob === 'string' ? blob : URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      resolve(img);
      if (typeof blob !== 'string') URL.revokeObjectURL(url);
    };
    img.onerror = reject;
    img.src = url;
  });
}

function applyEnhancement(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  quality: string,
  style: string,
): void {
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Quality-based sharpen/contrast boost
  const contrastBoost = quality === 'ultra' ? 1.2 : quality === 'high' ? 1.1 : quality === 'medium' ? 1.05 : 1;
  const brightnessBoost = quality === 'ultra' ? 10 : quality === 'high' ? 5 : 2;

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    // Contrast
    r = ((r / 255 - 0.5) * contrastBoost + 0.5) * 255;
    g = ((g / 255 - 0.5) * contrastBoost + 0.5) * 255;
    b = ((b / 255 - 0.5) * contrastBoost + 0.5) * 255;

    // Brightness
    r += brightnessBoost;
    g += brightnessBoost;
    b += brightnessBoost;

    // Style-specific adjustments
    if (style === 'cyberpunk') {
      // Boost cyan and magenta
      r = Math.min(255, r * 1.1 + 10);
      g = Math.min(255, g * 0.95);
      b = Math.min(255, b * 1.2 + 15);
    } else if (style === 'cinematic') {
      // Teal and orange
      r = Math.min(255, r * 1.15);
      g = Math.min(255, g * 0.95);
      b = Math.min(255, b * 1.1);
    } else if (style === 'anime') {
      // Bright, saturated, smooth
      r = Math.min(255, r * 1.05 + 8);
      g = Math.min(255, g * 1.05 + 8);
      b = Math.min(255, b * 1.05 + 8);
    }

    data[i] = Math.max(0, Math.min(255, r));
    data[i + 1] = Math.max(0, Math.min(255, g));
    data[i + 2] = Math.max(0, Math.min(255, b));
  }

  ctx.putImageData(imgData, 0, 0);

  // Vignette effect for cinematic styles
  if (style === 'cinematic' || style === 'cyberpunk') {
    const gradient = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  }
}

export const imageAI = {
  enhance(options: ImageEnhanceOptions): AIJob<ImageEnhanceResult> {
    const jobId = generateJobId();
    const quality = options.quality || 'medium';
    const style = options.style || 'realistic';
    const scale = quality === 'ultra' ? 2 : quality === 'high' ? 1.5 : quality === 'medium' ? 1.2 : 1;

    const executor = async (): Promise<ImageEnhanceResult> => {
      const img = await blobToImage(options.image);

      const canvas = document.createElement('canvas');
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      canvas.width = w;
      canvas.height = h;

      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      // Apply enhancement filters
      applyEnhancement(canvas, ctx, quality, style);

      // Additional quality passes for higher tiers
      if (quality === 'high' || quality === 'ultra') {
        // Simulate additional processing time
        await new Promise(r => setTimeout(r, 500));
      }

      const image = canvas.toDataURL('image/png');
      const creditsUsed = quality === 'ultra' ? 8 : quality === 'high' ? 4 : quality === 'medium' ? 2 : 1;

      return {
        image,
        width: w,
        height: h,
        creditsUsed,
      };
    };

    const duration = quality === 'ultra' ? 4000 : quality === 'high' ? 3000 : quality === 'medium' ? 2000 : 1500;
    return new AIJobImpl<ImageEnhanceResult>(jobId, 'image.enhance', executor, duration);
  },

  style(options: ImageStyleOptions): AIJob<ImageEnhanceResult> {
    const jobId = generateJobId();

    const executor = async (): Promise<ImageEnhanceResult> => {
      const img = await blobToImage(options.image);
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);

      applyEnhancement(canvas, ctx, 'high', options.style);

      return {
        image: canvas.toDataURL('image/png'),
        width: img.width,
        height: img.height,
        creditsUsed: 3,
      };
    };

    return new AIJobImpl<ImageEnhanceResult>(jobId, 'image.style', executor, 2500);
  },
};
