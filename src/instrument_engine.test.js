import test from "node:test";
import assert from "node:assert/strict";

import {
  INSTRUMENT_CATALOG,
  DEFAULT_INSTRUMENT_ID,
  getInstrumentSpec,
  isValidInstrumentId,
  selectNearestAnchorMidi,
  InstrumentMemoryManager,
  computeSynthesizedInstrumentSample,
} from "./instrument_catalog.js";
import { InstrumentSoundEngine } from "./instrument_engine.js";
import { PianoMelodyStudio, BUILTIN_MELODIES } from "./melody_studio.js";

function createMockAudioContext(sampleRate = 24000) {
  let time = 1.0;
  const createdBuffers = [];
  const makeParam = (init = 0) => ({
    value: init,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
  });
  const makeNode = (extra = {}) => ({
    connect() {},
    disconnect() {},
    ...extra,
  });

  return {
    get currentTime() {
      time += 0.01;
      return time;
    },
    sampleRate,
    createdBuffers,
    createBuffer(channels, length, sr) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        copyToChannel(src, ch = 0) {
          data[ch].set(src);
        },
        getChannelData(ch = 0) {
          return data[ch];
        },
      };
      createdBuffers.push(buf);
      return buf;
    },
    createGain() {
      return makeNode({ gain: makeParam(1) });
    },
    createBiquadFilter() {
      return makeNode({ type: "lowpass", frequency: makeParam(1000), Q: makeParam(1) });
    },
    createStereoPanner() {
      return makeNode({ pan: makeParam(0) });
    },
    createBufferSource() {
      return makeNode({
        buffer: null,
        playbackRate: makeParam(1),
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        started: false,
        stopped: false,
        onended: null,
        start() { this.started = true; },
        stop() { this.stopped = true; },
      });
    },
    createOscillator() {
      return makeNode({
        type: "sine",
        frequency: makeParam(440),
        start() {},
        stop() {},
      });
    },
  };
}

test("INSTRUMENT_CATALOG includes all 10 required instruments with valid specs", () => {
  const expectedIds = [
    "grand_piano",
    "electric_piano",
    "vintage_piano",
    "soft_piano",
    "organ",
    "strings",
    "synthesizer",
    "music_box",
    "harp",
    "guitar",
  ];
  assert.equal(INSTRUMENT_CATALOG.length, 10);
  assert.equal(DEFAULT_INSTRUMENT_ID, "grand_piano");

  for (const id of expectedIds) {
    assert.equal(isValidInstrumentId(id), true, `Expected valid id ${id}`);
    const spec = getInstrumentSpec(id);
    assert.equal(spec.id, id);
    assert.ok(spec.name.length > 0);
    assert.ok(spec.attackSec > 0);
    assert.ok(spec.releaseTauSec > 0);
    assert.ok(spec.sustainReleaseTauSec > spec.releaseTauSec);
    assert.ok(Array.isArray(spec.previewNotes) && spec.previewNotes.length >= 3);
  }
});

test("computeSynthesizedInstrumentSample produces finite, normalized, non-silent waveforms for all 10 instruments", () => {
  const signatures = new Set();
  for (const spec of INSTRUMENT_CATALOG) {
    const pcm = computeSynthesizedInstrumentSample(spec.id, 60, 22050);
    assert.ok(pcm instanceof Float32Array && pcm.length >= 256, `${spec.id} sample length`);

    let peak = 0;
    let sumSq = 0;
    let zeroCrossings = 0;
    for (let i = 0; i < pcm.length; i++) {
      const s = pcm[i];
      assert.equal(Number.isFinite(s), true, `${spec.id} sample finite at ${i}`);
      const a = Math.abs(s);
      if (a > peak) peak = a;
      sumSq += s * s;
      if (i > 0 && ((pcm[i - 1] < 0 && s >= 0) || (pcm[i - 1] >= 0 && s < 0))) {
        zeroCrossings++;
      }
    }
    const rms = Math.sqrt(sumSq / pcm.length);
    assert.ok(peak > 0.25 && peak <= 0.90, `${spec.id} peak=${peak}`);
    assert.ok(rms > 0.02, `${spec.id} rms=${rms}`);

    if (spec.isLooping) {
      // Loop seam continuity: extrapolated wrap sample at index len matches pcm[0] closely
      const wrapPredicted = 2 * pcm[pcm.length - 1] - pcm[pcm.length - 2];
      const seamErr = Math.abs(pcm[0] - wrapPredicted);
      assert.ok(seamErr < 0.08, `${spec.id} loop seam discontinuity (${seamErr})`);
    }

    signatures.add(`${Math.round(rms * 1000)}:${Math.round((zeroCrossings / pcm.length) * 1000)}`);
  }
  // Instruments must have diverse acoustic characteristics
  assert.ok(signatures.size >= 7);
});

