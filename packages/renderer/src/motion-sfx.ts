import { createSeededRandom, type MotionSfxCue, type MotionSfxKind } from "@clipyk/core";

const DEFAULT_SAMPLE_RATE = 48_000;

interface SynthContext {
  readonly buf: Float32Array;
  readonly sr: number;
  readonly durationSec: number;
  readonly noise: () => number;
}

function addSample(buf: Float32Array, index: number, value: number): void {
  if (index >= 0 && index < buf.length) {
    buf[index] = (buf[index] ?? 0) + value;
  }
}

function semitoneScale(stepSemitones: number, idx: number): number {
  return stepSemitones === 0 ? 1 : Math.pow(2, (stepSemitones * idx) / 12);
}

function renderCueWindow(
  buf: Float32Array,
  at: number,
  len: number,
  sr: number,
  sample: (i: number, t: number, u: number) => number,
): void {
  const startIdx = Math.floor(at * sr);
  const count = Math.max(1, Math.floor(len * sr));
  const denom = Math.max(1, count - 1);
  for (let i = 0; i < count; i += 1) {
    addSample(buf, startIdx + i, sample(i, i / sr, i / denom));
  }
}

function synthTickWindow(
  buf: Float32Array,
  at: number,
  len: number,
  gain: number,
  sr: number,
  freq = 1900,
): void {
  renderCueWindow(
    buf,
    at,
    len,
    sr,
    (_i, t) => Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 160) * 0.45 * gain,
  );
}

