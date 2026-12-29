/**
 * Pure deterministic video/GIF byte-cap planner.
 *
 * Algorithm ported from KingMrock/video-shrink (`src-tauri/src/plan.rs`, MIT License).
 * Zero Node built-ins so both the CLI and web editor run the exact same math.
 */

import type {
  ShrinkCodec,
  ShrinkContainer,
  ShrinkLook,
  ShrinkMode,
  ShrinkQuality,
} from "./presets";

export const SHRINK_LADDER = [2160, 1440, 1080, 900, 720, 540, 480, 360, 240] as const;
export const GIF_LADDER = [720, 640, 540, 480, 360, 270, 240, 180] as const;

const FILL_FACTOR = 0.985;
const MIN_VIDEO_BPS = 50_000;
const HALVE_FPS_BELOW = 0.032;
const GIF_BYTES_PER_PIXEL_FRAME = 0.16;
const UNDERFILLED_THRESHOLD = 0.65;

export interface ShrinkDim {
  readonly width: number;
  readonly height: number;
}

export interface ShrinkMediaInfo {
  readonly bytes: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly codec: string;
  readonly videoIndex: number;
  readonly videoBps: number;
  readonly audioIndex: number | null;
  readonly singleChannel: boolean;
  readonly audioBps: number;
  readonly audioCodec: string;
  readonly hdr: boolean;
  readonly transfer: string;
  readonly pixFmt: string;
  readonly matrix: string;
  readonly fullRange: boolean;
  readonly turn: number;
  readonly mirrored: boolean;
  readonly interlaced: boolean;
}

export interface ShrinkOptions {
  readonly mode?: ShrinkMode;
  readonly targetBytes?: number;
  readonly res?: "auto" | "source" | number;
  readonly fps?: "auto" | number;
  readonly codec?: ShrinkCodec;
  readonly container?: ShrinkContainer;
  readonly audio?: "auto" | "none";
  readonly gpu?: boolean;
  readonly quality?: ShrinkQuality;
  readonly start?: number;
  readonly end?: number;
  readonly copy?: boolean;
}

export interface ShrinkPlan {
  readonly codec: ShrinkCodec | "gif";
  readonly container: ShrinkContainer;
  readonly containers: readonly ShrinkContainer[];
  readonly fps: number;
  readonly start: number;
  readonly duration: number;
  readonly trimmed: boolean;
  readonly overhead: number;
  readonly warning: string;
  readonly error: string;
  readonly targetBytes: number;
  readonly fitsAlready: boolean;
  readonly copy: boolean;
  readonly dim: ShrinkDim;
  readonly maxBytes: number;
  readonly estimate: number;
  readonly look: ShrinkLook;
  readonly videoBps: number;
  readonly audioBps: number;
  readonly monoAudio: boolean;
}

export function shortEdge(dim: ShrinkDim): number {
  return Math.min(dim.width, dim.height);
}

export function dimPixels(dim: ShrinkDim): number {
  return dim.width * dim.height;
}

export function scaleToShortEdge(
  info: Pick<ShrinkMediaInfo, "width" | "height">,
  side: number,
): ShrinkDim {
  const short = Math.min(info.width, info.height);
  if (short <= 0) return { width: 2, height: 2 };
  const k = Math.min(1, side / short);
  const even = (v: number): number => Math.max(2, Math.round((v * k) / 2) * 2);
  return { width: even(info.width), height: even(info.height) };
}

function codecEfficiency(codec: string): number {
  switch (codec) {
    case "h265":
    case "hevc":
      return 0.65;
    case "av1":
      return 0.55;
    case "vp9":
      return 0.68;
    default:
      return 1;
  }
}

function sourceScaleBps(info: ShrinkMediaInfo, dim: ShrinkDim, fps: number, codec: string): number {
  const srcPixels = Math.max(1, info.width * info.height);
  const srcFps = Math.max(1, info.fps);
  return (
    info.videoBps *
    Math.pow(dimPixels(dim) / srcPixels, 0.75) *
    Math.pow(fps / srcFps, 0.6) *
    (codecEfficiency(codec) / codecEfficiency(info.codec))
  );
}

function comfortBps(info: ShrinkMediaInfo, dim: ShrinkDim, fps: number, codec: string): number {
  const typical =
    4.5e6 *
    Math.pow(dimPixels(dim) / (1920 * 1080), 0.75) *
    Math.pow(fps / 30, 0.6) *
    codecEfficiency(codec);
  return Math.min(typical, 0.7 * sourceScaleBps(info, dim, fps, codec));
}

