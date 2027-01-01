import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vite-plus/test";
import { buildFfmpegFilterGraph } from "../src/ffmpeg-filtergraph";
import { buildFfmpegRenderArgs } from "../src/ffmpeg-render-args";
import { buildFrameAssetPlan, ensureFrameAssets } from "../src/frame-assets";
import {
  defaultFrameStyle,
  frameGeometry,
  wallpaperFile,
  type FrameStyle,
} from "@clipyk/core/browser";

const OUT = { width: 1080, height: 1920 };

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function plan(style: Partial<FrameStyle>, publicDir = "/pub", themeBg = "#0B0B0E") {
  const full = { ...defaultFrameStyle(), ...style };
  return buildFrameAssetPlan(
    { style: full, geometry: frameGeometry(full, OUT), themeBg },
    publicDir,
  );
}

/** Every `key='value'` payload inside a lavfi `-i` chain. */
function quotedValues(chain: string): string[] {
  const out: string[] = [];
  for (const m of chain.matchAll(/(\w+)='([^']*)'/g)) out.push(m[2]!);
  return out;
}

describe("buildFrameAssetPlan — lavfi expression safety", () => {
  it("keeps ':' out of every quoted expression", () => {
    // `:` is lavfi's OPTION SEPARATOR. A colon inside a geq expression
    // silently splits it into a bogus option and the asset build dies with
    // "Cannot find option" — so this is a hard invariant, not a style rule.
    for (const style of [{}, { padding: 6, radius: 24 }, { shadowBlur: 40 }, { borderWidth: 6 }]) {
      const p = plan(style);
      for (const c of p.commands) {
        const lavfi = c.args.indexOf("-f") >= 0 ? c.args[c.args.indexOf("-i") + 1] : undefined;
        if (lavfi === undefined) continue; // the image background is a file input, not lavfi
        for (const v of quotedValues(lavfi)) {
          expect(v, `colon in ${v}`).not.toContain(":");
        }
      }
    }
  });
});

