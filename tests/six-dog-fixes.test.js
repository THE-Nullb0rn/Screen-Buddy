'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

test('Item 1: CompanionIdlePhoto uses data-URL img (no canvas attribute reset wipe) and dog/cat crop boxes are non-empty', async () => {
  const { computeFrameCropBox } = await import('../src/renderer/src/companions/spritePreview.js')

  // Simulate dog frame 0 (24,140)-(184,292) inside 210x300
  const buf = new Uint8ClampedArray(210 * 300 * 4)
  for (let y = 140; y < 292; y++) {
    for (let x = 24; x < 184; x++) {
      buf[(y * 210 + x) * 4 + 3] = 255
    }
  }
  const dogCrop = computeFrameCropBox(buf, 210, 300, { alphaThreshold: 20, padding: 4, targetHeightPx: 136 })
  assert.equal(dogCrop.empty, false)
  assert.equal(dogCrop.drawW, 168)
  assert.equal(dogCrop.drawH, 160)

  const appearanceSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'settings', 'tabs', 'AppearanceTab.jsx'),
    'utf8'
  )
  assert.ok(appearanceSrc.includes("toDataURL('image/png')"), 'Preview must render via data URL img so React resize never wipes canvas')
  assert.ok(!appearanceSrc.includes('<canvas'), 'Preview must not use raw <canvas width={size.width}> that wipes on resize')
})

test('Item 2: Normal gravity fall (src=fall, dt 0-12ms, 13-15px steps) & drag release emit 0 TELEPORTs; 300px sideways jump emits TELEPORT', async () => {
  const { checkTeleportInvariant } = await import('../src/renderer/src/movementInvariants.js')
  const { createPositionOwner } = require('../src/main/positionOwner.js')

  const teleports = []
  const owner = createPositionOwner({
    onTeleportLog: (evt) => teleports.push(evt),
  })
  owner.seed(500, 400, 'startup', 1000)

  // Normal drag release
  owner.setPosition(500, 450, 'window:mode:mascot', { isDragging: true, nowMs: 1050 })
  assert.equal(teleports.length, 0)

  // Normal fall with 14px vertical steps and 2ms-12ms IPC gaps (src=fall / isFalling=true)
  let y = 450
  let t = 1052
  for (let i = 0; i < 20; i++) {
    y += 14
    t += (i % 2 === 0 ? 2 : 12)
    owner.setPosition(500, y, 'fall', { isFalling: true, nowMs: t })
  }
  assert.equal(teleports.length, 0, 'Normal gravity fall must produce 0 TELEPORTs')

  // Minimum 16ms dt prevents 0-2ms false alarms on normal walk
  assert.equal(
    checkTeleportInvariant({ prevX: 500, prevY: 940, nextX: 512, nextY: 940, dtMs: 1, src: 'tween', speedClass: 'walk' }),
    null
  )

  // Synthetic 300px sideways jump emits TELEPORT
  owner.setPosition(800, y, 'window:move', { isFalling: false, nowMs: t + 16 })
  assert.equal(teleports.length, 1)
  assert.equal(teleports[0].src, 'tween')

  // Sideways jump even during fall emits TELEPORT
  const sideFall = checkTeleportInvariant({ prevX: 500, prevY: 500, nextX: 800, nextY: 514, dtMs: 16, src: 'fall', speedClass: 'fall' })
  assert.ok(sideFall && sideFall.invariant === 'TELEPORT')
})

