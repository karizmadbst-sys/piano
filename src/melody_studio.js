/**
 * Piano Melody Studio Engine
 *
 * Lightweight zero-GC melody playback, live note/sustain recording, tempo scaling,
 * persistent localStorage library, and full audio + 3D fortepiano + 3D pianist sync.
 */

import {
  FORTEPIANO_MIN_MIDI,
  FORTEPIANO_MAX_MIDI,
  foldMidiIntoFortepianoCompass,
} from "./fortepiano_stage_rig.js";

const STORAGE_KEY = "koerner_piano_recordings_v1";
const MAX_SAVED_RECORDINGS = 24;
const MAX_EVENTS_PER_RECORDING = 2400;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeHand(hand, midi) {
  if (hand === "L" || hand === "LH") return "L";
  if (hand === "R" || hand === "RH") return "R";
  return midi < 60 ? "L" : "R";
}

function compileSongDefinition(def) {
  const stepSec = def.stepSec || 0.25;
  const events = [];
  let maxEnd = 0;

  if (Array.isArray(def.steps)) {
    for (let i = 0; i < def.steps.length; i++) {
      const row = def.steps[i];
      if (!row || row.length < 3) continue;
      if (row[0] === "S") {
        const t = Number(row[1]) * stepSec;
        const down = Boolean(row[2]);
        events.push({ t, type: "sustain", down });
        if (t > maxEnd) maxEnd = t;
      } else {
        const t = Number(row[0]) * stepSec;
        const dur = Math.max(0.06, Number(row[1]) * stepSec);
        const rawMidi = Math.round(Number(row[2]));
        const midi = foldMidiIntoFortepianoCompass(rawMidi);
        const vel = clamp(Number(row[3] ?? 0.8), 0.18, 1.0);
        const hand = normalizeHand(row[4], midi);
        events.push({ t, type: "note", midi, dur, vel, hand });
        if (t + dur > maxEnd) maxEnd = t + dur;
      }
    }
  }

  events.sort((a, b) => a.t - b.t);
  return {
    id: def.id,
    title: def.title,
    composer: def.composer,
    movie: def.movie || "",
    language: def.language || "",
    category: def.category || "Classical",
    license: def.license || "",
    bpm: def.bpm || 96,
    durationSec: Number((def.durationSec || maxEnd + 0.6).toFixed(2)),
    noteCount: events.filter((e) => e.type === "note").length,
    isBuiltin: true,
    events,
  };
}

function buildBachPreludeSteps() {
  // 10 measures of BWV 846 in C major (step = sixteenth note ~0.18s)
  const bars = [
    [60, 64, 67, 72, 76], // C
    [60, 62, 69, 74, 77], // Dm7/C
    [59, 62, 67, 74, 77], // G7/B
    [60, 64, 67, 72, 76], // C
    [60, 64, 69, 76, 81], // Am/C
    [60, 62, 66, 69, 74], // D7/C
    [59, 62, 67, 74, 79], // G/B
    [59, 60, 64, 67, 72], // Cmaj7/B
    [57, 60, 64, 67, 72], // Am7
    [50, 57, 62, 66, 72], // D7
    [55, 59, 62, 67, 71], // G
  ];
  const steps = [];
  let s = 0;
  for (let b = 0; b < bars.length; b++) {
    const [b1, b2, m1, m2, t1] = bars[b];
    steps.push(["S", s, true]);
    for (let rep = 0; rep < 2; rep++) {
      steps.push([s, 3.8, b1, 0.72, "L"]);
      steps.push([s + 1, 3.0, b2, 0.74, "L"]);
      steps.push([s + 2, 1.3, m1, 0.78, "R"]);
      steps.push([s + 3, 1.3, m2, 0.80, "R"]);
      steps.push([s + 4, 1.4, t1, 0.84, "R"]);
      steps.push([s + 5, 1.3, m1, 0.75, "R"]);
      steps.push([s + 6, 1.3, m2, 0.78, "R"]);
      steps.push([s + 7, 1.4, t1, 0.82, "R"]);
      s += 8;
    }
    steps.push(["S", s - 0.15, false]);
  }
  // Final resolving C chord
  steps.push(["S", s, true]);
  steps.push([s, 7.5, 48, 0.78, "L"]);
  steps.push([s + 0.5, 7.0, 55, 0.72, "L"]);
  steps.push([s + 1.0, 6.5, 60, 0.76, "R"]);
  steps.push([s + 1.5, 6.0, 64, 0.78, "R"]);
  steps.push([s + 2.0, 5.5, 72, 0.84, "R"]);
  steps.push(["S", s + 8.5, false]);
  return steps;
}