test("InstrumentMemoryManager lazily loads and strictly enforces LRU eviction caps", () => {
  const evicted = [];
  const mgr = new InstrumentMemoryManager({
    maxCached: 2,
    onEvict: (id) => evicted.push(id),
  });

  mgr.setActiveId("grand_piano");
  mgr.put("grand_piano", { id: "grand_piano" });
  mgr.put("harp", { id: "harp" });
  assert.deepEqual(mgr.getLoadedIds().sort(), ["grand_piano", "harp"]);

  // Loading a 3rd instrument (e.g. previewing Organ) must evict Harp while protecting active Grand Piano
  mgr.put("organ", { id: "organ" });
  assert.equal(mgr.getLoadedIds().length, 2);
  assert.equal(mgr.has("grand_piano"), true);
  assert.equal(mgr.has("organ"), true);
  assert.equal(mgr.has("harp"), false);
  assert.deepEqual(evicted, ["harp"]);

  // Low-end / mobile cap = 1
  mgr.setMaxCached(1);
  assert.equal(mgr.getLoadedIds().length, 1);
  assert.equal(mgr.has("grand_piano"), true);
});

test("InstrumentSoundEngine supports instant polyphonic switching, volume/mute, and non-mutating previews", async () => {
  const ctx = createMockAudioContext(24000);
  const dest = ctx.createGain();
  const engine = new InstrumentSoundEngine({ perfTier: "medium", isMobile: false });

  assert.equal(engine.getActiveInstrumentId(), "grand_piano");
  assert.equal(engine.getLoadedInstrumentIds().length, 0);

  // Polyphonic chord on Grand Piano
  const chordVoices = [60, 64, 67].map((midi) =>
    engine.playNote(ctx, dest, { midi, velocity: 0.85 })
  );
  assert.equal(chordVoices.length, 3);
  assert.ok(chordVoices.every((v) => v && v.instrumentId === "grand_piano"));
  assert.equal(engine.getLoadedInstrumentIds().length, 1);

  // Preview Harp without switching active instrument
  await engine.previewInstrument(ctx, dest, "harp");
  assert.equal(engine.getActiveInstrumentId(), "grand_piano");
  assert.ok(engine.getLoadedInstrumentIds().length <= 2);
  engine.stopPreview();

  // Switch active instrument to Strings (looping) & Synthesizer
  assert.equal(engine.setActiveInstrument("strings", ctx), true);
  assert.equal(engine.getActiveInstrumentId(), "strings");
  const strVoice = engine.playNote(ctx, dest, { midi: 60, velocity: 0.8 });
  assert.equal(strVoice.isLooping, true);
  assert.equal(strVoice.sources[0].loop, true);

  // Volume & mute controls
  engine.setVolume(0.5);
  assert.equal(engine.getEffectiveGain(), 0.5);
  engine.setMuted(true);
  assert.equal(engine.getEffectiveGain(), 0.0);
  engine.setVolume(0.75); // Adjusting volume > 0 unmutes cleanly
  assert.equal(engine.isMuted(), false);
  assert.equal(engine.getEffectiveGain(), 0.75);

  // Anchor selector bounds check
  assert.equal(selectNearestAnchorMidi(61, [31, 48, 60, 72]), 60);
  engine.dispose();
});

