import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  ColorGradeSchema,
  DEFAULT_BAKE_LUT_SIZE,
  bakeCube,
  parseCubeHeader,
  parseCubeLut,
  resolveGradeToLook,
} from "../src/color-grade";
import { analyzeCubeLut, lutToSvgFilterSpec } from "../src/color-grade-analysis";
import {
  importLutsToLibrary,
  inferLutInputSpace,
  isSafeLutRef,
  loadLutLibrary,
  resolveLutFilePath,
} from "../src/lut-library";

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeStoredZip(entries: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const dataBuf = Buffer.from(e.content, "utf8");
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("lut-library pack discovery, safety, and zip import", () => {
  it("validates safe relative LUT references and blocks traversal", () => {
    expect(isSafeLutRef("cinema.cube")).toBe(true);
    expect(isSafeLutRef("iwltbap/Rec.709/8850 - Rec709.cube")).toBe(true);
    expect(isSafeLutRef("../escape.cube")).toBe(false);
    expect(isSafeLutRef("pack/../escape.cube")).toBe(false);
    expect(isSafeLutRef("/abs/path.cube")).toBe(false);
    expect(isSafeLutRef("pack\\win.cube")).toBe(false);
    expect(isSafeLutRef("not-a-lut.txt")).toBe(false);

    const root = makeTempDir("clipyk-lut-safe-");
    expect(resolveLutFilePath(root, "pack/look.cube")).toBe(join(root, "pack", "look.cube"));
    expect(resolveLutFilePath(root, "../outside.cube")).toBeNull();
  });

  it("infers input color space from relative path and TITLE", () => {
    expect(inferLutInputSpace("iwltbap/Rec.709/8850.cube")).toBe("rec709");
    expect(inferLutInputSpace("iwltbap/LOG/8850.cube")).toBe("log");
    expect(inferLutInputSpace("iwltbap/Utilities/9997.cube", "Utility LOG to Rec.709")).toBe(
      "utility",
    );
    expect(inferLutInputSpace("custom/my-look.cube")).toBe("unknown");
  });

  it("scans nested packs via fast header-only read and ignores __MACOSX junk", () => {
    const dir = makeTempDir("clipyk-lut-scan-");
    mkdirSync(join(dir, "packA", "Rec.709"), { recursive: true });
    mkdirSync(join(dir, "__MACOSX", "packA"), { recursive: true });

    const cube = bakeCube({ intensity: 1, size: 3 });
    writeFileSync(join(dir, "flat.cube"), cube, "utf8");
    writeFileSync(
      join(dir, "packA", "Rec.709", "8850 - Rec709.cube"),
      cube.replace('TITLE "clipyk"', 'TITLE "IWLTBAP 8850 (Rec.709)"'),
      "utf8",
    );
    writeFileSync(join(dir, "packA", "Rec.709", "._8850 - Rec709.cube"), "junk binary", "utf8");
    writeFileSync(join(dir, "__MACOSX", "packA", "._ghost.cube"), "junk", "utf8");
    writeFileSync(join(dir, "bad1d.cube"), "LUT_1D_SIZE 16\n0 0 0\n", "utf8");

    const lib = loadLutLibrary(dir);
    expect(lib.items).toHaveLength(2);
    expect(lib.issues).toHaveLength(1);
    expect(lib.issues[0]?.file).toBe("bad1d.cube");

    const nested = lib.items.find((i) => i.file === "packA/Rec.709/8850 - Rec709.cube");
    expect(nested).toBeDefined();
    expect(nested?.pack).toBe("packA");
    expect(nested?.inputSpace).toBe("rec709");
    expect(nested?.size).toBe(3);
    expect(nested?.title).toBe("IWLTBAP 8850 (Rec.709)");
  });

  it("imports a .zip pack, strips __MACOSX, auto-tags LUTs, and writes luts.json", () => {
    const src = makeTempDir("clipyk-lut-src-");
    const dest = makeTempDir("clipyk-lut-dest-");
    mkdirSync(join(src, "LUTs", "Rec.709"), { recursive: true });
    mkdirSync(join(src, "__MACOSX", "LUTs", "Rec.709"), { recursive: true });

    const monoCube = bakeCube({
      params: {
        temperature: 0,
        tint: 0,
        exposure: 0,
        contrast: 1,
        lift: 0.08,
        saturation: 0,
        shadowTint: [0, 0, 0],
        highlightTint: [0, 0, 0],
        defaultIntensity: 1,
      },
      intensity: 1,
      size: 5,
    });
    const zipPath = join(src, "pack.zip");
    writeFileSync(
      zipPath,
      makeStoredZip([
        { name: "LUTs/Rec.709/noir - Rec709.cube", content: monoCube },
        { name: "__MACOSX/LUTs/Rec.709/._noir - Rec709.cube", content: "junk" },
      ]),
    );

    const res = importLutsToLibrary(zipPath, { destDir: dest, pack: "cinema" });
    expect(res.imported).toBe(1);
    expect(res.skipped).toBe(0);
    expect(res.issues).toEqual([]);
    expect(existsSync(res.manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(res.manifestPath, "utf8")) as Record<
      string,
      { inputSpace?: string; tags?: string[] }
    >;
    const entry = manifest["Rec.709/noir - Rec709.cube"];
    expect(entry?.inputSpace).toBe("rec709");
    expect(entry?.tags).toContain("monochrome");
    expect(entry?.tags).toContain("lifted-blacks");

    const loaded = loadLutLibrary(dest);
    expect(loaded.items).toHaveLength(1);
    expect(loaded.items[0]?.tags).toContain("monochrome");
  });
});

describe("multi-LUT stacking, 33pt bake cap, and SVG preview fitter", () => {
  it("validates stacked layers in ColorGradeSchema and rejects mixed sources", () => {
    const valid = ColorGradeSchema.parse({
      layers: [
        { lut: "iwltbap/Utilities/9997.cube", intensity: 1 },
        { lut: "iwltbap/Rec.709/8850 - Rec709.cube", intensity: 0.6 },
      ],
      exposure: 0.1,
    });
    const resolved = resolveGradeToLook(valid);
    expect(resolved.kind).toBe("lut");
    if (resolved.kind !== "lut") throw new Error("expected lut grade");
    expect(resolved.layers).toHaveLength(2);
    expect(resolved.layers[1]?.intensity).toBe(0.6);

    expect(
      ColorGradeSchema.safeParse({
        lut: "a.cube",
        layers: [{ lut: "b.cube" }],
      }).success,
    ).toBe(false);
    expect(
      ColorGradeSchema.safeParse({
        layers: [{ lut: "a.cube" }, { lut: "b.cube" }, { lut: "c.cube" }, { lut: "d.cube" }],
      }).success,
    ).toBe(false);
  });

  it("caps default bakeCube lattice at 33pt and composes stacked LUTs into one .cube", () => {
    const warmLut = parseCubeLut(
      bakeCube({
        params: {
          temperature: 40,
          tint: 0,
          exposure: 0,
          contrast: 1,
          lift: 0,
          saturation: 1,
          shadowTint: [0, 0, 0],
          highlightTint: [0, 0, 0],
          defaultIntensity: 1,
        },
        intensity: 1,
        size: 5,
      }),
    );
    const fadeLut = parseCubeLut(
      bakeCube({
        params: {
          temperature: 0,
          tint: 0,
          exposure: 0,
          contrast: 1,
          lift: 0.08,
          saturation: 1,
          shadowTint: [0, 0, 0],
          highlightTint: [0, 0, 0],
          defaultIntensity: 1,
        },
        intensity: 1,
        size: 5,
      }),
    );

    const baked = bakeCube({
      bases: [
        { lut: warmLut, intensity: 1 },
        { lut: fadeLut, intensity: 0.5 },
      ],
      intensity: 1,
    });
    const header = parseCubeHeader(baked);
    expect(header.size).toBe(5);
    expect(DEFAULT_BAKE_LUT_SIZE).toBe(33);

    const parsed = parseCubeLut(baked);
    const profile = analyzeCubeLut(parsed);
    expect(profile.blackFloor).toBeGreaterThan(0.03);
    expect(profile.warmthBias).toBeGreaterThan(0.02);

    const svgSpec = lutToSvgFilterSpec({
      bases: [
        { lut: warmLut, intensity: 1 },
        { lut: fadeLut, intensity: 0.5 },
      ],
      intensity: 1,
    });
    expect(svgSpec.tableR).toHaveLength(33);
    expect(svgSpec.colorMatrix).toHaveLength(20);
    expect(svgSpec.colorMatrix.every(Number.isFinite)).toBe(true);
  });
});
