import { deflateRawSync, inflateRawSync } from "node:zlib";

export const DEFAULT_HOSTED_EDITOR_URL = "https://itsyasirkhandev.github.io/clipyk/editor.html";
const RECOMMENDED_MAX_HASH_BYTES = 180 * 1024;

export interface HostedPlanPayload {
  readonly v: 1;
  readonly workdirName: string;
  readonly renderProps: Record<string, unknown>;
  readonly overrides?: unknown;
  readonly transcript?: unknown;
  readonly feedback?: readonly unknown[];
  readonly cleanup?: readonly unknown[];
  readonly expectedVideoName?: string | null;
  readonly expectedDurationSec?: number | null;
  readonly videoUrl?: string | null;
}

function toBase64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): Buffer {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

export function encodeHostedPlanPayload(payload: HostedPlanPayload): string {
  const json = JSON.stringify(payload);
  const compressed = deflateRawSync(Buffer.from(json, "utf8"), { level: 9 });
  return toBase64Url(compressed);
}

export function decodeHostedPlanPayload(encoded: string): HostedPlanPayload {
  const raw = inflateRawSync(fromBase64Url(encoded)).toString("utf8");
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid hosted plan payload: expected JSON object");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1 || !obj.renderProps || typeof obj.renderProps !== "object") {
    throw new Error("Invalid hosted plan payload: missing version or renderProps");
  }
  return parsed as HostedPlanPayload;
}

export function buildHostedEditorUrl(
  payload: HostedPlanPayload,
  baseUrl: string = DEFAULT_HOSTED_EDITOR_URL,
): { readonly url: string; readonly hashBytes: number; readonly exceedsRecommendedLimit: boolean } {
  const encoded = encodeHostedPlanPayload(payload);
  const cleanBase = baseUrl.split("#")[0] ?? DEFAULT_HOSTED_EDITOR_URL;
  const url = `${cleanBase}#p=${encoded}`;
  const hashBytes = Buffer.byteLength(encoded, "utf8");
  return {
    url,
    hashBytes,
    exceedsRecommendedLimit: hashBytes > RECOMMENDED_MAX_HASH_BYTES,
  };
}
