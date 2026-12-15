import type { Tagged } from "type-fest";

import { clamp } from "../../../lib/math";
import { isFiniteNumber, type PositiveFiniteNumber } from "../../_shared/number";

export type Pitch = Tagged<PositiveFiniteNumber, "MusicSettingsPitch">;

const MIN = 0.5;
const MAX = 1.5;

export const Pitch = {
  create(): Pitch {
    return 1 as Pitch;
  },

  parse(value: unknown): Pitch | undefined {
    if (!isFiniteNumber(value)) {
      return undefined;
    }
    return clamp(value, MIN, MAX) as Pitch;
  },
};
