import { z } from "zod/v4";
import { CAPTION_THEME_IDS } from "./captions";
import { type OverrideDoc, OverrideDocSchema } from "./overrides-doc-schema";
import { SCENE_REGISTRY } from "./scene-registry";
import {
  LayoutSchema,
  type Scene,
  SceneAnchorSchema,
  SceneSchema,
  ThemeSchema,
} from "./scene-schema";
import { ProductionSfxSchema } from "./schema";
import { ScreenFocusCueSchema } from "./screen-focus";
import { type ScreenPlan, ScreenPlanSchema } from "./screen-plan";

const ProductionSfxPlacementSchema = ProductionSfxSchema.shape.placements.element;

const CaptionThemeEnumSchema = z.enum(CAPTION_THEME_IDS);

export const AddScenePatchActionSchema = z.object({
  type: z.literal("addScene"),
  scene: SceneSchema,
});

export const UpdateScenePatchActionSchema = z.object({
  type: z.literal("updateScene"),
  sceneId: z.string().min(1),
  anchor: SceneAnchorSchema.optional(),
  layout: LayoutSchema.optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  rationale: z.string().optional(),
});

export const RemoveScenePatchActionSchema = z.object({
  type: z.literal("removeScene"),
  sceneId: z.string().min(1),
});

export const SetThemePatchActionSchema = z.object({
  type: z.literal("setTheme"),
  theme: ThemeSchema.partial(),
});

export const SetCaptionThemePatchActionSchema = z.object({
  type: z.literal("setCaptionTheme"),
  captionTheme: CaptionThemeEnumSchema,
});

export const AddSfxPatchActionSchema = z.object({
  type: z.literal("addSfx"),
  placement: ProductionSfxPlacementSchema,
});

export const RemoveSfxPatchActionSchema = z.object({
  type: z.literal("removeSfx"),
  soundId: z.string().min(1),
  word: z.number().int().nonnegative().optional(),
  sceneId: z.string().min(1).optional(),
});

export const AddScreenFocusPatchActionSchema = z.object({
  type: z.literal("addScreenFocus"),
  focus: ScreenFocusCueSchema,
});

export const RemoveScreenFocusPatchActionSchema = z.object({
  type: z.literal("removeScreenFocus"),
  id: z.string().min(1),
});

export const PatchActionSchema = z.discriminatedUnion("type", [
  AddScenePatchActionSchema,
  UpdateScenePatchActionSchema,
  RemoveScenePatchActionSchema,
  SetThemePatchActionSchema,
  SetCaptionThemePatchActionSchema,
  AddSfxPatchActionSchema,
  RemoveSfxPatchActionSchema,
  AddScreenFocusPatchActionSchema,
  RemoveScreenFocusPatchActionSchema,
]);

export type PatchAction = z.infer<typeof PatchActionSchema>;
export const PatchActionListSchema = z.array(PatchActionSchema).min(1);

export type PatchWarningCode =
  | "SCENE_OUT_OF_BOUNDS"
  | "SCENE_OVERLAP"
  | "SCENE_TOO_SHORT_FOR_ITEMS"
  | "DUPLICATE_SFX_CLUSTER"
  | "SCREEN_FOCUS_INVALID_WINDOW";

export interface PatchWarning {
  readonly code: PatchWarningCode;
  readonly severity: "warn" | "error";
  readonly targetId?: string;
  readonly message: string;
  readonly fix: string;
}

export interface PatchChangeRecord {
  readonly actionType: PatchAction["type"];
  readonly target: string;
  readonly summary: string;
}

export interface PatchTranscriptWord {
  readonly start: number;
  readonly end: number;
}

export interface PatchWorkdirState {
  readonly scenes: Scene[];
  readonly overrides: OverrideDoc;
  readonly sfxPlacements: z.infer<typeof ProductionSfxPlacementSchema>[];
  readonly screenPlan: ScreenPlan;
  readonly transcriptWords?: readonly PatchTranscriptWord[];
}

export interface ApplyPatchResult {
  readonly state: PatchWorkdirState;
  readonly changes: readonly PatchChangeRecord[];
  readonly warnings: readonly PatchWarning[];
  readonly dirtyFiles: {
    readonly scenes: boolean;
    readonly overrides: boolean;
    readonly sfx: boolean;
    readonly screenPlan: boolean;
  };
}

function validateSceneProps(scene: Scene): void {
  const entry = SCENE_REGISTRY[scene.component];
  const parsed = entry.propsSchema.safeParse(scene.props);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") || "props";
    throw new Error(
      `Invalid props for ${scene.component} ("${scene.id}") at ${path}: ${issue?.message ?? "validation failed"}`,
    );
  }
}

function sceneItemCount(scene: Scene): number {
  const props = scene.props;
  const items = props.items;
  if (Array.isArray(items)) return items.length;
  const steps = props.steps;
  if (Array.isArray(steps)) return steps.length;
  const rows = props.rows;
  if (Array.isArray(rows)) return rows.length;
  return 0;
}

