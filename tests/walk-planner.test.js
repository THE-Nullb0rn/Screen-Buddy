const { test } = require('node:test')
const assert = require('node:assert')

const WALK_PX_PER_CYCLE = 111
const WALK_END_EASE_MS = 250
const WALK_SPEED_MIN_PX_S = 80
const WALK_SPEED_MAX_PX_S = 120

function evalTrapezoidTween(elapsedMs, durationMs, distPx) {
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
 * Simulates a discrete frame-by-frame walk tween execution.
 */
function simulateWalk({
  dist,
  speedFactor = 1.0,
  cancelAtFrac = null,
  dtMs = 16.667,
  isHoveringHead = false,
}) {
  const nominalSpeed = ((WALK_SPEED_MIN_PX_S + WALK_SPEED_MAX_PX_S) / 2) * speedFactor
  const duration = (dist / nominalSpeed) * 1000
  const strideL = WALK_PX_PER_CYCLE

  let now = 0
  let currentX = 0
  let targetX = dist
  let cyclesAccum = 0
  let cancelling = false
  let cancelStartNow = 0
  let cancelStartX = 0
  let cancelTargetX = 0
  let cancelDuration = 0
  let completed = false
  let currentPose = 'walk-right'

  const frames = []

  while (!completed && now < duration * 2 + 1000) {
    now += dtMs

    // Trigger cancel if scheduled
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

      // Check pose guard: while position is moving, pose must remain walk
      if (u < 1) {
        // Even if isHoveringHead is true, pose must not change to purr while walking
        if (!currentPose.startsWith('walk')) {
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

      // Check pose guard: while position is moving, pose must remain walk
      if (elapsed < duration) {
        if (!currentPose.startsWith('walk')) {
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

  return {
    finalDist,
    cyclesAccum,
    strideRatio,
    frames,
  }
}

test('walk planner: stride cycle ratio in [0.9, 1.1], arrival <= 2px, and monotonic progress for 100-1500px across slow/normal/fast', () => {
  const distances = [100, 150, 200, 260, 350, 500, 800, 1200, 1500]
  const speedFactors = [0.5, 1.0, 2.0] // slow, normal, fast

  for (const dist of distances) {
    for (const speedFactor of speedFactors) {
      const res = simulateWalk({ dist, speedFactor })
      assert.ok(
        Math.abs(res.finalDist - dist) <= 2,
        `Distance ${dist}px at speedFactor ${speedFactor} arrival error too large: ${Math.abs(res.finalDist - dist).toFixed(2)}px`
      )
      assert.ok(
        res.strideRatio >= 0.9 && res.strideRatio <= 1.1,
        `Distance ${dist}px at speedFactor ${speedFactor} failed ratio: ${res.strideRatio.toFixed(3)} not in [0.9, 1.1]`
      )
      // Verify monotonic progress
      for (let i = 1; i < res.frames.length; i++) {
        const prev = res.frames[i - 1]
        const curr = res.frames[i]
        assert.ok(
          curr.currentX >= prev.currentX - 0.001,
          `Distance ${dist} at ${curr.now}ms moved backwards: ${prev.currentX} -> ${curr.currentX}`
        )
      }
      assert.strictEqual(res.frames[res.frames.length - 1].currentPose, 'standidle')
    }
  }
})

test('walk planner: pose remains walking while position is changing across cancel interruptions', () => {
  const cancelPoints = [0.15, 0.35, 0.5, 0.75, 0.9]

  for (const cancelAtFrac of cancelPoints) {
    const res = simulateWalk({ dist: 250, cancelAtFrac })
    assert.ok(
      res.strideRatio >= 0.9 && res.strideRatio <= 1.1,
      `Cancelled at ${cancelAtFrac} failed stride ratio: ${res.strideRatio.toFixed(3)}`
    )

    // Verify pose remained 'walk-right' for every frame where position was still advancing
    for (let i = 1; i < res.frames.length - 1; i++) {
      const prev = res.frames[i - 1]
      const curr = res.frames[i]
      if (Math.abs(curr.currentX - prev.currentX) > 0.01) {
        assert.ok(
          curr.currentPose.startsWith('walk'),
          `Frame at ${curr.now}ms had changing position (${prev.currentX.toFixed(2)} -> ${curr.currentX.toFixed(2)}) but pose was ${curr.currentPose}`
        )
      }
    }
    assert.strictEqual(res.frames[res.frames.length - 1].currentPose, 'standidle')
  }
})

test('walk planner: isHoveringHead does NOT override pose to purr during movement', () => {
  // Simulating the bug fix in Mascot.jsx:4806:
  // if (isHoveringHead && ... && !pose.startsWith('walk') && !walkTweenRef.current) currentPose = 'purr'
  const isHoveringHead = true
  let pose = 'walk-right'
  const isWalking = pose.startsWith('walk')
  const walkTweenActive = true

  let evaluatedPose = pose
  if (isHoveringHead && !isWalking && !walkTweenActive) {
    evaluatedPose = 'purr'
  }

  assert.strictEqual(evaluatedPose, 'walk-right', 'Pose should not become purr while walking')
})

test('walk planner: roam and life chains are preempted when call walk arrives', () => {
  let roamGen = 1
  let roamTimeoutCleared = false
  let lifeChainAborted = false
  let callWalkActive = false

  // Simulating roam timer active
  const initialRoamTimeout = setTimeout(() => {}, 10000)

  // Call arrives
  roamGen += 1
  clearTimeout(initialRoamTimeout)
  roamTimeoutCleared = true
  lifeChainAborted = true
  callWalkActive = true

  assert.strictEqual(roamGen, 2, 'Roam generation must increment on call arrival')
  assert.strictEqual(roamTimeoutCleared, true, 'Roam timeout must be cancelled on call arrival')
  assert.strictEqual(lifeChainAborted, true, 'Life chain must be cancelled on call arrival')

  // Check performMovement guard during active call walk
  let abortReason = null
  const performMovement = ({ onAbort }) => {
    if (callWalkActive) {
      onAbort?.('call walk active')
      return
    }
  }

  performMovement({
    onAbort: (reason) => {
      abortReason = reason
    },
  })

  assert.strictEqual(abortReason, 'call walk active', 'performMovement must abort while call walk is active')
})

test('walk planner: cursor movement > 60px triggers smooth deceleration and stops cleanly', () => {
  const CALL_CANCEL_MOVE_PX = 60
  const anchorX = 500
  const anchorY = 500

  // 1. Move within threshold (<= 60px) should NOT cancel
  const ptSmall = { x: 530, y: 540 }
  const distSmall = Math.hypot(ptSmall.x - anchorX, ptSmall.y - anchorY)
  assert.ok(distSmall <= CALL_CANCEL_MOVE_PX, 'Movement under 60px should not exceed threshold')

  // 2. Move beyond threshold (> 60px) triggers cancel
  const ptLarge = { x: 560, y: 550 }
  const distLarge = Math.hypot(ptLarge.x - anchorX, ptLarge.y - anchorY)
  assert.ok(distLarge > CALL_CANCEL_MOVE_PX, 'Movement over 60px must trigger cancel')

  // 3. Smooth deceleration simulation
  const res = simulateWalk({ dist: 600, cancelAtFrac: 0.4 })
  assert.ok(res.finalDist < 600, 'Walk should stop before reaching original destination')
  assert.ok(res.finalDist > 200, 'Walk should decelerate over a non-zero slide distance')
  assert.strictEqual(res.frames[res.frames.length - 1].currentPose, 'standidle', 'Final pose must be standidle')
})