test('Item 4: 60-minute dog behaviour simulation meets natural distribution and satisfies movement invariants', async () => {
  const { simulateDogBehavior60Min, createDogBehaviorStateMachine, DOG_BEHAVIOR_CONFIG } = await import('../src/renderer/src/dogBehavior.js')
  const { createMovementInvariantModel } = await import('../src/renderer/src/movementInvariants.js')

  for (const profile of ['constantly_typing', 'idle_awake', 'occasional_mouse']) {
    const sim = simulateDogBehavior60Min({ profile })
    console.log(`[dog-sim] ${JSON.stringify(sim)}`)
    assert.ok(sim.moveSharePct >= 34 && sim.moveSharePct <= 46, `${profile} moveShare=${sim.moveSharePct}%`)
    assert.ok(sim.actionSharePct >= 28 && sim.actionSharePct <= 40, `${profile} actionShare=${sim.actionSharePct}%`)
    assert.ok(sim.restSharePct >= 20 && sim.restSharePct <= 30, `${profile} restShare=${sim.restSharePct}%`)
    assert.ok(sim.longestIdleMs <= 8000, `${profile} longestIdleMs=${sim.longestIdleMs}`)
    assert.ok(sim.sharesPct.walk > sim.sharesPct.trot && sim.sharesPct.trot > sim.sharesPct.run)
    assert.ok(sim.maxStretchMs.sitwag <= 15000)
  }

  // Verify 500 state transitions: no two sits in a row, no back-to-back long walks, sits 5-15s, idle <=8s, invariants pass
  const sm = createDogBehaviorStateMachine({ nowMs: 0 })
  const invModel = createMovementInvariantModel({ legacyMode: false })
  let dogX = 900
  let now = 0
  let prev = null
  for (let i = 0; i < 500; i++) {
    const step = sm.pickNext({ now, dogX, minX: 80, maxX: 1840 })
    if (prev?.state === 'sitwag') {
      assert.notEqual(step.state, 'sitwag', 'never two sits in a row')
    }
    if (prev?.state === 'walk' && prev.dwellMs >= DOG_BEHAVIOR_CONFIG.longWalkThresholdMs) {
      assert.notEqual(step.state, 'walk', 'never two long walks back-to-back')
    }
    if (step.state === 'sitwag') {
      assert.ok(step.dwellMs >= 5000 && step.dwellMs <= 15000, `sitwag dwell=${step.dwellMs}`)
    }
    if (step.state === 'idle') {
      assert.ok(step.dwellMs <= 8000, `idle dwell=${step.dwellMs}`)
    }
    if (step.category === 'move') {
      assert.equal(invModel.applyEvent({ type: 'start_roam', anim: step.anim, targetX: step.targetX, dtMs: 50 }), null)
      dogX = step.targetX
    } else {
      assert.equal(invModel.applyEvent({ type: 'tick', dtMs: 50 }), null)
    }
    prev = step
    now += step.dwellMs
  }
})

test('Dog state machine zoomies: interval timing, wake 30% roll (5-15s), pant counts as sit, toggle off, and cancel', async () => {
  const {
    createDogBehaviorStateMachine,
    ZOOMIES_MIN_INTERVAL_MS,
    ZOOMIES_MAX_INTERVAL_MS,
    ZOOMIES_DEV_MIN_INTERVAL_MS,
    ZOOMIES_DEV_MAX_INTERVAL_MS,
    ZOOMIES_PANT_DURATION_MS,
    ZOOMIES_WAKE_DELAY_MIN_MS,
    ZOOMIES_WAKE_DELAY_MAX_MS,
  } = await import('../src/renderer/src/dogBehavior.js')

  // Normal mode schedules 4-10 min
  const smNormal = createDogBehaviorStateMachine({ nowMs: 1000, developerMode: false, rand: () => 0.5 })
  const normalDelay = smNormal.getZoomiesSchedule().nextZoomiesAtMs - 1000
  assert.ok(normalDelay >= ZOOMIES_MIN_INTERVAL_MS && normalDelay <= ZOOMIES_MAX_INTERVAL_MS)

  // Developer mode schedules 20-40 s
  const smDev = createDogBehaviorStateMachine({ nowMs: 1000, developerMode: true, rand: () => 0.0 })
  const devDelay = smDev.getZoomiesSchedule().nextZoomiesAtMs - 1000
  assert.equal(devDelay, ZOOMIES_DEV_MIN_INTERVAL_MS)
  assert.ok(devDelay <= ZOOMIES_DEV_MAX_INTERVAL_MS)

  // Toggle off (zoomiesAllowed=false) never picks zoomies even when due
  const blocked = smDev.pickNext({ now: 25000, dogX: 900, zoomiesAllowed: false, rand: () => 0.5 })
  assert.notEqual(blocked.state, 'zoomies')

  // Due + allowed triggers zoomies with 4s pant
  const z = smDev.pickNext({ now: 25000, dogX: 900, zoomiesAllowed: true, rand: () => 0.5 })
  assert.equal(z.state, 'zoomies')
  assert.equal(z.anim, 'run')
  assert.equal(z.pantDurationMs, ZOOMIES_PANT_DURATION_MS)
  assert.equal(z.zoomiesReason, 'interval')

  // Completing zoomies records sitwag pant -> next step is NEVER sitwag
  smDev.recordZoomiesCompleted({ now: 29000, rand: () => 0.5 })
  assert.equal(smDev.getState().currentState, 'sitwag')
  for (let i = 0; i < 20; i++) {
    const afterPant = smDev.pickNext({ now: 29500, dogX: 900, zoomiesAllowed: false, rand: () => (i / 20) })
    assert.notEqual(afterPant.state, 'sitwag', 'no normal sit right after zoomie pant')
    smDev.recordZoomiesCompleted({ now: 29000, rand: () => 0.5 })
  }

  // Wake roll: 30% chance schedules 5-15 s later; 0.31 does not
  const smWake = createDogBehaviorStateMachine({ nowMs: 0, developerMode: false, rand: () => 0.9 })
  assert.equal(smWake.scheduleWakeZoomie({ now: 1000, enabled: false, rand: () => 0.0 }).scheduled, false)
  assert.equal(smWake.scheduleWakeZoomie({ now: 1000, enabled: true, rand: () => 0.31 }).scheduled, false)
  const scheduled = smWake.scheduleWakeZoomie({ now: 1000, enabled: true, rand: () => 0.1 })
  assert.equal(scheduled.scheduled, true)
  assert.ok(scheduled.delayMs >= ZOOMIES_WAKE_DELAY_MIN_MS && scheduled.delayMs <= ZOOMIES_WAKE_DELAY_MAX_MS)
  const wakeZoom = smWake.pickNext({ now: scheduled.atMs + 1, dogX: 900, zoomiesAllowed: true, rand: () => 0.5 })
  assert.equal(wakeZoom.state, 'zoomies')
  assert.equal(wakeZoom.zoomiesReason, 'wake')

  // Cancel clears pending zoomie state
  smWake.cancelZoomies({ now: scheduled.atMs + 500, rand: () => 0.5 })
  assert.equal(smWake.getState().currentState, 'idle')
  assert.equal(smWake.getZoomiesSchedule().wakeZoomiePendingAtMs, null)
})

