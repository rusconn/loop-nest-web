import { dispatchTypedEvent } from "../../utils/event";

export class PitchControlElement extends HTMLElement {
  #pitchButton!: HTMLButtonElement;
  #pitchBar!: HTMLInputElement;
  #popupPitchText!: HTMLSpanElement;

  connectedCallback() {
    const popup = this.querySelector(".popup")!;
    this.#pitchButton = popup.querySelector(".pitch-button")!;
    this.#pitchBar = popup.querySelector(".pitch-bar")!;
    this.#popupPitchText = popup.querySelector(".pitch-text")!;

    this.#pitchButton.addEventListener("click", () => {
      dispatchTypedEvent(this, "pitch-control:reset", {});
    });

    this.#pitchBar.addEventListener("input", (e) => {
      const input = e.currentTarget as HTMLInputElement;
      const value = Number(input.value) / 100;
      dispatchTypedEvent(this, "pitch-control:seek", { pitch: value });
    });
  }

  set pitch(pitch: number) {
    const pitchValue = Math.round(pitch * 100).toString();
    this.#pitchBar.value = pitchValue;
    this.#popupPitchText.textContent = pitchValue;
  }
}
