import { clamp } from "./math";
import { isFiniteNumber, isNonNegativeFiniteNumber, isPositiveFiniteNumber } from "./type-guard";

const GAIN_SMOOTHING_TIME_SEC = 0.03;
const FADE_TIME_SEC = 0.005;

export type AudioPlayerEventMap = {
  /** dispatched when the playback state changes */
  "audio-player:playbackstatechange": CustomEvent<{ state: PlaybackState }>;

  /** dispatched when playback reaches the end of the audio */
  "audio-player:ended": CustomEvent<{}>;

  /** dispatched when a partially looping audio plays to the end and restarts from the beginning */
  "audio-player:looped": CustomEvent<{}>;
};

export type PlaybackState = "playing" | "paused" | "interrupted";

export type LoadOptions = {
  pitch?: number;
  volume?: number;
  loop?: boolean | { start: number; end: number };
};

export type LoadResult =
  | { type: "success"; duration: number } //
  | { type: "failed"; cause: DOMException | RangeError }
  | UnavailableResult;

export type PlayResult =
  | { type: "success" } //
  | UnavailableResult;

export type PauseResult =
  | { type: "success" } //
  | UnavailableResult;

export type TogglePlayingResult =
  | { type: "success"; current: "playing" | "paused" } //
  | UnavailableResult;

export type SeekResult =
  | { type: "success" } //
  | UnavailableResult;

export type ToggleMuteResult =
  | { type: "success"; current: "muted" | "unmuted" } //
  | UnavailableResult;

export type UnavailableResult = {
  type: "unavailable";
  reason: "loading" | "not-ready" | "invalid-state";
};

export type SettingResult =
  | { type: "success" } //
  | UnavailableResult;

type AudioGraph = {
  context: AudioContext;
  gain: GainNode;
  fade: GainNode;
  mute: GainNode;
};

/**
 * A generic audio player.
 *
 * Pause is implemented by stopping the source node, not by suspending the
 * context: suspend()/resume() is for releasing and reacquiring hardware
 * resources, and audio rendered before a suspend can be replayed on resume
 * in some browsers. The context is only resumed when the browser or the OS
 * has suspended or interrupted it.
 *
 * Error handling contract:
 * - Invalid arguments throw a RangeError, and are validated before any state checks.
 * - Failures depending on the player's state are returned as Result values (`unavailable`).
 * - Failures depending on the audio data are returned as Result values (`failed`).
 */
export class AudioPlayer extends EventTarget {
  #loading = false;
  #muted = false;
  #volume = 1;
  #pitch = 1;
  #ended = false;
  #disposed = false;
  #state: PlaybackState = "paused";

  // basically, use #graph
  #_context: AudioContext | undefined;
  #_sourceNode: AudioBufferSourceNode | undefined;
  #_gainNode: GainNode | undefined;
  #_fadeNode: GainNode | undefined;
  #_muteNode: GainNode | undefined;

  #buffer: AudioBuffer | undefined;
  #loop: ValidatedLoop = false;
  // position in seconds while paused; while playing, the position at
  // #intervalStartTime, from which the current position is derived
  #position = 0;
  #intervalStartTime = 0;
  // bumped by pause/load/dispose so a play() waiting on resume() can tell
  // that it has been superseded
  #transportGeneration = 0;

  async #init() {
    const context = new AudioContext();

