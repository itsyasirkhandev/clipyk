import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extractMediaSignals, type NormalizedRegion } from "@clipyk/renderer";

export interface RunSignalsCommandOptions {
  readonly fps?: number;
  readonly region?: string;
  readonly out?: string;
  readonly json?: boolean;
}

export function parseNormalizedRegionArg(raw: string): NormalizedRegion {
  const parts = raw.split(",").map((s) => Number.parseFloat(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --region "${raw}". Expected x,y,w,h in 0..1 (e.g. 0.1,0.75,0.8,0.2).`);
  }
  const [x, y, w, h] = parts as [number, number, number, number];
  return { x, y, w, h };
}

export async function runSignalsCommand(inputPath: string, opts: RunSignalsCommandOptions = {}) {
  const region = opts.region ? parseNormalizedRegionArg(opts.region) : undefined;
  const report = await extractMediaSignals(inputPath, {
    fps: opts.fps,
    region,
  });

  if (opts.out) {
    await writeFile(resolve(opts.out), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    console.log(
      `✓ signals (${report.frames.length} frames @ ${report.fps} fps, ${report.durationSec}s)`,
    );
    console.log(
      `  avg mediaLuminance: ${report.averageLuminance} | peak audioGain: ${report.peakAudioGain}`,
    );
    console.log(
      `  adaptive scrim: ${report.recommendedScrim.contrastTone} · text=${report.recommendedScrim.textColor} · scrimOpacity=${report.recommendedScrim.scrimOpacity}`,
    );
    if (opts.out) console.log(`  saved → ${resolve(opts.out)}`);
  }
  return report;
}
