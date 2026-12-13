/**
 * Device Capability Detection & Adaptive Performance Controller
 * Automatically classifies PCs, laptops, high-end & low-end mobile devices into
 * "low" | "medium" | "high" quality presets and dynamically scales rendering
 * resolution to maintain smooth responsiveness without altering gameplay.
 */

import { detectMobilePlatform } from "./piano_keyboard_controller.js";

const PRESETS = {
  low: {
    tier: "low",
    maxDpr: 0.9,
    minAdaptiveDpr: 0.65,
    antialias: false,
    maxAniso: 1,
    maxTextureDim: 1024,
    maxLightmapDim: 1024,
    shadowMapEnabled: false,
    enablePbrPhysicalExtras: false,
    enableMicroNormals: false,
    skipExternalHdr: true,
    hdrDownsampleW: 128,
    hdrDownsampleH: 64,
    pmremSize: [128, 64],
    pianoDetailLodDistM: 3.5,
    benchSegments: 10,
    stageShaderSimple: true,
    hoverRaycastIntervalMs: 85,
    irDurationSec: 1.0,
    erBankCount: 2,
    sampleBankMode: "compact",
    maxPolyphony: 14,
    disableBackdropFilter: true,
    targetRenderBudgetMs: 26.0,
    mirrorIntervalMs: 320,
    audienceOccupancy: 0.88,
    audienceLodDistM: 4.5,
    audienceAnimDetail: 0.35,
    audienceIdleIntervalSec: 0.09,
    audienceEnableSheen: false,
    pianistIdleIntervalSec: 0.085,
  },
  medium: {
    tier: "medium",
    maxDpr: 1.15,
    minAdaptiveDpr: 0.72,
    antialias: true,
    maxAniso: 2,
    maxTextureDim: 1536,
    maxLightmapDim: 2048,
    shadowMapEnabled: false,
    enablePbrPhysicalExtras: false,
    enableMicroNormals: false,
    skipExternalHdr: true,
    hdrDownsampleW: 256,
    hdrDownsampleH: 128,
    pmremSize: [256, 128],
    pianoDetailLodDistM: 5.5,
    benchSegments: 14,
    stageShaderSimple: false,
    hoverRaycastIntervalMs: 48,
    irDurationSec: 1.5,
    erBankCount: 3,
    sampleBankMode: "full",
    maxPolyphony: 24,
    disableBackdropFilter: true,
    targetRenderBudgetMs: 16.0,
    mirrorIntervalMs: 140,
    audienceOccupancy: 0.94,
    audienceLodDistM: 6.8,
    audienceAnimDetail: 0.65,
    audienceIdleIntervalSec: 0.042,
    audienceEnableSheen: false,
    pianistIdleIntervalSec: 0.045,
  },
  high: {
    tier: "high",
    maxDpr: 1.5,
    minAdaptiveDpr: 1.0,
    antialias: true,
    maxAniso: 8,
    maxTextureDim: 4096,
    maxLightmapDim: 4096,
    shadowMapEnabled: true,
    enablePbrPhysicalExtras: true,
    enableMicroNormals: true,
    skipExternalHdr: false,
    hdrDownsampleW: 512,
    hdrDownsampleH: 256,
    pmremSize: [384, 192],
    pianoDetailLodDistM: 9.0,
    benchSegments: 20,
    stageShaderSimple: false,
    hoverRaycastIntervalMs: 18,
    irDurationSec: 2.0,
    erBankCount: 4,
    sampleBankMode: "full",
    maxPolyphony: 40,
    disableBackdropFilter: false,
    targetRenderBudgetMs: 14.0,
    mirrorIntervalMs: 66,
    audienceOccupancy: 0.96,
    audienceLodDistM: 10.5,
    audienceAnimDetail: 1.0,
    audienceIdleIntervalSec: 0.032,
    audienceEnableSheen: true,
    pianistIdleIntervalSec: 0.032,
  },
};

function classifyGpuRenderer(gpuRenderer = "") {
  const g = String(gpuRenderer || "").toLowerCase();
  if (!g) return "unknown";

  if (/swiftshader|llvmpipe|software|mesa offscreen|basic render/i.test(g)) {
    return "software";
  }

  // Known entry / legacy mobile & integrated GPUs -> low
  if (
    /adreno\s*\(?(?:tm)?\)?\s*[1-5]\d\d\b|adreno\s*\(?(?:tm)?\)?\s*6(?:0\d|1\d|2\d)\b/i.test(g) ||
    /mali[-\s]*(?:4\d\d|t[678]\d\d|g3\d|g5[127]|g6[18])/i.test(g) ||
    /powervr\s*(?:ge|sgx|rogue)/i.test(g) ||
    /intel\s*\(?(?:r|tm)?\)?\s*(?:hd\s*graphics\s*[2345]\d\d\d|hd\s*graphics\s*[456]\d\d|uhd\s*graphics(?:\s*6[0-3]\d|\s*7[13]0)?)\b/i.test(g) ||
    /radeon\s*(?:r2|r3|r4|r5|r7|vega\s*[36])\b/i.test(g)
  ) {
    return "low";
  }

  // Known high-end desktop / flagship mobile & Apple Silicon GPUs -> high
  if (
    /nvidia.*(?:rtx|gtx\s*(?:10[678]|16|9[78])|titan|quadro\s*rtx)/i.test(g) ||
    /amd.*(?:rx\s*(?:5[67]|6\d|7\d|9\d)|radeon\s*pro)/i.test(g) ||
    /apple\s*m[1-9]/i.test(g) ||
    /adreno\s*\(?(?:tm)?\)?\s*(?:7[345]\d|8\d\d)/i.test(g)
  ) {
    return "high";
  }

  return "medium";
}