    try {
      await context.suspend();
      const gain = new GainNode(context, { gain: 1 });
      const fade = new GainNode(context, { gain: 0 });
      const mute = new GainNode(context, { gain: 1 });

      gain //
        .connect(fade)
        .connect(mute)
        .connect(context.destination);

      context.onstatechange = () => {
        this.#onContextStateChange(context.state);
      };

      this.#_context = context;
      this.#_gainNode = gain;
      this.#_fadeNode = fade;
      this.#_muteNode = mute;
    } catch (e) {
      await context.close().catch(() => {});
      throw e;
    }
  }

  get #graph(): AudioGraph | undefined {
    const context = this.#_context;
    const gain = this.#_gainNode;
    const fade = this.#_fadeNode;
    const mute = this.#_muteNode;

    if (!context || !gain || !fade || !mute) {
      return;
    }

    return { context, gain, fade, mute };
  }

  #onContextStateChange(state: AudioContextState) {
    // The context state no longer drives the playback state; it only
    // reports interruptions by the browser or the OS, and recovery from them.
    if (state === "running") {
      if (this.#state === "interrupted") {
        this.#setState("playing");
      }
    } else if (state === "suspended" || state === "interrupted") {
      if (this.#state === "playing") {
        this.#setState("interrupted");
      }
    }
  }

  #setState(state: PlaybackState) {
    this.#state = state;
    this.#dispatchPlaybackState(state);
  }

  get currentTime() {
    const buffer = this.#buffer;
    const graph = this.#graph;
    if (!buffer || !graph) return;

    if (this.#ended) {
      return buffer.duration;
    }

    if (this.#state === "paused") {
      return this.#position;
    }

    const elapsed = (graph.context.currentTime - this.#intervalStartTime) * this.#pitch;
    return this.#wrapTime(this.#position + elapsed);
  }

  #wrapTime(time: number) {
    const buffer = this.#buffer;
    if (!buffer) return time;

    if (typeof this.#loop === "object") {
      // only wrap when playback started inside the loop region;
      // starting past the loop end plays the outro without wrapping
      if (this.#position <= this.#loop.end && time >= this.#loop.end) {
        const introDuration = this.#loop.start;
        const loopDuration = this.#loop.end - this.#loop.start;
        return ((time - introDuration) % loopDuration) + introDuration;
      }
    } else if (this.#loop) {
      // whole-track loop: wrap around
      if (buffer.duration > 0 && time >= buffer.duration) {
        return time % buffer.duration;
      }
    } else if (time >= buffer.duration) {
      // not looping: clamp at the end
      return buffer.duration;
    }

    return time;
  }

  get duration() {
    return this.#buffer?.duration;
  }

  /** The decoded audio, for loudness measurement by the caller. */
  get buffer() {
    return this.#buffer;
  }

  get volume() {
    return this.#volume;
  }

  get pitch() {
    if (!this.#buffer) return;

    return this.#pitch;
  }

  get muted() {
    return this.#muted;
  }

  get ended() {
    return this.#ended;
  }

  addEventListener<K extends keyof AudioPlayerEventMap>(
    type: K,
    listener: (event: AudioPlayerEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, listener, options);
  }

  removeEventListener<K extends keyof AudioPlayerEventMap>(
    type: K,
    listener: (event: AudioPlayerEventMap[K]) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, listener, options);
  }

  setVolume(volume: number, options?: { immediate?: boolean }): SettingResult {
    const value = parseVolume(volume);

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const graph = this.#graph;
    if (!graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#volume = value;
    if (options?.immediate) {
      // Before playback starts there is nothing to smooth over;
      // a ramp from the previous gain would let the opening
      // sound at the wrong level.
      graph.gain.gain.cancelScheduledValues(graph.context.currentTime);
      graph.gain.gain.value = value;
    } else {
      graph.gain.gain.setTargetAtTime(value, graph.context.currentTime, GAIN_SMOOTHING_TIME_SEC);
    }
    return { type: "success" };
  }

  setPitch(pitch: number): SettingResult {
    const value = parsePitch(pitch);

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const graph = this.#graph;
    if (!graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    if (this.#state !== "paused") {
      this.#position = this.currentTime ?? 0;
      this.#intervalStartTime = graph.context.currentTime;
    }
    this.#pitch = value;
    if (this.#_sourceNode) {
      this.#_sourceNode.playbackRate.value = value;
    }
    return { type: "success" };
  }

  setMuted(muted: boolean): SettingResult {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const graph = this.#graph;
    if (!graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#muted = muted;
    graph.mute.gain.setTargetAtTime(
      Number(!muted),
      graph.context.currentTime,
      GAIN_SMOOTHING_TIME_SEC,
    );
    return { type: "success" };
  }

  #dispatchPlaybackState(state: PlaybackState) {
    this.#emit("audio-player:playbackstatechange", { state });
  }

  #emit<Type extends keyof AudioPlayerEventMap>(
    type: Type,
    detail: AudioPlayerEventMap[Type] extends CustomEvent<infer Detail> ? Detail : never,
  ) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  /**
   * Loads audio data for playback.
   *
   * The given `audio` buffer is consumed by `decodeAudioData` (detached),
   * so the caller must not reuse it after this call.
   *
   * Returns a `failed` result if the data cannot be decoded,
   * or if `loop.start` is not less than the audio duration.
   */
  async load(audio: ArrayBuffer, options: LoadOptions): Promise<LoadResult> {
    const validatedOptions = parseLoadOptions(options);

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    return await this.#load(audio, validatedOptions);
  }

  async #load(audio: ArrayBuffer, options: ValidatedLoadOptions): Promise<LoadResult> {
    if (this.#disposed) {
      return { type: "unavailable", reason: "invalid-state" };
    }

    this.#loading = true;
    try {
      if (!this.#graph) {
        await this.#init();
      }

      if (this.#disposed) {
        // disposed while initializing; release the initialized resources
        this.dispose();
        return { type: "unavailable", reason: "invalid-state" };
      }

      const graph = this.#graph;
      if (!graph) {
        throw new Error("bug");
      }

      // stop the current source before decoding; if decoding fails, the
      // previous audio stays loaded, paused at the position it stopped
      this.#transportGeneration++;
      const wasPlaying = this.#state !== "paused";
      if (wasPlaying) {
        this.#position = this.currentTime ?? 0;
      }
      this.#stopSourceNode(graph);
      if (wasPlaying) {
        this.#setState("paused");
      }

      let buffer: AudioBuffer;
      let loop: ValidatedLoop;
      try {
        // may reject with DOMException
        buffer = await graph.context.decodeAudioData(audio);
        loop = resolveLoopForBuffer(options.loop, buffer.duration);
      } catch (e) {
        if (e instanceof DOMException || e instanceof RangeError) {
          return { type: "failed", cause: e };
        }
        throw e;
      }

      if (this.#disposed) {
        return { type: "unavailable", reason: "invalid-state" };
      }

      this.#buffer = buffer;
      this.#loop = loop;
      this.#pitch = options.pitch;
      this.#volume = options.volume;
      graph.gain.gain.value = options.volume;
      this.#position = 0;
      this.#ended = false;

      return { type: "success", duration: buffer.duration };
    } finally {
      this.#loading = false;
    }
  }

  async play(): Promise<PlayResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const graph = this.#graph;
    if (!graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    if (this.#state === "playing") {
      return { type: "success" };
    }

    if (graph.context.state !== "running") {
      const generation = this.#transportGeneration;
      try {
        await graph.context.resume();
      } catch {
        return { type: "unavailable", reason: "invalid-state" };
      }
      if (generation !== this.#transportGeneration || this.#disposed) {
        // superseded by pause/load/dispose while resuming
        return { type: "success" };
      }
    }

    if (this.#ended) {
      // an ended source cannot be restarted; play from the beginning,
      // unless a seek after the end already moved the position
      if (this.#position >= this.#buffer.duration) {
        this.#position = 0;
      }
      this.#ended = false;
    }

    if (this.#state === "interrupted" && this.#_sourceNode) {
      // the source survived the interruption; the context clock was frozen
      this.#setState("playing");
      return { type: "success" };
    }

    this.#startSourceNode(graph, this.#position, { fadeIn: true });
    this.#setState("playing");
    return { type: "success" };
  }

  async pause(): Promise<PauseResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const graph = this.#graph;
    if (!graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#transportGeneration++;
    if (this.#state === "paused") {
      return { type: "success" };
    }

    this.#position = this.currentTime ?? 0;
    this.#stopSourceNode(graph);
    this.#setState("paused");
    return { type: "success" };
  }

  async togglePlaying(): Promise<TogglePlayingResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    if (!this.#graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    if (this.#state === "playing") {
      const result = await this.pause();
      return result.type === "success" ? { type: "success", current: "paused" } : result;
    }

    const result = await this.play();
    return result.type === "success" ? { type: "success", current: "playing" } : result;
  }

  async seekTo(sec: number): Promise<SeekResult> {
    if (!isNonNegativeFiniteNumber(sec)) {
      throw new RangeError(`sec must be a non-negative finite number: ${sec}`);
    }

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    if (!this.#graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    return this.#seekTo(Math.min(sec, this.#buffer.duration));
  }

  async seekBy(delta: number): Promise<SeekResult> {
    if (!isFiniteNumber(delta)) {
      throw new RangeError(`delta must be a finite number: ${delta}`);
    }

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    if (!this.#graph || !this.#buffer) {
      return { type: "unavailable", reason: "not-ready" };
    }

    const offset = clamp((this.currentTime ?? 0) + delta, 0, this.#buffer.duration);
    return this.#seekTo(offset);
  }

  #seekTo(offset: number): SeekResult {
    const graph = this.#graph;
    const buffer = this.#buffer;
    if (!graph || !buffer) {
      throw new Error("bug");
    }

    if (this.#ended && offset >= buffer.duration) {
      // already at the end; nothing to play
      return { type: "success" };
    }

    this.#ended = false;
    this.#position = offset;

    if (this.#state !== "paused") {
      this.#stopSourceNode(graph, { fadeOut: false });
      this.#startSourceNode(graph, offset, { fadeIn: false });
    }

    return { type: "success" };
  }

  #startSourceNode(graph: AudioGraph, offset: number, options: { fadeIn: boolean }) {
    const buffer = this.#buffer;
    if (!buffer) {
      throw new Error("bug");
    }

    const source = graph.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = this.#pitch;

    if (typeof this.#loop === "object") {
      // seeking past the loop end plays the outro to the end, then restarts
      source.loop = offset <= this.#loop.end;
      source.loopStart = this.#loop.start;
      source.loopEnd = this.#loop.end;
      source.onended = () => {
        if (this.#_sourceNode !== source) return;
        this.#_sourceNode = undefined;
        void this.seekTo(0).then(() => {
          this.#emit("audio-player:looped", {});
        });
      };
    } else {
      source.loop = this.#loop;
      if (!this.#loop) {
        source.onended = () => {
          if (this.#_sourceNode !== source) return;
          this.#_sourceNode = undefined;
          this.#ended = true;
          this.#position = buffer.duration;
          this.#setState("paused");
          this.#emit("audio-player:ended", {});
        };
      }
    }

    this.#_sourceNode = source;
    source.connect(graph.gain);
    source.start(0, offset);
    this.#position = offset;
    this.#intervalStartTime = graph.context.currentTime;

    const now = graph.context.currentTime;
    graph.fade.gain.cancelScheduledValues(now);
    if (options.fadeIn) {
      graph.fade.gain.setValueAtTime(0, now);
      graph.fade.gain.linearRampToValueAtTime(1, now + FADE_TIME_SEC);
    } else {
      graph.fade.gain.setValueAtTime(1, now);
    }
  }

  #stopSourceNode(graph: AudioGraph, options: { fadeOut: boolean } = { fadeOut: true }) {
    const source = this.#_sourceNode;
    if (!source) return;
    this.#_sourceNode = undefined;

    const now = graph.context.currentTime;
    graph.fade.gain.cancelScheduledValues(now);
    if (options.fadeOut) {
      graph.fade.gain.setValueAtTime(graph.fade.gain.value, now);
      graph.fade.gain.linearRampToValueAtTime(0, now + FADE_TIME_SEC);
    } else {
      graph.fade.gain.setValueAtTime(0, now);
    }

    // disconnect only after the fade, so it is not cut off
    source.onended = () => {
      source.disconnect();
      source.buffer = null;
    };
    try {
      source.stop(now + FADE_TIME_SEC);
    } catch {
      source.disconnect();
      source.buffer = null;
    }
  }

  toggleMute(): ToggleMuteResult {
    const result = this.setMuted(!this.#muted);
    if (result.type === "unavailable") return result;
    return {
      type: "success",
      current: this.#muted ? "muted" : "unmuted",
    };
  }

  /**
   * Disposes the player and releases its resources.
   *
   * The player must not be used after this call.
   */
  dispose(): void {
    this.#disposed = true;
    this.#transportGeneration++;

    if (this.#_sourceNode) {
      this.#_sourceNode.onended = null;
      try {
        this.#_sourceNode.stop();
      } catch {}
      this.#_sourceNode.disconnect();
      this.#_sourceNode = undefined;
    }

    if (this.#_gainNode) {
      this.#_gainNode.disconnect();
      this.#_gainNode = undefined;
    }

    if (this.#_fadeNode) {
      this.#_fadeNode.disconnect();
      this.#_fadeNode = undefined;
    }

    if (this.#_muteNode) {
      this.#_muteNode.disconnect();
      this.#_muteNode = undefined;
    }

    if (this.#_context) {
      const ctx = this.#_context;
      this.#_context = undefined;
      ctx.onstatechange = null;

      if (ctx.state !== "closed") {
        ctx.close().catch((err) => {
          console.error("AudioContext close error:", err);
        });
      }
    }
  }
}

type ValidatedLoop = boolean | { start: number; end: number };

type ValidatedLoadOptions = {
  pitch: number;
  volume: number;
  loop: ValidatedLoop;
};

function parseLoadOptions(options: LoadOptions): ValidatedLoadOptions {
  const { pitch = 1, volume = 1, loop = false } = options;

  return {
    pitch: parsePitch(pitch),
    volume: parseVolume(volume),
    loop: parseLoopOption(loop),
  };
}

function parseVolume(value: number): number {
  if (!isNonNegativeFiniteNumber(value)) {
    throw new RangeError(`volume must be a non-negative finite number: ${value}`);
  }
  return value;
}

function parsePitch(value: number): number {
  if (!isPositiveFiniteNumber(value)) {
    throw new RangeError(`pitch must be a positive finite number: ${value}`);
  }
  return value;
}

function parseLoopOption(loop: NonNullable<LoadOptions["loop"]>): ValidatedLoop {
  if (typeof loop === "boolean") {
    return loop;
  }

  if (!isNonNegativeFiniteNumber(loop.start)) {
    throw new RangeError(`loop.start must be a non-negative finite number: ${loop.start}`);
  }
  if (!isPositiveFiniteNumber(loop.end)) {
    throw new RangeError(`loop.end must be a positive finite number: ${loop.end}`);
  }
  if (loop.start >= loop.end) {
    throw new RangeError(`loop.end (${loop.end}) must be greater than loop.start (${loop.start})`);
  }

  return {
    start: loop.start,
    end: loop.end,
  };
}

function resolveLoopForBuffer(loop: ValidatedLoop, duration: number): ValidatedLoop {
  if (typeof loop === "boolean") {
    return loop;
  }

  if (loop.start >= duration) {
    throw new RangeError(
      `loop.start (${loop.start}) must be less than audio duration (${duration})`,
    );
  }

  return {
    start: loop.start,
    end: Math.min(loop.end, duration),
  };
}
