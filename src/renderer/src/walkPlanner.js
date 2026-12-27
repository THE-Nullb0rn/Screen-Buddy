import { evaluateSoundPermission } from './priorityRules.js'

/**
 * Walk planner constants and calculation utilities for Screen Buddy.
 * Used by Mascot.jsx and verified directly in walk-planner.test.js.
 */

export const WALK_SPEED_MIN_PX_S = 80
export const WALK_SPEED_MAX_PX_S = 120
export const RUN_SPEED_MIN_PX_S = 240
export const RUN_SPEED_MAX_PX_S = 320
export const WALK_PX_PER_CYCLE = 111
export const RUN_PX_PER_CYCLE = 219
export const WALK_END_EASE_MS = 250
export const CALL_STOP_EASE_MS = 700
export const DOG_ACCEL_MS = 250
export const DOG_DECEL_MS = 300

/**
 * Asymmetric smooth elapsed-time (dt) trapezoid profile:
 * accelerates over accelMs (~0.25s), cruises, decelerates over decelMs (~0.3s) to 0,
 * with zero overshoot (clamped strictly to [0, 1]).
 */
export function evalSmoothDtTween(
  elapsedMs,
  durationMs,
  distPx,
  accelMs = DOG_ACCEL_MS,
  decelMs = DOG_DECEL_MS
) {
  const T = Math.max(1, durationMs)
  const e = Math.max(0, Math.min(T, elapsedMs))
  let a = Math.max(0, accelMs)
  let d = Math.max(0, decelMs)
  if (a + d > T) {
    const scale = T / Math.max(1, a + d)
    a *= scale
    d *= scale
  }
  const denomMs = Math.max(1, T - 0.5 * a - 0.5 * d)
  const cruisePxPerSec = (Math.abs(distPx) * 1000) / denomMs

  if (e >= T) {
    return { fraction: 1, speedPxPerSec: 0 }
  }
  if (a > 0 && e < a) {
    return {
      fraction: Math.min(1, Math.max(0, (0.5 * e * e) / (a * denomMs))),
      speedPxPerSec: cruisePxPerSec * (e / a),
    }
  }
  if (e <= T - d) {
    return {
      fraction: Math.min(1, Math.max(0, (e - 0.5 * a) / denomMs)),
      speedPxPerSec: cruisePxPerSec,
    }
  }
  const rem = Math.max(0, T - e)
  if (d <= 0) {
    return { fraction: 1, speedPxPerSec: 0 }
  }
  return {
    fraction: Math.min(1, Math.max(0, 1 - (0.5 * rem * rem) / (d * denomMs))),
    speedPxPerSec: cruisePxPerSec * (rem / d),
  }
}

export const SPEED_FACTORS = {
  slow: 0.75,
  normal: 1.0,
  fast: 2.0,
}

/**
 * Symmetric trapezoid velocity profile with short linear accel/decel ramps (<= 250 ms)
 * at both ends and constant cruise speed across the middle.
 */
export function evalTrapezoidTween(elapsedMs, durationMs, distPx) {
  const T = Math.max(1, durationMs)
  const e = Math.max(0, Math.min(T, elapsedMs))
  const rampMs = Math.min(WALK_END_EASE_MS, T * 0.25)
  const denomMs = Math.max(1, T - rampMs)
  const cruisePxPerSec = (distPx * 1000) / denomMs

  if (rampMs <= 0) {
    return { fraction: e / T, speedPxPerSec: e >= T ? 0 : cruisePxPerSec }
  }
  if (e < rampMs) {
    return {
      fraction: (0.5 * e * e) / (rampMs * denomMs),
      speedPxPerSec: cruisePxPerSec * (e / rampMs),
    }
  }
  if (e <= T - rampMs) {
    return {
      fraction: (e - 0.5 * rampMs) / denomMs,
      speedPxPerSec: cruisePxPerSec,
    }
  }
  const rem = Math.max(0, T - e)
  return {
    fraction: Math.min(1, 1 - (0.5 * rem * rem) / (rampMs * denomMs)),
    speedPxPerSec: cruisePxPerSec * (rem / rampMs),
  }
}

/**
 * Calculates nominal speed for call, roam, and chase walks using unified speed definitions.
 */