describe("ensureFrameAssets — SVG background & wallpaper fallback", () => {
  it("rasterizes an SVG background image via sharp at exact frame dimensions without calling ffmpeg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-svg-bg-"));
    try {
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">',
        '  <rect width="100" height="100" fill="#1e293b"/>',
        '  <circle cx="50" cy="50" r="30" fill="#38bdf8"/>',
        "</svg>",
      ].join("\n");
      writeFileSync(join(dir, "backdrop.SVG"), svg, "utf8");

      const style: FrameStyle = {
        ...defaultFrameStyle(),
        background: { type: "image", file: "backdrop.SVG" },
        radius: 0,
        borderWidth: 0,
        shadowBlur: 0,
        shadowOpacity: 0,
      };
      const geometry = frameGeometry(style, { width: 320, height: 180 });
      // Pass a non-existent ffmpeg binary to prove the SVG background does NOT invoke ffmpeg.
      const res = await ensureFrameAssets(
        { style, geometry, themeBg: "#0B0B0E" },
        dir,
        "/nonexistent/ffmpeg",
      );

      const bgPath = join(dir, res.background);
      expect(existsSync(bgPath)).toBe(true);
      const meta = await sharp(bgPath).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(320);
      expect(meta.height).toBe(180);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasFfmpeg)(
    "falls back to bundled apps/editor/public wallpaper when not pre-copied to publicDir",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "clipyk-wp-fallback-"));
      try {
        const style: FrameStyle = {
          ...defaultFrameStyle(),
          background: { type: "wallpaper", file: wallpaperFile(1) },
          radius: 0,
          borderWidth: 0,
          shadowBlur: 0,
          shadowOpacity: 0,
        };
        const geometry = frameGeometry(style, { width: 160, height: 90 });
        const res = await ensureFrameAssets({ style, geometry, themeBg: "#0B0B0E" }, dir, "ffmpeg");

        const bgPath = join(dir, res.background);
        expect(existsSync(bgPath)).toBe(true);
        const meta = await sharp(bgPath).metadata();
        expect(meta.format).toBe("png");
        expect(meta.width).toBe(160);
        expect(meta.height).toBe(90);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("looped video frame background", () => {
  it("skips baking background.png and emits -stream_loop -1 with shortest=1 overlays", () => {
    const style: FrameStyle = {
      ...defaultFrameStyle(),
      background: { type: "video", file: "side-images/loop-bg.mp4" },
      radius: 0,
      borderWidth: 0,
      shadowBlur: 0,
      shadowOpacity: 0,
    };
    const geometry = frameGeometry(style, { width: 320, height: 180 });
    const p = buildFrameAssetPlan({ style, geometry, themeBg: "#0B0B0E" }, "/pub");
    expect(p.backgroundIsVideo).toBe(true);
    expect(p.background).toBe("side-images/loop-bg.mp4");
    expect(p.commands).toHaveLength(0);

    const graph = buildFfmpegFilterGraph({
      width: 320,
      height: 180,
      frame: {
        geometry,
        background: "/pub/side-images/loop-bg.mp4",
        backgroundIsVideo: true,
      },
    });
    expect(graph.filterComplex).toContain(
      "[1:v]scale=320:180:force_original_aspect_ratio=increase:flags=lanczos,crop=320:180,setsar=1,format=rgba[bgbase]",
    );
    expect(graph.filterComplex).toContain("overlay=(W-w)/2:(H-h)/2:shortest=1[vbox]");
    expect(graph.filterComplex).toContain(
      `overlay=${geometry.content.x}:${geometry.content.y}:shortest=1[comp]`,
    );

    const args = buildFfmpegRenderArgs({
      inputVideo: "/pub/main.mp4",
      filterScriptPath: "/pub/fg.txt",
      audioOutLabel: "[aout]",
      outPath: "/pub/out.mp4",
      frameInputs: graph.frameInputs,
      fps: 25,
    });
    const loopIdx = args.indexOf("-stream_loop");
    expect(loopIdx).toBeGreaterThan(-1);
    expect(args[loopIdx + 1]).toBe("-1");
    expect(args[loopIdx + 2]).toBe("-i");
    expect(args[loopIdx + 3]).toContain("loop-bg.mp4");
  });

  it.skipIf(!hasFfmpeg)(
    "renders a 1s main video over a 0.3s looped background video and stops at main video EOF",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "clipyk-loop-bg-"));
      try {
        const mainPath = join(dir, "main.mp4");
        const bgPath = join(dir, "bg.mp4");
        const outPath = join(dir, "out.mp4");
        const fgPath = join(dir, "fg.txt");

        execFileSync(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=#38bdf8:s=160x90:r=25:d=1.0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo:d=1.0",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
            mainPath,
          ],
          { stdio: "pipe" },
        );
        execFileSync(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=160x90:r=25:d=0.3",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            bgPath,
          ],
          { stdio: "pipe" },
        );

        const style: FrameStyle = {
          ...defaultFrameStyle(),
          background: { type: "video", file: bgPath },
          padding: 20,
          radius: 0,
          borderWidth: 0,
          shadowBlur: 0,
          shadowOpacity: 0,
        };
        const geometry = frameGeometry(style, { width: 320, height: 180 });
        const graph = buildFfmpegFilterGraph({
          width: 320,
          height: 180,
          fps: 25,
          frame: { geometry, background: bgPath, backgroundIsVideo: true },
        });
        writeFileSync(fgPath, graph.filterComplex, "utf8");
        const args = buildFfmpegRenderArgs({
          inputVideo: mainPath,
          filterScriptPath: fgPath,
          audioOutLabel: graph.audioOutLabel === "[0:a]" ? "0:a" : graph.audioOutLabel,
          outPath,
          frameInputs: graph.frameInputs,
          fps: 25,
          preset: "ultrafast",
        });
        execFileSync("ffmpeg", args, { stdio: "pipe" });
        expect(existsSync(outPath)).toBe(true);
        const durStr = execFileSync(
          "ffprobe",
          ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outPath],
          { encoding: "utf8" },
        ).trim();
        const dur = Number(durStr);
        expect(dur).toBeGreaterThan(0.8);
        expect(dur).toBeLessThan(1.3);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
