import { Shortcut } from "./shortcut";

export type ShortcutKeyHandlerEventMap = {
  "shortcut-key-handler:toggle-playing": CustomEvent<{}>;
  "shortcut-key-handler:toggle-mute": CustomEvent<{}>;
  "shortcut-key-handler:seek": CustomEvent<{ delta: number }>;
  "shortcut-key-handler:change-volume": CustomEvent<{ delta: number }>;
  "shortcut-key-handler:change-tempo": CustomEvent<{ delta: number }>;
};

export class ShortcutKeyHandler extends EventTarget {
  addEventListener<K extends keyof ShortcutKeyHandlerEventMap>(
    type: K,
    listener: (event: ShortcutKeyHandlerEventMap[K]) => void,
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

  removeEventListener<K extends keyof ShortcutKeyHandlerEventMap>(
    type: K,
    listener: (event: ShortcutKeyHandlerEventMap[K]) => void,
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

  #emit<Type extends keyof ShortcutKeyHandlerEventMap>(
    type: Type,
    detail: ShortcutKeyHandlerEventMap[Type] extends CustomEvent<infer Detail> ? Detail : never,
  ) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  register() {
    document.addEventListener("keydown", this.#handleShortcutKeyDown);
  }

  unregister() {
    document.removeEventListener("keydown", this.#handleShortcutKeyDown);
  }

  #handleShortcutKeyDown = (e: KeyboardEvent) => {
    const shortcut = Shortcut.parse(e);

    if (!shortcut) {
      return;
    }

    e.preventDefault();

    switch (shortcut) {
      case "toggle-playing":
        this.#emit("shortcut-key-handler:toggle-playing", {});
        break;
      case "toggle-mute":
        this.#emit("shortcut-key-handler:toggle-mute", {});
        break;
      case "seek-backward":
        this.#emit("shortcut-key-handler:seek", { delta: -5 });
        break;
      case "seek-forward":
        this.#emit("shortcut-key-handler:seek", { delta: 5 });
        break;
      case "down-volume":
        this.#emit("shortcut-key-handler:change-volume", { delta: -0.05 });
        break;
      case "up-volume":
        this.#emit("shortcut-key-handler:change-volume", { delta: 0.05 });
        break;
      case "down-tempo":
        this.#emit("shortcut-key-handler:change-tempo", { delta: -0.01 });
        break;
      case "up-tempo":
        this.#emit("shortcut-key-handler:change-tempo", { delta: 0.01 });
        break;
      default:
        shortcut satisfies never;
    }
  };
}
