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

      if (Number.isFinite(cursorX) && Number.isFinite(dogX) && state.targetX !== null && state.retargets < FOLLOW_MAX_RETARGETS) {
        const nextTarget = computeStopTarget(cursorX, dogX, minX, maxX)
        if (Math.abs(nextTarget - state.targetX) >= FOLLOW_RETARGET_MIN_SHIFT_PX) {
          state.retargets += 1
          state.targetX = nextTarget
          const dist = Math.abs(cursorX - dogX)
          return {
            action: 'retarget',
            phase: state.phase,
            anim: dist > FOLLOW_RUN_DIST_PX ? 'run' : 'walk',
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

// ── Smooth Run <-> Walk Speed Ramp & Hysteresis ──────────────────────────────
export const SPEED_RAMP_DURATION_MS = 500 // 400-600 ms smooth transition
export const SPEED_CLASS_HYSTERESIS_MS = 1200 // min 1.2s between run <-> walk switches
export const SPEED_RAMP_MIDPOINT_PX_S = 105 // midpoint between walk (85) and run (130)

export function evaluateSpeedRampStep({
  startSpeed = DOG_WALK_SPEED_PX_S,
  targetSpeed = DOG_WALK_SPEED_PX_S,
  elapsedMs = 0,
  durationMs = SPEED_RAMP_DURATION_MS,
  midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
} = {}) {
  const t = durationMs > 0 ? Math.max(0, Math.min(1, elapsedMs / durationMs)) : 1
  const eased = t * t * (3 - 2 * t)
  const speedPxPerSec = Math.max(0, startSpeed + (targetSpeed - startSpeed) * eased)
  const anim = speedPxPerSec >= midpointPxS ? 'run' : 'walk'
  return { speedPxPerSec, anim, ramping: t < 1 }
}

export function createSpeedRampController({
  initialSpeed = DOG_WALK_SPEED_PX_S,
  initialAnim = 'walk',
  rampDurationMs = SPEED_RAMP_DURATION_MS,
  hysteresisMs = SPEED_CLASS_HYSTERESIS_MS,
  midpointPxS = SPEED_RAMP_MIDPOINT_PX_S,
} = {}) {
  let currentSpeed = initialSpeed
  let startSpeed = initialSpeed
  let targetSpeed = initialSpeed
  let rampStartAtMs = 0
  let currentAnim = initialAnim
  let lastAnimSwitchAtMs = -Infinity

  function setTarget({ targetSpeed: nextTarget, nowMs = Date.now() } = {}) {
    startSpeed = currentSpeed
    targetSpeed = Math.max(0, nextTarget)
    rampStartAtMs = nowMs
  }

  function step(nowMs = Date.now()) {
    const res = evaluateSpeedRampStep({
      startSpeed,
      targetSpeed,
      elapsedMs: Math.max(0, nowMs - rampStartAtMs),
      durationMs: rampDurationMs,
      midpointPxS,
    })
    currentSpeed = res.speedPxPerSec
    if (res.anim !== currentAnim && nowMs - lastAnimSwitchAtMs >= hysteresisMs) {
      currentAnim = res.anim
      lastAnimSwitchAtMs = nowMs
    }
    return {
      speedPxPerSec: currentSpeed,
      anim: currentAnim,
      ramping: res.ramping,
    }
  }

  return {
    setTarget,
    step,
    getState: () => ({ currentSpeed, targetSpeed, currentAnim, lastAnimSwitchAtMs }),
  }
}
