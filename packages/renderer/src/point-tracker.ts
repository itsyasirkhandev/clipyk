import { execFile, spawn } from "node:child_process";
import { resolve } from "node:path";
import { resolveFfmpegBin } from "./ffmpeg-bin";

export interface TrackPoint2D {
  readonly x: number;
  readonly y: number;
}

export interface TrackedPointSample {
  readonly x: number;
  readonly y: number;
  readonly correlation: number;
  readonly lost: boolean;
}

export interface RigidMotion2D {
  readonly dx: number;
  readonly dy: number;
  readonly scale: number;
  readonly rotationDeg: number;
  readonly fitError: number;
}

export interface TrackFrameSample {
  readonly frame: number;
  readonly timeSec: number;
  readonly points: readonly TrackedPointSample[];
  readonly motion?: RigidMotion2D;
}

export interface TrackVideoOptions {
  readonly points: readonly TrackPoint2D[];
  readonly atSec?: number;
  readonly fps?: number;
  readonly patchRadius?: number;
  readonly searchRadius?: number;
  readonly smoothMs?: number;
  readonly minCorrelation?: number;
  readonly ffmpegPath?: string;
}

export interface TrackVideoResult {
  readonly inputPath: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frameCount: number;
  readonly anchorFrame: number;
  readonly patchRadius: number;
  readonly frames: readonly TrackFrameSample[];
}

function sampleGrayBilinear(
  frame: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const cx = Math.max(0, Math.min(width - 1.001, x));
  const cy = Math.max(0, Math.min(height - 1.001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = y0 * width + x0;
  const p00 = frame[i00] ?? 0;
  const p10 = frame[i00 + 1] ?? p00;
  const p01 = frame[i00 + width] ?? p00;
  const p11 = frame[i00 + width + 1] ?? p00;
  return p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy;
}

function extractPatch(
  frame: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
): Float32Array {
  const size = radius * 2 + 1;
  const out = new Float32Array(size * size);
  let k = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      out[k] = sampleGrayBilinear(frame, width, height, cx + dx, cy + dy);
      k += 1;
    }
  }
  return out;
}

function normalizedCrossCorrelation(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i += 1) {
    meanA += a[i] ?? 0;
    meanB += b[i] ?? 0;
  }
  meanA /= n;
  meanB /= n;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denom = Math.sqrt(denA * denB);
  if (denom < 1e-6) return 0;
  return num / denom;
}

function searchGridPeak(
  evalAt: (px: number, py: number) => number,
  centerX: number,
  centerY: number,
  radius: number,
  step: number,
  initialBest: { x: number; y: number; corr: number },
): { x: number; y: number; corr: number } {
  let { x: bestX, y: bestY, corr: bestCorr } = initialBest;
  for (let dy = -radius; dy <= radius; dy += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      const c = evalAt(centerX + dx, centerY + dy);
      if (c > bestCorr) {
        bestCorr = c;
        bestX = centerX + dx;
        bestY = centerY + dy;
      }
    }
  }
  return { x: bestX, y: bestY, corr: bestCorr };
}

function parabolicSubpixelOffset(cPrev: number, cCenter: number, cNext: number): number {
  const denom = 2 * (cPrev - 2 * cCenter + cNext);
  if (Math.abs(denom) <= 1e-6) return 0;
  return Math.max(-0.5, Math.min(0.5, (cPrev - cNext) / denom));
}

/**
 * Track a single patch from `template` onto `frame` using coarse integer NCC search
 * followed by parabolic sub-pixel refinement.
 */
export function matchPatchInFrame(
  template: Float32Array,
  frame: Uint8Array,
  width: number,
  height: number,
  guessX: number,
  guessY: number,
  patchRadius: number,
  searchRadius: number,
): { x: number; y: number; correlation: number } {
  const gx = Math.round(guessX);
  const gy = Math.round(guessY);
  const step = searchRadius >= 16 ? 2 : 1;

  const evalAt = (px: number, py: number): number => {
    if (
      px < patchRadius ||
      py < patchRadius ||
      px >= width - patchRadius ||
      py >= height - patchRadius
    ) {
      return -2;
    }
    return normalizedCrossCorrelation(
      template,
      extractPatch(frame, width, height, px, py, patchRadius),
    );
  };

  let best = searchGridPeak(evalAt, gx, gy, searchRadius, step, { x: gx, y: gy, corr: -2 });
  if (step > 1) {
    best = searchGridPeak(evalAt, best.x, best.y, 1, 1, best);
  }

  const subX = parabolicSubpixelOffset(
    evalAt(best.x - 1, best.y),
    best.corr,
    evalAt(best.x + 1, best.y),
  );
  const subY = parabolicSubpixelOffset(
    evalAt(best.x, best.y - 1),
    best.corr,
    evalAt(best.x, best.y + 1),
  );

  return {
    x: Number((best.x + subX).toFixed(3)),
    y: Number((best.y + subY).toFixed(3)),
    correlation: Number(Math.max(-1, Math.min(1, best.corr)).toFixed(4)),
  };
}

