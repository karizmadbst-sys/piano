/**
 * Physical PC Keyboard & Mobile Multi-Touch Virtual Fortepiano Input Controller
 *
 * Platform policy:
 *  - PC: Zero virtual piano buttons or keyboards on screen. Plays strictly via
 *    physical keyboard keys synchronized with WebAudio acoustics, 3D Prellmechanik
 *    key/hammer/damper action, and the 3D pianist's hands & fingers.
 *  - Mobile: Shows a dedicated multi-touch virtual piano keyboard with realistic
 *    ivory/ebony keys and an Exit Piano button only while in piano-playing mode.
 */

import {
  FORTEPIANO_MIN_MIDI,
  FORTEPIANO_MAX_MIDI,
  midiToNoteName,
} from "./fortepiano_stage_rig.js";

// Two-tier ergonomic piano layout (2.5+ octaves, shiftable across F1-f3)
// Offsets relative to baseMidi (default C3 = 48)
const PC_KEY_TO_SEMITONE = new Map([
  // Lower row (Z..Slash) -> C3..E4
  ["KeyZ", 0],
  ["KeyS", 1],
  ["KeyX", 2],
  ["KeyD", 3],
  ["KeyC", 4],
  ["KeyV", 5],
  ["KeyG", 6],
  ["KeyB", 7],
  ["KeyH", 8],
  ["KeyN", 9],
  ["KeyJ", 10],
  ["KeyM", 11],
  ["Comma", 12],
  ["KeyL", 13],
  ["Period", 14],
  ["Semicolon", 15],
  ["Slash", 16],

  // Upper row (Q..BracketRight) -> C4..G5
  ["KeyQ", 12],
  ["Digit2", 13],
  ["KeyW", 14],
  ["Digit3", 15],
  ["KeyE", 16],
  ["KeyR", 17],
  ["Digit5", 18],
  ["KeyT", 19],
  ["Digit6", 20],
  ["KeyY", 21],
  ["Digit7", 22],
  ["KeyU", 23],
  ["KeyI", 24],
  ["Digit9", 25],
  ["KeyO", 26],
  ["Digit0", 27],
  ["KeyP", 28],
  ["BracketLeft", 29],
  ["Equal", 30],
  ["BracketRight", 31],
]);

// 10 white keys (C..E) + 7 black keys = 17 keys for crisp multi-touch mobile layout
const MOBILE_WHITE_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
const MOBILE_BLACK_KEYS = [
  { semi: 1, whiteSlotLeft: 1 },  // C# between white 0 and 1
  { semi: 3, whiteSlotLeft: 2 },  // D# between white 1 and 2
  { semi: 6, whiteSlotLeft: 4 },  // F# between white 3 and 4
  { semi: 8, whiteSlotLeft: 5 },  // G# between white 4 and 5
  { semi: 10, whiteSlotLeft: 6 }, // A# between white 5 and 6
  { semi: 13, whiteSlotLeft: 8 }, // C#2 between white 7 and 8
  { semi: 15, whiteSlotLeft: 9 }, // D#2 between white 8 and 9
];

export function detectMobilePlatform() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = String(navigator.userAgent || "");
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  // iPadOS Safari reports MacIntel with multi-touch points
  if (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1) {
    return true;
  }
  const hasCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const hasFine = Boolean(window.matchMedia?.("(pointer: fine)")?.matches);
  const maxTouch = navigator.maxTouchPoints || 0;
  const minDim = Math.min(window.innerWidth || 1280, window.innerHeight || 720);
  return hasCoarse && !hasFine && maxTouch > 0 && minDim <= 900;
}

