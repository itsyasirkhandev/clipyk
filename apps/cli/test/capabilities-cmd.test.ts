import { describe, expect, it } from "vite-plus/test";
import { buildCapabilitiesManifest } from "../src/capabilities-cmd";
import { buildProgram } from "../src/program";

describe("ve capabilities", () => {
  it("builds a live manifest covering core presets, frame backgrounds, components, and wizard extras", () => {
    const manifest = buildCapabilitiesManifest();
    expect(manifest.audioEnhancePresets).toContain("speech-enhance");
    expect(manifest.colorGradePresetIds).toContain("talking-head");
    expect(manifest.captionThemes).toContain("creator");
    expect(manifest.aspectRatios).toEqual(["9:16", "16:9", "original"]);
    expect(manifest.resolutions).toContain("1080");
    expect(manifest.cleanupLevels).toContain("standard");
    expect(manifest.shrinkPresets.some((p) => p.id === "discord")).toBe(true);
    expect(manifest.wallpaperRange).toEqual({ min: 1, max: 17 });
    expect(manifest.frameBackgroundTypes).toEqual([
      "color",
      "gradient",
      "image",
      "wallpaper",
      "video",
    ]);
    expect(manifest.graphicsModes).toEqual(["none", "prebuilt", "custom", "hybrid"]);
    expect(manifest.sceneComponentIds.length).toBeGreaterThanOrEqual(26);
    expect(manifest.wizardExtras.some((e) => e.value === "frameBackground")).toBe(true);
  });

  it("registers the capabilities subcommand with --json on the CLI program", () => {
    const program = buildProgram();
    const cmd = program.commands.find((c) => c.name() === "capabilities");
    expect(cmd).toBeDefined();
    expect(cmd?.options.some((o) => o.long === "--json")).toBe(true);
  });
});
