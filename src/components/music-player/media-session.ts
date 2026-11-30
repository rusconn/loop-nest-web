import { isNonNegativeFiniteNumber, isPositiveFiniteNumber } from "../../lib/type-guard";

export class MediaSessionElement extends HTMLElement {
  #audio!: HTMLAudioElement;
  #syncing = Promise.resolve();

  connectedCallback() {
    this.#audio = this.querySelector("audio")!;
  }

  get #mediaSession(): MediaSession | undefined {
    return navigator.mediaSession;
  }

  syncPlaybackState(state: Exclude<MediaSessionPlaybackState, "none"> | "interrupted") {
    this.#syncing = this.#syncing.then(
      async () => await this.#applyPlaybackState(state),
      async () => await this.#applyPlaybackState(state),
    );
    return this.#syncing;
  }

  async #applyPlaybackState(state: Exclude<MediaSessionPlaybackState, "none"> | "interrupted") {
    const mediaSessionState = state === "interrupted" ? "paused" : state;
    switch (mediaSessionState) {
      case "playing":
        await this.#audio.play();
        break;
      case "paused":
        this.#audio.pause();
        break;
      default:
        mediaSessionState satisfies never;
    }
    if (this.#mediaSession) {
      this.#mediaSession.playbackState = mediaSessionState;
    }
  }

  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
    const mediaSession = this.#mediaSession;
    if (!mediaSession) return;

    try {
      mediaSession.setActionHandler(action, handler);
    } catch (e) {
      if (!(e instanceof DOMException) || e.name !== "NotSupportedError") {
        throw e;
      }
    }
  }

  loadMetadata(metadata: MediaMetadataInit) {
    if (this.#mediaSession && "MediaMetadata" in window) {
      this.#mediaSession.metadata = new MediaMetadata(metadata);
    }
  }

  syncPositionState(state: MediaPositionState) {
    const mediaSession = this.#mediaSession;
    if (!mediaSession) return;

    const { duration, position, playbackRate } = state;
    if (
      !isPositiveFiniteNumber(duration) ||
      !isNonNegativeFiniteNumber(position) ||
      !isPositiveFiniteNumber(playbackRate)
    ) {
      mediaSession.setPositionState();
      return;
    }

    mediaSession.setPositionState({
      duration,
      position: Math.min(position, duration),
      playbackRate,
    });
  }
}
