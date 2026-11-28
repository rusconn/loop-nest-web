import type { Tagged } from "type-fest";

import { clamp } from "../lib/math";
import {
  isFiniteNumber,
  isNonNegativeFiniteNumber,
  type NonNegativeFiniteNumber,
} from "./_shared/number";

export type PlaybackPosition = Tagged<NonNegativeFiniteNumber, "PlaybackPosition">;

export const PlaybackPosition = {
  clamp(sec: number, duration: NonNegativeFiniteNumber): PlaybackPosition | undefined {
    if (!isFiniteNumber(sec) || !isNonNegativeFiniteNumber(duration)) {
      return undefined;
    }
    return clamp(sec, 0, duration) as PlaybackPosition;
  },

  shift(
    current: number,
    delta: number,
    duration: NonNegativeFiniteNumber,
  ): PlaybackPosition | undefined {
    return PlaybackPosition.clamp(current + delta, duration);
  },
};
