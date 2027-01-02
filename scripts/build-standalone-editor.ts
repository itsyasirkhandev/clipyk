#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs as parseCliArgs } from "node:util";
import { emptyOverrideDoc } from "../packages/core/src/overrides-doc-schema";
import { isEditorDistStale } from "./editor-freshness";
import {
  buildHostedEditorUrl,
  DEFAULT_HOSTED_EDITOR_URL,
  type HostedPlanPayload,
} from "./standalone-plan-codec";
import { SHIM_LOCAL_IO_JS } from "./standalone-shim-local-io";
import { SHIM_ROUTES_JS } from "./standalone-shim-routes";
import { SHIM_STATE_JS } from "./standalone-shim-state";

interface CliOpts {
  workdir: string | null;
  out: string;
  embedVideo: boolean;
  compact: boolean;
  noBuild: boolean;
  videoUrl: string | null;
  hostedUrl: boolean;
  hostedBase: string;
  maxEmbedMb: number;
}

interface CaptionWordLike {
  text: string;
  start: number;
  end: number;
}

interface CaptionLineLike {
  words?: CaptionWordLike[];
}

interface SpanLike {
  srcOut?: number;
}

const BLOB_URL_SHIM_JS = `(function () {
  var NativeURL = window.URL;
  if (!NativeURL || window.__clipykBlobUrlPatched) return;
  window.__clipykBlobUrlPatched = true;
  var FALLBACK_BASE = "http://localhost/";
  function isInvalidBase(b) {
    if (b == null) return true;
    var s = String(b);
    return !s || s === "null" || /^(?:blob|about|data|file):/i.test(s);
  }
  class SafeURL extends NativeURL {
    constructor(input, base) {
      if (arguments.length >= 2) {
        if (isInvalidBase(base)) {
          try { super(input); } catch { super(input, FALLBACK_BASE); }
        } else {
          try { super(input, base); } catch { super(input, FALLBACK_BASE); }
        }
      } else {
        super(input);
      }
    }
  }
  window.URL = SafeURL;
  if (typeof globalThis !== "undefined") globalThis.URL = SafeURL;
})();`;

const DEFAULT_OUT = "apps/editor/dist/clipyk-standalone.html";
const DEFAULT_MAX_EMBED_MB = 11;

const SHELL_CSS = `
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { display: flex; flex-direction: column; background: #0B0B0E; }
#root {
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
#root > * {
  flex: 1 1 0;
  min-height: 0;
  height: 100% !important;
}
`;

function parseMaxEmbedMb(raw: string | undefined): number {
  if (!raw) return DEFAULT_MAX_EMBED_MB;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_EMBED_MB;
}

function parseArgs(argv: readonly string[]): CliOpts {
  const { values } = parseCliArgs({
    args: [...argv],
    options: {
      workdir: { type: "string", short: "w" },
      out: { type: "string", short: "o", default: DEFAULT_OUT },
      "embed-video": { type: "boolean", default: false },
      compact: { type: "boolean", default: false },
      "no-build": { type: "boolean", default: false },
      "video-url": { type: "string" },
      "hosted-url": { type: "boolean", default: false },
      "hosted-base": { type: "string", default: DEFAULT_HOSTED_EDITOR_URL },
      "max-embed-mb": { type: "string" },
    },
  });
  return {
    workdir: values.workdir ? resolve(values.workdir) : null,
    out: resolve(values.out ?? DEFAULT_OUT),
    embedVideo: values["embed-video"],
    compact: values.compact,
    noBuild: values["no-build"],
    videoUrl: values["video-url"]?.trim() || null,
    hostedUrl: values["hosted-url"],
    hostedBase: values["hosted-base"]?.trim() || DEFAULT_HOSTED_EDITOR_URL,
    maxEmbedMb: parseMaxEmbedMb(values["max-embed-mb"]),
  };
}

function findAssetFile(assetsDir: string, prefix: string, ext: string): string {
  const match = readdirSync(assetsDir).find((f) => f.startsWith(prefix) && f.endsWith(ext));
  if (!match) throw new Error(`Missing built editor asset ${prefix}*${ext} in ${assetsDir}`);
  return join(assetsDir, match);
}

function listJpgFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".jpg"))
    .toSorted();
}

function compressWallpaperPreview(src: string, dst: string, fallbackThumbPath: string): Buffer {
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-i", src, "-vf", "scale='min(720,iw)':-2", "-q:v", "8", dst, "-loglevel", "error"],
      { stdio: "ignore" },
    );
    return readFileSync(dst);
  } catch {
    return readFileSync(existsSync(fallbackThumbPath) ? fallbackThumbPath : src);
  }
}

