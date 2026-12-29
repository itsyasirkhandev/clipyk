import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  ShrinkCodecSchema,
  ShrinkContainerSchema,
  ShrinkQualitySchema,
  formatShrinkBytes,
  loadConfig,
  parseShrinkTarget,
  planShrink,
  probeShrinkMedia,
  shrinkVideo,
  type ShrinkOptions,
  type ShrinkPlan,
  type ShrinkProgress,
  type ShrinkResult,
} from "@clipyk/core";
import { ensureParentDir, expandHome } from "./paths";
import { copyFileToClipboard } from "./shrink-clipboard";

export interface ShrinkCommandOptions {
  readonly target?: string;
  readonly gif?: boolean;
  readonly out?: string;
  readonly codec?: string;
  readonly container?: string;
  readonly res?: string;
  readonly fps?: string;
  readonly quality?: string;
  readonly trim?: string;
  readonly audio?: boolean;
  readonly gpu?: boolean;
  readonly copy?: boolean;
  readonly clipboard?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
}

export interface ShrinkDryRunResult {
  readonly dryRun: true;
  readonly inputPath: string;
  readonly inputBytes: number;
  readonly plan: ShrinkPlan;
}

export function parseTrimRange(raw: string): { start: number; end?: number } {
  const parts = raw.split(":");
  if (parts.length !== 2) {
    throw new Error(`Invalid --trim "${raw}". Use start:end in seconds (e.g. 2:15 or 5:).`);
  }
  const start = parts[0]?.trim() ? Number(parts[0].trim()) : 0;
  const end = parts[1]?.trim() ? Number(parts[1].trim()) : undefined;
  if (!Number.isFinite(start) || start < 0) {
    throw new Error(`Invalid trim start in "${raw}".`);
  }
  if (end !== undefined && (!Number.isFinite(end) || end <= start)) {
    throw new Error(`Invalid trim end in "${raw}" (must be greater than start).`);
  }
  return end !== undefined ? { start, end } : { start };
}

function parseResOption(raw: string | undefined): "auto" | "source" | number | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase().replace(/p$/, "");
  if (v === "auto" || v === "source") return v;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < 120) {
    throw new Error(
      `Invalid --res "${raw}". Use auto, source, or a pixel height like 720 or 1080.`,
    );
  }
  return n;
}

