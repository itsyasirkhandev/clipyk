import { describe, expect, it } from "vite-plus/test";
import { audioMasterFilter, loudnormArgs } from "./ingest";
import { AUDIO_ENHANCE_PRESETS, AudioEnhancePresetSchema } from "./schema";

describe("audioMasterFilter", () => {
  it("supports off, clean, studio, and speech-enhance presets", () => {
    expect(AUDIO_ENHANCE_PRESETS).toContain("speech-enhance");
    expect(AudioEnhancePresetSchema.safeParse("speech-enhance").success).toBe(true);

    expect(audioMasterFilter("off")).toBe("loudnorm=I=-16:TP=-1.5:LRA=11");
    expect(audioMasterFilter("clean")).toBe(
      "highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11",
    );
    expect(audioMasterFilter("studio")).toBe(
      "highpass=f=80,afftdn=nf=-25,deesser,treble=g=2:f=3000,loudnorm=I=-16:TP=-1.5:LRA=11",
    );

    const speech = audioMasterFilter("speech-enhance");
    expect(speech).toContain("highpass=f=80:poles=2");
    expect(speech).toContain("afftdn=nr=20:nf=-28:tn=1");
    expect(speech).toContain("afftdn=nr=10:nf=-32:tn=1");
    expect(speech).toContain("agate=");
    expect(speech).toContain("deesser=");
    expect(speech).toContain("acompressor=");
    expect(speech.endsWith("loudnorm=I=-16:TP=-1.5:LRA=11")).toBe(true);
  });

  it("loudnormArgs passes speech-enhance filter graph and 48 kHz AAC output", () => {
    const args = loudnormArgs("in.mp4", "out.mp4", { enhance: "speech-enhance" });
    expect(args).toContain("-af");
    expect(args).toContain(audioMasterFilter("speech-enhance"));
    expect(args).toContain("48000");
    expect(args[args.length - 1]).toBe("out.mp4");
  });
});