export function computeNominalSpeed({
  anim = 'walk',
  speedFactor = 1.0,
  speedMult = 1.0,
} = {}) {
  const baseSpeed = anim === 'run' ? RUN_SPEED_MAX_PX_S : WALK_SPEED_MAX_PX_S
  return baseSpeed * (speedMult || 1.0) * (speedFactor || 1.0)
}

/**
 * Calculates planned duration for movement tween.
 */
export function computeWalkDuration({
  dist = 0,
  nominalSpeed = WALK_SPEED_MAX_PX_S,
  minDuration = 400,
} = {}) {
  return Math.max(minDuration, (Math.abs(dist) / Math.max(1, nominalSpeed)) * 1000)
}

/**
 * Simulates a discrete frame-by-frame walk tween execution.
 */
export function simulateWalk({
  dist,
  speedFactor = 1.0,
  speedMult = 1.0,
  cancelAtFrac = null,
  dtMs = 16.667,
  anim = 'walk',
}) {
  const nominalSpeed = computeNominalSpeed({ anim, speedFactor, speedMult })
  const duration = computeWalkDuration({ dist, nominalSpeed })
  const strideL = anim === 'run' ? RUN_PX_PER_CYCLE : WALK_PX_PER_CYCLE

  let now = 0
  let currentX = 0
  let cyclesAccum = 0
  let cancelling = false
  let cancelStartNow = 0
  let cancelStartX = 0
  let cancelTargetX = 0
  let cancelDuration = 0
  let completed = false
  let currentPose = anim === 'run' ? 'run-right' : 'walk-right'

  const frames = []

  while (!completed && now < duration * 2 + 1000) {
    now += dtMs

    if (!cancelling && cancelAtFrac !== null && now >= duration * cancelAtFrac) {
      cancelling = true
      cancelStartNow = now
      const elapsed = Math.max(0, now - dtMs)
      const { fraction, speedPxPerSec } = evalTrapezoidTween(elapsed, duration, dist)
      const curX = fraction * dist
      const remMs = Math.max(0, duration - elapsed)
      const stopDur = Math.min(WALK_END_EASE_MS, Math.max(60, Math.round(remMs)))
      const slideDist = 0.5 * speedPxPerSec * (stopDur / 1000)
      const remDist = Math.abs(dist - curX)
      const clampedSlide = Math.min(remDist, slideDist)

      cancelStartX = curX
      cancelTargetX = curX + clampedSlide
      cancelDuration = stopDur
    }

    if (cancelling) {
      const stopElapsed = Math.max(0, now - cancelStartNow)
      const stopDur = Math.max(1, cancelDuration)
      const u = Math.min(1, stopElapsed / stopDur)
      const decelFrac = 1 - (1 - u) * (1 - u)
      const stopX = cancelStartX + (cancelTargetX - cancelStartX) * decelFrac
      const stopSpan = Math.abs(cancelTargetX - cancelStartX)
      const speedPxPerSec = (2 * stopSpan * (1 - u)) / (stopDur / 1000)

      const cyclesPerSec = speedPxPerSec / strideL
      cyclesAccum += (dtMs / 1000) * cyclesPerSec
      currentX = stopX

      if (u < 1) {
        if (!currentPose.startsWith('walk') && !currentPose.startsWith('run')) {
          throw new Error(`Pose became ${currentPose} during movement!`)
        }
      } else {
        completed = true
        currentPose = 'standidle'
      }
    } else {
      const elapsed = Math.min(duration, now)
      const { fraction, speedPxPerSec } = evalTrapezoidTween(elapsed, duration, dist)
      currentX = fraction * dist

      const cyclesPerSec = speedPxPerSec / strideL
      cyclesAccum += (dtMs / 1000) * cyclesPerSec

      if (elapsed < duration) {
        if (!currentPose.startsWith('walk') && !currentPose.startsWith('run')) {
          throw new Error(`Pose became ${currentPose} during movement!`)
        }
      } else {
        completed = true
        currentPose = 'standidle'
      }
    }

    frames.push({ now, currentX, currentPose })
  }

  const finalDist = currentX
  const strideRatio = (cyclesAccum * strideL) / (finalDist || 1)
  const avgPxS = finalDist / (now / 1000)

  return {
    finalDist,
    nominalSpeed,
    duration,
    avgPxS,
    cyclesAccum,
    strideRatio,
    frames,
  }
}

/**
 * Merge a pending wake target pose with an incoming wake target pose.
 * Typing poses ('typingfast', 'typing') strictly outrank non-typing poses ('idle').
 */
