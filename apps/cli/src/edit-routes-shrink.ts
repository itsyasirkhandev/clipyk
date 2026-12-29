import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { type IncomingMessage } from "node:http";
import { join, resolve } from "node:path";
import {
  ShrinkCodecSchema,
  loadConfig,
  parseShrinkTarget,
  probeShrinkMedia,
  shrinkVideo,
  type ShrinkCodec,
} from "@clipyk/core";
import { RecordedCommandSchema, recordedOutPath } from "./cover";
import { type EditContext } from "./edit-context";
import { readRequestJson, type SendFn } from "./edit-http";
import { copyFileToClipboard } from "./shrink-clipboard";

interface ResolvedShrinkSource {
  readonly inputPath: string;
  readonly sourceKind: "rendered" | "source";
}

interface ShrinkPostBody {
  target?: unknown;
  gif?: unknown;
  codec?: unknown;
  clipboard?: unknown;
}

async function resolveRecordedOutput(ctx: EditContext): Promise<ResolvedShrinkSource | null> {
  if (!existsSync(ctx.commandPath())) return null;
  try {
    const parsed = RecordedCommandSchema.safeParse(
      JSON.parse(await readFile(ctx.commandPath(), "utf8")),
    );
    const out = parsed.success ? recordedOutPath(parsed.data) : null;
    return out && existsSync(out) ? { inputPath: out, sourceKind: "rendered" } : null;
  } catch {
    return null;
  }
}

async function resolveRenderPropsSource(workdir: string): Promise<ResolvedShrinkSource | null> {
  const renderPropsPath = join(workdir, "render-props.json");
  if (!existsSync(renderPropsPath)) return null;
  try {
    const raw = JSON.parse(await readFile(renderPropsPath, "utf8")) as { src?: unknown };
    if (typeof raw.src !== "string" || !raw.src.trim()) return null;
    const candidate = resolve(workdir, raw.src);
    return existsSync(candidate) ? { inputPath: candidate, sourceKind: "source" } : null;
  } catch {
    return null;
  }
}

async function resolveWorkdirShrinkSource(ctx: EditContext): Promise<ResolvedShrinkSource | null> {
  if (!ctx.workdir) return null;
  if (ctx.lastRenderOut && existsSync(ctx.lastRenderOut)) {
    return { inputPath: ctx.lastRenderOut, sourceKind: "rendered" };
  }
  return (await resolveRecordedOutput(ctx)) ?? (await resolveRenderPropsSource(ctx.workdir));
}

function resolveShrinkTools(): { ffmpegPath: string; ffprobePath: string } {
  const cfg = loadConfig();
  return {
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };
}

async function requireShrinkSource(
  ctx: EditContext,
  send: SendFn,
): Promise<ResolvedShrinkSource | null> {
  if (!ctx.workdir) {
    send(409, { error: "No project open." });
    return null;
  }
  const source = await resolveWorkdirShrinkSource(ctx);
  if (!source) {
    send(404, { error: "No rendered or source video found in this project yet." });
    return null;
  }
  return source;
}

function parsePostShrinkBody(body: ShrinkPostBody): {
  mode: "size" | "gif";
  targetBytes: number;
  codec?: ShrinkCodec;
  clipboard: boolean;
} {
  const rawTarget = typeof body.target === "string" ? body.target.trim() : "";
  const targetStr = rawTarget || (body.gif === true ? "gif-discord" : "discord");
  const parsedTarget = parseShrinkTarget(targetStr);
  const mode = body.gif === true ? "gif" : parsedTarget.mode;
  const rawCodec = typeof body.codec === "string" ? body.codec.trim().toLowerCase() : "";
  const codec = rawCodec ? ShrinkCodecSchema.parse(rawCodec) : undefined;
  return {
    mode,
    targetBytes: parsedTarget.targetBytes,
    ...(codec ? { codec } : {}),
    clipboard: body.clipboard === true,
  };
}

async function handleGetShrinkInfo(ctx: EditContext, send: SendFn): Promise<void> {
  const source = await requireShrinkSource(ctx, send);
  if (!source) return;
  const info = await probeShrinkMedia(resolveShrinkTools(), source.inputPath);
  send(200, {
    ok: true,
    inputPath: source.inputPath,
    sourceKind: source.sourceKind,
    info,
  });
}

async function handlePostShrink(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const source = await requireShrinkSource(ctx, send);
  if (!source) return;
  const reqOpts = parsePostShrinkBody((await readRequestJson(req)) as ShrinkPostBody);
  const result = await shrinkVideo(resolveShrinkTools(), source.inputPath, {
    mode: reqOpts.mode,
    targetBytes: reqOpts.targetBytes,
    ...(reqOpts.codec ? { codec: reqOpts.codec } : {}),
  });
  const clip = reqOpts.clipboard ? await copyFileToClipboard(result.outputPath) : { ok: false };
  send(200, { ok: true, result, copiedToClipboard: clip.ok });
}

export async function handleShrinkRoute(
  ctx: EditContext,
  req: IncomingMessage,
  url: URL,
  send: SendFn,
): Promise<boolean> {
  const key = `${req.method ?? "GET"} ${url.pathname}`;
  if (key === "GET /api/shrink/info") {
    await handleGetShrinkInfo(ctx, send);
    return true;
  }
  if (key === "POST /api/shrink") {
    await handlePostShrink(ctx, req, send);
    return true;
  }
  return false;
}
