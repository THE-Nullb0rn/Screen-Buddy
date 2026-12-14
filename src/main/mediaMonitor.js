/**
 * screen-buddy — Media monitor (playerctl integration)
 *
 * Spawns `playerctl --follow metadata` to detect media playback changes
 * in real time. Emits callbacks when playback starts, pauses, stops, or
 * the track changes.
 *
 * Handles the case where no media player is running gracefully — retries
 * automatically after a short delay.
 *
 * Usage:
 *   const mediaMonitor = require('./mediaMonitor')
 *   mediaMonitor.start(({ playing, artist, title }) => { ... })
 *   // later:
 *   mediaMonitor.stop()
 */

'use strict'

const { spawn, execFile } = require('child_process')

// How long to wait before retrying when playerctl exits (no player found)
const RETRY_DELAY_MS = 5000
// Periodic verification while playing on Linux so exited players don't leave playing=true
const RECHECK_INTERVAL_MS = 10000
// Safety-net reconcile interval (every 8s) so missed playerctl --follow events converge
const RECONCILE_INTERVAL_MS = 8000

let childProcess = null
let retryTimer = null
let statusRecheckTimer = null
let statusRecheckInFlight = false
let reconcileTimer = null
let reconcileInFlight = false
let callback = null
let stopped = false

// Last emitted state — used for deduplication
let lastState = { playing: false, artist: '', title: '' }

function formatMediaSummary(state) {
  const s = state || { playing: false, artist: '', title: '' }
  return `playing=${Boolean(s.playing)} artist="${s.artist || ''}" title="${s.title || ''}"`
}

function shouldReconcileMediaState(prevState, queriedState) {
  const prev = prevState || { playing: false, artist: '', title: '' }
  const next = {
    playing: Boolean(queriedState?.playing),
    artist: String(queriedState?.artist || ''),
    title: String(queriedState?.title || ''),
  }
  const changed =
    prev.playing !== next.playing ||
    prev.artist !== next.artist ||
    prev.title !== next.title
  return { changed, nextState: next }
}

/**
 * Parse a single line of playerctl output.
 * Expected format: "status||artist||title"
 * where status is "Playing", "Paused", or "Stopped".
 * A blank line (emitted by `playerctl --follow` when a player vanishes) resets playback to stopped.
 */
function parseLine(line) {
  if (typeof line !== 'string') return null
  const trimmed = line.trim()
  if (!trimmed) {
    return {
      playing: false,
      artist: '',
      title: '',
    }
  }

  const parts = trimmed.split('||')
  if (parts.length < 3) return null

  const status = parts[0].trim()
  const artist = parts[1].trim()
  const title = parts.slice(2).join('||').trim()

  return {
    playing: status === 'Playing',
    artist: artist || '',
    title: title || '',
  }
}

/**
 * Check whether `playerctl -a status` stdout reports at least one playing player.
 * @param {string} stdout
 * @returns {boolean}
 */
function hasPlayingStatus(stdout) {
  if (typeof stdout !== 'string') return false
  return stdout
    .split(/\r?\n/)
    .some((line) => line.trim() === 'Playing')
}

function stopStatusRecheck() {
  if (statusRecheckTimer) {
    clearInterval(statusRecheckTimer)
    statusRecheckTimer = null
  }
  statusRecheckInFlight = false
}

function ensureStatusRecheck() {
  if (stopped || process.platform !== 'linux' || !lastState.playing || statusRecheckTimer) {
    return
  }
  statusRecheckTimer = setInterval(() => {
    if (stopped || !lastState.playing || statusRecheckInFlight) return
    statusRecheckInFlight = true
    execFile('playerctl', ['-a', 'status'], { timeout: 3000 }, (err, stdout) => {
      statusRecheckInFlight = false
      if (stopped || !lastState.playing) return
      if (err || !hasPlayingStatus(stdout)) {
        console.log('[media] playerctl -a status check found no playing player — clearing state')
        emitIfChanged({ playing: false, artist: '', title: '' })
      }
    })
  }, RECHECK_INTERVAL_MS)
  if (statusRecheckTimer.unref) {
    statusRecheckTimer.unref()
  }
}

/**
 * Emit a state update if it differs from the last emitted state.
 */
function emitIfChanged(state) {
  if (!callback) return

  if (
    state.playing === lastState.playing &&
    state.artist === lastState.artist &&
    state.title === lastState.title
  ) {
    return // No change — skip
  }

  lastState = { ...state }
  if (lastState.playing) {
    ensureStatusRecheck()
  } else {
    stopStatusRecheck()
  }
  console.log(
    `[media] Status: playing=${state.playing}, artist="${state.artist}", title="${state.title}"`
  )
  callback(state)
}

function stopReconcileTimer() {
  if (reconcileTimer) {
    clearInterval(reconcileTimer)
    reconcileTimer = null
  }
  reconcileInFlight = false
}

