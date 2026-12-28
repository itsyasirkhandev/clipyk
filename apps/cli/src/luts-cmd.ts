import {
  LutInputSpaceSchema,
  importLutsToLibrary,
  loadLutLibrary,
  userLutDir,
  type LutInputSpace,
} from "@clipyk/core";
import type { Command } from "commander";

interface LutsListOptions {
  pack?: string;
  space?: LutInputSpace;
  tag?: string;
  json?: boolean;
  dir?: string;
}

function runLutsListCommand(opts: LutsListOptions): void {
  const dir = opts.dir ?? userLutDir();
  const lib = loadLutLibrary(dir);
  const packFilter = opts.pack?.toLowerCase();
  const tagFilter = opts.tag?.toLowerCase();

  const items = lib.items.filter((item) => {
    if (packFilter && item.pack.toLowerCase() !== packFilter) return false;
    if (opts.space && item.inputSpace !== opts.space) return false;
    if (tagFilter && !item.tags.some((t) => t.toLowerCase() === tagFilter)) return false;
    return true;
  });

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          dir,
          total: items.length,
          items: items.map(({ path: _path, ...rest }) => rest),
          issues: lib.issues,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (items.length === 0) {
    console.log(`No LUTs found in ${dir}. Import a .cube file, folder, or .zip with:`);
    console.log(`  ve luts import <path> --pack <name>`);
    return;
  }

  console.log(`LUTs in ${dir} (${items.length}):`);
  for (const item of items) {
    const tagStr = item.tags.length > 0 ? ` [${item.tags.join(", ")}]` : "";
    console.log(`  ${item.file} — ${item.title} (${item.inputSpace}, ${item.size}³)${tagStr}`);
  }
  if (lib.issues.length > 0) {
    console.log(`\nIssues (${lib.issues.length}):`);
    for (const issue of lib.issues) {
      console.log(`  ⚠ ${issue.file}: ${issue.message}`);
    }
  }
}

interface LutsImportOptions {
  pack?: string;
  analyze?: boolean;
  json?: boolean;
  dir?: string;
}

function runLutsImportCommand(source: string, opts: LutsImportOptions): void {
  const result = importLutsToLibrary(source, {
    destDir: opts.dir,
    pack: opts.pack,
    analyze: opts.analyze ?? true,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `▸ imported ${result.imported} LUT(s) into pack "${result.pack}" (${result.destDir})` +
      (result.skipped > 0 ? ` — ${result.skipped} skipped` : ""),
  );
  for (const issue of result.issues) {
    console.log(`  ⚠ ${issue.file}: ${issue.message}`);
  }
}

export function registerLutsCommands(program: Command): void {
  const luts = program
    .command("luts")
    .description("list and import .cube 3D LUT packs into ~/.clipyk/luts");

  luts
    .command("list")
    .description("list installed .cube LUTs with pack, color space, and auto-computed tags")
    .option("--pack <name>", "filter by pack folder name")
    .option("--space <space>", "filter by input color space: rec709 | log | utility | unknown")
    .option("--tag <tag>", "filter by color-profile tag (e.g. warm, teal-orange, skin-safe)")
    .option("--json", "print machine-readable JSON for AI agents", false)
    .action((opts) => {
      const space = opts.space !== undefined ? LutInputSpaceSchema.parse(opts.space) : undefined;
      runLutsListCommand({
        pack: opts.pack,
        space,
        tag: opts.tag,
        json: opts.json === true,
      });
    });

  luts
    .command("import")
    .description("import a .cube file, folder, or .zip pack into ~/.clipyk/luts with auto-tagging")
    .argument("<source>", "path to a .cube file, directory, or .zip archive")
    .option("--pack <name>", "destination pack subfolder name (defaults to source basename)")
    .option("--no-analyze", "skip color-profile auto-tagging for fastest import")
    .option("--json", "print machine-readable JSON summary", false)
    .action((source: string, opts) => {
      runLutsImportCommand(source, {
        pack: opts.pack,
        analyze: opts.analyze !== false,
        json: opts.json === true,
      });
    });
}
