import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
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

function extractTranscriptWords(raw: unknown): readonly PatchTranscriptWord[] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const words = Array.isArray(record.words) ? record.words : Array.isArray(raw) ? raw : null;
  if (!words) return undefined;
  const out: PatchTranscriptWord[] = [];
  for (const w of words) {
    if (w && typeof w === "object") {
      const wr = w as Record<string, unknown>;
      if (typeof wr.start === "number" && typeof wr.end === "number") {
        out.push({ start: wr.start, end: wr.end });
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

export async function runPatchCommand(workdir: string, opts: RunPatchCommandOptions) {
  const absWorkdir = resolve(workdir);
  const absActions = resolve(opts.actionsPath);
  const rawActions = JSON.parse(await readFile(absActions, "utf8")) as unknown;

  const scenesPath = join(absWorkdir, "scenes.json");
  const productionPath = join(absWorkdir, "production.json");
  const overridesPath = join(absWorkdir, "overrides.json");
  const sfxPath = join(absWorkdir, "sfx-plan.json");
  const screenPlanPath = join(absWorkdir, "screen-plan.json");

  const rawProd = (await readJsonIfExists(productionPath)) as Record<string, unknown> | null;
  const rawScenes = (await readJsonIfExists(scenesPath)) ?? rawProd?.scenes ?? [];
  const rawOverrides = await readJsonIfExists(overridesPath);
  const rawSfx = (await readJsonIfExists(sfxPath)) ?? rawProd?.sfx ?? null;
  const rawScreenPlan = await readJsonIfExists(screenPlanPath);
  const rawTranscript =
    (await readJsonIfExists(join(absWorkdir, "transcript.json"))) ??
    (await readJsonIfExists(join(absWorkdir, "transcript.asr.json")));

  const scenes = z.array(SceneSchema).parse(rawScenes);
  const overrides = rawOverrides ? OverrideDocSchema.parse(rawOverrides) : emptyOverrideDoc();
  const sfxDoc = rawSfx
    ? ProductionSfxSchema.parse(rawSfx)
    : { level: "normal" as const, placements: [] };
  const screenPlan = rawScreenPlan
    ? ScreenPlanSchema.parse(rawScreenPlan)
    : { focus: [], redactions: [] };

  const initial: PatchWorkdirState = {
    scenes,
    overrides,
    sfxPlacements: sfxDoc.placements,
    screenPlan,
    transcriptWords: extractTranscriptWords(rawTranscript),
  };

  const result = applyPatchActions(initial, rawActions);
  const dryRun = opts.dryRun === true;

  if (!dryRun) {
    if (result.dirtyFiles.scenes) {
      await writeJsonAtomic(scenesPath, result.state.scenes);
      if (rawProd) {
        await writeJsonAtomic(productionPath, { ...rawProd, scenes: result.state.scenes });
      }
    }
    if (result.dirtyFiles.overrides) {
      await writeJsonAtomic(overridesPath, result.state.overrides);
    }
    if (result.dirtyFiles.sfx) {
      const nextSfx = { ...sfxDoc, placements: result.state.sfxPlacements };
      await writeJsonAtomic(sfxPath, nextSfx);
      if (rawProd) {
        await writeJsonAtomic(productionPath, { ...rawProd, sfx: nextSfx });
      }
    }
    if (result.dirtyFiles.screenPlan) {
      await writeJsonAtomic(screenPlanPath, result.state.screenPlan);
    }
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
    console.log(
      `${dryRun ? "[dry-run] " : ""}✓ applied ${result.changes.length} action(s) to ${absWorkdir}`,
    );
    for (const c of result.changes) {
      console.log(`  - [${c.actionType}] ${c.summary}`);
    }
    if (result.warnings.length === 0) {
      console.log("✓ 0 semantic warnings");
    } else {
      for (const w of result.warnings) {
        console.log(`  [${w.severity}:${w.code}] ${w.message} Fix: ${w.fix}`);
      }
    }
  }

  return payload;
}
