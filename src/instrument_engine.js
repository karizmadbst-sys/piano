/**
 * Multi-Instrument WebAudio Sound Engine
 *
 * Manages lazy per-instrument AudioBuffer generation, strict LRU memory caps,
 * low-latency polyphonic voice playback (one-shot & seamless looping),
 * preview arpeggios, and master volume / mute controls.
 */

import {
  INSTRUMENT_CATALOG,
  DEFAULT_INSTRUMENT_ID,
  ANCHOR_MIDIS_FULL,
  ANCHOR_MIDIS_COMPACT,
  getInstrumentSpec,
  isValidInstrumentId,
  selectNearestAnchorMidi,
  InstrumentMemoryManager,
  computeSynthesizedInstrumentSample,
} from "./instrument_catalog.js";
import {
  FORTEPIANO_MIN_MIDI,
  FORTEPIANO_MAX_MIDI,
  foldMidiIntoFortepianoCompass,
} from "./fortepiano_stage_rig.js";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class InstrumentSoundEngine {
  constructor({
    activeInstrumentId = DEFAULT_INSTRUMENT_ID,
    volume = 0.85,
    muted = false,
    perfTier = "high",
    isMobile = false,
    onInstrumentChange = () => {},
    onVolumeChange = () => {},
    onPreviewStateChange = () => {},
  } = {}) {
    this.activeInstrumentId = isValidInstrumentId(activeInstrumentId)
      ? activeInstrumentId
      : DEFAULT_INSTRUMENT_ID;
    this.volume = clamp(Number(volume) || 0.85, 0, 1);
    this.muted = Boolean(muted);
    this.perfTier = perfTier || "high";
    this.isMobile = Boolean(isMobile);

    this.onInstrumentChange = onInstrumentChange;
    this.onVolumeChange = onVolumeChange;
    this.onPreviewStateChange = onPreviewStateChange;

    this.memory = new InstrumentMemoryManager({
      maxCached: this._computeMaxCached(),
      onEvict: (_evictedId, bank) => {
        if (bank?.buffers) {
          bank.buffers.clear();
        }
      },
    });
    this.memory.setActiveId(this.activeInstrumentId);

    this._loadingPromises = new Map();
    this._previewState = {
      instrumentId: null,
      timers: [],
      voices: [],
    };
  }

  _computeMaxCached() {
    if (this.perfTier === "low" || this.isMobile) return 1;
    return 2;
  }

  _getAnchorMidis() {
    if (this.perfTier === "low" || this.isMobile) {
      return ANCHOR_MIDIS_COMPACT;
    }
    return ANCHOR_MIDIS_FULL;
  }

  _getSynthesisSampleRate(ctx) {
    const ctxSr = ctx?.sampleRate || 44100;
    if (this.perfTier === "low" || this.isMobile) {
      return Math.min(22050, ctxSr);
    }
    return Math.min(32000, ctxSr);
  }

  setPerformanceProfile(tier, isMobile = false) {
    this.perfTier = tier || "high";
    this.isMobile = Boolean(isMobile);
    this.memory.setMaxCached(this._computeMaxCached());
  }

  getInstruments() {
    return INSTRUMENT_CATALOG;
  }

  getActiveInstrument() {
    return getInstrumentSpec(this.activeInstrumentId);
  }

  getActiveInstrumentId() {
    return this.activeInstrumentId;
  }

  getLoadedInstrumentIds() {
    return this.memory.getLoadedIds();
  }

  getVolume() {
    return this.volume;
  }

  isMuted() {
    return this.muted;
  }

  getEffectiveGain() {
    return this.muted ? 0.0 : this.volume;
  }

  setVolume(val) {
    const next = clamp(Number(val), 0, 1);
    if (!Number.isFinite(next)) return this.volume;
    this.volume = next;
    if (this.volume > 0.001 && this.muted) {
      this.muted = false;
    }
    this.onVolumeChange(this.volume, this.muted);
    return this.volume;
  }

  setMuted(muted) {
    const next = Boolean(muted);
    if (this.muted === next) return this.muted;
    this.muted = next;
    this.onVolumeChange(this.volume, this.muted);
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setActiveInstrument(id, ctx = null) {
    if (!isValidInstrumentId(id)) return false;
    const changed = this.activeInstrumentId !== id;
    this.activeInstrumentId = id;
    this.memory.setActiveId(id);
    if (ctx) {
      // Trigger lazy background load if not already resident
      this.ensureInstrumentLoaded(id, ctx);
    }
    if (changed) {
      this.onInstrumentChange(getInstrumentSpec(id));
    }
    return true;
  }

  ensureInstrumentLoaded(id = this.activeInstrumentId, ctx = null) {
    const spec = getInstrumentSpec(id);
    const targetId = spec.id;
    if (this.memory.has(targetId)) {
      return Promise.resolve(this.memory.get(targetId));
    }
    if (this._loadingPromises.has(targetId)) {
      return this._loadingPromises.get(targetId);
    }

    const audioCtx =
      ctx ||
      (() => {
        if (typeof window === "undefined") return null;
        const OfflineAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        return OfflineAC ? new OfflineAC(1, 1, 24000) : null;
      })();
    if (!audioCtx) return Promise.resolve(null);

    const anchorMidis = this._getAnchorMidis();
    const sr = this._getSynthesisSampleRate(audioCtx);
    const isLowOrMobile = this.perfTier === "low" || this.isMobile;

    const promise = (async () => {
      try {
        const buffers = new Map();
        // Order center-out around C4 (60) so mid-register notes become ready first
        const ordered = [...anchorMidis].sort((a, b) => Math.abs(a - 60) - Math.abs(b - 60));
        for (let i = 0; i < ordered.length; i++) {
          // If another selection preempted a non-active, non-previewed instrument, bail early
          if (
            targetId !== this.activeInstrumentId &&
            targetId !== this._previewState.instrumentId &&
            i > 0
          ) {
            break;
          }
          const m = ordered[i];
          const pcm = computeSynthesizedInstrumentSample(targetId, m, sr);
          const buf = audioCtx.createBuffer(1, pcm.length, sr);
          buf.copyToChannel(pcm, 0);
          buffers.set(m, buf);
          // Yield to UI thread periodically on low/mobile devices so 3D rendering never stutters
          if (isLowOrMobile && i % 2 === 1) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        if (buffers.size > 0) {
          const bank = {
            id: targetId,
            anchorMidis: ordered.filter((m) => buffers.has(m)),
            buffers,
          };
          this.memory.put(targetId, bank);
          return bank;
        }
        return null;
      } finally {
        this._loadingPromises.delete(targetId);
      }
    })();

    this._loadingPromises.set(targetId, promise);
    return promise;
  }

  /**
   * Synchronously synthesizes and caches a single nearest anchor buffer on demand
   * so the very first key press after switching to an unloaded instrument produces
   * zero fallback artifacts with negligible (<1.5 ms) CPU cost.
   */
  _getOrBuildSingleAnchorSync(id, midi, ctx) {
    let bank = this.memory.get(id);
    const anchorMidis = this._getAnchorMidis();
    const anchorMidi = selectNearestAnchorMidi(midi, bank?.anchorMidis || anchorMidis);
    if (bank && bank.buffers.has(anchorMidi)) {
      return { anchorMidi, buffer: bank.buffers.get(anchorMidi) };
    }
    if (!ctx) return null;
    const sr = this._getSynthesisSampleRate(ctx);
    const pcm = computeSynthesizedInstrumentSample(id, anchorMidi, sr);
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm, 0);
    if (!bank) {
      bank = { id, anchorMidis: [anchorMidi], buffers: new Map([[anchorMidi, buf]]) };
      this.memory.put(id, bank);
      // Fill remaining anchors lazily in the background
      this.ensureInstrumentLoaded(id, ctx);
    } else {
      bank.buffers.set(anchorMidi, buf);
      if (!bank.anchorMidis.includes(anchorMidi)) {
        bank.anchorMidis.push(anchorMidi);
      }
    }
    return { anchorMidi, buffer: buf };
  }

  playNote(
    ctx,
    destBus,
    {
      midi: rawMidi,
      velocity = 0.8,
      concertPitchHz = 440.0,
      moderator = false,
      instrumentId = this.activeInstrumentId,
      when = null,
    }
  ) {
    if (!ctx || !destBus) return null;
    const midi = foldMidiIntoFortepianoCompass(rawMidi);
    if (midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) return null;

    const spec = getInstrumentSpec(instrumentId);
    const now = when !== null ? Math.max(ctx.currentTime, when) : ctx.currentTime;
    const vel = clamp(Number(velocity) || 0.8, 0.08, 1.0);

    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";

    const modFactor = moderator ? 0.58 : 1.0;
    const baseCutoff = spec.filterBaseHz * modFactor;
    const peakCutoff = clamp((spec.filterBaseHz + Math.pow(vel, 1.25) * spec.filterVelHz) * modFactor, 320, 19500);
    if (spec.filterSweepMs) {
      filter.frequency.setValueAtTime(peakCutoff, now);
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(360, baseCutoff * 1.15),
        now + spec.filterSweepMs * 0.001
      );
      filter.Q.value = 1.65;
    } else {
      filter.frequency.setValueAtTime(peakCutoff, now);
      filter.Q.value = spec.id === "soft_piano" ? 0.5 : 0.65;
    }

    const panner = ctx.createStereoPanner();
    const normKey = (midi - FORTEPIANO_MIN_MIDI) / Math.max(1, FORTEPIANO_MAX_MIDI - FORTEPIANO_MIN_MIDI) - 0.5;
    panner.pan.value = clamp(normKey * (spec.stereoSpread ?? 0.8), -0.88, 0.88);

    filter.connect(panner);
    panner.connect(voiceGain);
    voiceGain.connect(destBus);

    const amp = Math.pow(vel, 1.25) * (spec.gainTrim ?? 0.88) * (moderator ? 0.84 : 1.0);
    const attackSec = Math.max(0.001, spec.attackSec || 0.003);
    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(amp, now + attackSec);

    const sources = [];
    const subNodes = [filter, panner, voiceGain];

    const pitchScale = concertPitchHz / 440.0;
    const sampleHit = this._getOrBuildSingleAnchorSync(spec.id, midi, ctx);

    if (sampleHit && sampleHit.buffer) {
      const src = ctx.createBufferSource();
      src.buffer = sampleHit.buffer;
      const ratio = pitchScale * Math.pow(2.0, (midi - sampleHit.anchorMidi) / 12.0);
      src.playbackRate.value = ratio;
      if (spec.isLooping) {
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = sampleHit.buffer.duration;
      }
      src.connect(filter);
      src.start(now);
      sources.push(src);
    } else {
      // Zero-latency oscillator fallback if buffer synthesis is unavailable
      const freq = concertPitchHz * Math.pow(2.0, (midi - 69) / 12.0);
      const osc = ctx.createOscillator();
      osc.type = spec.id === "synthesizer" ? "sawtooth" : spec.id === "organ" ? "square" : "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(filter);
      osc.start(now);
      if (!spec.isLooping) {
        osc.stop(now + 2.4);
      }
      sources.push(osc);
    }

    const regReleaseScale = midi < 45 ? 1.45 : midi > 74 ? 0.82 : 1.0;
    return {
      midi,
      instrumentId: spec.id,
      isLooping: Boolean(spec.isLooping),
      releaseTauSec: (spec.releaseTauSec || 0.05) * regReleaseScale,
      sustainReleaseTauSec: (spec.sustainReleaseTauSec || 1.4) * regReleaseScale,
      voiceGain,
      filter,
      sources,
      subNodes,
      damped: false,
      cleaned: false,
      dampTimer: null,
    };
  }

  stopPreview() {
    for (const tid of this._previewState.timers) {
      clearTimeout(tid);
    }
    this._previewState.timers.length = 0;

    for (const v of this._previewState.voices) {
      if (!v || v.cleaned) continue;
      v.cleaned = true;
      for (const s of v.sources) {
        try {
          s.onended = null;
          s.stop();
          s.disconnect();
        } catch (_) {}
      }
      for (const n of v.subNodes) {
        try {
          n.disconnect();
        } catch (_) {}
      }
    }
    this._previewState.voices.length = 0;
    if (this._previewState.instrumentId !== null) {
      this._previewState.instrumentId = null;
      this.onPreviewStateChange(null);
    }
  }

  async previewInstrument(ctx, destBus, id, { concertPitchHz = 440.0 } = {}) {
    if (!isValidInstrumentId(id) || !ctx || !destBus) return false;
    this.stopPreview();

    const spec = getInstrumentSpec(id);
    this._previewState.instrumentId = spec.id;
    this.onPreviewStateChange(spec.id);

    await this.ensureInstrumentLoaded(spec.id, ctx);
    if (this._previewState.instrumentId !== spec.id) {
      // Superseded while awaiting lazy load
      return false;
    }

    const notes = spec.previewNotes || [60, 64, 67, 72];
    const stepMs = spec.id === "strings" ? 190 : 125;
    const holdMs = spec.isLooping ? 680 : 950;
    const lastIdx = notes.length - 1;

    notes.forEach((midi, idx) => {
      const startTid = setTimeout(() => {
        if (this._previewState.instrumentId !== spec.id) return;
        const voice = this.playNote(ctx, destBus, {
          midi,
          velocity: 0.78 + idx * 0.04,
          concertPitchHz,
          instrumentId: spec.id,
        });
        if (!voice) return;
        this._previewState.voices.push(voice);

        const releaseTid = setTimeout(() => {
          if (voice.cleaned) return;
          const now = ctx.currentTime;
          const tau = Math.max(0.06, voice.releaseTauSec);
          try {
            voice.voiceGain.gain.cancelScheduledValues(now);
            voice.voiceGain.gain.setTargetAtTime(0.00001, now, tau);
          } catch (_) {}
          const cleanupTid = setTimeout(() => {
            voice.cleaned = true;
            for (const s of voice.sources) {
              try {
                s.stop();
                s.disconnect();
              } catch (_) {}
            }
            for (const n of voice.subNodes) {
              try {
                n.disconnect();
              } catch (_) {}
            }
            if (idx === lastIdx && this._previewState.instrumentId === spec.id) {
              this._previewState.instrumentId = null;
              this.onPreviewStateChange(null);
            }
          }, Math.ceil(tau * 5500));
          this._previewState.timers.push(cleanupTid);
        }, holdMs + (lastIdx - idx) * 60);
        this._previewState.timers.push(releaseTid);
      }, idx * stepMs);
      this._previewState.timers.push(startTid);
    });

    return true;
  }

  dispose() {
    this.stopPreview();
    this.memory.clear();
  }
}
