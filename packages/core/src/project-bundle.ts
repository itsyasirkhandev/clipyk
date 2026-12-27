import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";

export interface BundleFileEntry {
  readonly archivePath: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface ProjectBundleManifest {
  readonly format: "clipyk-bundle";
  readonly version: 1;
  readonly createdAt: string;
  readonly sourceWorkdirName: string;
  readonly includeVideo: boolean;
  readonly files: readonly BundleFileEntry[];
}

export interface PackProjectBundleOptions {
  readonly outPath?: string;
  readonly prune?: boolean;
  readonly includeVideo?: boolean;
  readonly dryRun?: boolean;
}

export interface PackProjectBundleResult {
  readonly bundlePath: string;
  readonly dryRun: boolean;
  readonly packedFiles: readonly BundleFileEntry[];
  readonly prunedFiles: readonly string[];
  readonly totalPackedBytes: number;
  readonly prunedBytes: number;
}

export interface UnpackProjectBundleResult {
  readonly targetDir: string;
  readonly manifest: ProjectBundleManifest;
  readonly extractedFiles: readonly string[];
}

export interface ZipInputEntry {
  readonly name: string;
  readonly data: Buffer;
}

const CORE_PROJECT_FILES = new Set([
  "production.json",
  "overrides.json",
  "render-props.json",
  "transcript.asr.json",
  "transcript.json",
  "cuts.json",
  "scenes.json",
  "sfx-plan.json",
  "screen-plan.json",
  "chapters.json",
  "caption-choreography.json",
  "report.txt",
]);

const ASSET_EXTENSIONS = new Set([
  ".ttf",
  ".otf",
  ".ttc",
  ".woff2",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".wav",
  ".mp3",
  ".m4a",
  ".cube",
  ".motion",
]);

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm"]);

const PRUNABLE_DIRS = new Set(["chunks", ".cache", "tmp", "temp", "debug"]);

// Standard IEEE 802.3 CRC-32 table for ZIP format compliance.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    const byte = buf[i] ?? 0;
    c = (CRC32_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a standard PKZIP archive (deflate) with zero external dependencies. */
export function buildZipBuffer(entries: readonly ZipInputEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replaceAll("\\", "/"), "utf8");
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed);
    const sum = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(sum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(sum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function findZipEocdOffset(zipBuf: Buffer): number {
  const minPos = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minPos; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  throw new Error("Invalid .clipyk bundle: missing ZIP end-of-central-directory record.");
}

function decompressZipPayload(method: number, name: string, rawPayload: Buffer): Buffer {
  if (method === 0) return Buffer.from(rawPayload);
  if (method === 8) return inflateRawSync(rawPayload);
  throw new Error(`Unsupported ZIP compression method ${method} for "${name}".`);
}

function decodeZipCentralEntry(
  zipBuf: Buffer,
  cdOffset: number,
): { entry: ZipInputEntry; nextOffset: number } {
  if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) {
    throw new Error("Invalid .clipyk bundle: corrupt central directory header.");
  }
  const method = zipBuf.readUInt16LE(cdOffset + 10);
  const expectedCrc = zipBuf.readUInt32LE(cdOffset + 16);
  const compressedSize = zipBuf.readUInt32LE(cdOffset + 20);
  const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
  const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
  const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
  const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42);
  const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString("utf8");
  const nextOffset = cdOffset + 46 + nameLen + extraLen + commentLen;

  const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
  const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
  const rawPayload = zipBuf.subarray(dataStart, dataStart + compressedSize);
  const data = decompressZipPayload(method, name, rawPayload);

  if (crc32(data) !== expectedCrc) {
    throw new Error(`CRC-32 mismatch for "${name}" in .clipyk bundle.`);
  }
  return { entry: { name, data }, nextOffset };
}

/** Read and verify entries from a PKZIP buffer (store or deflate). */
export function parseZipBuffer(zipBuf: Buffer): ZipInputEntry[] {
  const eocdOffset = findZipEocdOffset(zipBuf);
  const entryCount = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const entries: ZipInputEntry[] = [];

  for (let i = 0; i < entryCount; i += 1) {
    const decoded = decodeZipCentralEntry(zipBuf, cdOffset);
    entries.push(decoded.entry);
    cdOffset = decoded.nextOffset;
  }
  return entries;
}

async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const items = await readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const full = join(dir, item.name);
    if (item.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (item.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function collectReferencedStrings(jsonText: string): Set<string> {
  const refs = new Set<string>();
  const matches = jsonText.matchAll(/"([^"\n]{2,300})"/g);
  for (const m of matches) {
    const val = m[1];
    if (val) refs.add(val);
  }
  return refs;
}

function isReferencedInJson(relPath: string, refs: ReadonlySet<string>): boolean {
  const normalized = relPath.replaceAll("\\", "/");
  const base = basename(normalized);
  for (const r of refs) {
    const nr = r.replaceAll("\\", "/");
    if (
      nr === normalized ||
      nr.endsWith(`/${normalized}`) ||
      nr === base ||
      nr.endsWith(`/${base}`)
    ) {
      return true;
    }
  }
  return false;
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

async function collectWorkdirJsonRefs(
  absWorkdir: string,
  allFiles: readonly string[],
): Promise<Set<string>> {
  const jsonRefs = new Set<string>();
  for (const filePath of allFiles) {
    const rel = relative(absWorkdir, filePath).replaceAll("\\", "/");
    if (!CORE_PROJECT_FILES.has(rel) || !rel.endsWith(".json")) continue;
    const content = await readFile(filePath, "utf8");
    for (const s of collectReferencedStrings(content)) jsonRefs.add(s);
  }
  return jsonRefs;
}

function shouldKeepNonCoreFile(
  ext: string,
  topDir: string,
  referenced: boolean,
  prune: boolean,
  includeVideo: boolean,
): boolean {
  if (VIDEO_EXTENSIONS.has(ext)) return includeVideo && (!prune || referenced);
  if (ASSET_EXTENSIONS.has(ext)) return !prune || referenced || topDir === "feedback";
  return !prune;
}

function shouldKeepWorkdirFile(
  rel: string,
  jsonRefs: ReadonlySet<string>,
  prune: boolean,
  includeVideo: boolean,
): boolean {
  if (CORE_PROJECT_FILES.has(rel)) return true;
  const topDir = rel.split("/")[0] ?? "";
  if (PRUNABLE_DIRS.has(topDir)) return false;
  const ext = extname(rel).toLowerCase();
  return shouldKeepNonCoreFile(ext, topDir, isReferencedInJson(rel, jsonRefs), prune, includeVideo);
}

/**
 * Pack a Clipyk workdir into a self-contained portable `.clipyk` ZIP bundle.
 * When `prune` is enabled (default true), unreferenced assets and temp/chunk intermediates are excluded.
 */
export async function packProjectBundle(
  workdir: string,
  opts: PackProjectBundleOptions = {},
): Promise<PackProjectBundleResult> {
  const absWorkdir = resolve(workdir);
  const prune = opts.prune ?? true;
  const includeVideo = opts.includeVideo ?? false;
  const dryRun = opts.dryRun ?? false;
  const bundlePath = opts.outPath
    ? resolve(opts.outPath)
    : resolve(absWorkdir, "..", `${basename(absWorkdir)}.clipyk`);

  const allFiles = (await walkFiles(absWorkdir)).toSorted((a, b) => a.localeCompare(b));
  const jsonRefs = await collectWorkdirJsonRefs(absWorkdir, allFiles);

  const zipInputs: ZipInputEntry[] = [];
  const packedFiles: BundleFileEntry[] = [];
  const prunedFiles: string[] = [];
  let totalPackedBytes = 0;
  let prunedBytes = 0;

  for (const filePath of allFiles) {
    const rel = relative(absWorkdir, filePath).replaceAll("\\", "/");
    if (!shouldKeepWorkdirFile(rel, jsonRefs, prune, includeVideo)) {
      const info = await stat(filePath);
      prunedFiles.push(rel);
      prunedBytes += info.size;
      continue;
    }

    const data = await readFile(filePath);
    packedFiles.push({ archivePath: rel, bytes: data.length, sha256: sha256Hex(data) });
    totalPackedBytes += data.length;
    zipInputs.push({ name: rel, data });
  }

  const manifest: ProjectBundleManifest = {
    format: "clipyk-bundle",
    version: 1,
    createdAt: new Date().toISOString(),
    sourceWorkdirName: basename(absWorkdir),
    includeVideo,
    files: packedFiles,
  };
  const manifestBuf = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  zipInputs.unshift({ name: "clipyk-bundle.manifest.json", data: manifestBuf });

  if (!dryRun) {
    await writeFile(bundlePath, buildZipBuffer(zipInputs));
  }

  return {
    bundlePath,
    dryRun,
    packedFiles,
    prunedFiles,
    totalPackedBytes,
    prunedBytes,
  };
}

function assertSafeArchivePath(targetRoot: string, archivePath: string): string {
  if (isAbsolute(archivePath) || archivePath.includes("\0")) {
    throw new Error(`Unsafe archive path in .clipyk bundle: "${archivePath}"`);
  }
  const dest = resolve(targetRoot, archivePath);
  const rel = relative(targetRoot, dest);
  if (rel.startsWith("..") || rel.includes(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Zip-slip path traversal detected in .clipyk bundle: "${archivePath}"`);
  }
  return dest;
}

/**
 * Safely extract a `.clipyk` bundle to `targetDir` and verify every file's SHA-256 against the manifest.
 */
export async function unpackProjectBundle(
  bundlePath: string,
  targetDir: string,
): Promise<UnpackProjectBundleResult> {
  const absBundle = resolve(bundlePath);
  const absTarget = resolve(targetDir);
  const zipBuf = await readFile(absBundle);
  const entries = parseZipBuffer(zipBuf);

  const manifestEntry = entries.find((e) => e.name === "clipyk-bundle.manifest.json");
  if (!manifestEntry) {
    throw new Error("Invalid .clipyk bundle: missing clipyk-bundle.manifest.json.");
  }
  const manifest = JSON.parse(manifestEntry.data.toString("utf8")) as ProjectBundleManifest;
  if (manifest.format !== "clipyk-bundle" || manifest.version !== 1) {
    throw new Error(`Unsupported .clipyk bundle format/version.`);
  }

  const expectedByPath = new Map(manifest.files.map((f) => [f.archivePath, f.sha256]));
  await mkdir(absTarget, { recursive: true });
  const extractedFiles: string[] = [];

  for (const entry of entries) {
    if (entry.name === "clipyk-bundle.manifest.json") continue;
    const expectedHash = expectedByPath.get(entry.name);
    if (expectedHash && sha256Hex(entry.data) !== expectedHash) {
      throw new Error(`SHA-256 verification failed for "${entry.name}".`);
    }
    const dest = assertSafeArchivePath(absTarget, entry.name);
    await mkdir(resolve(dest, ".."), { recursive: true });
    await writeFile(dest, entry.data);
    extractedFiles.push(entry.name);
  }

  return { targetDir: absTarget, manifest, extractedFiles };
}
