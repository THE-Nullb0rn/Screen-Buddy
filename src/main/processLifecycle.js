'use strict'

/**
 * Pure lifecycle logging and EPIPE-safety helpers for the Electron main process.
 */

function formatQuitLog(reason = 'unknown', source = 'unknown') {
  return `[quit] reason=${reason} source=${source}`
}

function formatSignalLog(signal = 'UNKNOWN') {
  return `[signal] ${signal} received`
}

function formatCrashLog(kind = 'unknown', detail = '') {
  return `[crash] ${kind} ${detail}`.trim()
}

function createEpipeSafeHandler(onNonEpipe = null) {
  return (err) => {
    if (err && (err.code === 'EPIPE' || err.errno === -32)) {
      return false
    }
    if (typeof onNonEpipe === 'function') {
      onNonEpipe(err)
    }
    return true
  }
}

function resolveLinuxGpuConfig({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'linux') {
    return { hardwareAcceleration: true, reason: 'platform-default', useInProcessGpu: false }
  }
  if (env?.SCREEN_BUDDY_HWACCEL === '1') {
    return { hardwareAcceleration: true, reason: 'env', useInProcessGpu: true }
  }
  return { hardwareAcceleration: false, reason: 'default', useInProcessGpu: false }
}

module.exports = {
  formatQuitLog,
  formatSignalLog,
  formatCrashLog,
  createEpipeSafeHandler,
  resolveLinuxGpuConfig,
}
