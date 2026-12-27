import { afterEach, describe, expect, test } from "vite-plus/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildZipBuffer,
  packProjectBundle,
  parseZipBuffer,
  unpackProjectBundle,
} from "./project-bundle";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("project-bundle (PKZIP + pack/unpack)", () => {
  test("round-trips zip buffer with multiple entries", () => {
    const zip = buildZipBuffer([
      { name: "hello.txt", data: Buffer.from("hello clipyk", "utf8") },
      { name: "nested/data.json", data: Buffer.from('{"ok":true}', "utf8") },
    ]);
    const entries = parseZipBuffer(zip);
    expect(entries.map((e) => e.name)).toEqual(["hello.txt", "nested/data.json"]);
    expect(entries[0]?.data.toString("utf8")).toBe("hello clipyk");
    expect(entries[1]?.data.toString("utf8")).toBe('{"ok":true}');
  });

  test("packs workdir with pruning, omits unreferenced/temp files, and unpacks with SHA-256 verification", async () => {
    const workdir = await makeTempDir("clipyk-pack-src-");
    const outDir = await makeTempDir("clipyk-pack-dst-");
    const bundlePath = join(outDir, "project.clipyk");
    const unpackDir = join(outDir, "unpacked");

    await mkdir(join(workdir, "assets"), { recursive: true });
    await mkdir(join(workdir, "contact-sheets"), { recursive: true });

    await writeFile(
      join(workdir, "scenes.json"),
      JSON.stringify({ scenes: [{ id: "s1", img: "assets/used.png" }] }),
      "utf8",
    );
    await writeFile(join(workdir, "assets/used.png"), Buffer.from("PNG_DATA_USED"));
    await writeFile(join(workdir, "assets/unused.png"), Buffer.from("PNG_DATA_UNUSED"));
    await writeFile(join(workdir, "contact-sheets/sheet.png"), Buffer.from("SHEET_TEMP"));
    await writeFile(join(workdir, "input.mp4"), Buffer.from("FAKE_MP4_BYTES"));

    const packRes = await packProjectBundle(workdir, {
      outPath: bundlePath,
      prune: true,
      includeVideo: false,
    });

    expect(existsSync(bundlePath)).toBe(true);
    const includedPaths = packRes.packedFiles.map((f) => f.archivePath);
    expect(includedPaths).toContain("scenes.json");
    expect(includedPaths).toContain("assets/used.png");
    expect(includedPaths).not.toContain("assets/unused.png");
    expect(includedPaths).not.toContain("contact-sheets/sheet.png");
    expect(includedPaths).not.toContain("input.mp4");
    expect(packRes.prunedFiles.length).toBeGreaterThanOrEqual(3);

    const unpackRes = await unpackProjectBundle(bundlePath, unpackDir);
    expect(unpackRes.extractedFiles).toHaveLength(packRes.packedFiles.length);
    const restored = await readFile(join(unpackDir, "assets/used.png"), "utf8");
    expect(restored).toBe("PNG_DATA_USED");
  });

  test("supports dry-run without writing output file", async () => {
    const workdir = await makeTempDir("clipyk-dry-");
    const outPath = join(workdir, "dry.clipyk");
    await writeFile(join(workdir, "scenes.json"), '{"scenes":[]}', "utf8");

    const res = await packProjectBundle(workdir, { outPath: outPath, dryRun: true });
    expect(res.packedFiles.map((f) => f.archivePath)).toContain("scenes.json");
    expect(existsSync(outPath)).toBe(false);
  });

  test("rejects zip-slip traversal entries on unpack", async () => {
    const dir = await makeTempDir("clipyk-zipslip-");
    const badZip = join(dir, "evil.clipyk");
    const buf = buildZipBuffer([
      {
        name: "clipyk-bundle.manifest.json",
        data: Buffer.from(
          JSON.stringify({
            format: "clipyk-bundle",
            version: 1,
            createdAt: new Date().toISOString(),
            workdirName: "evil",
            includeVideo: false,
            prunedCount: 0,
            files: [],
          }),
        ),
      },
      { name: "../escape.txt", data: Buffer.from("nope") },
    ]);
    await writeFile(badZip, buf);

    await expect(unpackProjectBundle(badZip, join(dir, "out"))).rejects.toThrow(
      /Zip-slip path traversal/,
    );
  });
});
