import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { EXPORT_SIZES } from '../engine';
import type { AssetStore } from './assets';
import type { Stage } from './stage';

export type ExportFps = 30 | 60;
export type ExportQuality = 'standard' | 'high' | 'max';

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'recording' | 'finalizing';
  frame: number;
  total: number;
}

export interface ExportOptions {
  fps: ExportFps;
  quality: ExportQuality;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  /** Human-readable description of how the file was encoded. */
  format: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Frames that were encoded before every map tile had arrived. */
  incompleteFrames: number;
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'ExportCancelled';
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const BITS_PER_PIXEL_FRAME: Record<ExportQuality, number> = { standard: 0.085, high: 0.14, max: 0.22 };

function targetBitrate(width: number, height: number, fps: number, quality: ExportQuality): number {
  // 60 fps frames differ less from each other, so they need fewer bits apiece.
  const fpsFactor = fps > 30 ? 0.72 : 1;
  return Math.round(clamp(width * height * fps * BITS_PER_PIXEL_FRAME[quality] * fpsFactor, 4_000_000, 40_000_000));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

type MuxerCodec = 'avc' | 'hevc' | 'vp9' | 'av1';

interface CodecChoice {
  config: VideoEncoderConfig;
  muxerCodec: MuxerCodec;
  label: string;
}

const CODEC_CANDIDATES: Array<{ codec: string; muxerCodec: MuxerCodec; label: string }> = [
  { codec: 'avc1.640033', muxerCodec: 'avc', label: 'H.264 High' },
  { codec: 'avc1.64002a', muxerCodec: 'avc', label: 'H.264 High' },
  { codec: 'avc1.4d002a', muxerCodec: 'avc', label: 'H.264 Main' },
  { codec: 'avc1.42002a', muxerCodec: 'avc', label: 'H.264 Baseline' },
  { codec: 'avc1.42e02a', muxerCodec: 'avc', label: 'H.264 Baseline' },
  { codec: 'vp09.00.41.08', muxerCodec: 'vp9', label: 'VP9' },
  { codec: 'av01.0.09M.08', muxerCodec: 'av1', label: 'AV1' },
];

export function supportsWebCodecs(): boolean {
  return typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';
}

async function pickCodec(width: number, height: number, fps: number, bitrate: number): Promise<CodecChoice | null> {
  if (!supportsWebCodecs()) return null;
  for (const candidate of CODEC_CANDIDATES) {
    const config: VideoEncoderConfig = {
      codec: candidate.codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'quality',
      ...(candidate.muxerCodec === 'avc' ? { avc: { format: 'avc' as const } } : {}),
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return { config, muxerCodec: candidate.muxerCodec, label: candidate.label };
    } catch {
      // Try the next codec string.
    }
  }
  return null;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new ExportCancelled();
}

function fileBase(stage: Stage): string {
  const name = stage.getProject().name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'routereel';
  return `${name}-${stage.getProject().settings.aspect.replace(':', 'x')}`;
}

/**
 * Renders the animation frame by frame, faster or slower than real time as the machine allows,
 * and encodes it with WebCodecs into an MP4. Falls back to real-time MediaRecorder capture
 * (WebM) in browsers without a usable VideoEncoder.
 */
export async function exportVideo(stage: Stage, assets: AssetStore, options: ExportOptions): Promise<ExportResult> {
  const { width, height } = EXPORT_SIZES[stage.getProject().settings.aspect];
  const { fps, signal, onProgress } = options;
  const total = Math.max(1, Math.round(stage.duration * fps));
  const bitrate = targetBitrate(width, height, fps, options.quality);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create a 2D canvas for export.');

  onProgress({ phase: 'preparing', frame: 0, total });
  await assets.ready(stage.flagCodes());
  if ('fonts' in document) await document.fonts.ready;
  throwIfAborted(signal);

  const codec = await pickCodec(width, height, fps, bitrate);
  throwIfAborted(signal);
  stage.beginExport();
  try {
    if (codec) return await encodeWithWebCodecs(stage, canvas, ctx, codec, { ...options, total, width, height });
    return await recordWithMediaRecorder(stage, canvas, ctx, { ...options, total, width, height, bitrate });
  } finally {
    stage.endExport();
  }
}

interface RunOptions extends ExportOptions {
  total: number;
  width: number;
  height: number;
}

async function encodeWithWebCodecs(
  stage: Stage,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  codec: CodecChoice,
  o: RunOptions,
): Promise<ExportResult> {
  const { fps, total, width, height, signal, onProgress } = o;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: codec.muxerCodec, width, height, frameRate: fps },
    fastStart: 'in-memory',
  });
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (error) {
        failure = failure ?? (error as Error);
      }
    },
    error: (error) => {
      failure = failure ?? error;
    },
  });
  const check = () => {
    throwIfAborted(signal);
    if (failure) throw failure;
  };

  let incompleteFrames = 0;
  try {
    encoder.configure(codec.config);
    const frameDuration = 1_000_000 / fps;
    for (let i = 0; i < total; i++) {
      check();
      const settled = await stage.renderForExport(i / fps);
      check();
      if (!settled) incompleteFrames += 1;
      stage.compose(ctx, width, height);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameDuration), duration: Math.round(frameDuration) });
      try {
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      } finally {
        frame.close();
      }
      // Let the encoder catch up so frames do not pile up in memory.
      while (encoder.encodeQueueSize > 4) {
        await sleep(4);
        check();
      }
      onProgress({ phase: 'rendering', frame: i + 1, total });
      if (i % 3 === 0) await sleep(0);
    }
    onProgress({ phase: 'finalizing', frame: total, total });
    await encoder.flush();
    check();
    muxer.finalize();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  return {
    blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }),
    filename: `${fileBase(stage)}.mp4`,
    format: `MP4 · ${codec.label}`,
    width,
    height,
    fps,
    frames: total,
    incompleteFrames,
  };
}

