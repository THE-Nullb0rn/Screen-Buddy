'use strict'

const { isSentinelOrInvalidPosition } = require('./displayGeometry')

const TELEPORT_THRESHOLD_PX = 120

/**
 * Single authoritative owner for the overlay window's logical position.
 * Prevents stale persisted positions or concurrent writers from overwriting
 * the current position, and logs unexpected jumps (>60px without drag).
 */
function createPositionOwner({
  applyNativePosition = null,
  persistPosition = null,
  onTeleportLog = null,
  onParkLog = null,
  persistThrottleMs = 500,
} = {}) {
  let current = {
    x: null,
    y: null,
    source: 'uninitialized',
    updatedAtMs: 0,
  }
  let parked = false
  let parkAnchor = null
  let lastPersistAtMs = 0
  let lastPersistedX = null
  let lastPersistedY = null

  function getCurrent() {
    if (current.x === null || current.y === null) return null
    return { ...current }
  }

  function isParkedState() {
    return parked
  }

  function maybePersist(rx, ry, nowMs, forcePersist) {
    if (!persistPosition) return false
    if (rx === lastPersistedX && ry === lastPersistedY) return false
    if (!forcePersist && nowMs - lastPersistAtMs < persistThrottleMs) return false
    lastPersistAtMs = nowMs
    lastPersistedX = rx
    lastPersistedY = ry
    persistPosition(rx, ry)
    return true
  }

  function seed(x, y, source = 'startup', nowMs = Date.now()) {
    const guard = isSentinelOrInvalidPosition(x, y)
    if (guard.invalid) return { ok: false, reason: guard.reason }
    const rx = Math.round(x)
    const ry = Math.round(y)
    current = { x: rx, y: ry, source, updatedAtMs: nowMs }
    lastPersistedX = rx
    lastPersistedY = ry
    lastPersistAtMs = nowMs
    return { ok: true, x: rx, y: ry }
  }

  function setPosition(
    x,
    y,
    source = 'unknown',
    {
      isDragging = false,
      isFalling = false,
      force = false,
      persist = false,
      throttledPersist = false,
      skipApply = false,
      reason = '',
      nowMs = Date.now(),
    } = {}
  ) {
    const guard = isSentinelOrInvalidPosition(x, y)
    if (guard.invalid) {
      return { ok: false, reason: guard.reason }
    }
    const rx = Math.round(x)
    const ry = Math.round(y)

    if (current.x !== null && current.y !== null && !isDragging && !force) {
      const dx = Math.abs(rx - current.x)
      const dist = Math.hypot(rx - current.x, ry - current.y)
      const isTeleportJump = dx > TELEPORT_THRESHOLD_PX || (!isFalling && dist > TELEPORT_THRESHOLD_PX)
      if (isTeleportJump) {
        const dt = Math.max(0, nowMs - current.updatedAtMs)
        onTeleportLog?.({
          src: source,
          fromX: current.x,
          fromY: current.y,
          toX: rx,
          toY: ry,
          dt,
          reason: reason || source,
        })
      }
    }

    current = { x: rx, y: ry, source, updatedAtMs: nowMs }

    if (!skipApply && applyNativePosition) {
      applyNativePosition(rx, ry, source)
    }

    if (persist || throttledPersist) {
      maybePersist(rx, ry, nowMs, persist)
    }

    return { ok: true, x: rx, y: ry, source }
  }

  function restorePersistedIfFresh(savedX, savedY, savedAtMs = 0, source = 'restore', nowMs = Date.now()) {
    if (current.x !== null && current.y !== null) {
      if (!Number.isFinite(savedAtMs) || savedAtMs <= current.updatedAtMs) {
        return { ok: false, reason: 'stale_ignored', current: getCurrent() }
      }
    }
    return setPosition(savedX, savedY, source, { force: true, nowMs })
  }

  function beginPark(reason = 'park') {
    parked = true
    parkAnchor = getCurrent()
    onParkLog?.({
      action: 'hide',
      reason,
      x: parkAnchor?.x ?? null,
      y: parkAnchor?.y ?? null,
    })
    return parkAnchor
  }

  function endPark(reason = 'unpark', { skipApply = false } = {}) {
    parked = false
    const restorePos = getCurrent() || parkAnchor
    parkAnchor = null
    onParkLog?.({
      action: 'show',
      reason,
      x: restorePos?.x ?? null,
      y: restorePos?.y ?? null,
    })
    if (restorePos && !skipApply && applyNativePosition) {
      applyNativePosition(restorePos.x, restorePos.y, `unpark:${reason}`)
    }
    return restorePos
  }

  return {
    getCurrent,
    isParkedState,
    seed,
    setPosition,
    restorePersistedIfFresh,
    beginPark,
    endPark,
  }
}

module.exports = {
  TELEPORT_THRESHOLD_PX,
  createPositionOwner,
}
