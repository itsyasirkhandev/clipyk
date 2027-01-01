import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const EDITOR_SOURCE_DIRS = [
  "apps/editor/src",
  "packages/scenes/src",
  "packages/core/src",
  "packages/renderer/src",
] as const;

function newestMtimeMs(dirPath: string): number {
  if (!existsSync(dirPath)) return 0;
  let newest = 0;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    const mtime = entry.isDirectory() ? newestMtimeMs(full) : statSync(full).mtimeMs;
    newest = Math.max(newest, mtime);
  }
  return newest;
}

/**
 * Returns the first editor/package source directory whose newest file is newer
 * than `apps/editor/dist/index.html`, or `null` when `dist` is missing or fresh.
 */
export function findStaleEditorSourceDir(repoRoot: string): string | null {
  const distIndex = join(repoRoot, "apps", "editor", "dist", "index.html");
  if (!existsSync(distIndex)) return null;
  const distMtime = statSync(distIndex).mtimeMs;
  return EDITOR_SOURCE_DIRS.find((dir) => newestMtimeMs(join(repoRoot, dir)) > distMtime) ?? null;
}

export function isEditorDistStale(repoRoot: string, distAssets: string): boolean {
  const distIndex = join(repoRoot, "apps", "editor", "dist", "index.html");
  if (!existsSync(distAssets) || !existsSync(distIndex)) return true;
  return findStaleEditorSourceDir(repoRoot) !== null;
}
