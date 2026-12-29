import { readdirSync } from "node:fs";
import { run } from "../exec";
import type { ShrinkCodec } from "./presets";
import type { ShrinkMediaInfo, ShrinkPlan } from "./plan";

export type ShrinkHardwareKind = "nvenc" | "videotoolbox" | "qsv" | "amf" | "vaapi";

export interface ShrinkHardwareEncoder {
  readonly kind: ShrinkHardwareKind;
  readonly label: string;
  readonly extra: boolean;
}

const COLOR_PARAMS_TAG =
  "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709";

export const SHRINK_COLOR_OUT_ARGS: readonly string[] = [
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
];

const hwProbeCache = new Map<string, ShrinkHardwareEncoder | null>();

export function hardwareCandidatesForPlatform(
  platform: NodeJS.Platform,
): readonly ShrinkHardwareEncoder[] {
  const nvFull: ShrinkHardwareEncoder = { kind: "nvenc", label: "NVIDIA", extra: true };
  const nvBasic: ShrinkHardwareEncoder = { kind: "nvenc", label: "NVIDIA", extra: false };
  switch (platform) {
    case "win32":
      return [
        nvFull,
        nvBasic,
        { kind: "qsv", label: "Intel", extra: false },
        { kind: "amf", label: "AMD", extra: false },
      ];
    case "darwin":
      return [{ kind: "videotoolbox", label: "Apple", extra: false }];
    case "linux":
      return [nvFull, nvBasic, { kind: "vaapi", label: "VAAPI", extra: false }];
    default:
      return [];
  }
}

export function findVaapiRenderNode(): string | null {
  try {
    const entries = readdirSync("/dev/dri")
      .filter((name) => name.startsWith("renderD"))
      .toSorted((a, b) => a.localeCompare(b));
    return entries[0] ? `/dev/dri/${entries[0]}` : null;
  } catch {
    return null;
  }
}

export function buildHardwareInputArgs(hw: ShrinkHardwareEncoder): string[] | null {
  if (hw.kind !== "vaapi") return [];
  const node = findVaapiRenderNode();
  return node ? ["-vaapi_device", node] : null;
}

function capArgs(bps: number, factor: number): string[] {
  return ["-maxrate", String(Math.round(bps * factor)), "-bufsize", String(Math.round(bps * 2))];
}

function buildNvencExtraArgs(codec: ShrinkCodec | "gif", extra: boolean): string[] {
  if (codec === "h265") {
    return extra
      ? ["-temporal-aq", "1", "-rc-lookahead", "32", "-bf", "3", "-b_ref_mode", "middle"]
      : ["-spatial-aq", "1", "-aq-strength", "8"];
  }
  return extra ? ["-rc-lookahead", "32", "-bf", "3", "-b_ref_mode", "middle"] : [];
}

function buildNvencRateArgs(
  codec: ShrinkCodec | "gif",
  bps: number,
  sizeMode: boolean,
  duration: number,
): string[] {
  if (!sizeMode) return capArgs(bps, 1.5);
  const short = duration > 0 && duration < 5;
  const maxMult = short ? 1.2 : 1.45;
  const baseBuf = codec === "h265" ? 0.74 : 1.5;
  const bufMult = short ? Math.min(baseBuf, Math.max(0.35, duration * 0.25)) : baseBuf;
  return [
    "-maxrate",
    String(Math.round(bps * maxMult)),
    "-bufsize",
    String(Math.round(Math.max(100_000, bps * bufMult))),
  ];
}

export function buildHardwareEncoderArgs(args: {
  hw: ShrinkHardwareEncoder;
  codec: ShrinkCodec | "gif";
  bps: number;
  sizeMode: boolean;
  duration: number;
}): string[] {
  const { hw, codec, bps, sizeMode, duration } = args;
  const family = codec === "h265" ? "hevc" : "h264";
  const base = ["-c:v", `${family}_${hw.kind}`, "-b:v", String(Math.round(bps))];
  if (hw.kind === "nvenc") {
    return [
      ...base,
      "-preset",
      "p5",
      "-tune",
      "hq",
      "-rc",
      "vbr",
      "-multipass",
      "fullres",
      ...buildNvencExtraArgs(codec, hw.extra),
      ...buildNvencRateArgs(codec, bps, sizeMode, duration),
    ];
  }
  if (hw.kind === "videotoolbox") {
    return [...base, "-profile:v", "main", "-realtime", "0"];
  }
  if (hw.kind === "qsv") {
    return [...base, "-preset", "slow", ...capArgs(bps, 1.5)];
  }
  if (hw.kind === "amf") {
    return [
      ...base,
      "-usage",
      "transcoding",
      "-quality",
      "quality",
      "-rc",
      "vbr_peak",
      ...capArgs(bps, 1.5),
    ];
  }
  return [...base, ...capArgs(bps, 1.5)];
}

export function isSinglePassCpuCodec(codec: ShrinkCodec | "gif"): boolean {
  return codec === "av1";
}

