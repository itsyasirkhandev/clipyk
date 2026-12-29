import { z } from "zod/v4";

/**
 * Color grade — the whole module is pure (no filesystem, no TTY) so every
 * curve, LUT sample and matrix can be tested against hand-computed values.
 *
 * The user-facing shape below is shared by config.json, overrides.json and
 * the CLI, so it is parsed with zod here once rather than coerced at three
 * consumers. `preset` names a bundled parametric look; `lut` names a `.cube`
 * file under `~/.clipyk/luts` (relative path or basename); `layers` stacks up
 * to 3 `.cube` LUTs in order (e.g., technical LOG->Rec.709 + creative look).
 */
export const ColorGradeLayerSchema = z.strictObject({
  /** `.cube` path relative to `~/.clipyk/luts` (e.g., `iwltbap/Rec.709/8850 - Rec709.cube` or `cinema.cube`). */
  lut: z.string().min(1),
  /** 0..1 blend for this layer. Default: 1. */
  intensity: z.number().min(0).max(1).optional(),
});
export type ColorGradeLayer = z.infer<typeof ColorGradeLayerSchema>;

export const ColorGradeSchema = z
  .strictObject({
    /** Bundled parametric look id — one of `Object.keys(GRADE_PRESETS)`. */
    preset: z.string().optional(),
    /** Single `.cube` path under `~/.clipyk/luts` (basename or pack-relative path). */
    lut: z.string().optional(),
    /** Stacked `.cube` LUT layers applied in order (1..3). */
    layers: z.array(ColorGradeLayerSchema).min(1).max(3).optional(),
    /** 0..1 blend toward the graded image. Default: the preset's own, or 1 for a LUT. */
    intensity: z.number().min(0).max(1).optional(),
    /** Exposure in EV (stops). */
    exposure: z.number().min(-2).max(2).optional(),
    /** Warm (+) / cool (−), a deliberately small per-channel gain. */
    temperature: z.number().min(-100).max(100).optional(),
    /** 1 = unchanged. */
    saturation: z.number().min(0).max(2).optional(),
    /** 1 = unchanged. */
    contrast: z.number().min(0).max(2).optional(),
  })
  .refine(
    (g) => {
      const count =
        Number(g.preset !== undefined) +
        Number(g.lut !== undefined) +
        Number(g.layers !== undefined);
      return count === 1;
    },
    {
      message:
        'set exactly one of "preset", "lut", or "layers" — a grade needs one look source, not zero or multiple',
    },
  );
export type ColorGrade = z.infer<typeof ColorGradeSchema>;

/**
 * The internal parametric look. Tints are small additive per-channel biases
 * weighted by luma (split-toning): `shadowTint` pulls the darks, one minus
 * luma at a time, `highlightTint` the brights.
 */
export interface LookParams {
  /** -100..100, warm (+) / cool (−) — mapped to per-channel gains in `applyGrade`. */
  temperature: number;
  /** Green-magenta axis, same tiny-gain scale as temperature. */
  tint: number;
  /** EV. */
  exposure: number;
  /** Pivot-0.5 slope; 1 = unchanged. */
  contrast: number;
  /** Raised black floor, 0..~0.1 in practice. */
  lift: number;
  /** 1 = unchanged, 0 = mono. */
  saturation: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  /** What `intensity` means when the user didn't set one. */
  defaultIntensity: number;
}

/** A look that changes nothing — the base every preset and tweak builds on. */
export const IDENTITY_LOOK: LookParams = {
  temperature: 0,
  tint: 0,
  exposure: 0,
  contrast: 1,
  lift: 0,
  saturation: 1,
  shadowTint: [0, 0, 0],
  highlightTint: [0, 0, 0],
  defaultIntensity: 1,
};

export type GradePresetId =
  | "talking-head"
  | "teal-orange"
  | "filmic-fade"
  | "cwa"
  | "punchy"
  | "mono";

