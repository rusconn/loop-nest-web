export class MediaSessionElement extends HTMLElement {
  #audio!: HTMLAudioElement;
  #syncing = Promise.resolve();

  connectedCallback() {
    this.#audio = this.querySelector("audio")!;
  }

  get #mediaSession(): MediaSession | undefined {
    return navigator.mediaSession;
  }

  syncPlaybackState(state: Exclude<MediaSessionPlaybackState, "none">) {
    this.#syncing = this.#syncing.then(
      async () => await this.#applyPlaybackState(state),
      async () => await this.#applyPlaybackState(state),
    );
    return this.#syncing;
  }

  async #applyPlaybackState(state: Exclude<MediaSessionPlaybackState, "none">) {
    switch (state) {
      case "playing":
        await this.#audio.play();
        break;
      case "paused":
        this.#audio.pause();
        break;
      default:
        state satisfies never;
    }
    if (this.#mediaSession) {
      this.#mediaSession.playbackState = state;
    }
  }

  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler) {
    if (this.#mediaSession) {
      this.#mediaSession.setActionHandler(action, handler);
    }
  }

  loadMetadata(metadata: MediaMetadataInit) {
    if (this.#mediaSession && "MediaMetadata" in window) {
      this.#mediaSession.metadata = new MediaMetadata(metadata);
      this.#mediaSession.setPositionState({
        position: 0,
        duration: 0,
      });
    }
  }
}