function runReconcileOnce() {
  if (stopped || process.platform !== 'linux' || reconcileInFlight) return
  reconcileInFlight = true
  execFile('playerctl', ['-a', 'status'], { timeout: 3000 }, (statusErr, statusStdout) => {
    if (stopped) {
      reconcileInFlight = false
      return
    }
    if (statusErr || !hasPlayingStatus(statusStdout)) {
      reconcileInFlight = false
      const { changed, nextState } = shouldReconcileMediaState(lastState, { playing: false, artist: '', title: '' })
      if (changed) {
        console.log(`[media] reconcile: ${formatMediaSummary(lastState)} -> ${formatMediaSummary(nextState)}`)
        emitIfChanged(nextState)
      }
      return
    }
    execFile(
      'playerctl',
      ['metadata', '--format', '{{status}}||{{artist}}||{{title}}'],
      { timeout: 3000 },
      (metaErr, metaStdout) => {
        reconcileInFlight = false
        if (stopped) return
        const parsed = !metaErr ? parseLine(String(metaStdout || '').split(/\r?\n/)[0] || '') : null
        const queried = parsed && parsed.playing
          ? parsed
          : { playing: true, artist: lastState.artist || '', title: lastState.title || '' }
        const { changed, nextState } = shouldReconcileMediaState(lastState, queried)
        if (changed) {
          console.log(`[media] reconcile: ${formatMediaSummary(lastState)} -> ${formatMediaSummary(nextState)}`)
          emitIfChanged(nextState)
        }
      }
    )
  })
}

function startReconcileTimer() {
  if (stopped || process.platform !== 'linux' || reconcileTimer) return
  reconcileTimer = setInterval(runReconcileOnce, RECONCILE_INTERVAL_MS)
  if (reconcileTimer.unref) {
    reconcileTimer.unref()
  }
}

/**
 * Spawn the playerctl child process and wire up event handlers.
 */
function spawnPlayerctl() {
  if (stopped || childProcess) return

  // Clear any pending retry
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }

  try {
    childProcess = spawn('playerctl', [
      '--follow',
      'metadata',
      '--format',
      '{{status}}||{{artist}}||{{title}}',
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    console.warn('[media] Failed to spawn playerctl:', err.message)
    scheduleRetry()
    return
  }

  let buffer = ''

  childProcess.stdout.on('data', (data) => {
    buffer += data.toString()

    // Process complete lines
    const lines = buffer.split('\n')
    // Keep the last incomplete line in the buffer (capped to 4KB to prevent unbounded growth)
    buffer = lines.pop() || ''
    if (buffer.length > 4096) {
      buffer = ''
    }

    for (const line of lines) {
      const state = parseLine(line)
      if (state) {
        emitIfChanged(state)
      }
    }
  })

  childProcess.stderr.on('data', (data) => {
    const msg = data.toString().trim()
    if (msg) {
      if (msg.includes('No player') || msg.includes('unable to list player names')) {
        emitIfChanged({ playing: false, artist: '', title: '' })
      } else {
        console.warn('[media] playerctl stderr:', msg)
      }
    }
  })

  childProcess.on('error', (err) => {
    console.warn('[media] playerctl process error:', err.message)
    childProcess = null
    // Emit stopped state
    emitIfChanged({ playing: false, artist: '', title: '' })
    scheduleRetry()
  })

  childProcess.on('close', (code) => {
    childProcess = null
    if (stopped) return

    console.log(`[media] playerctl exited code=${code}, restarting in ${RETRY_DELAY_MS}ms`)
    // Emit stopped state when playerctl exits
    emitIfChanged({ playing: false, artist: '', title: '' })
    scheduleRetry()
  })

  console.log('[media] playerctl monitor started (pid:', childProcess.pid, ')')
}

/**
 * Schedule a retry to re-spawn playerctl after a delay.
 */
function scheduleRetry() {
  if (stopped || retryTimer || childProcess) return // Already scheduled or running

  retryTimer = setTimeout(() => {
    retryTimer = null
    spawnPlayerctl()
  }, RETRY_DELAY_MS)
}

let winHelper = null

/**
 * Start monitoring media playback.
 * @param {Function} cb — called with { playing: boolean, artist: string, title: string, app?: string }
 */
function start(cb) {
  callback = cb
  stopped = false
  lastState = { playing: false, artist: '', title: '' }
  if (process.platform === 'win32') {
    winHelper = require('./winMediaFullscreenHelper')
    winHelper.start({
      onMedia: (state) => emitIfChanged(state),
    })
    return
  }
  if (process.platform !== 'linux') {
    if (typeof callback === 'function') {
      callback({ ...lastState })
    }
    return
  }
  spawnPlayerctl()
  startReconcileTimer()
}

/**
 * Get current media playback state.
 * @returns {{ playing: boolean, artist: string, title: string }}
 */
function getStatus() {
  if (process.platform === 'win32' && winHelper) {
    return winHelper.getMediaStatus()
  }
  return { ...lastState }
}

/**
 * Stop monitoring and clean up the child process.
 */
function stop() {
  stopped = true
  stopStatusRecheck()
  stopReconcileTimer()

  if (process.platform === 'win32' && winHelper) {
    winHelper.stop()
    callback = null
    return
  }

  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }

  if (childProcess) {
    try {
      console.log('[media] Stopping playerctl monitor (pid:', childProcess.pid, ')')
      childProcess.kill('SIGTERM')
    } catch (_) {
      /* ignore kill error */
    }
    childProcess = null
  }

  lastState = { playing: false, artist: '', title: '' }
  callback = null
}

module.exports = { start, stop, getStatus, parseLine, hasPlayingStatus, shouldReconcileMediaState, formatMediaSummary }
