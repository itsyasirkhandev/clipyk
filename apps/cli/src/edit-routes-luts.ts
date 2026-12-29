import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { basename, dirname, extname, join } from "node:path";
import { z } from "zod/v4";
import {
  ColorGradeSchema,
  analyzeCubeLut,
  inferLutInputSpace,
  loadConfig,
  loadLutLibrary,
  lutToSvgFilterSpec,
  parseCubeLut,
  resolveColorGrade,
  resolveGradeToLook,
  resolveLutFilePath,
  userLutDir,
  type BakedLutLayer,
  type CubeLut,
} from "@clipyk/core";
import type { EditContext } from "./edit-context";
import { readJsonBody, type SendFn } from "./edit-http";

const LUT_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
const LUT_PREVIEW_BODY_MAX_BYTES = 16 * 1024;
const MAX_CACHED_PARSED_LUTS = 12;

interface CachedLut {
  mtimeMs: number;
  lut: CubeLut;
}

const parsedLutCache = new Map<string, CachedLut>();

function loadCachedCubeLut(absPath: string): CubeLut {
  const mtimeMs = statSync(absPath).mtimeMs;
  const hit = parsedLutCache.get(absPath);
  if (hit && hit.mtimeMs === mtimeMs) {
    parsedLutCache.delete(absPath);
    parsedLutCache.set(absPath, hit);
    return hit.lut;
  }
  const lut = parseCubeLut(readFileSync(absPath, "utf8"));
  if (parsedLutCache.size >= MAX_CACHED_PARSED_LUTS) {
    const oldest = parsedLutCache.keys().next().value;
    if (oldest !== undefined) parsedLutCache.delete(oldest);
  }
  parsedLutCache.set(absPath, { mtimeMs, lut });
  return lut;
}

const LutPreviewBodySchema = z.object({
  colorGrade: ColorGradeSchema,
});

const LutImportBodySchema = z.object({
  name: z.string().min(1).max(200),
  content: z.string().min(1),
  pack: z.string().min(1).max(80).optional(),
});

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._ -]+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .trim();
  return cleaned || fallback;
}

function buildLutMenuPayload(ctx: EditContext) {
  const library = (ctx.opts.loadLuts ?? loadLutLibrary)();
  const configGrade = resolveColorGrade(
    (ctx.opts.loadCfg ?? loadConfig)().colorGrade,
    "config",
  ).grade;
  return {
    items: library.items.map((l) => ({
      id: l.id,
      title: l.title,
      file: l.file,
      pack: l.pack,
      inputSpace: l.inputSpace,
      size: l.size,
      tags: l.tags,
    })),
    issues: library.issues,
    configGrade: configGrade ?? null,
  };
}

function upsertPackManifest(
  manifestPath: string,
  fileName: string,
  entry: Record<string, unknown>,
): void {
  let manifest: Record<string, unknown> = {};
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    } catch {
      manifest = {};
    }
  }
  manifest[fileName] = entry;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function saveImportedCubeLut(name: string, content: string, rawPack: string | undefined): string {
  const baseName = sanitizeSegment(basename(name), "custom.cube");
  const fileName = baseName.toLowerCase().endsWith(".cube") ? baseName : `${baseName}.cube`;
  const pack = sanitizeSegment(rawPack ?? "imported", "imported");
  const lut = parseCubeLut(content);
  const profile = analyzeCubeLut(lut);
  const lutsDir = userLutDir();
  const relPath = `${pack}/${fileName}`;
  const destAbs = resolveLutFilePath(lutsDir, relPath);
  if (!destAbs) throw new Error("invalid LUT filename");

  mkdirSync(dirname(destAbs), { recursive: true });
  writeFileSync(destAbs, content, "utf8");

  const title = lut.title?.trim() || basename(fileName, extname(fileName));
  upsertPackManifest(join(lutsDir, pack, "luts.json"), fileName, {
    title,
    inputSpace: inferLutInputSpace(relPath, title),
    ...(profile.tags.length > 0 ? { tags: profile.tags } : {}),
  });
  return relPath;
}

export function handleGetLuts(ctx: EditContext, send: SendFn): void {
  send(200, buildLutMenuPayload(ctx));
}

export async function handlePostLutPreview(
  _ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const raw = await readJsonBody(req, LUT_PREVIEW_BODY_MAX_BYTES);
  const parsed = LutPreviewBodySchema.safeParse(raw);
  if (!parsed.success) {
    send(400, { error: parsed.error.issues[0]?.message ?? "invalid colorGrade" });
    return;
  }
  const resolved = resolveGradeToLook(parsed.data.colorGrade);
  if (resolved.kind !== "lut") {
    send(200, { spec: null });
    return;
  }
  const lutsDir = userLutDir();
  const bases: BakedLutLayer[] = [];
  try {
    for (const layer of resolved.layers) {
      const absPath = resolveLutFilePath(lutsDir, layer.lutRef);
      if (!absPath || !existsSync(absPath)) {
        send(404, { error: `LUT not found: ${layer.lutRef}` });
        return;
      }
      bases.push({ lut: loadCachedCubeLut(absPath), intensity: layer.intensity });
    }
    const spec = lutToSvgFilterSpec({
      bases,
      params: resolved.tweaks,
      intensity: resolved.intensity,
    });
    send(200, { spec });
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
  }
}

export async function handlePostLutImport(
  ctx: EditContext,
  req: IncomingMessage,
  send: SendFn,
): Promise<void> {
  const raw = await readJsonBody(req, LUT_IMPORT_MAX_BYTES);
  const parsed = LutImportBodySchema.safeParse(raw);
  if (!parsed.success) {
    send(400, { error: parsed.error.issues[0]?.message ?? "invalid LUT upload" });
    return;
  }
  try {
    const file = saveImportedCubeLut(parsed.data.name, parsed.data.content, parsed.data.pack);
    send(200, { file, menu: buildLutMenuPayload(ctx) });
  } catch (err) {
    send(400, { error: err instanceof Error ? err.message : String(err) });
  }
}
