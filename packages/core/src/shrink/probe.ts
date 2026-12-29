import { stat } from "node:fs/promises";
import { run } from "../exec";
import { normalizeRotation, rotationSwapsAxes, type IngestTools } from "../ingest";
import type { ShrinkMediaInfo } from "./plan";

interface FfprobeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  bit_rate?: string;
  pix_fmt?: string;
  color_transfer?: string;
  color_space?: string;
  color_range?: string;
  field_order?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
  side_data_list?: Array<{ rotation?: number }>;
  tags?: { rotate?: string };
}

interface FfprobePayload {
  streams?: FfprobeStream[];
  format?: { duration?: string; bit_rate?: string; size?: string };
}

const INTERLACED_ORDERS = new Set(["tt", "bb", "tb", "bt"]);
const HDR_TRANSFERS = new Set(["smpte2084", "arib-std-b67"]);

function parseRate(raw: string | undefined): number {
  if (!raw || raw === "0/0") return 0;
  const [nStr, dStr] = raw.split("/");
  const n = Number(nStr);
  const d = Number(dStr ?? 1);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return 0;
  return n / d;
}

function parseTurn(video: FfprobeStream): number {
  const matrix = video.side_data_list?.find((s) => typeof s.rotation === "number");
  return normalizeRotation(matrix?.rotation ?? video.tags?.rotate);
}

function resolveDisplayDims(
  video: FfprobeStream,
  turn: number,
  inputPath: string,
): { width: number; height: number } {
  const rawW = video.width ?? 0;
  const rawH = video.height ?? 0;
  const swap = rotationSwapsAxes(turn);
  const width = swap ? rawH : rawW;
  const height = swap ? rawW : rawH;
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid video dimensions (${rawW}x${rawH}) in ${inputPath}`);
  }
  return { width, height };
}

function resolveBitrates(
  bytes: number,
  duration: number,
  payload: FfprobePayload,
  video: FfprobeStream,
  audio: FfprobeStream | undefined,
): { videoBps: number; audioBps: number } {
  const formatBps = Number(payload.format?.bit_rate) || (bytes * 8) / duration;
  const audioBps = audio ? Number(audio.bit_rate) || 128_000 : 0;
  const videoBps = Number(video.bit_rate) || Math.max(50_000, formatBps - audioBps);
  return { videoBps, audioBps };
}

function extractAudioMeta(audio: FfprobeStream | undefined): {
  audioIndex: number | null;
  singleChannel: boolean;
  audioCodec: string;
} {
  if (!audio) return { audioIndex: null, singleChannel: false, audioCodec: "" };
  return {
    audioIndex: audio.index ?? 1,
    singleChannel: audio.channels === 1,
    audioCodec: (audio.codec_name ?? "").toLowerCase(),
  };
}

function extractColorMeta(video: FfprobeStream): {
  hdr: boolean;
  transfer: string;
  pixFmt: string;
  matrix: string;
  fullRange: boolean;
  interlaced: boolean;
} {
  const transfer = video.color_transfer ?? "";
  return {
    hdr: HDR_TRANSFERS.has(transfer.toLowerCase()),
    transfer,
    pixFmt: (video.pix_fmt ?? "yuv420p").toLowerCase(),
    matrix: (video.color_space ?? "").toLowerCase(),
    fullRange: (video.color_range ?? "").toLowerCase() === "pc",
    interlaced: INTERLACED_ORDERS.has((video.field_order ?? "").toLowerCase()),
  };
}

function buildShrinkMediaInfo(
  bytes: number,
  duration: number,
  payload: FfprobePayload,
  video: FfprobeStream,
  audio: FfprobeStream | undefined,
  inputPath: string,
): ShrinkMediaInfo {
  const turn = parseTurn(video);
  const { width, height } = resolveDisplayDims(video, turn, inputPath);
  const { videoBps, audioBps } = resolveBitrates(bytes, duration, payload, video, audio);
  const fps = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate) || 30;
  return {
    bytes,
    duration,
    width,
    height,
    fps,
    codec: (video.codec_name ?? "h264").toLowerCase(),
    videoIndex: video.index ?? 0,
    videoBps,
    audioBps,
    ...extractAudioMeta(audio),
    ...extractColorMeta(video),
    turn,
    mirrored: false,
  };
}

/**
 * Probe a video file for all stream, color, HDR, rotation, and bitrate metadata
 * required by `planShrink()` and `shrinkVideo()`.
 */
export async function probeShrinkMedia(
  tools: IngestTools,
  inputPath: string,
): Promise<ShrinkMediaInfo> {
  const [fileStat, { stdout }] = await Promise.all([
    stat(inputPath),
    run(tools.ffprobePath, [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_streams",
      "-show_format",
      inputPath,
    ]),
  ]);

  const payload = JSON.parse(stdout) as FfprobePayload;
  const streams = payload.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  if (!video) throw new Error(`No video stream found in ${inputPath}`);

  const duration = Number(payload.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Could not determine duration of ${inputPath}`);
  }
  const audio = streams.find((s) => s.codec_type === "audio");
  return buildShrinkMediaInfo(fileStat.size, duration, payload, video, audio, inputPath);
}