export function buildCpuEncoderArgs(
  codec: ShrinkCodec | "gif",
  bps: number,
  pass: 1 | 2,
): string[] {
  const rate = String(Math.round(bps));
  if (codec === "h265") {
    return [
      "-c:v",
      "libx265",
      "-preset",
      "medium",
      "-b:v",
      rate,
      "-x265-params",
      `pass=${pass}:stats=x265.log:log-level=error`,
    ];
  }
  if (codec === "av1") {
    return ["-c:v", "libsvtav1", "-preset", "6", "-b:v", rate];
  }
  if (codec === "vp9") {
    return [
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "good",
      "-cpu-used",
      "3",
      "-row-mt",
      "1",
      "-tile-columns",
      "2",
      "-b:v",
      rate,
      "-pass",
      String(pass),
      "-passlogfile",
      "pass",
    ];
  }
  return [
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-profile:v",
    "high",
    "-aq-mode",
    "3",
    "-aq-strength",
    "0.9",
    "-psy-rd",
    "1.0:0.1",
    "-deblock",
    "-1:-1",
    ...capArgs(bps, 1.35),
    "-b:v",
    rate,
    "-pass",
    String(pass),
    "-passlogfile",
    "pass",
  ];
}

function buildScaleAndTonemapFilters(info: ShrinkMediaInfo, plan: ShrinkPlan): string[] {
  const filters: string[] = [];
  let scale = `scale=${plan.dim.width}:${plan.dim.height}:flags=lanczos`;
  if (!info.hdr) {
    if (info.matrix && info.matrix !== "unknown") {
      scale += `:in_color_matrix=${info.matrix}`;
    }
    scale += ":out_color_matrix=bt709:out_range=tv";
  }
  filters.push(scale, "setsar=1");
  if (info.hdr) {
    const tin = info.transfer || "smpte2084";
    filters.push(
      `zscale=tin=${tin}:pin=bt2020:min=bt2020nc:rin=tv:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv`,
    );
  }
  return filters;
}

export function buildShrinkVideoFilters(
  info: ShrinkMediaInfo,
  plan: ShrinkPlan,
  vaapi: boolean,
): string {
  const filters: string[] = [];
  if (info.interlaced) filters.push("yadif=deint=interlaced");
  if (plan.fps < info.fps - 0.01) filters.push(`fps=${plan.fps}`);
  filters.push(...buildScaleAndTonemapFilters(info, plan));
  filters.push("format=yuv420p", COLOR_PARAMS_TAG);
  if (vaapi) filters.push("format=nv12,hwupload");
  return filters.join(",");
}

export function buildGifFilters(info: ShrinkMediaInfo, plan: ShrinkPlan): string {
  const filters: string[] = [];
  if (info.interlaced) filters.push("yadif=deint=interlaced");
  filters.push(`fps=${plan.fps}`);
  filters.push(...buildScaleAndTonemapFilters(info, plan));
  return filters.join(",");
}

async function probeHardwareCandidate(
  ffmpegPath: string,
  candidate: ShrinkHardwareEncoder,
  codec: "h264" | "h265",
): Promise<boolean> {
  const inputArgs = buildHardwareInputArgs(candidate);
  if (inputArgs === null) return false;
  const vf = candidate.kind === "vaapi" ? "format=yuv420p,format=nv12,hwupload" : "format=yuv420p";
  const encArgs = buildHardwareEncoderArgs({
    hw: candidate,
    codec,
    bps: 1_000_000,
    sizeMode: false,
    duration: 0.4,
  });
  const res = await run(
    ffmpegPath,
    [
      "-hide_banner",
      "-nostdin",
      "-v",
      "error",
      ...inputArgs,
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=640x360:r=30:d=0.4",
      "-vf",
      vf,
      ...encArgs,
      "-f",
      "null",
      "-",
    ],
    { allowNonZero: true },
  ).catch(() => null);
  return Boolean(res && !res.stderr.trim());
}

/** Probe whether a hardware encoder actually succeeds on this machine (cached). */
export async function detectShrinkHardwareEncoder(
  ffmpegPath: string,
  codec: ShrinkCodec | "gif",
  platform: NodeJS.Platform = process.platform,
): Promise<ShrinkHardwareEncoder | null> {
  if ((codec !== "h264" && codec !== "h265") || process.env.CLIPYK_FFMPEG_HWACCEL === "0") {
    return null;
  }
  const cacheKey = `${ffmpegPath}::${platform}::${codec}`;
  if (hwProbeCache.has(cacheKey)) return hwProbeCache.get(cacheKey) ?? null;

  for (const candidate of hardwareCandidatesForPlatform(platform)) {
    if (await probeHardwareCandidate(ffmpegPath, candidate, codec)) {
      hwProbeCache.set(cacheKey, candidate);
      return candidate;
    }
  }
  hwProbeCache.set(cacheKey, null);
  return null;
}