export const GRADE_PRESETS: Record<GradePresetId, LookParams> = {
  "talking-head": {
    ...IDENTITY_LOOK,
    temperature: 10,
    contrast: 1.06,
    lift: 0.045,
    saturation: 1.05,
    defaultIntensity: 0.6,
  },
  "teal-orange": {
    ...IDENTITY_LOOK,
    shadowTint: [-0.03, 0.01, 0.04],
    highlightTint: [0.04, 0.01, -0.03],
    contrast: 1.15,
    saturation: 1.05,
    defaultIntensity: 0.7,
  },
  "filmic-fade": {
    ...IDENTITY_LOOK,
    lift: 0.06,
    contrast: 0.95,
    saturation: 0.9,
    temperature: 8,
    defaultIntensity: 0.8,
  },
  punchy: {
    ...IDENTITY_LOOK,
    contrast: 1.2,
    saturation: 1.15,
    defaultIntensity: 0.7,
  },
  cwa: {
    ...IDENTITY_LOOK,
    temperature: 6,
    exposure: 0.1,
    contrast: 1.09,
    lift: 0.05,
    saturation: 1.06,
    shadowTint: [-0.015, 0.0, 0.02],
    highlightTint: [0.02, 0.005, -0.01],
    defaultIntensity: 1,
  },
  mono: {
    ...IDENTITY_LOOK,
    saturation: 0,
    contrast: 1.1,
    defaultIntensity: 1,
  },
};

/** Rec.709 luma weights — the footage this pipeline grades is Rec.709. */
const LUMA: [number, number, number] = [0.2126, 0.7152, 0.0722];

const clamp01 = (c: number): number => Math.min(1, Math.max(0, c));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

function channelCurve(params: LookParams, channel: 0 | 1 | 2, value: number): number {
  let c = value * 2 ** params.exposure;
  const gain =
    channel === 0
      ? 1 + params.temperature * 0.0015
      : channel === 1
        ? 1 + params.tint * 0.0015
        : 1 - params.temperature * 0.0015;
  c *= gain;
  c = 0.5 + (c - 0.5) * params.contrast;
  c = c * (1 - params.lift) + params.lift;
  return c;
}

export function applyGrade(
  params: LookParams,
  rgb: [number, number, number],
): [number, number, number] {
  const c: [number, number, number] = [
    channelCurve(params, 0, rgb[0]),
    channelCurve(params, 1, rgb[1]),
    channelCurve(params, 2, rgb[2]),
  ];
  const luma = LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
  for (let i = 0; i < 3; i++) {
    c[i] = c[i]! + params.shadowTint[i]! * (1 - luma) + params.highlightTint[i]! * luma;
  }
  const luma2 = LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
  return [
    clamp01(mix(luma2, c[0], params.saturation)),
    clamp01(mix(luma2, c[1], params.saturation)),
    clamp01(mix(luma2, c[2], params.saturation)),
  ];
}

export function applyGradeWithIntensity(
  params: LookParams,
  intensity: number,
  rgb: [number, number, number],
): [number, number, number] {
  const graded = applyGrade(params, rgb);
  return [
    mix(rgb[0], graded[0], intensity),
    mix(rgb[1], graded[1], intensity),
    mix(rgb[2], graded[2], intensity),
  ];
}

export interface ResolvedGrade {
  params: LookParams;
  intensity: number;
}

/** The two-stage SVG filter: feComponentTransfer tables, then feColorMatrix. */
export interface SvgGradeFilterSpec {
  /** 33 samples each, for `<feFuncR type="table">` etc. */
  tableR: number[];
  tableG: number[];
  tableB: number[];
  /** 20 values row-major, for `<feColorMatrix type="matrix">`. */
  colorMatrix: number[];
}

const SVG_TABLE_SAMPLES = 33;
const IDENTITY_MATRIX: number[] = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

function composeColorMatrix(a: number[], b: number[]): number[] {
  const out = Array.from({ length: 20 }, () => 0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += a[r * 5 + k]! * b[k * 5 + c]!;
      out[r * 5 + c] = v;
    }
    let konst = a[r * 5 + 4]!;
    for (let k = 0; k < 4; k++) konst += a[r * 5 + k]! * b[k * 5 + 4]!;
    out[r * 5 + 4] = konst;
  }
  return out;
}

