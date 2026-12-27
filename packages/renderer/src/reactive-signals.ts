import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";

export interface NormalizedRegion {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface FrameLuminanceSample {
  /** Rec.709 perceptual luminance in 0..1. */
  readonly luminance: number;
  /** Average linear/sRGB color [r, g, b] in 0..1. */
  readonly color: readonly [number, number, number];
}

export interface AdaptiveScrimRecommendation {
  readonly contrastTone: "dark-bg" | "light-bg";
  readonly textColor: "#F8FAFC" | "#0F172A";
  readonly scrimOpacity: number;
}

export interface ReactiveFrameSignal {
  readonly frame: number;
  readonly timeSec: number;
  readonly mediaLuminance: number;
  readonly mediaColor: readonly [number, number, number];
  readonly audioGain: number;
  readonly adaptiveScrim: AdaptiveScrimRecommendation;
}

export interface MediaSignalsReport {
  readonly inputPath: string;
  readonly fps: number;
  readonly durationSec: number;
  readonly region: NormalizedRegion;
  readonly averageLuminance: number;
  readonly peakAudioGain: number;
  readonly recommendedScrim: AdaptiveScrimRecommendation;
  readonly frames: readonly ReactiveFrameSignal[];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Compute Rec.709 perceptual luminance (0..1) and average RGB (0..1) from an RGBA or RGB24 frame.
 * Uses strided sampling for sub-millisecond performance on 1080p frames.
 */
export function computeFrameLuminance(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts: { channels?: 3 | 4; region?: NormalizedRegion; stride?: number } = {},
): FrameLuminanceSample {
  const channels = opts.channels ?? 4;
  const reg = opts.region ?? { x: 0, y: 0, w: 1, h: 1 };
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(clamp01(reg.x) * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(clamp01(reg.y) * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(clamp01(reg.x + reg.w) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(clamp01(reg.y + reg.h) * height)));

  const area = (x1 - x0) * (y1 - y0);
  const stride = Math.max(1, opts.stride ?? (area > 4000 ? Math.floor(Math.sqrt(area / 1000)) : 1));

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  for (let y = y0; y < y1; y += stride) {
    const rowOff = y * width * channels;
    for (let x = x0; x < x1; x += stride) {
      const idx = rowOff + x * channels;
      rSum += (pixels[idx] ?? 0) / 255;
      gSum += (pixels[idx + 1] ?? 0) / 255;
      bSum += (pixels[idx + 2] ?? 0) / 255;
      count += 1;
    }
  }

  if (count === 0) return { luminance: 0, color: [0, 0, 0] };
  const r = rSum / count;
  const g = gSum / count;
  const b = bSum / count;
  const luminance = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
  return { luminance, color: [r, g, b] };
}

/**
 * Recommend an adaptive text color and scrim opacity for overlays/captions based on background luminance.
 */
export function suggestAdaptiveScrim(luminance: number): AdaptiveScrimRecommendation {
  const lum = clamp01(luminance);
  if (lum >= 0.62) {
    return {
      contrastTone: "light-bg",
      textColor: "#0F172A",
      scrimOpacity: Number((0.18 + (lum - 0.62) * 0.35).toFixed(3)),
    };
  }
  const scrimOpacity = lum <= 0.2 ? 0.25 : 0.25 + ((lum - 0.2) / 0.42) * 0.45;
  return {
    contrastTone: "dark-bg",
    textColor: "#F8FAFC",
    scrimOpacity: Number(scrimOpacity.toFixed(3)),
  };
}

function frameRmsWindow(pcm: Float32Array, start: number, end: number): number {
  const len = end - start;
  if (len <= 0) return 0;
  let sq = 0;
  for (let i = start; i < end; i += 1) {
    const s = pcm[i] ?? 0;
    sq += s * s;
  }
  return Math.sqrt(sq / len);
}

function smoothAudioEnvelope(
  rawRms: readonly number[],
  maxRms: number,
  attack: number,
  release: number,
): number[] {
  const out: number[] = [];
  let env = 0;
  for (const r of rawRms) {
    const norm = clamp01(r / maxRms);
    const coeff = norm > env ? attack : release;
    env += (norm - env) * coeff;
    out.push(Number(clamp01(env).toFixed(4)));
  }
  return out;
}

/**
 * Convert mono float PCM samples into a smooth per-frame 0..1 audio gain envelope (RMS + attack/release).
 */
export function sampleAudioEnvelope(
  pcm: Float32Array,
  sampleRate: number,
  fps: number,
  durationSec: number,
  opts: { attack?: number; release?: number } = {},
): number[] {
  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / fps));
  const rawRms: number[] = [];
  let maxRms = 1e-6;

