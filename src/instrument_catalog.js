/**
 * Instrument Catalog, Pure DSP Sample Synthesis & Lazy Memory Manager
 *
 * Defines 10 distinct musical instruments compatible with Koerner Hall's
 * 61-key (F1–f3, MIDI 29–89) keyboard, 3D Prellmechanik action, Melody Studio,
 * and spatial room acoustics, with strict lazy loading and LRU eviction.
 */

export const INSTRUMENT_CATALOG = [
  {
    id: "grand_piano",
    name: "Grand Piano",
    shortName: "Grand Piano",
    description: "Realistic concert piano",
    isLooping: false,
    attackSec: 0.0022,
    decaySec: 2.6,
    releaseTauSec: 0.048,
    sustainReleaseTauSec: 1.6,
    filterBaseHz: 2100,
    filterVelHz: 15500,
    gainTrim: 0.92,
    stereoSpread: 0.84,
    previewNotes: [60, 64, 67, 72],
  },
  {
    id: "electric_piano",
    name: "Electric Piano",
    shortName: "Electric Piano",
    description: "Warm electric keyboard",
    isLooping: false,
    attackSec: 0.003,
    decaySec: 2.3,
    releaseTauSec: 0.085,
    sustainReleaseTauSec: 1.5,
    filterBaseHz: 1650,
    filterVelHz: 9500,
    gainTrim: 0.90,
    stereoSpread: 0.72,
    previewNotes: [60, 64, 67, 71],
  },
  {
    id: "vintage_piano",
    name: "Vintage Piano",
    shortName: "Vintage Piano",
    description: "Classic vintage piano",
    isLooping: false,
    attackSec: 0.002,
    decaySec: 2.1,
    releaseTauSec: 0.038,
    sustainReleaseTauSec: 1.35,
    filterBaseHz: 2300,
    filterVelHz: 13500,
    gainTrim: 0.92,
    stereoSpread: 0.86,
    previewNotes: [57, 60, 64, 69],
  },
  {
    id: "soft_piano",
    name: "Soft Piano",
    shortName: "Soft Piano",
    description: "Soft & relaxing piano",
    isLooping: false,
    attackSec: 0.015,
    decaySec: 2.5,
    releaseTauSec: 0.135,
    sustainReleaseTauSec: 1.9,
    filterBaseHz: 1050,
    filterVelHz: 3200,
    gainTrim: 0.96,
    stereoSpread: 0.65,
    previewNotes: [60, 62, 67, 72],
  },
  {
    id: "organ",
    name: "Organ",
    shortName: "Organ",
    description: "Realistic pipe organ",
    isLooping: true,
    attackSec: 0.016,
    decaySec: 0.9,
    releaseTauSec: 0.085,
    sustainReleaseTauSec: 1.3,
    filterBaseHz: 4200,
    filterVelHz: 9000,
    gainTrim: 0.72,
    stereoSpread: 0.56,
    previewNotes: [48, 60, 64, 67],
  },
  {
    id: "strings",
    name: "Strings",
    shortName: "Strings",
    description: "Orchestral string section",
    isLooping: true,
    attackSec: 0.095,
    decaySec: 1.2,
    releaseTauSec: 0.34,
    sustainReleaseTauSec: 1.85,
    filterBaseHz: 2200,
    filterVelHz: 6800,
    gainTrim: 0.78,
    stereoSpread: 0.88,
    previewNotes: [55, 62, 67, 71],
  },
  {
    id: "synthesizer",
    name: "Synthesizer",
    shortName: "Synth",
    description: "Modern electronic synth",
    isLooping: true,
    attackSec: 0.005,
    decaySec: 1.1,
    releaseTauSec: 0.16,
    sustainReleaseTauSec: 1.4,
    filterBaseHz: 1800,
    filterVelHz: 12000,
    filterSweepMs: 280,
    gainTrim: 0.76,
    stereoSpread: 0.90,
    previewNotes: [60, 67, 70, 74],
  },
  {
    id: "music_box",
    name: "Music Box",
    shortName: "Music Box",
    description: "Delicate music box",
    isLooping: false,
    attackSec: 0.0012,
    decaySec: 1.55,
    releaseTauSec: 0.24,
    sustainReleaseTauSec: 1.35,
    filterBaseHz: 6500,
    filterVelHz: 12500,
    gainTrim: 0.86,
    stereoSpread: 0.70,
    previewNotes: [72, 76, 79, 84],
  },
  {
    id: "harp",
    name: "Harp",
    shortName: "Harp",
    description: "Realistic concert harp",
    isLooping: false,
    attackSec: 0.004,
    decaySec: 2.5,
    releaseTauSec: 0.22,
    sustainReleaseTauSec: 1.75,
    filterBaseHz: 2800,
    filterVelHz: 11000,
    gainTrim: 0.90,
    stereoSpread: 0.80,
    previewNotes: [60, 64, 67, 74],
  },
  {
    id: "guitar",
    name: "Guitar",
    shortName: "Guitar",
    description: "Acoustic guitar",
    isLooping: false,
    attackSec: 0.0025,
    decaySec: 2.25,
    releaseTauSec: 0.075,
    sustainReleaseTauSec: 1.45,
    filterBaseHz: 2400,
    filterVelHz: 10500,
    gainTrim: 0.90,
    stereoSpread: 0.68,
    previewNotes: [52, 59, 64, 68],
  },
];

