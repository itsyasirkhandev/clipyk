import { mkdtemp, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { IngestTools } from "../ingest";
import {
  CLEAN_METADATA_ARGS,
  containerFinishArgs,
  fileSizeBytes,
  runFfmpegTracked,
  runRemux,
  sourceArgs,
  streamMapArgs,
  type ShrinkProgress,
} from "./encode-ffmpeg";
export type { ShrinkProgress } from "./encode-ffmpeg";
import {
  buildCpuEncoderArgs,
  buildGifFilters,
  buildHardwareEncoderArgs,
  buildHardwareInputArgs,
  buildShrinkVideoFilters,
  detectShrinkHardwareEncoder,
  isSinglePassCpuCodec,
  type ShrinkHardwareEncoder,
} from "./hardware";
import {
  SHRINK_LADDER,
  computeRetryBitrate,
  planSharper,
  planShrink,
  reclaimMonoAudio,
  scaleToShortEdge,
  shortEdge,
  type ShrinkMediaInfo,
  type ShrinkOptions,
  type ShrinkPlan,
} from "./plan";
import { probeShrinkMedia } from "./probe";

export interface ShrinkRunOptions extends ShrinkOptions {
  readonly outputPath?: string;
  readonly onProgress?: (progress: ShrinkProgress) => void;
}

export interface ShrinkResult {
  readonly outputPath: string;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly targetBytes: number;
  readonly ratio: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly codec: ShrinkPlan["codec"];
  readonly container: ShrinkPlan["container"];
  readonly encoder: string;
  readonly attempts: number;
  readonly copied: boolean;
  readonly look: ShrinkPlan["look"];
  readonly duration: number;
  readonly plan: ShrinkPlan;
}

function defaultShrinkOutputPath(inputPath: string, plan: ShrinkPlan): string {
  const abs = resolve(inputPath);
  const dir = dirname(abs);
  const stem = basename(abs, extname(abs));
  const tag = plan.copy
    ? "clean"
    : plan.targetBytes > 0
      ? `${(Math.round(plan.targetBytes / 1e5) / 10).toString()}MB`
      : `${shortEdge(plan.dim)}p`;
  return join(dir, `${stem}.shrunk-${tag}.${plan.container}`);
}

async function encodeGifAttempt(args: {
  ffmpegPath: string;
  inputPath: string;
  info: ShrinkMediaInfo;
  plan: ShrinkPlan;
  cwd: string;
  partial: string;
  attempt: number;
  onProgress?: (progress: ShrinkProgress) => void;
}): Promise<number> {
  const vf = buildGifFilters(args.info, args.plan);
  await runFfmpegTracked({
    ffmpegPath: args.ffmpegPath,
    ffmpegArgs: [
      ...sourceArgs(args.inputPath, args.plan),
      "-map",
      `0:${args.info.videoIndex}`,
      "-an",
      "-vf",
      `${vf},palettegen=stats_mode=diff`,
      "-map_metadata",
      "-1",
      "-update",
      "1",
      "palette.png",
    ],
    cwd: args.cwd,
    duration: args.plan.duration,
    from: 0,
    to: 0.45,
    attempt: args.attempt,
    stage: "gif",
    onProgress: args.onProgress,
  });
  await runFfmpegTracked({
    ffmpegPath: args.ffmpegPath,
    ffmpegArgs: [
      ...sourceArgs(args.inputPath, args.plan),
      "-i",
      "palette.png",
      "-filter_complex",
      `[0:${args.info.videoIndex}]${vf}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
      "-loop",
      "0",
      "-an",
      "-map_metadata",
      "-1",
      "-map_metadata:s",
      "-1",
      "-map_chapters",
      "-1",
      "-sn",
      "-dn",
      args.partial,
    ],
    cwd: args.cwd,
    duration: args.plan.duration,
    from: 0.45,
    to: 1,
    attempt: args.attempt,
    stage: "gif",
    onProgress: args.onProgress,
  });
  return fileSizeBytes(args.partial);
}

function stepDownGifPlan(
  info: ShrinkMediaInfo,
  opts: ShrinkRunOptions,
  plan: ShrinkPlan,
  bytes: number,
  minShort: number,
): ShrinkPlan | null {
  const ratio = Math.sqrt(plan.maxBytes / bytes) * 0.92;
  const currentShort = shortEdge(plan.dim);
  const autoFps = opts.fps === undefined || opts.fps === "auto";
  const nextFps =
    autoFps && currentShort <= 320 && plan.fps > 8.1
      ? Math.floor(Math.max(8, plan.fps * 0.78))
      : plan.fps;
  const nextShort = Math.max(
    minShort,
    Math.min(Math.max(0, currentShort - 16), Math.floor(currentShort * ratio)),
  );
  if (nextShort === currentShort && nextFps <= 8.1) return null;
  return { ...plan, fps: nextFps, dim: scaleToShortEdge(info, nextShort) };
}

async function runGifLoop(args: {
  ffmpegPath: string;
  inputPath: string;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  initialPlan: ShrinkPlan;
  cwd: string;
  partial: string;
}): Promise<{ bytes: number; plan: ShrinkPlan; attempts: number }> {
  let plan = args.initialPlan;
  const minShort = Math.min(120, Math.min(args.info.width, args.info.height));
  for (let attempt = 1; attempt <= 5; attempt++) {
    const bytes = await encodeGifAttempt({
      ffmpegPath: args.ffmpegPath,
      inputPath: args.inputPath,
      info: args.info,
      plan,
      cwd: args.cwd,
      partial: args.partial,
      attempt,
      onProgress: args.opts.onProgress,
    });
    if (plan.maxBytes === 0 || bytes <= plan.maxBytes) {
      return { bytes, plan, attempts: attempt };
    }
    const nextPlan =
      attempt < 5 ? stepDownGifPlan(args.info, args.opts, plan, bytes, minShort) : null;
    if (!nextPlan) {
      throw new Error(
        `Could not fit this GIF under ${(plan.maxBytes / 1e6).toFixed(2)} MB. Trim the clip or pick a larger limit.`,
      );
    }
    plan = nextPlan;
  }
  throw new Error("GIF encode loop exhausted.");
}

async function runHardwarePass(args: {
  tools: IngestTools;
  inputPath: string;
  info: ShrinkMediaInfo;
  plan: ShrinkPlan;
  hw: ShrinkHardwareEncoder;
  bps: number;
  cwd: string;
  partial: string;
  attempt: number;
  stage: "gpu" | "sharper";
  onProgress?: (progress: ShrinkProgress) => void;
}): Promise<number> {
  const inputArgs = buildHardwareInputArgs(args.hw);
  if (inputArgs === null) throw new Error(`Hardware device unavailable for ${args.hw.kind}`);
  const vf = buildShrinkVideoFilters(args.info, args.plan, args.hw.kind === "vaapi");
  const encArgs = buildHardwareEncoderArgs({
    hw: args.hw,
    codec: args.plan.codec,
    bps: args.bps,
    sizeMode: args.plan.maxBytes > 0,
    duration: args.plan.duration,
  });
  await runFfmpegTracked({
    ffmpegPath: args.tools.ffmpegPath,
    ffmpegArgs: [
      ...inputArgs,
      ...sourceArgs(args.inputPath, args.plan),
      ...streamMapArgs(args.info, args.plan),
      "-vf",
      vf,
      ...CLEAN_METADATA_ARGS,
      ...encArgs,
      ...containerFinishArgs(args.plan, args.partial),
    ],
    cwd: args.cwd,
    duration: args.plan.duration,
    from: 0,
    to: 1,
    attempt: args.attempt,
    stage: args.stage,
    onProgress: args.onProgress,
  });
  const bytes = await fileSizeBytes(args.partial);
  const made = await probeShrinkMedia(args.tools, args.partial);
  if (Math.abs(made.duration - args.plan.duration) > Math.max(1, args.plan.duration * 0.03)) {
    throw new Error("Incomplete hardware encode");
  }
  return bytes;
}

async function runCpuPass(args: {
  ffmpegPath: string;
  inputPath: string;
  info: ShrinkMediaInfo;
  plan: ShrinkPlan;
  bps: number;
  cwd: string;
  partial: string;
  attempt: number;
  firstDone: boolean;
  onProgress?: (progress: ShrinkProgress) => void;
}): Promise<{ bytes: number; firstDone: boolean }> {
  const vf = buildShrinkVideoFilters(args.info, args.plan, false);
  if (isSinglePassCpuCodec(args.plan.codec)) {
    await runFfmpegTracked({
      ffmpegPath: args.ffmpegPath,
      ffmpegArgs: [
        ...sourceArgs(args.inputPath, args.plan),
        ...streamMapArgs(args.info, args.plan),
        "-vf",
        vf,
        ...CLEAN_METADATA_ARGS,
        ...buildCpuEncoderArgs(args.plan.codec, args.bps, 1),
        ...containerFinishArgs(args.plan, args.partial),
      ],
      cwd: args.cwd,
      duration: args.plan.duration,
      from: 0,
      to: 1,
      attempt: args.attempt,
      stage: "cpu-pass2",
      onProgress: args.onProgress,
    });
    return { bytes: await fileSizeBytes(args.partial), firstDone: false };
  }

  let firstDone = args.firstDone;
  const splitFrac = 0.35;
  if (!firstDone) {
    await runFfmpegTracked({
      ffmpegPath: args.ffmpegPath,
      ffmpegArgs: [
        ...sourceArgs(args.inputPath, args.plan),
        "-map",
        `0:${args.info.videoIndex}`,
        "-vf",
        vf,
        "-an",
        ...CLEAN_METADATA_ARGS,
        ...buildCpuEncoderArgs(args.plan.codec, args.bps, 1),
        "-f",
        "null",
        "-",
      ],
      cwd: args.cwd,
      duration: args.plan.duration,
      from: 0,
      to: splitFrac,
      attempt: args.attempt,
      stage: "cpu-pass1",
      onProgress: args.onProgress,
    });
    firstDone = true;
  }

  await runFfmpegTracked({
    ffmpegPath: args.ffmpegPath,
    ffmpegArgs: [
      ...sourceArgs(args.inputPath, args.plan),
      ...streamMapArgs(args.info, args.plan),
      "-vf",
      vf,
      ...CLEAN_METADATA_ARGS,
      ...buildCpuEncoderArgs(args.plan.codec, args.bps, 2),
      ...containerFinishArgs(args.plan, args.partial),
    ],
    cwd: args.cwd,
    duration: args.plan.duration,
    from: splitFrac,
    to: 1,
    attempt: args.attempt,
    stage: "cpu-pass2",
    onProgress: args.onProgress,
  });
  return { bytes: await fileSizeBytes(args.partial), firstDone };
}

function startupBitrate(ask: number, plan: ShrinkPlan): number {
  return (ask * 0.985 * plan.duration) / (plan.duration + 0.65);
}

function encoderLabel(plan: ShrinkPlan, hw: ShrinkHardwareEncoder | null, copied: boolean): string {
  if (copied) return "stream-copy";
  if (plan.codec === "gif") return "gif-palette";
  if (hw) return `${plan.codec === "h265" ? "hevc" : "h264"}_${hw.kind}`;
  if (plan.codec === "h265") return "libx265";
  if (plan.codec === "av1") return "libsvtav1";
  if (plan.codec === "vp9") return "libvpx-vp9";
  return "libx264";
}

function buildResult(args: {
  outputPath: string;
  inputBytes: number;
  outputBytes: number;
  plan: ShrinkPlan;
  encoder: string;
  attempts: number;
  copied: boolean;
}): ShrinkResult {
  return {
    outputPath: args.outputPath,
    inputBytes: args.inputBytes,
    outputBytes: args.outputBytes,
    targetBytes: args.plan.targetBytes,
    ratio: args.inputBytes > 0 ? args.outputBytes / args.inputBytes : 1,
    width: args.plan.dim.width,
    height: args.plan.dim.height,
    fps: args.plan.fps,
    codec: args.plan.codec,
    container: args.plan.container,
    encoder: args.encoder,
    attempts: args.attempts,
    copied: args.copied,
    look: args.plan.look,
    duration: args.plan.duration,
    plan: args.plan,
  };
}

async function trySharperBonusPass(args: {
  tools: IngestTools;
  absInput: string;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  plan: ShrinkPlan;
  hw: ShrinkHardwareEncoder;
  bytes: number;
  attempts: number;
  cwd: string;
  partial: string;
}): Promise<{ plan: ShrinkPlan; bytes: number; attempts: number }> {
  const sharperPlan = planSharper(args.info, args.opts, args.plan, args.bytes);
  if (!sharperPlan) return { plan: args.plan, bytes: args.bytes, attempts: args.attempts };
  const backup = `${args.partial}.backup`;
  await rename(args.partial, backup);
  try {
    const sharperBytes = await runHardwarePass({
      tools: args.tools,
      inputPath: args.absInput,
      info: args.info,
      plan: sharperPlan,
      hw: args.hw,
      bps: startupBitrate(sharperPlan.videoBps, sharperPlan),
      cwd: args.cwd,
      partial: args.partial,
      attempt: args.attempts + 1,
      stage: "sharper",
      onProgress: args.opts.onProgress,
    });
    if (sharperBytes <= sharperPlan.maxBytes) {
      await rm(backup, { force: true });
      return { plan: sharperPlan, bytes: sharperBytes, attempts: args.attempts + 1 };
    }
  } catch {
    // Fall back to the already-passing encode below.
  }
  await rm(args.partial, { force: true });
  await rename(backup, args.partial);
  return { plan: args.plan, bytes: args.bytes, attempts: args.attempts };
}

interface EncodeLoopState {
  plan: ShrinkPlan;
  hw: ShrinkHardwareEncoder | null;
  ask: number;
  bps: number;
  attempts: number;
  misses: number;
  firstDone: boolean;
}

function advanceAfterOvershoot(
  state: EncodeLoopState,
  info: ShrinkMediaInfo,
  opts: ShrinkRunOptions,
  bytes: number,
  askMultiplier: number,
): void {
  state.misses += 1;
  if (state.hw && state.misses === 3) {
    state.hw = null;
    state.bps = state.ask;
    state.misses = 0;
    return;
  }
  if (state.misses === 3) {
    const autoRes = opts.res === undefined || opts.res === "auto";
    const nextSide = autoRes ? SHRINK_LADDER.find((s) => s < shortEdge(state.plan.dim)) : undefined;
    if (nextSide === undefined) {
      throw new Error(
        `Could not get under ${(state.plan.maxBytes / 1e6).toFixed(2)} MB. Try a lower resolution or shorter clip.`,
      );
    }
    state.plan = { ...state.plan, dim: scaleToShortEdge(info, nextSide) };
    state.ask = state.plan.videoBps * askMultiplier;
    state.bps = state.ask;
    state.firstDone = false;
    state.misses = 0;
    return;
  }
  state.bps = computeRetryBitrate(state.plan, bytes, state.bps, state.hw !== null);
}

async function runSingleEncodePass(args: {
  tools: IngestTools;
  absInput: string;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  state: EncodeLoopState;
  cwd: string;
  partial: string;
}): Promise<number | null> {
  const { state } = args;
  if (state.hw) {
    try {
      return await runHardwarePass({
        tools: args.tools,
        inputPath: args.absInput,
        info: args.info,
        plan: state.plan,
        hw: state.hw,
        bps: state.bps,
        cwd: args.cwd,
        partial: args.partial,
        attempt: state.attempts,
        stage: "gpu",
        onProgress: args.opts.onProgress,
      });
    } catch {
      state.hw = null;
      state.bps = state.ask;
      state.attempts -= 1;
      return null;
    }
  }
  const cpuRes = await runCpuPass({
    ffmpegPath: args.tools.ffmpegPath,
    inputPath: args.absInput,
    info: args.info,
    plan: state.plan,
    bps: state.bps,
    cwd: args.cwd,
    partial: args.partial,
    attempt: state.attempts,
    firstDone: state.firstDone,
    onProgress: args.opts.onProgress,
  });
  state.firstDone = cpuRes.firstDone;
  return cpuRes.bytes;
}

async function initEncodeLoopState(args: {
  tools: IngestTools;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  initialPlan: ShrinkPlan;
}): Promise<{ state: EncodeLoopState; askMultiplier: number }> {
  const plan = args.info.singleChannel
    ? reclaimMonoAudio(args.info, args.initialPlan)
    : args.initialPlan;
  const hw =
    args.opts.gpu === false
      ? null
      : await detectShrinkHardwareEncoder(args.tools.ffmpegPath, plan.codec);
  const askMultiplier = plan.codec === "vp9" || plan.codec === "av1" ? 0.96 : 1;
  const ask = plan.videoBps * askMultiplier;
  const bps = hw && plan.maxBytes > 0 ? startupBitrate(ask, plan) : ask;
  return {
    askMultiplier,
    state: { plan, hw, ask, bps, attempts: 0, misses: 0, firstDone: false },
  };
}

async function finishUnderCapEncode(args: {
  tools: IngestTools;
  absInput: string;
  outputPath: string;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  state: EncodeLoopState;
  bytes: number;
  cwd: string;
  partial: string;
}): Promise<ShrinkResult> {
  const { state, bytes } = args;
  const best = state.hw
    ? await trySharperBonusPass({
        ...args,
        plan: state.plan,
        hw: state.hw,
        bytes,
        attempts: state.attempts,
      })
    : { plan: state.plan, bytes, attempts: state.attempts };
  await rename(args.partial, args.outputPath);
  return buildResult({
    outputPath: args.outputPath,
    inputBytes: args.info.bytes,
    outputBytes: best.bytes,
    plan: best.plan,
    encoder: encoderLabel(best.plan, state.hw, false),
    attempts: best.attempts,
    copied: false,
  });
}

async function runVideoRetryLoop(args: {
  tools: IngestTools;
  absInput: string;
  outputPath: string;
  info: ShrinkMediaInfo;
  opts: ShrinkRunOptions;
  initialPlan: ShrinkPlan;
  cwd: string;
  partial: string;
}): Promise<ShrinkResult> {
  const { state, askMultiplier } = await initEncodeLoopState(args);
  while (true) {
    state.attempts += 1;
    const bytes = await runSingleEncodePass({ ...args, state });
    if (bytes === null) continue;
    if (state.plan.maxBytes === 0 || bytes <= state.plan.maxBytes) {
      return finishUnderCapEncode({ ...args, state, bytes });
    }
    advanceAfterOvershoot(state, args.info, args.opts, bytes, askMultiplier);
  }
}

/**
 * Shrink a video or animated GIF to fit under a target byte cap using
 * iterative bitrate control, optional GPU acceleration with CPU fallback,
 * HDR tonemapping, and metadata stripping.
 */
export async function shrinkVideo(
  tools: IngestTools,
  inputPath: string,
  opts: ShrinkRunOptions = {},
): Promise<ShrinkResult> {
  const absInput = resolve(inputPath);
  const info = await probeShrinkMedia(tools, absInput);
  let plan = planShrink(info, opts);
  if (plan.error) throw new Error(plan.error);

  const outputPath = resolve(opts.outputPath ?? defaultShrinkOutputPath(absInput, plan));
  const tempDir = await mkdtemp(join(dirname(outputPath), ".clipyk-shrink-"));
  const partial = join(tempDir, `video.${plan.container}`);

  try {
    if (plan.copy) {
      const copiedBytes = await runRemux({
        ffmpegPath: tools.ffmpegPath,
        inputPath: absInput,
        info,
        plan,
        cwd: tempDir,
        partial,
        onProgress: opts.onProgress,
      });
      if (plan.maxBytes === 0 || copiedBytes <= plan.maxBytes) {
        await rename(partial, outputPath);
        return buildResult({
          outputPath,
          inputBytes: info.bytes,
          outputBytes: copiedBytes,
          plan,
          encoder: "stream-copy",
          attempts: 1,
          copied: true,
        });
      }
      plan = planShrink(info, { ...opts, copy: false });
      if (plan.error) throw new Error(plan.error);
    }

    if (plan.codec === "gif") {
      const gifRes = await runGifLoop({
        ffmpegPath: tools.ffmpegPath,
        inputPath: absInput,
        info,
        opts,
        initialPlan: plan,
        cwd: tempDir,
        partial,
      });
      await rename(partial, outputPath);
      return buildResult({
        outputPath,
        inputBytes: info.bytes,
        outputBytes: gifRes.bytes,
        plan: gifRes.plan,
        encoder: "gif-palette",
        attempts: gifRes.attempts,
        copied: false,
      });
    }

    return await runVideoRetryLoop({
      tools,
      absInput,
      outputPath,
      info,
      opts,
      initialPlan: plan,
      cwd: tempDir,
      partial,
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
