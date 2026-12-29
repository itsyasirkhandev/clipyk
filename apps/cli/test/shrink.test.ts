import { describe, expect, it } from "vite-plus/test";
import { buildShrinkOptionsFromCli, parseTrimRange } from "../src/shrink";

describe("cli shrink option parsing", () => {
  it("parses start:end and open-ended start: trim ranges", () => {
    expect(parseTrimRange("2:15")).toEqual({ start: 2, end: 15 });
    expect(parseTrimRange("5:")).toEqual({ start: 5 });
    expect(parseTrimRange(":10.5")).toEqual({ start: 0, end: 10.5 });
  });

  it("rejects malformed or inverted trim ranges", () => {
    expect(() => parseTrimRange("10")).toThrow(/Invalid --trim/);
    expect(() => parseTrimRange("12:5")).toThrow(/must be greater than start/);
    expect(() => parseTrimRange("-1:5")).toThrow(/Invalid trim start/);
  });

  it("builds default discord options when no flags are provided", () => {
    const opts = buildShrinkOptionsFromCli({});
    expect(opts.mode).toBe("size");
    expect(opts.targetBytes).toBe(20_000_000);
    expect(opts.audio).toBe("auto");
    expect(opts.gpu).toBe(true);
    expect(opts.copy).toBe(true);
  });

  it("switches to gif mode when --gif or a gif preset is specified", () => {
    const byFlag = buildShrinkOptionsFromCli({ gif: true });
    expect(byFlag.mode).toBe("gif");
    expect(byFlag.targetBytes).toBe(8_000_000);

    const byPreset = buildShrinkOptionsFromCli({ target: "gif-4mb" });
    expect(byPreset.mode).toBe("gif");
    expect(byPreset.targetBytes).toBe(4_000_000);
  });

  it("parses explicit size cap, codec, container, resolution, fps, trim, and toggles", () => {
    const opts = buildShrinkOptionsFromCli({
      target: "12MB",
      codec: "h265",
      container: "mkv",
      res: "720p",
      fps: "30",
      trim: "1.5:8.5",
      audio: false,
      gpu: false,
      copy: false,
    });
    expect(opts).toMatchObject({
      mode: "size",
      targetBytes: 12_000_000,
      codec: "h265",
      container: "mkv",
      res: 720,
      fps: 30,
      start: 1.5,
      end: 8.5,
      audio: "none",
      gpu: false,
      copy: false,
    });
  });

  it("uses quality mode when --quality is set without --target or --gif", () => {
    const opts = buildShrinkOptionsFromCli({ quality: "high" });
    expect(opts.mode).toBe("quality");
    expect(opts.quality).toBe("high");
  });
});
