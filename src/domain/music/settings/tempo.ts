import type { Tagged } from "type-fest";

import { clamp } from "../../../lib/math";
import { isFiniteNumber, type PositiveFiniteNumber } from "../../_shared/number";

export type Tempo = Tagged<PositiveFiniteNumber, "MusicSettingsTempo">;

const MIN = 0.5;
const MAX = 1.5;

export const Tempo = {
  create(): Tempo {
    return 1 as Tempo;
  },

  parse(value: unknown): Tempo | undefined {
    if (!isFiniteNumber(value)) {
      return undefined;
    }
    return clamp(value, MIN, MAX) as Tempo;
  },
};
