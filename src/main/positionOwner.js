'use strict'

const { isSentinelOrInvalidPosition } = require('./displayGeometry')

const TELEPORT_THRESHOLD_PX = 120
const TELEPORT_MARGIN_PX = 12
const MIN_TELEPORT_DT_MS = 16
const FALL_GRAVITY_ACCEL_PX_S2 = 3000
const FALL_MAX_SPEED_PX_S = 1800

function getMaxSpeedPxPerSec(speedClass = 'walk') {
  switch (speedClass) {
    case 'zoomies':
      return 320
    case 'run':
      return 190
    case 'trot':
      return 145
    case 'fall':
      return FALL_MAX_SPEED_PX_S
    case 'drag':
      return 5000
    case 'walk':
    default:
      return 125
  }
}

function normalizePositionSrc(source = '') {
  if (source === 'fall' || source === 'gravity_fall' || source === 'drop_fall') return 'fall'
  if (source.startsWith('window:move') || source === 'flushMove') return 'tween'
  if (source === 'resync' || source === 'watchdog-resync') return 'resync'
  if (source === 'follow') return 'follow'
  if (source.startsWith('window:mode') || source === 'drag-end') return 'drag-end'
  if (source === 'clamp') return 'clamp'
  if (source.startsWith('display') || source.startsWith('restore:')) return 'display-change'
  return 'other'
}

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
  onForeignDragWriteLog = null,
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
  let dragActive = false
  let recentNonDragWrites = []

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
    source,
    {
      isDragging = false,
      isFalling = false,
      force = false,
      persist = false,
      throttledPersist = false,
      skipApply = false,
      reason = '',
      speedClass = 'walk',
      nowMs = Date.now(),
    } = {}
  ) {
    if (!source || typeof source !== 'string') {
      throw new Error('[positionOwner] setPosition requires a mandatory src string')
    }
    const guard = isSentinelOrInvalidPosition(x, y)
    if (guard.invalid) {
      return { ok: false, reason: guard.reason }
    }
    const rx = Math.round(x)
    const ry = Math.round(y)

    if (current.x !== null && current.y !== null && !isDragging && !force) {
      const rawDt = Math.max(0, nowMs - current.updatedAtMs)
      const effectiveDtSec = Math.max(MIN_TELEPORT_DT_MS, rawDt) / 1000
      const dx = Math.abs(rx - current.x)
      const dy = Math.abs(ry - current.y)
      const dist = Math.hypot(dx, dy)
      const srcTag = isFalling ? 'fall' : normalizePositionSrc(source)
      const effectiveSpeedClass = srcTag === 'fall' ? 'fall' : speedClass
      if (srcTag === 'fall') {
        const allowedY = FALL_MAX_SPEED_PX_S * effectiveDtSec + 0.5 * FALL_GRAVITY_ACCEL_PX_S2 * effectiveDtSec * effectiveDtSec + TELEPORT_MARGIN_PX
        if (dx > TELEPORT_MARGIN_PX || dy > allowedY) {
          onTeleportLog?.({
            src: 'fall',
            fromX: current.x,
            fromY: current.y,
            toX: rx,
            toY: ry,
            dt: rawDt,
            speedClass: 'fall',
            reason: reason || source,
          })
        }
      } else if (srcTag !== 'drag-end') {
        const maxAllowed = getMaxSpeedPxPerSec(effectiveSpeedClass) * effectiveDtSec + TELEPORT_MARGIN_PX
        if (dist > maxAllowed) {
          onTeleportLog?.({
            src: srcTag,
            fromX: current.x,
            fromY: current.y,
            toX: rx,
            toY: ry,
            dt: rawDt,
            speedClass: effectiveSpeedClass,
            reason: reason || source,
          })
        }
      }
    }

    if (!isDragging && !String(source).startsWith('window:mode') && source !== 'drag-end') {
      if (dragActive) {
        onForeignDragWriteLog?.({ src: source, phase: 'during_drag', x: rx, y: ry })
      } else {
        recentNonDragWrites.push({ src: source, atMs: nowMs, x: rx, y: ry })
        if (recentNonDragWrites.length > 10) recentNonDragWrites.shift()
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

  function beginDragSession(nowMs = Date.now()) {
    dragActive = true
    const cutoff = nowMs - 200
    for (const w of recentNonDragWrites) {
      if (w.atMs >= cutoff) {
        onForeignDragWriteLog?.({ src: w.src, phase: 'pre_drag_200ms', x: w.x, y: w.y })
      }
    }
    recentNonDragWrites = []
  }

  function endDragSession() {
    dragActive = false
  }

  return {
    getCurrent,
    isParkedState,
    seed,
    setPosition,
    restorePersistedIfFresh,
    beginPark,
    endPark,
    beginDragSession,
    endDragSession,
  }
}

module.exports = {
  TELEPORT_THRESHOLD_PX,
  createPositionOwner,
}
