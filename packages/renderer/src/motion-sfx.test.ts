import { describe, expect, it } from "vite-plus/test";
import { loadSfxLibrary, type MotionSfxCue } from "@clipyk/core";
import { synthesizeMotionSfx } from "./motion-sfx";

function peakAmplitude(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i] ?? 0);
    if (abs > peak) peak = abs;
  }
  return peak;
}

describe("motion-sfx tactile UI synths", () => {
  it("synthesizes bounded non-silent audio for detent, ladder, tear, and bubble", () => {
    const cues: MotionSfxCue[] = [
      { kind: "detent", line: 1, at: 0.05, to: 0.35, len: 0.06, gain: 0.8 },
      { kind: "ladder", line: 2, at: 0.45, to: 1.05, len: 0.2, freq: 660, step: 2, gain: 0.8 },
      { kind: "tear", line: 3, at: 1.2, len: 0.3, gain: 0.85 },
      { kind: "bubble", line: 4, at: 1.6, freq: 360, len: 0.18, gain: 0.9 },
    ];
    const pcm = synthesizeMotionSfx(cues, 2.0);
    const peak = peakAmplitude(pcm);
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(0.95);
  });

  it("changes output pitch when ladder uses a non-zero semitone step", () => {
    const flat = synthesizeMotionSfx(
      [{ kind: "ladder", line: 1, at: 0.1, to: 0.7, len: 0.2, freq: 660, step: 0, gain: 0.8 }],
      1.2,
    );
    const rising = synthesizeMotionSfx(
      [{ kind: "ladder", line: 1, at: 0.1, to: 0.7, len: 0.2, freq: 660, step: 2, gain: 0.8 }],
      1.2,
    );

    let maxDiff = 0;
    for (let i = Math.floor(0.3 * 48_000); i < flat.length; i += 1) {
      const diff = Math.abs((flat[i] ?? 0) - (rising[i] ?? 0));
      if (diff > maxDiff) maxDiff = diff;
    }
    expect(maxDiff).toBeGreaterThan(0.1);
  });

  it("loads all 7 bundled tactile UI micro-foley sounds cleanly", () => {
    const lib = loadSfxLibrary();
    expect(lib.issues).toEqual([]);
    const ids = new Set(lib.sounds.map((s) => s.id));
    for (const id of [
      "ui-toggle-on",
      "ui-toggle-off",
      "wheel-detent",
      "card-lift",
      "card-drop",
      "paper-tear",
      "iris-pop",
    ]) {
      expect(ids.has(id)).toBe(true);
    }
  });
});