export class PianoPlayController {
  constructor({
    acoustics,
    fortepianoRig = null,
    pianistRig = null,
    mobileDockEl = null,
    onExitRequested = () => {},
    onNoteActivity = () => {},
    onSustainChange = () => {},
  }) {
    this.acoustics = acoustics;
    this.fortepianoRig = fortepianoRig;
    this.pianistRig = pianistRig;
    this.mobileDockEl = mobileDockEl;
    this.onExitRequested = onExitRequested;
    this.onNoteActivity = onNoteActivity;
    this.onSustainChange = onSustainChange;

    this.isMobile = detectMobilePlatform();
    this.active = false;

    // Default base MIDI C3 (48) on PC; C4 (60) on mobile virtual keyboard
    this.pcBaseMidi = 48;
    this.mobileBaseMidi = 60;
    this.sustainEngaged = false;

    // Maps input source ID ("pc:KeyQ" or "touch:3") -> { midi }
    this._sourceToMidi = new Map();
    // Reference count per MIDI pitch so overlapping sources don't cut each other off
    this._midiRefCounts = new Map();

    // Mobile UI DOM references (created ONLY if isMobile === true)
    this._mobileKeysWrap = null;
    this._mobileKeyEls = new Map();
    this._mobileRangeLabel = null;
    this._mobileSustainBtn = null;

    this._onKeyDownBound = (e) => this._handleKeyDown(e);
    this._onKeyUpBound = (e) => this._handleKeyUp(e);
    this._onBlurBound = () => this.releaseAll();

    window.addEventListener("keydown", this._onKeyDownBound, true);
    window.addEventListener("keyup", this._onKeyUpBound, true);
    window.addEventListener("blur", this._onBlurBound);

    if (this.mobileDockEl) {
      this.mobileDockEl.hidden = true;
      this.mobileDockEl.innerHTML = "";
    }
    if (this.isMobile && this.mobileDockEl) {
      this._buildMobileDock();
    }
  }

  setFortepianoRig(rig) {
    this.fortepianoRig = rig;
  }

  setPianistRig(rig) {
    this.pianistRig = rig;
  }

  refreshPlatform() {
    const nextMobile = detectMobilePlatform();
    if (nextMobile === this.isMobile) return this.isMobile;
    this.isMobile = nextMobile;
    if (!this.isMobile && this.mobileDockEl) {
      this.mobileDockEl.hidden = true;
      this.mobileDockEl.innerHTML = "";
      this._mobileKeysWrap = null;
      this._mobileKeyEls.clear();
    } else if (this.isMobile && this.mobileDockEl && !this._mobileKeysWrap) {
      this._buildMobileDock();
    }
    this._syncMobileDockVisibility();
    return this.isMobile;
  }

  setActive(active) {
    const next = Boolean(active);
    if (this.active === next) {
      this._syncMobileDockVisibility();
      return;
    }
    this.active = next;
    if (!this.active) {
      this.releaseAll();
    } else {
      this.acoustics?.preloadKeySamples?.();
    }
    this._syncMobileDockVisibility();
  }

  _syncMobileDockVisibility() {
    if (!this.mobileDockEl) return;
    // Strictly never render or display virtual piano controls on PC
    if (!this.isMobile || !this.active) {
      this.mobileDockEl.hidden = true;
      return;
    }
    this.mobileDockEl.hidden = false;
    this._syncMobileKeyLabels();
  }

  _triggerSourceDown(sourceId, rawMidi, velocity = 0.84) {
    const midi = Math.round(rawMidi);
    if (midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) return;
    const prev = this._sourceToMidi.get(sourceId);
    if (prev !== undefined) {
      if (prev === midi) return;
      this._triggerSourceUp(sourceId);
    }

    this._sourceToMidi.set(sourceId, midi);
    const count = this._midiRefCounts.get(midi) || 0;
    this._midiRefCounts.set(midi, count + 1);

    if (count === 0) {
      this.acoustics?.playInteractiveNoteOn?.(midi, velocity);
      this.fortepianoRig?.strikeKey?.(midi, velocity);
      this.pianistRig?.noteOn?.(midi, velocity);
      this._setMobileKeyVisual(midi, true);
    }
    this.onNoteActivity(midi, true, velocity);
  }