function encodeWallpaperThumbs(thumbsDir: string, map: Record<string, string>): void {
  for (const name of listJpgFiles(thumbsDir)) {
    const b64 = readFileSync(join(thumbsDir, name)).toString("base64");
    map[`/wallpapers/thumbnails/${name}`] = `data:image/jpeg;base64,${b64}`;
  }
}

function encodeWallpaperImages(
  imagesDir: string,
  thumbsDir: string,
  map: Record<string, string>,
): void {
  const tmp = mkdtempSync(join(tmpdir(), "clipyk-wp-"));
  try {
    for (const name of listJpgFiles(imagesDir)) {
      const bytes = compressWallpaperPreview(
        join(imagesDir, name),
        join(tmp, name),
        join(thumbsDir, name),
      );
      map[`/wallpapers/images/${name}`] = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function encodeWallpapers(publicDir: string): Record<string, string> {
  const map: Record<string, string> = {};
  const thumbsDir = join(publicDir, "wallpapers", "thumbnails");
  const imagesDir = join(publicDir, "wallpapers", "images");
  if (!existsSync(thumbsDir) || !existsSync(imagesDir)) return map;
  encodeWallpaperThumbs(thumbsDir, map);
  encodeWallpaperImages(imagesDir, thumbsDir, map);
  return map;
}

const PROXY_PROFILES = {
  compact: {
    vf: "scale='if(gt(iw,ih),-2,min(iw,320))':'if(gt(iw,ih),min(ih,320),-2)'",
    videoExtra: ["-r", "15"],
    preset: "veryfast",
    crf: "34",
    audioArgs: ["-ac", "1", "-b:a", "48k", "-ar", "22050"],
  },
  standard: {
    vf: "scale='if(gt(iw,ih),-2,min(iw,480))':'if(gt(iw,ih),min(ih,480),-2)'",
    videoExtra: [] as string[],
    preset: "fast",
    crf: "24",
    audioArgs: ["-b:a", "128k", "-ar", "44100"],
  },
} as const;

function transcodePreviewProxy(videoPath: string, compact: boolean): string {
  const tmp = mkdtempSync(join(tmpdir(), "clipyk-proxy-"));
  try {
    const dst = join(tmp, "preview.mp4");
    const profile = PROXY_PROFILES[compact ? "compact" : "standard"];
    const args = [
      "-y",
      "-i",
      videoPath,
      "-vf",
      profile.vf,
      ...profile.videoExtra,
      "-c:v",
      "libx264",
      "-preset",
      profile.preset,
      "-crf",
      profile.crf,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      ...profile.audioArgs,
      dst,
      "-loglevel",
      "error",
    ];
    execFileSync("ffmpeg", args, { stdio: "ignore" });
    return readFileSync(dst).toString("base64");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function readJsonIfExists<T>(filePath: string): T | null {
  return existsSync(filePath) ? (JSON.parse(readFileSync(filePath, "utf8")) as T) : null;
}

function extractLineWords(line: CaptionLineLike): CaptionWordLike[] {
  return (line.words ?? []).map(({ text, start, end }) => ({ text, start, end }));
}

function synthesizeTranscript(renderProps: Record<string, unknown> | null): unknown {
  const lines = renderProps?.captionLines;
  if (!Array.isArray(lines)) return null;
  const words = (lines as CaptionLineLike[]).flatMap(extractLineWords);
  return words.length > 0 ? { language: "en", words } : null;
}

function readSpanSrcOut(sp: SpanLike): number {
  return typeof sp.srcOut === "number" ? sp.srcOut : 0;
}

function inferExpectedDurationSec(renderProps: Record<string, unknown> | null): number | null {
  if (!renderProps) return null;
  const spans = Array.isArray(renderProps.spans) ? (renderProps.spans as SpanLike[]) : [];
  const maxSrcOut = spans.reduce((best, sp) => Math.max(best, readSpanSrcOut(sp)), 0);
  if (maxSrcOut > 0) return maxSrcOut;
  const outDur = renderProps.outputDurationSec;
  return typeof outDur === "number" && outDur > 0 ? outDur : null;
}

function inferExpectedVideoName(renderProps: Record<string, unknown> | null): string | null {
  const raw = renderProps?.videoFileName;
  if (typeof raw !== "string" || !raw.trim() || /^(?:https?|blob|data):/i.test(raw)) return null;
  return basename(raw);
}

function loadEmbeddedVideo(
  workdir: string,
  renderProps: Record<string, unknown> | null,
  embedVideo: boolean,
  compact: boolean,
  maxEmbedBytes: number,
): string {
  const videoName = embedVideo ? renderProps?.videoFileName : null;
  if (typeof videoName !== "string") return "";
  const videoPath = join(workdir, videoName);
  if (!existsSync(videoPath)) return "";
  const b64 = transcodePreviewProxy(videoPath, compact);
  if (Buffer.byteLength(b64, "utf8") > maxEmbedBytes) {
    console.warn(
      `[clipyk] Skipping --embed-video: encoded preview (${(Buffer.byteLength(b64, "utf8") / 1024 / 1024).toFixed(1)} MB) would exceed the ${(maxEmbedBytes / 1024 / 1024).toFixed(1)} MB HTML budget. Users can link their original Full-HD video directly in the editor.`,
    );
    return "";
  }
  return b64;
}

function formatSourceLabel(
  name: string,
  hasEmbeddedVideo: boolean,
  hasRemoteVideo: boolean,
  expectedVideoName: string | null,
): string {
  if (hasRemoteVideo) return `${name} (remote HD)`;
  if (hasEmbeddedVideo) return `${name} (preview proxy)`;
  return expectedVideoName ? `${name} • ${expectedVideoName}` : name;
}

const SIDE_IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
};

function encodeMediaEntry(dir: string, name: string, maxBytes: number): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const mime = SIDE_IMAGE_MIME[name.slice(dot).toLowerCase()];
  if (!mime) return null;
  const buf = readFileSync(join(dir, name));
  return buf.byteLength <= maxBytes ? `data:${mime};base64,${buf.toString("base64")}` : null;
}

function loadWorkdirSubdirAssets(
  workdir: string,
  subdir: string,
  maxBytes: number,
  assets: Record<string, string>,
): void {
  const dir = join(workdir, subdir);
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const dataUrl = encodeMediaEntry(dir, name, maxBytes);
    if (dataUrl) {
      assets[`${subdir}/${name}`] = dataUrl;
      assets[name] = dataUrl;
    }
  }
}

function loadWorkdirMediaAssets(workdir: string): Record<string, string> {
  const assets: Record<string, string> = {};
  loadWorkdirSubdirAssets(workdir, "side-images", 5 * 1024 * 1024, assets);
  loadWorkdirSubdirAssets(workdir, "sfx", 2 * 1024 * 1024, assets);
  return assets;
}

function loadWorkdirFeedback(workdir: string): unknown[] {
  const doc = readJsonIfExists<{ comments?: unknown[] } | unknown[]>(
    join(workdir, "feedback.json"),
  );
  if (Array.isArray(doc)) return doc;
  return Array.isArray(doc?.comments) ? doc.comments : [];
}

function loadWorkdirCleanup(workdir: string): unknown[] {
  const doc = readJsonIfExists<{ cutlist?: unknown[] } | unknown[]>(join(workdir, "cleanup.json"));
  if (Array.isArray(doc)) return doc;
  return Array.isArray(doc?.cutlist) ? doc.cutlist : [];
}

function emptyInitialProject() {
  return {
    workdirName: "standalone",
    sourceLabel: "",
    expectedVideoName: null as string | null,
    expectedDurationSec: null as number | null,
    renderProps: null as Record<string, unknown> | null,
    overrides: emptyOverrideDoc(),
    transcript: null as unknown,
    feedback: [] as unknown[],
    cleanup: [] as unknown[],
    mediaAssets: {} as Record<string, string>,
    videoBase64: "",
  };
}

function hasRemoteVideoUrl(renderProps: Record<string, unknown> | null): boolean {
  return Boolean(
    renderProps &&
    typeof renderProps.videoFileName === "string" &&
    /^https?:\/\//i.test(renderProps.videoFileName),
  );
}

function resolveWorkdirVideoBase64(
  opts: CliOpts,
  rawProps: Record<string, unknown> | null,
  shellOverheadBytes: number,
): string {
  if (!opts.workdir || opts.videoUrl) return "";
  const budget = Math.max(0, Math.floor(opts.maxEmbedMb * 1024 * 1024) - shellOverheadBytes);
  return loadEmbeddedVideo(opts.workdir, rawProps, opts.embedVideo, opts.compact, budget);
}

function loadInitialProject(opts: CliOpts, shellOverheadBytes: number) {
  if (!opts.workdir) return emptyInitialProject();
  const rawProps = readJsonIfExists<Record<string, unknown>>(
    join(opts.workdir, "render-props.json"),
  );
  const expectedVideoName = inferExpectedVideoName(rawProps);
  const expectedDurationSec = inferExpectedDurationSec(rawProps);
  const renderProps =
    rawProps && opts.videoUrl ? { ...rawProps, videoFileName: opts.videoUrl } : rawProps;
  const videoBase64 = resolveWorkdirVideoBase64(opts, rawProps, shellOverheadBytes);
  const name = basename(opts.workdir);
  const hasRemoteVideo = hasRemoteVideoUrl(renderProps);
  return {
    workdirName: name,
    sourceLabel: formatSourceLabel(name, Boolean(videoBase64), hasRemoteVideo, expectedVideoName),
    expectedVideoName,
    expectedDurationSec,
    renderProps,
    overrides:
      readJsonIfExists<unknown>(join(opts.workdir, "overrides.json")) ?? emptyOverrideDoc(),
    transcript:
      readJsonIfExists<unknown>(join(opts.workdir, "transcript.json")) ??
      synthesizeTranscript(renderProps),
    feedback: loadWorkdirFeedback(opts.workdir),
    cleanup: loadWorkdirCleanup(opts.workdir),
    mediaAssets: loadWorkdirMediaAssets(opts.workdir),
    videoBase64,
  };
}

function loadShimBundle(): string {
  return [SHIM_STATE_JS, SHIM_ROUTES_JS, SHIM_LOCAL_IO_JS]
    .map((chunk) => chunk.replace(/<\/script>/g, "<\\/script>"))
    .join("\n");
}

function runEditorBuild(repoRoot: string): void {
  const vpBin = join(repoRoot, "node_modules", ".bin", "vp");
  if (!existsSync(vpBin)) return;
  execFileSync("bun", ["--bun", vpBin, "build", "apps/editor"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
}

function ensureEditorDist(repoRoot: string, distAssets: string, noBuild: boolean): void {
  if (!noBuild && isEditorDistStale(repoRoot, distAssets)) {
    runEditorBuild(repoRoot);
  }
  if (!existsSync(distAssets)) {
    throw new Error("Editor is not built yet. Run `bun run build` first.");
  }
}

function printHostedUrlForProject(
  opts: CliOpts,
  initial: ReturnType<typeof loadInitialProject>,
): void {
  if (!initial.renderProps) {
    throw new Error("--hosted-url requires --workdir with a render-props.json file.");
  }
  const hasSideImages = Object.keys(initial.mediaAssets).length > 0;
  if (hasSideImages) {
    console.warn(
      "[clipyk] Note: local side-images/sfx are not embedded inside #p= URL hashes. For projects with custom media assets, pack a .clipyk bundle (`ve pack <workdir>`) or use the single-file Canvas HTML.",
    );
  }
  const payload: HostedPlanPayload = {
    v: 1,
    workdirName: initial.workdirName,
    renderProps: initial.renderProps,
    overrides: initial.overrides,
    feedback: initial.feedback,
    cleanup: initial.cleanup,
    expectedVideoName: initial.expectedVideoName,
    expectedDurationSec: initial.expectedDurationSec,
    videoUrl: opts.videoUrl,
  };
  const { url, hashBytes, exceedsRecommendedLimit } = buildHostedEditorUrl(
    payload,
    opts.hostedBase,
  );
  if (exceedsRecommendedLimit) {
    console.warn(
      `[clipyk] Hosted URL hash is ${(hashBytes / 1024).toFixed(1)} KB (larger than recommended). Consider using \`ve pack\` (.clipyk) + hosted editor instead.`,
    );
  }
  console.log(url);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repoRoot = resolve(import.meta.dirname, "..");

  if (opts.hostedUrl) {
    const initial = loadInitialProject(opts, 0);
    printHostedUrlForProject(opts, initial);
    return;
  }

  const distAssets = join(repoRoot, "apps", "editor", "dist", "assets");
  ensureEditorDist(repoRoot, distAssets, opts.noBuild);

  const cssText = readFileSync(findAssetFile(distAssets, "index-", ".css"), "utf8").replace(
    /@font-face\s*\{[^}]*?\/assets\/[^}]*?\}/g,
    "",
  );
  const jsText = readFileSync(findAssetFile(distAssets, "index-", ".js"), "utf8").replace(
    /<\/script>/g,
    "<\\/script>",
  );
  const shimJs = loadShimBundle();
  const wallpapers = encodeWallpapers(join(repoRoot, "apps", "editor", "public"));
  const shellOverheadBytes =
    Buffer.byteLength(cssText, "utf8") +
    Buffer.byteLength(jsText, "utf8") +
    Buffer.byteLength(shimJs, "utf8") +
    Buffer.byteLength(JSON.stringify(wallpapers), "utf8") +
    128 * 1024;
  const initial = loadInitialProject(opts, shellOverheadBytes);
  const bootstrapJson = JSON.stringify({
    ...initial,
    wallpapers,
    emptyOverrides: emptyOverrideDoc(),
  }).replace(/<\/script>/g, "<\\/script>");

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>clipyk Web Editor</title>
    <style>${cssText}\n${SHELL_CSS}</style>
    <script>${BLOB_URL_SHIM_JS}</script>
    <script>window.__CLIPYK_STANDALONE__ = ${bootstrapJson};</script>
    <script>${shimJs}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module">${jsText}</script>
  </body>
</html>
`;

  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, html, "utf8");
  console.log(
    `Built standalone editor: ${opts.out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`,
  );
}

main();
