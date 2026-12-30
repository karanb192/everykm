import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { EXPORT_SIZES, type AspectRatio } from '../engine';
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
  /** Frames written. Exact for the frame-stepped export, a count of drawn samples for the recording fallback. */
  frames: number;
  /** False for the real-time recording fallback, whose frame pacing depends on the device. */
  frameAccurate: boolean;
  /** Frames captured while map tiles were still missing or had failed to download. */
  incompleteFrames: number;
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'ExportCancelled';
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const BITS_PER_PIXEL_FRAME: Record<ExportQuality, number> = { standard: 0.085, high: 0.14, max: 0.22 };
const MB = 1024 * 1024;
/** A frame that timed out waiting for tiles counts for more than one with a single failed tile. */
const TIMEOUT_WEIGHT = 10;
const BAD_STREAK_LIMIT = 40;
const TILES_KEEP_FAILING = 'Map tiles keep failing to load, so the video would have gaps in it. Check your connection and export again.';
const ENCODER_STALL_MS = 30_000;
/**
 * The muxer holds every encoded chunk, then assembles the file from them, and the Blob handed to
 * the download can copy it once more. So the tab needs about three times the file size at the peak.
 */
const PEAK_FACTOR = 3;
const PEAK_BUDGET_MB = { lowMemory: 360, normal: 1500 };

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function targetBitrate(width: number, height: number, fps: number, quality: ExportQuality): number {
  // 60 fps frames differ less from each other, so they need fewer bits apiece.
  const fpsFactor = fps > 30 ? 0.72 : 1;
  return Math.round(clamp(width * height * fps * BITS_PER_PIXEL_FRAME[quality] * fpsFactor, 4_000_000, 40_000_000));
}

export interface ExportEstimate {
  bytes: number;
  limitBytes: number;
  tooLarge: boolean;
}

/**
 * The finished file is assembled in memory, so its peak has to fit comfortably in the tab.
 * Phones and low-memory laptops get a tighter ceiling.
 */
export function estimateExport(aspect: AspectRatio, seconds: number, fps: ExportFps, quality: ExportQuality): ExportEstimate {
  const { width, height } = EXPORT_SIZES[aspect];
  const bytes = (targetBitrate(width, height, fps, quality) * seconds) / 8;
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const lowMemory = deviceMemory !== undefined ? deviceMemory <= 4 : window.matchMedia?.('(pointer: coarse)').matches === true;
  const limitBytes = ((lowMemory ? PEAK_BUDGET_MB.lowMemory : PEAK_BUDGET_MB.normal) * MB) / PEAK_FACTOR;
  return { bytes, limitBytes, tooLarge: bytes > limitBytes };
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

export interface ExportPlan {
  /** The file Export will produce on this device, or null when it cannot export video at all. */
  container: 'mp4' | 'webm' | null;
  /** False when the export has to record the animation in real time. */
  frameByFrame: boolean;
}

/** What Export will do on this device, so the panel can say so before the button is pressed. */
export async function planExport(aspect: AspectRatio, fps: ExportFps, quality: ExportQuality): Promise<ExportPlan> {
  const { width, height } = EXPORT_SIZES[aspect];
  if (await pickCodec(width, height, fps, targetBitrate(width, height, fps, quality))) return { container: 'mp4', frameByFrame: true };
  const canRecord = typeof MediaRecorder === 'function' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const recorded = canRecord ? RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) : undefined;
  if (!recorded) return { container: null, frameByFrame: false };
  return { container: recorded.startsWith('video/mp4') ? 'mp4' : 'webm', frameByFrame: false };
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new ExportCancelled();
}

/** Lets a cancel or a timeout interrupt a wait that has no cancellation of its own. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs?: number, what = 'A step'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new ExportCancelled());
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };
    const onAbort = () => {
      cleanup();
      reject(new ExportCancelled());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs) {
      timer = setTimeout(() => {
        cleanup();
        reject(new Error(`${what} took too long.`));
      }, timeoutMs);
    }
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

/** Waits for something nice to have. A timeout is ignored, a cancel is not. */
async function optional(promise: Promise<unknown>, signal: AbortSignal, timeoutMs: number): Promise<void> {
  try {
    await abortable(promise, signal, timeoutMs);
  } catch (error) {
    if (error instanceof ExportCancelled) throw error;
  }
}

function fileBase(stage: Stage): string {
  const name = stage.getProject().name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'jetlagged-goose';
  return `${name}-${stage.getProject().settings.aspect.replace(':', 'x')}`;
}