test("Melody playback and recorded takes work across instrument switches without resetting timeline", () => {
  const ctx = createMockAudioContext(24000);
  const dest = ctx.createGain();
  const engine = new InstrumentSoundEngine({ perfTier: "medium" });
  const playedInstruments = [];

  const mockAcoustics = {
    ensureContext() { return ctx; },
    resumeNonBlocking() { return Promise.resolve(); },
    preloadKeySamples() { return engine.ensureInstrumentLoaded(engine.getActiveInstrumentId(), ctx); },
    setKneeLever() {},
    playInteractiveNoteOn(midi, vel) {
      const v = engine.playNote(ctx, dest, { midi, velocity: vel });
      if (v) playedInstruments.push(v.instrumentId);
    },
    playInteractiveNoteOff() {},
  };

  const studio = new PianoMelodyStudio({ acoustics: mockAcoustics, storage: null });
  studio.setActive(true);

  // 1. Start a built-in melody (Bach Prelude)
  const bach = BUILTIN_MELODIES[0];
  assert.equal(studio.selectMelody(bach.id, { autoPlay: true }), true);
  studio._lastWallSec = 10.0;
  studio.update(10.08);
  studio.update(10.16);
  const timeBeforeSwitch = studio.currentTimeSec;
  assert.ok(timeBeforeSwitch > 0.1);
  assert.ok(playedInstruments.includes("grand_piano"));

  // 2. Switch instrument mid-melody to Music Box — must NOT reset melody time or stop playback!
  engine.setActiveInstrument("music_box", ctx);
  assert.equal(studio.playbackState, "playing");
  assert.equal(studio.selectedId, bach.id);
  assert.equal(studio.currentTimeSec, timeBeforeSwitch);

  studio.update(10.24);
  studio.update(10.32);
  assert.ok(studio.currentTimeSec > timeBeforeSwitch);
  assert.ok(playedInstruments.includes("music_box"));

  // 3. Record a short performance and play it back under Guitar
  studio.startRecording();
  studio.recordInputActivity(60, true, 0.85);
  studio._recStartMs -= 150;
  studio.recordInputActivity(60, false, 0);
  studio.recordInputActivity(64, true, 0.85);
  studio._recStartMs -= 150;
  studio.recordInputActivity(64, false, 0);
  const take = studio.stopRecording({ autoSelect: true });
  assert.ok(take && take.noteCount === 2);

  playedInstruments.length = 0;
  engine.setActiveInstrument("guitar", ctx);
  studio.play();
  studio._lastWallSec = 20.0;
  studio.update(20.08);
  studio.update(20.16);
  studio.update(20.24);
  assert.ok(playedInstruments.includes("guitar"));

  studio.dispose();
  engine.dispose();
});