  _triggerSourceUp(sourceId) {
    const midi = this._sourceToMidi.get(sourceId);
    if (midi === undefined) return;
    this._sourceToMidi.delete(sourceId);

    const count = this._midiRefCounts.get(midi) || 0;
    if (count <= 1) {
      this._midiRefCounts.delete(midi);
      this.acoustics?.playInteractiveNoteOff?.(midi);
      this.fortepianoRig?.releaseKey?.(midi);
      this.pianistRig?.noteOff?.(midi);
      this._setMobileKeyVisual(midi, false);
    } else {
      this._midiRefCounts.set(midi, count - 1);
    }
    this.onNoteActivity(midi, false, 0);
  }

  setSustain(engaged) {
    this._setSustain(engaged);
    return this.sustainEngaged;
  }

  toggleSustain() {
    return this.setSustain(!this.sustainEngaged);
  }

  _setSustain(engaged) {
    const next = Boolean(engaged);
    if (this.sustainEngaged === next) return;
    this.sustainEngaged = next;
    this.acoustics?.setKneeLever?.(next);
    this.pianistRig?.setSustain?.(next);
    if (this._mobileSustainBtn) {
      this._mobileSustainBtn.classList.toggle("active", next);
      this._mobileSustainBtn.setAttribute("aria-pressed", String(next));
    }
    this.onSustainChange(next);
    this.onNoteActivity(-1, next, 0);
  }

  releaseAll() {
    const sources = Array.from(this._sourceToMidi.keys());
    for (const s of sources) {
      this._triggerSourceUp(s);
    }
    this._sourceToMidi.clear();
    this._midiRefCounts.clear();
    this._setSustain(false);
    for (const el of this._mobileKeyEls.values()) {
      el.classList.remove("pressed");
    }
    this.fortepianoRig?.releaseAllKeysAndPedals?.();
    this.pianistRig?.releaseAllNotes?.();
  }

  _shiftPcOctave(deltaOctaves) {
    // Allow shifting cleanly across F1 (29) .. f3 (89)
    const next = Math.max(24, Math.min(60, this.pcBaseMidi + deltaOctaves * 12));
    if (next === this.pcBaseMidi) return;
    // Release PC keys cleanly before changing pitch mapping
    for (const s of Array.from(this._sourceToMidi.keys())) {
      if (s.startsWith("pc:")) this._triggerSourceUp(s);
    }
    this.pcBaseMidi = next;
  }

  _shiftMobileOctave(deltaOctaves) {
    const next = Math.max(36, Math.min(72, this.mobileBaseMidi + deltaOctaves * 12));
    if (next === this.mobileBaseMidi) return;
    for (const s of Array.from(this._sourceToMidi.keys())) {
      if (s.startsWith("ptr:")) this._triggerSourceUp(s);
    }
    this.mobileBaseMidi = next;
    this._syncMobileKeyLabels();
  }

  _handleKeyDown(e) {
    if (!this.active) return;
    if (
      e.target &&
      (e.target.tagName === "INPUT" ||
        e.target.tagName === "TEXTAREA" ||
        e.target.tagName === "SELECT" ||
        e.target.isContentEditable)
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.onExitRequested("escape");
      return;
    }

    if (e.repeat) {
      if (PC_KEY_TO_SEMITONE.has(e.code) || e.code === "Space") {
        e.preventDefault();
      }
      return;
    }

    if (e.code === "Space") {
      e.preventDefault();
      e.stopPropagation();
      this._setSustain(true);
      return;
    }

    if (e.code === "ArrowLeft" || e.code === "Minus") {
      e.preventDefault();
      e.stopPropagation();
      this._shiftPcOctave(-1);
      return;
    }

    if (e.code === "ArrowRight" || e.code === "ShiftRight") {
      if (e.code === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        this._shiftPcOctave(1);
        return;
      }
    }

    const semi = PC_KEY_TO_SEMITONE.get(e.code);
    if (semi !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      const midi = this.pcBaseMidi + semi;
      if (midi >= FORTEPIANO_MIN_MIDI && midi <= FORTEPIANO_MAX_MIDI) {
        this._triggerSourceDown(`pc:${e.code}`, midi, 0.84);
      }
    }
  }

