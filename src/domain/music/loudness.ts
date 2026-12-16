import { isFiniteNumber, isRecord } from "../../lib/type-guard";

/**
 * Integrated loudness measurement (ITU-R BS.1770), for volume
 * normalization. Mirrors the native version: gated integrated
 * loudness of the loop region when the track has one, else of
 * the whole track, plus the sample peak.
 */
export type Loudness = {
  lufs: number;
  peakDbfs: number;
};

const TARGET_LUFS = -18;

export const Loudness = {
  parse(input: string): Loudness | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      return undefined;
    }
    if (!isRecord(parsed)) {
      return undefined;
    }
    const { lufs, peakDbfs } = parsed;
    if (!isFiniteNumber(lufs) || !isFiniteNumber(peakDbfs)) {
      return undefined;
    }
    return { lufs, peakDbfs };
  },

  measure(
    channels: Float32Array[],
    sampleRate: number,
    loop?: { start: number; end: number },
  ): Loudness | undefined {
    const frames = channels[0]?.length ?? 0;
    if (frames === 0 || sampleRate <= 0) {
      return undefined;
    }

    let peak = 0;
    for (const channel of channels) {
      for (const sample of channel) {
        peak = Math.max(peak, Math.abs(sample));
      }
    }

    let lufs = Number.NEGATIVE_INFINITY;
    if (loop && loop.end > loop.start) {
      const from = Math.max(0, Math.floor(loop.start * sampleRate));
      const to = Math.min(frames, Math.floor(loop.end * sampleRate));
      if (to > from) {
        const loopMeter = new Meter(channels.length, sampleRate);
        loopMeter.feed(channels, from, to);
        lufs = loopMeter.integrated();
      }
    }
    if (!Number.isFinite(lufs)) {
      const whole = new Meter(channels.length, sampleRate);
      whole.feed(channels, 0, frames);
      lufs = whole.integrated();
    }

    if (!Number.isFinite(lufs)) {
      return undefined;
    }
    return { lufs, peakDbfs: 20 * Math.log10(peak) };
  },

  /** The gain multiplier that brings the track to the target
   * loudness, capped so its sample peak stays at or below
   * -1 dBFS. */
  normalizationGain(loudness: Loudness): number {
    const gainDb = Math.min(TARGET_LUFS - loudness.lufs, -1 - loudness.peakDbfs);
    return 10 ** (gainDb / 20);
  },
};

/** K-weighting filters plus 400 ms block energies for one stream. */
class Meter {
  #channels: number;
  #blockFrames: number;
  #hopFrames: number;
  #hopEnergies: number[] = [];
  #shelf: Biquad;
  #highpass: Biquad;

  constructor(channels: number, sampleRate: number) {
    this.#channels = channels;
    this.#blockFrames = Math.floor((sampleRate * 400) / 1000);
    this.#hopFrames = Math.floor((sampleRate * 100) / 1000);
    this.#shelf = Biquad.highShelf(sampleRate);
    this.#highpass = Biquad.highpass(sampleRate);
  }