test('Item 5 & 6: Drag ghost guards present in Mascot.jsx and logRateLimiter caps repeated lines to 1/s with count', () => {
  const mascotSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'Mascot.jsx'),
    'utf8'
  )
  assert.ok(mascotSrc.includes('!dragging && moodEnabled'))
  assert.ok(mascotSrc.includes('dragContainerHidden'))
  assert.ok(mascotSrc.includes("dumpDragDomElements('pickup+100ms')"))
  assert.ok(mascotSrc.includes("dumpDragDomElements('release+100ms')"))
  assert.ok(mascotSrc.includes("dumpDragDomElements('release+300ms')"))

  const { createLogRateLimiter } = require('../src/main/logRateLimiter.js')
  let fakeNow = 1000
  const emitted = []
  const limiter = createLogRateLimiter({ windowMs: 1000, nowFn: () => fakeNow })
  assert.equal(limiter.log('k', 'msg', (m) => emitted.push(m)), true)
  fakeNow = 1100
  assert.equal(limiter.log('k', 'msg', (m) => emitted.push(m)), false)
  fakeNow = 1200
  assert.equal(limiter.log('k', 'msg', (m) => emitted.push(m)), false)
  fakeNow = 2100
  assert.equal(limiter.log('k', 'msg', (m) => emitted.push(m)), true)
  assert.deepEqual(emitted, ['msg', 'msg (x3)'])
})

test('Follow-up 2/3/4: client epoch guard, drop_fall src, and hasShadow=false with null/destroyed guard', () => {
  // Verify epoch, drop_fall, and hasShadow=false wiring
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8')
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8')
  assert.ok(mainSrc.includes('hasShadow: false') && mainSrc.includes('setHasShadow(false)'))
  assert.ok(!/if\s*\(\s*typeof\s+mainWindow\.setHasShadow/.test(mainSrc), 'all setHasShadow sites must guard null/destroyed mainWindow')
  assert.ok(mainSrc.includes("const isFallMove = moveKind === 'drop_fall' || moveGate.dropFallApproved"))
  assert.ok(mainSrc.includes('stale_client_epoch'))
  assert.ok(preloadSrc.includes('bumpMovementEpoch'))
  assert.ok(preloadSrc.includes("safeSend('window:move', x, y, moveKind, epoch)"))
})
