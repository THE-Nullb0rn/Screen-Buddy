import { INACTIVITY_SLEEP_AFTER_MS } from '../../main/inactivityConfig.js'

/**
 * Pure decision helpers and state machines for Shih Tzu (dog) companion behaviors:
 * - Speed constants tuned to dog-sprite/anims/anims.json (55-60 px/cycle)
 * - Occasional cursor visit state machine: COOLDOWN -> APPROACH -> ARRIVE -> LINGER -> COOLDOWN
 * - Zoomies (periodic floor sprint + pant)
 * - Head-tilt & play-bow cooldown gating
 */

// ── Dog Speed Constants (tunable) ────────────────────────────────────────────
// Walk strip: 6 frames @ 9 fps -> 0.6667 s/cycle. 85 * (6/9) = 56.67 px/cycle.
export const DOG_WALK_SPEED_PX_S = 85
export const DOG_WALK_PX_PER_CYCLE = 56.67

// Trot strip: 6 frames @ 11 fps -> 0.5455 s/cycle. 107 * (6/11) = 58.36 px/cycle.
export const DOG_TROT_SPEED_PX_S = 107
export const DOG_TROT_PX_PER_CYCLE = 58.36

// Run strip: 6 frames @ 13 fps -> 0.4615 s/cycle. 130 * (6/13) = 60.0 px/cycle.
export const DOG_RUN_SPEED_PX_S = 130
export const DOG_RUN_PX_PER_CYCLE = 60

// ── Follow-Cursor Visit Constants ────────────────────────────────────────────
export const FOLLOW_START_MIN_DIST_PX = 400
export const FOLLOW_RUN_DIST_PX = 700
export const HEEL_TRIGGER_DISTANCE_PX = 150
export const HEEL_STOP_OFFSET_PX = 120
export const FOLLOW_CURSOR_RECENT_MS = 4000
export const FOLLOW_APPROACH_GIVEUP_MS = 25000
export const FOLLOW_MAX_RETARGETS = 2
export const FOLLOW_RETARGET_MIN_SHIFT_PX = 180
export const FOLLOW_LINGER_MIN_MS = 8000
export const FOLLOW_LINGER_MAX_MS = 15000
export const FOLLOW_HEADTILT_COOLDOWN_MS = 8000
export const FOLLOW_INITIAL_COOLDOWN_MIN_MS = 30000
export const FOLLOW_INITIAL_COOLDOWN_MAX_MS = 90000

// ── Follow-Cursor Live Tracking & Opposite-Side Flip Constants ───────────────
export const FOLLOW_REVERSE_CHANCE = 0.6 // probability dog turns around to keep following on opposite side
export const FOLLOW_FLIP_MIN_DIST_PX = 120 // min cursor distance on opposite side before rolling
export const FOLLOW_FLIP_COOLDOWN_MS = 1500 // min ms between opposite-side flip rolls
export const FOLLOW_RETARGET_THROTTLE_MS = 100 // throttle live same-side cursor tracking updates
export const CURSOR_RUN_MAX_MS = 20000 // safety cap so a continuously moving cursor cannot chase forever
export const CURSOR_SAMPLE_INTERVAL_MS = 100 // 10 Hz cursor sample interval during active cursor-directed runs

/**
 * Pure decision helper when the cursor crosses to the opposite side of a running dog.
 * Returns 'follow', 'stop', or 'ignore'.
 */
export function decideCursorFlip({
  dogCenterX,
  cursorX,
  runDirection = 1,
  now = Date.now(),
  lastRollAt = 0,
  rng = Math.random,
  onRoll = null,
} = {}) {
  if (!Number.isFinite(dogCenterX) || !Number.isFinite(cursorX)) return 'ignore'
  const dirSign = runDirection === 'left' ? -1 : (runDirection === 'right' ? 1 : (runDirection >= 0 ? 1 : -1))
  const delta = cursorX - dogCenterX
  if (delta === 0 || Math.sign(delta) === dirSign) return 'ignore'
  if (Math.abs(delta) < FOLLOW_FLIP_MIN_DIST_PX) return 'ignore'
  if (now - lastRollAt < FOLLOW_FLIP_COOLDOWN_MS) return 'ignore'

  const roll = typeof rng === 'function' ? rng() : Math.random()
  const outcome = roll < FOLLOW_REVERSE_CHANCE ? 'follow' : 'stop'
  onRoll?.({ roll, chance: FOLLOW_REVERSE_CHANCE, outcome })
  return outcome
}

export const FOLLOW_FREQUENCY_RANGES = {
  often: [45 * 1000, 90 * 1000],
  sometimes: [3 * 60 * 1000, 6 * 60 * 1000],
  rarely: [10 * 60 * 1000, 15 * 60 * 1000],
}

export const HEEL_SITWAG_DELAY_MS = 5000
export const ZOOMIES_MIN_INTERVAL_MS = 4 * 60 * 1000
export const ZOOMIES_MAX_INTERVAL_MS = 10 * 60 * 1000
export const ZOOMIES_DEV_MIN_INTERVAL_MS = 20 * 1000
export const ZOOMIES_DEV_MAX_INTERVAL_MS = 40 * 1000
export const ZOOMIES_MIN_DISTANCE_PX = 300
export const ZOOMIES_MAX_DISTANCE_PX = 900
export const ZOOMIES_SPEED_MULTIPLIER = 2.2
export const ZOOMIES_MIN_DURATION_MS = 3000
export const ZOOMIES_MAX_DURATION_MS = 6000
export const ZOOMIES_PANT_DURATION_MS = 4000
export const ZOOMIES_WAKE_CHANCE = 0.3
export const ZOOMIES_WAKE_DELAY_MIN_MS = 5000
export const ZOOMIES_WAKE_DELAY_MAX_MS = 15000
export const DOG_REACTION_COOLDOWN_MS = 20000

function randBetween(min, max, rand = Math.random) {
  return min + rand() * (max - min)
}

