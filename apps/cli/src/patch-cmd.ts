import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type ApplyPatchResult,
  applyPatchActions,
  emptyOverrideDoc,
  OverrideDocSchema,
  type PatchTranscriptWord,
  type PatchWorkdirState,
  ProductionSfxSchema,
  SceneSchema,
  ScreenPlanSchema,
} from "@clipyk/core";
import { z } from "zod/v4";

export interface RunPatchCommandOptions {
  readonly actionsPath: string;
  readonly dryRun?: boolean;
  readonly json?: boolean;
}

interface WorkdirPatchPaths {
  readonly scenesPath: string;
  readonly productionPath: string;
  readonly overridesPath: string;
  readonly sfxPath: string;
  readonly screenPlanPath: string;
}

interface LoadedWorkdirPatchState {
  readonly paths: WorkdirPatchPaths;
  readonly rawProd: Record<string, unknown> | null;
  readonly sfxDoc: z.infer<typeof ProductionSfxSchema>;
  readonly initial: PatchWorkdirState;
}

async function readJsonIfExists(filePath: string): Promise<unknown> {
  if (!existsSync(filePath)) return null;
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(tmp, filePath);
}

function isTranscriptWord(value: unknown): value is PatchTranscriptWord {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.start === "number" && typeof rec.end === "number";
}

function extractTranscriptWords(raw: unknown): readonly PatchTranscriptWord[] | undefined {
  const candidates = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).words)
      ? ((raw as Record<string, unknown>).words as unknown[])
      : null;
  if (!candidates) return undefined;
  const out = candidates.filter(isTranscriptWord).map((w) => ({ start: w.start, end: w.end }));
  return out.length > 0 ? out : undefined;
}

function buildWorkdirPatchPaths(absWorkdir: string): WorkdirPatchPaths {
  return {
    scenesPath: join(absWorkdir, "scenes.json"),
    productionPath: join(absWorkdir, "production.json"),
    overridesPath: join(absWorkdir, "overrides.json"),
    sfxPath: join(absWorkdir, "sfx-plan.json"),
    screenPlanPath: join(absWorkdir, "screen-plan.json"),
  };
}

async function readTranscriptJson(absWorkdir: string): Promise<unknown> {
  return (
    (await readJsonIfExists(join(absWorkdir, "transcript.json"))) ??
    (await readJsonIfExists(join(absWorkdir, "transcript.asr.json")))
  );
}

function parseSfxDoc(rawSfx: unknown): z.infer<typeof ProductionSfxSchema> {
  return rawSfx ? ProductionSfxSchema.parse(rawSfx) : { level: "normal", placements: [] };
}

function parseScreenPlanDoc(rawScreenPlan: unknown) {
  return rawScreenPlan ? ScreenPlanSchema.parse(rawScreenPlan) : { focus: [], redactions: [] };
}

async function loadWorkdirPatchState(absWorkdir: string): Promise<LoadedWorkdirPatchState> {
  const paths = buildWorkdirPatchPaths(absWorkdir);
  const rawProd = (await readJsonIfExists(paths.productionPath)) as Record<string, unknown> | null;
  const rawScenes = (await readJsonIfExists(paths.scenesPath)) ?? rawProd?.scenes ?? [];
  const rawOverrides = await readJsonIfExists(paths.overridesPath);
  const sfxDoc = parseSfxDoc((await readJsonIfExists(paths.sfxPath)) ?? rawProd?.sfx ?? null);
  const screenPlan = parseScreenPlanDoc(await readJsonIfExists(paths.screenPlanPath));
  const transcriptWords = extractTranscriptWords(await readTranscriptJson(absWorkdir));

  return {
    paths,
    rawProd,
    sfxDoc,
    initial: {
      scenes: z.array(SceneSchema).parse(rawScenes),
      overrides: rawOverrides ? OverrideDocSchema.parse(rawOverrides) : emptyOverrideDoc(),
      sfxPlacements: sfxDoc.placements,
      screenPlan,
      transcriptWords,
    },
  };
}

async function syncProductionJson(
  loaded: LoadedWorkdirPatchState,
  result: ApplyPatchResult,
  nextSfx: z.infer<typeof ProductionSfxSchema> | null,
): Promise<void> {
  if (!loaded.rawProd) return;
  if (!result.dirtyFiles.scenes && !nextSfx) return;
  const nextProd: Record<string, unknown> = { ...loaded.rawProd };
  if (result.dirtyFiles.scenes) nextProd.scenes = result.state.scenes;
  if (nextSfx) nextProd.sfx = nextSfx;
  await writeJsonAtomic(loaded.paths.productionPath, nextProd);
}

async function persistDirtyPatchFiles(
  loaded: LoadedWorkdirPatchState,
  result: ApplyPatchResult,
): Promise<void> {
  const { paths, sfxDoc } = loaded;
  if (result.dirtyFiles.scenes) {
    await writeJsonAtomic(paths.scenesPath, result.state.scenes);
  }
  if (result.dirtyFiles.overrides) {
    await writeJsonAtomic(paths.overridesPath, result.state.overrides);
  }
  const nextSfx = result.dirtyFiles.sfx
    ? { ...sfxDoc, placements: result.state.sfxPlacements }
    : null;
  if (nextSfx) {
    await writeJsonAtomic(paths.sfxPath, nextSfx);
  }
  if (result.dirtyFiles.screenPlan) {
    await writeJsonAtomic(paths.screenPlanPath, result.state.screenPlan);
  }
  await syncProductionJson(loaded, result, nextSfx);
}

function printPatchSummary(absWorkdir: string, dryRun: boolean, result: ApplyPatchResult): void {
  const prefix = dryRun ? "[dry-run] " : "";
  console.log(`${prefix}✓ applied ${result.changes.length} action(s) to ${absWorkdir}`);
  for (const c of result.changes) {
    console.log(`  - [${c.actionType}] ${c.summary}`);
  }
  if (result.warnings.length === 0) {
    console.log("✓ 0 semantic warnings");
    return;
  }
  for (const w of result.warnings) {
    console.log(`  [${w.severity}:${w.code}] ${w.message} Fix: ${w.fix}`);
  }
}

export async function runPatchCommand(workdir: string, opts: RunPatchCommandOptions) {
  const absWorkdir = resolve(workdir);
  const rawActions = JSON.parse(await readFile(resolve(opts.actionsPath), "utf8")) as unknown;
  const loaded = await loadWorkdirPatchState(absWorkdir);
  const result = applyPatchActions(loaded.initial, rawActions);
  const dryRun = opts.dryRun === true;

  if (!dryRun) {
    await persistDirtyPatchFiles(loaded, result);
  }

  const payload = {
    ok: true,
    workdir: absWorkdir,
    dryRun,
    changes: result.changes,
    warnings: result.warnings,
    dirtyFiles: result.dirtyFiles,
  };

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    printPatchSummary(absWorkdir, dryRun, result);
  }

  return payload;
}