const SFX_SYNTHS: Readonly<Record<MotionSfxKind, (ctx: SynthContext, cue: MotionSfxCue) => void>> =
  {
    boom: ({ buf, sr, noise }, cue) => {
      const startFreq = cue.freq ?? 62;
      let phase = 0;
      renderCueWindow(buf, cue.at, cue.len ?? 1.4, sr, (_i, t) => {
        phase += (2 * Math.PI * (startFreq * Math.exp(-t * 2.2) + 28)) / sr;
        const click = t < 0.012 ? noise() * (1 - t / 0.012) * 0.45 : 0;
        return (Math.sin(phase) * Math.exp(-t * 3.1) + click) * 0.85 * cue.gain;
      });
    },
    hit: ({ buf, sr, noise }, cue) => {
      let phase = 0;
      renderCueWindow(buf, cue.at, cue.len ?? 0.35, sr, (_i, t) => {
        phase += (2 * Math.PI * (140 * Math.exp(-t * 16) + 45)) / sr;
        return (
          (Math.sin(phase) * Math.exp(-t * 12) + noise() * Math.exp(-t * 20) * 0.5) *
          0.75 *
          cue.gain
        );
      });
    },
    tick: ({ buf, sr }, cue) =>
      synthTickWindow(buf, cue.at, cue.len ?? 0.03, cue.gain, sr, cue.freq ?? 1900),
    pluck: ({ buf, sr }, cue) => {
      const freq = cue.freq ?? 880;
      renderCueWindow(buf, cue.at, cue.len ?? 0.9, sr, (_i, t) => {
        const wave =
          Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.25;
        return wave * Math.exp(-t * 5.2) * 0.5 * cue.gain;
      });
    },
    whoosh: ({ buf, sr, noise }, cue) => {
      const reverse = (cue.freq ?? 1) < 0;
      let lp = 0;
      renderCueWindow(buf, cue.at, cue.len ?? 0.6, sr, (_i, _t, rawU) => {
        const u = reverse ? 1 - rawU : rawU;
        const env = Math.sin(Math.PI * rawU) * Math.sin(Math.PI * rawU);
        lp += (0.04 + 0.35 * u) * (noise() - lp);
        return lp * env * 1.1 * cue.gain;
      });
    },
    rise: ({ buf, sr, noise }, cue) => {
      const startFreq = cue.freq ?? 120;
      let phase = 0;
      renderCueWindow(buf, cue.at, cue.len ?? 1.2, sr, (_i, _t, u) => {
        phase += (2 * Math.PI * startFreq * Math.pow(8, u)) / sr;
        const env = u * u * (1 - Math.pow(Math.max(0, (u - 0.92) / 0.08), 2));
        return (Math.sin(phase) * 0.4 + noise() * 0.22 * u) * env * cue.gain;
      });
    },
    typing: ({ buf, sr, durationSec }, cue) => {
      const step = Math.max(0.02, cue.len ?? 0.055);
      const end = cue.to ?? Math.min(durationSec, cue.at + 1.0);
      const baseFreq = cue.freq ?? 1900;
      const semitones = cue.step ?? 0;
      let idx = 0;
      for (let t = cue.at; t <= end; t += step) {
        synthTickWindow(
          buf,
          t,
          0.025,
          cue.gain * 0.65,
          sr,
          baseFreq * semitoneScale(semitones, idx),
        );
        idx += 1;
      }
    },
    bed: ({ buf, sr, durationSec }, cue) => {
      const freq = cue.freq ?? 55;
      const len = Math.max(0.01, (cue.to ?? durationSec) - cue.at);
      const count = Math.max(1, Math.floor(len * sr));
      const fadeSamples = Math.min(Math.floor(0.4 * sr), Math.floor(count / 2));
      renderCueWindow(buf, cue.at, len, sr, (i, t) => {
        let env = 1;
        if (fadeSamples > 0 && i < fadeSamples) env = i / fadeSamples;
        else if (fadeSamples > 0 && i > count - fadeSamples) env = (count - i) / fadeSamples;
        const wave =
          Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.35;
        return wave * env * 0.2 * cue.gain;
      });
    },
    detent: ({ buf, sr, durationSec }, cue) => {
      const interval = Math.max(0.02, cue.len ?? 0.055);
      const end = cue.to ?? Math.min(durationSec, cue.at + 0.45);
      const baseFreq = cue.freq ?? 1250;
      const semitones = cue.step ?? 0;
      let idx = 0;
      for (let t = cue.at; t <= end + 1e-6; t += interval) {
        const freq = baseFreq * semitoneScale(semitones, idx);
        renderCueWindow(buf, t, 0.032, sr, (_i, localT) => {
          const body = Math.sin(2 * Math.PI * freq * localT) * Math.exp(-localT * 95) * 0.5;
          const overtone =
            Math.sin(2 * Math.PI * freq * 2 * localT) * Math.exp(-localT * 145) * 0.22;
          return (body + overtone) * cue.gain;
        });
        idx += 1;
      }
    },
    ladder: ({ buf, sr, durationSec }, cue) => {
      const interval = Math.max(0.04, cue.len ?? 0.22);
      const end = cue.to ?? Math.min(durationSec, cue.at + 0.6);
      const baseFreq = cue.freq ?? 660;
      const semitones = cue.step ?? 2;
      let idx = 0;
      for (let t = cue.at; t <= end + 1e-6; t += interval) {
        const freq = baseFreq * semitoneScale(semitones, idx);
        renderCueWindow(buf, t, 0.26, sr, (_i, localT) => {
          const attack = 1 - Math.exp(-localT * 240);
          const wave =
            Math.sin(2 * Math.PI * freq * localT) * 0.65 +
            Math.sin(2 * Math.PI * freq * 2 * localT) * 0.2;
          return wave * attack * Math.exp(-localT * 14) * 0.55 * cue.gain;
        });
        idx += 1;
      }
    },
    tear: ({ buf, sr, noise }, cue) => {
      const len = Math.max(0.05, cue.len ?? 0.32);
      let lp = 0;
      let hpPrev = 0;
      renderCueWindow(buf, cue.at, len, sr, (_i, t, u) => {
        const raw = noise();
        lp += 0.38 * (raw - lp);
        const bp = lp - hpPrev;
        hpPrev += 0.14 * (lp - hpPrev);
        const flutter = 0.65 + 0.35 * Math.sin(2 * Math.PI * 28 * t);
        const env = Math.min(1, u / 0.08) * Math.min(1, (1 - u) / 0.25);
        return bp * flutter * env * 1.25 * cue.gain;
      });
    },
    bubble: ({ buf, sr }, cue) => {
      const baseFreq = cue.freq ?? 360;
      const len = Math.max(0.04, cue.len ?? 0.18);
      let phase = 0;
      renderCueWindow(buf, cue.at, len, sr, (_i, t, u) => {
        const freq = baseFreq * (1 + 1.15 * u);
        phase += (2 * Math.PI * freq) / sr;
        const attack = 1 - Math.exp(-t * 220);
        return Math.sin(phase) * attack * Math.exp(-t * 16) * 0.6 * cue.gain;
      });
    },
  };

export function synthesizeMotionSfx(
  cues: readonly MotionSfxCue[],
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Float32Array {
  const out = new Float32Array(Math.max(1, Math.ceil(durationSec * sampleRate)));
  const rawRand = createSeededRandom(20261219);
  const ctx: SynthContext = {
    buf: out,
    sr: sampleRate,
    durationSec,
    noise: () => rawRand() * 2 - 1,
  };

  for (const cue of cues) {
    SFX_SYNTHS[cue.kind](ctx, cue);
  }

  let peak = 0;
  for (let i = 0; i < out.length; i += 1) {
    const abs = Math.abs(out[i] ?? 0);
    if (abs > peak) peak = abs;
  }
  if (peak > 0.95) {
    const scale = 0.95 / peak;
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (out[i] ?? 0) * scale;
    }
  }
  return out;
}

export function encodeMonoWav16(samples: Float32Array, sampleRate = DEFAULT_SAMPLE_RATE): Buffer {
  const numBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + numBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + numBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(numBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}
