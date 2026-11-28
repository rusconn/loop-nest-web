import type { Tagged } from "type-fest";

import { clamp } from "../../lib/math";
import { isRecord } from "../../lib/type-guard";
import {
  isFiniteNumber,
  type NonNegativeFiniteNumber,
  type PositiveFiniteNumber,
} from "../_shared/number";

type Raw = {
  volume: NonNegativeFiniteNumber;
  tempo: PositiveFiniteNumber;
};

export type Settings = Tagged<Raw, "MusicSettings">;

const VOLUME_MIN = 0;
const VOLUME_MAX = 1;
const TEMPO_MIN = 0.5;
const TEMPO_MAX = 1.5;

export const Settings = {
  create(): Settings {
    return { volume: 1, tempo: 1 } as Settings;
  },

  parse(input: string): Settings | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      return undefined;
    }

    if (!isRecord(parsed)) {
      return undefined;
    }
    if (!isFiniteNumber(parsed.volume) || !isFiniteNumber(parsed.tempo)) {
      return undefined;
    }

    return {
      volume: clamp(parsed.volume, VOLUME_MIN, VOLUME_MAX),
      tempo: clamp(parsed.tempo, TEMPO_MIN, TEMPO_MAX),
    } as Settings;
  },

  withVolume(settings: Settings, volume: number): Settings {
    if (!isFiniteNumber(volume)) {
      return settings;
    }
    return {
      ...settings,
      volume: clamp(volume, VOLUME_MIN, VOLUME_MAX) as NonNegativeFiniteNumber,
    };
  },

  changeVolume(settings: Settings, delta: number): Settings {
    return Settings.withVolume(settings, settings.volume + delta);
  },

  withTempo(settings: Settings, tempo: number): Settings {
    if (!isFiniteNumber(tempo)) {
      return settings;
    }
    return {
      ...settings,
      tempo: clamp(tempo, TEMPO_MIN, TEMPO_MAX) as PositiveFiniteNumber,
    };
  },

  changeTempo(settings: Settings, delta: number): Settings {
    return Settings.withTempo(settings, settings.tempo + delta);
  },
};
