import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { KoernerCameraController } from "./seat_controller.js";

function createMockCanvas() {
  const listeners = new Map();
  const classes = new Set();
  return {
    classList: {
      add(c) {
        classes.add(c);
      },
      remove(c) {
        classes.delete(c);
      },
      contains(c) {
        return classes.has(c);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt) {
      for (const fn of listeners.get(type) || []) fn(evt);
    },
    requestPointerLock() {
      return Promise.resolve();
    },
  };
}

function createController() {
  const camera = new THREE.PerspectiveCamera(40, 1.6, 0.1, 100);
  const canvas = createMockCanvas();
  const ctrl = new KoernerCameraController(camera, canvas);
  ctrl.setManifestData(
    {
      seats: [
        {
          id: "ORCH-H-14",
          tier: "Orchestra",
          row: "H",
          seat_number: 14,
          x: 0.0,
          y: 9.2,
          z_riser: 0.43,
          z_eye: 1.55,
        },
      ],
    },
    null
  );
  ctrl.sitInSeat(ctrl.seats[0], { immediate: true });
  return { camera, canvas, ctrl };
}

test("visible cursor movement without drag never rotates camera, while drag rotates with exact limits", () => {
  const { ctrl } = createController();
  const startYaw = ctrl.headYawOffsetDeg;
  const startPitch = ctrl.headPitchOffsetDeg;

  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 200, clientY: 150, movementX: 40, movementY: -25 });
  assert.equal(ctrl.headYawOffsetDeg, startYaw);
  assert.equal(ctrl.headPitchOffsetDeg, startPitch);

  // Drag while cursor is visible still works identically
  ctrl.applyCameraRotationDelta(50, -30);
  assert.ok(ctrl.headYawOffsetDeg < startYaw);
  assert.ok(ctrl.headPitchOffsetDeg > startPitch);
});

test("mouseLookActive rotates camera horizontally and vertically in seated, walk, piano, and piano_play modes", () => {
  const { camera, ctrl } = createController();
  ctrl.setMouseLookActive(true);

  // First move initializes baseline when unlocked, second applies delta
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 300, clientY: 300, movementX: 0, movementY: 0 });
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 340, clientY: 270, movementX: 40, movementY: -30 });
  ctrl.update(0.016);
  const expectedSens = (camera.fov / 40.0) * 0.16;
  assert.ok(Math.abs(ctrl.headYawOffsetDeg - -40 * expectedSens) < 1e-6);
  assert.ok(Math.abs(ctrl.headPitchOffsetDeg - 30 * expectedSens) < 1e-6);

  // Rotation limits preserved in seated mode
  ctrl.applyCameraRotationDelta(-5000, -5000);
  assert.equal(ctrl.headYawOffsetDeg, 165);
  assert.equal(ctrl.headPitchOffsetDeg, 80);
  ctrl.applyCameraRotationDelta(5000, 5000);
  assert.equal(ctrl.headYawOffsetDeg, -165);
  assert.equal(ctrl.headPitchOffsetDeg, -60);

  // Enter & rotate in piano mode
  ctrl.focusPiano("bentside", { immediate: true });
  const theta0 = ctrl.pianoTheta;
  const phi0 = ctrl.pianoPhi;
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 360, clientY: 290, movementX: 20, movementY: 20 });
  assert.ok(Math.abs(ctrl.pianoTheta - (theta0 - 20 * 0.0055)) < 1e-6);
  assert.ok(Math.abs(ctrl.pianoPhi - (phi0 - 20 * 0.0052)) < 1e-6);

  // Exit piano -> seated continues rotating cleanly
  ctrl.returnToLastSeat();
  ctrl._glideActive = false;
  const yawBefore = ctrl.headYawOffsetDeg;
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 390, clientY: 290, movementX: 30, movementY: 0 });
  assert.ok(ctrl.headYawOffsetDeg < yawBefore);

  // Enter piano_play -> rotate -> exit piano_play mid-glide -> rotate in walk mode
  ctrl.enterPianoPlayPose({ immediate: true });
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 410, clientY: 280, movementX: 20, movementY: -10 });
  assert.ok(ctrl._pianoPlayYawOffsetDeg < 0);
  assert.ok(ctrl._pianoPlayPitchOffsetDeg > 0);

  ctrl.exitPianoPlayToWalk({ immediate: false });
  assert.equal(ctrl.mode, "walk");
  assert.equal(ctrl._glideActive, true);
  const walkYaw0 = ctrl.walkYawRad;
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 450, clientY: 270, movementX: 40, movementY: -10 });
  assert.equal(ctrl._glideActive, false);
  // Ensure exiting piano_play mid-glide snapped to stand endpoint rather than freezing on bench
  assert.ok(Math.abs(ctrl.walkPos.y - (0.96 + ctrl.walkStandingEyeM)) < 1e-6);
  assert.ok(ctrl.walkYawRad < walkYaw0);
});

test("toggling mouseLookActive off disables camera rotation cleanly without jump on re-enable", () => {
  const { ctrl } = createController();
  ctrl.setMouseLookActive(true);
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 100, clientY: 100, movementX: 0, movementY: 0 });
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 120, clientY: 100, movementX: 20, movementY: 0 });
  const yawAfterHide = ctrl.headYawOffsetDeg;

  // Toggle cursor visible -> moves anywhere across screen must not rotate camera
  ctrl.setMouseLookActive(false);
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 700, clientY: 500, movementX: 580, movementY: 400 });
  assert.equal(ctrl.headYawOffsetDeg, yawAfterHide);

  // Toggle cursor hidden again -> no sudden 580px jump from prior visible movement
  ctrl.setMouseLookActive(true);
  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 700, clientY: 500, movementX: 0, movementY: 0 });
  assert.equal(ctrl.headYawOffsetDeg, yawAfterHide);

  ctrl._handleFreeLookMoveEvent({ pointerType: "mouse", clientX: 715, clientY: 510, movementX: 15, movementY: 10 });
  assert.ok(ctrl.headYawOffsetDeg < yawAfterHide);
});
