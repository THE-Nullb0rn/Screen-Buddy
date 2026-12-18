import {
  FOLLOW_RUN_DIST_PX,
  FOLLOW_RETARGET_THROTTLE_MS,
  CURSOR_RUN_MAX_MS,
  decideCursorFlip,
} from './dogBehavior.js'

/**
 * Compute clamped target X on the reachable floor [minX, maxX] for a live cursorX.
 * Handles off-screen or multi-monitor cursors by clamping cleanly to the nearest reachable edge.
 */
export function computeClampedCursorTarget({
  cursorX,
  dogX,
  stopOffsetPx = 0,
  minX = 80,
  maxX = 1840,
} = {}) {
  if (!Number.isFinite(cursorX) || !Number.isFinite(dogX)) {
    return Math.round(Math.max(minX, Math.min(maxX, dogX || minX)))
  }
  const offset = stopOffsetPx > 0
    ? (cursorX > dogX ? -stopOffsetPx : stopOffsetPx)
    : 0
  return Math.round(Math.max(minX, Math.min(maxX, cursorX + offset)))
}

/**
 * Shared live cursor tracker for all cursor-directed movements (call-to-cursor, heel follow, etc.).
 * - Tracks live cursor on same side (throttled, no tween restart).
 * - Evaluates opposite-side flip roll (FOLLOW_REVERSE_CHANCE = 0.6) when enabled.
 * - Evaluates arrival against the LIVE cursor target, not a stale initial target.
 * - Enforces CURSOR_RUN_MAX_MS (20s) safety cap.
 */
export function createLiveCursorTracker({
  stopOffsetPx = 0,
  allowOppositeFlip = true,
  allowRunSpeed = true,
  maxRunMs = CURSOR_RUN_MAX_MS,
  retargetThrottleMs = FOLLOW_RETARGET_THROTTLE_MS,
  rand = Math.random,
} = {}) {
  let active = false
  let startedAtMs = 0
  let lastRetargetAtMs = 0
  let lastFlipRollAtMs = -Infinity
  let targetX = null
  let runDirection = 1

  function start({ cursorX, dogX, minX = 80, maxX = 1840, nowMs = Date.now() } = {}) {
    active = true
    startedAtMs = nowMs
    lastRetargetAtMs = nowMs
    lastFlipRollAtMs = -Infinity
    targetX = computeClampedCursorTarget({ cursorX, dogX, stopOffsetPx, minX, maxX })
    runDirection = targetX >= dogX ? 1 : -1
    const dist = Math.abs(cursorX - dogX)
    const anim = allowRunSpeed && dist > FOLLOW_RUN_DIST_PX ? 'run' : 'walk'
    return {
      action: 'start',
      targetX,
      anim,
      flipped: targetX < dogX,
      dist,
    }
  }

  function update({
    cursorX,
    dogX,
    minX = 80,
    maxX = 1840,
    nowMs = Date.now(),
    isMoving = true,
    rand: stepRand = rand,
  } = {}) {
    if (!active || !Number.isFinite(cursorX) || !Number.isFinite(dogX)) {
      return { action: 'none' }
    }

    if (nowMs - startedAtMs >= maxRunMs) {
      active = false
      return { action: 'stop_timeout', reason: 'max_duration' }
    }

    const liveTarget = computeClampedCursorTarget({ cursorX, dogX, stopOffsetPx, minX, maxX })
    const arrivalTolerance = isMoving ? 8 : 12
    if (Math.abs(dogX - liveTarget) <= arrivalTolerance) {
      active = false
      return { action: 'arrived', targetX: liveTarget }
    }

    if (allowOppositeFlip) {
      let rollInfo = null
      const flipOutcome = decideCursorFlip({
        dogCenterX: dogX,
        cursorX,
        runDirection,
        now: nowMs,
        lastRollAt: lastFlipRollAtMs,
        rng: stepRand,
        onRoll: (info) => { rollInfo = info },
      })

      if (flipOutcome === 'follow') {
        lastFlipRollAtMs = nowMs
        lastRetargetAtMs = nowMs
        targetX = liveTarget
        runDirection = liveTarget >= dogX ? 1 : -1
        const dist = Math.abs(cursorX - dogX)
        return {
          action: 'retarget_flip',
          targetX: liveTarget,
          anim: allowRunSpeed && dist > FOLLOW_RUN_DIST_PX ? 'run' : 'trot',
          flipped: liveTarget < dogX,
          roll: rollInfo?.roll ?? null,
        }
      }

      if (flipOutcome === 'stop') {
        lastFlipRollAtMs = nowMs
        active = false
        return {
          action: 'stop_flip',
          roll: rollInfo?.roll ?? null,
        }
      }
    }

    const delta = cursorX - dogX
    const isSameSide = delta === 0 || Math.sign(delta) === runDirection

    if (
      isSameSide &&
      nowMs - lastRetargetAtMs >= retargetThrottleMs &&
      (targetX === null || Math.abs(liveTarget - targetX) >= 12)
    ) {
      const prevTarget = targetX ?? liveTarget
      targetX = liveTarget
      runDirection = liveTarget >= dogX ? 1 : -1
      lastRetargetAtMs = nowMs
      return {
        action: 'retarget_live',
        targetX: liveTarget,
        bigChange: Math.abs(liveTarget - prevTarget) > 40,
        flipped: liveTarget < dogX,
      }
    }

    return { action: 'none', targetX }
  }

  function stop() {
    active = false
    targetX = null
  }

  return {
    start,
    update,
    stop,
    isActive: () => active,
    getTargetX: () => targetX,
  }
}