const COPY_AUDIO_CODECS = new Set(["", "aac", "mp3", "ac3", "eac3", "opus"]);
const COPY_PIX_FMTS = new Set(["yuv420p", "yuvj420p"]);

function isCodecCopyCompatible(codec: ShrinkCodec | "gif", srcCodec: string): boolean {
  return (codec === "h264" && srcCodec === "h264") || (codec === "h265" && srcCodec === "hevc");
}

function isAutoResOpt(res: ShrinkOptions["res"]): boolean {
  return res === undefined || res === "auto" || res === "source";
}

function isAutoFpsOpt(fps: ShrinkOptions["fps"]): boolean {
  return fps === undefined || fps === "auto" || fps <= 0;
}

function isOptsCopyCompatible(opts: ShrinkOptions): boolean {
  const containerOk = opts.container === undefined || opts.container === "mp4";
  return opts.audio !== "none" && containerOk && isAutoResOpt(opts.res) && isAutoFpsOpt(opts.fps);
}

function isStreamCopyCompatible(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  codec: ShrinkCodec | "gif",
): boolean {
  if (info.hdr || !isCodecCopyCompatible(codec, info.codec)) return false;
  if (!COPY_PIX_FMTS.has(info.pixFmt) || !COPY_AUDIO_CODECS.has(info.audioCodec)) return false;
  return isOptsCopyCompatible(opts);
}

function resolveCodecAndContainers(
  isGif: boolean,
  requestedCodec: ShrinkCodec | undefined,
): { codec: ShrinkCodec | "gif"; containers: readonly ShrinkContainer[] } {
  if (isGif) return { codec: "gif", containers: ["gif"] };
  switch (requestedCodec) {
    case "h265":
      return { codec: "h265", containers: ["mp4", "mov", "mkv"] };
    case "av1":
      return { codec: "av1", containers: ["mp4", "webm", "mkv"] };
    case "vp9":
      return { codec: "vp9", containers: ["webm", "mp4", "mkv"] };
    default:
      return { codec: "h264", containers: ["mp4", "mov", "mkv"] };
  }
}

function containerOverhead(duration: number, rate: number, hasAudio: boolean): number {
  return 6000 + duration * (rate * 14 + (hasAudio ? 470 : 0));
}

function budgetAudioBps(info: ShrinkMediaInfo, hasAudio: boolean, totalBudget: number): number {
  if (!hasAudio) return 0;
  const clamped = Math.min(128e3, Math.max(48e3, 0.09 * totalBudget));
  const capped = Math.min(clamped, 0.15 * totalBudget, info.audioBps > 0 ? info.audioBps : 128e3);
  return Math.max(24e3, capped);
}

function pickGifFps(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  baseFps: number,
  bytesPerSec: number,
): number {
  if (opts.fps !== undefined && opts.fps !== "auto") {
    return Math.min(30, baseFps);
  }
  const ideal = bytesPerSec >= 600_000 ? 15 : bytesPerSec >= 250_000 ? 12 : 10;
  return Math.min(ideal, info.fps);
}

function estimateGifBytes(dim: ShrinkDim, rate: number, duration: number): number {
  return dimPixels(dim) * rate * duration * GIF_BYTES_PER_PIXEL_FRAME;
}

function pickGifDim(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  base: ShrinkPlan,
  fps: number,
  targetBytes: number,
): ShrinkDim {
  if (opts.res !== undefined && opts.res !== "auto") return base.dim;
  const short = Math.min(info.width, info.height);
  const smallest = GIF_LADDER[GIF_LADDER.length - 1] ?? 180;
  const fallback =
    short < smallest
      ? { width: info.width, height: info.height }
      : scaleToShortEdge(info, smallest);
  for (const rung of GIF_LADDER) {
    if (rung > short) continue;
    const cand = scaleToShortEdge(info, rung);
    if (estimateGifBytes(cand, fps, base.duration) <= targetBytes * 0.92) {
      return cand;
    }
  }
  return fallback;
}

function gifLookForShortEdge(s: number): ShrinkLook {
  if (s >= 480) return "good";
  if (s >= 360) return "ok";
  if (s >= 240) return "soft";
  return "blocky";
}

function planGif(info: ShrinkMediaInfo, opts: ShrinkOptions, base: ShrinkPlan): ShrinkPlan {
  const targetBytes = Math.floor(opts.targetBytes ?? 0);
  if (targetBytes <= 0) return { ...base, error: "Enter a target size." };
  const fps = pickGifFps(info, opts, base.fps, targetBytes / base.duration);
  const dim = pickGifDim(info, opts, base, fps, targetBytes);
  const estimate = Math.min(estimateGifBytes(dim, fps, base.duration), targetBytes * 0.96);
  const warning =
    base.duration > 30 ? "Long GIFs need lower resolution. Trim the clip for sharper results." : "";
  return {
    ...base,
    fps,
    dim,
    targetBytes,
    maxBytes: targetBytes,
    estimate,
    look: gifLookForShortEdge(shortEdge(dim)),
    warning,
  };
}

