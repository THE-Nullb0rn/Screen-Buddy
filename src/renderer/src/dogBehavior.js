/**
 * Pure decision helpers for Shih Tzu (dog) companion behaviors:
 * - Heel-follow ("Follow my cursor")
 * - Zoomies (periodic floor sprint + pant)
 * - Head-tilt & play-bow cooldown gating
 */

export const HEEL_TRIGGER_DISTANCE_PX = 150
export const HEEL_STOP_OFFSET_PX = 120
export const HEEL_SITWAG_DELAY_MS = 5000
export const ZOOMIES_MIN_INTERVAL_MS = 4 * 60 * 1000
export const ZOOMIES_MAX_INTERVAL_MS = 10 * 60 * 1000
export const ZOOMIES_MIN_DISTANCE_PX = 300
export const ZOOMIES_MAX_DISTANCE_PX = 900
export const ZOOMIES_SPEED_MULTIPLIER = 2.2
export const ZOOMIES_MIN_DURATION_MS = 3000
export const ZOOMIES_MAX_DURATION_MS = 6000
export const ZOOMIES_PANT_DURATION_MS = 4000
export const DOG_REACTION_COOLDOWN_MS = 20000

/**
 * Decide whether the dog should heel-follow the cursor and compute the target X.
 *
 * @param {object} params
 * @returns {{ shouldFollow: boolean, targetX: number|null, flipped: boolean }}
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

/**
 * Decide whether the dog should play a one-shot headtilt when cursor starts moving again.
 */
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
  cooldownMs = DOG_REACTION_COOLDOWN_MS,
} = {}) {
  if (!enabled || !capability || !isSeatedAfterHeel || !cursorMoved) return false
  if (!isAwake || !isIdle || isBlocked) return false
  return nowMs - lastHeadTiltAt >= cooldownMs
}

/**
 * Check all blockers before starting a zoomies burst.
 */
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
 * Compute next zoomies schedule interval (4 to 10 minutes).
 */
export function nextZoomiesDelayMs(rand = Math.random) {
  return Math.round(
    ZOOMIES_MIN_INTERVAL_MS + rand() * (ZOOMIES_MAX_INTERVAL_MS - ZOOMIES_MIN_INTERVAL_MS)
  )
}

/**
 * Plan a zoomies sprint along the floor.
 */
export function planZoomiesRun({
  dogX = 500,
  minX = 80,
  maxX = 1840,
  walkSpeedPxPerSec = 120,
  rand = Math.random,
} = {}) {
  const distance =
    ZOOMIES_MIN_DISTANCE_PX + rand() * (ZOOMIES_MAX_DISTANCE_PX - ZOOMIES_MIN_DISTANCE_PX)
  const durationMs = Math.round(
    ZOOMIES_MIN_DURATION_MS + rand() * (ZOOMIES_MAX_DURATION_MS - ZOOMIES_MIN_DURATION_MS)
  )
  const speedPxPerSec = walkSpeedPxPerSec * ZOOMIES_SPEED_MULTIPLIER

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
    nextIntervalMs: nextZoomiesDelayMs(rand),
  }
}

/**
 * Enforce minimum 20s cooldown between rare dog reactions (headtilt / playbow).
 */
export function evaluateDogReactionCooldown({
  lastReactionAt = 0,
  nowMs = Date.now(),
  cooldownMs = DOG_REACTION_COOLDOWN_MS,
} = {}) {
  return nowMs - lastReactionAt >= cooldownMs
}
