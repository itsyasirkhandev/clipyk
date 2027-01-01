import { existsSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  defaultFrameStyle,
  isVideoBackgroundFile,
  parseCssColor,
  wallpaperFile,
  wallpaperIndex,
  type OverrideDoc,
} from "@clipyk/core";
import { resolveEditorPageDir } from "../edit-http";
import { SIDE_IMAGE_SUBDIR } from "../paths";
import { frameWallpaperSource } from "./flag-resolvers";
import { copyIfChanged, isRemoteScreenshotSrc } from "./fs-helpers";

export interface CliFrameStyleOptions {
  wallpaper?: number;
  frameBg?: string;
  framePadding?: number;
}

/**
 * Merges CLI frame flags (`--wallpaper`, `--frame-bg`, `--frame-padding`) on
 * top of any existing `overrides.json` `frameStyle`. Returns `undefined` when
 * neither overrides nor CLI flags enable framing.
 */
export function resolveCliFrameStyle(
  existing: OverrideDoc["frameStyle"],
  opts?: CliFrameStyleOptions,
): OverrideDoc["frameStyle"] | undefined {
  const hasCli =
    opts !== undefined &&
    (opts.wallpaper !== undefined || opts.frameBg !== undefined || opts.framePadding !== undefined);
  if (!hasCli) return existing;

  const base = existing ? { ...existing } : defaultFrameStyle();
  if (opts.wallpaper !== undefined) {
    base.background = { type: "wallpaper", file: wallpaperFile(opts.wallpaper) };
  } else if (opts.frameBg !== undefined) {
    const raw = opts.frameBg.trim();
    if (parseCssColor(raw) !== undefined) {
      base.background = { type: "color", color: raw };
    } else if (isVideoBackgroundFile(raw)) {
      base.background = { type: "video", file: raw };
    } else {
      base.background = { type: "image", file: raw };
    }
  }
  if (opts.framePadding !== undefined) {
    base.padding = Math.max(0, Math.min(30, opts.framePadding));
  }
  return base;
}

function stageWallpaperBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "wallpaper" }>,
  renderPublicDirPath: string,
  silent = false,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  const n = wallpaperIndex(bg.file);
  const source = frameWallpaperSource(bg.file, resolveEditorPageDir());
  if (source === undefined || !existsSync(source)) {
    if (!silent) {
      console.log(
        `  ⚠ frame background: wallpaper #${n} not bundled — using the theme backdrop instead`,
      );
    }
    return { type: "none" };
  }
  copyIfChanged(source, join(renderPublicDirPath, bg.file));
  return { ...bg, file: wallpaperFile(n) };
}

function stageExternalFileBackground<T extends { type: "image" | "video"; file: string }>(
  bg: T,
  work: string,
  renderPublicDirPath: string,
  silent = false,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  if (isRemoteScreenshotSrc(bg.file)) return bg;
  const source = isAbsolute(bg.file) ? bg.file : resolve(work, bg.file);
  if (!existsSync(source)) {
    if (!silent) {
      console.log(`  ⚠ frame background: ${bg.file} not found — using the theme backdrop instead`);
    }
    return { type: "none" };
  }
  const destRel = `${SIDE_IMAGE_SUBDIR}/${basename(source)}`;
  copyIfChanged(source, join(renderPublicDirPath, destRel));
  return { ...bg, file: destRel };
}

export function stageFrameStyleAssets(
  overrideDoc: OverrideDoc,
  work: string,
  renderPublicDirPath: string,
  silent = false,
  cliOpts?: CliFrameStyleOptions,
): OverrideDoc["frameStyle"] | undefined {
  const resolved = resolveCliFrameStyle(overrideDoc.frameStyle, cliOpts);
  if (!resolved) return undefined;
  const frameStyle = { ...resolved };
  if (frameStyle.background.type === "wallpaper") {
    frameStyle.background = stageWallpaperBackground(
      frameStyle.background,
      renderPublicDirPath,
      silent,
    );
  } else if (frameStyle.background.type === "image" || frameStyle.background.type === "video") {
    frameStyle.background = stageExternalFileBackground(
      frameStyle.background,
      work,
      renderPublicDirPath,
      silent,
    );
  }
  return frameStyle;
}