export function getFollowCooldownMs({
  frequency = 'sometimes',
  isInitial = false,
  developerMode = false,
  rand = Math.random,
} = {}) {
  const [minMs, maxMs] = isInitial
    ? [FOLLOW_INITIAL_COOLDOWN_MIN_MS, FOLLOW_INITIAL_COOLDOWN_MAX_MS]
    : (FOLLOW_FREQUENCY_RANGES[frequency] || FOLLOW_FREQUENCY_RANGES.sometimes)
  const raw = Math.round(randBetween(minMs, maxMs, rand))
  return developerMode ? Math.max(1000, Math.round(raw / 10)) : raw
}

/**
 * Pure state machine for occasional dog cursor visits:
 * COOLDOWN -> APPROACH -> ARRIVE -> LINGER -> COOLDOWN
 */
export function createFollowStateMachine({
  frequency = 'sometimes',
  developerMode = false,
  nowMs = 0,
  rand = Math.random,
} = {}) {
  let state = {
    phase: 'COOLDOWN',
    frequency,
    developerMode: Boolean(developerMode),
    cooldownUntilMs: nowMs + getFollowCooldownMs({ frequency, isInitial: true, developerMode, rand }),
    approachStartedAtMs: 0,
    targetX: null,
    retargets: 0,
    arrivedAtMs: 0,
    lingerDurationMs: 0,
    lastHeadTiltAtMs: 0,
    lastFlipRollAtMs: -Infinity,
    lastRetargetAtMs: 0,
  }

  function getState() {
    return { ...state }
  }

  function setConfig({ frequency: nextFreq, developerMode: nextDev, nowMs: curNow = Date.now(), rand: r = Math.random } = {}) {
    if (nextFreq && FOLLOW_FREQUENCY_RANGES[nextFreq]) {
      state.frequency = nextFreq
    }
    if (typeof nextDev === 'boolean') {
      state.developerMode = nextDev
    }
    if (state.phase === 'COOLDOWN') {
      const remaining = state.cooldownUntilMs - curNow
      const maxAllowed = getFollowCooldownMs({
        frequency: state.frequency,
        isInitial: false,
        developerMode: state.developerMode,
        rand: () => 1,
      })
      if (remaining > maxAllowed) {
        state.cooldownUntilMs = curNow + getFollowCooldownMs({
          frequency: state.frequency,
          isInitial: false,
          developerMode: state.developerMode,
          rand: r,
        })
      }
    }
  }

  function enterCooldown(curNow, r = rand) {
    state.phase = 'COOLDOWN'
    state.targetX = null
    state.retargets = 0
    state.approachStartedAtMs = 0
    state.lastRetargetAtMs = 0
    state.cooldownUntilMs = curNow + getFollowCooldownMs({
      frequency: state.frequency,
      isInitial: false,
      developerMode: state.developerMode,
      rand: r,
    })
  }

  function computeStopTarget(cursorX, dogX, minX, maxX) {
    const raw = cursorX > dogX ? cursorX - HEEL_STOP_OFFSET_PX : cursorX + HEEL_STOP_OFFSET_PX
    return Math.round(Math.max(minX, Math.min(maxX, raw)))
  }

  function step({
    nowMs: curNow,
    enabled = true,
    capability = true,
    cursorX,
    dogX,
    minX = 80,
    maxX = 1840,
    lastCursorMoveAtMs = curNow,
    cursorMovedSignificantly = false,
    isMoving = false,
    isAsleep = false,
    isStayPut = false,
    isReminder = false,
    isChatOpen = false,
    isDragging = false,
    isFalling = false,
    isPaused = false,
    isTyping = false,
    rand: stepRand = rand,
  } = {}) {
    const blocked =
      !enabled ||
      !capability ||
      isAsleep ||
      isStayPut ||
      isReminder ||
      isChatOpen ||
      isDragging ||
      isFalling ||
      isPaused ||
      isTyping

    if (state.phase === 'COOLDOWN') {
      if (blocked || !Number.isFinite(cursorX) || !Number.isFinite(dogX)) {
        return { action: 'none', phase: state.phase }
      }
      if (curNow < state.cooldownUntilMs) {
        return { action: 'none', phase: state.phase }
      }
      const dist = Math.abs(cursorX - dogX)
      if (dist < FOLLOW_START_MIN_DIST_PX) {
        return { action: 'none', phase: state.phase }
      }
      if (curNow - lastCursorMoveAtMs > FOLLOW_CURSOR_RECENT_MS) {
        return { action: 'none', phase: state.phase }
      }

      const targetX = computeStopTarget(cursorX, dogX, minX, maxX)
      if (Math.abs(targetX - dogX) < 10) {
        return { action: 'none', phase: state.phase }
      }

      const anim = dist > FOLLOW_RUN_DIST_PX ? 'run' : 'walk'
      state.phase = 'APPROACH'
      state.approachStartedAtMs = curNow
      state.lastRetargetAtMs = curNow
      state.targetX = targetX
      state.retargets = 0
      return {
        action: 'move',
        phase: state.phase,
        anim,
        targetX,
        flipped: targetX < dogX,
      }
    }

    if (state.phase === 'APPROACH') {
      if (blocked) {
        enterCooldown(curNow, stepRand)
        return { action: 'abort', phase: state.phase }
      }

      if (curNow - state.approachStartedAtMs >= FOLLOW_APPROACH_GIVEUP_MS) {
        enterCooldown(curNow, stepRand)
        return { action: 'give_up', phase: state.phase }
      }

      if (!isMoving && Number.isFinite(dogX) && state.targetX !== null && Math.abs(dogX - state.targetX) <= 10) {
        state.phase = 'ARRIVE'
        state.arrivedAtMs = curNow
        state.lingerDurationMs = Math.round(randBetween(FOLLOW_LINGER_MIN_MS, FOLLOW_LINGER_MAX_MS, stepRand))
        state.lastHeadTiltAtMs = 0
        return { action: 'arrive', phase: state.phase, anim: 'sitwag' }
      }

      if (Number.isFinite(cursorX) && Number.isFinite(dogX) && state.targetX !== null) {
        const nextTarget = computeStopTarget(cursorX, dogX, minX, maxX)
        const runDirection = state.targetX >= dogX ? 1 : -1
        let rollInfo = null
        const flipOutcome = decideCursorFlip({
          dogCenterX: dogX,
          cursorX,
          runDirection,
          now: curNow,
          lastRollAt: state.lastFlipRollAtMs,
          rng: stepRand,
          onRoll: (info) => { rollInfo = info },
        })
        if (flipOutcome === 'follow') {
          state.lastFlipRollAtMs = curNow
          state.lastRetargetAtMs = curNow
          state.targetX = nextTarget
          const dist = Math.abs(cursorX - dogX)
          return {
            action: 'retarget',
            phase: state.phase,
            anim: dist > FOLLOW_RUN_DIST_PX ? 'run' : 'trot',
            targetX: nextTarget,
            flipped: nextTarget < dogX,
            flipOutcome: 'follow',
            roll: rollInfo?.roll ?? null,
          }
        }
        if (flipOutcome === 'stop') {
          state.lastFlipRollAtMs = curNow
          enterCooldown(curNow, stepRand)
          return {
            action: 'stop_decel',
            phase: state.phase,
            flipOutcome: 'stop',
            roll: rollInfo?.roll ?? null,
          }
        }

        // Same-side live cursor tracking (throttled, no tween restart)
        if (
          curNow - state.lastRetargetAtMs >= FOLLOW_RETARGET_THROTTLE_MS &&
          Math.abs(nextTarget - state.targetX) >= 12
        ) {
          state.lastRetargetAtMs = curNow
          state.targetX = nextTarget
          return {
            action: 'retarget_live',
            phase: state.phase,
            targetX: nextTarget,
            flipped: nextTarget < dogX,
          }
        }
      }

      return { action: 'none', phase: state.phase }
    }

    if (state.phase === 'ARRIVE' || state.phase === 'LINGER') {
      if (blocked) {
        enterCooldown(curNow, stepRand)
        return { action: 'abort', phase: state.phase }
      }

      state.phase = 'LINGER'
      if (curNow - state.arrivedAtMs >= state.lingerDurationMs) {
        enterCooldown(curNow, stepRand)
        return { action: 'end_linger', phase: state.phase }
      }

      if (cursorMovedSignificantly && curNow - state.lastHeadTiltAtMs >= FOLLOW_HEADTILT_COOLDOWN_MS) {
        state.lastHeadTiltAtMs = curNow
        return { action: 'headtilt', phase: state.phase }
      }

      return { action: 'none', phase: state.phase }
    }

    return { action: 'none', phase: state.phase }
  }

  return {
    getState,
    setConfig,
    step,
  }
}