  feed(channels: Float32Array[], from: number, to: number) {
    // Channels filter independently and their energies add, so
    // each channel runs in one tight loop and accumulates into
    // the shared hop energies.
    const hops = Math.floor((to - from) / this.#hopFrames);
    while (this.#hopEnergies.length < hops) {
      this.#hopEnergies.push(0);
    }
    for (let channel = 0; channel < this.#channels; channel++) {
      const data = channels[channel]!;
      const shelf = this.#shelf.fresh();
      const highpass = this.#highpass.fresh();
      let hop = 0;
      let hopCount = 0;
      let hopEnergy = 0;
      for (let frame = from; frame < to; frame++) {
        const weighted = highpass.process(shelf.process(data[frame]!));
        hopEnergy += weighted * weighted;
        if (++hopCount === this.#hopFrames) {
          this.#hopEnergies[hop++]! += hopEnergy;
          hopEnergy = 0;
          hopCount = 0;
        }
      }
    }
  }

  /** Gated integrated loudness in LUFS; -Infinity for silence or
   * for material shorter than one block. */
  integrated(): number {
    const blocks: number[] = [];
    for (let i = 0; i + 4 <= this.#hopEnergies.length; i++) {
      const sum =
        this.#hopEnergies[i]! +
        this.#hopEnergies[i + 1]! +
        this.#hopEnergies[i + 2]! +
        this.#hopEnergies[i + 3]!;
      blocks.push(sum / this.#blockFrames);
    }
    return gatedLoudness(blocks);
  }
}

function blockLoudness(meanSquare: number): number {
  return -0.691 + 10 * Math.log10(meanSquare);
}

function gatedLoudness(blocks: number[]): number {
  const aboveAbsolute = blocks.filter((energy) => blockLoudness(energy) > -70);
  if (aboveAbsolute.length === 0) {
    return Number.NEGATIVE_INFINITY;
  }
  const ungated = blockLoudness(mean(aboveAbsolute));
  const relativeThreshold = ungated - 10;
  const gated = aboveAbsolute.filter((energy) => blockLoudness(energy) > relativeThreshold);
  return blockLoudness(mean(gated));
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

class Biquad {
  #b0: number;
  #b1: number;
  #b2: number;
  #a1: number;
  #a2: number;
  #x1 = 0;
  #x2 = 0;
  #y1 = 0;
  #y2 = 0;

  private constructor(b: [number, number, number], a: [number, number, number]) {
    this.#b0 = b[0] / a[0];
    this.#b1 = b[1] / a[0];
    this.#b2 = b[2] / a[0];
    this.#a1 = a[1] / a[0];
    this.#a2 = a[2] / a[0];
  }

  /** A copy with zeroed state, for another channel. */
  fresh(): Biquad {
    return new Biquad([this.#b0, this.#b1, this.#b2], [1, this.#a1, this.#a2]);
  }

  process(input: number): number {
    const output =
      this.#b0 * input +
      this.#b1 * this.#x1 +
      this.#b2 * this.#x2 -
      this.#a1 * this.#y1 -
      this.#a2 * this.#y2;
    this.#x2 = this.#x1;
    this.#x1 = input;
    this.#y2 = this.#y1;
    this.#y1 = output;
    return output;
  }

  /** BS.1770 pre-filter (high shelf), RBJ cookbook form. */
  static highShelf(sampleRate: number): Biquad {
    const f0 = 1681.974450955533;
    const gainDb = 3.999843853973347;
    const q = 0.7071752369554196;
    const a = 10 ** (gainDb / 40);
    const w = (2 * Math.PI * f0) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const sqrtA = Math.sqrt(a);
    const b0 = a * (a + 1 + (a - 1) * cos + 2 * sqrtA * alpha);
    const b1 = -2 * a * (a - 1 + (a + 1) * cos);
    const b2 = a * (a + 1 + (a - 1) * cos - 2 * sqrtA * alpha);
    const a0 = a + 1 - (a - 1) * cos + 2 * sqrtA * alpha;
    const a1 = 2 * (a - 1 - (a + 1) * cos);
    const a2 = a + 1 - (a - 1) * cos - 2 * sqrtA * alpha;
    return new Biquad([b0, b1, b2], [a0, a1, a2]);
  }

  /** BS.1770 RLB weighting (highpass), RBJ cookbook form. */
  static highpass(sampleRate: number): Biquad {
    const f0 = 38.13547087602444;
    const q = 0.5003270373238773;
    const w = (2 * Math.PI * f0) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const b0 = (1 + cos) / 2;
    const b1 = -(1 + cos);
    const b2 = b0;
    const a0 = 1 + alpha;
    const a1 = -2 * cos;
    const a2 = 1 - alpha;
    return new Biquad([b0, b1, b2], [a0, a1, a2]);
  }
}
