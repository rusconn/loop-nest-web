import { clamp } from "./math";
import { isFiniteNumber, isNonNegativeFiniteNumber, isPositiveFiniteNumber } from "./type-guard";

const GAIN_SMOOTHING_TIME_SEC = 0.03;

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
  tempo?: number;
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

type AudioNodes = {
  context: AudioContext;
  source: AudioBufferSourceNode;
  gain: GainNode;
  mute: GainNode;
};

/**
 * A generic audio player.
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
  #ended = false;
  #disposed = false;

  // basically, use #nodes()
  #_context: AudioContext | undefined;
  #_sourceNode: AudioBufferSourceNode | undefined;
  #_gainNode: GainNode | undefined;
  #_muteNode: GainNode | undefined;

  #audioDuration = 0;
  #accElapsedTime = 0;
  #intervalStartTime = 0;

  async #init() {
    const context = new AudioContext();

    try {
      await context.suspend();
      const gain = new GainNode(context, { gain: 1 });
      const mute = new GainNode(context, { gain: 1 });

      gain //
        .connect(mute)
        .connect(context.destination);

      // set after suspend() so initialization does not dispatch "paused"
      context.onstatechange = () => {
        this.#dispatchContextState(context.state);
      };

      this.#_context = context;
      this.#_gainNode = gain;
      this.#_muteNode = mute;
    } catch (e) {
      await context.close().catch(() => {});
      throw e;
    }
  }

  get #nodes(): AudioNodes | undefined {
    const context = this.#_context;
    const source = this.#_sourceNode;
    const gain = this.#_gainNode;
    const mute = this.#_muteNode;

    if (!context || !source || !gain || !mute) {
      return;
    }

    return { context, source, gain, mute };
  }

  get currentTime() {
    const nodes = this.#nodes;
    if (!nodes) return;

    if (this.#ended) {
      return this.#audioDuration;
    }

    const currentTime = this.#accElapsedTime + this.#intervalElapsedTime(nodes);

    if (nodes.source.loop && nodes.source.loopEnd > 0) {
      if (currentTime >= nodes.source.loopEnd) {
        const introDuration = nodes.source.loopStart;
        const loopDuration = nodes.source.loopEnd - nodes.source.loopStart;
        return ((currentTime - introDuration) % loopDuration) + introDuration;
      }
    } else if (nodes.source.loop) {
      // whole-track loop: wrap around
      if (this.#audioDuration > 0 && currentTime >= this.#audioDuration) {
        return currentTime % this.#audioDuration;
      }
    } else if (currentTime >= this.#audioDuration) {
      // not looping: clamp at the end
      return this.#audioDuration;
    }

    return currentTime;
  }

  get duration() {
    const nodes = this.#nodes;
    if (!nodes) return;

    return this.#audioDuration;
  }

  get volume() {
    return this.#volume;
  }

  get tempo() {
    const nodes = this.#nodes;
    if (!nodes) return;

    return nodes.source.playbackRate.value;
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

  setVolume(volume: number): SettingResult {
    const value = parseVolume(volume);

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#volume = value;
    nodes.gain.gain.setTargetAtTime(value, nodes.context.currentTime, GAIN_SMOOTHING_TIME_SEC);
    return { type: "success" };
  }

  setTempo(tempo: number): SettingResult {
    const value = parseTempo(tempo);

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#setTimeBase(this.currentTime ?? 0, nodes.context);
    nodes.source.playbackRate.value = value;
    return { type: "success" };
  }

  setMuted(muted: boolean): SettingResult {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    this.#muted = muted;
    nodes.mute.gain.setTargetAtTime(
      Number(!muted),
      nodes.context.currentTime,
      GAIN_SMOOTHING_TIME_SEC,
    );
    return { type: "success" };
  }

  #intervalElapsedTime({ context, source }: AudioNodes) {
    return (
      (context.currentTime - this.#intervalStartTime) * //
      source.playbackRate.value
    );
  }

  #setTimeBase(elapsed: number, context: AudioContext) {
    this.#accElapsedTime = elapsed;
    this.#intervalStartTime = context.currentTime;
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

  #dispatchContextState(state: AudioContextState) {
    switch (state) {
      case "running":
        this.#dispatchPlaybackState("playing");
        break;
      case "suspended":
        this.#dispatchPlaybackState("paused");
        break;
      case "interrupted":
        this.#dispatchPlaybackState("interrupted");
        break;
      case "closed":
        // no corresponding PlaybackState
        break;
      default:
        state satisfies never;
    }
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
      if (!this.#_context || !this.#_gainNode) {
        await this.#init();
      }

      if (this.#disposed) {
        // disposed while initializing; release the initialized resources
        this.dispose();
        return { type: "unavailable", reason: "invalid-state" };
      }

      const context = this.#_context;
      const gain = this.#_gainNode;
      if (!context || !gain) {
        throw new Error("bug");
      }
      const prevVolume = this.#volume;
      gain.gain.value = 0;

      let buffer: AudioBuffer;
      let loop: ValidatedLoop;
      try {
        // may reject with DOMException
        buffer = await context.decodeAudioData(audio);
        loop = resolveLoopForBuffer(options.loop, buffer.duration);
      } catch (e) {
        gain.gain.value = prevVolume;
        if (e instanceof DOMException || e instanceof RangeError) {
          return { type: "failed", cause: e };
        }
        throw e;
      }

      if (this.#disposed) {
        return { type: "unavailable", reason: "invalid-state" };
      }

      this.#recreateSourceNode({
        type: "load",
        buffer,
        tempo: options.tempo,
        volume: options.volume,
        loop,
      });
      this.#ended = false;
      this.#audioDuration = buffer.duration;
      this.#setTimeBase(0, context);

      return { type: "success", duration: buffer.duration };
    } finally {
      this.#loading = false;
    }
  }

  async play(): Promise<PlayResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    if (this.#ended) {
      // an ended source cannot be restarted; recreate it from the beginning
      await this.#seekTo(0, nodes.context);
    }

    switch (nodes.context.state) {
      case "running":
        return { type: "success" };
      case "suspended":
        try {
          await nodes.context.resume();
          return { type: "success" };
        } catch {
          return { type: "unavailable", reason: "invalid-state" };
        }
      case "interrupted":
        try {
          await nodes.context.resume();
          return { type: "success" };
        } catch {
          return { type: "unavailable", reason: "invalid-state" };
        }
      default:
        return { type: "unavailable", reason: "invalid-state" };
    }
  }

  async pause(): Promise<PauseResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }
    switch (nodes.context.state) {
      case "suspended":
      case "interrupted":
        return { type: "success" };
      case "running":
        await nodes.context.suspend();
        return { type: "success" };
      default:
        return { type: "unavailable", reason: "invalid-state" };
    }
  }

  async togglePlaying(): Promise<TogglePlayingResult> {
    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    if (this.#ended) {
      // toggling an ended player means playing from the beginning
      const result = await this.play();
      return result.type === "success" ? { type: "success", current: "playing" } : result;
    }

    switch (nodes.context.state) {
      case "running":
        await nodes.context.suspend();
        return { type: "success", current: "paused" };
      case "suspended":
        try {
          await nodes.context.resume();
          return { type: "success", current: "playing" };
        } catch {
          return { type: "unavailable", reason: "invalid-state" };
        }
      case "interrupted":
        try {
          await nodes.context.resume();
          return { type: "success", current: "playing" };
        } catch {
          return { type: "unavailable", reason: "invalid-state" };
        }
      default:
        return { type: "unavailable", reason: "invalid-state" };
    }
  }

  async seekTo(sec: number): Promise<SeekResult> {
    if (!isNonNegativeFiniteNumber(sec)) {
      throw new RangeError(`sec must be a non-negative finite number: ${sec}`);
    }

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    return await this.#seekTo(Math.min(sec, this.#audioDuration), nodes.context);
  }

  async seekBy(delta: number): Promise<SeekResult> {
    if (!isFiniteNumber(delta)) {
      throw new RangeError(`delta must be a finite number: ${delta}`);
    }

    if (this.#loading) {
      return { type: "unavailable", reason: "loading" };
    }

    const nodes = this.#nodes;
    if (!nodes) {
      return { type: "unavailable", reason: "not-ready" };
    }

    const offset = clamp((this.currentTime ?? 0) + delta, 0, this.#audioDuration);
    return await this.#seekTo(offset, nodes.context);
  }

  async #seekTo(offset: number, context: AudioContext): Promise<SeekResult> {
    if (this.#ended && offset >= this.#audioDuration) {
      // already at the end; nothing to play
      return { type: "success" };
    }

    const wasEnded = this.#ended;
    this.#recreateSourceNode({ type: "seek", offset });
    this.#setTimeBase(offset, context);
    this.#ended = false;

    if (wasEnded && context.state === "running") {
      // the recreated source starts playing, but the context state does not change
      this.#dispatchPlaybackState("playing");
    }

    return { type: "success" };
  }

  #recreateSourceNode(args: RecreateSourceNodeArgs) {
    if (!this.#_context || !this.#_gainNode) {
      throw new Error("bug");
    }

    const oldSource = this.#_sourceNode;
    const newSource = this.#_context.createBufferSource();

    let offset;
    switch (args.type) {
      case "load": {
        offset = 0;
        const { buffer, tempo, loop } = args;
        newSource.buffer = buffer;
        newSource.playbackRate.value = tempo;
        newSource.loop = Boolean(loop);
        if (!loop) {
          newSource.onended = () => {
            this.#ended = true;
            this.#dispatchPlaybackState("paused");
            this.#emit("audio-player:ended", {});
          };
        }
        if (typeof loop === "object") {
          newSource.loopStart = loop.start;
          newSource.loopEnd = loop.end;
          newSource.onended = async () => {
            await this.seekTo(0);
            this.#emit("audio-player:looped", {});
          };
        }
        break;
      }
      case "seek":
        if (!oldSource) {
          throw new Error("bug");
        }
        offset = args.offset;
        newSource.buffer = oldSource.buffer;
        newSource.playbackRate.value = oldSource.playbackRate.value;
        newSource.loop =
          oldSource.loopEnd !== 0 //
            ? offset <= oldSource.loopEnd
            : oldSource.loop;
        newSource.loopStart = oldSource.loopStart;
        newSource.loopEnd = oldSource.loopEnd;
        newSource.onended = oldSource.onended;
        break;
      default:
        args satisfies never;
    }

    if (oldSource) {
      oldSource.onended = null;
      try {
        oldSource.stop();
      } catch {}
      oldSource.disconnect();
      oldSource.buffer = null;
    }

    if (args.type === "load") {
      this.#volume = args.volume;
      this.#_gainNode.gain.value = args.volume;
    }

    this.#_sourceNode = newSource;
    this.#_sourceNode.connect(this.#_gainNode);
    this.#_sourceNode.start(0, offset);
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
  tempo: number;
  volume: number;
  loop: ValidatedLoop;
};

type RecreateSourceNodeArgs =
  | RecreateSourceNodeForLoadArgs //
  | RecreateSourceNodeForSeekArgs;

type RecreateSourceNodeForLoadArgs = ValidatedLoadOptions & {
  type: "load";
  buffer: AudioBuffer;
};

type RecreateSourceNodeForSeekArgs = {
  type: "seek";
  offset: number;
};

function parseLoadOptions(options: LoadOptions): ValidatedLoadOptions {
  const { tempo = 1, volume = 1, loop = false } = options;

  return {
    tempo: parseTempo(tempo),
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

function parseTempo(value: number): number {
  if (!isPositiveFiniteNumber(value)) {
    throw new RangeError(`tempo must be a positive finite number: ${value}`);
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
