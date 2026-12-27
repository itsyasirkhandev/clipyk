import { describe, expect, test } from "vite-plus/test";
import { parseMotionDsl } from "@clipyk/core";
import { filterMotionSceneSolo, rasterizeMotionPng } from "./motion-canvas";

const SAMPLE_MOTION = `canvas 320x180 duration=2 bg=#111111
rect id=bg x=0 y=0 w=320 h=180 fill=#222222
group id=hero x=160 y=90
  rect id=card x=-60 y=-30 w=120 h=60 fill=#3B82F6 r=8
  text "Hello Solo" id=title x=0 y=0 size=20 fill=#FFFFFF align=center
`;

describe("motion solo layer inspection", () => {
  test("parses element id attributes and isolates requested elements", () => {
    const parsed = parseMotionDsl(SAMPLE_MOTION);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const solo = filterMotionSceneSolo(parsed.scene, ["card"]);
    expect(solo.header.bg).toBe("transparent");
    expect(solo.elements).toHaveLength(1);
    expect(solo.elements[0]?.id).toBe("hero");
    expect(solo.elements[0]?.children).toHaveLength(1);
    expect(solo.elements[0]?.children[0]?.id).toBe("card");
  });

  test("throws helpful error listing available IDs when unknown solo id is requested", () => {
    const parsed = parseMotionDsl(SAMPLE_MOTION);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(() => filterMotionSceneSolo(parsed.scene, ["missing"])).toThrow(
      /Available ids: bg, card, hero, title/,
    );
  });

  test("rasterizes solo layer on alpha checkerboard PNG", () => {
    const parsed = parseMotionDsl(SAMPLE_MOTION);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const png = rasterizeMotionPng(parsed.scene, 0.5, undefined, {
      soloIds: ["card"],
      checkerboard: true,
    });
    expect(png.byteLength).toBeGreaterThan(100);
    // PNG magic header
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);
  });
});
