/**
 * Realistic Instanced Concert Audience Crowd System (GPU-Articulated + Two-Tier LOD)
 *
 * Populates Koerner Hall's 1,135 auditorium chairs with diverse, anatomically
 * proportioned classical concert spectators wearing evening & formal attire.
 * Uses a single merged BufferGeometry per archetype (6 High-LOD + 6 Low-LOD)
 * with GPU vertex-shader articulation for:
 *   - Natural staggered breathing & subtle posture shifts
 *   - Stage-attentive head turns, nods & occasional companion glances
 *   - Asynchronous natural upper-eyelid blinking
 *   - Realistic hand-raising & staggered clapping waves during applause
 *   - True Koerner Hall baked Cycles GI per-seat irradiance (aIrradiance)
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { blenderToThreeVec3 } from "./seat_controller.js";

// ============================================================================
// PART ZONE & COLOR SLOT CONSTANTS (Shared between Geometry Builder & GLSL)
// ============================================================================
const ZONE_LOWER_STATIONARY = 0; // Pelvis, thighs, calves, shoes, lower skirt/gown
const ZONE_TORSO = 1; // Waist, chest, lapels, shirt, necklace, shoulders
const ZONE_HEAD = 2; // Neck, cranium, jaw, nose, ears, hair, eyes, brows, lips
const ZONE_EYELID_L = 3; // Left upper eyelid (blinks around left eye socket)
const ZONE_EYELID_R = 4; // Right upper eyelid (blinks around right eye socket)
const ZONE_ARM_UPPER_L = 5; // Left upper arm
const ZONE_ARM_UPPER_R = 6; // Right upper arm
const ZONE_ARM_LOWER_L = 7; // Left forearm + cuff + hand
const ZONE_ARM_LOWER_R = 8; // Right forearm + cuff + hand

const SLOT_SKIN = 0;
const SLOT_HAIR = 1;
const SLOT_OUTER = 2; // Jacket / Blazer / Gown bodice & drape
const SLOT_INNER = 3; // Shirt / Blouse / Tie / Scarf / Jewelry
const SLOT_LOWER = 4; // Trousers / Cocktail skirt
const SLOT_SHOES = 5; // Dark polished leather shoes / evening pumps
const SLOT_SCLERA = 6; // Soft off-white eye sclera
const SLOT_IRIS = 7; // Dark iris / pupil / lash line
const SLOT_LIPS = 8; // Subtle natural lip tone derived from skin color

// ============================================================================
// DETERMINISTIC HASH / PRNG HELPERS
// ============================================================================
function hashFloat(seed, salt = 0) {
  let x = (seed * 374761393 + salt * 668265263) | 0;
  x = ((x ^ (x >>> 13)) * 1274126177) | 0;
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

function pickPalette(palette, r) {
  return palette[Math.min(palette.length - 1, Math.floor(r * palette.length))];
}

// Realistic concert hall palettes (sRGB hex converted cleanly to linear RGB)
const SKIN_TONES = [
  0xf2cdb4, // fair ivory-peach
  0xe7b99b, // warm light peach
  0xdeb08c, // light golden beige
  0xd59f79, // warm olive-tan
  0xc68a63, // Mediterranean olive
  0xb47752, // golden amber
  0x9a5f3f, // rich caramel bronze
  0x7e4a31, // warm chestnut
  0x613824, // deep espresso brown
  0x4b2b1d, // rich mahogany
];

const HAIR_TONES = [
  0x141110, // jet black
  0x221914, // dark espresso
  0x362419, // rich dark brown
  0x4e3222, // warm chestnut
  0x6b3f28, // auburn brown
  0x8a643d, // warm sandy brown
  0xaa8954, // muted golden blonde
  0x575452, // salt-and-pepper slate
  0xb9b6b0, // refined silver-grey
];

const MENS_OUTER_TONES = [
  0x141519, // obsidian black tuxedo
  0x191d28, // midnight concert navy
  0x252830, // charcoal slate
  0x2d2420, // deep espresso tweed
  0x2e2126, // dark burgundy-plum wool
  0x1d2624, // deep forest-charcoal
  0x343840, // tailored slate grey
  0x3e342b, // warm camel-umber jacket
];

const WOMENS_OUTER_TONES = [
  0x16151a, // classic evening black
  0x1c2235, // deep sapphire midnight
  0x4d1822, // rich Bordeaux velvet
  0x18342b, // emerald evening silk
  0x321d36, // deep aubergine plum
  0x2c303a, // tailored slate blazer
  0x6f5746, // warm champagne-bronze
  0x22384b, // Prussian teal-navy
  0x5e2524, // crimson claret
  0x3e3a37, // charcoal crepe
];

const INNER_SHIRT_TONES = [
  0xf0ebe2, // crisp ivory dress shirt
  0xe4dfd6, // soft cream silk
  0xc9d2de, // pale ice-blue dress shirt
  0x24262e, // dark charcoal turtleneck
  0xd8c9b8, // champagne satin
  0xebd8d6, // muted blush silk
];

const LOWER_TONES = [
  0x131317, // formal black wool
  0x1a1e28, // midnight trousers
  0x25272e, // charcoal wool
  0x2e2824, // dark espresso
  0x35373d, // slate grey
];

const _tmpColor = new THREE.Color();

// ============================================================================
// GEOMETRY TAGGING & CONSTRUCTION HELPERS
// ============================================================================
function normalizeToNonIndexed(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function tagGeometry(rawGeo, partZone, colorSlot) {
  const g = normalizeToNonIndexed(rawGeo);
  rawGeo.dispose();
  const count = g.attributes.position.count;
  const zones = new Float32Array(count);
  const slots = new Float32Array(count);
  zones.fill(partZone);
  slots.fill(colorSlot);
  g.setAttribute("aPartZone", new THREE.BufferAttribute(zones, 1));
  g.setAttribute("aColorSlot", new THREE.BufferAttribute(slots, 1));
  // Ensure consistent minimal attribute footprint (strip uv/tangent bloat for crowd perf)
  for (const attrName of Object.keys(g.attributes)) {
    if (
      attrName !== "position" &&
      attrName !== "normal" &&
      attrName !== "aPartZone" &&
      attrName !== "aColorSlot"
    ) {
      g.deleteAttribute(attrName);
    }
  }
  return g;
}

function makeCapsuleBetween(p0, p1, rTop, rBot, radialSegs = 10) {
  const v0 = new THREE.Vector3(p0[0], p0[1], p0[2]);
  const v1 = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const dir = v1.clone().sub(v0);
  const len = Math.max(0.002, dir.length());
  const mid = v0.clone().add(v1).multiplyScalar(0.5);
  const cyl = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  cyl.applyMatrix4(m);
  return cyl;
}

function makeTransformedGeo(geo, { pos = null, rot = null, scale = null } = {}) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = rot ? new THREE.Euler(rot[0], rot[1], rot[2], "XYZ") : new THREE.Euler();
  q.setFromEuler(e);
  m.compose(
    pos ? new THREE.Vector3(pos[0], pos[1], pos[2]) : new THREE.Vector3(),
    q,
    scale ? new THREE.Vector3(scale[0], scale[1], scale[2]) : new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(m);
  return geo;
}

// ============================================================================
// ANATOMICAL PIVOT CONSTANTS (Must match vertex shader identically!)
// Chair origin (0,0,0) = riser floor; +Z = facing stage; cushion top y ≈ 0.47
// ============================================================================
const HIP_PIVOT = [0.0, 0.535, 0.0];
const NECK_PIVOT = [0.0, 0.945, -0.002];
const EYE_PIVOT_L = [-0.030, 1.095, 0.072];
const EYE_PIVOT_R = [0.030, 1.095, 0.072];
const SHOULDER_L = [-0.174, 0.875, -0.006];
const SHOULDER_R = [0.174, 0.875, -0.006];
const ELBOW_L = [-0.186, 0.635, 0.064];
const ELBOW_R = [0.186, 0.635, 0.064];

/**
 * Builds one seated concert spectator archetype (`0..5`) at either `"high"` or `"low"` LOD.
 * Every part uses exact real-world Koerner chair ergonomics so shoes sit at y=0,
 * thighs clear cushion y=0.47, back clears backrest z=-0.16, and arms clear armrests.
 */
