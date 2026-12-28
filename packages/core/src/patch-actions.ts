import { z } from "zod/v4";
import { CAPTION_THEME_IDS } from "./captions";
import { ColorGradeSchema } from "./color-grade";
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

export const SetColorGradePatchActionSchema = z.object({
  type: z.literal("setColorGrade"),
  colorGrade: z.union([ColorGradeSchema, z.literal(false)]),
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
  SetColorGradePatchActionSchema,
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
  if (Array.isArray(props.items)) return props.items.length;
  if (Array.isArray(props.steps)) return props.steps.length;
  if (Array.isArray(props.rows)) return props.rows.length;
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

function checkSceneWordBounds(
  scene: Scene,
  wordCount: number | undefined,
  warnings: PatchWarning[],
): void {
  if (scene.anchor.endWord < scene.anchor.startWord) {
    warnings.push({
      code: "SCENE_OUT_OF_BOUNDS",
      severity: "error",
      targetId: scene.id,
      message: `Scene "${scene.id}" has endWord (${scene.anchor.endWord}) before startWord (${scene.anchor.startWord}).`,
      fix: `Update anchor so endWord >= startWord.`,
    });
    return;
  }
  if (wordCount !== undefined && scene.anchor.endWord >= wordCount) {
    const maxIdx = Math.max(0, wordCount - 1);
    warnings.push({
      code: "SCENE_OUT_OF_BOUNDS",
      severity: "warn",
      targetId: scene.id,
      message: `Scene "${scene.id}" ends at word ${scene.anchor.endWord}, but transcript has ${wordCount} words (0..${maxIdx}).`,
      fix: `Clamp anchor.endWord to <= ${maxIdx}.`,
    });
  }
}

function checkSceneItemDensity(
  scene: Scene,
  words: readonly PatchTranscriptWord[] | undefined,
  warnings: PatchWarning[],
): void {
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

function collectSceneBoundWarnings(
  scenes: readonly Scene[],
  words: readonly PatchTranscriptWord[] | undefined,
  warnings: PatchWarning[],
): void {
  const wordCount = words?.length;
  for (const scene of scenes) {
    checkSceneWordBounds(scene, wordCount, warnings);
    checkSceneItemDensity(scene, words, warnings);
  }
}

function collectSceneOverlapWarnings(scenes: readonly Scene[], warnings: PatchWarning[]): void {
  const sortedScenes = scenes.toSorted((a, b) => a.anchor.startWord - b.anchor.startWord);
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
}

function collectSfxClusterWarnings(
  sfxPlacements: PatchWorkdirState["sfxPlacements"],
  warnings: PatchWarning[],
): void {
  const seenSfxWords = new Map<number, string>();
  for (const sfx of sfxPlacements) {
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
}

function collectScreenFocusWarnings(screenPlan: ScreenPlan, warnings: PatchWarning[]): void {
  for (const focus of screenPlan.focus) {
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
}

export function collectPatchWarnings(state: PatchWorkdirState): PatchWarning[] {
  const warnings: PatchWarning[] = [];
  collectSceneBoundWarnings(state.scenes, state.transcriptWords, warnings);
  collectSceneOverlapWarnings(state.scenes, warnings);
  collectSfxClusterWarnings(state.sfxPlacements, warnings);
  collectScreenFocusWarnings(state.screenPlan, warnings);
  return warnings;
}

interface MutablePatchContext {
  scenes: Scene[];
  overrides: OverrideDoc;
  sfxPlacements: z.infer<typeof ProductionSfxPlacementSchema>[];
  screenPlan: ScreenPlan;
  changes: PatchChangeRecord[];
  dirtyFiles: { scenes: boolean; overrides: boolean; sfx: boolean; screenPlan: boolean };
}

function applyAddScene(
  ctx: MutablePatchContext,
  action: z.infer<typeof AddScenePatchActionSchema>,
): void {
  if (ctx.scenes.some((s) => s.id === action.scene.id)) {
    throw new Error(`Duplicate scene id "${action.scene.id}" in addScene action.`);
  }
  validateSceneProps(action.scene);
  ctx.scenes.push(action.scene);
  ctx.dirtyFiles.scenes = true;
  ctx.changes.push({
    actionType: "addScene",
    target: action.scene.id,
    summary: `Added ${action.scene.component} (${action.scene.layout}) at words ${action.scene.anchor.startWord}..${action.scene.anchor.endWord}`,
  });
}

function applyUpdateScene(
  ctx: MutablePatchContext,
  action: z.infer<typeof UpdateScenePatchActionSchema>,
): void {
  const idx = ctx.scenes.findIndex((s) => s.id === action.sceneId);
  const existing = idx >= 0 ? ctx.scenes[idx] : undefined;
  if (!existing) {
    throw new Error(`Scene "${action.sceneId}" not found for updateScene.`);
  }
  const merged: Scene = SceneSchema.parse({
    ...existing,
    ...(action.anchor ? { anchor: action.anchor } : {}),
    ...(action.layout ? { layout: action.layout } : {}),
    ...(action.rationale !== undefined ? { rationale: action.rationale } : {}),
    ...(action.props ? { props: { ...existing.props, ...action.props } } : {}),
  });
  validateSceneProps(merged);
  ctx.scenes[idx] = merged;
  ctx.dirtyFiles.scenes = true;
  ctx.changes.push({
    actionType: "updateScene",
    target: action.sceneId,
    summary: `Updated ${merged.component} ("${action.sceneId}")`,
  });
}

function applyRemoveScene(
  ctx: MutablePatchContext,
  action: z.infer<typeof RemoveScenePatchActionSchema>,
): void {
  const idx = ctx.scenes.findIndex((s) => s.id === action.sceneId);
  if (idx < 0) {
    throw new Error(`Scene "${action.sceneId}" not found for removeScene.`);
  }
  ctx.scenes.splice(idx, 1);
  ctx.dirtyFiles.scenes = true;
  ctx.changes.push({
    actionType: "removeScene",
    target: action.sceneId,
    summary: `Removed scene "${action.sceneId}"`,
  });
}

function applySetTheme(
  ctx: MutablePatchContext,
  action: z.infer<typeof SetThemePatchActionSchema>,
): void {
  ctx.overrides = OverrideDocSchema.parse({
    ...ctx.overrides,
    theme: { ...ctx.overrides.theme, ...action.theme },
  });
  ctx.dirtyFiles.overrides = true;
  ctx.changes.push({
    actionType: "setTheme",
    target: "overrides.theme",
    summary: `Updated theme keys: ${Object.keys(action.theme).join(", ")}`,
  });
}

function applySetCaptionTheme(
  ctx: MutablePatchContext,
  action: z.infer<typeof SetCaptionThemePatchActionSchema>,
): void {
  ctx.overrides = OverrideDocSchema.parse({
    ...ctx.overrides,
    captionTheme: action.captionTheme,
  });
  ctx.dirtyFiles.overrides = true;
  ctx.changes.push({
    actionType: "setCaptionTheme",
    target: "overrides.captionTheme",
    summary: `Set captionTheme to "${action.captionTheme}"`,
  });
}

function summarizeColorGrade(
  grade: z.infer<typeof SetColorGradePatchActionSchema>["colorGrade"],
): string {
  if (grade === false) return "off";
  if (grade.preset) return `preset "${grade.preset}"`;
  if (grade.layers) return `LUT stack (${grade.layers.map((l) => l.lut).join(" + ")})`;
  return `LUT "${grade.lut ?? ""}"`;
}

function applySetColorGrade(
  ctx: MutablePatchContext,
  action: z.infer<typeof SetColorGradePatchActionSchema>,
): void {
  ctx.overrides = OverrideDocSchema.parse({
    ...ctx.overrides,
    colorGrade: action.colorGrade,
  });
  ctx.dirtyFiles.overrides = true;
  ctx.changes.push({
    actionType: "setColorGrade",
    target: "overrides.colorGrade",
    summary: `Set colorGrade to ${summarizeColorGrade(action.colorGrade)}`,
  });
}

function applyAddSfx(
  ctx: MutablePatchContext,
  action: z.infer<typeof AddSfxPatchActionSchema>,
): void {
  ctx.sfxPlacements.push(action.placement);
  ctx.dirtyFiles.sfx = true;
  const wordSuffix = action.placement.word !== undefined ? ` at word ${action.placement.word}` : "";
  ctx.changes.push({
    actionType: "addSfx",
    target: action.placement.soundId,
    summary: `Added SFX "${action.placement.soundId}"${wordSuffix}`,
  });
}

function applyRemoveSfx(
  ctx: MutablePatchContext,
  action: z.infer<typeof RemoveSfxPatchActionSchema>,
): void {
  const idx = ctx.sfxPlacements.findIndex(
    (p) =>
      p.soundId === action.soundId &&
      (action.word === undefined || p.word === action.word) &&
      (action.sceneId === undefined || p.sceneId === action.sceneId),
  );
  if (idx < 0) {
    throw new Error(`SFX placement "${action.soundId}" not found for removeSfx.`);
  }
  ctx.sfxPlacements.splice(idx, 1);
  ctx.dirtyFiles.sfx = true;
  ctx.changes.push({
    actionType: "removeSfx",
    target: action.soundId,
    summary: `Removed SFX "${action.soundId}"`,
  });
}

function applyAddScreenFocus(
  ctx: MutablePatchContext,
  action: z.infer<typeof AddScreenFocusPatchActionSchema>,
): void {
  if (ctx.screenPlan.focus.some((f) => f.id === action.focus.id)) {
    throw new Error(`Duplicate screen focus id "${action.focus.id}" in addScreenFocus.`);
  }
  ctx.screenPlan.focus.push(action.focus);
  ctx.dirtyFiles.screenPlan = true;
  ctx.changes.push({
    actionType: "addScreenFocus",
    target: action.focus.id,
    summary: `Added screen focus "${action.focus.id}" (${action.focus.srcStart}s..${action.focus.srcEnd}s)`,
  });
}

function applyRemoveScreenFocus(
  ctx: MutablePatchContext,
  action: z.infer<typeof RemoveScreenFocusPatchActionSchema>,
): void {
  const idx = ctx.screenPlan.focus.findIndex((f) => f.id === action.id);
  if (idx < 0) {
    throw new Error(`Screen focus "${action.id}" not found for removeScreenFocus.`);
  }
  ctx.screenPlan.focus.splice(idx, 1);
  ctx.dirtyFiles.screenPlan = true;
  ctx.changes.push({
    actionType: "removeScreenFocus",
    target: action.id,
    summary: `Removed screen focus "${action.id}"`,
  });
}

type PatchActionHandlerMap = {
  [K in PatchAction["type"]]: (
    ctx: MutablePatchContext,
    action: Extract<PatchAction, { type: K }>,
  ) => void;
};

const PATCH_ACTION_HANDLERS: PatchActionHandlerMap = {
  addScene: applyAddScene,
  updateScene: applyUpdateScene,
  removeScene: applyRemoveScene,
  setTheme: applySetTheme,
  setCaptionTheme: applySetCaptionTheme,
  setColorGrade: applySetColorGrade,
  addSfx: applyAddSfx,
  removeSfx: applyRemoveSfx,
  addScreenFocus: applyAddScreenFocus,
  removeScreenFocus: applyRemoveScreenFocus,
};

function dispatchPatchAction(ctx: MutablePatchContext, action: PatchAction): void {
  const handler = PATCH_ACTION_HANDLERS[action.type] as (
    c: MutablePatchContext,
    a: PatchAction,
  ) => void;
  handler(ctx, action);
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
  const ctx: MutablePatchContext = {
    scenes: structuredClone(initial.scenes),
    overrides: OverrideDocSchema.parse(structuredClone(initial.overrides)),
    sfxPlacements: structuredClone(initial.sfxPlacements),
    screenPlan: ScreenPlanSchema.parse(structuredClone(initial.screenPlan)),
    changes: [],
    dirtyFiles: { scenes: false, overrides: false, sfx: false, screenPlan: false },
  };

  for (const action of actions) {
    dispatchPatchAction(ctx, action);
  }

  const nextState: PatchWorkdirState = {
    scenes: ctx.scenes,
    overrides: ctx.overrides,
    sfxPlacements: ctx.sfxPlacements,
    screenPlan: ctx.screenPlan,
    transcriptWords: initial.transcriptWords,
  };

  return {
    state: nextState,
    changes: ctx.changes,
    warnings: collectPatchWarnings(nextState),
    dirtyFiles: ctx.dirtyFiles,
  };
}
