import type { Tagged } from "type-fest";

import { isRecord } from "../../lib/type-guard";
import { Tempo } from "./settings/tempo";
import { Volume } from "./settings/volume";

type Raw = {
  volume: Volume;
  tempo: Tempo;
};

export type Settings = Tagged<Raw, "MusicSettings">;

export const Settings = {
  create(): Settings {
    return {
      volume: Volume.create(),
      tempo: Tempo.create(),
    } as Settings;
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

    const volume = Volume.parse(parsed.volume);
    const tempo = Tempo.parse(parsed.tempo);
    if (volume == null || tempo == null) {
      return undefined;
    }

    return {
      volume,
      tempo,
    } as Settings;
  },

  withVolume(settings: Settings, volume: number): Settings {
    const next = Volume.parse(volume);
    if (next == null) {
      return settings;
    }

    return {
      ...settings,
      volume: next,
    };
  },

  changeVolume(settings: Settings, delta: number): Settings {
    return Settings.withVolume(settings, settings.volume + delta);
  },

  withTempo(settings: Settings, tempo: number): Settings {
    const next = Tempo.parse(tempo);
    if (next == null) {
      return settings;
    }

    return {
      ...settings,
      tempo: next,
    };
  },

  changeTempo(settings: Settings, delta: number): Settings {
    return Settings.withTempo(settings, settings.tempo + delta);
  },
};
