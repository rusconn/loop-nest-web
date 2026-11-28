import type { Tagged } from "type-fest";

import { clamp } from "../lib/math";
import { isFiniteNumber, isNonNegativeFiniteNumber } from "../lib/type-guard";

export type PlaybackPosition = Tagged<number, "PlaybackPosition">;

export const PlaybackPosition = {
  clamp(sec: number, duration: number): PlaybackPosition | undefined {
    if (!isFiniteNumber(sec) || !isNonNegativeFiniteNumber(duration)) {
      return undefined;
    }
    return clamp(sec, 0, duration) as PlaybackPosition;
  },

  shift(current: number, delta: number, duration: number): PlaybackPosition | undefined {
    return PlaybackPosition.clamp(current + delta, duration);
  },
};