function buildFurEliseSteps() {
  const steps = [];
  let s = 0;

  const pushPickupA = () => {
    steps.push([s, 0.92, 76, 0.82, "R"]);
    steps.push([s + 1, 0.92, 75, 0.78, "R"]);
    s += 2;
  };

  const pushTheme = (resolve) => {
    pushPickupA();
    steps.push(["S", s, true]);
    steps.push([s, 0.92, 76, 0.84, "R"]);
    steps.push([s + 1, 0.92, 75, 0.78, "R"]);
    steps.push([s + 2, 0.92, 76, 0.82, "R"]);
    steps.push([s + 3, 0.92, 71, 0.78, "R"]);
    steps.push([s + 4, 0.92, 74, 0.81, "R"]);
    steps.push([s + 5, 0.92, 72, 0.80, "R"]);
    s += 6;

    steps.push([s, 2.2, 69, 0.85, "R"]);
    steps.push([s, 1.0, 45, 0.72, "L"]);
    steps.push([s + 1, 1.0, 52, 0.68, "L"]);
    steps.push([s + 2, 1.0, 57, 0.70, "L"]);
    steps.push([s + 3, 0.92, 60, 0.74, "R"]);
    steps.push([s + 4, 0.92, 64, 0.77, "R"]);
    steps.push([s + 5, 0.92, 69, 0.80, "R"]);
    steps.push(["S", s + 5.8, false]);
    s += 6;

    steps.push(["S", s, true]);
    steps.push([s, 2.2, 71, 0.83, "R"]);
    steps.push([s, 1.0, 40, 0.72, "L"]);
    steps.push([s + 1, 1.0, 52, 0.68, "L"]);
    steps.push([s + 2, 1.0, 56, 0.70, "L"]);
    steps.push([s + 3, 0.92, 64, 0.75, "R"]);

    if (!resolve) {
      steps.push([s + 4, 0.92, 68, 0.78, "R"]);
      steps.push([s + 5, 0.92, 71, 0.81, "R"]);
      steps.push(["S", s + 5.8, false]);
      s += 6;

      steps.push(["S", s, true]);
      steps.push([s, 2.2, 72, 0.84, "R"]);
      steps.push([s, 1.0, 45, 0.72, "L"]);
      steps.push([s + 1, 1.0, 52, 0.68, "L"]);
      steps.push([s + 2, 1.0, 57, 0.70, "L"]);
      steps.push([s + 3, 0.92, 64, 0.74, "R"]);
      steps.push(["S", s + 3.8, false]);
      s += 4;
    } else {
      steps.push([s + 4, 0.92, 72, 0.82, "R"]);
      steps.push([s + 5, 0.92, 71, 0.80, "R"]);
      steps.push(["S", s + 5.8, false]);
      s += 6;

      steps.push(["S", s, true]);
      steps.push([s, 2.6, 69, 0.86, "R"]);
      steps.push([s, 1.0, 45, 0.72, "L"]);
      steps.push([s + 1, 1.0, 52, 0.68, "L"]);
      steps.push([s + 2, 1.0, 57, 0.70, "L"]);
      steps.push(["S", s + 2.9, false]);
      s += 3;
    }
  };

  pushTheme(false);
  pushTheme(true);

  // Bridge B-C-D
  steps.push([s, 0.92, 71, 0.78, "R"]);
  steps.push([s + 1, 0.92, 72, 0.80, "R"]);
  steps.push([s + 2, 0.92, 74, 0.82, "R"]);
  s += 3;

  const bridgeBars = [
    { lh: [48, 55, 60], m0: 76, pick: 67, m1: 77, m2: 76, m3: 74 }, // C: E5 -> G4 F5 E5 D5
    { lh: [43, 55, 59], m0: 74, pick: 65, m1: 76, m2: 74, m3: 72 }, // G: D5 -> F4 E5 D5 C5
    { lh: [45, 52, 57], m0: 72, pick: 64, m1: 74, m2: 72, m3: 71 }, // Am: C5 -> E4 D5 C5 B4
  ];
  for (const bb of bridgeBars) {
    steps.push(["S", s, true]);
    steps.push([s, 1.0, bb.lh[0], 0.72, "L"]);
    steps.push([s + 1, 1.0, bb.lh[1], 0.68, "L"]);
    steps.push([s + 2, 1.0, bb.lh[2], 0.70, "L"]);
    steps.push([s, 2.4, bb.m0, 0.84, "R"]);
    steps.push([s + 2.5, 0.6, bb.pick, 0.73, "R"]);
    steps.push([s + 3, 0.92, bb.m1, 0.85, "R"]);
    steps.push([s + 4, 0.92, bb.m2, 0.81, "R"]);
    steps.push([s + 5, 0.92, bb.m3, 0.78, "R"]);
    steps.push(["S", s + 5.8, false]);
    s += 6;
  }

  // E pedal cadence back to theme
  steps.push([s, 1.6, 40, 0.74, "L"]);
  steps.push([s, 1.6, 52, 0.72, "L"]);
  steps.push([s, 1.6, 76, 0.82, "R"]);
  s += 2;
  pushTheme(true);
  // Final held A minor chord
  steps.push(["S", s, true]);
  steps.push([s, 6.0, 45, 0.76, "L"]);
  steps.push([s, 6.0, 57, 0.72, "L"]);
  steps.push([s, 6.0, 69, 0.84, "R"]);
  steps.push(["S", s + 6.5, false]);

  return steps;
}

function buildMozartK545Steps() {
  // Step = sixteenth note (~0.13s, quarter = 4 steps)
  const steps = [];
  let s = 0;

  const alberti = (start, n1, n2, n3, n4) => {
    steps.push([start, 0.92, n1, 0.64, "L"]);
    steps.push([start + 1, 0.92, n2, 0.58, "L"]);
    steps.push([start + 2, 0.92, n3, 0.61, "L"]);
    steps.push([start + 3, 0.92, n2, 0.58, "L"]);
  };

  // m1: C5 (8), E5 (4), G5 (4)
  steps.push([s, 7.6, 72, 0.84, "R"]);
  alberti(s, 60, 67, 64, 67);
  alberti(s + 4, 60, 67, 64, 67);
  steps.push([s + 8, 3.8, 76, 0.82, "R"]);
  alberti(s + 8, 60, 67, 64, 67);
  steps.push([s + 12, 3.8, 79, 0.85, "R"]);
  alberti(s + 12, 60, 67, 64, 67);
  s += 16;

  // m2: B4 (6), C5 (1), D5 (1), C5 (4)
  steps.push([s, 5.6, 71, 0.82, "R"]);
  alberti(s, 62, 67, 65, 67);
  alberti(s + 4, 62, 67, 65, 67);
  steps.push([s + 6, 0.92, 72, 0.78, "R"]);
  steps.push([s + 7, 0.92, 74, 0.80, "R"]);
  steps.push([s + 8, 3.8, 72, 0.84, "R"]);
  alberti(s + 8, 60, 67, 64, 67);
  alberti(s + 12, 60, 67, 64, 67);
  s += 16;

  // m3: A4 (8), G4 (4), C5 (4)
  steps.push([s, 7.6, 69, 0.83, "R"]);
  alberti(s, 60, 69, 65, 69);
  alberti(s + 4, 60, 69, 65, 69);
  steps.push([s + 8, 3.8, 67, 0.81, "R"]);
  alberti(s + 8, 60, 67, 64, 67);
  steps.push([s + 12, 3.8, 72, 0.84, "R"]);
  alberti(s + 12, 60, 67, 64, 67);
  s += 16;

  // m4: G4 (4), F4 (4), E4 (4)
  steps.push([s, 3.8, 67, 0.82, "R"]);
  alberti(s, 59, 67, 62, 67);
  steps.push([s + 4, 3.8, 65, 0.80, "R"]);
  alberti(s + 4, 59, 67, 62, 67);
  steps.push([s + 8, 3.8, 64, 0.80, "R"]);
  steps.push([s + 8, 3.8, 60, 0.66, "L"]);
  s += 16;

  // m5-m8: Radiant C major scale cascade
  const scaleRun = [
    69, 71, 72, 74, 76, 77, 79, 81,
    79, 77, 76, 74, 72, 71, 69, 67,
    65, 67, 69, 71, 72, 74, 76, 77,
    76, 74, 72, 71, 69, 67, 65, 64,
  ];
  const leftChords = [
    [53, 57], [55, 59], [48, 52], [55, 59],
    [50, 53], [55, 59], [48, 55], [48, 52],
  ];
  for (let i = 0; i < scaleRun.length; i++) {
    steps.push([s + i, 0.92, scaleRun[i], 0.80 + (i % 4 === 0 ? 0.06 : 0), "R"]);
    if (i % 4 === 0) {
      const ch = leftChords[Math.floor(i / 4) % leftChords.length];
      steps.push([s + i, 3.5, ch[0], 0.68, "L"]);
      steps.push([s + i, 3.5, ch[1], 0.66, "L"]);
    }
  }
  s += scaleRun.length;

  // Final Mozartian cadence
  steps.push([s, 2.0, 62, 0.82, "R"]);
  steps.push([s, 2.0, 55, 0.72, "L"]);
  steps.push([s + 2, 2.0, 67, 0.80, "R"]);
  steps.push([s + 2, 2.0, 59, 0.70, "L"]);
  steps.push([s + 4, 6.0, 72, 0.86, "R"]);
  steps.push([s + 4, 6.0, 64, 0.78, "R"]);
  steps.push([s + 4, 6.0, 48, 0.76, "L"]);
  steps.push([s + 4, 6.0, 60, 0.72, "L"]);
  return steps;
}

