import { stat } from "node:fs/promises";
import { run } from "../exec";
import { parseFfmpegProgress } from "../publish/progress";
import type { ShrinkMediaInfo, ShrinkPlan } from "./plan";

export const CLEAN_METADATA_ARGS: readonly string[] = [
  "-map_metadata",
  "-1",
  "-map_metadata:s",
  "-1",
  "-map_chapters",
  "-1",
  "-sn",
  "-dn",
  "-fps_mode",
  "vfr",
];

export interface ShrinkProgress {
  readonly fraction: number;
  readonly attempt: number;
  readonly speed?: number;
  readonly stage: "copy" | "gif" | "gpu" | "cpu-pass1" | "cpu-pass2" | "sharper";
}

export function sourceArgs(inputPath: string, plan: ShrinkPlan): string[] {
  const args: string[] = [];
  if (plan.trimmed) {
    args.push("-ss", plan.start.toFixed(3), "-t", plan.duration.toFixed(3));
  }
  args.push("-i", inputPath);
  return args;
}

export function streamMapArgs(info: ShrinkMediaInfo, plan: ShrinkPlan): string[] {
  const args = ["-map", `0:${info.videoIndex}`];
  if (info.audioIndex !== null && plan.audioBps > 0) {
    args.push("-map", `0:${info.audioIndex}`);
    if (!plan.copy) {
      args.push(
        "-c:a",
        plan.container === "webm" ? "libopus" : "aac",
        "-b:a",
        String(Math.round(plan.audioBps)),
        "-ac",
        plan.monoAudio ? "1" : "2",
        "-ar",
        "48000",
      );
    }
  } else {
    args.push("-an");
  }
  return args;
}

export function containerFinishArgs(plan: ShrinkPlan, outFile: string): string[] {
  const args: string[] = [];
  if (plan.container === "mp4" || plan.container === "mov") {
    if (plan.codec === "h265") args.push("-tag:v", "hvc1");
    args.push("-movflags", "+faststart");
  }
  args.push(outFile);
  return args;
}

export async function runFfmpegTracked(args: {
  ffmpegPath: string;
  ffmpegArgs: string[];
  cwd: string;
  duration: number;
  from: number;
  to: number;
  attempt: number;
  stage: ShrinkProgress["stage"];
  onProgress?: (progress: ShrinkProgress) => void;
}): Promise<void> {
  let carry = "";
  let latestSpeed: number | undefined;
  const onStdout = (chunk: string): void => {
    if (!args.onProgress) return;
    const text = carry + chunk;
    const nl = text.lastIndexOf("\n");
    if (nl < 0) {
      carry = text;
      return;
    }
    carry = text.slice(nl + 1);
    const parsed = parseFfmpegProgress(text.slice(0, nl + 1));
    if (parsed.speed !== undefined) latestSpeed = parsed.speed;
    if (parsed.outTimeSec !== undefined && args.duration > 0) {
      const localFrac = Math.max(0, Math.min(1, parsed.outTimeSec / args.duration));
      const fraction = args.from + (args.to - args.from) * localFrac;
      args.onProgress({
        fraction,
        attempt: args.attempt,
        stage: args.stage,
        ...(latestSpeed !== undefined ? { speed: latestSpeed } : {}),
      });
    }
  };
  await run(
    args.ffmpegPath,
    [
      "-hide_banner",
      "-y",
      "-nostdin",
      "-v",
      "error",
      "-nostats",
      "-progress",
      "pipe:1",
      ...args.ffmpegArgs,
    ],
    { cwd: args.cwd, onStdout },
  );
}

export async function fileSizeBytes(path: string): Promise<number> {
  const st = await stat(path);
  if (st.size <= 0) throw new Error("FFmpeg produced an empty file.");
  return st.size;
}

export async function runRemux(args: {
  ffmpegPath: string;
  inputPath: string;
  info: ShrinkMediaInfo;
  plan: ShrinkPlan;
  cwd: string;
  partial: string;
  onProgress?: (progress: ShrinkProgress) => void;
}): Promise<number> {
  await runFfmpegTracked({
    ffmpegPath: args.ffmpegPath,
    ffmpegArgs: [
      ...sourceArgs(args.inputPath, args.plan),
      ...streamMapArgs(args.info, args.plan),
      "-c",
      "copy",
      ...CLEAN_METADATA_ARGS,
      ...containerFinishArgs(args.plan, args.partial),
    ],
    cwd: args.cwd,
    duration: args.plan.duration,
    from: 0,
    to: 1,
    attempt: 1,
    stage: "copy",
    onProgress: args.onProgress,
  });
  return fileSizeBytes(args.partial);
}