const RECORDER_TYPES = ['video/mp4;codecs=avc1.640028', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

async function recordWithMediaRecorder(
  stage: Stage,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  o: RunOptions & { bitrate: number },
): Promise<ExportResult> {
  const { fps, total, width, height, signal, onProgress } = o;
  if (typeof MediaRecorder !== 'function' || typeof canvas.captureStream !== 'function') {
    throw new Error('This browser supports neither WebCodecs nor MediaRecorder, so it cannot export video.');
  }
  const mimeType = RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser has no supported video recording format.');

  // Real-time capture cannot wait for tiles, so walk the timeline once first to warm the cache.
  const warmSteps = Math.max(2, Math.ceil(stage.duration * 3));
  for (let i = 0; i <= warmSteps; i++) {
    throwIfAborted(signal);
    await stage.renderForExport((i / warmSteps) * stage.duration, 6000);
    onProgress({ phase: 'preparing', frame: i, total: warmSteps });
  }

  stage.renderNow(0);
  stage.compose(ctx, width, height);
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: o.bitrate });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('The browser stopped the recording.'));
  });

  try {
    recorder.start(500);
    const start = performance.now();
    for (;;) {
      throwIfAborted(signal);
      const elapsed = (performance.now() - start) / 1000;
      const time = Math.min(elapsed, stage.duration);
      stage.renderNow(time);
      stage.compose(ctx, width, height);
      onProgress({ phase: 'recording', frame: Math.min(total, Math.round(time * fps)), total });
      if (elapsed >= stage.duration + 0.15) break;
      await nextFrame();
    }
    onProgress({ phase: 'finalizing', frame: total, total });
    recorder.stop();
    await stopped;
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
  const isMp4 = mimeType.startsWith('video/mp4');
  return {
    blob: new Blob(chunks, { type: mimeType.split(';')[0] }),
    filename: `${fileBase(stage)}.${isMp4 ? 'mp4' : 'webm'}`,
    format: `${isMp4 ? 'MP4' : 'WebM'} · real-time recording`,
    width,
    height,
    fps,
    frames: total,
    incompleteFrames: 0,
  };
}