/**
 * Choose animation from actual ground speed so she never slides while standing
 * or walks in place when stopped.
 */
export function chooseMovementAnimForSpeed(speedPxPerSec, moveAnim = 'walk', stoppedAnim = 'idle') {
  if (!Number.isFinite(speedPxPerSec) || speedPxPerSec <= 0.5) {
    return stoppedAnim
  }
  return moveAnim === 'run' ? 'run' : 'walk'
}

/**
 * Legacy single-shot heel check kept for compatibility.
 */
export function evaluateHeelFollow({
  enabled = true,
  capability = false,
  cursorX,
  dogX,
  minX = -Infinity,
  maxX = Infinity,
  isAwake = true,
  isIdle = true,
  isBlocked = false,
  triggerDistance = HEEL_TRIGGER_DISTANCE_PX,
  stopOffset = HEEL_STOP_OFFSET_PX,
} = {}) {
  if (!enabled || !capability || !isAwake || !isIdle || isBlocked) {
    return { shouldFollow: false, targetX: null, flipped: false }
  }
  if (!Number.isFinite(cursorX) || !Number.isFinite(dogX)) {
    return { shouldFollow: false, targetX: null, flipped: false }
  }

  const dx = cursorX - dogX
  if (Math.abs(dx) <= triggerDistance) {
    return { shouldFollow: false, targetX: null, flipped: false }
  }

  const rawTargetX = dx > 0 ? cursorX - stopOffset : cursorX + stopOffset
  const clampedTargetX = Math.round(Math.max(minX, Math.min(maxX, rawTargetX)))
  if (Math.abs(clampedTargetX - dogX) < 10) {
    return { shouldFollow: false, targetX: null, flipped: false }
  }

  return {
    shouldFollow: true,
    targetX: clampedTargetX,
    flipped: clampedTargetX < dogX,
  }
}

export function shouldTriggerHeelHeadTilt({
  enabled = true,
  capability = false,
  isSeatedAfterHeel = false,
  cursorMoved = false,
  isAwake = true,
  isIdle = true,
  isBlocked = false,
  lastHeadTiltAt = 0,
  nowMs = Date.now(),
  cooldownMs = FOLLOW_HEADTILT_COOLDOWN_MS,
} = {}) {
  if (!enabled || !capability || !isSeatedAfterHeel || !cursorMoved) return false
  if (!isAwake || !isIdle || isBlocked) return false
  return nowMs - lastHeadTiltAt >= cooldownMs
}

export function canRunZoomies({
  enabled = true,
  capability = false,
  isAwake = true,
  isIdle = true,
  isTyping = false,
  isMusicPlaying = false,
  chatOpen = false,
  hasActiveCard = false,
  isTreatment = false,
  isStayPut = false,
  isPaused = false,
  isLocked = false,
  isDragging = false,
  isFalling = false,
} = {}) {
  if (!enabled || !capability) return false
  if (!isAwake || !isIdle) return false
  if (
    isTyping ||
    isMusicPlaying ||
    chatOpen ||
    hasActiveCard ||
    isTreatment ||
    isStayPut ||
    isPaused ||
    isLocked ||
    isDragging ||
    isFalling
  ) {
    return false
  }
  return true
}

/**
 * Compute next zoomies schedule interval (4 to 10 minutes, or 20 to 40s in developerMode).
 */