/** Estimate 2D similarity transform (translation, scale, rotation) from 2+ anchor/current point pairs. */
export function estimateRigidMotion2D(
  anchorPoints: readonly TrackPoint2D[],
  currentPoints: readonly TrackedPointSample[],
): RigidMotion2D | undefined {
  const pairs: Array<{ a: TrackPoint2D; b: TrackedPointSample }> = [];
  for (let i = 0; i < anchorPoints.length; i += 1) {
    const a = anchorPoints[i];
    const b = currentPoints[i];
    if (a && b && !b.lost) pairs.push({ a, b });
  }
  if (pairs.length < 2) return undefined;

  let ax = 0;
  let ay = 0;
  let bx = 0;
  let by = 0;
  for (const p of pairs) {
    ax += p.a.x;
    ay += p.a.y;
    bx += p.b.x;
    by += p.b.y;
  }
  ax /= pairs.length;
  ay /= pairs.length;
  bx /= pairs.length;
  by /= pairs.length;

  let numCos = 0;
  let numSin = 0;
  let denom = 0;
  for (const p of pairs) {
    const dax = p.a.x - ax;
    const day = p.a.y - ay;
    const dbx = p.b.x - bx;
    const dby = p.b.y - by;
    numCos += dax * dbx + day * dby;
    numSin += dax * dby - day * dbx;
    denom += dax * dax + day * day;
  }

  const scale = denom > 1e-6 ? Math.hypot(numCos, numSin) / denom : 1;
  const angleRad = Math.atan2(numSin, numCos);
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  let errSum = 0;
  for (const p of pairs) {
    const dax = p.a.x - ax;
    const day = p.a.y - ay;
    const predX = bx + scale * (cosA * dax - sinA * day);
    const predY = by + scale * (sinA * dax + cosA * day);
    errSum += Math.hypot(predX - p.b.x, predY - p.b.y);
  }

  return {
    dx: Number((bx - ax).toFixed(3)),
    dy: Number((by - ay).toFixed(3)),
    scale: Number(scale.toFixed(4)),
    rotationDeg: Number(((angleRad * 180) / Math.PI).toFixed(3)),
    fitError: Number((errSum / pairs.length).toFixed(3)),
  };
}

interface TrackStepConfig {
  readonly frames: readonly Uint8Array[];
  readonly templates: readonly Float32Array[];
  readonly width: number;
  readonly height: number;
  readonly patchRadius: number;
  readonly searchRadius: number;
  readonly minCorrelation: number;
}

function trackPointsDirection(
  cfg: TrackStepConfig,
  perFrame: TrackedPointSample[][],
  anchorFrame: number,
  dir: 1 | -1,
): void {
  for (let f = anchorFrame + dir; f >= 0 && f < cfg.frames.length; f += dir) {
    const prev = perFrame[f - dir];
    const curBuf = cfg.frames[f];
    if (!prev || !curBuf) continue;
    perFrame[f] = prev.map((prevPt, idx) => {
      const tmpl = cfg.templates[idx];
      if (!tmpl) return { ...prevPt, lost: true };
      const matched = matchPatchInFrame(
        tmpl,
        curBuf,
        cfg.width,
        cfg.height,
        prevPt.x,
        prevPt.y,
        cfg.patchRadius,
        cfg.searchRadius,
      );
      const lost = matched.correlation < cfg.minCorrelation;
      return {
        x: lost ? prevPt.x : matched.x,
        y: lost ? prevPt.y : matched.y,
        correlation: matched.correlation,
        lost,
      };
    });
  }
}

function smoothSinglePoint(
  perFrame: readonly TrackedPointSample[][],
  frameIdx: number,
  ptIdx: number,
  half: number,
  fallback: TrackedPointSample,
): TrackedPointSample {
  let sx = 0;
  let sy = 0;
  let count = 0;
  const lo = Math.max(0, frameIdx - half);
  const hi = Math.min(perFrame.length - 1, frameIdx + half);
  for (let k = lo; k <= hi; k += 1) {
    const sample = perFrame[k]?.[ptIdx];
    if (sample && !sample.lost) {
      sx += sample.x;
      sy += sample.y;
      count += 1;
    }
  }
  if (count === 0) return fallback;
  return {
    ...fallback,
    x: Number((sx / count).toFixed(3)),
    y: Number((sy / count).toFixed(3)),
  };
}

function applyBoxSmoothing(
  perFrame: readonly TrackedPointSample[][],
  smoothFrames: number,
): TrackedPointSample[][] {
  if (smoothFrames <= 0) return perFrame.map((row) => [...row]);
  const half = Math.max(1, Math.floor(smoothFrames / 2));
  return perFrame.map((pts, f) =>
    pts.map((pt, idx) => smoothSinglePoint(perFrame, f, idx, half, pt)),
  );
}

/**
 * Pure-memory 2D point tracker over a sequence of grayscale frames (unit-testable without FFmpeg).
 */