function rateLook(ratio: number): ShrinkLook {
  if (ratio >= 0.9) return "good";
  if (ratio >= 0.55) return "ok";
  if (ratio >= 0.3) return "soft";
  return "blocky";
}

function comfortFloorForRung(
  info: ShrinkMediaInfo,
  dim: ShrinkDim,
  s: number,
  rate: number,
  codec: ShrinkCodec | "gif",
): number {
  if (s > 1080) return 0.85;
  if (s > 720 && rate >= 48) {
    return sourceScaleBps(info, dim, rate, codec) > 60e6 ? 0.75 : 0.55;
  }
  return 0.44;
}

function fitResolutionForRate(args: {
  info: ShrinkMediaInfo;
  opts: ShrinkOptions;
  codec: ShrinkCodec | "gif";
  duration: number;
  hasAudio: boolean;
  maxBytes: number;
  side: number;
  rate: number;
  need: number;
}): { dim: ShrinkDim; audioBps: number; room: number } {
  const { info, opts, codec, duration, hasAudio, maxBytes, side, rate, need } = args;
  const budget =
    ((maxBytes * FILL_FACTOR - containerOverhead(duration, rate, hasAudio)) * 8) / duration;
  const audioBps = budgetAudioBps(info, hasAudio, budget);
  const room = budget - audioBps;
  if (opts.res !== undefined && opts.res !== "auto") {
    return { dim: scaleToShortEdge(info, side), audioBps, room };
  }
  const short = Math.min(info.width, info.height);
  const rungs = [short, ...SHRINK_LADDER.filter((r) => r < short)];
  let dim = scaleToShortEdge(info, side);
  for (const s of rungs) {
    dim = scaleToShortEdge(info, s);
    const floor = comfortFloorForRung(info, dim, s, rate, codec);
    if (comfortBps(info, dim, rate, codec) * need * floor <= room) break;
  }
  return { dim, audioBps, room };
}

interface BasePlanContext {
  readonly mode: ShrinkMode;
  readonly isGif: boolean;
  readonly codec: ShrinkCodec | "gif";
  readonly side: number;
  readonly short: number;
  readonly hasAudio: boolean;
  readonly base: ShrinkPlan;
}

function resolveContainer(
  requested: ShrinkContainer | undefined,
  containers: readonly ShrinkContainer[],
): ShrinkContainer {
  if (requested !== undefined && containers.includes(requested)) return requested;
  return containers[0] ?? "mp4";
}

function resolveTimingAndRate(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
): { start: number; duration: number; fps: number } {
  const start = Math.max(0, opts.start ?? 0);
  const end = opts.end ? Math.min(opts.end, info.duration) : info.duration;
  const requestedFps = typeof opts.fps === "number" && opts.fps > 0 ? opts.fps : info.fps;
  return { start, duration: end - start, fps: Math.min(requestedFps, info.fps) };
}

function buildBasePlanContext(info: ShrinkMediaInfo, opts: ShrinkOptions): BasePlanContext {
  const mode: ShrinkMode = opts.mode ?? "size";
  const isGif = mode === "gif";
  const { codec, containers } = resolveCodecAndContainers(isGif, opts.codec);
  const container = resolveContainer(opts.container, containers);
  const short = Math.min(info.width, info.height);
  const side = typeof opts.res === "number" && opts.res > 0 ? opts.res : short;
  const hasAudio = !isGif && info.audioIndex !== null && opts.audio !== "none";
  const { start, duration, fps } = resolveTimingAndRate(info, opts);
  const base: ShrinkPlan = {
    codec,
    container,
    containers,
    fps,
    start,
    duration,
    trimmed: duration < info.duration - 0.01,
    overhead: isGif ? 0 : containerOverhead(duration, fps, hasAudio),
    warning: "",
    error: "",
    targetBytes: 0,
    fitsAlready: false,
    copy: false,
    dim: scaleToShortEdge(info, side),
    maxBytes: 0,
    estimate: 0,
    look: "good",
    videoBps: 0,
    audioBps: 0,
    monoAudio: false,
  };
  return { mode, isGif, codec, side, short, hasAudio, base };
}

