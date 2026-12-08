const test = require('node:test')
const assert = require('node:assert/strict')

const { createMoveWatchdog } = require('../src/main/appLifecycleHelpers')
const {
  NORMAL_CAT_CX,
  NORMAL_CAT_CY,
  getDefaultMascotPosition,
  isSentinelOrInvalidPosition,
  resolveOverlayWindowPosition,
} = require('../src/main/displayGeometry')

test('isSentinelOrInvalidPosition rejects non-finite, offscreen sentinel, and (0,0) coordinates', () => {
  assert.deepEqual(isSentinelOrInvalidPosition(Number.NaN, 100), { invalid: true, reason: 'non_finite' })
  assert.deepEqual(isSentinelOrInvalidPosition(100, undefined), { invalid: true, reason: 'non_finite' })
  assert.deepEqual(isSentinelOrInvalidPosition(-3000, -3000), { invalid: true, reason: 'sentinel_offscreen' })
  assert.deepEqual(isSentinelOrInvalidPosition(0, 0), { invalid: true, reason: 'sentinel_zero' })
  assert.deepEqual(isSentinelOrInvalidPosition(0, 0, { allowZeroZero: true }), { invalid: false, reason: null })
  assert.deepEqual(isSentinelOrInvalidPosition(0, 941), { invalid: false, reason: null })
  assert.deepEqual(isSentinelOrInvalidPosition(1680, 941), { invalid: false, reason: null })
})

test('resolveOverlayWindowPosition treats (0,0) and offscreen sentinel as unset and restores default dock position', () => {
  const primary = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1,
  }
  const expected = getDefaultMascotPosition(primary)

  const fromZero = resolveOverlayWindowPosition({
    displays: [primary],
    primaryDisplay: primary,
    savedPosition: { x: 0, y: 0 },
  })
  assert.equal(fromZero.reason, 'default')
  assert.equal(fromZero.x, expected.x)
  assert.equal(fromZero.y, expected.y)

  const fromParked = resolveOverlayWindowPosition({
    displays: [primary],
    primaryDisplay: primary,
    savedPosition: { x: -3000, y: -3000 },
  })
  assert.equal(fromParked.reason, 'default')
  assert.equal(fromParked.x, expected.x)
  assert.equal(fromParked.y, expected.y)
})

test('createMoveWatchdog detects >2s walk-in-place divergence, logs once/min, and skips when paused/dragged/normal', () => {
  const wd = createMoveWatchdog({ stallThresholdMs: 2000, logCooldownMs: 60000 })

  // Rate limit dropped-move logs to once per 60s
  const d1 = wd.recordDrop('drag_mode', { x: 100, y: 900 }, 1000)
  const d2 = wd.recordDrop('drag_mode', { x: 120, y: 900 }, 2500)
  const d3 = wd.recordDrop('drag_mode', { x: 140, y: 900 }, 62000)
  assert.equal(d1.shouldLog, true)
  assert.equal(d2.shouldLog, false)
  assert.equal(d3.shouldLog, true)

  // Seed native window at x=1600, y=941
  wd.recordNativePosition(1600, 941, 10_000)

  // Renderer walks away from x=1600+80 -> x=1520, x=1420 while native stays at 1600
  wd.recordRendererWalkState({ x: 1520 + NORMAL_CAT_CX, y: 941 + NORMAL_CAT_CY, walking: true, catCx: NORMAL_CAT_CX, catCy: NORMAL_CAT_CY, nowMs: 11_000 })
  assert.equal(wd.evaluate({ nowMs: 11_000 }).stalled, false)
  assert.equal(wd.evaluate({ nowMs: 12_500 }).stalled, false)

  // Guarded when paused, dragged, hidden, startupDelayPending, or not in mascot mode
  assert.equal(wd.evaluate({ nowMs: 13_500, isPaused: true }).stalled, false)
  // Re-arm divergence after pause cleared
  wd.recordRendererWalkState({ x: 1420 + NORMAL_CAT_CX, y: 941 + NORMAL_CAT_CY, walking: true, catCx: NORMAL_CAT_CX, catCy: NORMAL_CAT_CY, nowMs: 20_000 })
  assert.equal(wd.evaluate({ nowMs: 22_100, windowMode: 'mascot' }).stalled, true)

  // First log fires immediately; a second divergence within 60s re-syncs without re-logging
  wd.recordRendererWalkState({ x: 1320 + NORMAL_CAT_CX, y: 941 + NORMAL_CAT_CY, walking: true, catCx: NORMAL_CAT_CX, catCy: NORMAL_CAT_CY, nowMs: 22_200 })
  const res2 = wd.evaluate({ nowMs: 25_000 })
  assert.equal(res2.stalled, true)
  assert.equal(res2.shouldLog, false)
  assert.equal(res2.lastDropReason, 'drag_mode')

  // After native moves to match target, watchdog clears
  wd.recordNativePosition(1320, 941, 25_100)
  wd.recordRendererWalkState({ x: 1320 + NORMAL_CAT_CX, y: 941 + NORMAL_CAT_CY, walking: true, catCx: NORMAL_CAT_CX, catCy: NORMAL_CAT_CY, nowMs: 25_200 })
  assert.equal(wd.evaluate({ nowMs: 30_000 }).stalled, false)
})
