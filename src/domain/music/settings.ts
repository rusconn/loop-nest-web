import type { Tagged } from "type-fest";

import { isRecord } from "../../lib/type-guard";
import { Pitch } from "./settings/pitch";
import { Volume } from "./settings/volume";

type Raw = {
  volume: Volume;
  pitch: Pitch;
};

export type Settings = Tagged<Raw, "MusicSettings">;

export const Settings = {
  create(): Settings {
    return {
      volume: Volume.create(),
      pitch: Pitch.create(),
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
    // settings saved before the pitch rename use the "tempo" key
    const pitch = Pitch.parse(parsed.pitch ?? parsed.tempo);
    if (volume == null || pitch == null) {
      return undefined;
    }

    return {
      volume,
      pitch,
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

  // The output gain for the volume: the square of the linear
  // value, matching the native version. Perceived loudness is
  // logarithmic, so a linear gain leaves the top of the range
  // feeling unresponsive.
  volumeGain(settings: Settings): number {
    return settings.volume * settings.volume;
  },

  changeVolume(settings: Settings, delta: number): Settings {
    return Settings.withVolume(settings, settings.volume + delta);
  },

  withPitch(settings: Settings, pitch: number): Settings {
    const next = Pitch.parse(pitch);
    if (next == null) {
      return settings;
    }

    return {
      ...settings,
      pitch: next,
    };
  },

  changePitch(settings: Settings, delta: number): Settings {
    return Settings.withPitch(settings, settings.pitch + delta);
  },
};
