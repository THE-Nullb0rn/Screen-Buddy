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
    isDropFall &&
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
 * Dev-only fast timing switch (never enabled in packaged builds).
 *
 * @param {{ isPackaged?: boolean, env?: object }} [options]
 * @returns {boolean}
 */
function isFastTimingsEnv({ isPackaged = false, env = process.env } = {}) {
  if (isPackaged) return false
  return env?.SCREEN_BUDDY_FAST_TIMINGS === '1'
}

module.exports = {
  SPECIAL_PARK_WORKSPACE,
  hasQuitFlag,
  formatLinuxQuitCommand,
  createHiddenStateTracker,
  parseHyprlandLockedOutput,
  isClientOffscreen,
  shouldBlockWindowMoveWhileParked,
  evaluateStayPutMoveGate,
  isFastTimingsEnv,
}
