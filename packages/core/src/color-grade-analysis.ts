import {
  evaluateLutStack,
  sampleCubeLut,
  type BakedLutLayer,
  type CubeLut,
  type LookParams,
  type SvgGradeFilterSpec,
} from "./color-grade";

/** Rec.709 luma weights. */
const LUMA: [number, number, number] = [0.2126, 0.7152, 0.0722];
const SVG_TABLE_SAMPLES = 33;

const clamp01 = (c: number): number => Math.min(1, Math.max(0, c));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

function findPivotRow(a: number[][], col: number): number {
  let pivot = col;
  for (let r = col + 1; r < 4; r++) {
    if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
  }
  return pivot;
}

function eliminateColumn(a: number[][], b: number[], col: number): void {
  const pivot = findPivotRow(a, col);
  if (pivot !== col) {
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    [b[col], b[pivot]] = [b[pivot]!, b[col]!];
  }
  const diag = a[col]![col]!;
  if (Math.abs(diag) < 1e-10) return;
  for (let r = col + 1; r < 4; r++) {
    const factor = a[r]![col]! / diag;
    for (let c = col; c < 4; c++) a[r]![c] = a[r]![c]! - factor * a[col]![c]!;
    b[r] = b[r]! - factor * b[col]!;
  }
}

function backSubstitute4(a: number[][], b: number[]): number[] {
  const x = [0, 0, 0, 0];
  for (let r = 3; r >= 0; r--) {
    let sum = b[r]!;
    for (let c = r + 1; c < 4; c++) sum -= a[r]![c]! * x[c]!;
    const diag = a[r]![r]!;
    x[r] = Math.abs(diag) < 1e-10 ? 0 : sum / diag;
  }
  return x;
}

/** Solve a 4×4 linear system `A x = b` via Gaussian elimination with partial pivoting. */
function solveLinear4(aIn: number[][], bIn: number[]): number[] {
  const a = aIn.map((row) => [...row]);
  const b = [...bIn];
  for (let col = 0; col < 4; col++) eliminateColumn(a, b, col);
  return backSubstitute4(a, b);
}

function sampleTable1d(table: readonly number[], x: number): number {
  const scaled = clamp01(x) * (table.length - 1);
  const lo = Math.floor(scaled);
  const hi = Math.min(lo + 1, table.length - 1);
  return mix(table[lo]!, table[hi]!, scaled - lo);
}

function sampleNeutralTables(
  evalRgb: (rgb: [number, number, number]) => [number, number, number],
): { tableR: number[]; tableG: number[]; tableB: number[] } {
  const tableR: number[] = [];
  const tableG: number[] = [];
  const tableB: number[] = [];
  for (let i = 0; i < SVG_TABLE_SAMPLES; i++) {
    const x = i / (SVG_TABLE_SAMPLES - 1);
    const out = evalRgb([x, x, x]);
    tableR.push(clamp01(out[0]));
    tableG.push(clamp01(out[1]));
    tableB.push(clamp01(out[2]));
  }
  return { tableR, tableG, tableB };
}

function addSampleToNormalEquations(
  xtx: number[][],
  xty: number[][],
  feat: readonly number[],
  y: readonly [number, number, number],
): void {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) xtx[r]![c] = xtx[r]![c]! + feat[r]! * feat[c]!;
    for (let ch = 0; ch < 3; ch++) xty[ch]![r] = xty[ch]![r]! + feat[r]! * y[ch]!;
  }
}

function fitColorMatrix(
  evalRgb: (rgb: [number, number, number]) => [number, number, number],
  tables: { tableR: readonly number[]; tableG: readonly number[]; tableB: readonly number[] },
): number[] {
  const xtx = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  const xty = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
  const gridN = 5;
  for (let bi = 0; bi < gridN; bi++) {
    for (let gi = 0; gi < gridN; gi++) {
      for (let ri = 0; ri < gridN; ri++) {
        const p: [number, number, number] = [ri / (gridN - 1), gi / (gridN - 1), bi / (gridN - 1)];
        const feat = [
          sampleTable1d(tables.tableR, p[0]),
          sampleTable1d(tables.tableG, p[1]),
          sampleTable1d(tables.tableB, p[2]),
          1,
        ];
        addSampleToNormalEquations(xtx, xty, feat, evalRgb(p));
      }
    }
  }
  const ridge = 1e-3;
  for (let i = 0; i < 4; i++) xtx[i]![i] = xtx[i]![i]! + ridge;
  for (let ch = 0; ch < 3; ch++) xty[ch]![ch] = xty[ch]![ch]! + ridge;

  const wR = solveLinear4(xtx, xty[0]!);
  const wG = solveLinear4(xtx, xty[1]!);
  const wB = solveLinear4(xtx, xty[2]!);
  return [
    wR[0]!,
    wR[1]!,
    wR[2]!,
    0,
    wR[3]!,
    wG[0]!,
    wG[1]!,
    wG[2]!,
    0,
    wG[3]!,
    wB[0]!,
    wB[1]!,
    wB[2]!,
    0,
    wB[3]!,
    0,
    0,
    0,
    1,
    0,
  ];
}

