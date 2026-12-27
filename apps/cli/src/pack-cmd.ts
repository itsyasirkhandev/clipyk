import { packProjectBundle, unpackProjectBundle } from "@clipyk/core";

export interface RunPackCommandOptions {
  readonly out?: string;
  readonly prune?: boolean;
  readonly includeVideo?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
}

export async function runPackCommand(workdir: string, opts: RunPackCommandOptions = {}) {
  const result = await packProjectBundle(workdir, {
    outPath: opts.out,
    prune: opts.prune ?? true,
    includeVideo: opts.includeVideo ?? false,
    dryRun: opts.dryRun ?? false,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const packedKb = (result.totalPackedBytes / 1024).toFixed(1);
    const prunedKb = (result.prunedBytes / 1024).toFixed(1);
    console.log(
      `${result.dryRun ? "[dry-run] " : ""}✓ packed ${result.packedFiles.length} file(s) (${packedKb} KB) → ${result.bundlePath}`,
    );
    if (result.prunedFiles.length > 0) {
      console.log(
        `  pruned ${result.prunedFiles.length} unreferenced/temp file(s) (${prunedKb} KB excluded)`,
      );
    }
  }
  return result;
}

export async function runUnpackCommand(
  bundlePath: string,
  opts: { out?: string; json?: boolean } = {},
) {
  const targetDir = opts.out ?? bundlePath.replace(/\.clipyk$/i, "") + "-unpacked";
  const result = await unpackProjectBundle(bundlePath, targetDir);

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    console.log(
      `✓ unpacked ${result.extractedFiles.length} verified file(s) → ${result.targetDir}`,
    );
  }
  return result;
}
