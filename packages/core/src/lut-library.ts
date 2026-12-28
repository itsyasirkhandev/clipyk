import { execFileSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod/v4";
import { CONFIG_DIR } from "./config";
import { parseCubeHeader, parseCubeLut } from "./color-grade";
import { analyzeCubeLut } from "./color-grade-analysis";

/**
 * The user's `.cube` LUT library under `~/.clipyk/luts`.
 *
 * Supports both flat `.cube` files and nested pack subfolders
 * (`~/.clipyk/luts/<pack>/<space>/<name>.cube`), skips macOS archive junk
 * (`__MACOSX`, `.DS_Store`, `._*`), and uses header-only reads (first 4 KB)
 * during directory scans so packs with hundreds of 64³ (6.75 MB) files load
 * in milliseconds instead of parsing gigabytes of ASCII floats.
 */

export function userLutDir(): string {
  return join(CONFIG_DIR, "luts");
}

export const LutInputSpaceSchema = z.enum(["rec709", "log", "utility", "unknown"]);
export type LutInputSpace = z.infer<typeof LutInputSpaceSchema>;

export const LutManifestEntrySchema = z.object({
  title: z.string().optional(),
  inputSpace: LutInputSpaceSchema.optional(),
  tags: z.array(z.string()).optional(),
  whenToUse: z.string().optional(),
  recommendedIntensity: z.number().min(0).max(1).optional(),
});
export type LutManifestEntry = z.infer<typeof LutManifestEntrySchema>;

const LutManifestSchema = z.record(z.string(), LutManifestEntrySchema);
type LutManifest = z.infer<typeof LutManifestSchema>;

export interface LutLibraryItem {
  /** Filename stem for flat LUTs, or pack-relative stem for nested LUTs. */
  id: string;
  /** Relative POSIX path under `~/.clipyk/luts` (what `ColorGrade.lut` stores). */
  file: string;
  /** The `.cube`'s own TITLE when it has one, else the stem. */
  title: string;
  /** Top-level pack folder name, or `"default"` for top-level files. */
  pack: string;
  /** Inferred or manifest-declared input color space. */
  inputSpace: LutInputSpace;
  /** 3D cube dimension (e.g., 33 or 64). */
  size: number;
  /** Optional descriptive tags from `luts.json` (auto-generated on import). */
  tags: string[];
  /** Optional guidance string from `luts.json`. */
  whenToUse?: string;
  /** Absolute path — caller's I/O concern, never sent to a client. */
  path: string;
}

export interface LutLibraryIssue {
  /** The `.cube` relative path that failed header validation. */
  file: string;
  message: string;
}

export interface LutLibrary {
  items: LutLibraryItem[];
  issues: LutLibraryIssue[];
}

const HEADER_READ_BYTES = 4096;

/** Normalize path separators to POSIX `/` for portable config/override IDs. */
function toPosix(relPath: string): string {
  return relPath.split(sep).join("/");
}

/**
 * Verify a LUT reference is a safe relative `.cube` path (flat basename or
 * nested pack path) with no traversal segments, backslashes, or drive letters.
 */
export function isSafeLutRef(ref: string): boolean {
  if (!ref || ref.includes("\0") || ref.includes("\\")) return false;
  if (isAbsolute(ref) || /^[A-Za-z]:/.test(ref)) return false;
  const parts = ref.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  return ref.toLowerCase().endsWith(".cube");
}

/**
 * Resolve a safe relative LUT reference inside `lutsDir`, guaranteeing the
 * resulting absolute path stays strictly inside `lutsDir`.
 */
export function resolveLutFilePath(lutsDir: string, ref: string): string | null {
  if (!isSafeLutRef(ref)) return null;
  const root = resolve(lutsDir);
  const full = resolve(root, ref);
  const rel = relative(root, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return full;
}

function isIgnoredEntryName(name: string): boolean {
  return name === "__MACOSX" || name === ".DS_Store" || name.startsWith("._");
}

export function inferLutInputSpace(relPath: string, title?: string): LutInputSpace {
  const hay = `${relPath} ${title ?? ""}`.toLowerCase();
  if (/\butilit(y|ies)\b|log\s*to\s*rec|rec\.?709\s*to\s*log/.test(hay)) return "utility";
  if (/\brec\.?\s*709\b/.test(hay)) return "rec709";
  if (/\b(s-?log\d?|c-?log\d?|v-?log|f-?log|d-?log|apple\s*log|log)\b/.test(hay)) return "log";
  return "unknown";
}

function readHeaderChunk(absPath: string): string {
  const fd = openSync(absPath, "r");
  try {
    const buf = Buffer.allocUnsafe(HEADER_READ_BYTES);
    const bytesRead = readSync(fd, buf, 0, HEADER_READ_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function loadManifestFile(manifestPath: string): LutManifest {
  if (!existsSync(manifestPath)) return {};
  try {
    const parsed = LutManifestSchema.safeParse(JSON.parse(readFileSync(manifestPath, "utf8")));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function walkCubeFiles(rootDir: string, currentDir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (isIgnoredEntryName(entry.name)) continue;
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkCubeFiles(rootDir, full, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".cube")) {
      out.push(toPosix(relative(rootDir, full)));
    }
  }
}

function parseRelLutIdentity(relFile: string): { id: string; pack: string; stem: string } {
  const segments = relFile.split("/");
  const ext = extname(relFile);
  const stem = basename(relFile, ext);
  const nested = segments.length > 1;
  return {
    id: nested ? relFile.slice(0, -ext.length) : stem,
    pack: nested ? segments[0]! : "default",
    stem,
  };
}

function resolveLutTitle(
  meta: LutManifestEntry | undefined,
  headerTitle: string | undefined,
  stem: string,
): string {
  const fromMeta = meta?.title?.trim();
  if (fromMeta) return fromMeta;
  return headerTitle?.trim() || stem;
}

function loadSingleLutEntry(
  dir: string,
  relFile: string,
  meta: LutManifestEntry | undefined,
): LutLibraryItem {
  const absPath = join(dir, relFile);
  const { id, pack, stem } = parseRelLutIdentity(relFile);
  const header = parseCubeHeader(readHeaderChunk(absPath));
  const title = resolveLutTitle(meta, header.title, stem);
  const item: LutLibraryItem = {
    id,
    file: relFile,
    title,
    pack,
    inputSpace: meta?.inputSpace ?? inferLutInputSpace(relFile, title),
    size: header.size,
    tags: meta?.tags ?? [],
    path: absPath,
  };
  if (meta?.whenToUse) item.whenToUse = meta.whenToUse;
  return item;
}

export function loadLutLibrary(dir: string = userLutDir()): LutLibrary {
  const relFiles: string[] = [];
  walkCubeFiles(dir, dir, relFiles);
  relFiles.sort();

  const rootManifest = loadManifestFile(join(dir, "luts.json"));
  const packManifests = new Map<string, LutManifest>();
  const getPackManifest = (pack: string): LutManifest => {
    let m = packManifests.get(pack);
    if (!m) {
      m = pack === "default" ? {} : loadManifestFile(join(dir, pack, "luts.json"));
      packManifests.set(pack, m);
    }
    return m;
  };

  const items: LutLibraryItem[] = [];
  const issues: LutLibraryIssue[] = [];

  for (const relFile of relFiles) {
    const segments = relFile.split("/");
    const pack = segments.length > 1 ? segments[0]! : "default";
    const packRel = segments.length > 1 ? segments.slice(1).join("/") : relFile;
    const meta = getPackManifest(pack)[packRel] ?? rootManifest[relFile];
    try {
      items.push(loadSingleLutEntry(dir, relFile, meta));
    } catch (e) {
      issues.push({ file: relFile, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return { items, issues };
}

export interface LutImportResult {
  pack: string;
  destDir: string;
  imported: number;
  skipped: number;
  issues: LutLibraryIssue[];
  manifestPath: string;
}

function sanitizePackName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "custom";
}

function extractZipToTemp(absZip: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "clipyk-lut-import-"));
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath '${absZip.replace(/'/g, "''")}' -DestinationPath '${tmp.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: "pipe" },
    );
  } else {
    execFileSync("unzip", ["-q", "-o", absZip, "-d", tmp], { stdio: "pipe" });
  }
  return tmp;
}

function collectSourceCubes(sourcePath: string): {
  root: string;
  files: string[];
  cleanup?: () => void;
} {
  const abs = resolve(sourcePath);
  const st = statSync(abs);
  if (st.isFile() && abs.toLowerCase().endsWith(".zip")) {
    const tmp = extractZipToTemp(abs);
    const files: string[] = [];
    walkCubeFiles(tmp, tmp, files);
    return {
      root: tmp,
      files: files.toSorted(),
      cleanup: () => rmSync(tmp, { recursive: true, force: true }),
    };
  }
  if (st.isDirectory()) {
    const files: string[] = [];
    walkCubeFiles(abs, abs, files);
    return { root: abs, files: files.toSorted() };
  }
  if (st.isFile() && abs.toLowerCase().endsWith(".cube")) {
    return { root: dirname(abs), files: [basename(abs)] };
  }
  throw new Error(`Unsupported LUT source "${sourcePath}" — pass a .cube file, folder, or .zip`);
}

function stripRedundantTopFolder(files: readonly string[]): readonly string[] {
  if (files.length === 0) return files;
  const firstParts = files[0]!.split("/");
  if (firstParts.length < 2) return files;
  const prefix = `${firstParts[0]!}/`;
  if (files.every((f) => f.startsWith(prefix))) {
    return files.map((f) => f.slice(prefix.length));
  }
  return files;
}

function importSingleCubeFile(
  srcAbs: string,
  destAbs: string,
  destRel: string,
  shouldAnalyze: boolean,
): LutManifestEntry {
  const text = readFileSync(srcAbs, "utf8");
  const parsed = shouldAnalyze ? parseCubeLut(text) : undefined;
  const header = parsed ?? parseCubeHeader(text);
  mkdirSync(dirname(destAbs), { recursive: true });
  copyFileSync(srcAbs, destAbs);
  const title = header.title?.trim() || basename(destRel, extname(destRel));
  const inputSpace = inferLutInputSpace(destRel, title);
  const profile = parsed ? analyzeCubeLut(parsed) : undefined;
  return {
    title,
    inputSpace,
    ...(profile && profile.tags.length > 0 ? { tags: profile.tags } : {}),
  };
}

/**
 * Import a `.cube` file, folder, or `.zip` archive into `~/.clipyk/luts/<pack>/`,
 * stripping macOS junk, validating every `.cube`, computing deterministic color
 * profile tags via `analyzeCubeLut()`, and writing `<pack>/luts.json`.
 */
export function importLutsToLibrary(
  sourcePath: string,
  opts?: { destDir?: string; pack?: string; analyze?: boolean },
): LutImportResult {
  const destRoot = opts?.destDir ?? userLutDir();
  const pack = sanitizePackName(opts?.pack ?? basename(sourcePath, extname(sourcePath)));
  const packDir = join(destRoot, pack);
  mkdirSync(packDir, { recursive: true });

  const manifestPath = join(packDir, "luts.json");
  const manifest: LutManifest = loadManifestFile(manifestPath);
  const source = collectSourceCubes(sourcePath);
  const shouldAnalyze = opts?.analyze ?? true;
  const issues: LutLibraryIssue[] = [];
  let imported = 0;
  let skipped = 0;

  try {
    const destRels = stripRedundantTopFolder(source.files);
    for (let i = 0; i < source.files.length; i++) {
      const srcRel = source.files[i]!;
      const destRel = destRels[i]!;
      if (!isSafeLutRef(destRel)) {
        skipped++;
        continue;
      }
      try {
        manifest[destRel] = importSingleCubeFile(
          join(source.root, srcRel),
          join(packDir, destRel),
          destRel,
          shouldAnalyze,
        );
        imported++;
      } catch (e) {
        issues.push({ file: srcRel, message: e instanceof Error ? e.message : String(e) });
        skipped++;
      }
    }
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  } finally {
    source.cleanup?.();
  }

  return { pack, destDir: packDir, imported, skipped, issues, manifestPath };
}
