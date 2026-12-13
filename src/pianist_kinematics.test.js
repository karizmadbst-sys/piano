import test from "node:test";
import assert from "node:assert/strict";
import {
  FINGER_SPECS,
  WHITE_KEY_TOP_Y,
  SHARP_KEY_TOP_Y,
  getFingerLocalX,
  assignHandNotesToFingers,
  solveAntiClippingFingerPose,
} from "./pianist_kinematics.js";

test("assignHandNotesToFingers returns resting pose when no notes are active", () => {
  const plan = assignHandNotesToFingers("R", [], 0.145);
  assert.equal(plan.targetLx, 0.145);
  assert.equal(plan.targetLz, -0.045);
  assert.equal(plan.targetWristY, 0.766);
  assert.equal(plan.hasSharp, false);
  assert.equal(plan.assignedNotes.length, 0);
  for (let i = 0; i < 5; i++) {
    assert.equal(plan.fingerTarget[i], 0);
  }
});

test("assignHandNotesToFingers aligns assigned finger laterally with key lx and ignores tall back-lever AABB heights", () => {
  const keyX = 0.082;
  const plan = assignHandNotesToFingers(
    "R",
    [{ midi: 64, velocity: 0.85, target: { lx: keyX, lz: -0.045, ly: 0.8434, isSharp: false } }],
    0.145
  );
  assert.equal(plan.assignedNotes.length, 1);
  const f = plan.assignedNotes[0].finger;
  const fingerTipWorldX = plan.targetLx + getFingerLocalX("R", f);
  assert.ok(Math.abs(fingerTipWorldX - keyX) < 1e-4, `Expected tip X ${fingerTipWorldX} to match key X ${keyX}`);
  assert.ok(plan.fingerTarget[f] > 0.75);
  assert.ok(Math.abs(plan.fingerSurfaceY[f] - WHITE_KEY_TOP_Y) < 1e-5);
});

test("assignHandNotesToFingers assigns distinct fingers for chords and elevates wrist on sharps", () => {
  const chord = [
    { midi: 60, velocity: 0.8, target: { lx: -0.015, lz: -0.045, ly: WHITE_KEY_TOP_Y, isSharp: false } },
    { midi: 63, velocity: 0.82, target: { lx: 0.018, lz: -0.092, ly: 0.8434, isSharp: true } },
    { midi: 67, velocity: 0.86, target: { lx: 0.068, lz: -0.045, ly: WHITE_KEY_TOP_Y, isSharp: false } },
  ];
  const plan = assignHandNotesToFingers("R", chord, 0.145);
  assert.equal(plan.assignedNotes.length, 3);
  const fingers = new Set(plan.assignedNotes.map((n) => n.finger));
  assert.equal(fingers.size, 3, "All 3 notes in chord should receive distinct fingers");
  assert.equal(plan.hasSharp, true);
  assert.equal(plan.targetWristY, 0.778);
  const sharpNote = plan.assignedNotes.find((n) => n.midi === 63);
  assert.ok(Math.abs(plan.fingerSurfaceY[sharpNote.finger] - SHARP_KEY_TOP_Y) < 1e-5);
});

test("solveAntiClippingFingerPose keeps fingertip pads above key floor without detaching knuckle from palm", () => {
  for (const sp of FINGER_SPECS) {
    for (const press of [0.0, 0.25, 0.75, 1.0]) {
      for (const [wristY, surfaceTopY] of [
        [0.766, WHITE_KEY_TOP_Y],
        [0.778, SHARP_KEY_TOP_Y],
        [0.735, WHITE_KEY_TOP_Y], // intentionally low wrist stress-test
      ]) {
        const res = solveAntiClippingFingerPose({
          handPitchX: -0.05,
          wristY,
          knuckleOffsetY: 0.002,
          fingerSpec: sp,
          archScale: 1.0,
          press,
          surfaceTopY,
        });
        assert.equal(res.knuckleOffsetY, 0.002, "Knuckle must remain attached to palm");
        assert.ok(res.wristLiftY >= 0, "wristLiftY must be non-negative");
        assert.ok(
          res.tipBottomY >= res.floorY - 1e-5,
          `Finger ${sp.name} clipped floor: tipBottomY=${res.tipBottomY}, floorY=${res.floorY}`
        );
      }
    }
  }
});
