'use strict'

/**
 * Rate-limits repeated log lines of the same key to at most 1 per windowMs (default 1000ms),
 * appending `(xN)` when suppressed duplicates occur.
 */
function createLogRateLimiter({ windowMs = 1000, nowFn = () => Date.now() } = {}) {
  const entries = new Map()

  function log(key, message, emitFn = console.log) {
    const now = nowFn()
    const prev = entries.get(key)
    if (!prev || now - prev.lastEmitAt >= windowMs) {
      const suppressed = prev ? prev.suppressed : 0
      entries.set(key, { lastEmitAt: now, suppressed: 0 })
      const suffix = suppressed > 0 ? ` (x${suppressed + 1})` : ''
      emitFn(`${message}${suffix}`)
      return true
    }
    prev.suppressed += 1
    return false
  }

  function reset() {
    entries.clear()
  }

  return { log, reset }
}

module.exports = { createLogRateLimiter }
