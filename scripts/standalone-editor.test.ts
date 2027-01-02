import { describe, expect, test } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildHostedEditorUrl,
  decodeHostedPlanPayload,
  DEFAULT_HOSTED_EDITOR_URL,
  encodeHostedPlanPayload,
  type HostedPlanPayload,
} from "./standalone-plan-codec";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function makeSampleRenderProps(videoFileName = "recording-1080p.mp4") {
  return {
    videoFileName,
    spans: [
      { srcIn: 0, srcOut: 12.5, outIn: 0, outOut: 12.5 },
      { srcIn: 14.0, srcOut: 28.0, outIn: 12.5, outOut: 26.5 },
    ],
    captionLines: [
      {
        start: 0.2,
        end: 2.1,
        words: [
          { text: "Hello", start: 0.2, end: 0.8 },
          { text: "clipyk", start: 0.9, end: 2.1 },
        ],
      },
    ],
    sceneCues: [
      {
        id: "scene_1",
        startSec: 1.0,
        endSec: 4.5,
        layout: "split-left",
        component: "TitleCard",
        props: { title: "Demo Title" },
      },
    ],
    baseSceneCues: [],
    settings: { width: 1920, height: 1080, fps: 30 },
    outputDurationSec: 26.5,
    zoomPlan: [{ startSec: 2.0, endSec: 5.0, scale: 1.15 }],
    sourceTextRegions: [],
  };
}

describe("standalone-plan-codec", () => {
  test("round-trips a hosted plan payload through deflate-raw base64url", () => {
    const payload: HostedPlanPayload = {
      v: 1,
      workdirName: "demo-take",
      renderProps: makeSampleRenderProps(),
      overrides: { cuts: [{ start: 12.5, end: 14.0 }], zoomRegions: [] },
      feedback: [{ id: "fb_1", status: "open", text: "Tighten cut" }],
      cleanup: [{ start: 12.5, end: 14.0, reason: "silence" }],
      expectedVideoName: "recording-1080p.mp4",
      expectedDurationSec: 28.0,
      videoUrl: "https://cdn.example.com/demo-1080p.mp4",
    };

    const encoded = encodeHostedPlanPayload(payload);
    expect(encoded).not.toMatch(/[+/=]/);

    const decoded = decodeHostedPlanPayload(encoded);
    expect(decoded).toEqual(payload);

    const built = buildHostedEditorUrl(payload);
    expect(built.url.startsWith(`${DEFAULT_HOSTED_EDITOR_URL}#p=`)).toBe(true);
    expect(built.exceedsRecommendedLimit).toBe(false);
    expect(built.hashBytes).toBeLessThan(2048);
  });

  test("rejects malformed hosted plan payloads", () => {
    expect(() => decodeHostedPlanPayload("not-valid-deflate")).toThrow(/./);
  });
});

describe("build-standalone-editor CLI", () => {
  test("builds --hosted-url with compressed #p= hash and --video-url", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-standalone-test-"));
    try {
      writeFileSync(join(dir, "render-props.json"), JSON.stringify(makeSampleRenderProps()));
      const stdout = execFileSync(
        process.execPath,
        [
          join(REPO_ROOT, "scripts/build-standalone-editor.ts"),
          "--workdir",
          dir,
          "--video-url",
          "https://cdn.example.com/fullhd.mp4",
          "--hosted-url",
          "--hosted-base",
          "https://example.test/editor.html",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      ).trim();

      expect(stdout.startsWith("https://example.test/editor.html#p=")).toBe(true);
      const encoded = stdout.slice("https://example.test/editor.html#p=".length);
      const decoded = decodeHostedPlanPayload(encoded);
      expect(decoded.videoUrl).toBe("https://cdn.example.com/fullhd.mp4");
      expect(decoded.renderProps.videoFileName).toBe("https://cdn.example.com/fullhd.mp4");
      expect(decoded.expectedVideoName).toBe("recording-1080p.mp4");
      expect(decoded.expectedDurationSec).toBe(28.0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("builds standalone HTML without video under 12 MB with expectedVideoName and unified bridge", () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-standalone-html-"));
    try {
      const workdir = join(dir, "my-take");
      execFileSync("mkdir", ["-p", workdir]);
      writeFileSync(join(workdir, "render-props.json"), JSON.stringify(makeSampleRenderProps()));
      const outHtml = join(dir, "standalone.html");

      execFileSync(
        process.execPath,
        [
          join(REPO_ROOT, "scripts/build-standalone-editor.ts"),
          "--no-build",
          "--workdir",
          workdir,
          "-o",
          outHtml,
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );

      const html = readFileSync(outHtml, "utf8");
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(12 * 1024 * 1024);
      expect(html).toContain('"expectedVideoName":"recording-1080p.mp4"');
      expect(html).toContain('"expectedDurationSec":28');
      expect(html).toContain("window.__clipykStandaloneBridge");
      expect(html).not.toContain("#clipyk-local-stream-bar");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