function estimateSceneDurationSec(
  scene: Scene,
  words: readonly PatchTranscriptWord[] | undefined,
): number | null {
  if (!words || words.length === 0) return null;
  const startWord = words[scene.anchor.startWord];
  const endWord = words[scene.anchor.endWord];
  if (!startWord || !endWord) return null;
  return Math.max(0, endWord.end - startWord.start);
}

export function collectPatchWarnings(state: PatchWorkdirState): PatchWarning[] {
  const warnings: PatchWarning[] = [];
  const words = state.transcriptWords;
  const wordCount = words?.length;

  for (const scene of state.scenes) {
    if (scene.anchor.endWord < scene.anchor.startWord) {
      warnings.push({
        code: "SCENE_OUT_OF_BOUNDS",
        severity: "error",
        targetId: scene.id,
        message: `Scene "${scene.id}" has endWord (${scene.anchor.endWord}) before startWord (${scene.anchor.startWord}).`,
        fix: `Update anchor so endWord >= startWord.`,
      });
    } else if (wordCount !== undefined && scene.anchor.endWord >= wordCount) {
      warnings.push({
        code: "SCENE_OUT_OF_BOUNDS",
        severity: "warn",
        targetId: scene.id,
        message: `Scene "${scene.id}" ends at word ${scene.anchor.endWord}, but transcript has ${wordCount} words (0..${Math.max(0, wordCount - 1)}).`,
        fix: `Clamp anchor.endWord to <= ${Math.max(0, wordCount - 1)}.`,
      });
    }

    const count = sceneItemCount(scene);
    const dur = estimateSceneDurationSec(scene, words);
    if (count >= 4 && dur !== null && dur < count * 0.35) {
      warnings.push({
        code: "SCENE_TOO_SHORT_FOR_ITEMS",
        severity: "warn",
        targetId: scene.id,
        message: `Scene "${scene.id}" (${scene.component}) has ${count} items in ${dur.toFixed(2)}s (< ${(count * 0.35).toFixed(2)}s needed for staggered entrance).`,
        fix: `Extend anchor.endWord or trim item count to <= ${Math.max(2, Math.floor(dur / 0.35))}.`,
      });
    }
  }

  const sortedScenes = state.scenes.toSorted((a, b) => a.anchor.startWord - b.anchor.startWord);
  for (let i = 1; i < sortedScenes.length; i += 1) {
    const prev = sortedScenes[i - 1];
    const curr = sortedScenes[i];
    if (prev && curr && curr.anchor.startWord <= prev.anchor.endWord) {
      warnings.push({
        code: "SCENE_OVERLAP",
        severity: "warn",
        targetId: curr.id,
        message: `Scene "${curr.id}" (words ${curr.anchor.startWord}..${curr.anchor.endWord}) overlaps "${prev.id}" (words ${prev.anchor.startWord}..${prev.anchor.endWord}).`,
        fix: `Shift "${curr.id}" startWord to >= ${prev.anchor.endWord + 1} or shorten "${prev.id}".`,
      });
    }
  }

  const seenSfxWords = new Map<number, string>();
  for (const sfx of state.sfxPlacements) {
    if (sfx.word === undefined) continue;
    const prevSound = seenSfxWords.get(sfx.word);
    if (prevSound) {
      warnings.push({
        code: "DUPLICATE_SFX_CLUSTER",
        severity: "warn",
        targetId: `${sfx.soundId}@w${sfx.word}`,
        message: `Multiple SFX ("${prevSound}" and "${sfx.soundId}") trigger on the same word index ${sfx.word}.`,
        fix: `Remove one placement or offset its word index by at least 2 words.`,
      });
    } else {
      seenSfxWords.set(sfx.word, sfx.soundId);
    }
  }

  for (const focus of state.screenPlan.focus) {
    if (focus.srcEnd <= focus.srcStart) {
      warnings.push({
        code: "SCREEN_FOCUS_INVALID_WINDOW",
        severity: "error",
        targetId: focus.id,
        message: `Screen focus "${focus.id}" has srcEnd (${focus.srcEnd}s) <= srcStart (${focus.srcStart}s).`,
        fix: `Ensure srcEnd > srcStart for "${focus.id}".`,
      });
    }
  }

  return warnings;
}

/**
 * Atomically apply a validated list of patch actions in memory.
 * Throws before mutating caller state if any action is invalid or references a missing target.
 */
