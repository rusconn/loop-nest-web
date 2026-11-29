import { clamp } from "./math";
import { isFiniteNumber, isNonNegativeFiniteNumber, isPositiveFiniteNumber } from "./type-guard";
import { dispatchTypedEvent } from "../utils/event";

export type AudioPlayerEventMap = {
  end: CustomEvent<{}>;
  "entire-loop": CustomEvent<{}>;
};

type State =
  | "unloaded" //
  | "loading"
  | "loaded"
  | "playing"
  | "paused";

export type LoadOptions = {
  tempo?: number;
  volume?: number;
  loop?: boolean | { start: number; end: number };
};

export type LoadResult =
  | { type: "success" } //
  | { type: "failed"; cause: DOMException }
  | { type: "unsupported" };

type PlayResult =
  | { type: "success" } //
  | { type: "unsupported" };

type PauseResult =
  | { type: "success" } //
  | { type: "unsupported" };

type TogglePlayingResult =
  | { type: "success"; current: "playing" | "paused" } //
  | { type: "unsupported" };

type SeekResult =
  | { type: "success" } //
  | { type: "unsupported" };

type ToggleMuteResult =
  | { type: "success"; current: "muted" | "unmuted" } //
  | { type: "unsupported" };

export class AudioPlayer extends EventTarget {
  #state: State = "unloaded";

  #context: AudioContext | undefined;
  #sourceNode: AudioBufferSourceNode | undefined;
  #gainNode: GainNode | undefined;
  #muteNode: GainNode | undefined;

  #muted = false;

  #audioDuration = 0;
  #accElapsedTime = 0;
  #intervalStartTime = 0;

  get currentTime() {
    if (!this.#context || !this.#sourceNode) {
      return;
    }

    const currentTime = this.#accElapsedTime + this.#intervalElapsedTime();

    if (this.#sourceNode.loop && this.#sourceNode.loopEnd > 0) {
      if (currentTime >= this.#sourceNode.loopEnd) {
        const introDuration = this.#sourceNode.loopStart;
        const loopDuration = this.#sourceNode.loopEnd - this.#sourceNode.loopStart;
        return ((currentTime - introDuration) % loopDuration) + introDuration;
      }
    } else if (this.#audioDuration > 0 && currentTime >= this.#audioDuration) {
      return currentTime % this.#audioDuration;
    }

    return currentTime;
  }

  set volume(volume: number) {
    const value = parseVolume(volume);
    if (!this.#context || !this.#gainNode) {
      return;
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        this.#gainNode.gain.value = value;
        break;
      default:
        break;
    }
  }

  set tempo(tempo: number) {
    const value = parseTempo(tempo);
    if (!this.#context || !this.#sourceNode) {
      return;
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        this.#accElapsedTime = this.currentTime ?? 0;
        this.#intervalStartTime = this.#context.currentTime;
        this.#sourceNode.playbackRate.value = value;
        break;
      default:
        break;
    }
  }

  set muted(muted: boolean) {
    if (!this.#context || !this.#muteNode) {
      return;
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        this.#muted = muted;
        this.#muteNode.gain.value = Number(!muted);
        break;
      default:
        break;
    }
  }

  #intervalElapsedTime() {
    if (!this.#context || !this.#sourceNode) {
      return 0;
    }

    return (
      (this.#context.currentTime - this.#intervalStartTime) * //
      this.#sourceNode.playbackRate.value
    );
  }

  async load(audio: ArrayBuffer, options: LoadOptions): Promise<LoadResult> {
    const validatedOptions = parseLoadOptions(options);

    switch (this.#state) {
      case "unloaded":
      case "loaded":
      case "playing":
      case "paused":
        return await this.#load(audio, validatedOptions);
      default:
        return { type: "unsupported" };
    }
  }

  async #load(audio: ArrayBuffer, options: ValidatedLoadOptions): Promise<LoadResult> {
    if (!this.#context || !this.#gainNode) {
      await this.#init();
    }

    const prevState = this.#state;
    const prevVolume = this.#gainNode?.gain.value ?? 1;
    this.volume = 0;
    this.#state = "loading";

    let buffer: AudioBuffer;
    let loop: ValidatedLoop;
    try {
      // may reject with DOMException
      buffer = await this.#context!.decodeAudioData(audio);
      loop = resolveLoopForBuffer(options.loop, buffer.duration);
    } catch (e) {
      this.#state = prevState;
      this.volume = prevVolume;
      if (e instanceof DOMException) {
        return { type: "failed", cause: e };
      }
      throw e;
    }