export function nextZoomiesDelayMs(rand = Math.random, developerMode = false) {
  if (developerMode) {
    return Math.round(
      ZOOMIES_DEV_MIN_INTERVAL_MS + rand() * (ZOOMIES_DEV_MAX_INTERVAL_MS - ZOOMIES_DEV_MIN_INTERVAL_MS)
    )
  }
  return Math.round(
    ZOOMIES_MIN_INTERVAL_MS + rand() * (ZOOMIES_MAX_INTERVAL_MS - ZOOMIES_MIN_INTERVAL_MS)
  )
}

export function planZoomiesRun({
  dogX = 500,
  minX = 80,
  maxX = 1840,
  walkSpeedPxPerSec = DOG_WALK_SPEED_PX_S,
  developerMode = false,
  rand = Math.random,
} = {}) {
  const distance =
    ZOOMIES_MIN_DISTANCE_PX + rand() * (ZOOMIES_MAX_DISTANCE_PX - ZOOMIES_MIN_DISTANCE_PX)
  const durationMs = Math.round(
    ZOOMIES_MIN_DURATION_MS + rand() * (ZOOMIES_MAX_DURATION_MS - ZOOMIES_MIN_DURATION_MS)
  )
  const speedPxPerSec = Math.max(DOG_RUN_SPEED_PX_S, walkSpeedPxPerSec * ZOOMIES_SPEED_MULTIPLIER)

  const roomLeft = Math.max(0, dogX - minX)
  const roomRight = Math.max(0, maxX - dogX)
  let goRight
  if (roomRight >= distance && roomLeft >= distance) {
    goRight = rand() >= 0.5
  } else {
    goRight = roomRight >= roomLeft
  }

  const rawTargetX = goRight ? dogX + distance : dogX - distance
  const targetX = Math.round(Math.max(minX, Math.min(maxX, rawTargetX)))

  return {
    targetX,
    flipped: targetX < dogX,
    speedPxPerSec,
    durationMs,
    pantDurationMs: ZOOMIES_PANT_DURATION_MS,
    nextIntervalMs: nextZoomiesDelayMs(rand, developerMode),
  }
}

export function evaluateDogReactionCooldown({
  lastReactionAt = 0,
  nowMs = Date.now(),
  cooldownMs = DOG_REACTION_COOLDOWN_MS,
} = {}) {
  return nowMs - lastReactionAt >= cooldownMs
}

export { INACTIVITY_SLEEP_AFTER_MS }
export const SLEEP_FREEZE_MIN_MS = 1500

export function getInactivitySleepAfterMs() {
  return INACTIVITY_SLEEP_AFTER_MS
}

export function getSleepFreezeDelayMs(cycleMs = 0) {
  return Math.max(SLEEP_FREEZE_MIN_MS, Math.round(cycleMs || 0))
}

export function computeEffectiveIdlePaused({
  rawIdlePaused = false,
  isReminder = false,
  hungerActive = false,
  thirstActive = false,
  pomodoroCelebrating = false,
  dragging = false,
  isCareActive = false,
  pose = 'idle',
  sleepFreezeReady = false,
} = {}) {
  const base = Boolean(
    rawIdlePaused &&
    !isReminder &&
    !hungerActive &&
    !thirstActive &&
    !pomodoroCelebrating &&
    !dragging &&
    !isCareActive
  )
  if (!base) return false
  return pose === 'sleep' && Boolean(sleepFreezeReady)
}

export function evaluateInactivitySleep({
  idleForMs = 0,
  rawIdlePaused = false,
  pose = 'idle',
  isWakingUp = false,
  dragging = false,
  falling = false,
  isCareActive = false,
  isReminder = false,
  mediaPlaying = false,
  chatOpen = false,
  isMoving = false,
  paused = false,
  animTestActive = false,
  hungerActive = false,
  thirstActive = false,
  pomodoroCelebrating = false,
} = {}) {
  const sleepAfterMs = getInactivitySleepAfterMs()
  if (
    pose === 'sleep' ||
    isWakingUp ||
    dragging ||
    falling ||
    isCareActive ||
    isReminder ||
    mediaPlaying ||
    chatOpen ||
    isMoving ||
    paused ||
    animTestActive ||
    hungerActive ||
    thirstActive ||
    pomodoroCelebrating
  ) {
    return { shouldSleep: false, sleepAfterMs, reason: 'blocked' }
  }
  if (rawIdlePaused || idleForMs >= sleepAfterMs) {
    return {
      shouldSleep: true,
      sleepAfterMs,
      reason: rawIdlePaused ? 'system_idle' : 'inactivity_timeout',
    }
  }
  return { shouldSleep: false, sleepAfterMs, reason: 'waiting' }
}

export function normalizeActivityReason(rawReason = '') {
  if (rawReason === 'typing' || rawReason === 'typing_event') return 'typing'
  if (rawReason === 'mouse' || rawReason === 'cursor_moved') return 'mouse'
  if (
    rawReason === 'key_raw' ||
    rawReason === 'mouse_button' ||
    rawReason === 'mouse_wheel' ||
    rawReason === 'hypr_activewindow' ||
    rawReason === 'hypr_workspace' ||
    rawReason === 'drag' ||
    rawReason === 'media' ||
    rawReason === 'timeout'
  ) {
    return rawReason
  }
  return 'click'
}

export function shouldWakeOnActivity({
  pose = 'idle',
  reason = 'click',
  distancePx = 0,
  minMousePx = 15,
} = {}) {
  if (pose !== 'sleep') return false
  if (reason === 'mouse' && distancePx > 0 && distancePx <= minMousePx) return false
  return true
}

export function formatIdleLog({
  companionId = 'cat',
  state = 'awake',
  reason = 'timeout',
  afterMs = 0,
  frozenOn = null,
} = {}) {
  const base = `[idle] companion=${companionId} state=${state} reason=${reason} after_ms=${Math.max(0, Math.round(afterMs))}`
  return frozenOn ? `${base} frozen_on=${frozenOn}` : base
}

