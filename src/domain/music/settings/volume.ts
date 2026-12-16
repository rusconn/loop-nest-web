import type { Tagged } from "type-fest";

import { clamp } from "../../../lib/math";
import { isFiniteNumber, type NonNegativeFiniteNumber } from "../../_shared/number";

export type Volume = Tagged<NonNegativeFiniteNumber, "MusicSettingsVolume">;

// 0.5-1.5 with default 1, matching the native version's
// 50-150; silence is the mute's job
const MIN = 0.5;
const MAX = 1.5;

export const Volume = {
  create(): Volume {
    return 1 as Volume;
  },

  parse(value: unknown): Volume | undefined {
    if (!isFiniteNumber(value)) {
      return undefined;
    }
    return clamp(value, MIN, MAX) as Volume;
  },
};