function parseFpsOption(raw: string | undefined): "auto" | number | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "auto") return "auto";
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid --fps "${raw}". Use auto or a positive frame rate like 30 or 60.`);
  }
  return n;
}

function parseOptionalEnum<T>(raw: string | undefined, parse: (v: string) => T): T | undefined {
  return raw ? parse(raw.trim().toLowerCase()) : undefined;
}

export function buildShrinkOptionsFromCli(opts: ShrinkCommandOptions): ShrinkOptions {
  const targetStr = opts.target ?? (opts.gif ? "gif-discord" : "discord");
  const parsedTarget = parseShrinkTarget(targetStr);
  const mode = opts.gif ? "gif" : parsedTarget.mode;
  const quality = parseOptionalEnum(opts.quality, (v) => ShrinkQualitySchema.parse(v));
  const trim = opts.trim ? parseTrimRange(opts.trim) : undefined;
  return {
    mode: quality && !opts.target && !opts.gif ? "quality" : mode,
    targetBytes: parsedTarget.targetBytes,
    res: parseResOption(opts.res),
    fps: parseFpsOption(opts.fps),
    codec: parseOptionalEnum(opts.codec, (v) => ShrinkCodecSchema.parse(v)),
    container: parseOptionalEnum(opts.container, (v) => ShrinkContainerSchema.parse(v)),
    quality,
    audio: opts.audio === false ? "none" : "auto",
    gpu: opts.gpu !== false,
    copy: opts.copy !== false,
    ...(trim ? { start: trim.start, ...(trim.end !== undefined ? { end: trim.end } : {}) } : {}),
  };
}

function formatPlanSummary(inputPath: string, inputBytes: number, plan: ShrinkPlan): string {
  const fpsStr = plan.fps.toFixed(plan.fps % 1 === 0 ? 0 : 1);
  const targetLabel = plan.targetBytes > 0 ? formatShrinkBytes(plan.targetBytes) : plan.look;
  const lines = [
    `▸ shrink plan for ${inputPath} (${formatShrinkBytes(inputBytes)})`,
    `  target: ${targetLabel} · ${plan.codec.toUpperCase()} (${plan.container})`,
    `  output: ${plan.dim.width}×${plan.dim.height} @ ${fpsStr} fps · est. ${formatShrinkBytes(plan.estimate)} · quality: ${plan.look}`,
  ];
  if (plan.copy) lines.push("  fast path: already fits under limit (stream copy + metadata strip)");
  if (plan.warning) lines.push(`  ⚠ ${plan.warning}`);
  if (plan.error) lines.push(`  ✗ ${plan.error}`);
  return lines.join("\n");
}

function formatShrinkResultSummary(result: ShrinkResult, copiedToClipboard: boolean): string {
  const savedPct = Math.max(0, Math.round((1 - result.ratio) * 100));
  const fpsStr = result.fps.toFixed(result.fps % 1 === 0 ? 0 : 1);
  const attemptLabel = `${result.attempts} attempt${result.attempts === 1 ? "" : "s"}`;
  const lines = [
    `✓ shrunk → ${result.outputPath}`,
    `  size: ${formatShrinkBytes(result.inputBytes)} → ${formatShrinkBytes(result.outputBytes)} (-${savedPct}%)`,
    `  spec: ${result.width}×${result.height} @ ${fpsStr} fps · ${result.encoder} · ${attemptLabel} · quality: ${result.look}`,
  ];
  if (copiedToClipboard) lines.push("  clipboard: ready to paste (Ctrl+V / Cmd+V)");
  return lines.join("\n");
}

function createProgressPrinter(quiet: boolean): {
  onProgress?: (p: ShrinkProgress) => void;
  finish: () => void;
} {
  if (quiet) return { finish: () => undefined };
  let lastPct = -1;
  return {
    onProgress: (p) => {
      const pct = Math.floor(p.fraction * 100);
      if (pct < lastPct + 10 && pct !== 100) return;
      lastPct = pct;
      const speedStr = p.speed ? ` (${p.speed.toFixed(1)}x)` : "";
      process.stderr.write(
        `\r  shrinking [${p.stage}, attempt ${p.attempt}] ${pct}%${speedStr}   `,
      );
    },
    finish: () => {
      if (lastPct >= 0) process.stderr.write("\n");
    },
  };
}

async function runShrinkDryRun(
  tools: { ffmpegPath: string; ffprobePath: string },
  resolvedInput: string,
  shrinkOpts: ShrinkOptions,
  asJson: boolean,
): Promise<ShrinkDryRunResult> {
  const info = await probeShrinkMedia(tools, resolvedInput);
  const plan = planShrink(info, shrinkOpts);
  const payload: ShrinkDryRunResult = {
    dryRun: true,
    inputPath: resolvedInput,
    inputBytes: info.bytes,
    plan,
  };
  console.log(
    asJson ? JSON.stringify(payload, null, 2) : formatPlanSummary(resolvedInput, info.bytes, plan),
  );
  return payload;
}

async function maybeCopyShrinkClipboard(
  outputPath: string,
  enabled: boolean,
  asJson: boolean,
): Promise<boolean> {
  if (!enabled) return false;
  const clip = await copyFileToClipboard(outputPath);
  if (!clip.ok && !asJson) {
    console.warn(`  ⚠ clipboard copy skipped: ${clip.error ?? "unavailable"}`);
  }
  return clip.ok;
}

export async function runShrinkCommand(
  inputPath: string,
  opts: ShrinkCommandOptions = {},
): Promise<ShrinkResult | ShrinkDryRunResult> {
  const resolvedInput = resolve(expandHome(inputPath));
  if (!existsSync(resolvedInput)) throw new Error(`No such file: ${resolvedInput}`);
  const cfg = loadConfig();
  const tools = {
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };
  const shrinkOpts = buildShrinkOptionsFromCli(opts);
  const asJson = opts.json === true;
  if (opts.dryRun === true) {
    return runShrinkDryRun(tools, resolvedInput, shrinkOpts, asJson);
  }

  const outputPath = opts.out ? resolve(expandHome(opts.out)) : undefined;
  if (outputPath) ensureParentDir(outputPath);
  const progress = createProgressPrinter(asJson);
  const result = await shrinkVideo(tools, resolvedInput, {
    ...shrinkOpts,
    ...(outputPath ? { outputPath } : {}),
    onProgress: progress.onProgress,
  });
  progress.finish();

  const copiedToClipboard = await maybeCopyShrinkClipboard(
    result.outputPath,
    opts.clipboard === true,
    asJson,
  );
  console.log(
    asJson
      ? JSON.stringify({ ...result, copiedToClipboard }, null, 2)
      : formatShrinkResultSummary(result, copiedToClipboard),
  );
  return result;
}
