import type { Tagged } from "type-fest";

import * as libGuard from "../../lib/type-guard";

export type FiniteNumber = Tagged<number, "Finite">;
export type NonNegativeFiniteNumber = Tagged<FiniteNumber, "NonNegative">;
export type PositiveFiniteNumber = Tagged<NonNegativeFiniteNumber, "Positive">;

export function isFiniteNumber(value: unknown): value is FiniteNumber {
  return libGuard.isFiniteNumber(value);
}

export function isNonNegativeFiniteNumber(value: unknown): value is NonNegativeFiniteNumber {
  return libGuard.isNonNegativeFiniteNumber(value);
}

export function isPositiveFiniteNumber(value: unknown): value is PositiveFiniteNumber {
  return libGuard.isPositiveFiniteNumber(value);
}
