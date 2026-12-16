import { Music } from "../domain/music";
import type { MusicHandle } from "../domain/music-handle";
import {
  AudioPlayer,
  type AudioPlayerEventMap,
  type LoadResult,
  type PlaybackState,
} from "../lib/audio-player";
import { MusicLoudnessStorage } from "../storage/music/loudness";
import { MusicSettingsStorage } from "../storage/music/settings";
import { ShortcutKeyHandler } from "./music-player/_helpers/shortcut-key-handler";
import type { MediaSessionElement } from "./music-player/media-session";
import type { PlayControlElement } from "./music-player/play-control";
import type { VolumeControlElement } from "./music-player/volume-control";
import type { PitchControlElement } from "./music-player/pitch-control";
import { dispatchTypedEvent } from "../utils/event";

export class MusicPlayerElement extends HTMLElement {
  #mediaSession!: MediaSessionElement;
  #playControl!: PlayControlElement;
  #volumeControl!: VolumeControlElement;
  #pitchControl!: PitchControlElement;
  #controlsFieldset!: HTMLFieldSetElement;
  #shortcutKey!: ShortcutKeyHandler;

  #audioPlayer!: AudioPlayer;
  // the loaded track's loudness normalization gain, multiplied
  // into every volume applied to the player
  #normalizationGain = 1;
  #loadedMusic: Music | undefined;
  #updateDisplayRequestId = 0;
  #framesUntilUpdate = 0;
  #lastMediaSessionPositionUpdate = 0;

  connectedCallback() {
    this.#setupAudioPlayer();
    this.#setupMediaSession();
    this.#setupControlsFieldset();
    this.#setupPlayControl();
    this.#setupVolumeControl();
    this.#setupPitchControl();
    this.#setupShortcutKey();
  }

