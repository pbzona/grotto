/**
 * Central game-feel tuning and pure timing/response helpers ("Second Nature").
 * Every parameter names its units and every pattern has a live on/off switch
 * (exposed on `window.__grotto.feel` for A/B comparison while playing).
 */

export interface FeelSwitches {
  /** Use exponential `1 - exp(-k * dt)` smoothing for keyboard orbit/zoom. */
  frameSafeCamera: boolean;
  /** Quick-start, quicker-stop acceleration/deceleration on map pan and Street View walk. */
  easedPan: boolean;
  /** Pressing an opposite movement key immediately overrides instead of cancelling to zero. */
  newestDirectionWins: boolean;
  /** Smooth position/rotation/FOV glide when entering or exiting Street View. */
  streetViewGlide: boolean;
  /** Enlarged pick tolerance around 3D handles and eased hover swell. */
  forgivingHandles: boolean;
  /** Subtle instant refusal pulse on invalid ghosts when clicking a blocked spot. */
  refusalPulse: boolean;
  /** Synthesized tactile foley for player verbs (place, snap, edit, erase, undo, refuse). */
  verbSounds: boolean;
  /** Gently rising pentatonic pitch on quick consecutive placements or walkway posts. */
  streakPitch: boolean;
  /** Surface-matched dust/water feedback on placement, erase, and terrain sculpting. */
  layeredEffects: boolean;
  /** Diagonal hatch on invalid ghosts and dashed invalid footprints (never colour alone). */
  patternInvalidGhost: boolean;
  /** Quiet rate-limited ticks on drag snap steps and soft brush foley on terrain/paint strokes. */
  dragTicks: boolean;
  /** Gentle stride bob and surface-matched footsteps while strolling in free Street View. */
  streetFootsteps: boolean;
  /** Tactile UI taps on panel controls and subtle press/reveal micro-motion. */
  menuFeel: boolean;
  /** Cap concurrent verb voices and softly duck ambient surf/wind on major placements. */
  mixDucking: boolean;
  /** Idling and visiting villagers gently turn toward a nearby passer-by. */
  villagerGlance: boolean;
}

export interface FeelConfig {
  switches: FeelSwitches;
  // Camera smoothing & transitions
  cameraOrbitSmoothRatePerSec: number;
  cameraZoomSmoothRatePerSec: number;
  cameraResetDurationMs: number;
  streetBlendMs: number;
  // Map pan & Street View movement (quick start, quicker stop)
  panAccelSec: number;
  panDecelSec: number;
  panTurnMultiplier: number;
  strollAccelSec: number;
  strollDecelSec: number;
  // Street View stride & footsteps
  streetStepDistanceM: number;
  streetBobAmplitudeM: number;
  // Handle picking & hover feel
  handlePickScale: number;
  handleHoverScale: number;
  handleHoverRatePerSec: number;
  // Refusal feedback (never eat an input)
  refusalPulseMs: number;
  refusalPulseScale: number;
  refusalCooldownMs: number;
  // Verb foley, streaks, drag ticks & mix hygiene
  verbMasterGain: number;
  verbPitchJitterPct: number;
  verbVolumeJitterPct: number;
  streakResetMs: number;
  streakMaxSteps: number;
  dragTickCooldownMs: number;
  brushSoundCooldownMs: number;
  verbMaxConcurrentVoices: number;
  verbMinSpacingMs: number;
  ambientDuckFactor: number;
  ambientDuckHoldSec: number;
  ambientDuckReleaseSec: number;
  // Visual effects & world life
  effectDurationMs: number;
  eraseEffectDurationMs: number;
  carveDustIntervalMs: number;
  villagerGlanceRadiusM: number;
  villagerGlanceRatePerSec: number;
}

