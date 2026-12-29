import {
  GRADE_PRESETS,
  gradeToSvgFilterSpec,
  resolveGradeToLook,
  type ColorGrade,
  type ColorGradeLayer,
  type SvgGradeFilterSpec,
} from "@clipyk/core/browser";

export type LutSpaceFilter = "all" | "rec709" | "log" | "utility";

export interface LutMenuItem {
  id: string;
  title: string;
  file: string;
  pack?: string;
  inputSpace?: "rec709" | "log" | "utility" | "unknown";
  size?: number;
  tags?: string[];
}

export interface LutMenu {
  items: LutMenuItem[];
  issues: Array<{ file: string; message: string }>;
  configGrade: ColorGrade | null;
}

export const EMPTY_LUT_MENU: LutMenu = { items: [], issues: [], configGrade: null };

export const GRADE_PRESET_IDS: string[] = Object.keys(GRADE_PRESETS);

const TWEAK_KEYS = ["intensity", "exposure", "temperature", "saturation", "contrast"] as const;

function extractGradeTweaks(current: ColorGrade | false | undefined): Partial<ColorGrade> {
  if (!current) return {};
  const tweaks: Partial<ColorGrade> = {};
  for (const key of TWEAK_KEYS) {
    if (current[key] !== undefined) tweaks[key] = current[key];
  }
  return tweaks;
}

export function hasLutGrade(grade: ColorGrade | null | undefined): boolean {
  if (!grade) return false;
  return grade.lut !== undefined || (grade.layers !== undefined && grade.layers.length > 0);
}

function stackedLayersOf(grade: ColorGrade): ColorGradeLayer[] {
  return grade.layers && grade.layers.length > 0 ? grade.layers : [];
}

export function lutLayersOf(grade: ColorGrade | null | undefined): ColorGradeLayer[] {
  if (!grade) return [];
  const layers = stackedLayersOf(grade);
  if (layers.length > 0) return layers;
  return grade.lut !== undefined ? [{ lut: grade.lut, intensity: 1 }] : [];
}

function primaryLutOf(grade: ColorGrade): string | undefined {
  return grade.layers?.[0]?.lut ?? grade.lut;
}

export function gradeSourceValue(
  docGrade: ColorGrade | false | undefined,
  configGrade: ColorGrade | null,
): string {
  if (docGrade === false) return "off";
  if (docGrade === undefined) return configGrade !== null ? "default" : "off";
  const lut = primaryLutOf(docGrade);
  return lut !== undefined ? `lut:${lut}` : `preset:${docGrade.preset ?? ""}`;
}

export function gradeForSource(
  value: string,
  current: ColorGrade | false | undefined,
): ColorGrade | false | undefined {
  if (value === "default") return undefined;
  if (value === "off") return false;
  const tweaks = extractGradeTweaks(current);
  if (value.startsWith("lut:")) return { lut: value.slice("lut:".length), ...tweaks };
  return { preset: value.slice("preset:".length), ...tweaks };
}

export function addLutLayer(current: ColorGrade, lutFile: string): ColorGrade {
  const existing = lutLayersOf(current);
  if (existing.length >= 3) return current;
  const tweaks = extractGradeTweaks(current);
  const nextLayers: ColorGradeLayer[] = [
    ...existing,
    { lut: lutFile, intensity: existing.length === 0 ? 1 : 0.5 },
  ];
  return { layers: nextLayers, ...tweaks };
}

function isFullStrengthLayer(layer: ColorGradeLayer | undefined): layer is ColorGradeLayer {
  return layer !== undefined && (layer.intensity ?? 1) === 1;
}

function packLayersGrade(layers: ColorGradeLayer[], tweaks: Partial<ColorGrade>): ColorGrade {
  if (layers.length === 1 && isFullStrengthLayer(layers[0])) {
    return { lut: layers[0].lut, ...tweaks };
  }
  return { layers, ...tweaks };
}

export function updateLutLayer(
  current: ColorGrade,
  index: number,
  patch: Partial<ColorGradeLayer>,
): ColorGrade {
  const existing = lutLayersOf(current);
  if (index < 0 || index >= existing.length) return current;
  const nextLayers = existing.map((layer, i) => (i === index ? { ...layer, ...patch } : layer));
  return packLayersGrade(nextLayers, extractGradeTweaks(current));
}

export function removeLutLayer(current: ColorGrade, index: number): ColorGrade {
  const existing = lutLayersOf(current);
  const nextLayers = existing.filter((_, i) => i !== index);
  if (nextLayers.length === 0) return current;
  const tweaks = extractGradeTweaks(current);
  if (nextLayers.length === 1) {
    return { lut: nextLayers[0]!.lut, ...tweaks };
  }
  return { layers: nextLayers, ...tweaks };
}

export function filterLutItems(
  items: readonly LutMenuItem[],
  space: LutSpaceFilter,
): LutMenuItem[] {
  if (space === "all") return [...items];
  return items.filter((item) => (item.inputSpace ?? "unknown") === space);
}

export function groupLutsByPack(
  items: readonly LutMenuItem[],
): Array<{ pack: string; items: LutMenuItem[] }> {
  const groups = new Map<string, LutMenuItem[]>();
  for (const item of items) {
    const pack = item.pack ?? "default";
    const list = groups.get(pack) ?? [];
    list.push(item);
    groups.set(pack, list);
  }
  return [...groups.entries()].map(([pack, groupItems]) => ({ pack, items: groupItems }));
}

export function effectiveGrade(
  docGrade: ColorGrade | false | undefined,
  configGrade: ColorGrade | null,
): ColorGrade | null {
  if (docGrade === false) return null;
  if (docGrade !== undefined) return docGrade;
  return configGrade;
}

export function gradeSliderState(grade: ColorGrade): {
  intensity: number;
  exposure: number;
  temperature: number;
  saturation: number;
  contrast: number;
} {
  const defaultIntensity =
    grade.preset !== undefined
      ? ((GRADE_PRESETS as Partial<Record<string, { defaultIntensity: number }>>)[grade.preset]
          ?.defaultIntensity ?? 1)
      : 1;
  return {
    intensity: grade.intensity ?? defaultIntensity,
    exposure: grade.exposure ?? 0,
    temperature: grade.temperature ?? 0,
    saturation: grade.saturation ?? 1,
    contrast: grade.contrast ?? 1,
  };
}

export function configGradeName(configGrade: ColorGrade): string {
  const layers = stackedLayersOf(configGrade);
  if (layers.length > 0) return `LUT stack (${layers.length})`;
  if (configGrade.lut !== undefined) return `LUT ${configGrade.lut}`;
  return configGrade.preset ?? "grade";
}

export function liveGradeSpec(
  docGrade: ColorGrade | false | undefined,
  bakedSpec: SvgGradeFilterSpec | undefined,
  lutPreviewSpec?: SvgGradeFilterSpec,
): SvgGradeFilterSpec | undefined {
  if (docGrade === false) return undefined;
  if (docGrade === undefined) return lutPreviewSpec ?? bakedSpec;
  const resolved = resolveGradeToLook(docGrade);
  return resolved.kind === "preset" ? gradeToSvgFilterSpec(resolved) : lutPreviewSpec;
}
