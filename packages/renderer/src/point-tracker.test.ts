import { describe, expect, test } from "vite-plus/test";
import { estimateRigidMotion2D, trackPointsInGrayFrames } from "./point-tracker";

function sampleBlobPixel(
  x: number,
  y: number,
  blobs: ReadonlyArray<{ cx: number; cy: number; radius: number }>,
): number {
  let val = 20;
  for (const b of blobs) {
    const dx = x - b.cx;
    const dy = y - b.cy;
    if (dx * dx + dy * dy < b.radius * b.radius) {
      val = ((Math.floor(dx / 2) + Math.floor(dy / 2)) & 1) === 0 ? 235 : 65;
    }
  }
  return val;
}

function makeTexturedFrame(
  width: number,
  height: number,
  blobs: ReadonlyArray<{ cx: number; cy: number; radius: number }>,
): Uint8Array {
  const frame = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      frame[y * width + x] = sampleBlobPixel(x, y, blobs);
    }
  }
  return frame;
}

describe("point-tracker", () => {
  test("tracks a translating textured patch across grayscale frames", () => {
    const width = 96;
    const height = 72;
    const frames = [0, 1, 2, 3].map((f) =>
      makeTexturedFrame(width, height, [{ cx: 30 + f * 4, cy: 30 + f * 2, radius: 10 }]),
    );

    const tracked = trackPointsInGrayFrames(frames, width, height, 10, {
      points: [{ x: 30, y: 30 }],
      patchRadius: 6,
      searchRadius: 10,
    });

    expect(tracked).toHaveLength(4);
    const last = tracked[3]?.points[0];
    expect(last?.lost).toBe(false);
    expect(last?.x).toBeCloseTo(42, 0);
    expect(last?.y).toBeCloseTo(36, 0);
    expect(last?.correlation).toBeGreaterThan(0.8);
  });

  test("estimates 2D rigid translation, scale, and rotation from 2+ points", () => {
    const ref = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const angle = Math.PI / 6; // 30 degrees
    const scale = 1.25;
    const tx = 20;
    const ty = -10;
    const cur = ref.map((p) => ({
      x: scale * (p.x * Math.cos(angle) - p.y * Math.sin(angle)) + tx,
      y: scale * (p.x * Math.sin(angle) + p.y * Math.cos(angle)) + ty,
      correlation: 1,
      lost: false,
    }));

    const rigid = estimateRigidMotion2D(ref, cur);
    expect(rigid).toBeDefined();
    expect(rigid?.scale).toBeCloseTo(scale, 3);
    expect(rigid?.rotationDeg).toBeCloseTo(30, 2);
    expect(rigid?.fitError).toBeLessThan(0.01);
  });
});