function defaultFeel(): FeelConfig {
  return {
    switches: {
      frameSafeCamera: true,
      easedPan: true,
      newestDirectionWins: true,
      streetViewGlide: true,
      forgivingHandles: true,
      refusalPulse: true,
      verbSounds: true,
      streakPitch: true,
      layeredEffects: true,
      patternInvalidGhost: true,
      dragTicks: true,
      streetFootsteps: true,
      menuFeel: true,
      mixDucking: true,
      villagerGlance: true,
    },
    cameraOrbitSmoothRatePerSec: 12,
    cameraZoomSmoothRatePerSec: 12,
    cameraResetDurationMs: 450,
    streetBlendMs: 260,
    panAccelSec: 0.08,
    panDecelSec: 0.055,
    panTurnMultiplier: 2.0,
    strollAccelSec: 0.09,
    strollDecelSec: 0.06,
    streetStepDistanceM: 0.95,
    streetBobAmplitudeM: 0.028,
    handlePickScale: 1.38,
    handleHoverScale: 1.2,
    handleHoverRatePerSec: 18,
    refusalPulseMs: 140,
    refusalPulseScale: 0.045,
    refusalCooldownMs: 90,
    verbMasterGain: 0.55,
    verbPitchJitterPct: 0.07,
    verbVolumeJitterPct: 0.08,
    streakResetMs: 1050,
    streakMaxSteps: 7,
    dragTickCooldownMs: 65,
    brushSoundCooldownMs: 110,
    verbMaxConcurrentVoices: 4,
    verbMinSpacingMs: 28,
    ambientDuckFactor: 0.74,
    ambientDuckHoldSec: 0.18,
    ambientDuckReleaseSec: 0.35,
    effectDurationMs: 550,
    eraseEffectDurationMs: 420,
    carveDustIntervalMs: 130,
    villagerGlanceRadiusM: 2.6,
    villagerGlanceRatePerSec: 4.5,
  };
}

export const FEEL: FeelConfig = defaultFeel();

export function resetFeel() {
  const fresh = defaultFeel();
  Object.assign(FEEL.switches, fresh.switches);
  const { switches: _, ...nums } = fresh;
  Object.assign(FEEL, nums);
}

export function reducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Frame-rate-independent exponential smoothing factor in [0, 1]. Identical at 30, 60 and 144 fps. */
export function expBlend(ratePerSec: number, dtSec: number): number {
  if (dtSec <= 0 || ratePerSec <= 0) return 0;
  return 1 - Math.exp(-ratePerSec * dtSec);
}

/**
 * Tracks held directional keys in press order so opposite keys obey "newest direction wins"
 * instead of cancelling to zero. Releasing the newer key falls back immediately to the older one.
 */
export class DirectionStack {
  private order: string[] = [];

  press(code: string) {
    const i = this.order.indexOf(code);
    if (i >= 0) this.order.splice(i, 1);
    this.order.push(code);
  }

  release(code: string) {
    const i = this.order.indexOf(code);
    if (i >= 0) this.order.splice(i, 1);
  }

  clear() {
    this.order.length = 0;
  }

  get size() { return this.order.length; }
  has(code: string) { return this.order.includes(code); }

  /** Resolve a -1 / 0 / +1 axis from sets of negative and positive key codes. */
  axis(neg: readonly string[], pos: readonly string[], newestWins: boolean): number {
    let negIdx = -1, posIdx = -1;
    for (const c of neg) negIdx = Math.max(negIdx, this.order.indexOf(c));
    for (const c of pos) posIdx = Math.max(posIdx, this.order.indexOf(c));
    if (negIdx < 0 && posIdx < 0) return 0;
    if (negIdx < 0) return 1;
    if (posIdx < 0) return -1;
    if (!newestWins) return 0;
    return posIdx > negIdx ? 1 : -1;
  }
}

/**
 * Quick-start, quicker-stop velocity step in normalized [-1, 1] space.
 * Uses seconds (not frames) so 30, 60 and 144 fps reach full speed and stop in the same real time.
 */
