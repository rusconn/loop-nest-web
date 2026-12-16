import { Music } from "../../domain/music";
import type { Loudness } from "../../domain/music/loudness";

export const MusicLoudnessStorage = {
  get(id: Music["id"]): Loudness | undefined {
    const saved = localStorage.getItem(`loudness#${id}`);
    return saved ? Music.Loudness.parse(saved) : undefined;
  },
  set(id: Music["id"], loudness: Loudness) {
    localStorage.setItem(`loudness#${id}`, JSON.stringify(loudness));
  },
};
