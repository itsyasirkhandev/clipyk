import { describe, expect, test } from "vite-plus/test";
import { emptyOverrideDoc } from "./overrides-doc-schema";
import { applyPatchActions, PatchActionListSchema, type PatchWorkdirState } from "./patch-actions";
import { SceneSchema } from "./scene-schema";

function makeBaseState(): PatchWorkdirState {
  return {
    scenes: [
      SceneSchema.parse({
        id: "scene-1",
        component: "StatCard",
        layout: "blurred-behind",
        anchor: { startWord: 0, endWord: 10 },
        props: { value: "42%", label: "Faster", sub: "End-to-end" },
      }),
    ],
    overrides: emptyOverrideDoc(),
    sfxPlacements: [],
    screenPlan: { focus: [], redactions: [] },
    transcriptWords: Array.from({ length: 40 }, (_, i) => ({
      start: i * 0.4,
      end: i * 0.4 + 0.35,
    })),
  };
}

describe("applyPatchActions", () => {
  test("applies multi-action batch atomically and reports changes", () => {
    const actions = PatchActionListSchema.parse([
      {
        type: "addScene",
        scene: {
          id: "scene-2",
          component: "RuleCard",
          layout: "lower-third",
          anchor: { startWord: 15, endWord: 25 },
          props: { kicker: "NEW", text: "Atomic patches" },
        },
      },
      {
        type: "updateScene",
        sceneId: "scene-1",
        props: { value: "99%" },
      },
      {
        type: "setTheme",
        theme: { accent: "#22D3EE" },
      },
      {
        type: "setCaptionTheme",
        captionTheme: "minimal",
      },
      {
        type: "addSfx",
        placement: { soundId: "whoosh-soft", word: 15, sceneId: "scene-2", gain: 0.8 },
      },
      {
        type: "addScreenFocus",
        focus: {
          id: "focus-1",
          srcStart: 2,
          srcEnd: 5,
          rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
        },
      },
    ]);

    const res = applyPatchActions(makeBaseState(), actions);
    expect(res.changes).toHaveLength(6);
    expect(res.dirtyFiles).toEqual({
      scenes: true,
      overrides: true,
      sfx: true,
      screenPlan: true,
    });
    expect(res.state.scenes).toHaveLength(2);
    expect(res.state.scenes[0]?.props).toMatchObject({ value: "99%", label: "Faster" });
    expect(res.state.overrides.theme?.accent).toBe("#22D3EE");
    expect(res.state.overrides.captionTheme).toBe("minimal");
    expect(res.state.sfxPlacements).toHaveLength(1);
    expect(res.state.screenPlan.focus).toHaveLength(1);
    expect(res.warnings).toHaveLength(0);
  });

  test("removes scenes, sfx, and screen focus cues", () => {
    const initial: PatchWorkdirState = {
      ...makeBaseState(),
      sfxPlacements: [{ soundId: "pop", word: 4 }],
      screenPlan: {
        focus: [
          {
            id: "f1",
            srcStart: 1,
            srcEnd: 3,
            rect: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 },
            kind: "zoom+highlight",
            zoomScale: 1.6,
            highlightStyle: "spotlight",
            color: "#FACC15",
            easeSec: 0.35,
          },
        ],
        redactions: [],
      },
    };
    const res = applyPatchActions(initial, [
      { type: "removeScene", sceneId: "scene-1" },
      { type: "removeSfx", soundId: "pop", word: 4 },
      { type: "removeScreenFocus", id: "f1" },
    ]);
    expect(res.state.scenes).toHaveLength(0);
    expect(res.state.sfxPlacements).toHaveLength(0);
    expect(res.state.screenPlan.focus).toHaveLength(0);
  });

  test("rolls back atomically without mutating initial state when a later action fails", () => {
    const initial = makeBaseState();
    expect(() =>
      applyPatchActions(initial, [
        { type: "setTheme", theme: { accent: "#FF0000" } },
        { type: "removeScene", sceneId: "does-not-exist" },
      ]),
    ).toThrow(/not found/);
    expect(initial.overrides.theme.accent).toBeUndefined();
    expect(initial.scenes).toHaveLength(1);
  });

  test("emits semantic warnings for overlap, out-of-bounds, short list, and clustered SFX", () => {
    const res = applyPatchActions(makeBaseState(), [
      {
        type: "addScene",
        scene: {
          id: "scene-overlap",
          component: "BulletList",
          layout: "graphic-only",
          anchor: { startWord: 8, endWord: 10 },
          props: {
            title: "Checklist",
            items: ["One", "Two", "Three", "Four", "Five"],
          },
        },
      },
      {
        type: "addScene",
        scene: {
          id: "scene-oob",
          component: "TitleCard",
          layout: "graphic-only",
          anchor: { startWord: 35, endWord: 50 },
          props: { title: "Past end" },
        },
      },
      {
        type: "addSfx",
        placement: { soundId: "pop", word: 10 },
      },
      {
        type: "addSfx",
        placement: { soundId: "whoosh", word: 10 },
      },
    ]);

    const codes = new Set(res.warnings.map((w) => w.code));
    expect(codes.has("SCENE_OVERLAP")).toBe(true);
    expect(codes.has("SCENE_OUT_OF_BOUNDS")).toBe(true);
    expect(codes.has("SCENE_TOO_SHORT_FOR_ITEMS")).toBe(true);
    expect(codes.has("DUPLICATE_SFX_CLUSTER")).toBe(true);
  });
});

describe("setColorGrade patch action", () => {
  test("applies single LUT, stacked multi-LUT layers, and off state atomically", () => {
    const base = makeBaseState();
    const stacked = applyPatchActions(base, [
      {
        type: "setColorGrade",
        colorGrade: {
          layers: [
            { lut: "iwltbap/Utilities/9997.cube", intensity: 1 },
            { lut: "iwltbap/Rec.709/8850 - Rec709.cube", intensity: 0.6 },
          ],
          exposure: 0.1,
        },
      },
    ]);
    expect(stacked.dirtyFiles.overrides).toBe(true);
    expect(stacked.state.overrides.colorGrade).toEqual({
      layers: [
        { lut: "iwltbap/Utilities/9997.cube", intensity: 1 },
        { lut: "iwltbap/Rec.709/8850 - Rec709.cube", intensity: 0.6 },
      ],
      exposure: 0.1,
    });
    const turnedOff = applyPatchActions(stacked.state, [
      { type: "setColorGrade", colorGrade: false },
    ]);
    expect(turnedOff.state.overrides.colorGrade).toBe(false);
  });
});