    this.#recreateSourceNode({
      type: "load",
      buffer,
      tempo: options.tempo,
      volume: options.volume,
      loop,
    });
    this.#state = "loaded";
    this.#audioDuration = buffer.duration;
    this.#accElapsedTime = 0;
    this.#intervalStartTime = this.#context!.currentTime;

    return { type: "success" };
  }

  async #init() {
    const context = new AudioContext();

    try {
      await context.suspend();
      const gain = new GainNode(context, { gain: 1 });
      const mute = new GainNode(context, { gain: 1 });

      gain //
        .connect(mute)
        .connect(context.destination);

      this.#context = context;
      this.#gainNode = gain;
      this.#muteNode = mute;
    } catch (e) {
      await context.close().catch(() => {});
      throw e;
    }
  }

  async play(): Promise<PlayResult> {
    switch (this.#state) {
      case "loaded":
      case "paused":
        return await this.#play();
      default:
        return { type: "unsupported" };
    }
  }

  async #play(): Promise<PlayResult> {
    if (!this.#context) {
      return { type: "unsupported" };
    }

    await this.#context.resume();
    this.#state = "playing";
    return { type: "success" };
  }

  async pause(): Promise<PauseResult> {
    switch (this.#state) {
      case "playing":
        return await this.#pause();
      default:
        return { type: "unsupported" };
    }
  }

  async #pause(): Promise<PauseResult> {
    if (!this.#context) {
      return { type: "unsupported" };
    }

    await this.#context.suspend();
    this.#state = "paused";
    return { type: "success" };
  }

  async togglePlaying(): Promise<TogglePlayingResult> {
    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        return await this.#togglePlaying();
      default:
        return { type: "unsupported" };
    }
  }

  async #togglePlaying(): Promise<TogglePlayingResult> {
    if (!this.#context) {
      return { type: "unsupported" };
    }

    switch (this.#context.state) {
      case "running":
        return await this.#pauseForToggle();
      case "suspended":
        return await this.#playForToggle();
      default:
        return { type: "unsupported" };
    }
  }

  async #playForToggle() {
    const result = await this.play();
    switch (result.type) {
      case "success":
        return { ...result, current: "playing" } as const;
      default:
        return result;
    }
  }

  async #pauseForToggle() {
    const result = await this.pause();
    switch (result.type) {
      case "success":
        return { ...result, current: "paused" } as const;
      default:
        return result;
    }
  }

  async seekTo(sec: number): Promise<SeekResult> {
    if (!isNonNegativeFiniteNumber(sec)) {
      throw new RangeError(`sec must be a non-negative finite number: ${sec}`);
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        return await this.#seekTo(Math.min(sec, this.#audioDuration));
      default:
        return { type: "unsupported" };
    }
  }

  async seekBy(delta: number): Promise<SeekResult> {
    if (!isFiniteNumber(delta)) {
      throw new RangeError(`delta must be a finite number: ${delta}`);
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused": {
        const offset = clamp((this.currentTime ?? 0) + delta, 0, this.#audioDuration);
        return await this.#seekTo(offset);
      }
      default:
        return { type: "unsupported" };
    }
  }

  async #seekTo(offset: number): Promise<SeekResult> {
    if (!this.#context) {
      return { type: "unsupported" };
    }

    this.#recreateSourceNode({ type: "seek", offset });
    this.#accElapsedTime = offset;
    this.#intervalStartTime = this.#context.currentTime;
    return { type: "success" };
  }

  #recreateSourceNode(args: RecreateSourceNodeArgs) {
    if (!this.#context || !this.#gainNode) {
      throw new Error("bug");
    }

    const oldSource = this.#sourceNode;
    const newSource = this.#context.createBufferSource();

    let offset;
    switch (args.type) {
      case "load": {
        offset = 0;
        const { buffer, tempo, volume, loop } = args;
        newSource.buffer = buffer;
        newSource.playbackRate.value = tempo;
        this.#gainNode.gain.value = volume;
        newSource.loop = Boolean(loop);
        if (!loop) {
          newSource.onended = () => {
            dispatchTypedEvent(this, "end", {});
          };
        }
        if (typeof loop === "object") {
          newSource.loopStart = loop.start;
          newSource.loopEnd = loop.end;
          newSource.onended = async () => {
            await this.seekTo(0);
            dispatchTypedEvent(this, "entire-loop", {});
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

    this.#sourceNode = newSource;
    this.#sourceNode.connect(this.#gainNode);
    this.#sourceNode.start(0, offset);

    if (oldSource) {
      oldSource.onended = null;
      oldSource.disconnect();
      oldSource.buffer = null;
    }
  }

  toggleMute(): ToggleMuteResult {
    if (!this.#context || !this.#muteNode) {
      return { type: "unsupported" };
    }

    switch (this.#state) {
      case "loaded":
      case "playing":
      case "paused":
        this.muted = !this.#muted;
        return {
          type: "success",
          current: this.#muted ? "muted" : "unmuted",
        };
      default:
        return { type: "unsupported" };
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