export function applyPatchActions(
  initial: PatchWorkdirState,
  rawActions: unknown,
): ApplyPatchResult {
  const actions = PatchActionListSchema.parse(rawActions);
  const scenes: Scene[] = structuredClone(initial.scenes);
  let overrides: OverrideDoc = OverrideDocSchema.parse(structuredClone(initial.overrides));
  const sfxPlacements = structuredClone(initial.sfxPlacements);
  const screenPlan: ScreenPlan = ScreenPlanSchema.parse(structuredClone(initial.screenPlan));

  const changes: PatchChangeRecord[] = [];
  const dirtyFiles = { scenes: false, overrides: false, sfx: false, screenPlan: false };

  for (const action of actions) {
    switch (action.type) {
      case "addScene": {
        if (scenes.some((s) => s.id === action.scene.id)) {
          throw new Error(`Duplicate scene id "${action.scene.id}" in addScene action.`);
        }
        validateSceneProps(action.scene);
        scenes.push(action.scene);
        dirtyFiles.scenes = true;
        changes.push({
          actionType: "addScene",
          target: action.scene.id,
          summary: `Added ${action.scene.component} (${action.scene.layout}) at words ${action.scene.anchor.startWord}..${action.scene.anchor.endWord}`,
        });
        break;
      }
      case "updateScene": {
        const idx = scenes.findIndex((s) => s.id === action.sceneId);
        if (idx < 0) {
          throw new Error(`Scene "${action.sceneId}" not found for updateScene.`);
        }
        const existing = scenes[idx];
        if (!existing) throw new Error(`Scene "${action.sceneId}" not found.`);
        const merged: Scene = SceneSchema.parse({
          ...existing,
          ...(action.anchor ? { anchor: action.anchor } : {}),
          ...(action.layout ? { layout: action.layout } : {}),
          ...(action.rationale !== undefined ? { rationale: action.rationale } : {}),
          ...(action.props ? { props: { ...existing.props, ...action.props } } : {}),
        });
        validateSceneProps(merged);
        scenes[idx] = merged;
        dirtyFiles.scenes = true;
        changes.push({
          actionType: "updateScene",
          target: action.sceneId,
          summary: `Updated ${merged.component} ("${action.sceneId}")`,
        });
        break;
      }
      case "removeScene": {
        const idx = scenes.findIndex((s) => s.id === action.sceneId);
        if (idx < 0) {
          throw new Error(`Scene "${action.sceneId}" not found for removeScene.`);
        }
        scenes.splice(idx, 1);
        dirtyFiles.scenes = true;
        changes.push({
          actionType: "removeScene",
          target: action.sceneId,
          summary: `Removed scene "${action.sceneId}"`,
        });
        break;
      }
      case "setTheme": {
        overrides = OverrideDocSchema.parse({
          ...overrides,
          theme: { ...overrides.theme, ...action.theme },
        });
        dirtyFiles.overrides = true;
        changes.push({
          actionType: "setTheme",
          target: "overrides.theme",
          summary: `Updated theme keys: ${Object.keys(action.theme).join(", ")}`,
        });
        break;
      }
      case "setCaptionTheme": {
        overrides = OverrideDocSchema.parse({
          ...overrides,
          captionTheme: action.captionTheme,
        });
        dirtyFiles.overrides = true;
        changes.push({
          actionType: "setCaptionTheme",
          target: "overrides.captionTheme",
          summary: `Set captionTheme to "${action.captionTheme}"`,
        });
        break;
      }
      case "addSfx": {
        sfxPlacements.push(action.placement);
        dirtyFiles.sfx = true;
        changes.push({
          actionType: "addSfx",
          target: action.placement.soundId,
          summary: `Added SFX "${action.placement.soundId}"${action.placement.word !== undefined ? ` at word ${action.placement.word}` : ""}`,
        });
        break;
      }
      case "removeSfx": {
        const idx = sfxPlacements.findIndex(
          (p) =>
            p.soundId === action.soundId &&
            (action.word === undefined || p.word === action.word) &&
            (action.sceneId === undefined || p.sceneId === action.sceneId),
        );
        if (idx < 0) {
          throw new Error(`SFX placement "${action.soundId}" not found for removeSfx.`);
        }
        sfxPlacements.splice(idx, 1);
        dirtyFiles.sfx = true;
        changes.push({
          actionType: "removeSfx",
          target: action.soundId,
          summary: `Removed SFX "${action.soundId}"`,
        });
        break;
      }
      case "addScreenFocus": {
        if (screenPlan.focus.some((f) => f.id === action.focus.id)) {
          throw new Error(`Duplicate screen focus id "${action.focus.id}" in addScreenFocus.`);
        }
        screenPlan.focus.push(action.focus);
        dirtyFiles.screenPlan = true;
        changes.push({
          actionType: "addScreenFocus",
          target: action.focus.id,
          summary: `Added screen focus "${action.focus.id}" (${action.focus.srcStart}s..${action.focus.srcEnd}s)`,
        });
        break;
      }
      case "removeScreenFocus": {
        const idx = screenPlan.focus.findIndex((f) => f.id === action.id);
        if (idx < 0) {
          throw new Error(`Screen focus "${action.id}" not found for removeScreenFocus.`);
        }
        screenPlan.focus.splice(idx, 1);
        dirtyFiles.screenPlan = true;
        changes.push({
          actionType: "removeScreenFocus",
          target: action.id,
          summary: `Removed screen focus "${action.id}"`,
        });
        break;
      }
      default: {
        const exhaustive: never = action;
        throw new Error(`Unhandled patch action: ${String(exhaustive)}`);
      }
    }
  }

  const nextState: PatchWorkdirState = {
    scenes,
    overrides,
    sfxPlacements,
    screenPlan,
    transcriptWords: initial.transcriptWords,
  };
  const warnings = collectPatchWarnings(nextState);

  return { state: nextState, changes, warnings, dirtyFiles };
}
