import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseMotionDsl, type MotionScene } from "@clipyk/core";
import {
  encodeMonoWav16,
  inspectMotionScene,
  rasterizeMotionPng,
  renderMotionContactSheetPng,
  renderMotionVideo,
  synthesizeMotionSfx,
  type AnimationMapReport,
} from "@clipyk/renderer";

export interface MotionCheckResult {
  readonly ok: boolean;
  readonly elements?: number;
  readonly sfx?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration?: number;
  readonly errors?: readonly { readonly line: number; readonly message: string }[];
}

export function parseSoloIds(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

function defaultOutPath(specPath: string, suffix: string): string {
  const abs = resolve(specPath);
  const stem = basename(abs, extname(abs)) || "motion";
  return join(dirname(abs), `${stem}${suffix}`);
}

async function loadMotionScene(specPath: string): Promise<MotionScene> {
  const raw = await readFile(resolve(specPath), "utf8");
  const parsed = parseMotionDsl(raw);
  if (!parsed.ok) {
    const msg = parsed.errors.map((e) => `line ${e.line}: ${e.message}`).join("\n");
    throw new Error(`Invalid .motion file:\n${msg}`);
  }
  return parsed.scene;
}

export async function runMotionCheck(specPath: string): Promise<MotionCheckResult> {
  const raw = await readFile(resolve(specPath), "utf8");
  const parsed = parseMotionDsl(raw);
  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors };
  }
  return {
    ok: true,
    elements: parsed.scene.elements.length,
    sfx: parsed.scene.sfx.length,
    width: parsed.scene.header.width,
    height: parsed.scene.header.height,
    fps: parsed.scene.header.fps,
    duration: parsed.scene.header.duration,
  };
}

export async function runMotionInspect(specPath: string): Promise<AnimationMapReport> {
  const scene = await loadMotionScene(specPath);
  return inspectMotionScene(scene);
}

export async function runMotionStill(
  specPath: string,
  timeSec: number,
  outPath?: string,
  opts: { solo?: string; checkerboard?: boolean } = {},
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const soloIds = parseSoloIds(opts.solo);
  const suffix = soloIds
    ? `-solo-${soloIds.join("-")}-${timeSec.toFixed(2)}s.png`
    : `-${timeSec.toFixed(2)}s.png`;
  const target = outPath ? resolve(outPath) : defaultOutPath(specPath, suffix);
  await writeFile(
    target,
    rasterizeMotionPng(scene, timeSec, undefined, {
      soloIds,
      checkerboard: opts.checkerboard === true,
    }),
  );
  return target;
}

export async function runMotionSheet(
  specPath: string,
  opts: {
    out?: string;
    frames?: number;
    cols?: number;
    solo?: string;
    checkerboard?: boolean;
  } = {},
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const soloIds = parseSoloIds(opts.solo);
  const suffix = soloIds ? `-solo-${soloIds.join("-")}-sheet.png` : "-sheet.png";
  const target = opts.out ? resolve(opts.out) : defaultOutPath(specPath, suffix);
  const png = renderMotionContactSheetPng(scene, opts.frames ?? 16, opts.cols ?? 4, undefined, {
    soloIds,
    checkerboard: opts.checkerboard === true,
  });
  await writeFile(target, png);
  return target;
}

export async function runMotionSound(specPath: string, outPath?: string): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const target = outPath ? resolve(outPath) : defaultOutPath(specPath, ".wav");
  const pcm = synthesizeMotionSfx(scene.sfx, scene.header.duration);
  await writeFile(target, encodeMonoWav16(pcm));
  return target;
}

export async function runMotionRender(
  specPath: string,
  opts: { out?: string; alpha?: boolean; sfx?: boolean; solo?: string } = {},
): Promise<string> {
  const scene = await loadMotionScene(specPath);
  const soloIds = parseSoloIds(opts.solo);
  const useAlpha = opts.alpha === true || Boolean(soloIds);
  const ext = useAlpha ? ".mov" : ".mp4";
  const suffix = soloIds ? `-solo-${soloIds.join("-")}${ext}` : ext;
  const target = opts.out ? resolve(opts.out) : defaultOutPath(specPath, suffix);
  return renderMotionVideo(scene, target, {
    alpha: useAlpha,
    includeSfx: soloIds ? false : (opts.sfx ?? true),
    soloIds,
  });
}
