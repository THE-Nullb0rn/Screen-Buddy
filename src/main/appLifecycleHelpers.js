'use strict'

/**
 * Pure lifecycle, CLI, visibility-reason, screen-lock parsing, and Hyprland parking helpers.
 */

const SPECIAL_PARK_WORKSPACE = 'special:screenbuddy_parked'

/**
 * Check whether process argv includes the `--quit` CLI flag.
 * @param {string[]} [argv]
 * @returns {boolean}
 */
function hasQuitFlag(argv) {
  return Array.isArray(argv) && argv.includes('--quit')
}

/**
 * Build the shell command users can run on Linux to close Screen Buddy cleanly.
 * Returns null on non-Linux platforms (including Windows).
 *
 * @param {{ platform?: string, appImagePath?: string }} [options]
 * @returns {string|null}
 */
function formatLinuxQuitCommand({
  platform = process.platform,
  appImagePath = process.env.APPIMAGE,
} = {}) {
  if (platform !== 'linux') return null
  const trimmed = typeof appImagePath === 'string' ? appImagePath.trim() : ''
  if (trimmed) {
    const escaped = trimmed.replace(/(["\\$`])/g, '\\$1')
    return `"${escaped}" --quit`
  }
  return 'screen-buddy --quit'
}

/**
 * Track independent hide reasons (`fullscreen` and `locked`).
 * `ignoreFullscreen` disables fullscreen auto-pause only; lock handling stays active.
 *
 * @param {{ ignoreFullscreen?: boolean }} [options]
 */
function createHiddenStateTracker({ ignoreFullscreen = false } = {}) {
  const ignoreFs = Boolean(ignoreFullscreen)
  let fullscreen = false
  let locked = false

  const snapshot = () => ({
    fullscreen,
    locked,
    hidden: Boolean(fullscreen || locked),
  })

  return {
    isFullscreen: () => fullscreen,
    isLocked: () => locked,
    isHidden: () => Boolean(fullscreen || locked),
    setFullscreen(nextVal) {
      const target = ignoreFs ? false : Boolean(nextVal)
      const prev = snapshot()
      if (fullscreen === target) {
        return { changed: false, reasonChanged: false, ...prev, prevHidden: prev.hidden }
      }
      fullscreen = target
      const next = snapshot()
      return {
        changed: next.hidden !== prev.hidden,
        reasonChanged: true,
        prevHidden: prev.hidden,
        ...next,
      }
    },
    setLocked(nextVal) {
      const target = Boolean(nextVal)
      const prev = snapshot()
      if (locked === target) {
        return { changed: false, reasonChanged: false, ...prev, prevHidden: prev.hidden }
      }
      locked = target
      const next = snapshot()
      return {
        changed: next.hidden !== prev.hidden,
        reasonChanged: true,
        prevHidden: prev.hidden,
        ...next,
      }
    },
    getState: snapshot,
  }
}

/**
 * Parse output from `hyprctl -j locked`.
 *
 * @param {string} stdout
 * @returns {{ ok: boolean, locked: boolean }}
 */
function parseHyprlandLockedOutput(stdout) {
  if (typeof stdout !== 'string') return { ok: false, locked: false }
  const trimmed = stdout.trim()
  if (!trimmed) return { ok: false, locked: false }
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && typeof parsed.locked === 'boolean') {
      return { ok: true, locked: parsed.locked }
    }
  } catch (_) {
    /* ignore malformed JSON */
  }
  return { ok: false, locked: false }
}

/**
 * Verify whether a Hyprland client is genuinely off all visible displays
 * or parked onto the special workspace.
 *
 * @param {{ at?: number[], size?: number[], workspace?: { id?: number, name?: string } } | null} client
 * @param {Array<{ bounds?: { x: number, y: number, width: number, height: number }, workArea?: { x: number, y: number, width: number, height: number } }>} [displays]
 * @returns {boolean}
 */
function isClientOffscreen(client, displays = []) {
  if (!client || typeof client !== 'object') return true
  const wsName = String(client.workspace?.name || '')
  const wsId = client.workspace?.id
  if (wsName === SPECIAL_PARK_WORKSPACE || wsName.startsWith('special:') || (typeof wsId === 'number' && wsId < 0)) {
    return true
  }

  const at = Array.isArray(client.at) ? client.at : null
  const size = Array.isArray(client.size) ? client.size : [160, 128]
  if (!at || at.length < 2 || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) {
    return false
  }
  const x = at[0]
  const y = at[1]
  const w = Number.isFinite(size[0]) && size[0] > 0 ? size[0] : 1
  const h = Number.isFinite(size[1]) && size[1] > 0 ? size[1] : 1

  const rects = []
  if (Array.isArray(displays)) {
    for (const d of displays) {
      if (d?.bounds && Number.isFinite(d.bounds.width) && Number.isFinite(d.bounds.height)) {
        rects.push(d.bounds)
      }
      if (d?.workArea && Number.isFinite(d.workArea.width) && Number.isFinite(d.workArea.height)) {
        rects.push(d.workArea)
      }
    }
  }

  if (rects.length === 0) {
    return x + w <= -1000 || y + h <= -1000
  }

  const overlapsAny = rects.some((r) => (
    x < r.x + r.width &&
    x + w > r.x &&
    y < r.y + r.height &&
    y + h > r.y
  ))
  return !overlapsAny
}

/**
 * Determine whether a programmatic window:move / window:mode call must be blocked.
 *
 * @param {{ isParked?: boolean, hidden?: boolean }} [state]
 * @returns {boolean}
 */
function shouldBlockWindowMoveWhileParked({ isParked = false, hidden = false } = {}) {
  return Boolean(isParked || hidden)
}

/**
 * Gate `window:move` updates when Stay put is active:
 * allows ONLY vertical gravity fall moves caused by a recent user drag-drop until landing.
 *
 * @param {{
 *   isParked?: boolean,
 *   hidden?: boolean,
 *   isStayPut?: boolean,
 *   isDropFall?: boolean,
 *   moveX?: number,
 *   moveY?: number,
 *   lastDrop?: { catX: number, catY: number, at: number } | null,
 *   nowMs?: number,
 * }} params
 * @returns {{ allowed: boolean, reason: string | null }}
 */
function evaluateStayPutMoveGate({
  isParked = false,
  hidden = false,
  isStayPut = false,
  isDropFall = false,
  hasApprovedDropMove = false,
  moveX = 0,
  moveY = 0,
  lastDrop = null,
  nowMs = Date.now(),
} = {}) {
  if (isParked || hidden) {
    return { allowed: false, reason: 'parked' }
  }
  if (!isStayPut) {
    return { allowed: true, reason: null }
  }
  if (
    (isDropFall || hasApprovedDropMove) &&
    lastDrop &&
    Number.isFinite(lastDrop.catX) &&
    Number.isFinite(lastDrop.catY) &&
    Number.isFinite(moveX) &&
    Number.isFinite(moveY) &&
    nowMs - (lastDrop.at || 0) <= 15000 &&
    Math.abs(Math.round(moveX) - Math.round(lastDrop.catX)) <= 2 &&
    Math.round(moveY) >= Math.round(lastDrop.catY) - 2
  ) {
    return { allowed: true, reason: 'drop_fall' }
  }
  return { allowed: false, reason: 'stay_put' }
}

/**
 * Deterministic pending-move & Stay put drop-fall gate coordinator.
 * Ensures an approved landing move queued while an earlier move is in-flight
 * is flushed before closing the drop-fall gate, without timeout guessing.
 */
function createDropFallQueueManager() {
  let isDropFallActive = false
  let lastUserDragDrop = null
  let pendingMove = null
  let moveInFlight = false
  let latestSeq = 0
  let inFlightSeq = 0
  let movementEpoch = 1

  return {
    recordUserDrop(catX, catY, nowMs = Date.now()) {
      if (Number.isFinite(catX) && Number.isFinite(catY)) {
        lastUserDragDrop = { catX: Math.round(catX), catY: Math.round(catY), at: nowMs }
      }
    },
    onDragStartMode() {
      isDropFallActive = false
      lastUserDragDrop = null
      pendingMove = null
      latestSeq++
      movementEpoch++
    },
    setDropFallState(active, { abort = false } = {}) {
      isDropFallActive = Boolean(active)
      if (isDropFallActive) return
      if (abort) {
        pendingMove = null
        lastUserDragDrop = null
        latestSeq++
        return
      }
      if (!pendingMove?.dropFallApproved && !moveInFlight) {
        lastUserDragDrop = null
      }
    },
    clearPending() {
      pendingMove = null
      latestSeq++
      if (!isDropFallActive && !moveInFlight) {
        lastUserDragDrop = null
      }
    },
    clearPendingOnly() {
      pendingMove = null
      latestSeq++
      movementEpoch++
    },
    isSeqStale(seq) {
      return Number.isFinite(seq) && seq < latestSeq
    },
    getMovementEpoch() {
      return movementEpoch
    },
    isEpochStale(epoch) {
      return Number.isFinite(epoch) && epoch !== movementEpoch
    },
    getLatestSeq() {
      return latestSeq
    },
    getInFlightSeq() {
      return inFlightSeq
    },
    acceptIncomingMove({ isParked = false, hidden = false, isStayPut = false, moveX, moveY, nowMs = Date.now() }) {
      const gate = evaluateStayPutMoveGate({
        isParked,
        hidden,
        isStayPut,
        isDropFall: isDropFallActive,
        moveX,
        moveY,
        lastDrop: lastUserDragDrop,
        nowMs,
      })
      if (!gate.allowed) {
        if (gate.reason === 'parked') {
          pendingMove = null
          isDropFallActive = false
          lastUserDragDrop = null
        } else if (!pendingMove?.dropFallApproved) {
          pendingMove = null
        }
        return { allowed: false, reason: gate.reason, dropFallApproved: false }
      }
      return { allowed: true, reason: gate.reason, dropFallApproved: gate.reason === 'drop_fall' }
    },
    enqueueMove(x, y, dropFallApproved = false, seq = null) {
      const nextSeq = Number.isFinite(seq) ? seq : (latestSeq + 1)
      if (nextSeq < latestSeq) {
        return { accepted: false, seq: latestSeq }
      }
      latestSeq = nextSeq
      pendingMove = { x, y, dropFallApproved: Boolean(dropFallApproved), seq: nextSeq }
      return { accepted: true, seq: nextSeq }
    },
    beginFlush({
      isShuttingDown = false,
      isParked = false,
      hidden = false,
      isStayPut = false,
      catCenterOffsetX = 0,
      catCenterOffsetY = 0,
      nowMs = Date.now(),
    }) {
      if (isShuttingDown || !pendingMove) {
        if (isShuttingDown) {
          pendingMove = null
          isDropFallActive = false
          lastUserDragDrop = null
        }
        return { action: 'noop' }
      }
      const gate = evaluateStayPutMoveGate({
        isParked,
        hidden,
        isStayPut,
        isDropFall: isDropFallActive,
        hasApprovedDropMove: Boolean(pendingMove.dropFallApproved),
        moveX: pendingMove.x + catCenterOffsetX,
        moveY: pendingMove.y + catCenterOffsetY,
        lastDrop: lastUserDragDrop,
        nowMs,
      })
      if (!gate.allowed) {
        pendingMove = null
        if (gate.reason === 'parked') {
          isDropFallActive = false
          lastUserDragDrop = null
        }
        return { action: 'blocked', reason: gate.reason }
      }
      if (moveInFlight) {
        return { action: 'wait' }
      }
      const next = pendingMove
      pendingMove = null
      if (Number.isFinite(next.seq) && next.seq < latestSeq) {
        return { action: 'noop' }
      }
      moveInFlight = true
      inFlightSeq = next.seq
      return { action: 'flush', x: next.x, y: next.y, dropFallApproved: next.dropFallApproved }
    },
    endFlush() {
      moveInFlight = false
      if (!isDropFallActive && !pendingMove) {
        lastUserDragDrop = null
      }
      return { hasPending: Boolean(pendingMove) }
    },
    getDebugState() {
      return {
        isDropFallActive,
        lastUserDragDrop,
        pendingMove,
        moveInFlight,
      }
    },
  }
}

/**
 * Dev-only fast timing switch (never enabled in packaged builds).
 *
 * @param {{ isPackaged?: boolean, env?: object }} [options]
 * @returns {boolean}
 */
function isFastTimingsEnv({ isPackaged = false, env = process.env } = {}) {
  if (isPackaged) return false
  return env?.SCREEN_BUDDY_FAST_TIMINGS === '1'
}

const DEFAULT_STARTUP_DELAY_MS = 10000
const MAX_DEV_STARTUP_DELAY_MS = 60000

/**
 * Determine how long to defer showing the overlay window on `--autostart`.
 * Uses `DEFAULT_STARTUP_DELAY_MS` (10s) in production, with a dev-only
 * `SCREEN_BUDDY_STARTUP_DELAY_MS` override when `!isPackaged`.
 *
 * @param {{
 *   isAutostart?: boolean,
 *   delayStartup?: boolean,
 *   isPackaged?: boolean,
 *   env?: object,
 * }} [options]
 * @returns {number}
 */
function resolveStartupDelayMs({
  isAutostart = false,
  delayStartup = false,
  isPackaged = true,
  env = process.env,
} = {}) {
  if (!isAutostart || !delayStartup) return 0
  if (!isPackaged && env && env.SCREEN_BUDDY_STARTUP_DELAY_MS !== undefined && env.SCREEN_BUDDY_STARTUP_DELAY_MS !== '') {
    const parsed = Number(env.SCREEN_BUDDY_STARTUP_DELAY_MS)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.min(MAX_DEV_STARTUP_DELAY_MS, Math.round(parsed))
    }
  }
  return DEFAULT_STARTUP_DELAY_MS
}