function buildSpectatorArchetypeGeometry(archetypeId, lodLevel = "high") {
  const isHigh = lodLevel === "high";
  const parts = [];
  const push = (geo, zone, slot) => {
    parts.push(tagGeometry(geo, zone, slot));
  };

  const radSeg = isHigh ? 9 : 6;
  const sphW = isHigh ? 11 : 6;
  const sphH = isHigh ? 8 : 5;
  const limbSeg = isHigh ? 7 : 5;

  // Archetype traits:
  // 0: Tuxedo + Tie + Side-Parted Crop
  // 1: Lounge Suit + Open Collar + Swept Hair
  // 2: Tailored Blazer + Blouse + Wavy Shoulder Bob
  // 3: Formal Evening Gown + Draped Neckline + Classic Chignon Bun
  // 4: Velvet Dinner Jacket + Bowtie/Shirt + Textured Curly Crown
  // 5: Cocktail Dress & Bolero + Necklace + Swept Long Hair
  const hasSkirtGown = archetypeId === 3;
  const hasCocktailSkirt = archetypeId === 5;
  const isFemaleSilhouette = archetypeId === 2 || archetypeId === 3 || archetypeId === 5;

  const shoulderHalfW = isFemaleSilhouette ? 0.160 : 0.176;
  const waistRadius = isFemaleSilhouette ? 0.118 : 0.132;
  const chestTopR = isFemaleSilhouette ? 0.138 : 0.156;
  const pelvisScaleX = isFemaleSilhouette ? 1.18 : 1.12;
  const hipHalfX = isFemaleSilhouette ? 0.086 : 0.092;

  // --------------------------------------------------------------------------
  // 1. LOWER BODY (ZONE_LOWER_STATIONARY) — Pelvis, Legs, Skirt/Gown & Shoes
  // --------------------------------------------------------------------------
  if (hasSkirtGown) {
    // Draped formal gown seated skirt spanning from waist/hips over knees down to mid-calf
    const waistSeat = makeTransformedGeo(
      new THREE.CylinderGeometry(0.132, 0.165, 0.14, radSeg),
      { pos: [0, 0.525, 0.012], scale: [1.15, 1.0, 0.85] }
    );
    push(waistSeat, ZONE_LOWER_STATIONARY, SLOT_OUTER);

    const lapDrape = makeCapsuleBetween(
      [0, 0.515, 0.04],
      [0, 0.500, 0.355],
      0.160,
      0.155,
      radSeg
    );
    makeTransformedGeo(lapDrape, { scale: [1.14, 0.62, 1.0] });
    push(lapDrape, ZONE_LOWER_STATIONARY, SLOT_OUTER);

    const shinDrape = makeTransformedGeo(
      new THREE.CylinderGeometry(0.155, 0.195, 0.38, radSeg),
      { pos: [0, 0.315, 0.355], rot: [0.06, 0, 0], scale: [1.12, 1.0, 0.72] }
    );
    push(shinDrape, ZONE_LOWER_STATIONARY, SLOT_OUTER);
  } else {
    // Seated pelvis
    const pelvis = makeTransformedGeo(
      new THREE.CylinderGeometry(0.134, 0.136, 0.125, radSeg),
      { pos: [0, 0.522, -0.002], scale: [pelvisScaleX, 1.0, 0.76] }
    );
    push(pelvis, ZONE_LOWER_STATIONARY, SLOT_LOWER);

    if (hasCocktailSkirt) {
      const skirtLap = makeCapsuleBetween(
        [0, 0.522, 0.025],
        [0, 0.506, 0.340],
        0.154,
        0.148,
        radSeg
      );
      makeTransformedGeo(skirtLap, { scale: [1.15, 0.60, 1.0] });
      push(skirtLap, ZONE_LOWER_STATIONARY, SLOT_LOWER);
    }

    for (const side of [-1, 1]) {
      const hx = side * hipHalfX;
      if (!hasCocktailSkirt) {
        const thigh = makeCapsuleBetween(
          [hx, 0.520, 0.018],
          [side * 0.094, 0.502, 0.352],
          0.070,
          0.056,
          limbSeg
        );
        push(thigh, ZONE_LOWER_STATIONARY, SLOT_LOWER);
      }

      if (isHigh) {
        const knee = makeTransformedGeo(
          new THREE.SphereGeometry(0.052, limbSeg, Math.max(5, limbSeg - 2)),
          { pos: [side * 0.094, 0.498, 0.356] }
        );
        push(knee, ZONE_LOWER_STATIONARY, hasCocktailSkirt ? SLOT_SKIN : SLOT_LOWER);
      }

      const calf = makeCapsuleBetween(
        [side * 0.094, 0.495, 0.356],
        [side * 0.095, 0.070, 0.382],
        0.052,
        0.038,
        limbSeg
      );
      push(
        calf,
        ZONE_LOWER_STATIONARY,
        hasCocktailSkirt ? SLOT_SKIN : SLOT_LOWER
      );
    }
  }

  // Dress shoes / evening pumps sitting flush on riser at y = 0.002..0.06
  for (const side of [-1, 1]) {
    const sx = side * 0.095;
    if (hasSkirtGown) {
      // Exposed ankle peek
      const ankle = makeCapsuleBetween(
        [sx, 0.145, 0.376],
        [sx, 0.062, 0.384],
        0.036,
        0.032,
        limbSeg
      );
      push(ankle, ZONE_LOWER_STATIONARY, SLOT_SKIN);
    }
    const shoeBody = makeCapsuleBetween(
      [sx, 0.034, 0.378],
      [sx, 0.025, 0.506],
      0.038,
      0.031,
      isHigh ? 8 : 6
    );
    makeTransformedGeo(shoeBody, { scale: [1.0, 0.72, 1.0] });
    push(shoeBody, ZONE_LOWER_STATIONARY, SLOT_SHOES);

    if (isHigh) {
      const shoeHeel = makeTransformedGeo(
        new THREE.BoxGeometry(0.058, 0.034, 0.058),
        { pos: [sx, 0.017, 0.378] }
      );
      push(shoeHeel, ZONE_LOWER_STATIONARY, SLOT_SHOES);
    }
  }

  // --------------------------------------------------------------------------
  // 2. TORSO, CHEST, COLLAR & CONCERT ATTIRE (ZONE_TORSO)
  // --------------------------------------------------------------------------
  const lumbar = makeTransformedGeo(
    new THREE.CylinderGeometry(waistRadius * 1.06, waistRadius, 0.18, radSeg),
    { pos: [0, 0.628, -0.014], scale: [1.14, 1.0, 0.72] }
  );
  push(lumbar, ZONE_TORSO, SLOT_OUTER);

  const chest = makeTransformedGeo(
    new THREE.CylinderGeometry(chestTopR, waistRadius * 1.06, 0.21, radSeg),
    { pos: [0, 0.800, -0.010], scale: [1.18, 1.0, 0.73] }
  );
  push(chest, ZONE_TORSO, SLOT_OUTER);

  // Tapered sculpted shoulder yoke
  const yoke = makeCapsuleBetween(
    [-shoulderHalfW, 0.880, -0.006],
    [shoulderHalfW, 0.880, -0.006],
    0.055,
    0.055,
    isHigh ? 10 : 6
  );
  makeTransformedGeo(yoke, { scale: [1.0, 0.92, 0.86] });
  push(yoke, ZONE_TORSO, SLOT_OUTER);

  // Front concert shirt / silk blouse / neckline V-bib
  if (hasSkirtGown || hasCocktailSkirt) {
    const blouseBib = makeTransformedGeo(
      new THREE.CylinderGeometry(0.068, 0.048, 0.13, isHigh ? 10 : 6),
      { pos: [0, 0.865, 0.052], scale: [1.22, 1.0, 0.65] }
    );
    push(blouseBib, ZONE_TORSO, SLOT_INNER);

    if (isHigh) {
      // Subtle pearl/silver concert necklace accent
      const necklace = makeTransformedGeo(
        new THREE.TorusGeometry(0.058, 0.0065, 6, 14, Math.PI * 1.15),
        { pos: [0, 0.905, 0.022], rot: [Math.PI * 0.42, 0, Math.PI * 0.925] }
      );
      push(necklace, ZONE_TORSO, SLOT_INNER);
    }
  } else {
    // Crisp shirt front V-bib + collar + lapels + tie/bowtie
    const shirtFront = makeTransformedGeo(
      new THREE.BoxGeometry(0.098, 0.19, 0.026),
      { pos: [0, 0.808, 0.088], rot: [-0.06, 0, 0] }
    );
    push(shirtFront, ZONE_TORSO, SLOT_INNER);

    if (isHigh) {
      for (const side of [-1, 1]) {
        const lapel = makeTransformedGeo(
          new THREE.BoxGeometry(0.036, 0.18, 0.018),
          {
            pos: [side * 0.052, 0.816, 0.092],
            rot: [-0.06, side * 0.12, side * 0.17],
          }
        );
        push(lapel, ZONE_TORSO, SLOT_OUTER);
      }

      if (archetypeId === 0 || archetypeId === 4) {
        // Classic concert bowtie
        const bowL = makeTransformedGeo(
          new THREE.ConeGeometry(0.016, 0.032, 6),
          { pos: [-0.016, 0.896, 0.095], rot: [0, 0, -Math.PI / 2] }
        );
        const bowR = makeTransformedGeo(
          new THREE.ConeGeometry(0.016, 0.032, 6),
          { pos: [0.016, 0.896, 0.095], rot: [0, 0, Math.PI / 2] }
        );
        push(bowL, ZONE_TORSO, SLOT_OUTER);
        push(bowR, ZONE_TORSO, SLOT_OUTER);
      } else {
        // Silk necktie or tailored scarf accent
        const tie = makeTransformedGeo(
          new THREE.BoxGeometry(0.026, 0.15, 0.014),
          { pos: [0, 0.822, 0.100], rot: [-0.06, 0, 0] }
        );
        push(tie, ZONE_TORSO, SLOT_LOWER);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. HEAD, SCULPTED FACE, EYES, EYELIDS & HAIRSTYLE (ZONE_HEAD + EYELIDS)
  // --------------------------------------------------------------------------
  // Neck + collar ring
  const neck = makeCapsuleBetween(
    [0, 0.915, -0.002],
    [0, 1.015, 0.006],
    0.044,
    0.050,
    isHigh ? 10 : 6
  );
  push(neck, ZONE_HEAD, SLOT_SKIN);

  if (isHigh && !isFemaleSilhouette) {
    const collar = makeTransformedGeo(
      new THREE.CylinderGeometry(0.057, 0.061, 0.032, 10),
      { pos: [0, 0.940, 0.002] }
    );
    push(collar, ZONE_HEAD, SLOT_INNER);
  }

  // Sculpted Cranium + Cheek/Jaw + Chin
  const cranium = makeTransformedGeo(
    new THREE.SphereGeometry(0.090, sphW, sphH),
    {
      pos: [0, isHigh ? 1.102 : 1.090, 0.006],
      scale: [0.85, isHigh ? 1.04 : 1.14, 0.95],
    }
  );
  push(cranium, ZONE_HEAD, SLOT_SKIN);

  if (isHigh) {
    const jaw = makeTransformedGeo(
      new THREE.SphereGeometry(0.066, 10, 8),
      { pos: [0, 1.052, 0.022], scale: [0.82, 0.86, 0.92] }
    );
    push(jaw, ZONE_HEAD, SLOT_SKIN);
  }

  if (isHigh) {
    // Nose bridge + refined nasal tip
    const noseBridge = makeCapsuleBetween(
      [0, 1.094, 0.084],
      [0, 1.066, 0.096],
      0.007,
      0.010,
      7
    );
    push(noseBridge, ZONE_HEAD, SLOT_SKIN);

    const noseTip = makeTransformedGeo(
      new THREE.SphereGeometry(0.0105, 8, 6),
      { pos: [0, 1.065, 0.096], scale: [1.05, 0.85, 0.95] }
    );
    push(noseTip, ZONE_HEAD, SLOT_SKIN);

    // Subtle cheekbones
    for (const side of [-1, 1]) {
      const cheek = makeTransformedGeo(
        new THREE.SphereGeometry(0.028, 8, 6),
        { pos: [side * 0.038, 1.072, 0.056], scale: [1.0, 0.8, 0.9] }
      );
      push(cheek, ZONE_HEAD, SLOT_SKIN);

      // Subtle ears
      const ear = makeTransformedGeo(
        new THREE.SphereGeometry(0.017, 7, 6),
        { pos: [side * 0.075, 1.088, 0.002], scale: [0.45, 1.25, 0.82] }
      );
      push(ear, ZONE_HEAD, SLOT_SKIN);

      // Eyes (Sclera + Iris + Eyebrow + Animated Upper Eyelid!)
      const ex = side * 0.030;
      const ey = 1.095;
      const ez = 0.072;

      const sclera = makeTransformedGeo(
        new THREE.SphereGeometry(0.0108, 8, 6),
        { pos: [ex, ey, ez], scale: [1.15, 0.90, 0.85] }
      );
      push(sclera, ZONE_HEAD, SLOT_SCLERA);

      const iris = makeTransformedGeo(
        new THREE.SphereGeometry(0.0062, 7, 6),
        { pos: [ex, ey, ez + 0.0062], scale: [1.0, 1.0, 0.65] }
      );
      push(iris, ZONE_HEAD, SLOT_IRIS);

      const brow = makeTransformedGeo(
        new THREE.BoxGeometry(0.025, 0.0048, 0.008),
        { pos: [ex, ey + 0.017, ez + 0.007], rot: [0, 0, -side * 0.07] }
      );
      push(brow, ZONE_HEAD, SLOT_HAIR);

      // Upper eyelid hemisphere rotated around EYE_PIVOT in vertex shader!
      const lid = makeTransformedGeo(
        new THREE.SphereGeometry(
          0.0124,
          8,
          5,
          0,
          Math.PI * 2,
          0,
          Math.PI * 0.44
        ),
        { pos: [ex, ey, ez], rot: [0.18, 0, 0], scale: [1.14, 0.98, 0.92] }
      );
      push(lid, side < 0 ? ZONE_EYELID_L : ZONE_EYELID_R, SLOT_SKIN);
    }

    // Subtle natural lips (uppercase/lower contour)
    const upperLip = makeTransformedGeo(
      new THREE.CapsuleGeometry(0.0046, 0.018, 4, 6),
      { pos: [0, 1.044, 0.081], rot: [0, 0, Math.PI / 2], scale: [0.85, 1.0, 0.75] }
    );
    const lowerLip = makeTransformedGeo(
      new THREE.CapsuleGeometry(0.0052, 0.014, 4, 6),
      { pos: [0, 1.036, 0.079], rot: [0, 0, Math.PI / 2], scale: [0.85, 1.0, 0.8] }
    );
    push(upperLip, ZONE_HEAD, SLOT_LIPS);
    push(lowerLip, ZONE_HEAD, SLOT_LIPS);
  }

  // Diverse Hairstyles across all 6 archetypes!
  const hairCrown = makeTransformedGeo(
    new THREE.SphereGeometry(0.095, sphW, sphH, 0, Math.PI * 2, 0, Math.PI * 0.66),
    { pos: [0, 1.112, -0.002], rot: [-0.36, 0, 0], scale: [0.90, 1.02, 1.00] }
  );
  push(hairCrown, ZONE_HEAD, SLOT_HAIR);

  if (archetypeId === 0 || archetypeId === 1) {
    // Classic tailored short men's hair (side-parted or swept back)
    const backNape = makeTransformedGeo(
      new THREE.CylinderGeometry(0.078, 0.062, 0.085, isHigh ? 10 : 6),
      { pos: [0, 1.076, -0.042], scale: [1.02, 1.0, 0.72] }
    );
    push(backNape, ZONE_HEAD, SLOT_HAIR);
    if (isHigh) {
      const topWave = makeTransformedGeo(
        new THREE.SphereGeometry(0.056, 10, 8),
        {
          pos: [archetypeId === 0 ? -0.016 : 0.0, 1.182, 0.022],
          scale: [1.28, 0.54, 1.18],
        }
      );
      push(topWave, ZONE_HEAD, SLOT_HAIR);
    }
  } else if (archetypeId === 4) {
    // Fuller natural textured curly crown
    const curlMain = makeTransformedGeo(
      new THREE.SphereGeometry(0.104, sphW, sphH, 0, Math.PI * 2, 0, Math.PI * 0.68),
      { pos: [0, 1.124, -0.004], rot: [-0.32, 0, 0], scale: [0.98, 1.04, 1.05] }
    );
    push(curlMain, ZONE_HEAD, SLOT_HAIR);
  } else if (archetypeId === 2) {
    // Shoulder-length wavy bob framing cheeks cleanly
    const bobBack = makeTransformedGeo(
      new THREE.CylinderGeometry(0.086, 0.102, 0.165, isHigh ? 12 : 7),
      { pos: [0, 1.036, -0.044], scale: [1.06, 1.0, 0.74] }
    );
    push(bobBack, ZONE_HEAD, SLOT_HAIR);
    for (const side of [-1, 1]) {
      const sideLock = makeCapsuleBetween(
        [side * 0.078, 1.120, 0.006],
        [side * 0.082, 0.968, 0.016],
        0.030,
        0.026,
        isHigh ? 8 : 5
      );
      push(sideLock, ZONE_HEAD, SLOT_HAIR);
    }
  } else if (archetypeId === 3) {
    // Classic concert updo / sculpted low chignon bun
    const backSweep = makeTransformedGeo(
      new THREE.SphereGeometry(0.078, isHigh ? 10 : 7, isHigh ? 8 : 6),
      { pos: [0, 1.092, -0.045], scale: [0.96, 1.0, 0.85] }
    );
    const chignonBun = makeTransformedGeo(
      new THREE.SphereGeometry(0.044, isHigh ? 10 : 6, isHigh ? 8 : 6),
      { pos: [0, 1.052, -0.098], scale: [1.06, 0.96, 0.92] }
    );
    push(backSweep, ZONE_HEAD, SLOT_HAIR);
    push(chignonBun, ZONE_HEAD, SLOT_HAIR);
  } else {
    // Sleek swept long concert hair cascading over upper back
    const longBack = makeCapsuleBetween(
      [0, 1.105, -0.048],
      [0, 0.885, -0.072],
      0.086,
      0.094,
      isHigh ? 10 : 6
    );
    makeTransformedGeo(longBack, { scale: [1.08, 1.0, 0.54] });
    push(longBack, ZONE_HEAD, SLOT_HAIR);
    for (const side of [-1, 1]) {
      const sweepSide = makeCapsuleBetween(
        [side * 0.076, 1.122, 0.008],
        [side * 0.078, 0.945, -0.004],
        0.028,
        0.022,
        isHigh ? 8 : 5
      );
      push(sweepSide, ZONE_HEAD, SLOT_HAIR);
    }
  }

  // --------------------------------------------------------------------------
  // 4. ARMS, ELBOWS, FOREARMS & HANDS (ZONES 5..8 — Connected in Shader!)
  // --------------------------------------------------------------------------
  const sleeveSlot = hasSkirtGown || hasCocktailSkirt ? SLOT_SKIN : SLOT_OUTER;
  for (const [side, zoneUp, zoneLo] of [
    [-1, ZONE_ARM_UPPER_L, ZONE_ARM_LOWER_L],
    [1, ZONE_ARM_UPPER_R, ZONE_ARM_LOWER_R],
  ]) {
    const shPos = [side * 0.174, 0.875, -0.006];
    const elPos = [side * 0.186, 0.635, 0.064];
    const wrPos = [side * 0.118, 0.568, 0.242];
    const palmEnd = [side * 0.092, 0.556, 0.304];

    // Shoulder cap (smooth joint on high LOD)
    if (isHigh) {
      const shCap = makeTransformedGeo(
        new THREE.SphereGeometry(isFemaleSilhouette ? 0.042 : 0.048, limbSeg, Math.max(5, limbSeg - 2)),
        { pos: shPos }
      );
      push(shCap, zoneUp, SLOT_OUTER);
    }

    // Upper arm
    const upperArm = makeCapsuleBetween(
      shPos,
      elPos,
      isFemaleSilhouette ? 0.039 : 0.046,
      isFemaleSilhouette ? 0.032 : 0.038,
      limbSeg
    );
    push(upperArm, zoneUp, SLOT_OUTER);

    // Elbow cap (smooth joint on high LOD)
    if (isHigh) {
      const elCap = makeTransformedGeo(
        new THREE.SphereGeometry(isFemaleSilhouette ? 0.031 : 0.037, limbSeg, Math.max(5, limbSeg - 2)),
        { pos: elPos }
      );
      push(elCap, zoneLo, sleeveSlot);
    }

    // Forearm
    const forearm = makeCapsuleBetween(
      elPos,
      wrPos,
      isFemaleSilhouette ? 0.030 : 0.036,
      isFemaleSilhouette ? 0.022 : 0.026,
      limbSeg
    );
    push(forearm, zoneLo, sleeveSlot);

    // Crisp shirt cuff when wearing tailored jacket
    if (isHigh && sleeveSlot === SLOT_OUTER) {
      const cuffPos = [
        elPos[0] + (wrPos[0] - elPos[0]) * 0.88,
        elPos[1] + (wrPos[1] - elPos[1]) * 0.88,
        elPos[2] + (wrPos[2] - elPos[2]) * 0.88,
      ];
      const cuff = makeCapsuleBetween(cuffPos, wrPos, 0.028, 0.027, 7);
      push(cuff, zoneLo, SLOT_INNER);
    }

    // Sculpted palm + thumb/fingers resting gently on lap or clapping cleanly
    const palm = makeCapsuleBetween(wrPos, palmEnd, 0.022, 0.021, isHigh ? 7 : 5);
    makeTransformedGeo(palm, { scale: [1.0, 0.62, 1.0] });
    push(palm, zoneLo, SLOT_SKIN);

    if (isHigh) {
      const fingersEnd = [side * 0.068, 0.542, 0.344];
      const fingersBlock = makeCapsuleBetween(palmEnd, fingersEnd, 0.019, 0.014, 7);
      makeTransformedGeo(fingersBlock, { scale: [1.0, 0.56, 1.0] });
      push(fingersBlock, zoneLo, SLOT_SKIN);

      const thumbEnd = [side * 0.064, 0.566, 0.296];
      const thumb = makeCapsuleBetween(wrPos, thumbEnd, 0.0085, 0.007, 6);
      push(thumb, zoneLo, SLOT_SKIN);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (merged) merged.computeBoundingSphere();
  return merged;
}

// ============================================================================
// GPU VERTEX & FRAGMENT SHADER ARTICULATION (Zero-CPU-Cost Per-Frame Animation)
// ============================================================================
function createAudienceMaterial({
  hasBakedSeatIrr = true,
  usePhysical = true,
  enableSheen = false,
  animDetail = 1.0,
} = {}) {
  const MatCtor = usePhysical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const matOpts = {
    name: "Koerner_Audience_Concert_PBR",
    color: new THREE.Color(0xffffff),
    roughness: 0.72,
    metalness: 0.0,
    envMapIntensity: hasBakedSeatIrr ? 0.34 : 0.75,
  };
  if (usePhysical && enableSheen) {
    matOpts.sheen = 0.28;
    matOpts.sheenRoughness = 0.72;
    matOpts.sheenColor = new THREE.Color(0x524c48);
  }
  const mat = new MatCtor(matOpts);

  const uniforms = {
    uAudTime: { value: 0.0 },
    uApplause: { value: 0.0 },
    uAnimDetail: { value: animDetail },
    uCamPos: { value: new THREE.Vector3(0, 2, -10) },
  };
  mat.userData.uniforms = uniforms;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAudTime = uniforms.uAudTime;
    shader.uniforms.uApplause = uniforms.uApplause;
    shader.uniforms.uAnimDetail = uniforms.uAnimDetail;
    shader.uniforms.uCamPos = uniforms.uCamPos;

    const vertHeader = /* glsl */ `
      attribute float aPartZone;
      attribute float aColorSlot;
      attribute vec4 aPersonMeta;
      attribute vec3 aSkinCol;
      attribute vec3 aHairCol;
      attribute vec3 aOuterCol;
      attribute vec3 aInnerCol;
      attribute vec3 aLowerCol;
      ${hasBakedSeatIrr ? "attribute vec3 aIrradiance;\nvarying vec3 vSeatIrradiance;" : ""}

      uniform float uAudTime;
      uniform float uApplause;
      uniform float uAnimDetail;
      uniform vec3 uCamPos;

      varying float vColorSlot;
      varying vec3 vSkinCol;
      varying vec3 vHairCol;
      varying vec3 vOuterCol;
      varying vec3 vInnerCol;
      varying vec3 vLowerCol;
      varying float vSpecAO;

      mat3 audRotX(float a) {
        float c = cos(a); float s = sin(a);
        return mat3(1.0, 0.0, 0.0,  0.0, c, s,  0.0, -s, c);
      }
      mat3 audRotY(float a) {
        float c = cos(a); float s = sin(a);
        return mat3(c, 0.0, -s,  0.0, 1.0, 0.0,  s, 0.0, c);
      }
      mat3 audRotZ(float a) {
        float c = cos(a); float s = sin(a);
        return mat3(c, s, 0.0,  -s, c, 0.0,  0.0, 0.0, 1.0);
      }
    `;

    // Runs inside void main() right before #include <beginnormal_vertex> so both
    // normal & vertex positions share identical local rotation matrices!
    const vertKinematics = /* glsl */ `
      vColorSlot = aColorSlot;
      vSkinCol = aSkinCol;
      vHairCol = aHairCol;
      vOuterCol = aOuterCol;
      vInnerCol = aInnerCol;
      vLowerCol = aLowerCol;

      float seed = aPersonMeta.x;
      float heightScale = aPersonMeta.y;
      float widthScale = aPersonMeta.z;
      float enthusiasm = aPersonMeta.w;

      // Distance-based animation attenuation (skip trig on distant low-tier spectators)
      vec3 instCenter = vec3(instanceMatrix[3].xyz);
      float camDist = distance(uCamPos, instCenter);
      float animLOD = clamp(1.0 - smoothstep(13.0, 28.0, camDist), 0.14, 1.0) * uAnimDetail;
      float microLOD = 1.0 - smoothstep(4.0, 10.0, camDist);

      float ph = seed * 62.831853;
      float ph2 = fract(seed * 17.37) * 62.831853;

      bool skipFarAnim = (uAnimDetail < 0.45 && camDist > 13.5 && uApplause < 0.01);
      mat3 rTorso = mat3(1.0);
      mat3 rHead = mat3(1.0);

      if (!skipFarAnim) {
        // 1. Subtle staggered breathing & occasional seated posture lean/shift
        float breath = sin(uAudTime * (1.28 + 0.34 * fract(seed * 9.1)) + ph) * 0.013 * animLOD;
        float postureShift = (microLOD > 0.02)
          ? sin(uAudTime * (0.21 + 0.08 * fract(seed * 5.3)) + ph2)
            * smoothstep(0.35, 0.85, sin(uAudTime * 0.075 + ph)) * 0.032 * animLOD
          : 0.0;
        float torsoPitch = breath + postureShift;
        float torsoYaw = sin(uAudTime * 0.19 + ph2) * 0.025 * animLOD;
        rTorso = audRotY(torsoYaw) * audRotX(torsoPitch);

        // 2. Natural attentive head motion: slight stage tracking + occasional subtle look around
        float glancePulse = 0.0;
        if (microLOD > 0.02 && uAnimDetail > 0.25) {
          float gRaw = max(0.0, sin(uAudTime * (0.24 + 0.09 * fract(seed * 13.7)) + ph2));
          float g2 = gRaw * gRaw;
          glancePulse = g2 * g2 * gRaw;
        }
        float glanceDir = (fract(seed * 23.1) > 0.5) ? 1.0 : -1.0;
        float headYaw = (
          sin(uAudTime * (0.38 + 0.15 * fract(seed * 3.7)) + ph) * 0.055 +
          glancePulse * glanceDir * 0.14
        ) * animLOD;
        float headPitch = (
          sin(uAudTime * (0.52 + 0.18 * fract(seed * 7.1)) + ph2) * 0.032 -
          uApplause * 0.045 * enthusiasm
        ) * animLOD;
        float headRoll = sin(uAudTime * 0.27 + ph) * 0.024 * animLOD;
        rHead = audRotY(headYaw) * audRotX(headPitch) * audRotZ(headRoll);
      }

      // 3. Natural asynchronous upper-eyelid blink every ~3.5-6.5 s (only close to camera)
      float blinkRad = 0.0;
      if (microLOD > 0.02 && uAnimDetail > 0.25 && (aPartZone > 2.5 && aPartZone < 4.5)) {
        float blinkPeriod = 3.6 + 2.8 * fract(seed * 19.3);
        float blinkMod = mod(uAudTime + seed * 11.7, blinkPeriod);
        float blinkEnv = smoothstep(0.0, 0.065, blinkMod) * (1.0 - smoothstep(0.075, 0.165, blinkMod));
        blinkRad = blinkEnv * 0.82 * microLOD;
      }

      // 4. Clapping / Applause articulation (completely skipped when not applauding!)
      mat3 rArmUpL = mat3(1.0);
      mat3 rArmUpR = mat3(1.0);
      mat3 rForeL = mat3(1.0);
      mat3 rForeR = mat3(1.0);
      if (uApplause > 0.005) {
        float clapRate = 16.0 + 6.5 * fract(seed * 29.7);
        float localApplause = clamp(uApplause * (0.55 + 0.65 * enthusiasm) - (1.0 - enthusiasm) * 0.12, 0.0, 1.0);
        float clapCycle = 0.5 + 0.5 * sin(uAudTime * clapRate + ph * 2.1);
        float clapPulse = clapCycle * sqrt(max(0.001, clapCycle));
        float clapArmLift = smoothstep(0.02, 0.72, localApplause);

        rArmUpL = audRotZ(-0.08 * clapArmLift) * audRotY(0.10 * clapArmLift) * audRotX(-0.48 * clapArmLift);
        rArmUpR = audRotZ( 0.08 * clapArmLift) * audRotY(-0.10 * clapArmLift) * audRotX(-0.48 * clapArmLift);
        rForeL = audRotX(-0.76 * clapArmLift) * audRotY((0.43 - 0.24 * clapPulse) * clapArmLift);
        rForeR = audRotX(-0.76 * clapArmLift) * audRotY((-0.43 + 0.24 * clapPulse) * clapArmLift);
      }
    `;

    const vertApplyNormal = /* glsl */ `
      #include <beginnormal_vertex>
      if (blinkRad > 0.001 && aPartZone > 2.5 && aPartZone < 4.5) {
        objectNormal = audRotX(blinkRad) * objectNormal;
      }
      if (!skipFarAnim && aPartZone > 1.5 && aPartZone < 4.5) {
        objectNormal = rHead * objectNormal;
      }
      if (uApplause > 0.005) {
        if (aPartZone > 6.5 && aPartZone < 7.5) {
          objectNormal = rForeL * objectNormal;
        } else if (aPartZone > 7.5 && aPartZone < 8.5) {
          objectNormal = rForeR * objectNormal;
        }
        if (aPartZone == 5.0 || aPartZone == 7.0) {
          objectNormal = rArmUpL * objectNormal;
        } else if (aPartZone == 6.0 || aPartZone == 8.0) {
          objectNormal = rArmUpR * objectNormal;
        }
      }
      if (!skipFarAnim && aPartZone >= 0.5) {
        objectNormal = rTorso * objectNormal;
      }
      objectNormal = normalize(objectNormal / vec3(widthScale, heightScale, widthScale));
    `;

    const vertApplyPos = /* glsl */ `
      #include <begin_vertex>
      vec3 hipPivot = vec3(${HIP_PIVOT[0]}, ${HIP_PIVOT[1]}, ${HIP_PIVOT[2]});
      vec3 neckPivot = vec3(${NECK_PIVOT[0]}, ${NECK_PIVOT[1]}, ${NECK_PIVOT[2]});
      vec3 eyePivotL = vec3(${EYE_PIVOT_L[0]}, ${EYE_PIVOT_L[1]}, ${EYE_PIVOT_L[2]});
      vec3 eyePivotR = vec3(${EYE_PIVOT_R[0]}, ${EYE_PIVOT_R[1]}, ${EYE_PIVOT_R[2]});
      vec3 shPivotL = vec3(${SHOULDER_L[0]}, ${SHOULDER_L[1]}, ${SHOULDER_L[2]});
      vec3 shPivotR = vec3(${SHOULDER_R[0]}, ${SHOULDER_R[1]}, ${SHOULDER_R[2]});
      vec3 elPivotL = vec3(${ELBOW_L[0]}, ${ELBOW_L[1]}, ${ELBOW_L[2]});
      vec3 elPivotR = vec3(${ELBOW_R[0]}, ${ELBOW_R[1]}, ${ELBOW_R[2]});

      // Upper eyelids blink around exact eye center
      if (blinkRad > 0.001) {
        if (aPartZone > 2.5 && aPartZone < 3.5) {
          transformed = eyePivotL + audRotX(blinkRad) * (transformed - eyePivotL);
        } else if (aPartZone > 3.5 && aPartZone < 4.5) {
          transformed = eyePivotR + audRotX(blinkRad) * (transformed - eyePivotR);
        }
      }

      // Neck, head & eyelids rotate together around neck base
      if (!skipFarAnim && aPartZone > 1.5 && aPartZone < 4.5) {
        transformed = neckPivot + rHead * (transformed - neckPivot);
      }

      // Forearms + hands articulate around elbow pivot first, then follow shoulder pivot during applause
      if (uApplause > 0.005) {
        if (aPartZone > 6.5 && aPartZone < 7.5) {
          transformed = elPivotL + rForeL * (transformed - elPivotL);
        } else if (aPartZone > 7.5 && aPartZone < 8.5) {
          transformed = elPivotR + rForeR * (transformed - elPivotR);
        }
        if (aPartZone == 5.0 || aPartZone == 7.0) {
          transformed = shPivotL + rArmUpL * (transformed - shPivotL);
        } else if (aPartZone == 6.0 || aPartZone == 8.0) {
          transformed = shPivotR + rArmUpR * (transformed - shPivotR);
        }
      }

      // Torso, head & arms lean/breathe gently around seated hip pivot
      if (!skipFarAnim && aPartZone >= 0.5) {
        transformed = hipPivot + rTorso * (transformed - hipPivot);
      }

      // Non-uniform per-person body proportions (keeps feet locked at riser y=0)
      transformed *= vec3(widthScale, heightScale, mix(widthScale, 1.0, 0.35));

      ${
        hasBakedSeatIrr
          ? `
        float bodyHeightAO = mix(0.48, 1.04, smoothstep(0.05, 1.05, transformed.y));
        float hemiFactor = mix(0.32, 1.00, clamp(objectNormal.y * 0.5 + 0.5, 0.0, 1.0));
        float backShadow = mix(0.45, 1.04, smoothstep(-0.90, 0.15, objectNormal.z));
        vSeatIrradiance = aIrradiance * bodyHeightAO * (0.42 + 0.58 * hemiFactor) * backShadow;
        vSpecAO = bodyHeightAO * mix(0.35, 1.00, clamp(objectNormal.y * 0.5 + 0.5, 0.0, 1.0));
      `
          : `
        vSpecAO = mix(0.55, 1.0, smoothstep(0.05, 1.05, transformed.y));
      `
      }
    `;

    shader.vertexShader = vertHeader + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <beginnormal_vertex>",
      vertKinematics + "\n" + vertApplyNormal
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      vertApplyPos
    );

    const fragHeader = /* glsl */ `
      varying float vColorSlot;
      varying vec3 vSkinCol;
      varying vec3 vHairCol;
      varying vec3 vOuterCol;
      varying vec3 vInnerCol;
      varying vec3 vLowerCol;
      varying float vSpecAO;
      ${hasBakedSeatIrr ? "varying vec3 vSeatIrradiance;" : ""}
    `;

    const fragColor = /* glsl */ `
      #include <color_fragment>
      int cSlot = int(vColorSlot + 0.5);
      vec3 partRgb = vOuterCol;
      float partRough = 0.80;
      if (cSlot == 0) {
        partRgb = vSkinCol;
        partRough = 0.56;
      } else if (cSlot == 1) {
        partRgb = vHairCol;
        partRough = 0.52;
      } else if (cSlot == 2) {
        partRgb = vOuterCol;
        partRough = 0.82;
      } else if (cSlot == 3) {
        partRgb = vInnerCol;
        partRough = 0.64;
      } else if (cSlot == 4) {
        partRgb = vLowerCol;
        partRough = 0.85;
      } else if (cSlot == 5) {
        partRgb = vec3(0.016, 0.013, 0.012);
        partRough = 0.28;
      } else if (cSlot == 6) {
        partRgb = vec3(0.76, 0.72, 0.67);
        partRough = 0.14;
      } else if (cSlot == 7) {
        partRgb = vec3(0.018, 0.014, 0.012);
        partRough = 0.08;
      } else if (cSlot == 8) {
        partRgb = mix(vSkinCol, vec3(0.32, 0.09, 0.08), 0.36);
        partRough = 0.44;
      }
      diffuseColor.rgb = partRgb;
    `;

    const fragRoughness = /* glsl */ `
      #include <roughnessmap_fragment>
      roughnessFactor = partRough;
    `;

    let frag = fragHeader + shader.fragmentShader;
    frag = frag.replace("#include <color_fragment>", fragColor);
    frag = frag.replace("#include <roughnessmap_fragment>", fragRoughness);
    if (hasBakedSeatIrr) {
      frag = frag.replace(
        "#include <lights_fragment_maps>",
        /* glsl */ `
        #include <lights_fragment_maps>
        iblIrradiance *= 0.06 * vSpecAO;
        radiance *= vSpecAO;
        reflectedLight.indirectDiffuse += vSeatIrradiance * diffuseColor.rgb;
      `
      );
    }
    shader.fragmentShader = frag;
  };

  mat.customProgramCacheKey = () =>
    `koerner_audience_pbr_irr${hasBakedSeatIrr ? 1 : 0}_phys${usePhysical ? 1 : 0}_v1`;

  return mat;
}

// ============================================================================
// INSTANCED AUDIENCE CROWD MANAGER
// ============================================================================
export class KoernerAudienceCrowd {
  constructor({
    scene,
    seats,
    controller,
    perSeatIrrLinear,
    hasBakedSeatIrr = true,
    perfProfile = null,
  }) {
    this.scene = scene;
    this.seats = seats || [];
    this.controller = controller;
    this.perfProfile = perfProfile || {};
    this.group = new THREE.Group();
    this.group.name = "KoernerHall_AudienceCrowd";
    this.scene.add(this.group);

    this.lodDistM = Number(this.perfProfile.audienceLodDistM ?? 9.0);
    this.occupancy = Number(this.perfProfile.audienceOccupancy ?? 0.95);
    this.animDetail = Number(this.perfProfile.audienceAnimDetail ?? 0.78);

    this.material = createAudienceMaterial({
      hasBakedSeatIrr,
      usePhysical: this.perfProfile.enablePbrPhysicalExtras !== false,
      enableSheen: Boolean(this.perfProfile.audienceEnableSheen),
      animDetail: this.animDetail,
    });
    this.uniforms = this.material.userData.uniforms;

    this.archetypeGeosHigh = [];
    this.archetypeGeosLow = [];
    this.buckets = []; // { archetype, highInst, lowInst, seatIndices: number[], ... }

    // Preallocated scratch for zero-GC LOD & frustum culling updates
    this.hiddenSeatIndices = new Set();
    this._lastLodCamPos = new THREE.Vector3(1e6, 1e6, 1e6);
    this._lastLodCamFwd = new THREE.Vector3(0, 0, -1);
    this._curCamFwd = new THREE.Vector3(0, 0, -1);
    this._needsRebin = true;
    this._applauseTimeLeft = 0.0;
    this._applauseFade = 0.0;
    this._animElapsed = 0.0;
    this._idleRenderAccum = 0.0;
    this.idleIntervalSec = Number(this.perfProfile.audienceIdleIntervalSec ?? 0.042);
    this.totalSpectators = 0;
    this.highLodCount = 0;
    this.lowLodCount = 0;

    this._buildCrowd(perSeatIrrLinear, hasBakedSeatIrr);
  }

  _buildCrowd(perSeatIrrLinear, hasBakedSeatIrr) {
    const numArchetypes = 6;
    const perArchRecords = Array.from({ length: numArchetypes }, () => []);
    const dummy = new THREE.Object3D();

    // Seat occupancy & diversity assignment
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      // Leave accessible wheelchair floor bays clear so companion frames stay open
      if (s.is_accessible) continue;

      const occRand = hashFloat(i + 17, 101);
      if (occRand > this.occupancy) continue;

      const arch = Math.min(numArchetypes - 1, Math.floor(hashFloat(i + 31, 202) * numArchetypes));
      const pos = blenderToThreeVec3(s.x, s.y, s.z_riser);
      const fwd = this.controller.getSeatForwardBlender(s);
      // Spectator sits facing +Z local -> stage yaw without chair GLB orientation overrides
      const stageYaw = Math.atan2(fwd.horizX, -fwd.horizY);
      // Tiny natural torso facing offset (±2.5 deg) so spectators aren't identical robots
      const subtleYaw = (hashFloat(i + 47, 303) - 0.5) * 0.09;

      dummy.position.copy(pos);
      dummy.rotation.set(0, stageYaw + subtleYaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      const seed = hashFloat(i + 73, 404);
      const heightScale = 0.945 + hashFloat(i + 89, 505) * 0.115; // 0.945..1.060
      const widthScale = 0.92 + hashFloat(i + 97, 606) * 0.16; // 0.92..1.08
      const enthusiasm = 0.35 + hashFloat(i + 109, 707) * 0.65;

      const isFem = arch === 2 || arch === 3 || arch === 5;
      const skinHex = pickPalette(SKIN_TONES, hashFloat(i + 131, 808));
      const hairHex = pickPalette(HAIR_TONES, hashFloat(i + 149, 909));
      const outerHex = pickPalette(
        isFem ? WOMENS_OUTER_TONES : MENS_OUTER_TONES,
        hashFloat(i + 163, 1010)
      );
      const innerHex = pickPalette(INNER_SHIRT_TONES, hashFloat(i + 179, 1111));
      const lowerHex =
        arch === 0 || arch === 1 || arch === 4
          ? hashFloat(i + 193, 1212) < 0.72
            ? outerHex // matching suit trousers most of the time
            : pickPalette(LOWER_TONES, hashFloat(i + 199, 1313))
          : pickPalette(LOWER_TONES, hashFloat(i + 211, 1414));

      _tmpColor.setHex(skinHex);
      const skin = [_tmpColor.r, _tmpColor.g, _tmpColor.b];
      _tmpColor.setHex(hairHex);
      const hair = [_tmpColor.r, _tmpColor.g, _tmpColor.b];
      _tmpColor.setHex(outerHex);
      const outer = [_tmpColor.r, _tmpColor.g, _tmpColor.b];
      _tmpColor.setHex(innerHex);
      const inner = [_tmpColor.r, _tmpColor.g, _tmpColor.b];
      _tmpColor.setHex(lowerHex);
      const lower = [_tmpColor.r, _tmpColor.g, _tmpColor.b];

      const irr = hasBakedSeatIrr && perSeatIrrLinear
        ? [
            perSeatIrrLinear[i * 3] || 0.4,
            perSeatIrrLinear[i * 3 + 1] || 0.32,
            perSeatIrrLinear[i * 3 + 2] || 0.25,
          ]
        : [0.4, 0.32, 0.25];

      perArchRecords[arch].push({
        seatIndex: i,
        worldPos: pos.clone(),
        matrix: dummy.matrix.clone(),
        meta: [seed, heightScale, widthScale, enthusiasm],
        skin,
        hair,
        outer,
        inner,
        lower,
        irr,
      });
      this.totalSpectators++;
    }

    const createInstancedFromTemplate = (baseGeo, maxCount, label, hasIrr) => {
      const geo = baseGeo.clone();
      const metaAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4);
      const skinAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
      const hairAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
      const outerAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
      const innerAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
      const lowerAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);

      metaAttr.setUsage(THREE.DynamicDrawUsage);
      skinAttr.setUsage(THREE.DynamicDrawUsage);
      hairAttr.setUsage(THREE.DynamicDrawUsage);
      outerAttr.setUsage(THREE.DynamicDrawUsage);
      innerAttr.setUsage(THREE.DynamicDrawUsage);
      lowerAttr.setUsage(THREE.DynamicDrawUsage);

      geo.setAttribute("aPersonMeta", metaAttr);
      geo.setAttribute("aSkinCol", skinAttr);
      geo.setAttribute("aHairCol", hairAttr);
      geo.setAttribute("aOuterCol", outerAttr);
      geo.setAttribute("aInnerCol", innerAttr);
      geo.setAttribute("aLowerCol", lowerAttr);

      let irrAttr = null;
      if (hasIrr) {
        irrAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
        irrAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute("aIrradiance", irrAttr);
      }

      const inst = new THREE.InstancedMesh(geo, this.material, maxCount);
      inst.name = label;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.count = 0;
      inst.visible = false;
      // Cover Koerner Hall auditorium volume with zero per-frame sphere recomputation overhead
      inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5.0, -10.5), 28.0);
      inst.frustumCulled = false;
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      this.group.add(inst);

      return {
        mesh: inst,
        geo,
        metaAttr,
        skinAttr,
        hairAttr,
        outerAttr,
        innerAttr,
        lowerAttr,
        irrAttr,
      };
    };

    for (let arch = 0; arch < numArchetypes; arch++) {
      const records = perArchRecords[arch];
      if (records.length === 0) continue;

      const geoHigh = buildSpectatorArchetypeGeometry(arch, "high");
      const geoLow = buildSpectatorArchetypeGeometry(arch, "low");
      this.archetypeGeosHigh.push(geoHigh);
      this.archetypeGeosLow.push(geoLow);

      const highSlot = createInstancedFromTemplate(
        geoHigh,
        records.length,
        `Audience_Arch${arch}_HighLOD`,
        hasBakedSeatIrr
      );
      const lowSlot = createInstancedFromTemplate(
        geoLow,
        records.length,
        `Audience_Arch${arch}_LowLOD`,
        hasBakedSeatIrr
      );

      this.buckets.push({
        archetype: arch,
        records,
        high: highSlot,
        low: lowSlot,
      });
    }
  }

  _writeRecordToSlot(slot, dstIdx, rec) {
    slot.mesh.setMatrixAt(dstIdx, rec.matrix);
    const o4 = dstIdx * 4;
    slot.metaAttr.array[o4] = rec.meta[0];
    slot.metaAttr.array[o4 + 1] = rec.meta[1];
    slot.metaAttr.array[o4 + 2] = rec.meta[2];
    slot.metaAttr.array[o4 + 3] = rec.meta[3];

    const o3 = dstIdx * 3;
    slot.skinAttr.array[o3] = rec.skin[0];
    slot.skinAttr.array[o3 + 1] = rec.skin[1];
    slot.skinAttr.array[o3 + 2] = rec.skin[2];

    slot.hairAttr.array[o3] = rec.hair[0];
    slot.hairAttr.array[o3 + 1] = rec.hair[1];
    slot.hairAttr.array[o3 + 2] = rec.hair[2];

    slot.outerAttr.array[o3] = rec.outer[0];
    slot.outerAttr.array[o3 + 1] = rec.outer[1];
    slot.outerAttr.array[o3 + 2] = rec.outer[2];

    slot.innerAttr.array[o3] = rec.inner[0];
    slot.innerAttr.array[o3 + 1] = rec.inner[1];
    slot.innerAttr.array[o3 + 2] = rec.inner[2];

    slot.lowerAttr.array[o3] = rec.lower[0];
    slot.lowerAttr.array[o3 + 1] = rec.lower[1];
    slot.lowerAttr.array[o3 + 2] = rec.lower[2];

    if (slot.irrAttr) {
      slot.irrAttr.array[o3] = rec.irr[0];
      slot.irrAttr.array[o3 + 1] = rec.irr[1];
      slot.irrAttr.array[o3 + 2] = rec.irr[2];
    }
  }

  _commitSlot(slot, nextCount) {
    slot.mesh.count = nextCount;
    slot.mesh.visible = nextCount > 0;
    if (nextCount > 0) {
      slot.mesh.instanceMatrix.needsUpdate = true;
      slot.metaAttr.needsUpdate = true;
      slot.skinAttr.needsUpdate = true;
      slot.hairAttr.needsUpdate = true;
      slot.outerAttr.needsUpdate = true;
      slot.innerAttr.needsUpdate = true;
      slot.lowerAttr.needsUpdate = true;
      if (slot.irrAttr) slot.irrAttr.needsUpdate = true;
    }
  }

  setHiddenSeats(hiddenSet) {
    let changed = hiddenSet.size !== this.hiddenSeatIndices.size;
    if (!changed) {
      for (const idx of hiddenSet) {
        if (!this.hiddenSeatIndices.has(idx)) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    this.hiddenSeatIndices.clear();
    for (const idx of hiddenSet) this.hiddenSeatIndices.add(idx);
    this._needsRebin = true;
  }

  rebinLOD(cameraOrPos, force = false) {
    if (!cameraOrPos) return false;
    const isCameraObj = Boolean(cameraOrPos.isCamera || cameraOrPos.quaternion);
    const cameraPos = isCameraObj ? cameraOrPos.position : cameraOrPos;
    if (!cameraPos) return false;

    let useFrustumCone = false;
    let cosCone = -1.0;
    if (isCameraObj && cameraOrPos.quaternion) {
      this._curCamFwd.set(0, 0, -1).applyQuaternion(cameraOrPos.quaternion).normalize();
      useFrustumCone = true;
      const halfV = ((cameraOrPos.fov || 40) * Math.PI) / 360.0;
      const halfH = Math.atan(Math.tan(halfV) * Math.max(1.0, cameraOrPos.aspect || 1.78));
      const coneAngle = Math.min(Math.PI * 0.62, Math.max(halfV, halfH) + 0.34);
      cosCone = Math.cos(coneAngle);
    }

    const posMoved = cameraPos.distanceToSquared(this._lastLodCamPos) >= 0.56;
    const dirTurned = useFrustumCone && this._curCamFwd.dot(this._lastLodCamFwd) < 0.965;
    if (!force && !this._needsRebin && !posMoved && !dirTurned) {
      return false;
    }
    this._lastLodCamPos.copy(cameraPos);
    if (useFrustumCone) this._lastLodCamFwd.copy(this._curCamFwd);
    this._needsRebin = false;

    const fx = this._curCamFwd.x;
    const fy = this._curCamFwd.y;
    const fz = this._curCamFwd.z;
    const distSqThresh = this.lodDistM * this.lodDistM;
    let hiTotal = 0;
    let loTotal = 0;

    for (const b of this.buckets) {
      let hiCount = 0;
      let loCount = 0;
      for (let i = 0; i < b.records.length; i++) {
        const rec = b.records[i];
        if (this.hiddenSeatIndices.has(rec.seatIndex)) continue;
        const dx = rec.worldPos.x - cameraPos.x;
        const dy = (rec.worldPos.y + 0.62) - cameraPos.y;
        const dz = rec.worldPos.z - cameraPos.z;
        const hSq = dx * dx + dz * dz;
        // Prevent camera clipping inside any spectator's torso/head in walk or seated modes
        if (hSq < 0.13 && Math.abs(rec.worldPos.y + 0.92 - cameraPos.y) < 0.58) continue;
        const dSq = hSq + dy * dy;

        if (useFrustumCone && dSq > 6.76) {
          const fwdDot = dx * fx + dy * fy + dz * fz;
          if (fwdDot < -1.45) continue;
          const dist = Math.sqrt(dSq);
          if (fwdDot < cosCone * dist - 1.25) continue;
        }

        if (dSq <= distSqThresh) {
          this._writeRecordToSlot(b.high, hiCount++, rec);
        } else {
          this._writeRecordToSlot(b.low, loCount++, rec);
        }
      }
      this._commitSlot(b.high, hiCount);
      this._commitSlot(b.low, loCount);
      hiTotal += hiCount;
      loTotal += loCount;
    }

    this.highLodCount = hiTotal;
    this.lowLodCount = loTotal;
    return true;
  }

  triggerApplause(durationSec = 5.5) {
    this._applauseTimeLeft = Math.max(this._applauseTimeLeft, Number(durationSec) || 5.0);
  }

  stopApplause() {
    this._applauseTimeLeft = 0.0;
  }

  update(dt, cameraOrPos) {
    const safeDt = Math.min(0.1, Math.max(0.0, dt || 0.0));
    this._animElapsed += safeDt;
    this.uniforms.uAudTime.value = this._animElapsed;
    const camPos = cameraOrPos?.isCamera || cameraOrPos?.position ? cameraOrPos.position : cameraOrPos;
    if (camPos) {
      this.uniforms.uCamPos.value.copy(camPos);
    }

    if (this._applauseTimeLeft > 0) {
      this._applauseTimeLeft = Math.max(0.0, this._applauseTimeLeft - safeDt);
      this._applauseFade = Math.min(1.0, this._applauseFade + safeDt * 1.9);
    } else if (this._applauseFade > 0) {
      this._applauseFade = Math.max(0.0, this._applauseFade - safeDt * 1.15);
    }
    this.uniforms.uApplause.value = this._applauseFade;

    this.rebinLOD(cameraOrPos, false);

    if (this.totalSpectators <= 0 || this.highLodCount + this.lowLodCount <= 0) {
      return false;
    }

    const minInterval = this._applauseFade > 0.01
      ? (this.perfProfile.tier === "low" ? 0.032 : 0.0)
      : this.idleIntervalSec;
    if (minInterval > 0.0) {
      this._idleRenderAccum += safeDt;
      if (this._idleRenderAccum < minInterval) return false;
      this._idleRenderAccum = 0.0;
    }
    return true;
  }

  getStats() {
    return {
      totalSpectators: this.totalSpectators,
      highLodCount: this.highLodCount,
      lowLodCount: this.lowLodCount,
      hiddenCount: this.hiddenSeatIndices.size,
      applauseWeight: Number(this._applauseFade.toFixed(3)),
      archetypes: this.buckets.length,
    };
  }

  dispose() {
    for (const b of this.buckets) {
      b.high.geo.dispose();
      b.low.geo.dispose();
      b.high.mesh.dispose();
      b.low.mesh.dispose();
    }
    for (const g of this.archetypeGeosHigh) g.dispose();
    for (const g of this.archetypeGeosLow) g.dispose();
    this.material.dispose();
    this.scene.remove(this.group);
  }
}

export function createKoernerAudienceCrowd(opts) {
  const crowd = new KoernerAudienceCrowd(opts);
  if (opts?.camera || opts?.cameraPos) {
    crowd.rebinLOD(opts.camera || opts.cameraPos, true);
  }
  return crowd;
}