  for (let f = 0; f < totalFrames; f += 1) {
    const start = Math.floor((f / fps) * sampleRate);
    const end = Math.min(pcm.length, start + samplesPerFrame);
    const rms = frameRmsWindow(pcm, start, end);
    rawRms.push(rms);
    if (rms > maxRms) maxRms = rms;
  }

  return smoothAudioEnvelope(rawRms, maxRms, opts.attack ?? 0.65, opts.release ?? 0.22);
}

async function runFfmpegBuffer(ffmpegBin: string, args: readonly string[]): Promise<Buffer> {
  const child = spawn(ffmpegBin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
  const stdoutParts: Buffer[] = [];
  const stderrParts: Buffer[] = [];
  const exitPromise = new Promise<number | null>((res, rej) => {
    child.once("error", rej);
    child.once("close", res);
  });

  await Promise.all([
    (async () => {
      for await (const chunk of child.stdout) {
        stdoutParts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    })(),
    (async () => {
      for await (const chunk of child.stderr) {
        stderrParts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    })(),
  ]);

  const code = await exitPromise;
  if (code !== 0) {
    const stderrText = Buffer.concat(stderrParts).toString("utf8");
    throw new Error(`ffmpeg exited ${code}: ${stderrText.slice(-400)}`);
  }
  return Buffer.concat(stdoutParts);
}

/**
 * Extract per-frame Rec.709 mediaLuminance, average mediaColor, and audioGain envelope from a media file.
 */
export async function extractMediaSignals(
  inputPath: string,
  opts: {
    fps?: number;
    region?: NormalizedRegion;
    ffmpegPath?: string;
    sampleWidth?: number;
    sampleHeight?: number;
  } = {},
): Promise<MediaSignalsReport> {
  const absInput = resolve(inputPath);
  const ffmpegBin = opts.ffmpegPath ?? resolveFfmpegBin();
  const fps = Math.max(1, Math.min(60, opts.fps ?? 15));
  const sampleW = opts.sampleWidth ?? 64;
  const sampleH = opts.sampleHeight ?? 36;
  const region = opts.region ?? { x: 0, y: 0, w: 1, h: 1 };

  const videoBuf = await runFfmpegBuffer(ffmpegBin, [
    "-v",
    "error",
    "-i",
    absInput,
    "-vf",
    `fps=${fps},scale=${sampleW}:${sampleH}:flags=area`,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "pipe:1",
  ]);

  const frameBytes = sampleW * sampleH * 3;
  const frameCount = Math.max(1, Math.floor(videoBuf.length / frameBytes));
  const durationSec = frameCount / fps;

  // Audio may be absent on silent videos; fall back cleanly to zeros.
  let audioEnvelope: number[] = Array.from({ length: frameCount }, () => 0);
  try {
    const pcmBuf = await runFfmpegBuffer(ffmpegBin, [
      "-v",
      "error",
      "-i",
      absInput,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "f32le",
      "pipe:1",
    ]);
    if (pcmBuf.length >= 4) {
      const pcm = new Float32Array(
        pcmBuf.buffer,
        pcmBuf.byteOffset,
        Math.floor(pcmBuf.byteLength / 4),
      );
      audioEnvelope = sampleAudioEnvelope(pcm, 16000, fps, durationSec);
    }
  } catch {
    // Video has no audio stream; leave audioEnvelope as zeros.
  }

  const frames: ReactiveFrameSignal[] = [];
  let lumSum = 0;
  let peakAudio = 0;

  for (let i = 0; i < frameCount; i += 1) {
    const slice = videoBuf.subarray(i * frameBytes, (i + 1) * frameBytes);
    const sample = computeFrameLuminance(slice, sampleW, sampleH, {
      channels: 3,
      region,
      stride: 1,
    });
    const audioGain = audioEnvelope[i] ?? 0;
    lumSum += sample.luminance;
    if (audioGain > peakAudio) peakAudio = audioGain;
    frames.push({
      frame: i,
      timeSec: Number((i / fps).toFixed(3)),
      mediaLuminance: Number(sample.luminance.toFixed(4)),
      mediaColor: [
        Number(sample.color[0].toFixed(4)),
        Number(sample.color[1].toFixed(4)),
        Number(sample.color[2].toFixed(4)),
      ],
      audioGain,
      adaptiveScrim: suggestAdaptiveScrim(sample.luminance),
    });
  }

  const averageLuminance = Number((lumSum / frames.length).toFixed(4));
  return {
    inputPath: absInput,
    fps,
    durationSec: Number(durationSec.toFixed(3)),
    region,
    averageLuminance,
    peakAudioGain: Number(peakAudio.toFixed(4)),
    recommendedScrim: suggestAdaptiveScrim(averageLuminance),
    frames,
  };
}