  _handleKeyUp(e) {
    if (!this.active) return;
    if (e.code === "Space") {
      e.preventDefault();
      this._setSustain(false);
      return;
    }
    if (PC_KEY_TO_SEMITONE.has(e.code)) {
      this._triggerSourceUp(`pc:${e.code}`);
    }
  }

  _buildMobileDock() {
    const dock = this.mobileDockEl;
    if (!dock) return;
    dock.innerHTML = "";

    const topBar = document.createElement("div");
    topBar.className = "mobile-piano-toolbar";

    const octGroup = document.createElement("div");
    octGroup.className = "mobile-piano-oct-group";

    const octDownBtn = document.createElement("button");
    octDownBtn.type = "button";
    octDownBtn.className = "mobile-piano-tool-btn";
    octDownBtn.textContent = "\u2039 Oct";
    octDownBtn.setAttribute("aria-label", "Octave down");
    octDownBtn.addEventListener("click", () => this._shiftMobileOctave(-1));

    const rangeLbl = document.createElement("span");
    rangeLbl.className = "mobile-piano-range";
    this._mobileRangeLabel = rangeLbl;

    const octUpBtn = document.createElement("button");
    octUpBtn.type = "button";
    octUpBtn.className = "mobile-piano-tool-btn";
    octUpBtn.textContent = "Oct \u203A";
    octUpBtn.setAttribute("aria-label", "Octave up");
    octUpBtn.addEventListener("click", () => this._shiftMobileOctave(1));

    octGroup.appendChild(octDownBtn);
    octGroup.appendChild(rangeLbl);
    octGroup.appendChild(octUpBtn);

    const sustainBtn = document.createElement("button");
    sustainBtn.type = "button";
    sustainBtn.className = "mobile-piano-tool-btn mobile-piano-sustain-btn";
    sustainBtn.textContent = "Damper";
    sustainBtn.setAttribute("aria-pressed", "false");
    sustainBtn.addEventListener("click", () => this._setSustain(!this.sustainEngaged));
    this._mobileSustainBtn = sustainBtn;

    const exitBtn = document.createElement("button");
    exitBtn.type = "button";
    exitBtn.className = "mobile-piano-exit-btn";
    exitBtn.id = "mobile-piano-exit-btn";
    exitBtn.textContent = "Exit Piano";
    exitBtn.addEventListener("click", () => this.onExitRequested("button"));

    topBar.appendChild(octGroup);
    topBar.appendChild(sustainBtn);
    topBar.appendChild(exitBtn);

    const keybed = document.createElement("div");
    keybed.className = "mobile-piano-keys";
    keybed.setAttribute("role", "group");
    keybed.setAttribute("aria-label", "Interactive Touch Piano Keyboard");
    this._mobileKeysWrap = keybed;
    this._mobileKeyEls.clear();

    const whiteRow = document.createElement("div");
    whiteRow.className = "mobile-piano-white-row";

    for (let i = 0; i < MOBILE_WHITE_SEMITONES.length; i++) {
      const semi = MOBILE_WHITE_SEMITONES[i];
      const keyBtn = document.createElement("div");
      keyBtn.className = "mp-key mp-white";
      keyBtn.dataset.semi = String(semi);

      const lbl = document.createElement("span");
      lbl.className = "mp-key-label";
      keyBtn.appendChild(lbl);

      whiteRow.appendChild(keyBtn);
      this._mobileKeyEls.set(semi, keyBtn);
    }

    const blackLayer = document.createElement("div");
    blackLayer.className = "mobile-piano-black-layer";
    const totalWhites = MOBILE_WHITE_SEMITONES.length;

    for (const bk of MOBILE_BLACK_KEYS) {
      const keyBtn = document.createElement("div");
      keyBtn.className = "mp-key mp-black";
      keyBtn.dataset.semi = String(bk.semi);
      // Position black key centered over boundary between white keys (width ~6.2%)
      keyBtn.style.left = `${(bk.whiteSlotLeft / totalWhites) * 100}%`;
      blackLayer.appendChild(keyBtn);
      this._mobileKeyEls.set(bk.semi, keyBtn);
    }

    keybed.appendChild(whiteRow);
    keybed.appendChild(blackLayer);

    // Multi-touch pointer tracking supporting chords, touch-and-hold, and slide glissando
    const findKeyMidiAtPoint = (clientX, clientY) => {
      const el = document.elementFromPoint(clientX, clientY);
      const keyEl = el ? el.closest?.(".mp-key") : null;
      if (!keyEl || !keybed.contains(keyEl)) return null;
      const semi = Number(keyEl.dataset.semi);
      if (!Number.isFinite(semi)) return null;
      const midi = this.mobileBaseMidi + semi;
      if (midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) return null;
      return midi;
    };

    const activePointers = new Set();

    keybed.addEventListener("pointerdown", (e) => {
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      activePointers.add(e.pointerId);
      const midi = findKeyMidiAtPoint(e.clientX, e.clientY);
      if (midi !== null) {
        this._triggerSourceDown(`ptr:${e.pointerId}`, midi, 0.85);
      }
    });

    this._mobileMoveBound = (e) => {
      if (!this.active || !activePointers.has(e.pointerId)) return;
      e.preventDefault();
      const midi = findKeyMidiAtPoint(e.clientX, e.clientY);
      if (midi !== null) {
        this._triggerSourceDown(`ptr:${e.pointerId}`, midi, 0.82);
      } else {
        this._triggerSourceUp(`ptr:${e.pointerId}`);
      }
    };

    this._mobileUpBound = (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);
      this._triggerSourceUp(`ptr:${e.pointerId}`);
    };