  #setupAudioPlayer() {
    this.#audioPlayer = new AudioPlayer();
    this.#audioPlayer.addEventListener(
      "audio-player:playbackstatechange",
      this.#onPlaybackStateChange,
    );
  }

  #onPlaybackStateChange = (e: AudioPlayerEventMap["audio-player:playbackstatechange"]) => {
    this.#renderPlaybackState(e.detail.state);
  };

  #setupMediaSession() {
    this.#mediaSession = this.querySelector("media-session")!;
    this.#mediaSession.setActionHandler("play", async () => {
      await this.play();
    });
    this.#mediaSession.setActionHandler("pause", async () => {
      await this.pause();
    });
    this.#mediaSession.setActionHandler("seekto", async (details) => {
      if (details.seekTime != null) {
        await this.seekTo(details.seekTime);
      }
    });
    this.#mediaSession.setActionHandler("seekbackward", async (details) => {
      await this.seekBy(-(details.seekOffset ?? 10));
    });
    this.#mediaSession.setActionHandler("seekforward", async (details) => {
      await this.seekBy(details.seekOffset ?? 10);
    });
  }

  #setupControlsFieldset() {
    this.#controlsFieldset = this.querySelector("fieldset")!;
  }

  #setupPlayControl() {
    this.#playControl = this.querySelector("play-control")!;
    this.#playControl.addEventListener("play-control:toggle", async () => {
      await this.togglePlaying();
    });
    this.#playControl.addEventListener("play-control:seek", async (e) => {
      await this.seekTo(e.detail.second);
    });
  }

  #setupVolumeControl() {
    this.#volumeControl = this.querySelector("volume-control")!;
    this.#volumeControl.addEventListener("volume-control:toggle", () => {
      this.toggleMute();
    });
    this.#volumeControl.addEventListener("volume-control:seek", (e) => {
      this.volume = e.detail.volume;
    });
  }

  #setupPitchControl() {
    this.#pitchControl = this.querySelector("pitch-control")!;
    this.#pitchControl.addEventListener("pitch-control:reset", () => {
      this.pitch = 1;
    });
    this.#pitchControl.addEventListener("pitch-control:seek", (e) => {
      this.pitch = e.detail.pitch;
    });
  }

  #setupShortcutKey() {
    this.#shortcutKey = new ShortcutKeyHandler();
    this.#shortcutKey.addEventListener("shortcut-key-handler:toggle-playing", async () => {
      await this.togglePlaying();
    });
    this.#shortcutKey.addEventListener("shortcut-key-handler:toggle-mute", () => {
      this.toggleMute();
    });
    this.#shortcutKey.addEventListener("shortcut-key-handler:seek", async (e) => {
      await this.seekBy(e.detail.delta);
    });
    this.#shortcutKey.addEventListener("shortcut-key-handler:change-volume", (e) => {
      this.changeVolume(e.detail.delta);
    });
    this.#shortcutKey.addEventListener("shortcut-key-handler:change-pitch", (e) => {
      this.changePitch(e.detail.delta);
    });
    this.#shortcutKey.register();
  }

  disconnectedCallback() {
    this.#unsetShortcutKey();
    this.#teardownAudioPlayer();
  }

  #teardownAudioPlayer() {
    this.#audioPlayer.removeEventListener(
      "audio-player:playbackstatechange",
      this.#onPlaybackStateChange,
    );
    this.#audioPlayer.dispose();
  }

  #unsetShortcutKey() {
    this.#shortcutKey.unregister();
  }

  async load(handle: MusicHandle) {
    if (this.hasAttribute("inert")) return;
    this.setAttribute("inert", "");

    const { id, metadata } = handle;

    dispatchTypedEvent(this, "music-player:start-loading", { id });
    if (this.#loadedMusic) {
      const result = await this.#audioPlayer.pause();
      if (result.type === "unavailable") {
        console.error(`audio player is unavailable: ${result.reason}`);
      }
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await handle.file.arrayBuffer();
    } catch (cause) {
      console.error(cause, id);
      alert("Sorry, failed to load the music file.\nThe file may have been moved or deleted.");
      dispatchTypedEvent(this, "music-player:fail-loading", { id });
      this.removeAttribute("inert");
      return;
    }

    const { loopInfo } = metadata;
    const settings = this.#resolveSettings(id);
    const cachedLoudness = MusicLoudnessStorage.get(id);
    this.#normalizationGain = cachedLoudness ? Music.Loudness.normalizationGain(cachedLoudness) : 1;

    console.log(loopInfo ?? "none");

    let result: LoadResult;
    try {
      result = await this.#audioPlayer.load(buffer, {
        pitch: settings.pitch,
        volume: Music.Settings.volumeGain(settings) * this.#normalizationGain,
        loop: loopInfo ?? true,
      });
    } catch (cause) {
      // unexpected exception
      console.error(cause, id);
      dispatchTypedEvent(this, "music-player:fail-loading", { id });
      this.removeAttribute("inert");
      return;
    }

    this.removeAttribute("inert");

    switch (result.type) {
      case "success": {
        if (!cachedLoudness) {
          this.#measureLoudness(id, loopInfo, settings);
        }
        const music = Music.create(id, metadata, settings);
        this.#loadToUI(music);
        this.#loadToMediaSession(music);
        this.#loadedMusic = music;
        dispatchTypedEvent(this, "music-player:complete-loading", { id });
        break;
      }
      case "failed":
        console.error(result.cause);
        alert("Sorry, failed to load the music file.\nTry another browser.");
        dispatchTypedEvent(this, "music-player:fail-loading", { id });
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        dispatchTypedEvent(this, "music-player:fail-loading", { id });
        break;
      default:
        result satisfies never;
    }
  }

  // Measure the just-decoded track's loudness, cache it, and
  // apply the normalization gain before playback starts. A
  // track that cannot be measured (silence, too short) plays
  // at unity gain and is not cached.
  #measureLoudness(
    id: Music["id"],
    loopInfo: Music["metadata"]["loopInfo"],
    settings: Music["settings"],
  ) {
    const buffer = this.#audioPlayer.buffer;
    if (!buffer) return;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel),
    );
    const loudness = Music.Loudness.measure(channels, buffer.sampleRate, loopInfo);
    if (!loudness) return;
    MusicLoudnessStorage.set(id, loudness);
    this.#normalizationGain = Music.Loudness.normalizationGain(loudness);
    this.#audioPlayer.setVolume(Music.Settings.volumeGain(settings) * this.#normalizationGain, {
      immediate: true,
    });
  }

  #resolveSettings(id: Music["id"]): Music["settings"] {
    try {
      return MusicSettingsStorage.get(id) ?? Music.Settings.create();
    } catch (cause) {
      console.error(cause, id);
      return Music.Settings.create();
    }
  }

  set volume(volume: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const settings = Music.Settings.withVolume(this.#loadedMusic.settings, volume);
    this.#applyVolume(settings);
  }

  changeVolume(delta: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const settings = Music.Settings.changeVolume(this.#loadedMusic.settings, delta);
    this.#applyVolume(settings);
  }

  #applyVolume(settings: Music["settings"]) {
    if (!this.#loadedMusic) return;
    const result = this.#audioPlayer.setVolume(
      Music.Settings.volumeGain(settings) * this.#normalizationGain,
    );
    if (result.type === "unavailable") {
      console.error(`audio player is unavailable: ${result.reason}`);
      return;
    }
    this.#volumeControl.volume = settings.volume;
    this.#loadedMusic.settings = settings;
    MusicSettingsStorage.upsert(this.#loadedMusic.id, settings);
  }

  set pitch(pitch: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const settings = Music.Settings.withPitch(this.#loadedMusic.settings, pitch);
    this.#applyPitch(settings);
  }

  changePitch(delta: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const settings = Music.Settings.changePitch(this.#loadedMusic.settings, delta);
    this.#applyPitch(settings);
  }

  #applyPitch(settings: Music["settings"]) {
    if (!this.#loadedMusic) return;
    const result = this.#audioPlayer.setPitch(settings.pitch);
    if (result.type === "unavailable") {
      console.error(`audio player is unavailable: ${result.reason}`);
      return;
    }
    this.#pitchControl.pitch = settings.pitch;
    this.#loadedMusic.settings = settings;
    MusicSettingsStorage.upsert(this.#loadedMusic.id, settings);
    this.#syncMediaSessionPosition();
  }

  async play() {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const result = await this.#audioPlayer.play();
    switch (result.type) {
      case "success":
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        break;
      default:
        result satisfies never;
    }
  }

  #renderForPlay() {
    this.#playControl.state = "playing";
    this.#mediaSession.syncPlaybackState("playing").catch(console.error);
    this.#syncMediaSessionPosition();
    this.#startUpdateCurrentTime();
  }

  async pause() {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const result = await this.#audioPlayer.pause();
    switch (result.type) {
      case "success":
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        break;
      default:
        result satisfies never;
    }
  }

  #renderForPause() {
    this.#playControl.state = "paused";
    this.#mediaSession.syncPlaybackState("paused").catch(console.error);
    this.#syncMediaSessionPosition();
    this.#stopUpdateCurrentTime();
  }

  async togglePlaying() {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const result = await this.#audioPlayer.togglePlaying();
    switch (result.type) {
      case "success":
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        break;
      default:
        result satisfies never;
    }
  }

  #renderPlaybackState(state: PlaybackState) {
    if (!this.#loadedMusic) return;

    switch (state) {
      case "paused":
        dispatchTypedEvent(this, "music-player:pause", { music: this.#loadedMusic });
        this.#renderForPause();
        break;
      case "playing":
        dispatchTypedEvent(this, "music-player:play", { music: this.#loadedMusic });
        this.#renderForPlay();
        break;
      case "interrupted":
        this.#renderForPause();
        break;
      default:
        state satisfies never;
    }
  }

  async seekTo(sec: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    await this.#seek(() => this.#audioPlayer.seekTo(sec));
  }

  async seekBy(delta: number) {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    await this.#seek(() => this.#audioPlayer.seekBy(delta));
  }

  async #seek(perform: () => ReturnType<AudioPlayer["seekTo"]>) {
    const result = await perform();
    switch (result.type) {
      case "success":
        this.#playControl.time = this.#audioPlayer.currentTime ?? 0;
        this.#syncMediaSessionPosition();
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        break;
      default:
        result satisfies never;
    }
  }

  toggleMute() {
    if (this.hasAttribute("inert") || !this.#loadedMusic) return;
    const result = this.#audioPlayer.toggleMute();
    switch (result.type) {
      case "success":
        this.#volumeControl.muted = result.current === "muted";
        break;
      case "unavailable":
        console.error(`audio player is unavailable: ${result.reason}`);
        break;
      default:
        result satisfies never;
    }
  }

  // helpers

  #loadToUI(music: Pick<Music, "metadata" | "settings">) {
    const { metadata, settings } = music;
    const { format } = metadata;

    this.#playControl.duration = this.#audioPlayer.duration ?? format.duration;
    this.#playControl.time = 0;
    this.#volumeControl.volume = settings.volume;
    this.#pitchControl.pitch = settings.pitch;
    this.#controlsFieldset.disabled = false;
  }

  #loadToMediaSession(music: Pick<Music, "metadata" | "settings">) {
    this.#mediaSession.loadMetadata(music.metadata.common);
    this.#mediaSession.syncPositionState({
      duration: this.#audioPlayer.duration ?? music.metadata.format.duration,
      position: 0,
      playbackRate: music.settings.pitch,
    });
  }

  #syncMediaSessionPosition() {
    if (!this.#loadedMusic) return;

    const { metadata, settings } = this.#loadedMusic;
    this.#mediaSession.syncPositionState({
      duration: this.#audioPlayer.duration ?? metadata.format.duration,
      position: this.#audioPlayer.currentTime ?? 0,
      playbackRate: settings.pitch,
    });
  }

  #startUpdateCurrentTime() {
    this.#lastMediaSessionPositionUpdate = 0;
    this.#updateDisplayRequestId = requestAnimationFrame(this.#updateCurrentTime);
  }

  #stopUpdateCurrentTime() {
    cancelAnimationFrame(this.#updateDisplayRequestId);
  }

  #updateCurrentTime = () => {
    const now = performance.now();
    if (--this.#framesUntilUpdate <= 0) {
      this.#framesUntilUpdate = 3;
      this.#playControl.time = this.#audioPlayer.currentTime ?? 0;
    }
    if (now - this.#lastMediaSessionPositionUpdate >= 1000) {
      this.#lastMediaSessionPositionUpdate = now;
      this.#syncMediaSessionPosition();
    }
    this.#updateDisplayRequestId = requestAnimationFrame(this.#updateCurrentTime);
  };
}
