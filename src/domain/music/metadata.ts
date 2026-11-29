import { parseBuffer, type IAudioMetadata } from "music-metadata";
import type { Tagged } from "type-fest";

import { isRecord } from "../../lib/type-guard";
import { isNonNegativeFiniteNumber, isPositiveFiniteNumber } from "../_shared/number";
import { Common } from "./metadata/common";
import { Duration } from "./metadata/duration";
import { LoopInfo } from "./metadata/loop-info";

type Raw = {
  version: number;
  common: Common;
  format: {
    duration: Duration;
  };
  loopInfo?: LoopInfo;
};

export type Metadata = Tagged<Raw, "MusicMetadata">;

export type ParseFileResult =
  | { kind: "ok"; metadata: Metadata }
  | { kind: "unreadable"; cause: unknown }
  | { kind: "invalid-metadata"; cause: unknown }
  | { kind: "no-duration" }
  | { kind: "invalid-loop"; message: string };

const CURRENT_VERSION = 2;

export const Metadata = {
  parse(input: string): Metadata | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      return undefined;
    }

    if (!isRecord(parsed) || parsed.version !== CURRENT_VERSION) {
      return undefined;
    }

    const common = Common.parse(parsed.common);
    if (common == null) {
      return undefined;
    }

    const format = parseFormat(parsed.format);
    if (format == null) {
      return undefined;
    }

    let loopInfo: LoopInfo | undefined;
    if ("loopInfo" in parsed) {
      const info = LoopInfo.parse(parsed.loopInfo, format.duration);
      if (info == null) {
        return undefined;
      }
      loopInfo = info;
    }

    return {
      version: CURRENT_VERSION,
      common,
      format,
      ...(loopInfo != null && {
        loopInfo,
      }),
    } as Metadata;
  },

  async parseFile(file: File): Promise<ParseFileResult> {
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (e) {
      return { kind: "unreadable", cause: e };
    }

    let rawMetadata: IAudioMetadata;
    try {
      rawMetadata = await parseBuffer(new Uint8Array(buffer), file.type, {
        skipCovers: true,
        duration: true,
      });
    } catch (e) {
      return { kind: "invalid-metadata", cause: e };
    }

    const duration = Duration.parse(rawMetadata.format.duration);
    if (duration == null) {
      return { kind: "no-duration" };
    }

    const { common, format, native } = rawMetadata;
    const result = parseFileLoopInfo(format.sampleRate, native.vorbis, duration);

    if (result.kind === "err") {
      return { kind: "invalid-loop", message: result.message };
    }

    return {
      kind: "ok",
      metadata: {
        version: CURRENT_VERSION,
        common: {
          title: common.title?.trim() || file.name,
          artist: common.artist?.trim(),
          album: common.album?.trim(),
        },
        format: {
          duration,
        },
        loopInfo: result.loopInfo,
      } as Metadata,
    };
  },
};

function parseFormat(value: unknown): Raw["format"] | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const duration = Duration.parse(value.duration);
  if (duration == null) {
    return undefined;
  }

  return {
    duration,
  };
}

type ParseLoopInfoResult =
  | { kind: "ok"; loopInfo?: LoopInfo } //
  | { kind: "err"; message: string };

function parseFileLoopInfo(
  sampleRate: number | undefined,
  vorbis: IAudioMetadata["native"]["vorbis"],
  duration: Duration,
): ParseLoopInfoResult {
  if (!isPositiveFiniteNumber(sampleRate) || !vorbis) {
    return { kind: "ok" };
  }

  const loopStart = parseTagAsNumber(vorbis, "LOOPSTART");
  const loopLength = parseTagAsNumber(vorbis, "LOOPLENGTH");
  const loopEnd = parseTagAsNumber(vorbis, "LOOPEND");

  if (loopStart == null && loopLength == null && loopEnd == null) {
    return { kind: "ok", loopInfo: undefined };
  }

  if (loopStart == null) {
    return { kind: "err", message: "LOOPLENGTH/LOOPEND present but no LOOPSTART given" };
  }
  if (loopLength == null && loopEnd == null) {
    return { kind: "err", message: "LOOPSTART present but neither LOOPLENGTH nor LOOPEND given" };
  }

  if (loopLength != null && !isNonNegativeFiniteNumber(loopLength)) {
    return { kind: "err", message: `invalid LOOPLENGTH: ${loopLength}` };
  }

  const endSample = loopLength != null ? loopStart + loopLength : loopEnd!;
  return LoopInfo.create(loopStart / sampleRate, endSample / sampleRate, duration);
}

function parseTagAsNumber(tags: IAudioMetadata["native"]["any"], tagId: string) {
  const tag = tags.find((tag) => tag.id === tagId);
  return tag && Number(tag.value);
}