    window.addEventListener("pointermove", this._mobileMoveBound, { passive: false });
    window.addEventListener("pointerup", this._mobileUpBound);
    window.addEventListener("pointercancel", this._mobileUpBound);

    dock.appendChild(topBar);
    dock.appendChild(keybed);
    this._syncMobileKeyLabels();
  }

  _syncMobileKeyLabels() {
    if (!this.isMobile) return;
    const low = Math.max(FORTEPIANO_MIN_MIDI, this.mobileBaseMidi);
    const high = Math.min(FORTEPIANO_MAX_MIDI, this.mobileBaseMidi + 16);
    if (this._mobileRangeLabel) {
      this._mobileRangeLabel.textContent = `${midiToNoteName(low)} \u2013 ${midiToNoteName(high)}`;
    }
    for (const [semi, el] of this._mobileKeyEls.entries()) {
      const midi = this.mobileBaseMidi + semi;
      const inRange = midi >= FORTEPIANO_MIN_MIDI && midi <= FORTEPIANO_MAX_MIDI;
      el.classList.toggle("disabled", !inRange);
      const lbl = el.querySelector(".mp-key-label");
      if (lbl) {
        lbl.textContent = inRange ? midiToNoteName(midi) : "";
      }
    }
  }

  setExternalKeyVisual(midi, pressed) {
    this._setMobileKeyVisual(midi, pressed);
  }

  _setMobileKeyVisual(midi, pressed) {
    if (!this.isMobile) return;
    const semi = midi - this.mobileBaseMidi;
    const el = this._mobileKeyEls.get(semi);
    if (el) {
      el.classList.toggle("pressed", Boolean(pressed));
    }
  }

  dispose() {
    this.releaseAll();
    window.removeEventListener("keydown", this._onKeyDownBound, true);
    window.removeEventListener("keyup", this._onKeyUpBound, true);
    window.removeEventListener("blur", this._onBlurBound);
    if (this._mobileMoveBound) {
      window.removeEventListener("pointermove", this._mobileMoveBound);
      this._mobileMoveBound = null;
    }
    if (this._mobileUpBound) {
      window.removeEventListener("pointerup", this._mobileUpBound);
      window.removeEventListener("pointercancel", this._mobileUpBound);
      this._mobileUpBound = null;
    }
  }
}
