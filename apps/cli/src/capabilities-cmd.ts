import {
  AUDIO_ENHANCE_PRESETS,
  BackgroundSchema,
  CAPTION_THEME_IDS,
  CleanupLevelSchema,
  GRADE_PRESETS,
  GRAPHICS_MODES,
  RESOLUTION_CHOICES,
  SceneComponentIdSchema,
  WALLPAPER_COUNT,
} from "@clipyk/core";
import { colorGradeChoices, extrasFor } from "./interactive/produce-wizard-options";
import { buildShrinkSchemaDoc } from "./schema-docs-extra";

const ASPECT_RATIOS = ["9:16", "16:9", "original"] as const;

function frameBackgroundTypes(): string[] {
  return BackgroundSchema.options
    .map((schema) => schema.shape.type.value)
    .filter((type) => type !== "none");
}

/**
 * Live, source-derived manifest of `clipyk produce` capabilities so AI agents
 * and tooling can query authoritative presets, themes, extras, and components
 * instead of maintaining static copies in prompts or docs.
 */
export function buildCapabilitiesManifest() {
  return {
    audioEnhancePresets: [...AUDIO_ENHANCE_PRESETS],
    colorGradePresets: colorGradeChoices().map((grade) => ({
      id: grade.value,
      label: grade.label,
      hint: grade.hint,
    })),
    colorGradePresetIds: Object.keys(GRADE_PRESETS),
    captionThemes: [...CAPTION_THEME_IDS],
    aspectRatios: [...ASPECT_RATIOS],
    resolutions: [...RESOLUTION_CHOICES],
    cleanupLevels: [...CleanupLevelSchema.options],
    shrinkPresets: buildShrinkSchemaDoc().presets,
    wallpaperRange: { min: 1, max: WALLPAPER_COUNT },
    frameBackgroundTypes: frameBackgroundTypes(),
    graphicsModes: [...GRAPHICS_MODES],
    sceneComponentIds: [...SceneComponentIdSchema.options],
    wizardExtras: extrasFor(true).map((extra) => ({
      value: extra.value,
      category: extra.category,
      label: extra.label,
      hint: extra.hint,
    })),
  };
}

function formatCapabilitiesText(manifest: ReturnType<typeof buildCapabilitiesManifest>): string {
  return [
    `audioEnhancePresets: ${manifest.audioEnhancePresets.join(", ")}`,
    `colorGradePresets: ${manifest.colorGradePresetIds.join(", ")}`,
    `captionThemes: ${manifest.captionThemes.join(", ")}`,
    `aspectRatios: ${manifest.aspectRatios.join(", ")}`,
    `resolutions: ${manifest.resolutions.join(", ")}`,
    `cleanupLevels: ${manifest.cleanupLevels.join(", ")}`,
    `shrinkPresets: ${manifest.shrinkPresets.map((preset) => preset.id).join(", ")}`,
    `wallpaperRange: ${manifest.wallpaperRange.min}-${manifest.wallpaperRange.max}`,
    `frameBackgroundTypes: ${manifest.frameBackgroundTypes.join(", ")}`,
    `graphicsModes: ${manifest.graphicsModes.join(", ")}`,
    `sceneComponentIds (${manifest.sceneComponentIds.length}): ${manifest.sceneComponentIds.join(", ")}`,
    `wizardExtras (${manifest.wizardExtras.length}): ${manifest.wizardExtras.map((extra) => extra.value).join(", ")}`,
  ].join("\n");
}

export function runCapabilitiesCommand(opts?: { json?: boolean }): void {
  const manifest = buildCapabilitiesManifest();
  const output = opts?.json ? JSON.stringify(manifest, null, 2) : formatCapabilitiesText(manifest);
  process.stdout.write(`${output}\n`);
}