/**
 * Renders the animation frame by frame, faster or slower than real time as the machine allows,
 * and encodes it with WebCodecs into an MP4. Falls back to real-time MediaRecorder capture
 * (usually WebM) in browsers without a usable VideoEncoder.
 */
export async function exportVideo(stage: Stage, assets: AssetStore, options: ExportOptions): Promise<ExportResult> {
  const settings = stage.getProject().settings;
  const { width, height } = EXPORT_SIZES[settings.aspect];
  const { fps, signal, onProgress } = options;
  const total = Math.max(1, Math.round(stage.duration * fps));
  const bitrate = targetBitrate(width, height, fps, options.quality);

  const estimate = estimateExport(settings.aspect, stage.duration, fps, options.quality);
  if (estimate.tooLarge) {
    throw new Error(
      `This video would be about ${Math.round(estimate.bytes / MB)} MB, more than this device can safely build in memory. Choose a lower quality, 30 fps or a shorter length.`,
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create a 2D canvas for export.');

  onProgress({ phase: 'preparing', frame: 0, total });
  await optional(assets.ready(stage.flagCodes()), signal, 8000);
  if ('fonts' in document) await optional(document.fonts.ready, signal, 5000);
  const codec = await abortable(pickCodec(width, height, fps, bitrate), signal, 10000, 'Choosing a video codec').catch((error) => {
    if (error instanceof ExportCancelled) throw error;
    return null;
  });

  try {
    stage.beginExport();
    const run: RunOptions = { ...options, total, width, height, bitrate };
    const result = codec
      ? await encodeWithWebCodecs(stage, canvas, ctx, codec, run)
      : await recordWithMediaRecorder(stage, canvas, ctx, run);
    // A cancel that lands during finalisation must not hand back a file.
    throwIfAborted(signal);
    if (result.blob.size === 0) throw new Error('The browser produced an empty video. Try again, or use a different browser.');
    return result;
  } finally {
    stage.endExport();
  }
}

interface RunOptions extends ExportOptions {
  total: number;
  width: number;
  height: number;
  bitrate: number;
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
  const cancelled = () => signal.aborted;

  let incompleteFrames = 0;
  let badStreak = 0;
  try {
    encoder.configure(codec.config);
    const frameDuration = 1_000_000 / fps;
    for (let i = 0; i < total; i++) {
      check();
      const render = await stage.renderForExport(i / fps, { cancelled });
      check();
      if (!render.settled || render.failedTiles > 0) {
        incompleteFrames += 1;
        badStreak += render.settled ? 1 : TIMEOUT_WEIGHT;
        if (badStreak >= BAD_STREAK_LIMIT) {
          throw new Error(TILES_KEEP_FAILING);
        }
      } else {
        badStreak = 0;
      }
      stage.compose(ctx, width, height);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameDuration), duration: Math.round(frameDuration) });
      try {
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      } finally {
        frame.close();
      }
      // Let the encoder catch up so frames do not pile up in memory.
      // A stall is a queue that has not shrunk for a while. A late timer alone is not one: a
      // background tab can sleep far past the deadline while the encoder keeps working.
      let progressAt = performance.now();
      let queued = encoder.encodeQueueSize;
      while (queued > 4) {
        await sleep(4);
        check();
        const now = encoder.encodeQueueSize;
        if (now < queued) progressAt = performance.now();
        else if (performance.now() - progressAt > ENCODER_STALL_MS) {
          throw new Error('The video encoder stopped responding. Try a lower quality or another browser.');
        }
        queued = now;
      }
      onProgress({ phase: 'rendering', frame: i + 1, total });
      if (i % 3 === 0) await sleep(0);
    }
    onProgress({ phase: 'finalizing', frame: total, total });
    await abortable(encoder.flush(), signal, 120_000, 'Finishing the video');
    check();
    muxer.finalize();
  } finally {
    // Closing also rejects a flush that a cancel interrupted.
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
    frameAccurate: true,
    incompleteFrames,
  };
}

// WebM first: it is the recording format Chrome and Firefox handle best. Safari only offers MP4.
const RECORDER_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.640028', 'video/mp4'];