export const DEFAULT_INSTRUMENT_ID = "grand_piano";

export const ANCHOR_MIDIS_FULL = [31, 36, 42, 48, 54, 60, 66, 72, 78, 84, 89];
export const ANCHOR_MIDIS_COMPACT = [31, 41, 50, 60, 70, 79, 88];

const INSTRUMENT_MAP = new Map(INSTRUMENT_CATALOG.map((inst) => [inst.id, inst]));

export function getInstrumentSpec(id) {
  return INSTRUMENT_MAP.get(id) || INSTRUMENT_MAP.get(DEFAULT_INSTRUMENT_ID);
}

export function isValidInstrumentId(id) {
  return INSTRUMENT_MAP.has(id);
}

export function selectNearestAnchorMidi(midi, anchorMidis = ANCHOR_MIDIS_FULL) {
  if (!Array.isArray(anchorMidis) || anchorMidis.length === 0) return 60;
  let best = anchorMidis[0];
  let bestDist = Math.abs(midi - best);
  for (let i = 1; i < anchorMidis.length; i++) {
    const cand = anchorMidis[i];
    const dist = Math.abs(midi - cand);
    if (dist < bestDist) {
      best = cand;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Tracks lazily loaded instrument sample banks and enforces strict memory caps
 * so all 10 instruments are never resident in memory simultaneously.
 */
export class InstrumentMemoryManager {
  constructor({ maxCached = 2, onEvict = null } = {}) {
    this.maxCached = Math.max(1, Math.floor(maxCached || 2));
    this.onEvict = onEvict;
    this.activeId = DEFAULT_INSTRUMENT_ID;
    this._banks = new Map(); // instrumentId -> { bank, lastUsedTick }
    this._tick = 0;
  }

  setMaxCached(maxCached) {
    this.maxCached = Math.max(1, Math.floor(maxCached || 2));
    this._evictOverflow();
  }

  setActiveId(id) {
    if (!isValidInstrumentId(id)) return false;
    this.activeId = id;
    if (this._banks.has(id)) {
      this._banks.get(id).lastUsedTick = ++this._tick;
    }
    this._evictOverflow();
    return true;
  }

  has(id) {
    return this._banks.has(id);
  }

  get(id) {
    const entry = this._banks.get(id);
    if (!entry) return null;
    entry.lastUsedTick = ++this._tick;
    return entry.bank;
  }

  put(id, bank) {
    this._banks.set(id, { bank, lastUsedTick: ++this._tick });
    this._evictOverflow(id);
  }

  _evictOverflow(protectedId = null) {
    const evicted = [];
    while (this._banks.size > this.maxCached) {
      let victimId = null;
      let oldestTick = Infinity;
      for (const [id, entry] of this._banks.entries()) {
        if (id === this.activeId || id === protectedId) continue;
        if (entry.lastUsedTick < oldestTick) {
          oldestTick = entry.lastUsedTick;
          victimId = id;
        }
      }
      // If activeId & protectedId were the only two entries and maxCached === 1, evict non-protectedId
      if (!victimId) {
        for (const [id, entry] of this._banks.entries()) {
          if (id === protectedId) continue;
          if (entry.lastUsedTick < oldestTick) {
            oldestTick = entry.lastUsedTick;
            victimId = id;
          }
        }
      }
      if (!victimId) break;
      const removed = this._banks.get(victimId);
      this._banks.delete(victimId);
      evicted.push(victimId);
      if (typeof this.onEvict === "function") {
        this.onEvict(victimId, removed?.bank);
      }
    }
    return evicted;
  }

  getLoadedIds() {
    return Array.from(this._banks.keys());
  }

  clear() {
    for (const [id, entry] of this._banks.entries()) {
      if (typeof this.onEvict === "function") {
        this.onEvict(id, entry?.bank);
      }
    }
    this._banks.clear();
  }
}

function createDeterministicRng(seedInit) {
  let seed = (seedInit >>> 0) || 0x6d2b79f5;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2.0 - 1.0;
  };
}

function normalizePeak(samples, targetPeak = 0.86) {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 1e-6) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= scale;
    }
  }
  return samples;
}