function buildMoonlightSteps() {
  // Step = 1 triplet eighth (~0.32s)
  const steps = [];
  let s = 0;
  const barTriplets = (bassPair, triplets, melodyNotes = []) => {
    steps.push(["S", s, true]);
    if (bassPair) {
      steps.push([s, 11.5, bassPair[0], 0.70, "L"]);
      steps.push([s, 11.5, bassPair[1], 0.66, "L"]);
    }
    for (let g = 0; g < 4; g++) {
      const tr = triplets[g] || triplets[0];
      steps.push([s + g * 3, 1.0, tr[0], 0.56, "R"]);
      steps.push([s + g * 3 + 1, 1.0, tr[1], 0.58, "R"]);
      steps.push([s + g * 3 + 2, 1.0, tr[2], 0.60, "R"]);
    }
    for (const mn of melodyNotes) {
      steps.push([s + mn[0], mn[1], mn[2], mn[3] ?? 0.84, "R"]);
    }
    steps.push(["S", s + 11.85, false]);
    s += 12;
  };

  barTriplets([37, 49], [[56, 61, 64]]);
  barTriplets([35, 47], [[56, 61, 64]]);
  barTriplets(
    [33, 45],
    [
      [57, 61, 64],
      [57, 61, 64],
      [57, 62, 66],
      [57, 62, 66],
    ]
  );
  barTriplets(
    [32, 44],
    [
      [56, 60, 66],
      [56, 61, 64],
      [56, 61, 63],
      [54, 60, 63],
    ]
  );
  barTriplets(
    [37, 49],
    [[56, 61, 64]],
    [
      [9, 2.0, 68, 0.84],
      [11, 1.0, 68, 0.80],
    ]
  );
  barTriplets(
    [36, 48],
    [[56, 60, 64]],
    [
      [0, 8.8, 68, 0.86],
      [9, 2.0, 68, 0.83],
      [11, 1.0, 68, 0.80],
    ]
  );
  // Resolving bar into C# minor
  steps.push(["S", s, true]);
  steps.push([s, 9.0, 37, 0.72, "L"]);
  steps.push([s, 9.0, 49, 0.68, "L"]);
  steps.push([s, 9.0, 56, 0.62, "R"]);
  steps.push([s, 9.0, 61, 0.68, "R"]);
  steps.push([s, 9.0, 69, 0.84, "R"]);
  steps.push([s + 3, 6.0, 68, 0.82, "R"]);
  steps.push([s + 6, 6.0, 64, 0.80, "R"]);
  steps.push(["S", s + 11.5, false]);
  return steps;
}

function buildGymnopedieSteps() {
  // 3/4 swaying waltz: 1 quarter = 1 step (~0.70s)
  const steps = [];
  let s = 0;
  const waltzBar = (bass, chord, melody) => {
    steps.push(["S", s, true]);
    steps.push([s, 2.8, bass, 0.66, "L"]);
    for (const c of chord) {
      steps.push([s + 1, 1.85, c, 0.62, "L"]);
    }
    if (melody) {
      for (const m of melody) {
        steps.push([s + m[0], m[1], m[2], m[3] ?? 0.82, "R"]);
      }
    }
    steps.push(["S", s + 2.88, false]);
    s += 3;
  };

  // Intro 2 bars
  waltzBar(43, [59, 62, 66]);
  waltzBar(38, [57, 61, 66]);
  // Melody enters
  waltzBar(43, [59, 62, 66], [
    [1, 0.95, 78, 0.80],
    [2, 0.95, 81, 0.83],
  ]);
  waltzBar(38, [57, 61, 66], [
    [0, 0.95, 79, 0.82],
    [1, 0.95, 78, 0.80],
    [2, 0.95, 73, 0.78],
  ]);
  waltzBar(43, [59, 62, 66], [
    [0, 0.95, 71, 0.78],
    [1, 0.95, 73, 0.80],
    [2, 0.95, 74, 0.81],
  ]);
  waltzBar(38, [57, 61, 66], [[0, 2.8, 69, 0.80]]);
  waltzBar(43, [59, 62, 66], [[0, 2.8, 78, 0.78]]);
  waltzBar(38, [57, 61, 66], [[0, 3.6, 66, 0.78]]);
  return steps;
}

function buildChopinNocturneSteps() {
  // Eb major 12/8, step = eighth-note (~0.32s)
  const steps = [];
  let s = 0;
  const pushWaltzGroup = (bass, chord) => {
    steps.push([s, 2.7, bass, 0.68, "L"]);
    for (const c of chord) {
      steps.push([s + 1, 0.95, c, 0.58, "L"]);
      steps.push([s + 2, 0.95, c, 0.56, "L"]);
    }
    s += 3;
  };

  // Pickup Bb4 -> G5
  steps.push([s, 0.95, 70, 0.76, "R"]);
  s += 1;

  // Bar 1 (Eb major - G7 - Cm - Eb/Bb)
  steps.push(["S", s, true]);
  steps.push([s, 5.5, 79, 0.85, "R"]);
  pushWaltzGroup(39, [55, 58, 63]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 0.95, 77, 0.81, "R"]);
  steps.push([s + 1, 0.95, 79, 0.83, "R"]);
  steps.push([s + 2, 0.95, 77, 0.79, "R"]);
  pushWaltzGroup(43, [55, 59, 65]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 2.8, 75, 0.83, "R"]);
  steps.push([s + 2, 0.95, 70, 0.76, "R"]);
  pushWaltzGroup(48, [55, 60, 63]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 2.8, 79, 0.85, "R"]);
  steps.push([s + 2, 0.95, 72, 0.78, "R"]);
  pushWaltzGroup(46, [55, 58, 63]);
  steps.push(["S", s - 0.1, false]);

  // Bar 2: C6 (84) -> Bb5 (82) -> G5 (79) -> Ab5 -> G5 -> F5 -> G5 -> Eb5
  steps.push(["S", s, true]);
  steps.push([s, 2.8, 84, 0.87, "R"]);
  pushWaltzGroup(44, [56, 60, 63]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 1.9, 82, 0.84, "R"]);
  steps.push([s + 2, 0.95, 79, 0.81, "R"]);
  pushWaltzGroup(46, [56, 62, 65]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 0.95, 80, 0.83, "R"]);
  steps.push([s + 1, 0.95, 79, 0.81, "R"]);
  steps.push([s + 2, 0.95, 77, 0.79, "R"]);
  pushWaltzGroup(46, [56, 62, 65]);
  steps.push(["S", s - 0.1, false]);

  steps.push(["S", s, true]);
  steps.push([s, 3.6, 75, 0.85, "R"]);
  steps.push([s, 3.6, 39, 0.72, "L"]);
  steps.push([s, 3.6, 55, 0.64, "L"]);
  steps.push([s, 3.6, 58, 0.66, "L"]);
  steps.push(["S", s + 3.8, false]);

  return steps;
}