/**
 * Fit an interactive SVG filter (`feComponentTransfer` + `feColorMatrix`) to a
 * single or stacked 3D `.cube` LUT for instant 60 fps browser preview inside
 * `VideoStage` (while FFmpeg renders the exact full 3D `.cube` via `lut3d`).
 */
export function lutToSvgFilterSpec(opts: {
  bases: readonly BakedLutLayer[];
  params?: LookParams;
  intensity?: number;
}): SvgGradeFilterSpec {
  const intensity = opts.intensity ?? 1;
  const evalRgb = (rgb: [number, number, number]): [number, number, number] =>
    evaluateLutStack(rgb, opts.bases, opts.params, intensity);
  const tables = sampleNeutralTables(evalRgb);
  const colorMatrix = fitColorMatrix(evalRgb, tables);
  return { ...tables, colorMatrix };
}

/** Deterministic color-signature profile computed by probing reference RGB patches. */
export interface LutColorProfile {
  tags: string[];
  blackFloor: number;
  contrastSlope: number;
  saturationRatio: number;
  warmthBias: number;
}

function chromaOf(rgb: [number, number, number]): number {
  return Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);
}

function lumaOf(rgb: [number, number, number]): number {
  return LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2];
}

const SATURATION_PATCHES: ReadonlyArray<[number, number, number]> = [
  [0.8, 0.25, 0.25],
  [0.25, 0.8, 0.25],
  [0.25, 0.25, 0.8],
  [0.8, 0.75, 0.25],
];

interface LutTagMetrics {
  saturationRatio: number;
  blackFloor: number;
  contrastSlope: number;
  warmthBias: number;
  shadowTeal: number;
  highWarm: number;
  skinShift: number;
}

function toneTagsOf(m: LutTagMetrics): string[] {
  const tags: string[] = [];
  if (m.blackFloor > 0.04) tags.push("lifted-blacks");
  if (m.contrastSlope > 1.15) tags.push("high-contrast");
  else if (m.contrastSlope < 0.85) tags.push("soft-contrast");
  return tags;
}

function chromaTagsOf(m: LutTagMetrics): string[] {
  if (m.saturationRatio < 0.08) return ["monochrome"];
  const tags: string[] = [];
  if (m.saturationRatio < 0.78) tags.push("muted");
  else if (m.saturationRatio > 1.18) tags.push("vibrant");
  if (m.shadowTeal > 0.025 && m.highWarm > 0.025) tags.push("teal-orange");
  else if (m.warmthBias > 0.025) tags.push("warm");
  else if (m.warmthBias < -0.025) tags.push("cool");
  return tags;
}

function classifyLutTags(metrics: LutTagMetrics): string[] {
  const tags = [...chromaTagsOf(metrics), ...toneTagsOf(metrics)];
  if (metrics.skinShift < 0.16 && metrics.saturationRatio >= 0.5) tags.push("skin-safe");
  return tags;
}

/**
 * Probe a `.cube` LUT with reference patches (black, shadow, mid-gray,
 * highlight, skin tone, and primaries) so unnamed/numbered LUTs get accurate,
 * human- and agent-readable tags at import time with zero LLM calls.
 */
export function analyzeCubeLut(lut: CubeLut): LutColorProfile {
  const black = sampleCubeLut(lut, [0, 0, 0]);
  const shadow = sampleCubeLut(lut, [0.2, 0.2, 0.2]);
  const mid = sampleCubeLut(lut, [0.5, 0.5, 0.5]);
  const high = sampleCubeLut(lut, [0.8, 0.8, 0.8]);
  const skinIn: [number, number, number] = [0.76, 0.57, 0.45];
  const skinOut = sampleCubeLut(lut, skinIn);

  let inChroma = 0;
  let outChroma = 0;
  for (const patch of SATURATION_PATCHES) {
    inChroma += chromaOf(patch);
    outChroma += chromaOf(sampleCubeLut(lut, patch));
  }

  const saturationRatio = inChroma > 0 ? outChroma / inChroma : 1;
  const blackFloor = lumaOf(black);
  const contrastSlope = (lumaOf(high) - lumaOf(shadow)) / 0.6;
  const warmthBias = mid[0] - mid[2];
  const shadowTeal = shadow[2] - shadow[0];
  const highWarm = high[0] - high[2];
  const skinShift = Math.hypot(
    skinOut[0] - skinIn[0],
    skinOut[1] - skinIn[1],
    skinOut[2] - skinIn[2],
  );

  const tags = classifyLutTags({
    saturationRatio,
    blackFloor,
    contrastSlope,
    warmthBias,
    shadowTeal,
    highWarm,
    skinShift,
  });

  return {
    tags,
    blackFloor: Number(blackFloor.toFixed(4)),
    contrastSlope: Number(contrastSlope.toFixed(3)),
    saturationRatio: Number(saturationRatio.toFixed(3)),
    warmthBias: Number(warmthBias.toFixed(4)),
  };
}
