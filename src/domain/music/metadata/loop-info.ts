import type { Tagged } from "type-fest";

import { isRecord } from "../../../lib/type-guard";
import {
  isNonNegativeFiniteNumber,
  type NonNegativeFiniteNumber,
  type PositiveFiniteNumber,
} from "../../_shared/number";
import type { Duration } from "./duration";

type Raw = {
  start: NonNegativeFiniteNumber;
  end: PositiveFiniteNumber;
};

export type LoopInfo = Tagged<Raw, "MusicMetadataLoopInfo">;

export type CreateLoopInfoResult =
  | { kind: "ok"; loopInfo: LoopInfo } //
  | { kind: "err"; message: string };

export const LoopInfo = {
  create(start: number, end: number, duration: Duration): CreateLoopInfoResult {
    if (!isNonNegativeFiniteNumber(start)) {
      return { kind: "err", message: `invalid loop start: ${start}` };
    }
    if (!isNonNegativeFiniteNumber(end)) {
      return { kind: "err", message: `invalid loop end: ${end}` };
    }
    if (start > end) {
      return { kind: "err", message: `loop end is before loop start: ${end}` };
    }
    if (!isInsideRound(end, duration)) {
      return { kind: "err", message: `loop end is out of range: ${end}` };
    }

    return { kind: "ok", loopInfo: { start, end } as LoopInfo };
  },

  parse(value: unknown, duration: Duration): LoopInfo | undefined {
    if (!isRecord(value)) {
      return undefined;
    }

    const { start, end } = value;
    if (typeof start !== "number" || typeof end !== "number") {
      return undefined;
    }

    const result = LoopInfo.create(start, end, duration);
    return result.kind === "ok" ? result.loopInfo : undefined;
  },
};

function isInsideRound(
  second: NonNegativeFiniteNumber,
  duration: Duration,
): second is PositiveFiniteNumber {
  return 0 < second && second <= duration;
}