// ── Smooth Run <-> Trot <-> Walk Speed Ramp & Hysteresis ─────────────────────
export const SPEED_RAMP_DURATION_MS = 500 // 400-600 ms smooth transition (non-trot)
export const SPEED_RAMP_TROT_DURATION_MS = 700 // ~700 ms when ramp crosses trot
export const SPEED_CLASS_HYSTERESIS_MS = 1200 // min 1.2s between speed-class ramp starts
export const SPEED_RAMP_MIDPOINT_PX_S = 105 // midpoint when trot is absent (cat)
export const SPEED_RAMP_TROT_HIGH_PX_S = 117 // run <-> trot boundary
export const SPEED_RAMP_TROT_LOW_PX_S = 96 // trot <-> walk boundary
export const ARRIVAL_STEPDOWN_MIN_DIST_PX = 120

export function selectRampAnim(
  speedPxPerSec,
  {
    supportsTrot = false,
    midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
    trotHighPxS = SPEED_RAMP_TROT_HIGH_PX_S,
    trotLowPxS = SPEED_RAMP_TROT_LOW_PX_S,
  } = {}
) {
  if (!supportsTrot) {
    return speedPxPerSec >= midpointPxS ? 'run' : 'walk'
  }
  if (speedPxPerSec >= trotHighPxS) return 'run'
  if (speedPxPerSec >= trotLowPxS) return 'trot'
  return 'walk'
}

export function getSpeedRampDurationMs(startSpeed, targetSpeed, supportsTrot = false) {
  if (!supportsTrot) return SPEED_RAMP_DURATION_MS
  const crossesTrot =
    (startSpeed >= SPEED_RAMP_TROT_HIGH_PX_S && targetSpeed < SPEED_RAMP_TROT_LOW_PX_S) ||
    (startSpeed < SPEED_RAMP_TROT_LOW_PX_S && targetSpeed >= SPEED_RAMP_TROT_HIGH_PX_S)
  return crossesTrot ? SPEED_RAMP_TROT_DURATION_MS : SPEED_RAMP_DURATION_MS
}

export function evaluateSpeedRampStep({
  startSpeed = DOG_WALK_SPEED_PX_S,
  targetSpeed = DOG_WALK_SPEED_PX_S,
  elapsedMs = 0,
  durationMs,
  supportsTrot = false,
  midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
  trotHighPxS = SPEED_RAMP_TROT_HIGH_PX_S,
  trotLowPxS = SPEED_RAMP_TROT_LOW_PX_S,
} = {}) {
  const effectiveDurationMs = Number.isFinite(durationMs)
    ? durationMs
    : getSpeedRampDurationMs(startSpeed, targetSpeed, supportsTrot)
  const t = effectiveDurationMs > 0 ? Math.max(0, Math.min(1, elapsedMs / effectiveDurationMs)) : 1
  const eased = t * t * (3 - 2 * t)
  const speedPxPerSec = Math.max(0, startSpeed + (targetSpeed - startSpeed) * eased)
  const anim = selectRampAnim(speedPxPerSec, { supportsTrot, midpointPxS, trotHighPxS, trotLowPxS })
  return { speedPxPerSec, anim, ramping: t < 1, durationMs: effectiveDurationMs }
}

/**
 * Pure position + speed integrator for ramped movement segments (e.g. retargeting run <-> trot <-> walk).
 * Starts at exact startSpeed & currentX with zero discontinuity, ramps via smoothstep over
 * rampDurationMs, switches animation at thresholds, eases out near targetX, and never overshoots.
 */
export function stepRampedMovement({
  currentX = 0,
  targetX = 0,
  startSpeed = DOG_WALK_SPEED_PX_S,
  targetSpeed = DOG_WALK_SPEED_PX_S,
  elapsedMs = 0,
  dtMs = 16,
  rampDurationMs,
  decelWindowMs = 300,
  supportsTrot = false,
  enableArrivalStepDown = false,
  midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
  trotHighPxS = SPEED_RAMP_TROT_HIGH_PX_S,
  trotLowPxS = SPEED_RAMP_TROT_LOW_PX_S,
} = {}) {
  const rem = Math.abs(targetX - currentX)
  if (rem <= 0.5) {
    return {
      newX: targetX,
      speedPxPerSec: 0,
      anim: selectRampAnim(targetSpeed, { supportsTrot, midpointPxS, trotHighPxS, trotLowPxS }),
      ramping: false,
      arrived: true,
    }
  }

  const dir = targetX >= currentX ? 1 : -1
  const ramp = evaluateSpeedRampStep({
    startSpeed,
    targetSpeed,
    elapsedMs,
    durationMs: rampDurationMs,
    supportsTrot,
    midpointPxS,
    trotHighPxS,
    trotLowPxS,
  })

  const baseDecelDist = 0.5 * DOG_WALK_SPEED_PX_S * (decelWindowMs / 1000)
  let desiredSpeed = ramp.speedPxPerSec
  let anim = ramp.anim

  // When running with enough distance (> ~120px total), step down run -> trot -> walk into arrival.
  if (supportsTrot && enableArrivalStepDown && targetSpeed >= trotHighPxS && rem <= ARRIVAL_STEPDOWN_MIN_DIST_PX) {
    const tRem = Math.max(0, Math.min(1, (rem - baseDecelDist) / Math.max(1, ARRIVAL_STEPDOWN_MIN_DIST_PX - baseDecelDist)))
    const easedRem = tRem * tRem * (3 - 2 * tRem)
    const arrivalCap = DOG_WALK_SPEED_PX_S + (targetSpeed - DOG_WALK_SPEED_PX_S) * easedRem
    desiredSpeed = Math.min(desiredSpeed, arrivalCap)
    anim = rem <= baseDecelDist
      ? 'walk'
      : selectRampAnim(desiredSpeed, { supportsTrot, midpointPxS, trotHighPxS, trotLowPxS })
  }

  const decelDist = 0.5 * desiredSpeed * (decelWindowMs / 1000)
  const effectiveSpeed = rem <= decelDist && decelDist > 0
    ? Math.max(15, desiredSpeed * Math.sqrt(rem / decelDist))
    : desiredSpeed

  const stepDist = Math.min(rem, effectiveSpeed * (Math.max(0, dtMs) / 1000))
  const newX = currentX + dir * stepDist
  const arrived = Math.abs(targetX - newX) <= 0.5

  return {
    newX: arrived ? targetX : newX,
    speedPxPerSec: arrived ? 0 : effectiveSpeed,
    anim,
    ramping: ramp.ramping,
    arrived,
  }
}

