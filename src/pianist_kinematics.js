/**
 * Pure Hand/Finger Assignment & Anti-Clipping Kinematic Solver
 * Shared by PianistCharacterRig and Node unit tests (zero Three.js DOM dependencies).
 */

export const FINGER_SPECS = [
  { name: "thumb", x: -0.036, z: -0.032, l1: 0.028, l2: 0.023, r: 0.0074, spreadY: 0.24, restKnuckleX: -0.16, restMidX: -0.22 },
  { name: "index", x: -0.024, z: -0.062, l1: 0.034, l2: 0.026, r: 0.0066, spreadY: 0.06, restKnuckleX: -0.24, restMidX: -0.40 },
  { name: "middle", x: -0.008, z: -0.066, l1: 0.038, l2: 0.028, r: 0.0068, spreadY: 0.0, restKnuckleX: -0.24, restMidX: -0.40 },
  { name: "ring", x: 0.009, z: -0.064, l1: 0.035, l2: 0.026, r: 0.0064, spreadY: -0.05, restKnuckleX: -0.24, restMidX: -0.40 },
  { name: "pinky", x: 0.025, z: -0.058, l1: 0.028, l2: 0.021, r: 0.0056, spreadY: -0.12, restKnuckleX: -0.24, restMidX: -0.40 },
];

export const WHITE_KEY_TOP_Y = 0.720;
export const SHARP_KEY_TOP_Y = 0.731;
export const KEY_DIP_M = 0.0055;

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function getFingerLocalX(handKey, fingerIdx) {
  const sp = FINGER_SPECS[clamp(Math.round(fingerIdx), 0, 4)];
  return handKey === "R" ? sp.x : -sp.x;
}

export function assignHandNotesToFingers(handKey, notes, fallbackLx) {
  const fingerTarget = new Float32Array(5);
  const fingerLiftOffset = new Float32Array(5);
  const fingerSurfaceY = new Float32Array(5);
  const fingerIsSharp = new Uint8Array(5);

  const defaultSurfaceY = WHITE_KEY_TOP_Y;
  fingerSurfaceY.fill(defaultSurfaceY);

  if (!Array.isArray(notes) || notes.length === 0) {
    return {
      targetLx: fallbackLx,
      targetLz: -0.045,
      targetWristY: 0.766,
      hasSharp: false,
      fingerTarget,
      fingerLiftOffset,
      fingerSurfaceY,
      fingerIsSharp,
      assignedNotes: [],
    };
  }

  const sorted = notes.slice().sort((a, b) => a.midi - b.midi);
  let sumX = 0.0;
  let hasSharp = false;
  for (let i = 0; i < sorted.length; i++) {
    sumX += sorted[i].target.lx;
    if (sorted[i].target.isSharp) hasSharp = true;
  }
  const avgKeyX = sumX / sorted.length;

  const minX = handKey === "L" ? -0.41 : -0.17;
  const maxX = handKey === "L" ? 0.17 : 0.41;
  const approxCenterLx = clamp(avgKeyX, minX, maxX);

  const usedFingers = new Set();
  const assignedNotes = [];
  let sumAlignedPalmX = 0.0;
  let sumDesiredWristZOffset = 0.0;

  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const dx = n.target.lx - approxCenterLx;
    let idealFinger =
      handKey === "R"
        ? clamp(Math.round((dx + 0.036) / 0.017), 0, 4)
        : clamp(Math.round((0.036 - dx) / 0.017), 0, 4);

    if (usedFingers.has(idealFinger)) {
      let chosen = idealFinger;
      for (let step = 1; step <= 4; step++) {
        const up = idealFinger + step;
        const dn = idealFinger - step;
        if (up <= 4 && !usedFingers.has(up)) {
          chosen = up;
          break;
        }
        if (dn >= 0 && !usedFingers.has(dn)) {
          chosen = dn;
          break;
        }
      }
      idealFinger = chosen;
    }
    usedFingers.add(idealFinger);

    const press = clamp(0.76 + (n.velocity ?? 0.82) * 0.24, 0.72, 1.0);
    const sp = FINGER_SPECS[idealFinger];
    const fx = getFingerLocalX(handKey, idealFinger);
    sumAlignedPalmX += n.target.lx - fx;
    // Forward fingertip reach from wrist center (~sp.z - 0.040m flexed phalanges)
    const tipForwardDist = Math.abs(sp.z) + (idealFinger === 0 ? 0.034 : 0.040);
    sumDesiredWristZOffset += n.target.lz + tipForwardDist;

    fingerTarget[idealFinger] = press;
    fingerLiftOffset[idealFinger] = n.target.isSharp ? 0.010 : 0.0;
    // Use true keyboard playing-plane elevation (ignore tall back-lever Prellmechanik AABB heights > 0.74m)
    const defaultPlaneY = n.target.isSharp ? SHARP_KEY_TOP_Y : WHITE_KEY_TOP_Y;
    const rawLy = Number.isFinite(n.target.ly) ? n.target.ly : defaultPlaneY;
    fingerSurfaceY[idealFinger] =
      rawLy >= WHITE_KEY_TOP_Y - 0.01 && rawLy <= SHARP_KEY_TOP_Y + 0.006
        ? rawLy
        : defaultPlaneY;
    fingerIsSharp[idealFinger] = n.target.isSharp ? 1 : 0;

    assignedNotes.push({
      midi: n.midi,
      finger: idealFinger,
      press,
      target: n.target,
    });
  }

  const targetLx = clamp(sumAlignedPalmX / sorted.length, minX, maxX);
  const avgWristZ = sumDesiredWristZOffset / sorted.length;
  // Convert wrist Z back into actor-relative curLz reference (curLz = wristZ - 0.098)
  const targetLz = clamp(avgWristZ - 0.098, -0.105, -0.025);
  const targetWristY = hasSharp ? 0.778 : 0.766;

  return {
    targetLx,
    targetLz,
    targetWristY,
    hasSharp,
    fingerTarget,
    fingerLiftOffset,
    fingerSurfaceY,
    fingerIsSharp,
    assignedNotes,
  };
}

