import { z } from "zod/v4";

export const SHRINK_PRESET_IDS = [
  "discord",
  "discord-nitro",
  "whatsapp",
  "whatsapp-light",
  "messenger",
  "email",
  "instagram",
  "gif-discord",
  "gif-4mb",
  "gif-2mb",
] as const;

export const ShrinkPresetIdSchema = z.enum(SHRINK_PRESET_IDS);
export type ShrinkPresetId = z.infer<typeof ShrinkPresetIdSchema>;

export const ShrinkModeSchema = z.enum(["size", "quality", "gif"]);
export type ShrinkMode = z.infer<typeof ShrinkModeSchema>;

export const ShrinkCodecSchema = z.enum(["h264", "h265", "av1", "vp9"]);
export type ShrinkCodec = z.infer<typeof ShrinkCodecSchema>;

export const ShrinkContainerSchema = z.enum(["mp4", "mov", "mkv", "webm", "gif"]);
export type ShrinkContainer = z.infer<typeof ShrinkContainerSchema>;

export const ShrinkQualitySchema = z.enum(["low", "medium", "high"]);
export type ShrinkQuality = z.infer<typeof ShrinkQualitySchema>;

export const ShrinkLookSchema = z.enum(["good", "ok", "soft", "blocky"]);
export type ShrinkLook = z.infer<typeof ShrinkLookSchema>;

export interface ShrinkPresetMeta {
  readonly id: ShrinkPresetId;
  readonly label: string;
  readonly targetBytes: number;
  readonly mode: "size" | "gif";
  readonly hint: string;
}

/**
 * Named platform size caps (1 MB = 1,000,000 bytes so outputs also fit MiB caps).
 * Ported from KingMrock/video-shrink (MIT) plus clipyk's Instagram delivery cap.
 */
export const SHRINK_PRESETS: Record<ShrinkPresetId, ShrinkPresetMeta> = {
  discord: {
    id: "discord",
    label: "Discord",
    targetBytes: 20_000_000,
    mode: "size",
    hint: "20 MB free upload limit",
  },
  "discord-nitro": {
    id: "discord-nitro",
    label: "Discord Nitro Basic",
    targetBytes: 50_000_000,
    mode: "size",
    hint: "50 MB Nitro Basic limit",
  },
  whatsapp: {
    id: "whatsapp",
    label: "WhatsApp",
    targetBytes: 64_000_000,
    mode: "size",
    hint: "64 MB video limit",
  },
  "whatsapp-light": {
    id: "whatsapp-light",
    label: "WhatsApp Light",
    targetBytes: 16_000_000,
    mode: "size",
    hint: "16 MB quick mobile share",
  },
  messenger: {
    id: "messenger",
    label: "Messenger",
    targetBytes: 25_000_000,
    mode: "size",
    hint: "25 MB chat limit",
  },
  email: {
    id: "email",
    label: "Email",
    targetBytes: 18_000_000,
    mode: "size",
    hint: "18 MB (fits 25 MB mail after base64)",
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    targetBytes: 95_000_000,
    mode: "size",
    hint: "95 MB safe upload ceiling",
  },
  "gif-discord": {
    id: "gif-discord",
    label: "Discord GIF",
    targetBytes: 8_000_000,
    mode: "gif",
    hint: "8 MB animated GIF",
  },
  "gif-4mb": {
    id: "gif-4mb",
    label: "GIF 4 MB",
    targetBytes: 4_000_000,
    mode: "gif",
    hint: "4 MB animated GIF",
  },
  "gif-2mb": {
    id: "gif-2mb",
    label: "GIF 2 MB",
    targetBytes: 2_000_000,
    mode: "gif",
    hint: "2 MB compact animated GIF",
  },
};

export interface ParsedShrinkTarget {
  readonly targetBytes: number;
  readonly preset?: ShrinkPresetId;
  readonly mode: "size" | "gif";
}

const SIZE_PATTERN = /^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m|gb|g)?$/i;

const UNIT_MULTIPLIERS: Record<string, number> = {
  "": 1_000_000,
  b: 1,
  k: 1_000,
  kb: 1_000,
  m: 1_000_000,
  mb: 1_000_000,
  g: 1_000_000_000,
  gb: 1_000_000_000,
};

/**
 * Parse a preset name (e.g. `discord`, `email`, `gif-discord`) or human size
 * (e.g. `10MB`, `8M`, `500KB`, `20000000B`). Bare numbers default to MB.
 */
export function parseShrinkTarget(raw: string): ParsedShrinkTarget {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    throw new Error(
      "Shrink target cannot be empty. Use a preset (e.g. discord) or size (e.g. 10MB).",
    );
  }
  const presetMatch = ShrinkPresetIdSchema.safeParse(trimmed);
  if (presetMatch.success) {
    const meta = SHRINK_PRESETS[presetMatch.data];
    return { targetBytes: meta.targetBytes, preset: meta.id, mode: meta.mode };
  }
  const match = SIZE_PATTERN.exec(trimmed);
  if (!match) {
    const names = SHRINK_PRESET_IDS.join(", ");
    throw new Error(`Invalid shrink target "${raw}". Use a preset (${names}) or a size like 10MB.`);
  }
  const value = Number(match[1]);
  const unit = (match[2] ?? "").toLowerCase();
  const multiplier = UNIT_MULTIPLIERS[unit] ?? 1_000_000;
  const bytes = Math.floor(value * multiplier);
  if (!Number.isFinite(bytes) || bytes < 50_000) {
    throw new Error(`Shrink target "${raw}" is too small (minimum 50KB).`);
  }
  return { targetBytes: bytes, mode: "size" };
}

export function formatShrinkBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}