export function createSpeedRampController({
  initialSpeed = DOG_WALK_SPEED_PX_S,
  initialAnim = 'walk',
  rampDurationMs,
  hysteresisMs = SPEED_CLASS_HYSTERESIS_MS,
  supportsTrot = false,
  midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
  trotHighPxS = SPEED_RAMP_TROT_HIGH_PX_S,
  trotLowPxS = SPEED_RAMP_TROT_LOW_PX_S,
} = {}) {
  let currentSpeed = initialSpeed
  let startSpeed = initialSpeed
  let targetSpeed = initialSpeed
  let rampStartAtMs = 0
  let currentAnim = initialAnim
  let lastRampStartAtMs = -Infinity

  function setTarget({ targetSpeed: nextTarget, nowMs = Date.now() } = {}) {
    const clampedTarget = Math.max(0, nextTarget)
    // Enforce hysteresis from the START of a speed-class ramp, not between internal anim switches.
    if (clampedTarget !== targetSpeed && nowMs - lastRampStartAtMs < hysteresisMs) {
      return false
    }
    startSpeed = currentSpeed
    targetSpeed = clampedTarget
    rampStartAtMs = nowMs
    lastRampStartAtMs = nowMs
    return true
  }

  function step(nowMs = Date.now()) {
    const res = evaluateSpeedRampStep({
      startSpeed,
      targetSpeed,
      elapsedMs: Math.max(0, nowMs - rampStartAtMs),
      durationMs: rampDurationMs,
      supportsTrot,
      midpointPxS,
      trotHighPxS,
      trotLowPxS,
    })
    currentSpeed = res.speedPxPerSec
    currentAnim = res.anim
    return {
      speedPxPerSec: currentSpeed,
      anim: currentAnim,
      ramping: res.ramping,
    }
  }

  return {
    setTarget,
    step,
    getState: () => ({ currentSpeed, targetSpeed, currentAnim, lastRampStartAtMs }),
  }
}

// ── Weighted Dog Behaviour State Machine Config (tunable) ────────────────────
// Uses only real dog poses from dog-sprite/anims/anims.json:
// Moving (~40%): walk (mostly), trot (some), run (rare)
// Standing actions (~35%): sniff (headtilt pause), headtilt, stretch, playbow, bark
// Sitting/resting (~25%): sitwag (5-15 s, never two in a row), idle (<= 8 s)
export const DOG_BEHAVIOR_CONFIG = {
  maxConsecutiveSameState: 2,
  maxAwakeDwellMs: 15000,
  longWalkThresholdMs: 4200,
  states: {
    idle: {
      category: 'rest',
      anim: 'idle',
      dwellMs: [2000, 6500],
      minRoomPx: 0,
      cooldownMs: 2500,
      maxConsecutive: 1,
      transitions: { walk: 38, trot: 16, run: 5, sniff: 14, headtilt: 11, stretch: 7, playbow: 5, sitwag: 2, bark: 2 },
    },
    sitwag: {
      category: 'rest',
      anim: 'sitwag',
      dwellMs: [5000, 15000],
      minRoomPx: 0,
      cooldownMs: 12000,
      maxConsecutive: 1,
      transitions: { walk: 34, trot: 14, run: 4, sniff: 15, headtilt: 13, stretch: 9, playbow: 7, bark: 4 },
    },
    sniff: {
      category: 'action',
      anim: 'headtilt',
      dwellMs: [2000, 3600],
      minRoomPx: 0,
      cooldownMs: 3500,
      maxConsecutive: 1,
      transitions: { walk: 36, trot: 16, run: 5, headtilt: 13, stretch: 10, playbow: 8, sitwag: 5, idle: 5, bark: 2 },
    },
    headtilt: {
      category: 'action',
      anim: 'headtilt',
      dwellMs: [2200, 3900],
      minRoomPx: 0,
      cooldownMs: 4500,
      maxConsecutive: 1,
      transitions: { walk: 34, trot: 16, run: 5, sniff: 13, playbow: 12, stretch: 8, sitwag: 5, idle: 5, bark: 2 },
    },
    playbow: {
      category: 'action',
      anim: 'playbow',
      dwellMs: [2200, 3800],
      minRoomPx: 0,
      cooldownMs: 6500,
      maxConsecutive: 1,
      transitions: { trot: 30, walk: 28, run: 10, sniff: 10, headtilt: 8, bark: 6, sitwag: 4, idle: 4 },
    },
    stretch: {
      category: 'action',
      anim: 'stretch',
      dwellMs: [2400, 4200],
      minRoomPx: 0,
      cooldownMs: 7500,
      maxConsecutive: 1,
      transitions: { walk: 36, trot: 14, sniff: 14, headtilt: 12, playbow: 8, sitwag: 6, idle: 8, bark: 2 },
    },
    bark: {
      category: 'action',
      anim: 'bark',
      dwellMs: [1800, 3000],
      minRoomPx: 0,
      cooldownMs: 10000,
      maxConsecutive: 1,
      transitions: { walk: 30, trot: 20, sniff: 14, headtilt: 14, playbow: 8, sitwag: 6, idle: 8 },
    },
    walk: {
      category: 'move',
      anim: 'walk',
      speedPxS: DOG_WALK_SPEED_PX_S,
      dwellMs: [2800, 5800],
      minRoomPx: 50,
      cooldownMs: 0,
      maxConsecutive: 2,
      transitions: { sniff: 18, headtilt: 16, stretch: 11, playbow: 9, sitwag: 10, idle: 10, trot: 14, walk: 5, bark: 4, run: 3 },
    },
    trot: {
      category: 'move',
      anim: 'trot',
      speedPxS: DOG_TROT_SPEED_PX_S,
      dwellMs: [2400, 4600],
      minRoomPx: 110,
      cooldownMs: 3500,
      maxConsecutive: 1,
      transitions: { sniff: 18, headtilt: 16, walk: 20, playbow: 10, stretch: 8, sitwag: 12, idle: 8, run: 4, bark: 4 },
    },
    run: {
      category: 'move',
      anim: 'run',
      speedPxS: DOG_RUN_SPEED_PX_S,
      dwellMs: [1800, 3400],
      minRoomPx: 260,
      cooldownMs: 16000,
      maxConsecutive: 1,
      // Rest after a run
      transitions: { sitwag: 38, idle: 24, sniff: 14, headtilt: 14, stretch: 10 },
    },
    zoomies: {
      category: 'move',
      anim: 'run',
      speedPxS: DOG_RUN_SPEED_PX_S * ZOOMIES_SPEED_MULTIPLIER,
      dwellMs: [ZOOMIES_MIN_DURATION_MS, ZOOMIES_MAX_DURATION_MS],
      pantDurationMs: ZOOMIES_PANT_DURATION_MS,
      minRoomPx: ZOOMIES_MIN_DISTANCE_PX,
      cooldownMs: ZOOMIES_MIN_INTERVAL_MS,
      maxConsecutive: 1,
      // Pant counts as a sit: never sit right after it
      transitions: { walk: 30, trot: 16, sniff: 20, headtilt: 18, stretch: 10, bark: 6 },
    },
  },
}

