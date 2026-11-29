import type { Tagged } from "type-fest";

import { isPositiveFiniteNumber, type PositiveFiniteNumber } from "../../_shared/number";

export type Duration = Tagged<PositiveFiniteNumber, "MusicMetadataDuration">;

export const Duration = {
  parse(value: unknown): Duration | undefined {
    if (!isPositiveFiniteNumber(value)) {
      return undefined;
    }
    return value as Duration;
  },
};