export function detectDeviceProfile({
  isSoftwareGL = false,
  gpuRenderer = "",
  maxTextureSize = 4096,
} = {}) {
  const urlParams =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const overrideTier = (urlParams?.get("perf") || "").trim().toLowerCase();

  const isMobile = detectMobilePlatform();
  const cores = typeof navigator !== "undefined" ? Number(navigator.hardwareConcurrency || 4) : 4;
  const ramGb = typeof navigator !== "undefined" ? Number(navigator.deviceMemory || 0) : 0;
  const conn = typeof navigator !== "undefined" ? navigator.connection || null : null;
  const saveData = Boolean(conn?.saveData);
  const slowNet = Boolean(conn?.effectiveType && /(?:slow-2g|2g|3g)/i.test(conn.effectiveType));
  const gpuTier = classifyGpuRenderer(gpuRenderer);

  let tier = "medium";

  if (overrideTier === "low" || overrideTier === "medium" || overrideTier === "high") {
    tier = overrideTier;
  } else if (isSoftwareGL || gpuTier === "software") {
    tier = "low";
  } else if (saveData || slowNet) {
    tier = "low";
  } else if (maxTextureSize > 0 && maxTextureSize < 4096) {
    tier = "low";
  } else if (gpuTier === "low") {
    tier = "low";
  } else if (isMobile) {
    // Low-end Android/mobile heuristics: <= 4 GB RAM, <= 4 CPU cores, or non-flagship GPU
    if ((ramGb > 0 && ramGb <= 4) || cores <= 4 || gpuTier === "unknown") {
      tier = "low";
    } else {
      tier = "medium";
    }
  } else {
    // Desktop / laptop heuristics
    if ((ramGb > 0 && ramGb <= 4) || cores <= 3) {
      tier = "low";
    } else if (gpuTier === "high" && cores >= 6 && (ramGb === 0 || ramGb >= 8)) {
      tier = "high";
    } else if (gpuTier === "medium" && cores >= 8 && ramGb >= 8 && /apple\s*gpu/i.test(gpuRenderer)) {
      tier = "high";
    } else {
      tier = "medium";
    }
  }

  const base = PRESETS[tier] || PRESETS.medium;
  const nativeDpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
  const mobileCap = tier === "low" ? 0.85 : 1.0;
  const initialDpr = isSoftwareGL
    ? 1.0
    : isMobile
      ? Math.min(nativeDpr, mobileCap)
      : Math.min(nativeDpr, base.maxDpr);

  return {
    ...base,
    // Disable expensive MSAA and extra normal maps on mobile GPUs even in medium tier
    antialias: isMobile ? false : base.antialias,
    enableMicroNormals: isMobile && tier !== "high" ? false : base.enableMicroNormals,
    isMobile,
    isSoftwareGL,
    cores,
    ramGb,
    saveData,
    gpuRenderer: String(gpuRenderer || ""),
    nativeDpr,
    initialDpr: Number(initialDpr.toFixed(2)),
  };
}

export class AdaptiveResolutionController {
  constructor(profile, renderer) {
    this.profile = profile;
    this.renderer = renderer;
    this.currentDpr = profile.initialDpr;
    this.avgRenderMs = profile.targetRenderBudgetMs * 0.6;
    this.sampleCount = 0;
    this.dprChanges = 0;
    this._lastAdjustMs = 0;
  }

  recordFrameRender(renderMs, nowMs, onDprChanged) {
    if (this.profile.isSoftwareGL) return;
    if (!Number.isFinite(renderMs) || renderMs <= 0) return;

    const clamped = Math.min(120, renderMs);
    this.avgRenderMs = this.avgRenderMs * 0.88 + clamped * 0.12;
    this.sampleCount++;

    if (this.sampleCount < 16 || nowMs - this._lastAdjustMs < 1400) return;

    const budget = this.profile.targetRenderBudgetMs;
    const maxDpr = this.profile.initialDpr;
    const minDpr = Math.min(maxDpr, this.profile.minAdaptiveDpr);

    if (this.avgRenderMs > budget * 1.22 && this.currentDpr > minDpr + 0.02) {
      const next = Math.max(minDpr, Number((this.currentDpr - 0.14).toFixed(2)));
      if (next !== this.currentDpr) {
        this._applyDpr(next, nowMs, onDprChanged);
      }
    } else if (
      this.sampleCount > 45 &&
      this.avgRenderMs < budget * 0.56 &&
      this.currentDpr < maxDpr - 0.02
    ) {
      const next = Math.min(maxDpr, Number((this.currentDpr + 0.08).toFixed(2)));
      if (next !== this.currentDpr) {
        this._applyDpr(next, nowMs, onDprChanged);
      }
    }
  }

  _applyDpr(nextDpr, nowMs, onDprChanged) {
    this.currentDpr = nextDpr;
    this._lastAdjustMs = nowMs;
    this.dprChanges++;
    this.renderer.setPixelRatio(nextDpr);
    this.renderer.setSize(window.innerWidth, Math.max(1, window.innerHeight), false);
    if (typeof onDprChanged === "function") onDprChanged(nextDpr);
  }
}
