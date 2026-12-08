const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const {
  DEFAULT_STARTUP_DELAY_MS,
  resolveStartupDelayMs,
  evaluateDelayedShowAction,
} = require('../src/main/appLifecycleHelpers')
const {
  NORMAL_WIN_W,
  NORMAL_WIN_H,
  getDefaultMascotPosition,
  resolveOverlayWindowPosition,
} = require('../src/main/displayGeometry')

test('resolveStartupDelayMs honors --autostart + delayStartup and gates shortened delay to dev (!isPackaged)', () => {
  assert.equal(resolveStartupDelayMs({ isAutostart: false, delayStartup: true, isPackaged: false, env: { SCREEN_BUDDY_STARTUP_DELAY_MS: '250' } }), 0)
  assert.equal(resolveStartupDelayMs({ isAutostart: true, delayStartup: false, isPackaged: false, env: { SCREEN_BUDDY_STARTUP_DELAY_MS: '250' } }), 0)

  // Packaged builds always enforce the 10s delay regardless of env overrides
  assert.equal(
    resolveStartupDelayMs({ isAutostart: true, delayStartup: true, isPackaged: true, env: { SCREEN_BUDDY_STARTUP_DELAY_MS: '100' } }),
    DEFAULT_STARTUP_DELAY_MS
  )

  // Unpackaged dev runs can shorten the delay via SCREEN_BUDDY_STARTUP_DELAY_MS
  assert.equal(
    resolveStartupDelayMs({ isAutostart: true, delayStartup: true, isPackaged: false, env: { SCREEN_BUDDY_STARTUP_DELAY_MS: '350' } }),
    350
  )
  assert.equal(
    resolveStartupDelayMs({ isAutostart: true, delayStartup: true, isPackaged: false, env: { SCREEN_BUDDY_STARTUP_DELAY_MS: 'not-a-number' } }),
    DEFAULT_STARTUP_DELAY_MS
  )
  assert.equal(
    resolveStartupDelayMs({ isAutostart: true, delayStartup: true, isPackaged: false, env: {} }),
    DEFAULT_STARTUP_DELAY_MS
  )
})

test('evaluateDelayedShowAction handles shutdown, fullscreen/locked hidden state, and ready state', () => {
  assert.deepEqual(
    evaluateDelayedShowAction({ isShuttingDown: true, isQuitting: false, windowAlive: true, isHiddenByState: false }),
    { shouldShow: false, reason: 'unavailable' }
  )
  assert.deepEqual(
    evaluateDelayedShowAction({ isShuttingDown: false, isQuitting: true, windowAlive: true, isHiddenByState: false }),
    { shouldShow: false, reason: 'unavailable' }
  )
  assert.deepEqual(
    evaluateDelayedShowAction({ isShuttingDown: false, isQuitting: false, windowAlive: false, isHiddenByState: false }),
    { shouldShow: false, reason: 'unavailable' }
  )
  assert.deepEqual(
    evaluateDelayedShowAction({ isShuttingDown: false, isQuitting: false, windowAlive: true, isHiddenByState: true }),
    { shouldShow: false, reason: 'hidden_state_parked' }
  )
  assert.deepEqual(
    evaluateDelayedShowAction({ isShuttingDown: false, isQuitting: false, windowAlive: true, isHiddenByState: false }),
    { shouldShow: true, reason: 'ready' }
  )
})

test('resolveOverlayWindowPosition restores default dock floor-right when saved position is missing/invalid', () => {
  const primary = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1,
  }
  const expected = getDefaultMascotPosition(primary)

  const fromNull = resolveOverlayWindowPosition({
    displays: [primary],
    primaryDisplay: primary,
    savedPosition: null,
  })
  assert.equal(fromNull.ready, true)
  assert.equal(fromNull.usedFallback, false)
  assert.equal(fromNull.reason, 'default')
  assert.equal(fromNull.x, expected.x)
  assert.equal(fromNull.y, expected.y)

  const fromInvalid = resolveOverlayWindowPosition({
    displays: [primary],
    primaryDisplay: primary,
    savedPosition: { x: Number.NaN, y: undefined },
  })
  assert.equal(fromInvalid.reason, 'default')
  assert.equal(fromInvalid.x, expected.x)
  assert.equal(fromInvalid.y, expected.y)
})

test('resolveOverlayWindowPosition clamps offscreen/disconnected positions and picks valid display fallback', () => {
  const primary = {
    id: 10,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  }
  const secondary = {
    id: 20,
    bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
    workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
  }

  // Disconnected right monitor position clamps onto primary display workArea
  const clamped = resolveOverlayWindowPosition({
    displays: [primary],
    primaryDisplay: null,
    savedPosition: { x: 2500, y: 1200 },
    winWidth: NORMAL_WIN_W,
    winHeight: NORMAL_WIN_H,
  })
  assert.equal(clamped.ready, true)
  assert.equal(clamped.reason, 'clamped')
  assert.equal(clamped.display.id, 10)
  assert.equal(clamped.x, 1920 - NORMAL_WIN_W)
  assert.equal(clamped.y, 1080 - NORMAL_WIN_H)

  // When secondary display is added / connected, valid secondary saved position stays on secondary
  const restoredSecondary = resolveOverlayWindowPosition({
    displays: [primary, secondary],
    primaryDisplay: primary,
    savedPosition: { x: 2400, y: 1272 },
    winWidth: NORMAL_WIN_W,
    winHeight: NORMAL_WIN_H,
  })
  assert.equal(restoredSecondary.ready, true)
  assert.equal(restoredSecondary.reason, 'saved')
  assert.equal(restoredSecondary.display.id, 20)
  assert.equal(restoredSecondary.x, 2400)
  assert.equal(restoredSecondary.y, 1272)

  // Unready empty displays at early login -> safe fallback, then recovers once display arrives
  const earlyUnready = resolveOverlayWindowPosition({
    displays: [],
    primaryDisplay: { workArea: { x: 0, y: 0, width: 0, height: 0 } },
    savedPosition: null,
  })
  assert.equal(earlyUnready.ready, false)
  assert.equal(earlyUnready.usedFallback, true)
  assert.equal(earlyUnready.reason, 'no-displays-default')
})

test('computeEffectivePauseState treats startupDelayed as autoPaused', async () => {
  const mod = await import(pathToFileURL(path.resolve(__dirname, '../src/renderer/src/pauseState.js')).href)
  assert.equal(mod.computeEffectivePauseState({ startupDelayed: true }).autoPaused, true)
  assert.equal(mod.computeEffectivePauseState({ startupDelayed: false }).autoPaused, false)
})