function synthesizePluckedWaveguide(f0, sampleRate, len, { pluckPos = 0.2, damping = 0.996, brightness = 0.5, bodyGain = 0.28, seed = 17 } = {}) {
  const out = new Float32Array(len);
  const period = Math.max(4, Math.round(sampleRate / f0));
  const delayLine = new Float32Array(period);
  const rand = createDeterministicRng(seed);

  // Initialize delay line with soft-filtered noise shaped by pluck position comb notch
  let prev = 0;
  const initSmooth = 0.35 + (1 - brightness) * 0.45;
  for (let i = 0; i < period; i++) {
    const raw = rand();
    prev = prev * initSmooth + raw * (1 - initSmooth);
    delayLine[i] = prev;
  }
  const combShift = Math.max(1, Math.min(period - 1, Math.round(period * pluckPos)));
  const shaped = new Float32Array(period);
  for (let i = 0; i < period; i++) {
    const j = (i - combShift + period) % period;
    shaped[i] = delayLine[i] - delayLine[j] * 0.68;
  }
  for (let i = 0; i < period; i++) delayLine[i] = shaped[i];

  // Lowpass waveguide damping
  let idx = 0;
  let lastOut = 0;
  const lpWeight = 0.25 + brightness * 0.35; // closer to 0.5 = slower HF loss
  const atten = Math.min(0.9994, Math.max(0.985, damping));

  // Simple 2-pole wooden body resonator around 115 Hz / 240 Hz
  const wBody1 = (2 * Math.PI * 115) / sampleRate;
  const rBody1 = 0.988;
  let b1y1 = 0, b1y2 = 0;

  for (let i = 0; i < len; i++) {
    const nextIdx = (idx + 1) % period;
    const cur = delayLine[idx];
    const nxt = delayLine[nextIdx];
    const filtered = (cur * lpWeight + nxt * (1.0 - lpWeight)) * atten;
    delayLine[idx] = filtered;
    idx = nextIdx;

    // Gentle body resonance
    const bOut = filtered + 2 * rBody1 * Math.cos(wBody1) * b1y1 - rBody1 * rBody1 * b1y2;
    b1y2 = b1y1;
    b1y1 = bOut;

    const sample = filtered * (1.0 - bodyGain * 0.35) + (bOut - filtered) * bodyGain * 0.08;
    // Slight DC removal
    const dcFree = sample - lastOut * 0.002;
    lastOut = sample;
    out[i] = dcFree;
  }

  // Smooth 1.5ms fade-in and 20ms tail fade-out
  const fadeIn = Math.min(len, Math.max(8, Math.round(sampleRate * 0.0018)));
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  const fadeOut = Math.min(len, Math.round(sampleRate * 0.03));
  for (let i = 0; i < fadeOut; i++) out[len - 1 - i] *= i / fadeOut;

  return normalizePeak(out, 0.85);
}

