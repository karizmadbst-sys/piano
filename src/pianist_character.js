/**
 * Articulated 3D Concert Pianist Character & Hand/Finger Kinematics
 * Built in 1780 Fortepiano local coordinates (child of pianoAnchor):
 *   +X = Treble (stage left / audience right)
 *   +Y = Up above stage deck (ly = 0.0 at stage floor, ly = 0.493 at bench cushion top)
 *   -Z = Forward toward the 61-key Klaviatur (lz = 0.38 bench center -> lz = -0.05 keys)
 */

import * as THREE from "three";
import {
  FORTEPIANO_MIN_MIDI,
  FORTEPIANO_MAX_MIDI,
  foldMidiIntoFortepianoCompass,
} from "./fortepiano_stage_rig.js";
import {
  FINGER_SPECS,
  WHITE_KEY_TOP_Y,
  assignHandNotesToFingers,
  solveAntiClippingFingerPose,
} from "./pianist_kinematics.js";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export class PianistCharacterRig {
  constructor(pianoAnchor, perfProfile = null) {
    this.pianoAnchor = pianoAnchor;
    this.perfProfile = perfProfile;
    this.root = new THREE.Group();
    this.root.name = "Pianist_Character_Rig";
    this.root.visible = false;
    this.pianoAnchor.add(this.root);

    this.keyTargets = [];
    this.state = "hidden"; // "hidden" | "entering" | "seated_playing" | "exiting"
    this.animElapsed = 0.0;
    this.enterDuration = 1.05;
    this.exitDuration = 0.82;

    this.startLocalPos = new THREE.Vector3(0.0, 0.0, 0.96);
    this.startLocalYaw = 0.0;
    this._enterCtrlPos = new THREE.Vector3(0.48, 0.0, 0.56);
    this._enterDist = 0.65;
    this.exitEndLocalPos = new THREE.Vector3(0.18, 0.0, 0.86);
    this._exitCtrlPos = new THREE.Vector3(0.46, 0.0, 0.50);
    this._vBezierTmp = new THREE.Vector3();

    this.onSitComplete = null;
    this.onStandComplete = null;

    // Active note map: midi -> { velocity, hand: "L"|"R", finger: 0..4, pressedAt }
    this.activeNotes = new Map();
    this._sustainDown = false;
    this._breathClock = 0.0;
    this._idleBreathInterval = Number(perfProfile?.pianistIdleIntervalSec ?? 0.045);
    this._idleBreathAccum = this._idleBreathInterval;

    // First-person close-up mode: hide full body (head/torso/legs/upper arms) and render ONLY forearms + hands
    this._firstPersonHandsOnly = false;
    this._bodyVisibilityNodes = [];

    // Smoothed hand targets (piano local space)
    this.hands = {
      L: {
        side: -1,
        restLx: -0.155,
        curLx: -0.155,
        targetLx: -0.155,
        curLz: -0.045,
        targetLz: -0.045,
        curWristY: 0.774,
        targetWristY: 0.774,
        curLift: 0.0,
        fingerPress: new Float32Array(5),
        fingerTarget: new Float32Array(5),
        fingerLiftOffset: new Float32Array(5),
        fingerSurfaceY: new Float32Array(5).fill(WHITE_KEY_TOP_Y),
      },
      R: {
        side: 1,
        restLx: 0.145,
        curLx: 0.145,
        targetLx: 0.145,
        curLz: -0.045,
        targetLz: -0.045,
        curWristY: 0.774,
        targetWristY: 0.774,
        curLift: 0.0,
        fingerPress: new Float32Array(5),
        fingerTarget: new Float32Array(5),
        fingerLiftOffset: new Float32Array(5),
        fingerSurfaceY: new Float32Array(5).fill(WHITE_KEY_TOP_Y),
      },
    };

    // Smoothed posture scalars
    this._curSitBlend = 0.0; // 0 = standing, 1 = seated
    this._curHandsOnKeys = 0.0; // 0 = arms at sides, 1 = hands poised over keys
    this._curTorsoLean = 0.0;
    this._curHeadPitch = 0.0;
    this._curHeadYaw = 0.0;
    this._curKneePedal = 0.0;

    // Scratch vectors (zero GC in render loop)
    this._vShoulder = new THREE.Vector3();
    this._vWrist = new THREE.Vector3();
    this._vToWrist = new THREE.Vector3();
    this._vDir = new THREE.Vector3();
    this._vElbow = new THREE.Vector3();
    this._vUp = new THREE.Vector3(0, 1, 0);
    this._vSide = new THREE.Vector3();
    this._vPerp = new THREE.Vector3();
    this._mTmp = new THREE.Matrix4();
    this._qTmp = new THREE.Quaternion();
    this._qTorsoInv = new THREE.Quaternion();
    this._qArmWorld = new THREE.Quaternion();
    this._qArmInv = new THREE.Quaternion();
    this._vDown = new THREE.Vector3(0, -1, 0);
    this._vEndPos = new THREE.Vector3(0, 0, 0.38);
    this._vHeadWorld = new THREE.Vector3();

    this._disposables = { geometries: [], materials: [] };
    this._buildRig();
  }

  _trackGeo(g) {
    this._disposables.geometries.push(g);
    return g;
  }

  _trackMat(m) {
    this._disposables.materials.push(m);
    return m;
  }

  _buildRig() {
    const usePhysical = !this.perfProfile || this.perfProfile.enablePbrPhysicalExtras !== false;
    const makeAttireMat = (opts) => {
      if (usePhysical) {
        return this._trackMat(new THREE.MeshPhysicalMaterial(opts));
      }
      const { sheen, sheenRoughness, sheenColor, clearcoat, clearcoatRoughness, ...stdOpts } = opts;
      return this._trackMat(new THREE.MeshStandardMaterial(stdOpts));
    };

    // Museum-calibrated PBR concert attire materials
    const coatMat = makeAttireMat({
      name: "Pianist_Wool_Tailcoat",
      color: new THREE.Color(0x1b1a1e),
      roughness: 0.84,
      metalness: 0.0,
      sheen: 0.45,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color(0x46444e),
    });

    const trouserMat = makeAttireMat({
      name: "Pianist_Wool_Trousers",
      color: new THREE.Color(0x161519),
      roughness: 0.86,
      metalness: 0.0,
      sheen: 0.32,
      sheenRoughness: 0.76,
    });

    const shirtMat = makeAttireMat({
      name: "Pianist_Ivory_Shirt",
      color: new THREE.Color(0xf2ede3),
      roughness: 0.68,
      metalness: 0.0,
      sheen: 0.28,
      sheenRoughness: 0.65,
    });

    const cravatMat = makeAttireMat({
      name: "Pianist_Silk_Cravat",
      color: new THREE.Color(0x282328),
      roughness: 0.42,
      metalness: 0.0,
      sheen: 0.60,
      sheenRoughness: 0.45,
    });

    const skinMat = makeAttireMat({
      name: "Pianist_Skin",
      color: new THREE.Color(0xdba98a),
      roughness: 0.56,
      metalness: 0.0,
      sheen: 0.22,
      sheenRoughness: 0.65,
      clearcoat: 0.06,
    });

    const hairMat = makeAttireMat({
      name: "Pianist_Hair",
      color: new THREE.Color(0x231a14),
      roughness: 0.62,
      metalness: 0.0,
      sheen: 0.42,
      sheenRoughness: 0.52,
    });

    const shoeMat = makeAttireMat({
      name: "Pianist_Leather_Shoes",
      color: new THREE.Color(0x141110),
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.55,
      clearcoatRoughness: 0.20,
    });

    // Character root placed on stage floor (y=0 in piano local space)
    this.actorGroup = new THREE.Group();
    this.actorGroup.name = "Pianist_Actor";
    this.root.add(this.actorGroup);

    // Hips / Pelvis (standing hipY = 0.880 so shoe soles sit flush on stage deck y=0.0)
    this.hipsGroup = new THREE.Group();
    this.hipsGroup.position.set(0.0, 0.88, 0.0);
    this.actorGroup.add(this.hipsGroup);

    const pelvisMesh = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.140, 0.136, 0.125, 16)),
      trouserMat
    );
    pelvisMesh.scale.set(1.10, 1.0, 0.76);
    pelvisMesh.position.set(0, 0.008, 0);
    this.hipsGroup.add(pelvisMesh);
    this._bodyVisibilityNodes.push(pelvisMesh);

    // --- LEGS (Left & Right) ---
    this.legs = {};
    for (const [key, side] of [
      ["L", -1],
      ["R", 1],
    ]) {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(side * 0.095, -0.02, 0.0);
      this.hipsGroup.add(hipPivot);
      this._bodyVisibilityNodes.push(hipPivot);

      const thighMesh = new THREE.Mesh(
        this._trackGeo(new THREE.CylinderGeometry(0.064, 0.050, 0.39, 14)),
        trouserMat
      );
      thighMesh.position.set(0, -0.195, 0);
      hipPivot.add(thighMesh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.39, 0);
      hipPivot.add(kneePivot);

      const kneeCap = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.055, 12, 10)),
        trouserMat
      );
      kneePivot.add(kneeCap);

      const calfMesh = new THREE.Mesh(
        this._trackGeo(new THREE.CylinderGeometry(0.054, 0.042, 0.41, 14)),
        trouserMat
      );
      calfMesh.position.set(0, -0.205, 0);
      kneePivot.add(calfMesh);

      const anklePivot = new THREE.Group();
      anklePivot.position.set(0, -0.41, 0);
      kneePivot.add(anklePivot);

      // Dress shoe (sole sits flush at -0.08 from ankle -> total leg drop 0.88 below hip)
      const shoeHeel = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.078, 0.048, 0.085)),
        shoeMat
      );
      shoeHeel.position.set(0, -0.036, 0.005);
      anklePivot.add(shoeHeel);

      const shoeToe = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.076, 0.038, 0.145)),
        shoeMat
      );
      shoeToe.position.set(0, -0.041, -0.095);
      anklePivot.add(shoeToe);

      const shoeTip = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.036, 10, 8)),
        shoeMat
      );
      shoeTip.scale.set(1.04, 0.52, 1.3);
      shoeTip.position.set(0, -0.041, -0.165);
      anklePivot.add(shoeTip);

      this.legs[key] = { hipPivot, kneePivot, anklePivot };
    }

    // --- TORSO, COAT, SHIRT, HEAD ---
    this.torsoPivot = new THREE.Group();
    this.torsoPivot.position.set(0, 0.05, 0);
    this.hipsGroup.add(this.torsoPivot);

    // Torso attire group (hidden in first-person hands-only view without hiding arm hierarchy)
    this.torsoBodyGroup = new THREE.Group();
    this.torsoBodyGroup.name = "Pianist_Torso_Body";
    this.torsoPivot.add(this.torsoBodyGroup);
    this._bodyVisibilityNodes.push(this.torsoBodyGroup);

    // Waist & Upper Chest (tailored coat)
    const waistMesh = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.155, 0.140, 0.22, 16)),
      coatMat
    );
    waistMesh.scale.set(1.12, 1.0, 0.72);
    waistMesh.position.set(0, 0.11, 0);
    this.torsoBodyGroup.add(waistMesh);

    const chestMesh = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.172, 0.152, 0.24, 16)),
      coatMat
    );
    chestMesh.scale.set(1.18, 1.0, 0.72);
    chestMesh.position.set(0, 0.31, 0);
    this.torsoBodyGroup.add(chestMesh);

    // Coat shoulders yoke
    const shoulderYoke = new THREE.Mesh(
      this._trackGeo(new THREE.CapsuleGeometry(0.068, 0.28, 6, 12)),
      coatMat
    );
    shoulderYoke.rotation.z = Math.PI / 2;
    shoulderYoke.scale.set(0.92, 1.0, 0.96);
    shoulderYoke.position.set(0, 0.405, 0);
    this.torsoBodyGroup.add(shoulderYoke);

    // Coat tails draping cleanly behind seat
    const coatTail = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.28, 0.26, 0.032)),
      coatMat
    );
    coatTail.position.set(0, -0.05, 0.105);
    coatTail.rotation.x = 0.24;
    this.torsoBodyGroup.add(coatTail);

    // Ivory shirt front & collar + cravat
    const shirtBib = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.11, 0.22, 0.03)),
      shirtMat
    );
    shirtBib.position.set(0, 0.32, -0.106);
    this.torsoBodyGroup.add(shirtBib);

    const cravat = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.038, 0.17, 0.034)),
      cravatMat
    );
    cravat.position.set(0, 0.325, -0.112);
    this.torsoBodyGroup.add(cravat);

    // Lapels
    for (const side of [-1, 1]) {
      const lapel = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.042, 0.20, 0.024)),
        coatMat
      );
      lapel.position.set(side * 0.058, 0.33, -0.108);
      lapel.rotation.z = -side * 0.16;
      this.torsoBodyGroup.add(lapel);
    }

    // Head & Neck group (hidden in first-person hands-only view or if camera enters head radius)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.455, -0.01);
    this.torsoPivot.add(this.headGroup);
    this._bodyVisibilityNodes.push(this.headGroup);

    const neck = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.048, 0.054, 0.09, 14)),
      skinMat
    );
    neck.position.set(0, 0.035, 0);
    this.headGroup.add(neck);

    const collarRing = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.058, 0.062, 0.038, 14)),
      shirtMat
    );
    collarRing.position.set(0, 0.012, 0);
    this.headGroup.add(collarRing);

    const cranium = new THREE.Mesh(
      this._trackGeo(new THREE.SphereGeometry(0.096, 18, 14)),
      skinMat
    );
    cranium.scale.set(0.86, 1.06, 0.96);
    cranium.position.set(0, 0.155, -0.008);
    this.headGroup.add(cranium);

    const jaw = new THREE.Mesh(
      this._trackGeo(new THREE.SphereGeometry(0.070, 14, 10)),
      skinMat
    );
    jaw.scale.set(0.84, 0.85, 0.92);
    jaw.position.set(0, 0.108, -0.025);
    this.headGroup.add(jaw);

    const scleraMat = makeAttireMat({
      name: "Pianist_Eye_Sclera",
      color: new THREE.Color(0xede7e1),
      roughness: 0.16,
      metalness: 0.0,
    });
    const irisMat = makeAttireMat({
      name: "Pianist_Eye_Iris",
      color: new THREE.Color(0x1f1814),
      roughness: 0.08,
      metalness: 0.0,
    });
    const lipMat = makeAttireMat({
      name: "Pianist_Lips",
      color: new THREE.Color(0xb87564),
      roughness: 0.44,
      metalness: 0.0,
    });

    // Subtle nose bridge + nasal tip (facing -Z)
    const noseBridge = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.007, 0.010, 0.030, 7)),
      skinMat
    );
    noseBridge.position.set(0, 0.145, -0.092);
    noseBridge.rotation.x = 0.36;
    this.headGroup.add(noseBridge);

    const noseTip = new THREE.Mesh(
      this._trackGeo(new THREE.SphereGeometry(0.0105, 8, 6)),
      skinMat
    );
    noseTip.scale.set(1.05, 0.85, 0.95);
    noseTip.position.set(0, 0.130, -0.098);
    this.headGroup.add(noseTip);

    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.028, 8, 6)),
        skinMat
      );
      cheek.scale.set(1.0, 0.8, 0.9);
      cheek.position.set(side * 0.038, 0.136, -0.060);
      this.headGroup.add(cheek);

      const ear = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.017, 7, 6)),
        skinMat
      );
      ear.scale.set(0.45, 1.25, 0.82);
      ear.position.set(side * 0.078, 0.148, -0.004);
      this.headGroup.add(ear);

      const sclera = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.0108, 8, 6)),
        scleraMat
      );
      sclera.scale.set(1.15, 0.90, 0.85);
      sclera.position.set(side * 0.030, 0.156, -0.075);
      this.headGroup.add(sclera);

      const iris = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.0062, 7, 6)),
        irisMat
      );
      iris.scale.set(1.0, 1.0, 0.65);
      iris.position.set(side * 0.030, 0.156, -0.081);
      this.headGroup.add(iris);

      const brow = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.025, 0.0048, 0.008)),
        hairMat
      );
      brow.position.set(side * 0.030, 0.173, -0.081);
      brow.rotation.z = side * 0.06;
      this.headGroup.add(brow);
    }

    const lips = new THREE.Mesh(
      this._trackGeo(new THREE.CapsuleGeometry(0.0052, 0.018, 4, 6)),
      lipMat
    );
    lips.rotation.z = Math.PI / 2;
    lips.scale.set(0.85, 1.0, 0.78);
    lips.position.set(0, 0.106, -0.083);
    this.headGroup.add(lips);

    const hairCap = new THREE.Mesh(
      this._trackGeo(new THREE.SphereGeometry(0.100, 16, 12)),
      hairMat
    );
    hairCap.scale.set(0.90, 1.04, 1.02);
    hairCap.position.set(0, 0.172, 0.004);
    this.headGroup.add(hairCap);

    const hairBack = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.145, 0.11, 0.075)),
      hairMat
    );
    hairBack.position.set(0, 0.125, 0.055);
    this.headGroup.add(hairBack);

    // --- LEFT & RIGHT ARMS, WRISTS, PALMS, 10 ARTICULATED FINGERS ---
    this.arms = {};
    const fingerSpecs = FINGER_SPECS;

    for (const [key, side] of [
      ["L", -1],
      ["R", 1],
    ]) {
      const shoulderPivot = new THREE.Group();
      shoulderPivot.position.set(side * 0.195, 0.405, -0.005);
      this.torsoPivot.add(shoulderPivot);

      const shoulderCap = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.058, 12, 10)),
        coatMat
      );
      shoulderPivot.add(shoulderCap);
      this._bodyVisibilityNodes.push(shoulderCap);

      const upperArmPivot = new THREE.Group();
      shoulderPivot.add(upperArmPivot);

      const upperArmLen = 0.285;
      const upperArmMesh = new THREE.Mesh(
        this._trackGeo(new THREE.CylinderGeometry(0.050, 0.042, upperArmLen, 12)),
        coatMat
      );
      upperArmMesh.position.set(0, -upperArmLen * 0.5, 0);
      upperArmPivot.add(upperArmMesh);
      this._bodyVisibilityNodes.push(upperArmMesh);

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -upperArmLen, 0);
      upperArmPivot.add(elbowPivot);

      const elbowSphere = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.041, 10, 8)),
        coatMat
      );
      elbowPivot.add(elbowSphere);

      const forearmLen = 0.265;
      const forearmMesh = new THREE.Mesh(
        this._trackGeo(new THREE.CylinderGeometry(0.041, 0.032, forearmLen - 0.025, 12)),
        coatMat
      );
      forearmMesh.position.set(0, -(forearmLen - 0.025) * 0.5, 0);
      elbowPivot.add(forearmMesh);

      const cuffMesh = new THREE.Mesh(
        this._trackGeo(new THREE.CylinderGeometry(0.033, 0.031, 0.034, 12)),
        shirtMat
      );
      cuffMesh.position.set(0, -forearmLen + 0.015, 0);
      elbowPivot.add(cuffMesh);

      // Hand group positioned in piano local space when playing (or attached to wrist when resting)
      const handGroup = new THREE.Group();
      handGroup.name = `Pianist_Hand_${key}`;
      this.actorGroup.add(handGroup);

      const wristRoll = new THREE.Group();
      handGroup.add(wristRoll);

      const palmMesh = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.068, 0.019, 0.068)),
        skinMat
      );
      palmMesh.position.set(0, 0.0, -0.032);
      wristRoll.add(palmMesh);

      const wristBall = new THREE.Mesh(
        this._trackGeo(new THREE.SphereGeometry(0.024, 10, 8)),
        skinMat
      );
      wristBall.scale.set(1.18, 0.72, 1.0);
      wristRoll.add(wristBall);

      const fingers = [];
      for (let f = 0; f < 5; f++) {
        const sp = fingerSpecs[f];
        // Mirror finger X and yaw across left vs right hand (thumb is always on inner/+X for L, -X for R)
        const fx = key === "R" ? sp.x : -sp.x;
        const fyaw = key === "R" ? sp.spreadY : -sp.spreadY;

        const knucklePivot = new THREE.Group();
        knucklePivot.position.set(fx, 0.002, sp.z);
        knucklePivot.rotation.y = fyaw;
        wristRoll.add(knucklePivot);

        const proxMesh = new THREE.Mesh(
          this._trackGeo(new THREE.CylinderGeometry(sp.r, sp.r * 0.90, sp.l1, 10)),
          skinMat
        );
        proxMesh.rotation.x = Math.PI / 2;
        proxMesh.position.set(0, 0, -sp.l1 * 0.5);
        knucklePivot.add(proxMesh);

        const midPivot = new THREE.Group();
        midPivot.position.set(0, 0, -sp.l1);
        knucklePivot.add(midPivot);

        const distMesh = new THREE.Mesh(
          this._trackGeo(new THREE.CylinderGeometry(sp.r * 0.88, sp.r * 0.72, sp.l2, 10)),
          skinMat
        );
        distMesh.rotation.x = Math.PI / 2;
        distMesh.position.set(0, 0, -sp.l2 * 0.5);
        midPivot.add(distMesh);

        const tipSphere = new THREE.Mesh(
          this._trackGeo(new THREE.SphereGeometry(sp.r * 0.74, 8, 8)),
          skinMat
        );
        tipSphere.position.set(0, 0, -sp.l2);
        midPivot.add(tipSphere);

        fingers.push({
          knucklePivot,
          midPivot,
          spec: sp,
          baseX: fx,
          restKnuckleX: sp.restKnuckleX,
          restMidX: sp.restMidX,
        });
      }

      this.arms[key] = {
        side,
        upperArmLen,
        forearmLen,
        shoulderPivot,
        upperArmPivot,
        elbowPivot,
        forearmMesh,
        cuffMesh,
        handGroup,
        wristRoll,
        fingers,
      };
    }
  }

  setFirstPersonHandsOnly(enabled) {
    const next = Boolean(enabled);
    this._firstPersonHandsOnly = next;
    for (let i = 0; i < this._bodyVisibilityNodes.length; i++) {
      this._bodyVisibilityNodes[i].visible = !next;
    }
    if (this.headGroup) {
      this.headGroup.visible = !next;
    }
    for (const key of ["L", "R"]) {
      const arm = this.arms[key];
      if (!arm) continue;
      arm.elbowPivot.visible = true;
      arm.forearmMesh.visible = true;
      arm.cuffMesh.visible = true;
      arm.handGroup.visible = true;
    }
  }

  setKeyTargets(keyLocalTargets) {
    this.keyTargets = Array.isArray(keyLocalTargets) ? keyLocalTargets : [];
  }

  setSustain(engaged) {
    this._sustainDown = Boolean(engaged);
    this._idleBreathAccum = this._idleBreathInterval;
  }

  getKeyTarget(midi) {
    const m = foldMidiIntoFortepianoCompass(midi);
    const idx = m - FORTEPIANO_MIN_MIDI;
    if (this.keyTargets[idx]) return this.keyTargets[idx];
    const frac = clamp(idx / 60, 0, 1);
    const isSharp = [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
    return {
      midi: m,
      lx: -0.415 + frac * 0.83,
      ly: isSharp ? 0.731 : 0.720,
      lz: isSharp ? -0.090 : -0.045,
      isSharp,
    };
  }

  startSitAnimation(approachWorldPos, approachWorldYawRad, onComplete = null) {
    this.setFirstPersonHandsOnly(false);
    this.onSitComplete = onComplete;
    this.onStandComplete = null;
    this.state = "entering";
    this.animElapsed = 0.0;
    this.root.visible = true;
    this.releaseAllNotes();

    // Convert world approach pos to pianoAnchor local space (anchor at (0.84, 0.96, 3.65), rotY=+PI/2)
    let lx = 3.65 - approachWorldPos.z;
    let lz = approachWorldPos.x - 0.84;
    // Clamp starting stage spot to a clean walkable perimeter near the bench
    lx = clamp(lx, -1.65, 1.65);
    lz = clamp(lz, 0.44, 2.25);
    this.startLocalPos.set(lx, 0.0, lz);

    // Route smoothly beside/behind the walnut bench before sliding onto (0, 0, 0.38)
    const sideSign = lx < -0.05 ? -1.0 : 1.0;
    if (Math.abs(lx) < 0.32 && lz < 0.65) {
      this._enterCtrlPos.set(sideSign * 0.46, 0.0, 0.50);
    } else if (lz < 0.66) {
      this._enterCtrlPos.set(sideSign * 0.54, 0.0, 0.54);
    } else {
      this._enterCtrlPos.set(sideSign * Math.max(0.46, Math.min(0.62, Math.abs(lx))), 0.0, Math.min(0.95, Math.max(0.58, lz * 0.68)));
    }
    this._enterDist =
      this.startLocalPos.distanceTo(this._enterCtrlPos) +
      this._enterCtrlPos.distanceTo(this._vEndPos);

    // Facing -Z local corresponds to world yaw = +PI/2
    let relYaw = approachWorldYawRad - Math.PI / 2;
    while (relYaw > Math.PI) relYaw -= Math.PI * 2;
    while (relYaw < -Math.PI) relYaw += Math.PI * 2;
    this.startLocalYaw = relYaw;

    this.actorGroup.position.copy(this.startLocalPos);
    this.actorGroup.rotation.y = this.startLocalYaw;
    this._curSitBlend = 0.0;
    this._curHandsOnKeys = 0.0;
    this.hands.L.curLx = this.hands.L.restLx;
    this.hands.R.curLx = this.hands.R.restLx;
    this.hands.L.targetLx = this.hands.L.restLx;
    this.hands.R.targetLx = this.hands.R.restLx;
    this.hands.L.curLz = -0.045;
    this.hands.R.curLz = -0.045;
    this.hands.L.curWristY = 0.774;
    this.hands.R.curWristY = 0.774;
    this._applyPose(0.0, 0.0, 0.0);
  }

  enterFirstPersonHands() {
    this.onSitComplete = null;
    this.onStandComplete = null;
    this.state = "seated_playing";
    this.animElapsed = 0.0;
    this.root.visible = true;
    this.releaseAllNotes();
    this.setFirstPersonHandsOnly(true);

    this.actorGroup.position.set(0.0, 0.0, 0.38);
    this.actorGroup.rotation.y = 0.0;
    this._curSitBlend = 1.0;
    this._curHandsOnKeys = 1.0;
    this._curTorsoLean = 0.0;
    this._curHeadPitch = 0.0;
    this._curHeadYaw = 0.0;
    this._curKneePedal = 0.0;

    for (const key of ["L", "R"]) {
      const h = this.hands[key];
      h.curLx = h.restLx;
      h.targetLx = h.restLx;
      h.curLz = -0.045;
      h.targetLz = -0.045;
      h.curWristY = 0.766;
      h.targetWristY = 0.766;
      h.curLift = 0.0;
    }
    this._applyPose(1.0, 1.0, 0.0, 0.0);
  }

  startStandAnimation(onComplete = null) {
    this.setFirstPersonHandsOnly(false);
    this.onStandComplete = onComplete;
    this.onSitComplete = null;
    this.state = "exiting";
    this.animElapsed = 0.0;
    this.root.visible = true;
    this.releaseAllNotes();
    this._curSitBlend = 1.0;
    this._curHandsOnKeys = 1.0;
    this.actorGroup.position.set(0.0, 0.0, 0.38);
    this.actorGroup.rotation.y = 0.0;
    // Step smoothly off to the treble side of the bench before turning behind the bench
    this._exitCtrlPos.set(0.48, 0.0, 0.46);
    this.exitEndLocalPos.set(0.24, 0.0, 0.84);
    this._applyPose(1.0, 1.0, 0.0, 0.0);
  }

  hideImmediately() {
    this.state = "hidden";
    this.root.visible = false;
    this.setFirstPersonHandsOnly(false);
    this.releaseAllNotes();
  }

  noteOn(rawMidi, velocity = 0.82, handHint = null) {
    const midi = foldMidiIntoFortepianoCompass(rawMidi);
    if (midi < FORTEPIANO_MIN_MIDI || midi > FORTEPIANO_MAX_MIDI) return;
    const target = this.getKeyTarget(midi);

    // Choose hand dynamically around Middle C (60) unless explicitly hinted by a curated melody
    const L = this.hands.L;
    const R = this.hands.R;
    let handKey =
      handHint === "L" || handHint === "LH"
        ? "L"
        : handHint === "R" || handHint === "RH"
          ? "R"
          : midi < 60
            ? "L"
            : "R";

    if (!handHint && midi >= 56 && midi <= 64) {
      let leftCount = 0;
      let rightCount = 0;
      for (const info of this.activeNotes.values()) {
        if (info.hand === "L") leftCount++;
        else rightCount++;
      }
      if (Math.abs(target.lx - L.curLx) + leftCount * 0.04 < Math.abs(target.lx - R.curLx) + rightCount * 0.04) {
        handKey = "L";
      } else {
        handKey = "R";
      }
    }

    this.activeNotes.set(midi, {
      midi,
      velocity,
      hand: handKey,
      target,
      finger: 2,
      pressedAt: performance.now(),
    });
    this._idleBreathAccum = this._idleBreathInterval;
    this._recomputeHandAssignments();
  }

  noteOff(rawMidi) {
    const midi = foldMidiIntoFortepianoCompass(rawMidi);
    if (this.activeNotes.delete(midi)) {
      this._idleBreathAccum = this._idleBreathInterval;
      this._recomputeHandAssignments();
    }
  }

  releaseAllNotes() {
    this.activeNotes.clear();
    this._sustainDown = false;
    this._idleBreathAccum = this._idleBreathInterval;
    for (const key of ["L", "R"]) {
      this.hands[key].fingerTarget.fill(0.0);
      this.hands[key].fingerLiftOffset.fill(0.0);
      this.hands[key].fingerSurfaceY.fill(WHITE_KEY_TOP_Y);
      this.hands[key].targetLz = -0.045;
      this.hands[key].targetWristY = 0.766;
    }
  }

  _recomputeHandAssignments() {
    for (const handKey of ["L", "R"]) {
      const h = this.hands[handKey];
      const notes = [];
      for (const info of this.activeNotes.values()) {
        if (info.hand === handKey) notes.push(info);
      }

      const plan = assignHandNotesToFingers(handKey, notes, h.curLx);
      h.targetLx = plan.targetLx;
      h.targetLz = plan.targetLz;
      h.targetWristY = plan.targetWristY;
      h.fingerTarget.set(plan.fingerTarget);
      h.fingerLiftOffset.set(plan.fingerLiftOffset);
      h.fingerSurfaceY.set(plan.fingerSurfaceY);

      for (let i = 0; i < plan.assignedNotes.length; i++) {
        const assigned = plan.assignedNotes[i];
        const existing = this.activeNotes.get(assigned.midi);
        if (existing) existing.finger = assigned.finger;
      }
    }
  }

  _solveArmIK(handKey, wristLocalPos, elbowOutBias) {
    const arm = this.arms[handKey];
    // Compute exact shoulder position in actor local space using already-updated actor -> hip -> torso chain
    arm.shoulderPivot.updateMatrix();
    arm.shoulderPivot.matrixWorld.multiplyMatrices(this.torsoPivot.matrixWorld, arm.shoulderPivot.matrix);
    this._vShoulder.setFromMatrixPosition(arm.shoulderPivot.matrixWorld);
    this.actorGroup.worldToLocal(this._vShoulder);

    this._vToWrist.copy(wristLocalPos).sub(this._vShoulder);
    const L1 = arm.upperArmLen;
    const L2 = arm.forearmLen;
    const rawLen = this._vToWrist.length();
    const minReach = Math.max(0.08, Math.abs(L1 - L2) + 0.02);
    const maxReach = L1 + L2 - 0.008;
    const dist = clamp(rawLen, minReach, maxReach);

    if (rawLen > 1e-5) {
      this._vDir.copy(this._vToWrist).divideScalar(rawLen);
    } else {
      this._vDir.set(0, -1, 0);
    }

    // Clamp wristLocalPos in-place when reaching extreme registers so the hand NEVER detaches from the shirt cuff
    if (rawLen > maxReach || rawLen < minReach) {
      wristLocalPos.copy(this._vShoulder).addScaledVector(this._vDir, dist);
    }

    const cosA = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const adj = L1 * cosA;
    const perpLen = Math.sqrt(Math.max(0.0, L1 * L1 - adj * adj));

    // Pole direction: downward & slightly outward so elbows hang naturally like a pianist
    this._vSide.crossVectors(this._vDir, this._vUp);
    if (this._vSide.lengthSq() < 1e-5) this._vSide.set(1, 0, 0);
    this._vSide.normalize();

    this._vPerp
      .crossVectors(this._vSide, this._vDir)
      .normalize()
      .multiplyScalar(-1.0)
      .addScaledVector(this._vSide, elbowOutBias * 0.24)
      .normalize();

    this._vElbow
      .copy(this._vShoulder)
      .addScaledVector(this._vDir, adj)
      .addScaledVector(this._vPerp, perpLen);

    // Orient upperArmPivot (-Y axis points from shoulder to elbow)
    this._vDir.copy(this._vElbow).sub(this._vShoulder).normalize();
    this._qTmp.setFromUnitVectors(this._vDown, this._vDir);
    // Transform actor-local direction into torsoPivot local space
    this._qTorsoInv.copy(this.torsoPivot.quaternion).invert();
    arm.upperArmPivot.quaternion.multiplyQuaternions(this._qTorsoInv, this._qTmp);

    // Orient elbowPivot (-Y axis points from elbow to wrist)
    this._vDir.copy(wristLocalPos).sub(this._vElbow).normalize();
    this._qArmWorld.multiplyQuaternions(this.torsoPivot.quaternion, arm.upperArmPivot.quaternion);
    this._qArmInv.copy(this._qArmWorld).invert();
    this._qTmp.setFromUnitVectors(this._vDown, this._vDir);
    arm.elbowPivot.quaternion.multiplyQuaternions(this._qArmInv, this._qTmp);
  }

  _applyPose(sitBlend, handsBlend, walkPhase = 0.0, strideAmp = 1.0) {
    // Thighs swing forward (+X rotation on -Y limb -> -Z forward); knees bend back (-X) so calves stay vertical.
    // Seated angle 1.375 rad rests thighs cleanly atop the 0.493m bench cushion while soles meet y=0.000!
    const thighSitAngle = 1.375;
    const walkSwing = Math.sin(walkPhase) * 0.34 * strideAmp * (1.0 - sitBlend);

    let maxLegDrop = 0.0;
    for (const [key, side] of [
      ["L", -1],
      ["R", 1],
    ]) {
      const leg = this.legs[key];
      const legWalk = side < 0 ? walkSwing : -walkSwing;
      const kneeWalkBend = Math.max(0.0, legWalk) * 0.62;
      const pedalThighLift = key === "R" ? this._curKneePedal * 0.055 * sitBlend : 0.0;
      const thighX = sitBlend * thighSitAngle + legWalk + pedalThighLift;
      const kneeX = -sitBlend * thighSitAngle - kneeWalkBend - pedalThighLift * 0.6;
      leg.hipPivot.rotation.set(thighX, side * sitBlend * 0.06, side * sitBlend * 0.035);
      leg.kneePivot.rotation.set(kneeX, 0, 0);
      const pedalAnkle = key === "R" ? this._curKneePedal * 0.06 * sitBlend : 0.0;
      leg.anklePivot.rotation.set(-(thighX + kneeX) + kneeWalkBend * 0.35 + pedalAnkle, 0, 0);

      // Exact vertical distance from hipPivot down to shoe sole (-0.060 below anklePivot)
      const drop = 0.39 * Math.cos(thighX) + 0.47 * Math.cos(thighX + kneeX);
      if (drop > maxLegDrop) maxLegDrop = drop;
    }

    // Solve hipY analytically from lower leg drop so neither foot EVER clips below the stage floor (y=0.0)!
    const hipY = 0.02 + maxLegDrop;
    this.hipsGroup.position.set(0.0, hipY, 0.0);

    // Torso lean & breathing
    const breath = Math.sin(this._breathClock * 1.65) * 0.007;
    const handSpanLean =
      ((this.hands.L.curLx + 0.155) + (this.hands.R.curLx - 0.145)) * 0.08 * handsBlend;
    const targetTorsoLean = -(sitBlend * 0.105 + this._curTorsoLean * 0.055);
    this.torsoPivot.rotation.set(targetTorsoLean + breath, 0.0, -handSpanLean);

    // Head subtle gaze toward the keyboard & music desk
    this.headGroup.rotation.set(
      -(sitBlend * 0.27 + this._curHeadPitch),
      this._curHeadYaw,
      0.0
    );

    // Update only the spine chain matrices once (actor -> hips -> torso) for fast arm IK
    this.actorGroup.updateMatrix();
    this.actorGroup.matrixWorld.multiplyMatrices(this.pianoAnchor.matrixWorld, this.actorGroup.matrix);
    this.hipsGroup.updateMatrix();
    this.hipsGroup.matrixWorld.multiplyMatrices(this.actorGroup.matrixWorld, this.hipsGroup.matrix);
    this.torsoPivot.updateMatrix();
    this.torsoPivot.matrixWorld.multiplyMatrices(this.hipsGroup.matrixWorld, this.torsoPivot.matrix);

    // Arms & Hands
    const actorZ = this.actorGroup.position.z;
    for (const [key, side] of [
      ["L", -1],
      ["R", 1],
    ]) {
      const h = this.hands[key];
      const arm = this.arms[key];

      // Rest pose wrist (arms hanging comfortably at sides when standing)
      const restWristX = side * 0.215;
      const restWristY = hipY + 0.455 - 0.50 + Math.sin(walkPhase) * 0.025 * side * strideAmp * (1.0 - sitBlend);
      const restWristZ = (side < 0 ? -walkSwing : walkSwing) * 0.22;

      // Playing pose wrist (aligned so fingertips strike cleanly on white & sharp key surfaces without clipping)
      const keyTargetZInActor = h.curLz - actorZ + 0.098;
      const keyTargetY = h.curWristY + h.curLift * 0.012;

      const wx = THREE.MathUtils.lerp(restWristX, h.curLx, handsBlend);
      let wy = THREE.MathUtils.lerp(restWristY, keyTargetY, handsBlend);
      const wz = THREE.MathUtils.lerp(restWristZ, keyTargetZInActor, handsBlend);

      const handPitchX = THREE.MathUtils.lerp(-1.32, -0.05, handsBlend);
      const archScale = THREE.MathUtils.lerp(0.55, 1.0, handsBlend);

      if (handsBlend > 0.7) {
        let maxWristLiftY = 0.0;
        for (let f = 0; f < 5; f++) {
          const finger = arm.fingers[f];
          const press = h.fingerPress[f] * handsBlend;
          const solvedPre = solveAntiClippingFingerPose({
            handPitchX,
            wristY: wy,
            knuckleOffsetY: 0.002,
            fingerSpec: finger.spec,
            archScale,
            press,
            surfaceTopY: h.fingerSurfaceY[f] || WHITE_KEY_TOP_Y,
          });
          if (solvedPre.wristLiftY > maxWristLiftY) maxWristLiftY = solvedPre.wristLiftY;
        }
        wy += maxWristLiftY;
      }

      this._vWrist.set(wx, wy, wz);
      this._solveArmIK(key, this._vWrist, side);

      // Position & orient handGroup at the clamped wrist so cuff always meets wristBall seamlessly
      arm.handGroup.position.copy(this._vWrist);
      arm.handGroup.rotation.set(handPitchX, 0, 0);
      arm.wristRoll.rotation.set(-h.curLift * 0.06, 0, -side * 0.03 * handsBlend);

      // Finger articulation with exact analytical anti-clipping clamp (knuckles remain locked at palm joint y=0.002)
      for (let f = 0; f < 5; f++) {
        const finger = arm.fingers[f];
        const press = h.fingerPress[f] * handsBlend;
        finger.knucklePivot.position.y = 0.002;
        if (handsBlend > 0.7) {
          const solved = solveAntiClippingFingerPose({
            handPitchX,
            wristY: this._vWrist.y,
            knuckleOffsetY: 0.002,
            fingerSpec: finger.spec,
            archScale,
            press,
            surfaceTopY: h.fingerSurfaceY[f] || WHITE_KEY_TOP_Y,
          });
          finger.knucklePivot.rotation.x = solved.knuckleRotX;
          finger.midPivot.rotation.x = solved.midRotX;
        } else {
          finger.knucklePivot.rotation.x = finger.restKnuckleX * archScale - press * 0.40;
          finger.midPivot.rotation.x = finger.restMidX * archScale - press * 0.22;
        }
      }
    }
  }

  _evalQuadBezier(p0, p1, p2, u, out) {
    const inv = 1.0 - u;
    out.set(
      inv * inv * p0.x + 2 * inv * u * p1.x + u * u * p2.x,
      0.0,
      inv * inv * p0.z + 2 * inv * u * p1.z + u * u * p2.z
    );
    return out;
  }

  update(rawDt, cameraWorldPos = null) {
    if (this.state === "hidden") return false;
    const dt = Math.min(0.05, Math.max(0.001, rawDt || 0.016));
    this._breathClock += dt;

    let moving = false;

    if (this.state === "entering") {
      this.animElapsed += dt;
      const t = clamp(this.animElapsed / this.enterDuration, 0, 1);
      // Phase 1 (0..0.56): curved step beside bench onto center behind keys
      // Phase 2 (0.44..0.90): sit down cleanly onto velvet bench; Phase 3 (0.58..1.0): place hands on keys
      const walkT = easeInOutCubic(clamp(t / 0.56, 0, 1));
      const sitT = easeInOutCubic(clamp((t - 0.42) / 0.48, 0, 1));
      const handsT = easeInOutCubic(clamp((t - 0.58) / 0.42, 0, 1));

      this._evalQuadBezier(
        this.startLocalPos,
        this._enterCtrlPos,
        this._vEndPos,
        walkT,
        this.actorGroup.position
      );

      // Face along shortest yaw turn toward keyboard (-Z)
      this.actorGroup.rotation.y = this.startLocalYaw * (1.0 - walkT);

      this._curSitBlend = sitT;
      this._curHandsOnKeys = handsT;

      const strideCycles = clamp(this._enterDist / 0.58, 0.8, 3.0);
      const strideAmp = Math.sin(walkT * Math.PI);
      const walkCycle = walkT * Math.PI * strideCycles;
      this._applyPose(this._curSitBlend, this._curHandsOnKeys, walkCycle, strideAmp);
      moving = true;

      if (t >= 1.0) {
        this.state = "seated_playing";
        this._curSitBlend = 1.0;
        this._curHandsOnKeys = 1.0;
        this.actorGroup.position.set(0.0, 0.0, 0.38);
        this.actorGroup.rotation.y = 0.0;
        if (this.onSitComplete) {
          const cb = this.onSitComplete;
          this.onSitComplete = null;
          cb();
        }
      }
    } else if (this.state === "exiting") {
      this.animElapsed += dt;
      const t = clamp(this.animElapsed / this.exitDuration, 0, 1);
      const handsOutT = 1.0 - easeInOutCubic(clamp(t / 0.36, 0, 1));
      const stepOutT = easeInOutCubic(clamp((t - 0.14) / 0.86, 0, 1));
      const sitOutT = 1.0 - easeInOutCubic(clamp((t - 0.18) / 0.56, 0, 1));

      this._evalQuadBezier(
        this._vEndPos,
        this._exitCtrlPos,
        this.exitEndLocalPos,
        stepOutT,
        this.actorGroup.position
      );
      this.actorGroup.rotation.y = -0.32 * stepOutT;

      this._curSitBlend = sitOutT;
      this._curHandsOnKeys = handsOutT;

      const strideAmp = Math.sin(stepOutT * Math.PI);
      const walkCycle = stepOutT * Math.PI * 1.8;
      this._applyPose(this._curSitBlend, this._curHandsOnKeys, walkCycle, strideAmp);
      moving = true;

      if (t >= 1.0) {
        this.state = "hidden";
        this.root.visible = false;
        if (this.onStandComplete) {
          const cb = this.onStandComplete;
          this.onStandComplete = null;
          cb();
        }
      }
    } else if (this.state === "seated_playing") {
      const handLerp = 1.0 - Math.exp(-26.0 * dt);
      const fingerLerp = 1.0 - Math.exp(-38.0 * dt);
      let maxMotion = 0.0;

      for (const handKey of ["L", "R"]) {
        const h = this.hands[handKey];
        const dx = h.targetLx - h.curLx;
        const dz = h.targetLz - h.curLz;
        const dy = h.targetWristY - h.curWristY;
        maxMotion = Math.max(maxMotion, Math.abs(dx), Math.abs(dz), Math.abs(dy));
        h.curLx += dx * handLerp;
        h.curLz += dz * handLerp;
        h.curWristY += dy * handLerp;

        let maxPress = 0.0;
        for (let f = 0; f < 5; f++) {
          const df = h.fingerTarget[f] - h.fingerPress[f];
          if (Math.abs(df) > maxMotion) maxMotion = Math.abs(df);
          h.fingerPress[f] += df * fingerLerp;
          if (h.fingerPress[f] > maxPress) maxPress = h.fingerPress[f];
        }
        const targetLift = maxPress * 0.16;
        const dl = targetLift - h.curLift;
        if (Math.abs(dl) > maxMotion) maxMotion = Math.abs(dl);
        h.curLift += dl * handLerp;
      }

      const targetPedal = this._sustainDown ? 1.0 : 0.0;
      const dPedal = targetPedal - this._curKneePedal;
      if (Math.abs(dPedal) > maxMotion) maxMotion = Math.abs(dPedal);
      this._curKneePedal += dPedal * (1.0 - Math.exp(-18.0 * dt));

      const gazeX = (this.hands.L.curLx + this.hands.R.curLx) * 0.35;
      const targetHeadYaw = clamp(-gazeX * 0.45, -0.25, 0.25);
      const dYaw = targetHeadYaw - this._curHeadYaw;
      if (Math.abs(dYaw) > maxMotion) maxMotion = Math.abs(dYaw);
      this._curHeadYaw += dYaw * handLerp;

      const targetLean = this.activeNotes.size > 0 ? 0.35 : 0.0;
      const dLean = targetLean - this._curTorsoLean;
      if (Math.abs(dLean) > maxMotion) maxMotion = Math.abs(dLean);
      this._curTorsoLean += dLean * (1.0 - Math.exp(-6.0 * dt));

      const isActivelyAnimating =
        this.activeNotes.size > 0 || this._sustainDown || maxMotion > 0.0008;
      if (isActivelyAnimating) {
        this._idleBreathAccum = 0.0;
        this._applyPose(1.0, 1.0, 0.0, 0.0);
        moving = true;
      } else {
        this._idleBreathAccum += dt;
        if (this._idleBreathAccum >= this._idleBreathInterval) {
          this._idleBreathAccum = 0.0;
          this._applyPose(1.0, 1.0, 0.0, 0.0);
          moving = true;
        }
      }
    }

    // In first-person hands-only mode, head MUST stay hidden unconditionally; otherwise prevent near-plane clipping
    if (this._firstPersonHandsOnly) {
      if (this.headGroup) this.headGroup.visible = false;
    } else if (cameraWorldPos && this.headGroup) {
      this.headGroup.getWorldPosition(this._vHeadWorld);
      const distHead = cameraWorldPos.distanceTo(this._vHeadWorld);
      this.headGroup.visible = distHead > 0.38;
      if (this.state === "exiting" && distHead < 0.30) {
        this.root.visible = false;
      }
    } else if (this.headGroup) {
      this.headGroup.visible = true;
    }

    return moving;
  }

  dispose() {
    for (const g of this._disposables.geometries) g.dispose();
    for (const m of this._disposables.materials) m.dispose();
  }
}
