import type { Tagged } from "type-fest";

import { clamp } from "../../../lib/math";
import { isFiniteNumber, type NonNegativeFiniteNumber } from "../../_shared/number";

export type Volume = Tagged<NonNegativeFiniteNumber, "MusicSettingsVolume">;

const MIN = 0;
const MAX = 1;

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
