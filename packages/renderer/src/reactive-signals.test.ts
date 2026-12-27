import { describe, expect, test } from "vite-plus/test";
import {
  computeFrameLuminance,
  sampleAudioEnvelope,
  suggestAdaptiveScrim,
} from "./reactive-signals";

describe("reactive-signals", () => {
  test("computes Rec.709 luminance on full frame and normalized sub-region", () => {
    const width = 4;
    const height = 4;
    const rgb = Buffer.alloc(width * height * 3);
    // Top half black (0,0,0), bottom half white (255,255,255)
    for (let y = 2; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 3;
        rgb[idx] = 255;
        rgb[idx + 1] = 255;
        rgb[idx + 2] = 255;
      }
    }

    const full = computeFrameLuminance(rgb, width, height, { channels: 3 });
    expect(full.luminance).toBeCloseTo(0.5, 2);

    const top = computeFrameLuminance(rgb, width, height, {
      channels: 3,
      region: { x: 0, y: 0, w: 1, h: 0.5 },
    });
    expect(top.luminance).toBeCloseTo(0, 3);

    const bottom = computeFrameLuminance(rgb, width, height, {
      channels: 3,
      region: { x: 0, y: 0.5, w: 1, h: 0.5 },
    });
    expect(bottom.luminance).toBeCloseTo(1, 3);
  });

  test("suggests adaptive scrims for dark, mid, and bright backgrounds", () => {
    const dark = suggestAdaptiveScrim(0.12);
    expect(dark.contrastTone).toBe("dark-bg");
    expect(dark.textColor).toBe("#F8FAFC");
    expect(dark.scrimOpacity).toBe(0.25);

    const bright = suggestAdaptiveScrim(0.88);
    expect(bright.contrastTone).toBe("light-bg");
    expect(bright.textColor).toBe("#0F172A");
    expect(bright.scrimOpacity).toBeGreaterThan(0.2);
  });

  test("extracts normalized smoothed audio envelope from float PCM mono", () => {
    const sampleRate = 1000;
    const totalSamples = 2000; // 2 seconds
    const pcm = new Float32Array(totalSamples);
    // First second silent, second second constant amplitude
    for (let i = 1000; i < 2000; i += 1) {
      pcm[i] = i % 2 === 0 ? 0.5 : -0.5;
    }

    const env = sampleAudioEnvelope(pcm, sampleRate, 2, 2, { attack: 1, release: 1 });
    expect(env).toHaveLength(4);
    expect(env[0]).toBe(0);
    expect(env[1]).toBe(0);
    expect(env[2]).toBe(1);
    expect(env[3]).toBe(1);
  });
});