export function mergeWakeTarget(currentTarget, nextTarget) {
  const priority = (pose) => {
    if (pose === 'typingfast' || pose === 'typing') return 2
    if (pose) return 1
    return 0
  }
  const curP = priority(currentTarget)
  const nextP = priority(nextTarget)
  if (nextP >= curP && nextTarget) {
    return nextTarget
  }
  return currentTarget || nextTarget || 'idle'
}

/**
 * Resolve final pose after wakeup completes: typing targets older than
 * maxTypingAgeMs fall back to 'idle'.
 */
export function resolveWakePose(pendingTarget, nowMs, lastTypingEventTimeMs, maxTypingAgeMs = 800) {
  let nextPose = pendingTarget || 'idle'
  if ((nextPose === 'typing' || nextPose === 'typingfast') && (nowMs - lastTypingEventTimeMs > maxTypingAgeMs)) {
    nextPose = 'idle'
  }
  return nextPose
}

/**
 * Pure gate for playMeow non-override playback.
 */
export function shouldPlayMeow({
  isOverride = false,
  pose,
  dragging = false,
  dragPointerDown = false,
  falling = false,
  stayPut = false,
  chatOpen = false,
  reason,
  nowMs = Date.now(),
  lastMeowTimeMs = 0,
  paused = false,
  settings = null,
}) {
  if (isOverride) {
    return evaluateSoundPermission({ isOverride: true }).allowed
  }
  if (pose === 'typing' || pose === 'typingfast') return false

  const cooldown = (reason === 'reminder' || reason === 'hunger' || reason === 'need_escalation') ? 4000 : 12000
  if (nowMs - lastMeowTimeMs < cooldown) return false

  return evaluateSoundPermission({
    isHidden: Boolean(paused),
    isDragging: Boolean(dragging || dragPointerDown),
    isDropFalling: Boolean(falling),
    isStayPut: Boolean(stayPut),
    isAsleep: pose === 'sleep',
    chatOpen: Boolean(chatOpen),
    clip: 'meow',
    reason: reason || '',
    soundEffects: Boolean(settings?.soundEffects),
    catVoiceSounds: Boolean(settings?.catVoiceSounds),
    needsMeowWhenIgnored: settings?.needsMeowWhenIgnored !== false,
    isOverride: false,
  }).allowed
}

/**
 * Determine how the roaming loop's blocked branch should handle current block flags.
 * When blocked solely by idle-pause, keep the cat asleep / preserve pose instead of waking.
 */
export function getRoamBlockAction({
  isReminder = false,
  pomodoroCelebrating = false,
  chatState = 'idle',
  notificationVisible = false,
  hungerSit = false,
  isCareActive = false,
  effectiveIdlePaused = false,
  hasActiveCall = false,
  dragging = false,
} = {}) {
  const hasOtherRoamBlock = Boolean(
    isReminder ||
    pomodoroCelebrating ||
    chatState !== 'idle' ||
    notificationVisible ||
    hungerSit ||
    isCareActive ||
    hasActiveCall ||
    dragging
  )
  const isBlocked = hasOtherRoamBlock || Boolean(effectiveIdlePaused)
  if (!isBlocked) return 'none'
  if (isCareActive) return 'preserve_care'
  if (isReminder) return 'reminder_alert'
  if (effectiveIdlePaused && !hasOtherRoamBlock) return 'idle_pause_only'
  if (chatState !== 'idle') return 'chat_open'
  return 'wake_and_idle'
}

export const MOVEMENT_ACTIVITY_IDS = new Set([
  'patrol',
  'walk_then_act',
  'run_burst',
  'nap_elsewhere',
])

/**
 * Filter weighted idle activities for Stay put mode:
 * removes any activity or life chain that moves the cat's window horizontally,
 * converting `nap_elsewhere` (walk + sleep) into in-place `nap_in_place` (sleep).
 */
export function filterIdleActivitiesForStayPut(activities) {
  if (!Array.isArray(activities)) return []
  const filtered = []
  for (const item of activities) {
    if (!item || typeof item !== 'object') continue
    if (item.id === 'nap_elsewhere') {
      filtered.push({
        id: 'nap_in_place',
        pose: 'sleep',
        isChain: true,
        weight: item.weight,
      })
      continue
    }
    if (MOVEMENT_ACTIVITY_IDS.has(item.id)) {
      continue
    }
    filtered.push(item)
  }
  return filtered
}