/**
 * Decide whether the overlay window should be shown now when the startup delay finishes.
 *
 * @param {{
 *   isShuttingDown?: boolean,
 *   isQuitting?: boolean,
 *   windowAlive?: boolean,
 *   isHiddenByState?: boolean,
 * }} [state]
 * @returns {{ shouldShow: boolean, reason: string }}
 */
function evaluateDelayedShowAction({
  isShuttingDown = false,
  isQuitting = false,
  windowAlive = false,
  isHiddenByState = false,
} = {}) {
  if (isShuttingDown || isQuitting || !windowAlive) {
    return { shouldShow: false, reason: 'unavailable' }
  }
  if (isHiddenByState) {
    return { shouldShow: false, reason: 'hidden_state_parked' }
  }
  return { shouldShow: true, reason: 'ready' }
}

/**
 * Track renderer walk state vs native window position to detect walk-in-place divergence
 * and rate-limit dropped-move and watchdog logs to once per minute.
 *
 * @param {{ stallThresholdMs?: number, logCooldownMs?: number }} [options]
 */
function createMoveWatchdog({ stallThresholdMs = 2000, logCooldownMs = 60000 } = {}) {
  let lastDropReason = null
  let lastDropAt = 0
  let lastDropTarget = null
  let lastDropLogAt = 0

  let lastNativeX = null
  let lastNativeY = null
  let lastNativeChangedAt = 0

  let rendererWalk = { walking: false, x: null, y: null, catCx: 80, catCy: 30, at: 0 }
  let lastTargetWinX = null
  let stalledSince = null
  let lastWatchdogLogAt = 0

  return {
    recordDrop(reason, target = null, nowMs = Date.now()) {
      lastDropReason = reason || 'unknown'
      lastDropAt = nowMs
      lastDropTarget = target ? { ...target } : null
      const shouldLog = lastDropLogAt === 0 || (nowMs - lastDropLogAt >= logCooldownMs)
      if (shouldLog) {
        lastDropLogAt = nowMs
      }
      return { shouldLog, reason: lastDropReason, at: lastDropAt }
    },
    recordNativePosition(wx, wy, nowMs = Date.now()) {
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) return
      const rx = Math.round(wx)
      const ry = Math.round(wy)
      if (lastNativeX === null || lastNativeY === null || rx !== lastNativeX || ry !== lastNativeY) {
        lastNativeX = rx
        lastNativeY = ry
        lastNativeChangedAt = nowMs
        stalledSince = null
      }
    },
    recordRendererWalkState({ x, y, walking, catCx = 80, catCy = 30, nowMs = Date.now() } = {}) {
      const isWalking = Boolean(walking)
      const hasCoords = Number.isFinite(x) && Number.isFinite(y)
      rendererWalk = {
        walking: isWalking,
        x: hasCoords ? Math.round(x) : null,
        y: hasCoords ? Math.round(y) : null,
        catCx,
        catCy,
        at: nowMs,
      }
      if (!isWalking || !hasCoords) {
        stalledSince = null
        lastTargetWinX = null
        return
      }
      const targetWinX = Math.round(x - catCx)
      const diverged = lastNativeX === null || Math.abs(targetWinX - lastNativeX) > 4
      const targetChanged = lastTargetWinX !== null && targetWinX !== lastTargetWinX
      lastTargetWinX = targetWinX
      if (diverged || targetChanged) {
        if (stalledSince === null) {
          stalledSince = nowMs
        }
      } else {
        stalledSince = null
      }
    },
    evaluate({
      nowMs = Date.now(),
      isPaused = false,
      isDragged = false,
      isHidden = false,
      startupDelayPending = false,
      windowMode = 'mascot',
    } = {}) {
      if (!rendererWalk.walking || isPaused || isDragged || isHidden || startupDelayPending || windowMode !== 'mascot') {
        stalledSince = null
        return { stalled: false, shouldLog: false }
      }
      if (stalledSince === null || rendererWalk.x === null || rendererWalk.y === null) {
        return { stalled: false, shouldLog: false }
      }
      const targetWinX = Math.round(rendererWalk.x - rendererWalk.catCx)
      if (lastNativeX !== null && Math.abs(targetWinX - lastNativeX) <= 4) {
        stalledSince = null
        return { stalled: false, shouldLog: false }
      }
      const stallElapsed = nowMs - stalledSince
      const nativeStillElapsed = lastNativeChangedAt > 0 ? (nowMs - lastNativeChangedAt) : stallElapsed
      if (stallElapsed >= stallThresholdMs && nativeStillElapsed >= stallThresholdMs) {
        const shouldLog = lastWatchdogLogAt === 0 || (nowMs - lastWatchdogLogAt >= logCooldownMs)
        if (shouldLog) {
          lastWatchdogLogAt = nowMs
        }
        stalledSince = nowMs
        return {
          stalled: true,
          shouldLog,
          stallMs: stallElapsed,
          targetCatX: rendererWalk.x,
          targetCatY: rendererWalk.y,
          lastDropReason,
          lastDropAt,
          lastDropTarget,
          lastNativeX,
          lastNativeY,
        }
      }
      return { stalled: false, shouldLog: false }
    },
    getState() {
      return {
        lastDropReason,
        lastDropAt,
        lastDropTarget,
        lastNativeX,
        lastNativeY,
        lastNativeChangedAt,
        rendererWalk: { ...rendererWalk },
        stalledSince,
      }
    },
  }
}

module.exports = {
  SPECIAL_PARK_WORKSPACE,
  DEFAULT_STARTUP_DELAY_MS,
  hasQuitFlag,
  formatLinuxQuitCommand,
  createHiddenStateTracker,
  parseHyprlandLockedOutput,
  isClientOffscreen,
  shouldBlockWindowMoveWhileParked,
  evaluateStayPutMoveGate,
  createDropFallQueueManager,
  createMoveWatchdog,
  isFastTimingsEnv,
  resolveStartupDelayMs,
  evaluateDelayedShowAction,
}
