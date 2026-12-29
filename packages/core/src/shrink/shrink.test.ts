import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../exec";
import {
  SHRINK_PRESETS,
  computeRetryBitrate,
  formatShrinkBytes,
  parseShrinkTarget,
  planSharper,
  planShrink,
  reclaimMonoAudio,
  shrinkVideo,
  type ShrinkMediaInfo,
} from "./index";

function sampleInfo(overrides: Partial<ShrinkMediaInfo> = {}): ShrinkMediaInfo {
  return {
    bytes: 101_656_553,
    duration: 20,
    width: 1920,
    height: 1080,
    fps: 60,
    codec: "h264",
    videoIndex: 0,
    videoBps: 40_000_000,
    audioIndex: 1,
    singleChannel: false,
    audioBps: 192_000,
    audioCodec: "aac",
    hdr: false,
    transfer: "",
    pixFmt: "yuv420p",
    matrix: "bt709",
    fullRange: false,
    turn: 0,
    mirrored: false,
    interlaced: false,
    ...overrides,
  };
}

describe("parseShrinkTarget", () => {
  test("resolves named platform presets", () => {
    expect(parseShrinkTarget("discord")).toEqual({
      targetBytes: SHRINK_PRESETS.discord.targetBytes,
      preset: "discord",
      mode: "size",
    });
    expect(parseShrinkTarget("gif-discord")).toEqual({
      targetBytes: 8_000_000,
      preset: "gif-discord",
      mode: "gif",
    });
  });

  test("parses human size strings using decimal MB", () => {
    expect(parseShrinkTarget("10MB")).toEqual({ targetBytes: 10_000_000, mode: "size" });
    expect(parseShrinkTarget("8.5m")).toEqual({ targetBytes: 8_500_000, mode: "size" });
    expect(parseShrinkTarget("500KB")).toEqual({ targetBytes: 500_000, mode: "size" });
    expect(parseShrinkTarget("25")).toEqual({ targetBytes: 25_000_000, mode: "size" });
  });

  test("rejects invalid or tiny targets", () => {
    expect(() => parseShrinkTarget("")).toThrow(/empty/i);
    expect(() => parseShrinkTarget("10KB")).toThrow(/too small/i);
    expect(() => parseShrinkTarget("not-a-preset")).toThrow(/Invalid shrink target/i);
  });

  test("formats byte sizes cleanly", () => {
    expect(formatShrinkBytes(9_830_000)).toBe("9.83 MB");
    expect(formatShrinkBytes(512_000)).toBe("512.0 KB");
  });
});

describe("planShrink", () => {
  test("stream-copies compatible H.264 MP4 that already fits under target", () => {
    const info = sampleInfo({ bytes: 8_000_000, videoBps: 3_000_000 });
    const p = planShrink(info, { mode: "size", targetBytes: 20_000_000 });
    expect(p.copy).toBe(true);
    expect(p.fitsAlready).toBe(true);
    expect(p.dim).toEqual({ width: 1920, height: 1080 });
    expect(p.look).toBe("good");
  });

  test("steps down resolution and halves 60fps when byte cap is tight", () => {
    const info = sampleInfo({ bytes: 200_000_000, duration: 120, fps: 60 });
    const p = planShrink(info, { mode: "size", targetBytes: 8_000_000 });
    expect(p.error).toBe("");
    expect(p.copy).toBe(false);
    expect(p.fps).toBe(30);
    expect(Math.min(p.dim.width, p.dim.height)).toBeLessThan(1080);
    expect(p.estimate).toBeLessThanOrEqual(8_000_000);
  });

  test("returns error when target is impossible for clip duration", () => {
    const info = sampleInfo({ bytes: 500_000_000, duration: 3600 });
    const p = planShrink(info, { mode: "size", targetBytes: 5_000_000 });
    expect(p.error).toContain("too long");
  });

  test("plans size-capped GIF with 10-15 fps and warning over 30s", () => {
    const info = sampleInfo({ duration: 40 });
    const p = planShrink(info, { mode: "gif", targetBytes: 8_000_000 });
    expect(p.codec).toBe("gif");
    expect(p.container).toBe("gif");
    expect(p.fps).toBeLessThanOrEqual(15);
    expect(p.warning).toContain("Long GIFs");
  });

  test("reclaims mono audio budget into video bitrate", () => {
    const info = sampleInfo({ singleChannel: true, audioBps: 128_000 });
    const base = planShrink(info, { mode: "size", targetBytes: 10_000_000 });
    const mono = reclaimMonoAudio(info, base);
    expect(mono.monoAudio).toBe(true);
    expect(mono.audioBps).toBeLessThanOrEqual(64_000);
    expect(mono.videoBps).toBeGreaterThanOrEqual(base.videoBps);
  });

  test("triggers sharper re-plan when downscaled encode underfills budget", () => {
    const info = sampleInfo({ bytes: 150_000_000, duration: 60, fps: 60 });
    const base = planShrink(info, { mode: "size", targetBytes: 10_000_000 });
    const sharper = planSharper(info, { mode: "size", targetBytes: 10_000_000 }, base, 2_000_000);
    expect(sharper).not.toBeNull();
    const sharperPixels = sharper
      ? sharper.dim.width * sharper.dim.height
      : base.dim.width * base.dim.height;
    expect(sharperPixels).toBeGreaterThanOrEqual(base.dim.width * base.dim.height);
  });

  test("scales retry bitrate strictly downward on overshoot", () => {
    const info = sampleInfo();
    const p = planShrink(info, { mode: "size", targetBytes: 10_000_000 });
    const nextCpu = computeRetryBitrate(p, 11_000_000, p.videoBps, false);
    const nextGpu = computeRetryBitrate(p, 11_000_000, p.videoBps, true);
    expect(nextCpu).toBeLessThan(p.videoBps);
    expect(nextGpu).toBeLessThan(nextCpu);
  });
});

const hasFfmpeg =
  spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0 &&
  spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0;

describe("shrinkVideo (real FFmpeg)", () => {
  test.skipIf(!hasFfmpeg)(
    "shrinks a synthetic clip under target bytes and produces a size-capped GIF",
    async () => {
      const work = await mkdtemp(join(tmpdir(), "clipyk-shrink-test-"));
      try {
        const src = join(work, "source.mp4");
        await run("ffmpeg", [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=1280x720:r=30:d=3",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:duration=3",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "10",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          src,
        ]);

        const tools = { ffmpegPath: "ffmpeg", ffprobePath: "ffprobe" };
        const outMp4 = join(work, "out-300kb.mp4");
        const mp4Res = await shrinkVideo(tools, src, {
          mode: "size",
          targetBytes: 300_000,
          gpu: false,
          outputPath: outMp4,
        });
        expect(mp4Res.outputBytes).toBeLessThanOrEqual(300_000);
        expect(mp4Res.copied).toBe(false);
        expect(mp4Res.outputPath).toBe(outMp4);

        const copyOut = join(work, "out-copy.mp4");
        const copyRes = await shrinkVideo(tools, outMp4, {
          mode: "size",
          targetBytes: 5_000_000,
          outputPath: copyOut,
        });
        expect(copyRes.copied).toBe(true);
        expect(copyRes.encoder).toBe("stream-copy");

        const outGif = join(work, "out.gif");
        const gifRes = await shrinkVideo(tools, src, {
          mode: "gif",
          targetBytes: 800_000,
          outputPath: outGif,
        });
        expect(gifRes.container).toBe("gif");
        expect(gifRes.outputBytes).toBeLessThanOrEqual(800_000);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
