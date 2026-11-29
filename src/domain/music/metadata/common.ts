import type { Tagged } from "type-fest";

import { isOptionalString, isRecord } from "../../../lib/type-guard";

type Raw = {
  title: string;
  artist?: string;
  album?: string;
};

export type Common = Tagged<Raw, "MusicMetadataCommon">;

export const Common = {
  parse(value: unknown): Common | undefined {
    if (!isRecord(value)) {
      return undefined;
    }
    if (typeof value.title !== "string" || value.title.length === 0) {
      return undefined;
    }
    if (!isOptionalString(value.artist) || !isOptionalString(value.album)) {
      return undefined;
    }

    return {
      title: value.title,
      artist: value.artist,
      album: value.album,
    } as Common;
  },
};
