import { evalTrapezoidTween } from './walkPlanner.js'

/**
 * Pure single-tween state helper.
 * Guarantees:
 * - Only one tween is active at a time (starting/restarting cancels prior tween).
 * - Recomputing mid-walk preserves monotonic progress from currentX toward targetX.
 * - Final position on arrival == targetX; on cancel == lastRenderedX (never backwards).
 */
export function createWalkTweenController() {
  let active = null
  let nextId = 1

  function start({ startX, targetX, nominalSpeedPxS, kind = 'roam', anim = 'walk', nowMs = 0 }) {
    const dist = Math.abs(targetX - startX)
    const duration = Math.max(400, (dist / Math.max(1, nominalSpeedPxS)) * 1000)
    const id = nextId++
    active = {
      id,
      kind,
      anim,
      startX,
      targetX,
      dist,
      duration,
      startTime: nowMs,
      lastRenderedX: startX,
      nominalSpeedPxS,
      cancelled: false,
      ended: false,
      endReason: null,
    }
    return { ...active }
  }

  function step(nowMs) {
    if (!active || active.ended) return null
    const elapsed = Math.max(0, nowMs - active.startTime)
    const { fraction, speedPxPerSec } = evalTrapezoidTween(elapsed, active.duration, active.dist)
    const rawX = active.startX + (active.targetX - active.startX) * fraction
    const dir = active.targetX >= active.startX ? 1 : -1

    // Never move backwards relative to lastRenderedX
    const newX = dir >= 0
      ? Math.max(active.lastRenderedX, Math.min(active.targetX, rawX))
      : Math.min(active.lastRenderedX, Math.max(active.targetX, rawX))

    if (elapsed >= active.duration) {
      active.lastRenderedX = active.targetX
      active.ended = true
      active.endReason = 'arrived'
      return {
        id: active.id,
        x: active.targetX,
        speedPxPerSec: 0,
        ended: true,
        reason: 'arrived',
      }
    }

    active.lastRenderedX = newX
    return {
      id: active.id,
      x: newX,
      speedPxPerSec,
      ended: false,
      reason: null,
    }
  }

  function cancel() {
    if (!active || active.ended) return null
    active.cancelled = true
    active.ended = true
    active.endReason = 'cancelled'
    return {
      id: active.id,
      finalX: active.lastRenderedX,
      lastRenderedX: active.lastRenderedX,
      reason: 'cancelled',
    }
  }

  function getActive() {
    return active ? { ...active } : null
  }

  return {
    start,
    step,
    cancel,
    getActive,
  }
}

const ALLOWED_MOVEMENT_ANIMS = new Set(['walk', 'trot', 'run'])

/**
 * Guard against sliding: a walk/trot/run tween may only start when the sprite
 * animator has actually drawn a movement animation.
 */
export function shouldStartWalkWithDrawnAnim({ expectedAnim, currentDrawnAnim } = {}) {
  if (!expectedAnim || !currentDrawnAnim) return false
  if (!ALLOWED_MOVEMENT_ANIMS.has(currentDrawnAnim)) return false
  return currentDrawnAnim === expectedAnim || ALLOWED_MOVEMENT_ANIMS.has(expectedAnim)
}

/**
 * Runtime per-tick guard against sliding:
 * Window translation is only allowed while currentDrawnAnim is a movement animation
 * (walk, trot, run). If a higher-priority state took over the sprite (reminder, drag,
 * fall, sleep, oneShot, pause), abort the tween immediately; otherwise recover the
 * locomotion pose and hold translation until the movement strip is drawn.
 */
export function evaluateTranslatingGuard({
  isTranslating = false,
  currentDrawnAnim = 'idle',
  isBlockedByHigherPriority = false,
} = {}) {
  if (!isTranslating) {
    return { allowTranslate: true, action: 'ok' }
  }
  if (ALLOWED_MOVEMENT_ANIMS.has(currentDrawnAnim)) {
    return { allowTranslate: true, action: 'ok' }
  }
  if (isBlockedByHigherPriority) {
    return { allowTranslate: false, action: 'abort' }
  }
  return { allowTranslate: false, action: 'recover' }
}

/**
 * Pure once-animation lifecycle state transition helper.
 * Handles mid-animation hp <-> normal variant swaps (preserving & clamping frame index
 * without skipping end completion) and re-requests of an already-completed once animation.
 */
export function computeOnceAnimSwapState({
  currentIdx = 0,
  newTotalFrames = 1,
  isLoop = false,
  prevAnim = 'idle',
  nextAnim = 'idle',
  isVariantSwap = false,
  alreadyEnded = false,
} = {}) {
  const tf = Math.max(1, newTotalFrames || 1)
  if (!isVariantSwap && (prevAnim !== nextAnim || (!isLoop && currentIdx >= tf - 1 && alreadyEnded))) {
    return { nextIdx: 0, shouldRestartTimer: true, shouldNotifyEnd: false }
  }
  const clampedIdx = Math.max(0, Math.min(currentIdx, tf - 1))
  if (!isLoop && clampedIdx >= tf - 1 && !alreadyEnded) {
    return { nextIdx: clampedIdx, shouldRestartTimer: false, shouldNotifyEnd: true }
  }
  return { nextIdx: clampedIdx, shouldRestartTimer: false, shouldNotifyEnd: false }
}