export function gradeToSvgFilterSpec(grade: ResolvedGrade): SvgGradeFilterSpec {
  const { params, intensity } = grade;
  const table = (channel: 0 | 1 | 2): number[] => {
    const out: number[] = [];
    for (let i = 0; i < SVG_TABLE_SAMPLES; i++) {
      const x = i / (SVG_TABLE_SAMPLES - 1);
      out.push(mix(x, clamp01(channelCurve(params, channel, x)), intensity));
    }
    return out;
  };

  const d: [number, number, number] = [
    params.highlightTint[0] - params.shadowTint[0],
    params.highlightTint[1] - params.shadowTint[1],
    params.highlightTint[2] - params.shadowTint[2],
  ];
  const split: number[] = [
    1 + d[0] * LUMA[0],
    d[0] * LUMA[1],
    d[0] * LUMA[2],
    0,
    params.shadowTint[0],
    d[1] * LUMA[0],
    1 + d[1] * LUMA[1],
    d[1] * LUMA[2],
    0,
    params.shadowTint[1],
    d[2] * LUMA[0],
    d[2] * LUMA[1],
    1 + d[2] * LUMA[2],
    0,
    params.shadowTint[2],
    0,
    0,
    0,
    1,
    0,
  ];
  const s = params.saturation;
  const sat: number[] = [
    (1 - s) * LUMA[0] + s,
    (1 - s) * LUMA[1],
    (1 - s) * LUMA[2],
    0,
    0,
    (1 - s) * LUMA[0],
    (1 - s) * LUMA[1] + s,
    (1 - s) * LUMA[2],
    0,
    0,
    (1 - s) * LUMA[0],
    (1 - s) * LUMA[1],
    (1 - s) * LUMA[2] + s,
    0,
    0,
    0,
    0,
    0,
    1,
    0,
  ];
  const composed = composeColorMatrix(sat, split);
  const colorMatrix = composed.map((v, i) => mix(IDENTITY_MATRIX[i]!, v, intensity));

  return { tableR: table(0), tableG: table(1), tableB: table(2), colorMatrix };
}

/** A parsed .cube 3D LUT — `data` is r-fastest, length `3 * size³`. */
export interface CubeLut {
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: Float32Array;
  title?: string;
}

/** Header-only metadata extracted from the top of a `.cube` file. */
export interface CubeLutHeader {
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  title?: string;
}

function parseCubeTriple(fields: string[], line: string): [number, number, number] {
  if (fields.length !== 3) throw new Error(`.cube: expected 3 values per line, got "${line}"`);
  const nums = fields.map(Number) as [number, number, number];
  if (nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`.cube: non-numeric value in line "${line}"`);
  }
  return nums;
}

interface CubeParseState {
  size?: number;
  title?: string;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  values: number[];
}

function parseCubeSize(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 2 || n > 256) {
    throw new Error(`.cube: LUT_3D_SIZE must be an integer in 2..256, got "${raw}"`);
  }
  return n;
}

const CUBE_KEYWORDS: Record<
  string,
  (fields: string[], line: string, state: CubeParseState) => void
> = {
  TITLE: (fields, line, state) => {
    state.title = line
      .slice(fields[0]!.length)
      .trim()
      .replace(/^"(.*)"$/, "$1");
  },
  LUT_1D_SIZE: () => {
    throw new Error(".cube: 1D LUTs not supported");
  },
  LUT_3D_SIZE: (fields, _line, state) => {
    state.size = parseCubeSize(fields[1]);
  },
  DOMAIN_MIN: (fields, line, state) => {
    const n = parseCubeTriple(fields.slice(1), line);
    state.domainMin = [n[0], n[1], n[2]];
  },
  DOMAIN_MAX: (fields, line, state) => {
    const n = parseCubeTriple(fields.slice(1), line);
    state.domainMax = [n[0], n[1], n[2]];
  },
};

/** Parse one non-empty, non-comment `.cube` line. Returns `"data"` on a numeric triplet, `"keyword"` otherwise. */
function processCubeLine(
  line: string,
  state: CubeParseState,
  collectValues: boolean,
): "keyword" | "data" {
  const fields = line.split(/\s+/);
  const first = fields[0]!;
  const handler = CUBE_KEYWORDS[first.toUpperCase()];
  if (handler) {
    handler(fields, line, state);
    return "keyword";
  }
  if (/^[A-Za-z_]/.test(first)) throw new Error(`.cube: unrecognized keyword "${first}"`);
  const triple = parseCubeTriple(fields, line);
  if (collectValues) state.values.push(...triple);
  return "data";
}

function createCubeParseState(): CubeParseState {
  return { domainMin: [0, 0, 0], domainMax: [1, 1, 1], values: [] };
}

