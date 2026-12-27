import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { trackPointsInVideo, type TrackPoint2D } from "@clipyk/renderer";

export interface RunTrackCommandOptions {
  readonly points: readonly string[];
  readonly atSec?: number;
  readonly fps?: number;
  readonly patchRadius?: number;
  readonly searchRadius?: number;
  readonly smoothMs?: number;
  readonly out?: string;
  readonly json?: boolean;
}

export function parseTrackPointArg(raw: string): TrackPoint2D {
  const parts = raw.split(",").map((s) => Number.parseFloat(s.trim()));
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --point "${raw}". Expected x,y pixel coordinates (e.g. 640,360).`);
  }
  return { x: parts[0] as number, y: parts[1] as number };
}

export async function runTrackCommand(videoPath: string, opts: RunTrackCommandOptions) {
  if (opts.points.length === 0) {
    throw new Error("Pass at least one --point x,y to track (e.g. --point 640,360).");
  }
  const parsedPoints = opts.points.map(parseTrackPointArg);
  const result = await trackPointsInVideo(videoPath, {
    points: parsedPoints,
    atSec: opts.atSec,
    fps: opts.fps,
    patchRadius: opts.patchRadius,
    searchRadius: opts.searchRadius,
    smoothMs: opts.smoothMs,
  });

  if (opts.out) {
    await writeFile(resolve(opts.out), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lostCount = result.frames.reduce(
      (acc, f) => acc + f.points.filter((p) => p.lost).length,
      0,
    );
    const first = result.frames[0]?.points[0];
    const last = result.frames[result.frames.length - 1]?.points[0];
    console.log(
      `✓ tracked ${parsedPoints.length} point(s) across ${result.frameCount} frames (${result.width}x${result.height}@${result.fps}fps)`,
    );
    if (first && last) {
      console.log(
        `  point[0]: (${first.x}, ${first.y}) → (${last.x}, ${last.y}) | lost samples: ${lostCount}`,
      );
    }
    if (opts.out) console.log(`  saved → ${resolve(opts.out)}`);
  }

  return result;
}