/**
 * Pure weighted dog behaviour state machine.
 */
export function createDogBehaviorStateMachine({
  config = DOG_BEHAVIOR_CONFIG,
  nowMs = 0,
  initialState = 'idle',
  developerMode = false,
  rand: initRand = Math.random,
} = {}) {
  let currentState = config.states[initialState] ? initialState : 'idle'
  let consecutiveCount = 1
  let lastWalkDurationMs = 0
  let currentDevMode = Boolean(developerMode)
  let nextZoomiesAtMs = nowMs + nextZoomiesDelayMs(initRand, currentDevMode)
  let wakeZoomiePendingAtMs = null
  const lastEndedAt = new Map()

  function setDeveloperMode(devMode, { now = Date.now(), rand = Math.random } = {}) {
    const next = Boolean(devMode)
    if (next === currentDevMode) return
    currentDevMode = next
    const maxNext = now + nextZoomiesDelayMs(rand, currentDevMode)
    if (nextZoomiesAtMs > maxNext) {
      nextZoomiesAtMs = maxNext
    }
  }

  function scheduleWakeZoomie({ now = Date.now(), enabled = true, rand = Math.random } = {}) {
    if (!enabled) {
      wakeZoomiePendingAtMs = null
      return { scheduled: false }
    }
    if (rand() < ZOOMIES_WAKE_CHANCE) {
      const delayMs = Math.round(
        ZOOMIES_WAKE_DELAY_MIN_MS + rand() * (ZOOMIES_WAKE_DELAY_MAX_MS - ZOOMIES_WAKE_DELAY_MIN_MS)
      )
      wakeZoomiePendingAtMs = now + delayMs
      return { scheduled: true, delayMs, atMs: wakeZoomiePendingAtMs }
    }
    wakeZoomiePendingAtMs = null
    return { scheduled: false }
  }

  function recordZoomiesCompleted({ now = Date.now(), rand = Math.random } = {}) {
    // The 4 s pant counts as a sit: enter sitwag cooldown so no normal sit fires right after
    currentState = 'sitwag'
    consecutiveCount = 1
    lastWalkDurationMs = 0
    lastEndedAt.set('sitwag', now)
    lastEndedAt.set('zoomies', now)
    wakeZoomiePendingAtMs = null
    nextZoomiesAtMs = now + nextZoomiesDelayMs(rand, currentDevMode)
  }

  function cancelZoomies({ now = Date.now(), rand = Math.random } = {}) {
    wakeZoomiePendingAtMs = null
    nextZoomiesAtMs = now + nextZoomiesDelayMs(rand, currentDevMode)
    if (currentState === 'zoomies') {
      currentState = 'idle'
      consecutiveCount = 1
      lastEndedAt.set('zoomies', now)
    }
  }

  function pickNext({
    now = nowMs,
    dogX = 500,
    minX = 80,
    maxX = 1840,
    rand = Math.random,
    zoomiesAllowed = false,
    walkSpeedPxPerSec = DOG_WALK_SPEED_PX_S,
  } = {}) {
    const wakeDue = wakeZoomiePendingAtMs !== null && now >= wakeZoomiePendingAtMs
    const timerDue = now >= nextZoomiesAtMs
    if (zoomiesAllowed && (wakeDue || timerDue)) {
      const prevState = currentState
      const zoomiesReason = wakeDue ? 'wake' : 'interval'
      wakeZoomiePendingAtMs = null
      nextZoomiesAtMs = now + nextZoomiesDelayMs(rand, currentDevMode)
      currentState = 'zoomies'
      consecutiveCount = 1
      lastWalkDurationMs = 0
      const plan = planZoomiesRun({
        dogX,
        minX,
        maxX,
        walkSpeedPxPerSec,
        developerMode: currentDevMode,
        rand,
      })
      return {
        prevState,
        state: 'zoomies',
        category: 'move',
        anim: 'run',
        dwellMs: plan.durationMs,
        speedPxS: plan.speedPxPerSec,
        targetX: plan.targetX,
        dir: plan.flipped ? 'left' : 'right',
        pantDurationMs: plan.pantDurationMs,
        zoomiesReason,
        nextIntervalMs: plan.nextIntervalMs,
      }
    }

    const prevState = currentState
    const curCfg = config.states[currentState] || config.states.idle
    lastEndedAt.set(currentState, now)
    const roomLeft = Math.max(0, dogX - minX)
    const roomRight = Math.max(0, maxX - dogX)
    const maxRoom = Math.max(roomLeft, roomRight)
    const blockLongWalkRepeat =
      prevState === 'walk' && lastWalkDurationMs >= (config.longWalkThresholdMs || 4200)

    const entries = Object.entries(curCfg.transitions || {})
    const candidates = []
    let totalWeight = 0

    for (const [nextId, weight] of entries) {
      const nextCfg = config.states[nextId]
      if (!nextCfg || weight <= 0) continue
      const maxConsec = nextCfg.maxConsecutive ?? config.maxConsecutiveSameState ?? 2
      if (nextId === currentState && consecutiveCount >= maxConsec) {
        continue
      }
      if (nextId === 'walk' && blockLongWalkRepeat) {
        continue
      }
      if ((nextCfg.minRoomPx || 0) > maxRoom) continue
      const lastAt = lastEndedAt.get(nextId)
      if (nextId !== currentState && lastAt != null && (now - lastAt) < (nextCfg.cooldownMs || 0)) {
        continue
      }
      candidates.push({ id: nextId, cfg: nextCfg, weight })
      totalWeight += weight
    }

    let chosen = candidates[0] || { id: 'idle', cfg: config.states.idle }
    if (totalWeight > 0) {
      let r = rand() * totalWeight
      for (const c of candidates) {
        r -= c.weight
        if (r <= 0) {
          chosen = c
          break
        }
      }
    }

    if (chosen.id === currentState) {
      consecutiveCount += 1
    } else {
      currentState = chosen.id
      consecutiveCount = 1
    }

    const [minDwell, maxDwell] = chosen.cfg.dwellMs || [3000, 6000]
    const rawDwell = Math.round(minDwell + rand() * (maxDwell - minDwell))
    const dwellCap = chosen.id === 'idle' ? 8000 : (config.maxAwakeDwellMs || 15000)
    const dwellMs = Math.min(dwellCap, Math.max(500, rawDwell))
    if (chosen.id === 'walk') {
      lastWalkDurationMs = dwellMs
    } else {
      lastWalkDurationMs = 0
    }

    let targetX = dogX
    let dir = 'right'
    if (chosen.cfg.category === 'move') {
      const speed = chosen.cfg.speedPxS || DOG_WALK_SPEED_PX_S
      const desiredDist = Math.round(speed * (dwellMs / 1000))
      const preferRight = roomRight >= (chosen.cfg.minRoomPx || 50)
      const preferLeft = roomLeft >= (chosen.cfg.minRoomPx || 50)
      if (preferRight && preferLeft) {
        dir = rand() < 0.5 ? 'left' : 'right'
      } else if (preferRight) {
        dir = 'right'
      } else {
        dir = 'left'
      }
      const rawTarget = dir === 'left' ? dogX - desiredDist : dogX + desiredDist
      targetX = Math.round(Math.max(minX, Math.min(maxX, rawTarget)))
    }

    return {
      prevState,
      state: chosen.id,
      category: chosen.cfg.category,
      anim: chosen.cfg.anim,
      dwellMs,
      speedPxS: chosen.cfg.speedPxS || 0,
      targetX,
      dir,
    }
  }

  return {
    pickNext,
    setDeveloperMode,
    scheduleWakeZoomie,
    recordZoomiesCompleted,
    cancelZoomies,
    getZoomiesSchedule: () => ({ nextZoomiesAtMs, wakeZoomiePendingAtMs }),
    getState: () => ({ currentState, consecutiveCount, lastWalkDurationMs }),
  }
}

