import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { defaultFrameStyle, emptyOverrideDoc, wallpaperFile } from "@clipyk/core";
import { resolveCliFrameStyle, stageFrameStyleAssets } from "../src/produce/frame-style-stage";

describe("CLI frame style flags (--wallpaper, --frame-bg, --frame-padding)", () => {
  it("returns undefined when neither overrides nor CLI flags set a frame", () => {
    expect(resolveCliFrameStyle(undefined, {})).toBeUndefined();
  });

  it("enables frameStyle with a bundled studio wallpaper via --wallpaper 1..17", () => {
    const resolved = resolveCliFrameStyle(undefined, { wallpaper: 7, framePadding: 12 });
    expect(resolved?.background).toEqual({ type: "wallpaper", file: wallpaperFile(7) });
    expect(resolved?.padding).toBe(12);
    expect(resolveCliFrameStyle(undefined, { wallpaper: 7, framePadding: 99 })?.padding).toBe(30);
  });

  it("detects looped video, static image, and CSS color values for --frame-bg", () => {
    expect(resolveCliFrameStyle(undefined, { frameBg: "loop.mp4" })?.background).toEqual({
      type: "video",
      file: "loop.mp4",
    });
    expect(resolveCliFrameStyle(undefined, { frameBg: "backdrop.png" })?.background).toEqual({
      type: "image",
      file: "backdrop.png",
    });
    expect(resolveCliFrameStyle(undefined, { frameBg: "#0f172a" })?.background).toEqual({
      type: "color",
      color: "#0f172a",
    });
  });

  it("preserves existing override frameStyle fields when overriding padding or wallpaper", () => {
    const existing = { ...defaultFrameStyle(), radius: 32, borderWidth: 4 };
    const resolved = resolveCliFrameStyle(existing, { wallpaper: 3 });
    expect(resolved?.radius).toBe(32);
    expect(resolved?.borderWidth).toBe(4);
    expect(resolved?.background).toEqual({ type: "wallpaper", file: wallpaperFile(3) });
  });

  it("stages local background video files into renderPublicDir/side-images", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-frame-stage-"));
    try {
      const work = join(dir, "work");
      const pub = join(dir, "public");
      const bgVideo = join(dir, "ambient-loop.mp4");
      writeFileSync(bgVideo, "fake-mp4-bytes", "utf8");

      const staged = stageFrameStyleAssets(emptyOverrideDoc(), work, pub, true, {
        frameBg: bgVideo,
      });
      expect(staged?.background).toEqual({
        type: "video",
        file: "side-images/ambient-loop.mp4",
      });
      expect(existsSync(join(pub, "side-images/ambient-loop.mp4"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