/**
 * Parse only the header keywords of a `.cube` file (stopping at the first
 * numeric triplet line). Lets directory scans index hundreds of 64³ (6.75 MB)
 * LUTs in milliseconds without parsing tens of millions of floats.
 */
export function parseCubeHeader(text: string): CubeLutHeader {
  const state = createCubeParseState();
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (processCubeLine(line, state, false) === "data") break;
  }
  if (state.size === undefined) throw new Error(".cube: missing LUT_3D_SIZE");
  return {
    size: state.size,
    domainMin: state.domainMin,
    domainMax: state.domainMax,
    title: state.title,
  };
}

export function parseCubeLut(text: string): CubeLut {
  const state = createCubeParseState();
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line !== "" && !line.startsWith("#")) processCubeLine(line, state, true);
  }
  if (state.size === undefined) throw new Error(".cube: missing LUT_3D_SIZE");
  const expected = 3 * state.size ** 3;
  if (state.values.length !== expected) {
    throw new Error(
      `.cube: expected ${state.size}³ = ${expected / 3} data lines, got ${state.values.length / 3}`,
    );
  }
  return {
    size: state.size,
    domainMin: state.domainMin,
    domainMax: state.domainMax,
    data: Float32Array.from(state.values),
    title: state.title,
  };
}

/** Trilinear sample. Input mapped through the LUT's domain; output clamped 0..1. */
export function sampleCubeLut(
  lut: CubeLut,
  rgb: [number, number, number],
): [number, number, number] {
  const n = lut.size;
  const axis = (i: 0 | 1 | 2): number => {
    const span = lut.domainMax[i] - lut.domainMin[i];
    const t = span === 0 ? 0 : (rgb[i] - lut.domainMin[i]) / span;
    return clamp01(t) * (n - 1);
  };
  const coord: [number, number, number] = [axis(0), axis(1), axis(2)];
  const lo = coord.map(Math.floor) as [number, number, number];
  const hi = lo.map((v) => Math.min(v + 1, n - 1)) as [number, number, number];
  const f = coord.map((v, i) => v - lo[i]!) as [number, number, number];
  const at = (r: number, g: number, b: number, ch: number): number =>
    lut.data[3 * (r + n * g + n * n * b) + ch]!;
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c00 = mix(at(lo[0], lo[1], lo[2], ch), at(hi[0], lo[1], lo[2], ch), f[0]);
    const c10 = mix(at(lo[0], hi[1], lo[2], ch), at(hi[0], hi[1], lo[2], ch), f[0]);
    const c01 = mix(at(lo[0], lo[1], hi[2], ch), at(hi[0], lo[1], hi[2], ch), f[0]);
    const c11 = mix(at(lo[0], hi[1], hi[2], ch), at(hi[0], hi[1], hi[2], ch), f[0]);
    out[ch] = clamp01(mix(mix(c00, c10, f[1]), mix(c01, c11, f[1]), f[2]));
  }
  return out;
}

/** One parsed LUT layer with its own blend intensity. */
export interface BakedLutLayer {
  lut: CubeLut;
  intensity: number;
}

/** Default output cube lattice size cap (33³ is broadcast/NLE standard and 7.3× faster than 64³). */
export const DEFAULT_BAKE_LUT_SIZE = 33;

export function evaluateLutStack(
  p: [number, number, number],
  layers: readonly BakedLutLayer[],
  params: LookParams | undefined,
  intensity: number,
): [number, number, number] {
  let cur: [number, number, number] = p;
  for (const layer of layers) {
    const sampled = sampleCubeLut(layer.lut, cur);
    cur = [
      mix(cur[0], sampled[0], layer.intensity),
      mix(cur[1], sampled[1], layer.intensity),
      mix(cur[2], sampled[2], layer.intensity),
    ];
  }
  const tweaked = params ? applyGrade(params, cur) : cur;
  return [
    mix(p[0], tweaked[0], intensity),
    mix(p[1], tweaked[1], intensity),
    mix(p[2], tweaked[2], intensity),
  ];
}

/**
 * Emit .cube text for a look or multi-LUT stack — the renderer-agnostic
 * encoding. Composes any `bases` (or single `base`) in order, applies `params`
 * tweaks on top, then blends toward identity by `intensity`.
 *
 * When `size` is omitted, caps at `DEFAULT_BAKE_LUT_SIZE` (33) so 64³ source
 * LUTs bake 7.3× faster and smaller without visible quality loss for Rec.709
 * video; callers needing higher precision can still pass `size: 64`.
 */