/**
 * Deterministic 60-minute awake simulation for reporting time shares, transitions/min,
 * and longest stretches across user profiles.
 */
export function simulateDogBehavior60Min({
  profile = 'idle_awake',
  seed = 0xD062026,
  totalMs = 60 * 60 * 1000,
} = {}) {
  let a = seed >>> 0
  const rand = () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const sm = createDogBehaviorStateMachine({ nowMs: 0 })
  const timeByState = {}
  const maxStretchByState = {}
  let now = 0
  let dogX = 900
  const minX = 80
  const maxX = 1840
  let transitions = 0

  while (now < totalMs) {
    // Under typing profile, periodic brief typing reactions (10% of steps) pause autonomous move
    if (profile === 'constantly_typing' && rand() < 0.08) {
      const typingMs = 1500
      timeByState.typing = (timeByState.typing || 0) + typingMs
      maxStretchByState.typing = Math.max(maxStretchByState.typing || 0, typingMs)
      now += typingMs
      transitions += 1
      continue
    }
    const step = sm.pickNext({ now, dogX, minX, maxX, rand })
    const actualMs = Math.min(step.dwellMs, totalMs - now)
    timeByState[step.state] = (timeByState[step.state] || 0) + actualMs
    maxStretchByState[step.state] = Math.max(maxStretchByState[step.state] || 0, actualMs)
    if (step.category === 'move') {
      dogX = step.targetX
    }
    now += actualMs
    transitions += 1
  }

  const shares = {}
  for (const [k, ms] of Object.entries(timeByState)) {
    shares[k] = Number(((ms / totalMs) * 100).toFixed(1))
  }
  const moveShare = Number(((
    ((timeByState.walk || 0) + (timeByState.trot || 0) + (timeByState.run || 0)) / totalMs
  ) * 100).toFixed(1))
  const actionShare = Number(((
    ((timeByState.sniff || 0) + (timeByState.headtilt || 0) + (timeByState.playbow || 0) + (timeByState.stretch || 0) + (timeByState.bark || 0)) / totalMs
  ) * 100).toFixed(1))
  const restShare = Number(((
    ((timeByState.sitwag || 0) + (timeByState.idle || 0)) / totalMs
  ) * 100).toFixed(1))

  return {
    profile,
    transitionsPerMin: Number((transitions / (totalMs / 60000)).toFixed(2)),
    moveSharePct: moveShare,
    actionSharePct: actionShare,
    restSharePct: restShare,
    sharesPct: shares,
    maxStretchMs: maxStretchByState,
    longestIdleMs: maxStretchByState.idle || 0,
  }
}