function shouldHalveFps(args: {
  info: ShrinkMediaInfo;
  opts: ShrinkOptions;
  codec: ShrinkCodec | "gif";
  short: number;
  chosenFps: number;
  fitted: { dim: ShrinkDim; room: number };
  need: number;
}): boolean {
  const { info, opts, codec, short, chosenFps, fitted, need } = args;
  const autoRes = opts.res === undefined || opts.res === "auto";
  const autoFps = opts.fps === undefined || opts.fps === "auto";
  if (!autoRes || !autoFps || info.fps < 50) return false;
  if (shortEdge(fitted.dim) < Math.min(540, short)) return true;
  if (shortEdge(fitted.dim) >= Math.min(720, short)) return false;
  const bpp = fitted.room / (dimPixels(fitted.dim) * chosenFps * codecEfficiency(codec));
  return bpp < HALVE_FPS_BELOW * need;
}

function tryStreamCopyPlan(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  ctx: BasePlanContext,
  targetBytes: number,
  fitsAlready: boolean,
): ShrinkPlan | null {
  const untouched = fitsAlready && ctx.base.start === 0 && ctx.base.duration === info.duration;
  if (!untouched || opts.copy === false || !isStreamCopyCompatible(info, opts, ctx.codec)) {
    return null;
  }
  return {
    ...ctx.base,
    targetBytes,
    fitsAlready: true,
    copy: true,
    dim: { width: info.width, height: info.height },
    maxBytes: targetBytes,
    estimate: info.bytes,
    look: "good",
    videoBps: info.videoBps,
    audioBps: info.audioBps,
  };
}

function finalizeSizePlan(args: {
  info: ShrinkMediaInfo;
  ctx: BasePlanContext;
  targetBytes: number;
  maxBytes: number;
  fitsAlready: boolean;
  chosenFps: number;
  fitted: { dim: ShrinkDim; audioBps: number; room: number };
}): ShrinkPlan {
  const { info, ctx, targetBytes, maxBytes, fitsAlready, chosenFps, fitted } = args;
  const { base, codec, hasAudio } = ctx;
  if (fitted.room < MIN_VIDEO_BPS) {
    return {
      ...base,
      targetBytes,
      fitsAlready,
      maxBytes,
      error: fitsAlready
        ? "This video is already under the limit and cannot go much smaller."
        : "This video is too long for that size. Pick a bigger target or a shorter clip.",
    };
  }
  const finalOverhead = containerOverhead(base.duration, chosenFps, hasAudio);
  const videoBps = Math.min(
    fitted.room,
    Math.max(MIN_VIDEO_BPS, sourceScaleBps(info, fitted.dim, chosenFps, codec)),
  );
  const estimate = ((videoBps + fitted.audioBps) * base.duration) / 8 + finalOverhead;
  const ratio = videoBps / Math.max(1, comfortBps(info, fitted.dim, chosenFps, codec));
  const warning =
    !fitsAlready && estimate >= info.bytes
      ? "This would not make the file smaller. Lower the resolution or quality."
      : "";
  return {
    ...base,
    fps: chosenFps,
    overhead: finalOverhead,
    targetBytes,
    fitsAlready,
    dim: fitted.dim,
    maxBytes,
    videoBps,
    audioBps: fitted.audioBps,
    estimate,
    look: rateLook(ratio),
    warning,
  };
}

function planSizeMode(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  ctx: BasePlanContext,
  need: number,
): ShrinkPlan {
  const targetBytes = Math.floor(opts.targetBytes ?? 0);
  if (targetBytes <= 0) return { ...ctx.base, error: "Enter a target size." };
  const fitsAlready = !ctx.base.trimmed && info.bytes <= targetBytes;
  const copyPlan = tryStreamCopyPlan(info, opts, ctx, targetBytes, fitsAlready);
  if (copyPlan) return copyPlan;

  const maxBytes = Math.min(targetBytes, info.bytes);
  const fitArgs = {
    info,
    opts,
    codec: ctx.codec,
    duration: ctx.base.duration,
    hasAudio: ctx.hasAudio,
    maxBytes,
    side: ctx.side,
    need,
  };
  let chosenFps = ctx.base.fps;
  let fitted = fitResolutionForRate({ ...fitArgs, rate: chosenFps });
  if (shouldHalveFps({ info, opts, codec: ctx.codec, short: ctx.short, chosenFps, fitted, need })) {
    chosenFps = info.fps / 2;
    fitted = fitResolutionForRate({ ...fitArgs, rate: chosenFps });
  }
  return finalizeSizePlan({ info, ctx, targetBytes, maxBytes, fitsAlready, chosenFps, fitted });
}