/**
 * Computes fingertip vertical position and clamps downward finger flexion so
 * the finger pad lands flush on the key surface without ever clipping below it.
 */
export function solveAntiClippingFingerPose({
  handPitchX = -0.05,
  wristY = 0.766,
  knuckleOffsetY = 0.002,
  fingerSpec,
  archScale = 1.0,
  press = 0.0,
  surfaceTopY = WHITE_KEY_TOP_Y,
  keyDipM = KEY_DIP_M,
  minHoverClearanceM = 0.003,
}) {
  const sp = fingerSpec;
  const tipRadius = sp.r * 0.74;
  const clampedPress = clamp(press, 0.0, 1.0);

  let knuckleRotX = sp.restKnuckleX * archScale - clampedPress * 0.40;
  let midRotX = sp.restMidX * archScale - clampedPress * 0.22;

  const computeTipBottomY = (kRot, mRot, liftY = 0.0) => {
    const theta1 = handPitchX + kRot;
    const theta2 = theta1 + mRot;
    const centerY =
      wristY +
      liftY +
      knuckleOffsetY +
      sp.l1 * Math.sin(theta1) +
      sp.l2 * Math.sin(theta2);
    return centerY - tipRadius;
  };

  const floorY =
    clampedPress > 0.08
      ? surfaceTopY - keyDipM * clampedPress
      : surfaceTopY + minHoverClearanceM;

  let tipBottomY = computeTipBottomY(knuckleRotX, midRotX, 0.0);
  let wristLiftY = 0.0;

  if (tipBottomY < floorY) {
    // Smoothly reduce downward curl proportionally until tipBottomY >= floorY
    let lo = 0.0;
    let hi = 1.0;
    const baseKnuckle = Math.max(-0.08, sp.restKnuckleX * 0.35);
    const baseMid = Math.max(-0.12, sp.restMidX * 0.35);
    for (let iter = 0; iter < 12; iter++) {
      const mid = 0.5 * (lo + hi);
      const testK = baseKnuckle + (knuckleRotX - baseKnuckle) * mid;
      const testM = baseMid + (midRotX - baseMid) * mid;
      if (computeTipBottomY(testK, testM, 0.0) >= floorY) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    knuckleRotX = baseKnuckle + (knuckleRotX - baseKnuckle) * lo;
    midRotX = baseMid + (midRotX - baseMid) * lo;
    tipBottomY = computeTipBottomY(knuckleRotX, midRotX, 0.0);

    // If wrist itself is too low even with uncurled finger, compute minimum whole-wrist lift (never detach knuckle from palm)
    if (tipBottomY < floorY) {
      wristLiftY = floorY - tipBottomY;
      tipBottomY = computeTipBottomY(knuckleRotX, midRotX, wristLiftY);
    }
  }

  return {
    knuckleOffsetY,
    wristLiftY,
    knuckleRotX,
    midRotX,
    tipBottomY,
    floorY,
  };
}