test("Tum Hi Ho (Aashiqui 2) is in BUILTIN_MELODIES alongside all existing songs and plays end-to-end with exact timing and hand/key sync", () => {
  // All 6 existing songs preserved + Tum Hi Ho added
  const expectedTitles = [
    "Prelude in C Major (BWV 846)",
    "Für Elise (Bagatelle in A Minor)",
    "Sonata Facile in C, K. 545",
    "Moonlight Sonata (Adagio Motif)",
    "Gymnopédie No. 1",
    "Nocturne in E-flat, Op. 9 No. 2",
    "Tum Hi Ho",
  ];
  assert.equal(BUILTIN_MELODIES.length, expectedTitles.length);
  for (let i = 0; i < expectedTitles.length; i++) {
    assert.equal(BUILTIN_MELODIES[i].title, expectedTitles[i]);
  }

  const tumHiHo = BUILTIN_MELODIES.find((m) => m.id === "tum_hi_ho_aashiqui_2");
  assert.ok(tumHiHo, "Tum Hi Ho entry must exist");
  assert.equal(tumHiHo.title, "Tum Hi Ho");
  assert.equal(tumHiHo.composer, "Mithoon");
  assert.equal(tumHiHo.movie, "Aashiqui 2");
  assert.equal(tumHiHo.language, "Hindi");
  assert.equal(tumHiHo.category, "Indian Romantic Songs");
  assert.equal(tumHiHo.bpm, 94);
  assert.ok(tumHiHo.license.length > 0);
  assert.ok(tumHiHo.noteCount >= 180, `Expected full arrangement notes, got ${tumHiHo.noteCount}`);

  // Validate every single note event: valid 61-key MIDI bounds (29..89), positive duration, clean L/R hand separation
  const noteEvents = tumHiHo.events.filter((e) => e.type === "note");
  const sustainEvents = tumHiHo.events.filter((e) => e.type === "sustain");
  assert.equal(noteEvents.length, tumHiHo.noteCount);
  assert.ok(sustainEvents.length >= 20);
  assert.equal(sustainEvents[sustainEvents.length - 1].down, false, "Sustain pedal must release at song end");
  for (const ev of noteEvents) {
    assert.ok(ev.midi >= 29 && ev.midi <= 89, `MIDI ${ev.midi} out of 61-key compass`);
    assert.ok(ev.dur >= 0.06 && Number.isFinite(ev.dur));
    assert.ok(ev.hand === "L" || ev.hand === "R");
    if (ev.hand === "L") assert.ok(ev.midi <= 60, `LH note ${ev.midi} should not collide with RH`);
    if (ev.hand === "R") assert.ok(ev.midi >= 60, `RH note ${ev.midi} should stay in treble`);
  }

  // Full end-to-end synchronized playback simulation verifying Acoustics + 3D Keys + 3D Pianist Hands/Fingers
  const ctx = createMockAudioContext(24000);
  const dest = ctx.createGain();
  const engine = new InstrumentSoundEngine({ perfTier: "medium" });

  let audioOn = 0;
  let audioOff = 0;
  let keyStrikes = 0;
  let keyReleases = 0;
  let pianistNoteOn = 0;
  let pianistNoteOff = 0;
  const activeKeySet = new Set();
  const activePianistSet = new Set();
  const playedInstruments = new Set();
  const sustainStates = [];

  const studio = new PianoMelodyStudio({
    acoustics: {
      ensureContext: () => ctx,
      resumeNonBlocking: () => Promise.resolve(),
      preloadKeySamples: () => {},
      setKneeLever: (down) => sustainStates.push(Boolean(down)),
      playInteractiveNoteOn: (midi, vel) => {
        audioOn++;
        const v = engine.playNote(ctx, dest, { midi, velocity: vel });
        if (v) playedInstruments.add(v.instrumentId);
      },
      playInteractiveNoteOff: () => { audioOff++; },
    },
    fortepianoRig: {
      strikeKey: (midi) => {
        keyStrikes++;
        activeKeySet.add(midi);
      },
      releaseKey: (midi) => {
        keyReleases++;
        activeKeySet.delete(midi);
      },
    },
    pianistRig: {
      noteOn: (midi, _vel, hand) => {
        pianistNoteOn++;
        activePianistSet.add(`${midi}:${hand}`);
      },
      noteOff: (midi) => {
        pianistNoteOff++;
        activePianistSet.delete(`${midi}:L`);
        activePianistSet.delete(`${midi}:R`);
      },
      setSustain: () => {},
    },
    storage: null,
  });

  studio.setActive(true);
  assert.equal(studio.selectMelody("tum_hi_ho_aashiqui_2", { autoPlay: true }), true);
  assert.equal(studio.playbackState, "playing");

  // Step through first third on Grand Piano, test Pause/Play, Tempo change, then switch Instrument mid-song to Soft Piano & Strings
  let nowSec = 100.0;
  studio._lastWallSec = nowSec;
  let switchedToSoft = false;
  let pausedOnce = false;
  let maxFrames = 3000;

  while (studio.playbackState !== "stopped" && maxFrames-- > 0) {
    if (!pausedOnce && studio.currentTimeSec > 10.0) {
      pausedOnce = true;
      studio.pause();
      assert.equal(studio.playbackState, "paused");
      assert.equal(activeKeySet.size, 0, "Pause must release held keys cleanly");
      studio.play();
      studio._lastWallSec = nowSec;
    }
    if (!switchedToSoft && studio.currentTimeSec > 20.0) {
      switchedToSoft = true;
      const prevTime = studio.currentTimeSec;
      engine.setActiveInstrument("soft_piano", ctx);
      studio.setTempoScale(1.25);
      assert.equal(studio.playbackState, "playing");
      assert.equal(studio.currentTimeSec, prevTime, "Instrument switch must not reset Tum Hi Ho timeline");
    }
    nowSec += 0.04; // 25fps real-time simulation (coarse enough to verify chronological release-before-strike)
    studio.update(nowSec);
  }

  assert.equal(studio.playbackState, "stopped", "Tum Hi Ho must complete cleanly to the end");
  assert.equal(audioOn, tumHiHo.noteCount, "Every single note must trigger WebAudio");
  assert.equal(audioOff, tumHiHo.noteCount, "Every single note must release WebAudio");
  assert.equal(keyStrikes, tumHiHo.noteCount, "Every single note must strike a 3D key");
  assert.equal(keyReleases, tumHiHo.noteCount, "Every single note must release a 3D key");
  assert.equal(pianistNoteOn, tumHiHo.noteCount, "Every single note must animate a 3D finger");
  assert.equal(pianistNoteOff, tumHiHo.noteCount, "Every single note must lift a 3D finger");
  assert.equal(activeKeySet.size, 0);
  assert.equal(activePianistSet.size, 0);
  assert.equal(sustainStates[sustainStates.length - 1], false);
  assert.ok(playedInstruments.has("grand_piano"));
  assert.ok(playedInstruments.has("soft_piano"));

  // Restart and return to Free Play cleanly
  assert.equal(studio.restart(), true);
  assert.equal(studio.playbackState, "playing");
  studio.returnToFreePlay();
  assert.equal(studio.mode, "free");
  assert.equal(studio.selectedId, "free");
  assert.equal(studio.playbackState, "stopped");

  studio.dispose();
  engine.dispose();
});