/**
 * Generates an optimized, compact mono Float32Array PCM sample for any of the
 * 10 instruments at a given MIDI pitch and sample rate.
 */
export function computeSynthesizedInstrumentSample(instrumentId, midi, sampleRate = 24000, durationSec = null) {
  const spec = getInstrumentSpec(instrumentId);
  const f0 = 440.0 * Math.pow(2.0, (midi - 69) / 12.0);
  const nyquist = sampleRate * 0.45;
  const rand = createDeterministicRng((midi * 977 + instrumentId.length * 131) >>> 0);

  // Looping sustained instruments use exact even-integer-cycle buffers for click-free loops
  if (spec.isLooping) {
    const targetSec = durationSec || (instrumentId === "organ" ? 0.55 : 0.9);
    const cycles = Math.max(8, Math.round((f0 * targetSec) / 2) * 2);
    const len = Math.max(256, Math.min(sampleRate * 2, Math.round((cycles / f0) * sampleRate)));
    const out = new Float32Array(len);
    const exactF0 = (cycles * sampleRate) / len;
    const twoPiOverSr = (2 * Math.PI) / sampleRate;

    if (instrumentId === "organ") {
      // Drawbar / pipe organ registration: 16', 8', 4', 2-2/3', 2', 1-3/5'
      const drawbars = [
        [0.5, 0.38],
        [1.0, 0.88],
        [2.0, 0.62],
        [3.0, 0.28],
        [4.0, 0.34],
        [5.0, 0.14],
        [6.0, 0.12],
        [8.0, 0.08],
      ];
      for (let h = 0; h < drawbars.length; h++) {
        const [ratio, amp] = drawbars[h];
        const freq = exactF0 * ratio;
        if (freq >= nyquist) continue;
        const phaseOff = (h * 0.71) % (2 * Math.PI);
        const step = twoPiOverSr * freq;
        for (let i = 0; i < len; i++) {
          out[i] += Math.sin(i * step + phaseOff) * amp;
        }
      }
      return normalizePeak(out, 0.82);
    }

    if (instrumentId === "strings") {
      // Bowed orchestral ensemble: 4 slightly detuned rich harmonic voices + warm formant
      const detuneRatios = [0.9968, 0.9991, 1.0009, 1.0034];
      const maxHarm = Math.min(12, Math.floor(nyquist / exactF0));
      for (let v = 0; v < detuneRatios.length; v++) {
        // Snap detune to integer cycles within buffer for seamless looping
        const vCycles = Math.max(1, Math.round(cycles * detuneRatios[v]));
        const vFreq = (vCycles * sampleRate) / len;
        const phaseOff = (v * 1.618) % (2 * Math.PI);
        for (let n = 1; n <= maxHarm; n++) {
          const hFreq = vFreq * n;
          if (hFreq >= nyquist) break;
          // Bowed sawtooth rolloff with warm chest resonance around 450–1200 Hz
          const formant = 0.65 + 0.55 * Math.exp(-Math.pow((hFreq - 650) / 700, 2));
          const amp = (1.0 / Math.pow(n, 1.15)) * formant * 0.28;
          const step = twoPiOverSr * hFreq;
          for (let i = 0; i < len; i++) {
            out[i] += Math.sin(i * step + phaseOff + n * 0.3) * amp;
          }
        }
      }
      return normalizePeak(out, 0.80);
    }

    // Synthesizer: modern dual-detuned saw + sub square + shimmering harmonics
    const maxHarm = Math.min(16, Math.floor(nyquist / exactF0));
    const voices = [0.996, 1.0, 1.004];
    for (let v = 0; v < voices.length; v++) {
      const vCycles = Math.max(1, Math.round(cycles * voices[v]));
      const vFreq = (vCycles * sampleRate) / len;
      const phaseOff = v * 1.1;
      for (let n = 1; n <= maxHarm; n++) {
        const hFreq = vFreq * n;
        if (hFreq >= nyquist) break;
        const oddBoost = n % 2 === 1 ? 1.15 : 0.82;
        const amp = (1.0 / Math.pow(n, 0.92)) * oddBoost * 0.32;
        const step = twoPiOverSr * hFreq;
        for (let i = 0; i < len; i++) {
          out[i] += Math.sin(i * step + phaseOff) * amp;
        }
      }
    }
    return normalizePeak(out, 0.82);
  }

  // One-shot acoustic/plucked/percussive instruments
  const regFactor = Math.max(0.42, Math.min(1.35, 1.25 - ((midi - 36) / 60) * 0.68));
  const dur = durationSec || Math.max(1.0, spec.decaySec * regFactor);
  const len = Math.max(512, Math.round(sampleRate * dur));

  if (instrumentId === "harp") {
    return synthesizePluckedWaveguide(f0, sampleRate, len, {
      pluckPos: 0.21,
      damping: 0.9972 - (midi - 36) * 0.00003,
      brightness: 0.55,
      bodyGain: 0.36,
      seed: midi * 31 + 9,
    });
  }

  if (instrumentId === "guitar") {
    return synthesizePluckedWaveguide(f0, sampleRate, len, {
      pluckPos: 0.14,
      damping: 0.9958 - (midi - 36) * 0.00004,
      brightness: 0.68,
      bodyGain: 0.52,
      seed: midi * 43 + 19,
    });
  }

  const out = new Float32Array(len);
  const twoPiOverSr = (2 * Math.PI) / sampleRate;

  if (instrumentId === "electric_piano") {
    // Rhodes-style warm tine bell + reed fundamental + soft hammer bark
    const bellRatio = midi > 72 ? 4.0 : 7.0;
    const bellFreq = Math.min(nyquist, f0 * bellRatio);
    const bellTau = 0.055 * regFactor;
    const barkTau = 0.022;
    const fundTau = 1.65 * regFactor;
    const h2Tau = 0.95 * regFactor;
    const h3Tau = 0.42 * regFactor;

    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env1 = Math.exp(-t / fundTau);
      const env2 = Math.exp(-t / h2Tau);
      const env3 = Math.exp(-t / h3Tau);
      const envBell = Math.exp(-t / bellTau);
      const envBark = Math.exp(-t / barkTau);

      // Subtle warm reed saturation & tine chime
      const fund = Math.sin(twoPiOverSr * f0 * i);
      const h2 = Math.sin(twoPiOverSr * f0 * 2.0 * i + 0.2) * 0.26 * env2;
      const h3 = Math.sin(twoPiOverSr * f0 * 3.0 * i) * 0.11 * env3;
      const tine = Math.sin(twoPiOverSr * bellFreq * i) * 0.34 * envBell;
      const bark = Math.sin(twoPiOverSr * f0 * 4.0 * i) * 0.18 * envBark;
      const trem = 1.0 - 0.07 * Math.sin(2 * Math.PI * 4.6 * t);

      out[i] = (fund * env1 * 0.85 + h2 + h3 + tine + bark) * trem;
    }
    const fadeIn = Math.max(8, Math.round(sampleRate * 0.002));
    for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
    const fadeOut = Math.min(len, Math.round(sampleRate * 0.04));
    for (let i = 0; i < fadeOut; i++) out[len - 1 - i] *= i / fadeOut;
    return normalizePeak(out, 0.85);
  }

  if (instrumentId === "music_box") {
    // Crystalline steel comb tine with inharmonic metallic modes
    const modes = [
      [1.0, 0.88, 1.25],
      [2.0, 0.18, 0.72],
      [2.756, 0.34, 0.32],
      [5.404, 0.16, 0.12],
    ];
    const pluckTau = 0.005;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      let s = rand() * Math.exp(-t / pluckTau) * 0.16;
      for (let m = 0; m < modes.length; m++) {
        const [ratio, amp, tau] = modes[m];
        const freq = f0 * ratio;
        if (freq >= nyquist) continue;
        s += Math.sin(twoPiOverSr * freq * i) * amp * Math.exp(-t / (tau * Math.max(0.55, regFactor)));
      }
      out[i] = s;
    }
    const fadeIn = Math.max(6, Math.round(sampleRate * 0.0009));
    for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
    const fadeOut = Math.min(len, Math.round(sampleRate * 0.03));
    for (let i = 0; i < fadeOut; i++) out[len - 1 - i] *= i / fadeOut;
    return normalizePeak(out, 0.84);
  }

  // Acoustic piano family: grand_piano | vintage_piano | soft_piano
  const isVintage = instrumentId === "vintage_piano";
  const isSoft = instrumentId === "soft_piano";
  const inharmB = isVintage ? 0.00032 : isSoft ? 0.00012 : 0.00018;
  const detuneCents = isVintage ? 3.2 : isSoft ? 0.7 : 1.1;
  const detuneRatio = Math.pow(2.0, detuneCents / 1200.0);
  const numHarmonics = isSoft ? 5 : isVintage ? 10 : 9;
  const hammerLevel = isSoft ? 0.03 : isVintage ? 0.20 : 0.14;
  const hammerTau = isSoft ? 0.009 : 0.0045;
  const baseTau = (isVintage ? 1.35 : isSoft ? 1.85 : 2.15) * regFactor;

  for (let n = 1; n <= numHarmonics; n++) {
    const stretchedFreq = f0 * n * Math.sqrt(1.0 + inharmB * n * n);
    if (stretchedFreq >= nyquist) break;

    let harmWeight;
    if (isSoft) {
      harmWeight = n === 1 ? 1.0 : 0.42 / Math.pow(n, 1.85);
    } else if (isVintage) {
      // Honky-tonk / historical wooden bridge midrange emphasis (2nd-4th partials)
      const midBoost = n >= 2 && n <= 4 ? 1.35 : 1.0;
      harmWeight = (midBoost * 0.85) / Math.pow(n, 1.05);
    } else {
      // Concert Grand: deep fundamental + warm octave/fifth + shimmering upper partials
      const warm = n <= 3 ? 1.15 : 0.9;
      harmWeight = warm / Math.pow(n, 1.22);
    }

    const harmTau = baseTau / Math.pow(n, isSoft ? 0.95 : 0.68);
    const stepA = twoPiOverSr * stretchedFreq;
    const stepB = twoPiOverSr * stretchedFreq * detuneRatio;
    const phaseA = n * 0.41;
    const phaseB = n * 1.17;
    const useUnison = n <= 5;

    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t / harmTau);
      const osc = useUnison
        ? (Math.sin(i * stepA + phaseA) + Math.sin(i * stepB + phaseB) * 0.68) * 0.6
        : Math.sin(i * stepA + phaseA);
      out[i] += osc * harmWeight * env;
    }
  }

  // Hammer felt transient thump
  const thumpLen = Math.min(len, Math.round(sampleRate * 0.025));
  let lpNoise = 0;
  for (let i = 0; i < thumpLen; i++) {
    const t = i / sampleRate;
    const nSample = rand();
    lpNoise = lpNoise * (isSoft ? 0.88 : 0.55) + nSample * (isSoft ? 0.12 : 0.45);
    out[i] += lpNoise * hammerLevel * Math.exp(-t / hammerTau);
  }

  const fadeIn = Math.max(8, Math.round(sampleRate * (isSoft ? 0.012 : 0.0018)));
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  const fadeOut = Math.min(len, Math.round(sampleRate * 0.04));
  for (let i = 0; i < fadeOut; i++) out[len - 1 - i] *= i / fadeOut;

  return normalizePeak(out, 0.86);
}
