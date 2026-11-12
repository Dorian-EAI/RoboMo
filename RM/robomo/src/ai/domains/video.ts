// ===== AI Video Domain — Simulated =====
// 模拟版视频插值：使用 Canvas + 混合算法模拟帧插值效果

import { AIJobImpl } from '../core/job';
import type { AIJob, VideoInterpolateOptions, VideoInterpolateResult, VideoBatchOptions, VideoBatchResult } from '../types';

let jobCounter = 0;

function generateJobId(): string {
  jobCounter++;
  return `vid-job-${Date.now()}-${jobCounter}`;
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

// Cross-fade interpolation between two frames
function crossFadeFrames(
  ctx: CanvasRenderingContext2D,
  img1: HTMLImageElement,
  img2: HTMLImageElement,
  alpha: number,
  w: number,
  h: number,
): void {
  // Draw first frame
  ctx.globalAlpha = 1 - alpha;
  ctx.drawImage(img1, 0, 0, w, h);
  // Draw second frame with opacity
  ctx.globalAlpha = alpha;
  ctx.drawImage(img2, 0, 0, w, h);
  ctx.globalAlpha = 1;
}

// Simple motion-blur style interpolation
function motionBlurInterpolate(
  ctx: CanvasRenderingContext2D,
  img1: HTMLImageElement,
  img2: HTMLImageElement,
  alpha: number,
  w: number,
  h: number,
): void {
  // Base crossfade
  crossFadeFrames(ctx, img1, img2, alpha, w, h);

  // Add slight motion blur effect by blending multiple offset copies
  const blurStrength = 0.15 * Math.sin(alpha * Math.PI); // Max in middle
  if (blurStrength > 0.02) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = blurStrength * 0.3;

    // Horizontal offset layers
    for (let i = -2; i <= 2; i++) {
      if (i === 0) continue;
      const offset = i * 2 * blurStrength;
      ctx.globalAlpha = blurStrength * 0.15;
      ctx.drawImage(img1, offset, 0, w, h);
      ctx.drawImage(img2, -offset, 0, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

/**
 * 视频插值：在两帧之间生成中间帧，输出为 GIF/WebM
 */
export const videoAI = {
  interpolate(options: VideoInterpolateOptions): AIJob<VideoInterpolateResult> {
    const jobId = generateJobId();
    const fps = options.fps || 30;
    const totalFrames = Math.ceil(options.duration * fps);

    const executor = async (): Promise<VideoInterpolateResult> => {
      const [img1, img2] = await Promise.all([
        blobToImage(options.startFrame),
        blobToImage(options.endFrame),
      ]);

      const w = img1.width;
      const h = img1.height;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;

      // Generate all interpolated frames as a GIF using frame-by-frame approach
      // For simulation, we'll create a single animated GIF-like output using data URL
      // In reality, this would use ffmpeg or MediaRecorder

      // Simulate processing time
      const frames: string[] = [];

      for (let i = 0; i <= totalFrames; i++) {
        const alpha = i / totalFrames;
        // Ease-in-out for more natural motion
        const eased = alpha < 0.5
          ? 2 * alpha * alpha
          : 1 - Math.pow(-2 * alpha + 2, 2) / 2;

        ctx.clearRect(0, 0, w, h);

        if (options.model === 'rife') {
          motionBlurInterpolate(ctx, img1, img2, eased, w, h);
        } else {
          crossFadeFrames(ctx, img1, img2, eased, w, h);
        }

        frames.push(canvas.toDataURL('image/png'));
      }

      // In a real implementation, we'd encode these frames into a video
      // For simulation, return the first frame as a placeholder video URL
      // and the frame count info

      // Create a simple "video" by storing frames (in real impl, this would be a video blob)
      const mockVideoUrl = frames[Math.floor(frames.length / 2)]; // Middle frame as preview

      const creditsUsed = options.quality === '4k' ? 20 : options.quality === '1080p' ? 10 : 5;

      return {
        videoUrl: mockVideoUrl,
        duration: options.duration,
        fps,
        creditsUsed,
      };
    };

    const baseDuration = options.quality === '4k' ? 6000 : options.quality === '1080p' ? 4000 : 2500;
    const duration = baseDuration * (options.duration / 2); // Scale with video duration

    return new AIJobImpl<VideoInterpolateResult>(jobId, 'video.interpolate', executor, duration);
  },

  async batchInterpolate(options: VideoBatchOptions): Promise<VideoBatchResult> {
    const { frames, segmentDuration, fps = 30, onProgress } = options;

    if (frames.length < 2) {
      throw new Error('至少需要 2 帧才能进行视频插值');
    }

    const segments = frames.length - 1;
    let totalCredits = 0;
    let totalDuration = 0;

    for (let i = 0; i < segments; i++) {
      const segDur = segmentDuration[i] ?? 1;
      totalDuration += segDur;

      const job = videoAI.interpolate({
        startFrame: frames[i],
        endFrame: frames[i + 1],
        duration: segDur,
        fps,
        quality: options.quality || '1080p',
      });

      job.onProgress((p) => {
        const overallP = ((i + p / 100) / segments) * 100;
        onProgress?.(overallP, i);
      });

      try {
        const result = await job.wait();
        totalCredits += result.creditsUsed;
      } catch (err) {
        console.error(`Segment ${i} failed`, err);
        throw err;
      }
    }

    onProgress?.(100, segments - 1);

    return {
      videoUrl: '', // In real impl, combined video URL
      totalDuration,
      segments,
      creditsUsed: totalCredits,
    };
  },
};