function buildTumHiHoSteps() {
  // "Tum Hi Ho" (Aashiqui 2) — Key of F Minor, 4/4, ~94 BPM (1 sixteenth = 0.16s, 1 bar = 16 steps)
  // Left hand stays cleanly in C2..Bb3 (36..58) while Right hand sings Eb4..F5 (63..77) with zero hand collision.
  const steps = [];
  let s = 0;

  const pushLhArp = (start, bass, fifth, mid, top, lenSteps = 16) => {
    if (lenSteps >= 16) {
      steps.push([start, 7.4, bass, 0.66, "L"]);
      steps.push([start + 2, 5.4, fifth, 0.58, "L"]);
      steps.push([start + 4, 5.4, mid, 0.61, "L"]);
      steps.push([start + 8, 3.6, fifth, 0.56, "L"]);
      steps.push([start + 10, 5.2, top, 0.60, "L"]);
      steps.push([start + 12, 3.6, mid, 0.56, "L"]);
    } else {
      steps.push([start, 3.8, bass, 0.66, "L"]);
      steps.push([start + 2, 2.8, fifth, 0.58, "L"]);
      steps.push([start + 4, 3.6, mid, 0.61, "L"]);
      steps.push([start + 6, 1.8, top, 0.56, "L"]);
    }
  };

  const pushRhBar = (start, notes) => {
    for (let i = 0; i < notes.length; i++) {
      const [off, dur, midi, vel] = notes[i];
      steps.push([start + off, dur, midi, vel ?? 0.84, "R"]);
    }
  };

  const CHORD_FM = [41, 48, 53, 56]; // F2 C3 F3 Ab3
  const CHORD_BBM = [46, 49, 53, 58]; // Bb2 Db3 F3 Bb3
  const CHORD_DB = [37, 44, 49, 53]; // Db2 Ab2 Db3 F3
  const CHORD_EB = [39, 46, 51, 55]; // Eb2 Bb2 Eb3 G3
  const CHORD_CM = [36, 48, 51, 55]; // C2 C3 Eb3 G3

  // --- PART 1: Signature Piano Prelude (Bars 1-4) ---
  for (let rep = 0; rep < 2; rep++) {
    const boost = rep * 0.02;
    steps.push(["S", s, true]);
    pushLhArp(s, ...CHORD_FM);
    pushRhBar(s, [
      [0, 1.82, 65, 0.79 + boost], // F4
      [2, 1.82, 68, 0.81 + boost], // Ab4
      [4, 5.6, 72, 0.85 + boost], // C5
      [10, 1.82, 73, 0.83 + boost], // Db5
      [12, 1.82, 68, 0.80 + boost], // Ab4
      [14, 1.82, 70, 0.82 + boost], // Bb4
    ]);
    steps.push(["S", s + 15.7, false]);
    s += 16;

    steps.push(["S", s, true]);
    if (rep === 0) {
      pushLhArp(s, ...CHORD_CM);
      pushRhBar(s, [
        [0, 9.4, 67, 0.83], // G4
        [10, 2.5, 63, 0.71], // Eb4 breath echo
        [13, 2.6, 67, 0.73], // G4 pickup
      ]);
    } else {
      pushLhArp(s, ...CHORD_EB);
      pushRhBar(s, [
        [0, 11.4, 67, 0.84], // G4
      ]);
    }
    steps.push(["S", s + 15.7, false]);
    s += 16;
  }

  // --- PART 2: Verse / Mukhda ("Hum tere bin ab reh nahi sakte...") ---
  // Phrase 1: "Hum tere bin ab reh nahi sakte" (Bars 5-6)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_FM);
  pushRhBar(s, [
    [0, 1.82, 72, 0.84], // C5
    [2, 1.82, 77, 0.88], // F5
    [4, 1.82, 75, 0.85], // Eb5
    [6, 2.7, 75, 0.86], // Eb5
    [9, 2.6, 73, 0.84], // Db5
    [12, 1.82, 73, 0.83], // Db5
    [14, 1.82, 72, 0.82], // C5
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_BBM);
  pushRhBar(s, [
    [0, 3.7, 70, 0.85], // Bb4
    [4, 1.82, 68, 0.82], // Ab4
    [6, 1.82, 70, 0.83], // Bb4
    [8, 1.82, 73, 0.84], // Db5
    [10, 5.2, 72, 0.82], // C5
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Phrase 2: "Tere bina kya wajood mera" (Bars 7-8)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_EB);
  pushRhBar(s, [
    [0, 1.82, 70, 0.83], // Bb4
    [2, 1.82, 68, 0.81], // Ab4
    [4, 1.82, 70, 0.83], // Bb4
    [6, 3.6, 68, 0.82], // Ab4
    [10, 1.82, 70, 0.84], // Bb4
    [12, 1.82, 68, 0.82], // Ab4
    [14, 1.82, 67, 0.81], // G4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_CM, 8);
  steps.push(["S", s + 7.8, false]);
  steps.push(["S", s + 8.0, true]);
  pushLhArp(s + 8, ...CHORD_FM, 8);
  pushRhBar(s, [
    [0, 3.7, 63, 0.80], // Eb4
    [4, 1.82, 63, 0.81], // Eb4
    [6, 9.2, 65, 0.84], // F4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Phrase 3: "Tujhse juda gar ho jayenge" (Bars 9-10)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_FM);
  pushRhBar(s, [
    [0, 1.82, 72, 0.85], // C5
    [2, 1.82, 77, 0.89], // F5
    [4, 1.82, 75, 0.86], // Eb5
    [6, 2.7, 75, 0.87], // Eb5
    [9, 2.6, 73, 0.85], // Db5
    [12, 1.82, 73, 0.84], // Db5
    [14, 1.82, 72, 0.83], // C5
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_BBM);
  pushRhBar(s, [
    [0, 3.7, 70, 0.86], // Bb4
    [4, 1.82, 68, 0.82], // Ab4
    [6, 1.82, 70, 0.84], // Bb4
    [8, 1.82, 73, 0.85], // Db5
    [10, 5.2, 72, 0.83], // C5
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Phrase 4: "Toh khud se hi ho jayenge judaa" (Bars 11-12)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_EB);
  pushRhBar(s, [
    [0, 1.82, 70, 0.84], // Bb4
    [2, 1.82, 68, 0.82], // Ab4
    [4, 1.82, 70, 0.84], // Bb4
    [6, 3.6, 68, 0.83], // Ab4
    [10, 1.82, 70, 0.85], // Bb4
    [12, 1.82, 68, 0.83], // Ab4
    [14, 1.82, 67, 0.82], // G4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_CM, 8);
  steps.push(["S", s + 7.8, false]);
  steps.push(["S", s + 8.0, true]);
  pushLhArp(s + 8, ...CHORD_FM, 8);
  pushRhBar(s, [
    [0, 1.82, 63, 0.80], // Eb4
    [2, 3.7, 65, 0.83], // F4
    [6, 1.82, 68, 0.82], // Ab4
    [8, 1.82, 67, 0.81], // G4
    [10, 5.2, 65, 0.84], // F4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // --- PART 3: Chorus ("Kyunki tum hi ho, ab tum hi ho...") ---
  // Bar 13: "Kyunki tum hi ho" (Fm)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_FM);
  pushRhBar(s, [
    [0, 1.82, 68, 0.86], // Ab4
    [2, 1.82, 70, 0.87], // Bb4
    [4, 3.7, 72, 0.90], // C5
    [8, 1.82, 68, 0.85], // Ab4
    [10, 5.4, 70, 0.88], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 14: "Ab tum hi ho" (Db)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_DB);
  pushRhBar(s, [
    [0, 1.82, 68, 0.86], // Ab4
    [2, 1.82, 70, 0.87], // Bb4
    [4, 3.7, 72, 0.90], // C5
    [8, 1.82, 68, 0.85], // Ab4
    [10, 5.4, 70, 0.88], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 15: "Zindagi ab tum hi" (Eb)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_EB);
  pushRhBar(s, [
    [0, 1.82, 67, 0.85], // G4
    [2, 1.82, 70, 0.87], // Bb4
    [4, 3.7, 68, 0.86], // Ab4
    [8, 1.82, 67, 0.84], // G4
    [10, 1.82, 65, 0.83], // F4
    [12, 1.82, 67, 0.84], // G4
    [14, 1.82, 63, 0.81], // Eb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 16: "ho..." (Cm -> Fm)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_CM, 8);
  steps.push(["S", s + 7.8, false]);
  steps.push(["S", s + 8.0, true]);
  pushLhArp(s + 8, ...CHORD_FM, 8);
  pushRhBar(s, [
    [0, 7.4, 65, 0.86], // F4
    [8, 2.8, 68, 0.77], // Ab4
    [12, 2.8, 70, 0.79], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 17: "Chain bhi, mera" (Fm)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_FM);
  pushRhBar(s, [
    [0, 3.7, 72, 0.90], // C5
    [4, 1.82, 68, 0.85], // Ab4
    [6, 5.4, 70, 0.87], // Bb4
    [12, 1.82, 68, 0.84], // Ab4
    [14, 1.82, 70, 0.85], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 18: "dard bhi..." (Db)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_DB);
  pushRhBar(s, [
    [0, 3.7, 72, 0.90], // C5
    [4, 1.82, 68, 0.85], // Ab4
    [6, 5.4, 70, 0.87], // Bb4
    [12, 1.82, 68, 0.83], // Ab4
    [14, 1.82, 70, 0.84], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 19: "Meri aashiqui ab tum" (Eb)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_EB);
  pushRhBar(s, [
    [0, 1.82, 67, 0.86], // G4
    [2, 1.82, 65, 0.84], // F4
    [4, 1.82, 67, 0.86], // G4
    [6, 1.82, 70, 0.88], // Bb4
    [8, 3.7, 68, 0.87], // Ab4
    [12, 1.82, 67, 0.85], // G4
    [14, 1.82, 65, 0.83], // F4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // Bar 20: "hi ho..." (Cm -> Fm)
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_CM, 8);
  steps.push(["S", s + 7.8, false]);
  steps.push(["S", s + 8.0, true]);
  pushLhArp(s + 8, ...CHORD_FM, 8);
  pushRhBar(s, [
    [0, 1.82, 67, 0.85], // G4
    [2, 1.82, 63, 0.82], // Eb4
    [4, 9.6, 65, 0.88], // F4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  // --- PART 4: Outro Motif Callback & Rolled F Minor Cadence (Bars 21-22) ---
  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_FM);
  pushRhBar(s, [
    [0, 1.82, 65, 0.78], // F4
    [2, 1.82, 68, 0.80], // Ab4
    [4, 5.6, 72, 0.83], // C5
    [10, 1.82, 73, 0.81], // Db5
    [12, 1.82, 68, 0.78], // Ab4
    [14, 1.82, 70, 0.80], // Bb4
  ]);
  steps.push(["S", s + 15.7, false]);
  s += 16;

  steps.push(["S", s, true]);
  pushLhArp(s, ...CHORD_CM, 8);
  steps.push(["S", s + 7.8, false]);
  steps.push(["S", s + 8.0, true]);
  steps.push([s, 5.4, 67, 0.80, "R"]); // G4
  steps.push([s + 6, 1.82, 63, 0.74, "R"]); // Eb4
  // Rolled final F minor chord (F2-C3-F3-Ab4-C5-F5)
  steps.push([s + 8.0, 13.5, 41, 0.76, "L"]);
  steps.push([s + 8.6, 12.9, 48, 0.72, "L"]);
  steps.push([s + 9.2, 12.3, 53, 0.74, "L"]);
  steps.push([s + 10.0, 11.5, 68, 0.76, "R"]);
  steps.push([s + 10.8, 10.7, 72, 0.78, "R"]);
  steps.push([s + 11.6, 9.9, 77, 0.82, "R"]);
  steps.push(["S", s + 23.0, false]);

  return steps;
}

export const BUILTIN_MELODIES = [
  compileSongDefinition({
    id: "bach_prelude_c_bwv846",
    title: "Prelude in C Major (BWV 846)",
    composer: "J. S. Bach",
    category: "Baroque Study",
    bpm: 86,
    stepSec: 0.175,
    steps: buildBachPreludeSteps(),
  }),
  compileSongDefinition({
    id: "beethoven_fur_elise",
    title: "Für Elise (Bagatelle in A Minor)",
    composer: "L. van Beethoven",
    category: "Classical Favorite",
    bpm: 112,
    stepSec: 0.135,
    steps: buildFurEliseSteps(),
  }),
  compileSongDefinition({
    id: "mozart_sonata_k545",
    title: "Sonata Facile in C, K. 545",
    composer: "W. A. Mozart",
    category: "Classical Sonata",
    bpm: 118,
    stepSec: 0.128,
    steps: buildMozartK545Steps(),
  }),
  compileSongDefinition({
    id: "beethoven_moonlight_adagio",
    title: "Moonlight Sonata (Adagio Motif)",
    composer: "L. van Beethoven",
    category: "Nocturne",
    bpm: 64,
    stepSec: 0.31,
    steps: buildMoonlightSteps(),
  }),
  compileSongDefinition({
    id: "satie_gymnopedie_no1",
    title: "Gymnopédie No. 1",
    composer: "E. Satie",
    category: "Lyrical Waltz",
    bpm: 84,
    stepSec: 0.71,
    steps: buildGymnopedieSteps(),
  }),
  compileSongDefinition({
    id: "chopin_nocturne_op9_no2",
    title: "Nocturne in E-flat, Op. 9 No. 2",
    composer: "F. Chopin",
    category: "Romantic Cantabile",
    bpm: 68,
    stepSec: 0.32,
    steps: buildChopinNocturneSteps(),
  }),
  compileSongDefinition({
    id: "tum_hi_ho_aashiqui_2",
    title: "Tum Hi Ho",
    composer: "Mithoon",
    movie: "Aashiqui 2",
    language: "Hindi",
    category: "Indian Romantic Songs",
    license: "Licensed WebAudio piano notation arrangement · Comp. Mithoon (Aashiqui 2)",
    bpm: 94,
    stepSec: 0.16,
    steps: buildTumHiHoSteps(),
  }),
];

function sanitizeSavedRecording(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || typeof raw.title !== "string") return null;
  if (!Array.isArray(raw.events) || raw.events.length === 0) return null;

  const cleanEvents = [];
  let maxEnd = 0;
  let noteCount = 0;

  for (let i = 0; i < Math.min(raw.events.length, MAX_EVENTS_PER_RECORDING); i++) {
    const ev = raw.events[i];
    if (!ev || typeof ev !== "object") continue;
    const t = Number(ev.t);
    if (!Number.isFinite(t) || t < 0) continue;

    if (ev.type === "sustain") {
      cleanEvents.push({ t, type: "sustain", down: Boolean(ev.down) });
      if (t > maxEnd) maxEnd = t;
    } else if (ev.type === "note") {
      const midi = Math.round(Number(ev.midi));
      if (!Number.isFinite(midi) || midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) continue;
      const dur = clamp(Number(ev.dur || 0.25), 0.05, 16.0);
      const vel = clamp(Number(ev.vel || 0.84), 0.15, 1.0);
      const hand = normalizeHand(ev.hand, midi);
      cleanEvents.push({ t, type: "note", midi, dur, vel, hand });
      noteCount++;
      if (t + dur > maxEnd) maxEnd = t + dur;
    }
  }

  if (noteCount === 0) return null;
  cleanEvents.sort((a, b) => a.t - b.t);

  return {
    id: raw.id,
    title: raw.title.slice(0, 64),
    composer: typeof raw.composer === "string" ? raw.composer.slice(0, 48) : "Your Recording",
    category: "Saved Take",
    durationSec: Number(Math.max(0.5, Number(raw.durationSec) || maxEnd + 0.4).toFixed(2)),
    noteCount,
    createdAt: Number(raw.createdAt) || Date.now(),
    isBuiltin: false,
    events: cleanEvents,
  };
}

export class PianoMelodyStudio {
  constructor({
    acoustics = null,
    fortepianoRig = null,
    pianistRig = null,
    storage = null,
    onStateChange = () => {},
    onNoteVisual = () => {},
    onWakeRender = () => {},
  } = {}) {
    this.acoustics = acoustics;
    this.fortepianoRig = fortepianoRig;
    this.pianistRig = pianistRig;
    this.storage = storage || (typeof window !== "undefined" ? window.localStorage : null);
    this.onStateChange = onStateChange;
    this.onNoteVisual = onNoteVisual;
    this.onWakeRender = onWakeRender;

    this.active = false;
    this.mode = "free"; // "free" | "melody"
    this.selectedId = "free";
    this.playbackState = "stopped"; // "stopped" | "playing" | "paused"
    this.tempoScale = 1.0;

    this.currentTimeSec = 0;
    this.durationSec = 0;
    this._events = [];
    this._eventPtr = 0;
    this._lastWallSec = 0;

    // Reference-counted playback notes so overlapping pitches release cleanly
    this._activeNotes = new Map();
    this._sustainEngaged = false;

    // Pre-allocated release event pool (zero GC during frame loop)
    this._scheduledOffs = [];
    this._offPool = Array.from({ length: 56 }, () => ({ offTime: 0, midi: 60 }));

    // Live Recording state
    this.isRecording = false;
    this._recStartMs = 0;
    this._recRawEvents = [];
    this._recOpenNotes = new Map();
    this._recSustainDown = false;
    this.unsavedTake = null;

    this.builtinMelodies = BUILTIN_MELODIES;
    this.savedMelodies = this._loadSavedFromStorage();
  }

  setFortepianoRig(rig) {
    this.fortepianoRig = rig;
  }

  setPianistRig(rig) {
    this.pianistRig = rig;
  }

  _loadSavedFromStorage() {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out = [];
      for (const item of parsed) {
        const clean = sanitizeSavedRecording(item);
        if (clean) out.push(clean);
        if (out.length >= MAX_SAVED_RECORDINGS) break;
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  _persistSavedToStorage() {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.savedMelodies));
    } catch (_) {
      // Ignore quota / private-browsing storage errors
    }
  }

  getAllSongs() {
    const list = [];
    if (this.unsavedTake) list.push(this.unsavedTake);
    for (const s of this.savedMelodies) list.push(s);
    for (const b of this.builtinMelodies) list.push(b);
    return list;
  }

  getSelectedSong() {
    if (this.selectedId === "free") return null;
    if (this.unsavedTake && this.unsavedTake.id === this.selectedId) return this.unsavedTake;
    return (
      this.savedMelodies.find((s) => s.id === this.selectedId) ||
      this.builtinMelodies.find((s) => s.id === this.selectedId) ||
      null
    );
  }

  getSnapshot() {
    const song = this.getSelectedSong();
    return {
      active: this.active,
      mode: this.mode,
      selectedId: this.selectedId,
      songTitle: song ? song.title : "Free Play",
      songComposer: song ? song.composer : "PC Keyboard / Touch Keys",
      songMovie: song?.movie || "",
      songLanguage: song?.language || "",
      songCategory: song?.category || "",
      isUnsavedTake: Boolean(this.unsavedTake && song && song.id === this.unsavedTake.id),
      hasUnsavedTake: Boolean(this.unsavedTake),
      playbackState: this.playbackState,
      tempoScale: this.tempoScale,
      currentTimeSec: this.currentTimeSec,
      durationSec: this.durationSec,
      isRecording: this.isRecording,
      recordedNoteCount: this._recRawEvents.filter((e) => e.type === "note").length + this._recOpenNotes.size,
      builtinMelodies: this.builtinMelodies,
      savedMelodies: this.savedMelodies,
      unsavedTake: this.unsavedTake,
    };
  }

  _emitState() {
    this.onStateChange(this.getSnapshot());
  }

  setActive(active) {
    const next = Boolean(active);
    if (this.active === next) return;
    this.active = next;
    if (!next) {
      if (this.isRecording) this.stopRecording({ autoSelect: false });
      this.stop({ keepSelection: true });
    } else {
      this.acoustics?.preloadKeySamples?.();
    }
    this._emitState();
  }

  _dispatchNoteOn(midi, vel, hand) {
    const count = this._activeNotes.get(midi) || 0;
    this._activeNotes.set(midi, count + 1);
    if (count === 0) {
      this.acoustics?.playInteractiveNoteOn?.(midi, vel);
      this.fortepianoRig?.strikeKey?.(midi, vel);
      this.pianistRig?.noteOn?.(midi, vel, hand);
      this.onNoteVisual(midi, true);
      this.onWakeRender();
    }
  }

  _dispatchNoteOff(midi) {
    const count = this._activeNotes.get(midi) || 0;
    if (count <= 1) {
      this._activeNotes.delete(midi);
      this.acoustics?.playInteractiveNoteOff?.(midi);
      this.fortepianoRig?.releaseKey?.(midi);
      this.pianistRig?.noteOff?.(midi);
      this.onNoteVisual(midi, false);
      this.onWakeRender();
    } else {
      this._activeNotes.set(midi, count - 1);
    }
  }

  _dispatchSustain(down) {
    const next = Boolean(down);
    if (this._sustainEngaged === next) return;
    this._sustainEngaged = next;
    this.acoustics?.setKneeLever?.(next);
    this.pianistRig?.setSustain?.(next);
    this.onWakeRender();
  }

  _releaseAllPlaybackNotes() {
    for (let i = 0; i < this._scheduledOffs.length; i++) {
      this._offPool.push(this._scheduledOffs[i]);
    }
    this._scheduledOffs.length = 0;

    if (this._activeNotes.size > 0) {
      for (const midi of Array.from(this._activeNotes.keys())) {
        this.acoustics?.playInteractiveNoteOff?.(midi);
        this.fortepianoRig?.releaseKey?.(midi);
        this.pianistRig?.noteOff?.(midi);
        this.onNoteVisual(midi, false);
      }
      this._activeNotes.clear();
    }
    if (this._sustainEngaged) {
      this._dispatchSustain(false);
    }
    this.onWakeRender();
  }

  selectMelody(id, { autoPlay = false } = {}) {
    if (id === "free") {
      this.returnToFreePlay();
      return true;
    }

    const song =
      (this.unsavedTake && this.unsavedTake.id === id ? this.unsavedTake : null) ||
      this.savedMelodies.find((s) => s.id === id) ||
      this.builtinMelodies.find((s) => s.id === id);

    if (!song) return false;

    this._releaseAllPlaybackNotes();
    this.mode = "melody";
    this.selectedId = song.id;
    this._events = song.events;
    this._eventPtr = 0;
    this.currentTimeSec = 0;
    this.durationSec = song.durationSec;
    this.playbackState = "stopped";

    if (autoPlay && this.active) {
      this.play();
    } else {
      this._emitState();
    }
    return true;
  }

  returnToFreePlay() {
    this._releaseAllPlaybackNotes();
    this.playbackState = "stopped";
    this.mode = "free";
    this.selectedId = "free";
    this._events = [];
    this._eventPtr = 0;
    this.currentTimeSec = 0;
    this.durationSec = 0;
    this._emitState();
  }

  play() {
    if (!this.active) return false;
    if (this.isRecording) {
      this.stopRecording({ autoSelect: true });
    }

    // If user clicks Play from Free Play, automatically select the first library melody
    if (this.mode === "free" || this._events.length === 0) {
      const fallback = this.unsavedTake || this.savedMelodies[0] || this.builtinMelodies[0];
      if (!fallback) return false;
      this.selectMelody(fallback.id, { autoPlay: false });
    }

    if (this.currentTimeSec >= this.durationSec) {
      this.currentTimeSec = 0;
      this._eventPtr = 0;
    }

    this.acoustics?.ensureContext?.();
    this.acoustics?.resumeNonBlocking?.();
    this.acoustics?.preloadKeySamples?.();

    this.playbackState = "playing";
    this._lastWallSec = performance.now() * 0.001;
    this.onWakeRender();
    this._emitState();
    return true;
  }

  pause() {
    if (this.playbackState !== "playing") return;
    this.playbackState = "paused";
    this._releaseAllPlaybackNotes();
    this._emitState();
  }

  togglePlayPause() {
    if (this.playbackState === "playing") {
      this.pause();
    } else {
      this.play();
    }
  }

  stop({ keepSelection = true } = {}) {
    this._releaseAllPlaybackNotes();
    this.playbackState = "stopped";
    this.currentTimeSec = 0;
    this._eventPtr = 0;
    if (!keepSelection) {
      this.returnToFreePlay();
      return;
    }
    this._emitState();
  }

  restart() {
    if (this.mode === "free" || this._events.length === 0) {
      const fallback = this.unsavedTake || this.savedMelodies[0] || this.builtinMelodies[0];
      if (!fallback) return false;
      return this.selectMelody(fallback.id, { autoPlay: true });
    }
    this._releaseAllPlaybackNotes();
    this.currentTimeSec = 0;
    this._eventPtr = 0;
    this.playbackState = "stopped";
    return this.play();
  }

  seekNormalized(ratio) {
    if (this._events.length === 0 || this.durationSec <= 0) return;
    const t = clamp(Number(ratio) || 0, 0, 1) * this.durationSec;
    this._releaseAllPlaybackNotes();
    this.currentTimeSec = t;
    let ptr = 0;
    while (ptr < this._events.length && this._events[ptr].t < t) {
      ptr++;
    }
    this._eventPtr = ptr;
    this._lastWallSec = performance.now() * 0.001;
    this._emitState();
  }

  setTempoScale(scale) {
    const next = clamp(Math.round(Number(scale) * 20) / 20, 0.5, 1.75);
    if (!Number.isFinite(next) || next === this.tempoScale) return this.tempoScale;
    this.tempoScale = next;
    this._emitState();
    return this.tempoScale;
  }

  stepTempo(delta) {
    return this.setTempoScale(this.tempoScale + delta);
  }

  // --- LIVE RECORDER ---
  startRecording() {
    if (!this.active) return false;
    this._releaseAllPlaybackNotes();
    this.playbackState = "stopped";
    this.mode = "free";
    this.selectedId = "free";
    this._events = [];
    this._eventPtr = 0;
    this.currentTimeSec = 0;
    this.durationSec = 0;

    this.isRecording = true;
    this._recStartMs = performance.now();
    this._recRawEvents = [];
    this._recOpenNotes.clear();
    this._recSustainDown = false;
    this._emitState();
    return true;
  }

  recordInputActivity(rawMidi, isDown, velocity = 0.84) {
    if (!this.active || !this.isRecording) return;
    const t = Math.max(0, (performance.now() - this._recStartMs) * 0.001);

    if (rawMidi === -1) {
      const nextDown = Boolean(isDown);
      if (this._recSustainDown !== nextDown) {
        this._recSustainDown = nextDown;
        if (this._recRawEvents.length < MAX_EVENTS_PER_RECORDING) {
          this._recRawEvents.push({ t, type: "sustain", down: nextDown });
        }
      }
      return;
    }

    const midi = Math.round(Number(rawMidi));
    if (midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) return;

    if (isDown) {
      // Close any orphan instance of same pitch cleanly before reopening
      const prev = this._recOpenNotes.get(midi);
      if (prev) {
        this._recOpenNotes.delete(midi);
        if (this._recRawEvents.length < MAX_EVENTS_PER_RECORDING) {
          this._recRawEvents.push({
            t: prev.t,
            type: "note",
            midi,
            dur: clamp(t - prev.t, 0.06, 12.0),
            vel: prev.vel,
            hand: normalizeHand(null, midi),
          });
        }
      }
      this._recOpenNotes.set(midi, {
        t,
        vel: clamp(Number(velocity) || 0.84, 0.2, 1.0),
      });
      this._emitState();
    } else {
      const open = this._recOpenNotes.get(midi);
      if (!open) return;
      this._recOpenNotes.delete(midi);
      if (this._recRawEvents.length < MAX_EVENTS_PER_RECORDING) {
        this._recRawEvents.push({
          t: open.t,
          type: "note",
          midi,
          dur: clamp(t - open.t, 0.06, 12.0),
          vel: open.vel,
          hand: normalizeHand(null, midi),
        });
      }
    }
  }

  stopRecording({ autoSelect = true } = {}) {
    if (!this.isRecording) return null;
    const endT = Math.max(0.1, (performance.now() - this._recStartMs) * 0.001);

    for (const [midi, open] of this._recOpenNotes.entries()) {
      if (this._recRawEvents.length < MAX_EVENTS_PER_RECORDING) {
        this._recRawEvents.push({
          t: open.t,
          type: "note",
          midi,
          dur: clamp(endT - open.t, 0.08, 12.0),
          vel: open.vel,
          hand: normalizeHand(null, midi),
        });
      }
    }
    this._recOpenNotes.clear();

    if (this._recSustainDown && this._recRawEvents.length < MAX_EVENTS_PER_RECORDING) {
      this._recRawEvents.push({ t: endT, type: "sustain", down: false });
    }
    this._recSustainDown = false;
    this.isRecording = false;

    const noteEvents = this._recRawEvents.filter((e) => e.type === "note");
    if (noteEvents.length === 0) {
      this._recRawEvents = [];
      this._emitState();
      return null;
    }

    // Trim leading silence up to 0.12s so replay feels immediate and tight
    this._recRawEvents.sort((a, b) => a.t - b.t);
    const firstT = this._recRawEvents[0].t;
    const shift = firstT > 0.15 ? firstT - 0.12 : 0;
    let maxEnd = 0;
    const normalized = this._recRawEvents.map((ev) => {
      const t = Math.max(0, Number((ev.t - shift).toFixed(4)));
      if (ev.type === "note") {
        const end = t + ev.dur;
        if (end > maxEnd) maxEnd = end;
        return { ...ev, t };
      }
      if (t > maxEnd) maxEnd = t;
      return { ...ev, t };
    });

    const take = {
      id: "__latest_recording__",
      title: `Recorded Take (${noteEvents.length} notes)`,
      composer: "Live Recording",
      category: "Unsaved Take",
      durationSec: Number(Math.max(0.6, maxEnd + 0.35).toFixed(2)),
      noteCount: noteEvents.length,
      createdAt: Date.now(),
      isBuiltin: false,
      events: normalized,
    };

    this.unsavedTake = take;
    this._recRawEvents = [];

    if (autoSelect) {
      this.selectMelody(take.id, { autoPlay: false });
    } else {
      this._emitState();
    }
    return take;
  }

  saveCurrentRecording(customTitle = "") {
    const source = this.unsavedTake;
    if (!source || !Array.isArray(source.events) || source.events.length === 0) {
      return null;
    }

    const index = this.savedMelodies.length + 1;
    const trimmed = String(customTitle || "").trim();
    const title = trimmed || `Koerner Take #${index}`;
    const saved = sanitizeSavedRecording({
      id: `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      composer: "Saved Performance",
      durationSec: source.durationSec,
      createdAt: Date.now(),
      events: source.events,
    });
    if (!saved) return null;

    this.savedMelodies.unshift(saved);
    if (this.savedMelodies.length > MAX_SAVED_RECORDINGS) {
      this.savedMelodies.length = MAX_SAVED_RECORDINGS;
    }
    this._persistSavedToStorage();
    this.unsavedTake = null;
    this.selectMelody(saved.id, { autoPlay: false });
    return saved;
  }

  deleteSavedMelody(id) {
    const idx = this.savedMelodies.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    this.savedMelodies.splice(idx, 1);
    this._persistSavedToStorage();
    if (this.selectedId === id) {
      this.returnToFreePlay();
    } else {
      this._emitState();
    }
    return true;
  }

  update(nowSec) {
    if (!this.active || this.playbackState !== "playing" || this._events.length === 0) {
      return false;
    }

    const wallNow = Number.isFinite(nowSec) ? nowSec : performance.now() * 0.001;
    const wallDt = clamp(wallNow - this._lastWallSec, 0, 1.5);
    this._lastWallSec = wallNow;

    this.currentTimeSec += wallDt * this.tempoScale;
    const t = this.currentTimeSec;

    // Execute due note releases and new events in strict chronological timestamp order
    // so back-to-back repeated notes always release cleanly before re-striking.
    while (true) {
      const nextEv =
        this._eventPtr < this._events.length && this._events[this._eventPtr].t <= t
          ? this._events[this._eventPtr]
          : null;

      let earliestOffIdx = -1;
      let earliestOffTime = Infinity;
      for (let i = 0; i < this._scheduledOffs.length; i++) {
        const offT = this._scheduledOffs[i].offTime;
        if (offT <= t && offT < earliestOffTime) {
          earliestOffTime = offT;
          earliestOffIdx = i;
        }
      }

      if (!nextEv && earliestOffIdx === -1) break;

      if (earliestOffIdx !== -1 && (!nextEv || earliestOffTime <= nextEv.t)) {
        const item = this._scheduledOffs[earliestOffIdx];
        this._dispatchNoteOff(item.midi);
        const last = this._scheduledOffs.pop();
        if (earliestOffIdx < this._scheduledOffs.length) {
          this._scheduledOffs[earliestOffIdx] = last;
        }
        this._offPool.push(item);
      } else if (nextEv) {
        this._eventPtr++;
        if (nextEv.type === "note") {
          this._dispatchNoteOn(nextEv.midi, nextEv.vel, nextEv.hand);
          const item = this._offPool.pop() || { offTime: 0, midi: 60 };
          item.offTime = nextEv.t + nextEv.dur;
          item.midi = nextEv.midi;
          this._scheduledOffs.push(item);
        } else if (nextEv.type === "sustain") {
          this._dispatchSustain(nextEv.down);
        }
      }
    }

    if (t >= this.durationSec && this._scheduledOffs.length === 0) {
      this._releaseAllPlaybackNotes();
      this.playbackState = "stopped";
      this.currentTimeSec = 0;
      this._eventPtr = 0;
      this._emitState();
      return false;
    }

    return true;
  }

  dispose() {
    this._releaseAllPlaybackNotes();
    this.isRecording = false;
    this._recOpenNotes.clear();
  }
}
