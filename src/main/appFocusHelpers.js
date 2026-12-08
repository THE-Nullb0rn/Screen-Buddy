'use strict'

const crypto = require('crypto')

const OWN_WINDOW_MARKERS = [
  'Screen Buddy',
  'screen-buddy-overlay',
  'screen-buddy-bubbles',
  'screen-buddy-settings',
  'io.github.the-nullb0rn.screen-buddy',
]

/**
 * Determine whether a Hyprland activewindow event refers to one of our own windows
 * or has an empty class.
 * @param {string} winClass
 * @param {string} rawData
 * @returns {boolean}
 */
function isOwnHyprlandWindow(winClass, rawData = '') {
  if (!winClass || !winClass.trim()) return true
  const normalized = winClass.trim().toLowerCase()
  if (
    normalized === 'screen-buddy' ||
    normalized === 'screen buddy' ||
    normalized === 'io.github.the-nullb0rn.screen-buddy'
  ) {
    return true
  }
  for (const marker of OWN_WINDOW_MARKERS) {
    if (rawData.includes(marker)) return true
  }
  return false
}

/**
 * Parse Hyprland socket2 event and extract the active window class if eligible.
 * Ignores activewindowv2 (address only), empty classes, and own windows.
 * @param {string} event
 * @param {string} data
 * @returns {string|null}
 */
function parseHyprlandActiveWindowClass(event, data) {
  if (event !== 'activewindow') return null
  const raw = typeof data === 'string' ? data : ''
  const commaIdx = raw.indexOf(',')
  const winClass = (commaIdx >= 0 ? raw.slice(0, commaIdx) : raw).trim()
  if (isOwnHyprlandWindow(winClass, raw)) return null
  return winClass
}

/**
 * Track active Hyprland window class changes without storing or logging raw names/titles.
 */
function createAppFocusClassTracker() {
  let lastClassHash = null

  return {
    onHyprlandEvent(event, data) {
      const winClass = parseHyprlandActiveWindowClass(event, data)
      if (!winClass) return { changed: false }
      const nextHash = crypto.createHash('sha256').update(winClass).digest('hex')
      if (nextHash === lastClassHash) {
        return { changed: false }
      }
      lastClassHash = nextHash
      return { changed: true }
    },
    reset() {
      lastClassHash = null
    },
  }
}

module.exports = {
  isOwnHyprlandWindow,
  parseHyprlandActiveWindowClass,
  createAppFocusClassTracker,
}