export function bakeCube(opts: {
  base?: CubeLut;
  bases?: readonly BakedLutLayer[];
  params?: LookParams;
  intensity: number;
  size?: number;
}): string {
  const layers: readonly BakedLutLayer[] =
    opts.bases && opts.bases.length > 0
      ? opts.bases
      : opts.base
        ? [{ lut: opts.base, intensity: 1 }]
        : [];
  const sourceSize = layers[0]?.lut.size ?? DEFAULT_BAKE_LUT_SIZE;
  const size = opts.size ?? Math.min(sourceSize, DEFAULT_BAKE_LUT_SIZE);
  const lines: string[] = ['TITLE "clipyk"', `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const p: [number, number, number] = [r / (size - 1), g / (size - 1), b / (size - 1)];
        const out = evaluateLutStack(p, layers, opts.params, opts.intensity);
        lines.push(([0, 1, 2] as const).map((i) => out[i].toFixed(6)).join(" "));
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

export function lutHash(cubeText: string): string {
  const PRIME = 0x100000001b3n;
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < cubeText.length; i++) {
    h ^= BigInt(cubeText.charCodeAt(i));
    h = (h * PRIME) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0").slice(0, 12);
}

export function resolveColorGrade(
  value: unknown,
  source: string,
): { grade?: ColorGrade; warning?: string } {
  if (value === undefined) return {};
  const parsed = ColorGradeSchema.safeParse(value);
  if (!parsed.success) {
    return { warning: `⚠ ${source} colorGrade ignored — ${parsed.error.issues[0]?.message}` };
  }
  const preset = parsed.data.preset;
  if (preset !== undefined && !(preset in GRADE_PRESETS)) {
    return {
      warning:
        `⚠ ${source} colorGrade ignored — unknown preset "${preset}" ` +
        `(have: ${Object.keys(GRADE_PRESETS).join(", ")})`,
    };
  }
  return { grade: parsed.data };
}

export interface ResolvedLutLayer {
  lutRef: string;
  intensity: number;
}

export interface ResolvedLutGrade {
  kind: "lut";
  /** First `.cube` relative path (kept for backward compatibility with single-LUT callers). */
  lutRef: string;
  /** Ordered LUT stack (length 1 for single `lut`, 1..3 for stacked `layers`). */
  layers: ResolvedLutLayer[];
  /** User tweaks as a look, applied ON TOP of the LUT stack. */
  tweaks: LookParams;
  intensity: number;
}
export interface ResolvedPresetGrade extends ResolvedGrade {
  kind: "preset";
}

function buildTweaks(grade: ColorGrade): LookParams {
  return {
    ...IDENTITY_LOOK,
    exposure: grade.exposure ?? 0,
    temperature: grade.temperature ?? 0,
    saturation: grade.saturation ?? 1,
    contrast: grade.contrast ?? 1,
  };
}

function resolveLutLayers(grade: ColorGrade): ResolvedLutLayer[] | null {
  if (grade.layers !== undefined && grade.layers.length > 0) {
    return grade.layers.map((l) => ({ lutRef: l.lut, intensity: l.intensity ?? 1 }));
  }
  if (grade.lut !== undefined) {
    return [{ lutRef: grade.lut, intensity: 1 }];
  }
  return null;
}

export function resolveGradeToLook(grade: ColorGrade): ResolvedPresetGrade | ResolvedLutGrade {
  const lutLayers = resolveLutLayers(grade);
  if (lutLayers !== null) {
    return {
      kind: "lut",
      lutRef: lutLayers[0]!.lutRef,
      layers: lutLayers,
      tweaks: buildTweaks(grade),
      intensity: grade.intensity ?? 1,
    };
  }
  const base =
    (GRADE_PRESETS as Partial<Record<string, LookParams>>)[grade.preset ?? ""] ?? IDENTITY_LOOK;
  return {
    kind: "preset",
    params: {
      ...base,
      exposure: base.exposure + (grade.exposure ?? 0),
      temperature: base.temperature + (grade.temperature ?? 0),
      saturation: base.saturation * (grade.saturation ?? 1),
      contrast: base.contrast * (grade.contrast ?? 1),
    },
    intensity: grade.intensity ?? base.defaultIntensity,
  };
}