export function stepVelocity(
  current: number,
  target: number,
  dtSec: number,
  accelSec: number,
  decelSec: number,
  turnMultiplier = 2,
): number {
  if (dtSec <= 0) return current;
  const diff = target - current;
  if (Math.abs(diff) < 1e-6) return target;
  const reversing = target !== 0 && current !== 0 && Math.sign(target) !== Math.sign(current);
  const accelerating = Math.abs(target) > Math.abs(current) && !reversing;
  const rate = reversing
    ? turnMultiplier / Math.max(1e-4, accelSec)
    : accelerating
      ? 1 / Math.max(1e-4, accelSec)
      : 1 / Math.max(1e-4, decelSec);
  const step = rate * dtSec;
  return Math.abs(diff) <= step ? target : current + Math.sign(diff) * step;
}

/** Tracks quick consecutive placements for gently rising pentatonic pitch steps. */
export class StreakClock {
  private lastMs = -Infinity;
  private step = -1;

  hit(nowMs: number, resetMs = FEEL.streakResetMs, maxSteps = FEEL.streakMaxSteps): number {
    if (nowMs - this.lastMs <= resetMs && this.step >= 0) {
      this.step = Math.min(maxSteps, this.step + 1);
    } else {
      this.step = 0;
    }
    this.lastMs = nowMs;
    return this.step;
  }

  reset() {
    this.lastMs = -Infinity;
    this.step = -1;
  }
}

/** Short rate-limited visual/audio refusal pulse so invalid clicks never feel eaten. */
export class RefusalPulse {
  private startedMs = -Infinity;
  private durationMs = 0;

  trigger(nowMs: number, durationMs = FEEL.refusalPulseMs, cooldownMs = FEEL.refusalCooldownMs): boolean {
    if (nowMs - this.startedMs < cooldownMs) return false;
    this.startedMs = nowMs;
    this.durationMs = durationMs;
    return true;
  }

  /** Normalized pulse strength in [0, 1] with fast-out decay. */
  amount(nowMs: number): number {
    const age = nowMs - this.startedMs;
    if (age < 0 || age >= this.durationMs || this.durationMs <= 0) return 0;
    const t = age / this.durationMs;
    return (1 - t) * (1 - t);
  }

  clear() {
    this.startedMs = -Infinity;
    this.durationMs = 0;
  }
}

/** Caps overlapping verb sounds and enforces a minimum spacing per verb so rapid edits stay crisp. */
export class VoiceLimiter {
  private ends: number[] = [];
  private lastByVerb = new Map<string, number>();

  allow(
    verb: string,
    nowMs: number,
    minSpacingMs = FEEL.verbMinSpacingMs,
    maxConcurrent = FEEL.verbMaxConcurrentVoices,
    voiceDurationMs = 120,
  ): boolean {
    for (let i = this.ends.length - 1; i >= 0; i--) {
      if (this.ends[i] <= nowMs) this.ends.splice(i, 1);
    }
    const last = this.lastByVerb.get(verb) ?? -Infinity;
    if (nowMs - last < minSpacingMs) return false;
    if (this.ends.length >= maxConcurrent) return false;
    this.lastByVerb.set(verb, nowMs);
    this.ends.push(nowMs + voiceDurationMs);
    return true;
  }

  reset() {
    this.ends.length = 0;
    this.lastByVerb.clear();
  }
}

/** Accumulates walked distance in metres for surface-matched footsteps and gentle eye bob. */
export class StrideTracker {
  phase = 0;
  private accumM = 0;

  /** Returns true on frames where a footstep lands. */
  advance(distM: number, stepDistM = FEEL.streetStepDistanceM): boolean {
    if (distM <= 0 || stepDistM <= 1e-4) return false;
    this.accumM += distM;
    this.phase += distM / stepDistM;
    if (this.accumM >= stepDistM) {
      this.accumM %= stepDistM;
      return true;
    }
    return false;
  }

  reset() {
    this.phase = 0;
    this.accumM = 0;
  }
}
