import {
  PatchActionSchema,
  SHRINK_PRESETS,
  ShrinkCodecSchema,
  ShrinkContainerSchema,
} from "@clipyk/core";
import { z } from "zod/v4";

export function buildPatchSchemaDoc() {
  return {
    topic: "patch" as const,
    description:
      "Schema for atomic `ve patch <workdir> --actions edits.json` batches. Applies typed mutations in memory, writes updated project JSON atomically, and reports changes + semantic warnings.",
    actionTypes: [
      "addScene",
      "updateScene",
      "removeScene",
      "setTheme",
      "setCaptionTheme",
      "addSfx",
      "removeSfx",
      "addScreenFocus",
      "removeScreenFocus",
    ],
    schema: z.toJSONSchema(PatchActionSchema) as Record<string, unknown>,
    example: [
      {
        type: "addScene",
        scene: {
          id: "scene-hero",
          anchor: { startWord: 0, endWord: 6 },
          layout: "lower-card",
          component: "TitleCard",
          props: { title: "SHIP FASTER", emphasis: "95 fps" },
        },
      },
      { type: "setTheme", theme: { accent: "#38BDF8" } },
    ],
  };
}

export function buildMotionSchemaDoc() {
  return {
    topic: "motion" as const,
    description:
      "Declarative `.motion` DSL reference for `ve motion check|inspect|still|sheet|sound|render`. Supports `--solo <id[,id2]>` and `--checkerboard` for isolated alpha inspection.",
    elements: [
      {
        kind: "text",
        fields: "id, x, y, text, size, color, align, stagger, rise, lstart, ldur, from, to",
      },
      { kind: "rect", fields: "id, x, y, w, h, r, fill, stroke, sw, opacity, from, to" },
      { kind: "circle", fields: "id, x, y, r, fill, stroke, sw, opacity, from, to" },
      { kind: "ring", fields: "id, x, y, r, sw, color, progress, from, to" },
      { kind: "line", fields: "id, x1, y1, x2, y2, color, sw, progress, from, to" },
      { kind: "burst", fields: "id, x, y, count, radius, color, life, from" },
      { kind: "rays", fields: "id, x, y, count, inner, outer, color, from, to" },
      { kind: "group", fields: "id, x, y, scale, rot, opacity (wraps child elements)" },
      { kind: "repeat", fields: "id, n, dt (staggers child element copies)" },
    ],
    cliCommands: [
      "ve motion check <file.motion>",
      "ve motion inspect <file.motion>",
      "ve motion still <file.motion> <sec> [--solo id] [--checkerboard]",
      "ve motion sheet <file.motion> [--solo id] [--checkerboard]",
      "ve motion render <file.motion> [--alpha] [--solo id]",
    ],
  };
}

export function buildCustomGraphicsSchemaDoc() {
  return {
    topic: "custom-graphics" as const,
    description:
      "Programmatic TypeScript custom graphics API in `@clipyk/renderer` (npm: `@clipyk-cli/renderer`) for bespoke browserless motion graphics at 60-95+ fps on CPU.",
    primitives: [
      {
        name: "solveSpring / springValue",
        module: "@clipyk/renderer",
        usage:
          "Analytical 2nd-order damped spring physics (zero drift, deterministic at any time t).",
      },
      {
        name: "evaluateCamera2D / applyCameraTransform",
        module: "@clipyk/renderer",
        usage: "2D keyframed camera pan/zoom/rotation + handheld shake.",
      },
      {
        name: "renderFrameWithMotionBlur",
        module: "@clipyk/renderer",
        usage: "Linear-light subframe shutter motion blur.",
      },
      {
        name: "computeFrameLuminance / suggestAdaptiveScrim / extractMediaSignals",
        module: "@clipyk/renderer",
        usage:
          "Reactive Rec.709 mediaLuminance, mediaColor, audioGain envelope, and adaptive scrim contrast.",
      },
      {
        name: "trackPointsInVideo / trackPointsInGrayFrames",
        module: "@clipyk/renderer",
        usage: "Lightweight 2D NCC subpixel point tracker and rigid motion estimator.",
      },
      {
        name: "encodeFramesWithFfmpeg / runFfmpegFramePipe",
        module: "@clipyk/renderer",
        usage: "Raw RGBA pipe to FFmpeg (H.264 MP4 or transparent ProRes 4444 MOV).",
      },
      {
        name: "takumi-js + @napi-rs/canvas + @chenglou/pretext",
        module: "@clipyk/renderer",
        usage:
          "Declarative Rust JSX/Tailwind cards, Skia 2D canvas, and inline kinetic typography.",
      },
    ],
    workflow: [
      "1. Read .agents/skills/custom-video-graphics/SKILL.md and video-graphics-and-editing-taste/SKILL.md",
      "2. Author a deterministic renderFrame(frameIdx, ctx) script using @clipyk/renderer",
      "3. Inspect contact sheet + full-res stills (and --solo for overlays) before final MP4/ProRes render",
    ],
  };
}

export function buildShrinkSchemaDoc() {
  return {
    topic: "shrink" as const,
    description:
      "Deterministic video and GIF byte-cap shrinking via `ve shrink <input>` or `ve produce --shrink <preset|size>`. Uses iterative bitrate planning, GPU hardware acceleration with 2-pass CPU fallback, HDR tonemapping, metadata stripping, and stream-copy fast paths.",
    presets: Object.values(SHRINK_PRESETS).map((p) => ({
      id: p.id,
      label: p.label,
      targetBytes: p.targetBytes,
      mode: p.mode,
      hint: p.hint,
    })),
    codecs: ShrinkCodecSchema.options,
    containers: ShrinkContainerSchema.options,
    cliCommands: [
      "ve shrink <input> --target discord --json",
      "ve shrink <input> --target 10MB --codec h265 -o out-10mb.mp4",
      "ve shrink <input> --target 8MB --gif --dry-run --json",
      "ve produce <input> --shrink discord -o out.mp4",
    ],
  };
}
