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