function planQualityMode(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  ctx: BasePlanContext,
): ShrinkPlan {
  const { base, codec, hasAudio } = ctx;
  const qualityMult = opts.quality === "high" ? 1.4 : opts.quality === "low" ? 0.55 : 1;
  const videoBps = Math.max(
    MIN_VIDEO_BPS,
    comfortBps(info, base.dim, base.fps, codec) * qualityMult,
  );
  const audioBps = budgetAudioBps(info, hasAudio, opts.quality === "low" ? 700e3 : 2e6);
  const estimate = ((videoBps + audioBps) * base.duration) / 8 + base.overhead;
  const ratio = videoBps / Math.max(1, comfortBps(info, base.dim, base.fps, codec));
  const warning =
    estimate >= info.bytes
      ? "This would not make the file smaller. Lower the resolution or quality."
      : "";
  return {
    ...base,
    videoBps,
    audioBps,
    estimate,
    look: rateLook(ratio),
    warning,
  };
}

function planForNeed(info: ShrinkMediaInfo, opts: ShrinkOptions, need: number): ShrinkPlan {
  const ctx = buildBasePlanContext(info, opts);
  if (ctx.base.duration < 0.1) {
    return { ...ctx.base, error: "The end of the clip must come after its start." };
  }
  if (ctx.isGif) return planGif(info, opts, ctx.base);
  if (ctx.mode === "size") return planSizeMode(info, opts, ctx, need);
  return planQualityMode(info, opts, ctx);
}

/** Plan a video or GIF shrink operation deterministically from probed media metadata. */
export function planShrink(info: ShrinkMediaInfo, opts: ShrinkOptions = {}): ShrinkPlan {
  return planForNeed(info, opts, 1);
}

/** Reclaim stereo audio budget into video bits when the source is genuinely mono. */
export function reclaimMonoAudio(info: ShrinkMediaInfo, plan: ShrinkPlan): ShrinkPlan {
  const monoAudio = plan.audioBps > 0;
  if (plan.audioBps <= 64e3 || plan.maxBytes === 0 || plan.duration <= 0) {
    return { ...plan, monoAudio };
  }
  const monoRate = plan.videoBps + plan.audioBps < 500e3 ? 48e3 : 64e3;
  const saved = Math.max(0, plan.audioBps - monoRate);
  if (saved <= 0) return { ...plan, monoAudio };
  const videoBps = Math.min(
    plan.videoBps + saved,
    Math.max(MIN_VIDEO_BPS, sourceScaleBps(info, plan.dim, plan.fps, plan.codec)),
  );
  const estimate = ((videoBps + monoRate) * plan.duration) / 8 + plan.overhead;
  return { ...plan, monoAudio, audioBps: monoRate, videoBps, estimate };
}

/**
 * Re-plan at a higher resolution or frame rate when a downscaled encode used
 * less than 65% of the target byte budget (common for screen recordings & slides).
 */
export function planSharper(
  info: ShrinkMediaInfo,
  opts: ShrinkOptions,
  prev: ShrinkPlan,
  actualBytes: number,
): ShrinkPlan | null {
  if (prev.maxBytes === 0 || prev.copy || actualBytes >= UNDERFILLED_THRESHOLD * prev.maxBytes) {
    return null;
  }
  const fixed = (prev.audioBps * prev.duration) / 8 + prev.overhead;
  const spentBps = (Math.max(1, actualBytes - fixed) * 8) / prev.duration;
  const need = Math.min(
    1,
    spentBps / Math.max(1, comfortBps(info, prev.dim, prev.fps, prev.codec)),
  );
  let next = planForNeed(info, opts, need);
  if (prev.monoAudio) {
    next = reclaimMonoAudio(info, next);
  }
  const gains = dimPixels(next.dim) > dimPixels(prev.dim) || next.fps > prev.fps + 0.01;
  const loses = dimPixels(next.dim) < dimPixels(prev.dim) || next.fps < prev.fps - 0.01;
  return next.error === "" && !next.copy && gains && !loses ? next : null;
}

/**
 * Scale target video bitrate strictly downward after an encode overshoots `maxBytes`.
 * GPU single-pass VBR uses a 5% margin; CPU 2-pass uses a 2% margin.
 */
export function computeRetryBitrate(
  plan: ShrinkPlan,
  actualBytes: number,
  currentBps: number,
  isGpu: boolean,
): number {
  const fixed = (plan.audioBps * plan.duration) / 8 + plan.overhead;
  const share = (plan.maxBytes - fixed) / Math.max(1, actualBytes - fixed);
  const [mult, cap] = isGpu ? [0.95, 0.94] : [0.98, 0.97];
  return Math.max(20e3, currentBps * Math.min(cap, share * mult));
}