export function trackPointsInGrayFrames(
  frames: readonly Uint8Array[],
  width: number,
  height: number,
  fps: number,
  opts: {
    points: readonly TrackPoint2D[];
    anchorFrame?: number;
    patchRadius?: number;
    searchRadius?: number;
    smoothMs?: number;
    minCorrelation?: number;
  },
): TrackFrameSample[] {
  if (frames.length === 0) throw new Error("Cannot track points on 0 frames.");
  if (opts.points.length === 0) throw new Error("At least one --point x,y is required.");

  const anchorFrame = Math.max(0, Math.min(frames.length - 1, opts.anchorFrame ?? 0));
  const patchRadius = Math.max(4, Math.min(48, Math.round(opts.patchRadius ?? 12)));
  const searchRadius = Math.max(4, Math.min(64, Math.round(opts.searchRadius ?? 20)));
  const minCorrelation = opts.minCorrelation ?? 0.55;

  const anchorBuf = frames[anchorFrame];
  if (!anchorBuf) throw new Error(`Missing anchor frame ${anchorFrame}.`);
  const templates = opts.points.map((pt) =>
    extractPatch(anchorBuf, width, height, pt.x, pt.y, patchRadius),
  );

  const perFrame: TrackedPointSample[][] = Array.from({ length: frames.length }, () => []);
  perFrame[anchorFrame] = opts.points.map((pt) => ({
    x: pt.x,
    y: pt.y,
    correlation: 1,
    lost: false,
  }));

  const stepCfg: TrackStepConfig = {
    frames,
    templates,
    width,
    height,
    patchRadius,
    searchRadius,
    minCorrelation,
  };
  trackPointsDirection(stepCfg, perFrame, anchorFrame, 1);
  trackPointsDirection(stepCfg, perFrame, anchorFrame, -1);

  const smoothFrames = Math.max(0, Math.round(((opts.smoothMs ?? 0) / 1000) * fps));
  const finalFrames = applyBoxSmoothing(perFrame, smoothFrames);

  return finalFrames.map((points, frame) => ({
    frame,
    timeSec: Number((frame / fps).toFixed(3)),
    points,
    motion: estimateRigidMotion2D(opts.points, points),
  }));
}

function probeVideoDimensions(
  ffmpegBin: string,
  inputPath: string,
): Promise<{ width: number; height: number; fps: number }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      ffmpegBin,
      ["-hide_banner", "-i", inputPath],
      { maxBuffer: 2 * 1024 * 1024 },
      (_err, _stdout, stderr) => {
        const dimMatch = /Stream #\d+:\d+.*Video:.*,\s*(\d{2,5})x(\d{2,5})/.exec(stderr);
        const fpsMatch = /(\d+(?:\.\d+)?)\s*fps/.exec(stderr);
        if (!dimMatch?.[1] || !dimMatch[2]) {
          reject(new Error(`Could not probe video dimensions for "${inputPath}".`));
          return;
        }
        resolvePromise({
          width: Number.parseInt(dimMatch[1], 10),
          height: Number.parseInt(dimMatch[2], 10),
          fps: fpsMatch?.[1] ? Number.parseFloat(fpsMatch[1]) : 30,
        });
      },
    );
  });
}

function decodeGrayFrames(
  ffmpegBin: string,
  inputPath: string,
  fps: number,
  width: number,
  height: number,
): Promise<Uint8Array[]> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      ffmpegBin,
      [
        "-v",
        "error",
        "-i",
        inputPath,
        "-vf",
        `fps=${fps}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg gray decode failed (${code}): ${stderr.slice(-300)}`));
        return;
      }
      const all = Buffer.concat(chunks);
      const frameSize = width * height;
      const count = Math.floor(all.length / frameSize);
      const out: Uint8Array[] = [];
      for (let i = 0; i < count; i += 1) {
        out.push(all.subarray(i * frameSize, (i + 1) * frameSize));
      }
      resolvePromise(out);
    });
  });
}

/**
 * Track 1 or more 2D points across a video file using FFmpeg grayscale frames + NCC subpixel matching.
 */
export async function trackPointsInVideo(
  inputPath: string,
  opts: TrackVideoOptions,
): Promise<TrackVideoResult> {
  const absInput = resolve(inputPath);
  const ffmpegBin = opts.ffmpegPath ?? resolveFfmpegBin();
  const meta = await probeVideoDimensions(ffmpegBin, absInput);
  const fps = Math.max(1, Math.min(60, opts.fps ?? Math.round(meta.fps)));
  const frames = await decodeGrayFrames(ffmpegBin, absInput, fps, meta.width, meta.height);
  const anchorFrame = Math.max(0, Math.min(frames.length - 1, Math.round((opts.atSec ?? 0) * fps)));
  const patchRadius = Math.max(4, Math.min(48, Math.round(opts.patchRadius ?? 12)));

  const tracked = trackPointsInGrayFrames(frames, meta.width, meta.height, fps, {
    points: opts.points,
    anchorFrame,
    patchRadius,
    searchRadius: opts.searchRadius,
    smoothMs: opts.smoothMs,
    minCorrelation: opts.minCorrelation,
  });

  return {
    inputPath: absInput,
    width: meta.width,
    height: meta.height,
    fps,
    frameCount: frames.length,
    anchorFrame,
    patchRadius,
    frames: tracked,
  };
}