async function recordWithMediaRecorder(
  stage: Stage,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  o: RunOptions,
): Promise<ExportResult> {
  const { fps, width, height, signal, onProgress } = o;
  if (typeof MediaRecorder !== 'function' || typeof canvas.captureStream !== 'function') {
    throw new Error('This browser supports neither WebCodecs nor MediaRecorder, so it cannot export video.');
  }
  const mimeType = RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser has no supported video recording format.');
  const cancelled = () => signal.aborted;

  // Real-time capture cannot wait for tiles, so walk the timeline once first to warm the cache.
  const warmSteps = Math.max(2, Math.ceil(stage.duration * 3));
  let coldSteps = 0;
  for (let i = 0; i <= warmSteps; i++) {
    throwIfAborted(signal);
    const render = await stage.renderForExport((i / warmSteps) * stage.duration, { timeoutMs: 6000, cancelled });
    if (!render.settled || render.failedTiles > 0) coldSteps += 1;
    onProgress({ phase: 'preparing', frame: i, total: warmSteps });
  }
  throwIfAborted(signal);
  // The recording cannot wait for tiles, so a map that mostly failed to load here would be recorded as it is.
  if (coldSteps > warmSteps / 2) throw new Error(TILES_KEEP_FAILING);

  stage.renderNow(0);
  stage.compose(ctx, width, height);
  // With a rate of 0 the stream takes a frame only when asked, so every frame that is drawn is
  // recorded. Left to sample by itself, the browser grabs almost nothing from a canvas that is
  // not on the page while the main thread is busy rendering.
  const manual = canvas.captureStream(0);
  const manualTrack = manual.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
  const pushFrame =
    typeof manualTrack?.requestFrame === 'function'
      ? () => manualTrack.requestFrame!()
      : typeof (manual as MediaStream & { requestFrame?: () => void }).requestFrame === 'function'
        ? () => (manual as MediaStream & { requestFrame: () => void }).requestFrame()
        : null;
  let stream = manual;
  if (!pushFrame) {
    manual.getTracks().forEach((track) => track.stop());
    stream = canvas.captureStream(fps);
  }
  const chunks: Blob[] = [];
  let samples = 0;
  let recorder: MediaRecorder | null = null;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: o.bitrate });
    let recorderError: Error | null = null;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder!.onstop = () => resolve();
      recorder!.onerror = () => {
        recorderError = new Error('The browser stopped the recording.');
        resolve();
      };
    });

    recorder.start(500);
    pushFrame?.();
    const start = performance.now();
    const expectedSamples = Math.max(1, Math.round(stage.duration * fps));
    let lastDue = -1;
    for (;;) {
      throwIfAborted(signal);
      if (recorderError) throw recorderError;
      if (document.hidden) {
        throw new Error('Recording stopped because this tab was hidden. Keep it visible and export again.');
      }
      const elapsed = (performance.now() - start) / 1000;
      const time = Math.min(elapsed, stage.duration);
      // Animation frames arrive at the display's rate (60 or 120 Hz), so draw only when the
      // chosen frame rate is due. Otherwise a 30 fps export records 120 fps on a 120 Hz screen.
      const due = Math.round(elapsed * fps);
      if (due > lastDue) {
        lastDue = due;
        stage.renderNow(time);
        stage.compose(ctx, width, height);
        pushFrame?.();
        samples += 1;
        onProgress({ phase: 'recording', frame: Math.min(expectedSamples, Math.round(time * fps)), total: expectedSamples });
      }
      if (elapsed >= stage.duration + 0.15) break;
      // A hidden tab stops animation frames; the timeout keeps the loop alive so it can notice.
      await Promise.race([new Promise<number>((resolve) => requestAnimationFrame(resolve)), sleep(250)]);
    }
    onProgress({ phase: 'finalizing', frame: expectedSamples, total: expectedSamples });
    recorder.stop();
    await abortable(stopped, signal, 20_000, 'Finishing the recording');
    if (recorderError) throw recorderError;
    throwIfAborted(signal);
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }

  const isMp4 = mimeType.startsWith('video/mp4');
  const achieved = Math.max(1, Math.round(samples / Math.max(0.1, stage.duration)));
  return {
    blob: new Blob(chunks, { type: mimeType.split(';')[0] }),
    filename: `${fileBase(stage)}.${isMp4 ? 'mp4' : 'webm'}`,
    format: `${isMp4 ? 'MP4' : 'WebM'} · recorded in real time at about ${Math.min(fps, achieved)} fps`,
    width,
    height,
    fps,
    frames: samples,
    frameAccurate: false,
    incompleteFrames: coldSteps,
  };
}
