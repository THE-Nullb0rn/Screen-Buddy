/**
 * Shared production gravity drop-fall driver after drag release.
 * Used directly by Mascot.jsx and invoked verbatim by automated tests.
 */

export const GRAVITY_ACCEL_PX_S2 = 3000

/**
 * Run a requestAnimationFrame gravity fall from `(startX, startY)` down to `getFloorY(x)`.
 * Sends `'drop_fall'` window moves on each frame and a final `'drop_fall'` floor move before
 * closing `setDropFallState(false)` so Stay put still blocks post-landing moves.
 */
export function runGravityDropFall({
  startX,
  startY,
  getFloorY,
  shouldAbort = () => false,
  onStart,
  onFrame,
  onLand,
  onAbort,
  sendMove,
  setDropFallState,
  persistPosition,
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => cancelAnimationFrame(id),
  nowFn = () => performance.now(),
}) {
  let curX = startX
  let curY = startY
  let velocity = 0
  let lastTime = nowFn()
  let rafId = null
  let finished = false

  setDropFallState?.(true)
  onStart?.(curX, curY)

  const handle = {
    get rafId() {
      return rafId
    },
    get active() {
      return !finished
    },
    cancel({ notifyGate = true } = {}) {
      if (finished) return
      finished = true
      if (rafId != null) {
        cancelFrame(rafId)
        rafId = null
      }
      if (notifyGate) {
        setDropFallState?.(false, { abort: true })
      }
      onAbort?.()
    },
  }

  const step = (time) => {
    if (finished) return
    if (shouldAbort()) {
      handle.cancel({ notifyGate: true })
      return
    }

    let dt = (time - lastTime) / 1000
    lastTime = time
    if (dt > 0.1 || dt < 0) dt = 0.016

    velocity += GRAVITY_ACCEL_PX_S2 * dt
    let nextY = curY + velocity * dt

    const floorY = getFloorY(curX)
    if (nextY >= floorY) {
      nextY = floorY
      curY = nextY
      finished = true
      rafId = null
      const rx = Math.round(curX)
      const ry = Math.round(nextY)
      onLand?.(curX, nextY)
      sendMove?.(rx, ry, 'drop_fall')
      setDropFallState?.(false)
      persistPosition?.(curX, nextY)
      return
    }

    curY = nextY
    onFrame?.(curX, nextY)
    sendMove?.(Math.round(curX), Math.round(nextY), 'drop_fall')
    rafId = requestFrame(step)
  }

  rafId = requestFrame(step)
  return handle
}
