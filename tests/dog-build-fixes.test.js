'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const { createPositionOwner } = require('../src/main/positionOwner.js')
const { createDropFallQueueManager } = require('../src/main/appLifecycleHelpers.js')

test('positionOwner: park then unpark restores current logical position and ignores stale persisted value', () => {
  const teleports = []
  const parks = []
  const applied = []
  const persisted = []

  const owner = createPositionOwner({
    applyNativePosition: (x, y, src) => applied.push({ x, y, src }),
    persistPosition: (x, y) => persisted.push({ x, y }),
    onTeleportLog: (evt) => teleports.push(evt),
    onParkLog: (evt) => parks.push(evt),
    persistThrottleMs: 500,
  })

  owner.seed(200, 941, 'startup', 1000)

  // Walk smoothly in small steps (<60px) to x=850
  for (let x = 250; x <= 850; x += 50) {
    owner.setPosition(x, 941, 'window:move', { throttledPersist: true, nowMs: 1000 + x })
  }
  assert.deepEqual(owner.getCurrent(), { x: 850, y: 941, source: 'window:move', updatedAtMs: 1850 })
  assert.equal(teleports.length, 0, 'Smooth walk must not trigger teleport log')

  // Stale persisted value (e.g. from t=1200 at x=200) must never override newer position
  const staleRes = owner.restorePersistedIfFresh(200, 941, 1200, 'stale-restore', 1900)
  assert.equal(staleRes.ok, false)
  assert.equal(staleRes.reason, 'stale_ignored')
  assert.equal(owner.getCurrent().x, 850)

  // Park then unpark restores current logical position (850, 941), NOT stale (200, 941)
  const anchor = owner.beginPark('fullscreen')
  assert.equal(anchor.x, 850)
  assert.equal(anchor.y, 941)
  const restored = owner.endPark('fullscreen')
  assert.equal(restored.x, 850)
  assert.equal(restored.y, 941)
  assert.equal(parks.length, 2)
  assert.equal(parks[0].action, 'hide')
  assert.equal(parks[1].action, 'show')

  // Vertical drop while falling (dx=0, dy=150) must NOT trigger teleport log
  owner.setPosition(850, 791, 'window:move', { isFalling: true, nowMs: 1950 })
  assert.equal(teleports.length, 0, 'Falling vertically must not trigger teleport log')

  // Unexpected >120px horizontal jump without drag triggers teleport log
  owner.setPosition(400, 941, 'unexpected-writer', { nowMs: 2000 })
  assert.equal(teleports.length, 1)
  assert.equal(teleports[0].src, 'unexpected-writer')
  assert.equal(teleports[0].fromX, 850)
  assert.equal(teleports[0].toX, 400)

  // Jump with isDragging=true does NOT trigger teleport log
  owner.setPosition(900, 941, 'window:mode:mascot', { isDragging: true, nowMs: 2100 })
  assert.equal(teleports.length, 1)
})

test('dogBehavior: follow state machine cooldowns, start conditions, retarget/give-up, linger, and dev 10x', async () => {
  const {
    createFollowStateMachine,
    getFollowCooldownMs,
    nextZoomiesDelayMs,
  } = await import('../src/renderer/src/dogBehavior.js')

  // Cooldown ranges per frequency
  assert.equal(getFollowCooldownMs({ frequency: 'often', rand: () => 0 }), 45000)
  assert.equal(getFollowCooldownMs({ frequency: 'often', rand: () => 1 }), 90000)
  assert.equal(getFollowCooldownMs({ frequency: 'sometimes', rand: () => 0 }), 180000)
  assert.equal(getFollowCooldownMs({ frequency: 'sometimes', rand: () => 1 }), 360000)
  assert.equal(getFollowCooldownMs({ frequency: 'rarely', rand: () => 0 }), 600000)
  assert.equal(getFollowCooldownMs({ frequency: 'rarely', rand: () => 1 }), 900000)
  assert.equal(getFollowCooldownMs({ isInitial: true, rand: () => 0 }), 30000)
  assert.equal(getFollowCooldownMs({ isInitial: true, rand: () => 1 }), 90000)

  // Developer mode divides cooldowns by 10 and zoomies are 20-40s
  assert.equal(getFollowCooldownMs({ frequency: 'sometimes', developerMode: true, rand: () => 0 }), 18000)
  assert.equal(nextZoomiesDelayMs(() => 0, true), 20000)
  assert.equal(nextZoomiesDelayMs(() => 1, true), 40000)

  const sm = createFollowStateMachine({
    frequency: 'often',
    developerMode: false,
    nowMs: 0,
    rand: () => 0, // initial cooldown = 30000ms
  })

  // Before cooldown -> stays in COOLDOWN
  assert.equal(
    sm.step({ nowMs: 20000, cursorX: 1000, dogX: 300, lastCursorMoveAtMs: 19500 }).action,
    'none'
  )

  // Cursor too close (<400px) -> stays in COOLDOWN
  assert.equal(
    sm.step({ nowMs: 31000, cursorX: 600, dogX: 300, lastCursorMoveAtMs: 30500 }).action,
    'none'
  )

  // Cursor stale (>4s since last move) -> stays in COOLDOWN
  assert.equal(
    sm.step({ nowMs: 31000, cursorX: 1100, dogX: 300, lastCursorMoveAtMs: 20000 }).action,
    'none'
  )

  // Valid start (>700px -> run, stops 120px short)
  const startRes = sm.step({
    nowMs: 31000,
    cursorX: 1100,
    dogX: 300,
    lastCursorMoveAtMs: 30500,
  })
  assert.equal(startRes.action, 'move')
  assert.equal(startRes.anim, 'run')
  assert.equal(startRes.targetX, 980)
  assert.equal(sm.getState().phase, 'APPROACH')

  // Live same-side tracking updates target smoothly without restarting tween (retarget_live)
  const rt1 = sm.step({ nowMs: 33000, cursorX: 1400, dogX: 500, isMoving: true })
  assert.equal(rt1.action, 'retarget_live')
  assert.equal(rt1.targetX, 1280)
  const rt2 = sm.step({ nowMs: 34000, cursorX: 1700, dogX: 700, isMoving: true })
  assert.equal(rt2.action, 'retarget_live')
  assert.equal(rt2.targetX, 1580)
  const rt3 = sm.step({ nowMs: 35000, cursorX: 1705, dogX: 800, isMoving: true })
  assert.equal(rt3.action, 'none', 'Small same-side shift under 12px should not retarget')

  // Arrive at target
  const arr = sm.step({ nowMs: 36000, cursorX: 1700, dogX: 1580, isMoving: false })
  assert.equal(arr.action, 'arrive')
  assert.equal(arr.anim, 'sitwag')
  assert.equal(sm.getState().phase, 'ARRIVE')

  // Linger headtilt cooldown >= 8s
  const ht1 = sm.step({ nowMs: 37000, cursorX: 1720, dogX: 1580, cursorMovedSignificantly: true })
  assert.equal(ht1.action, 'headtilt')
  const ht2 = sm.step({ nowMs: 40000, cursorX: 1740, dogX: 1580, cursorMovedSignificantly: true })
  assert.equal(ht2.action, 'none', 'Headtilt must respect 8s cooldown')

  // End linger after 8-15s (rand=0 -> 8000ms -> 36000+8000=44000)
  const endLinger = sm.step({ nowMs: 44000, cursorX: 1740, dogX: 1580 })
  assert.equal(endLinger.action, 'end_linger')
  assert.equal(sm.getState().phase, 'COOLDOWN')

  // Does not restart before new cooldown (44000 + 45000 = 89000)
  assert.equal(
    sm.step({ nowMs: 60000, cursorX: 500, dogX: 1580, lastCursorMoveAtMs: 59500 }).action,
    'none'
  )

  // Give-up after 25s of approaching
  const sm2 = createFollowStateMachine({ frequency: 'often', nowMs: 0, rand: () => 0 })
  sm2.step({ nowMs: 31000, cursorX: 1000, dogX: 300, lastCursorMoveAtMs: 30500 })
  const giveUp = sm2.step({ nowMs: 56000, cursorX: 1000, dogX: 500, isMoving: true })
  assert.equal(giveUp.action, 'give_up')
  assert.equal(sm2.getState().phase, 'COOLDOWN')
})

test('long-walk tween simulation: 769 right, 709 left, 1400 with 300ms frame drop, and 59% cancel never move backwards', async () => {
  const { evalTrapezoidTween, computeWalkDuration } = await import('../src/renderer/src/walkPlanner.js')
  const { DOG_RUN_SPEED_PX_S } = await import('../src/renderer/src/dogBehavior.js')

  function runSim({ startX, targetX, durationMs, frameDropAtMs = null, cancelAtFrac = null }) {
    const dist = Math.abs(targetX - startX)
    const dir = targetX >= startX ? 1 : -1
    const maxSpeed = (dist / (durationMs / 1000)) * 1.2
    let now = 0
    let prevX = startX
    let lastRenderedX = startX
    const positions = [startX]

    while (now < durationMs) {
      const dt = (frameDropAtMs !== null && Math.abs(now - frameDropAtMs) < 17) ? 300 : 16.667
      now = Math.min(durationMs, now + dt)
      if (cancelAtFrac !== null && now >= durationMs * cancelAtFrac) {
        // Cancel freezes at lastRenderedX (no backwards jump)
        return { finalX: lastRenderedX, lastRenderedX, positions }
      }
      const { fraction } = evalTrapezoidTween(now, durationMs, dist)
      const x = startX + (targetX - startX) * fraction
      const stepDelta = Math.abs(x - prevX)
      if (dir > 0) assert.ok(x >= prevX - 1e-6, `Walked backwards right: ${prevX} -> ${x}`)
      else assert.ok(x <= prevX + 1e-6, `Walked backwards left: ${prevX} -> ${x}`)
      assert.ok(stepDelta <= maxSpeed * (dt / 1000) * 1.5 + 1, `Frame jump ${stepDelta} exceeded bound`)
      prevX = x
      lastRenderedX = x
      positions.push(x)
    }
    return { finalX: lastRenderedX, lastRenderedX, positions }
  }

  // Case 1: dist 769 right @ 130 px/s
  const sim769 = runSim({
    startX: 4,
    targetX: 773,
    durationMs: computeWalkDuration({ dist: 769, nominalSpeed: DOG_RUN_SPEED_PX_S }),
  })
  assert.equal(Math.round(sim769.finalX), 773)

  // Case 2: dist 709 left @ 130 px/s
  const sim709 = runSim({
    startX: 832,
    targetX: 123,
    durationMs: computeWalkDuration({ dist: 709, nominalSpeed: DOG_RUN_SPEED_PX_S }),
  })
  assert.equal(Math.round(sim709.finalX), 123)

  // Case 3: dist 1400, planned 9s, with a 300ms frame drop in the middle
  const sim1400 = runSim({
    startX: 100,
    targetX: 1500,
    durationMs: 9000,
    frameDropAtMs: 4500,
  })
  assert.equal(Math.round(sim1400.finalX), 1500)

  // Case 4: cancel at 59% -> final == lastRendered, never jumps backwards
  const simCancel = runSim({
    startX: 4,
    targetX: 773,
    durationMs: computeWalkDuration({ dist: 769, nominalSpeed: DOG_RUN_SPEED_PX_S }),
    cancelAtFrac: 0.59,
  })
  assert.equal(simCancel.finalX, simCancel.lastRenderedX)
  assert.ok(simCancel.finalX > 4 && simCancel.finalX < 773)
})

test('moveQueue: strictly latest-wins with monotonic sequence numbers', () => {
  const q = createDropFallQueueManager()
  assert.equal(q.enqueueMove(100, 941, false, 1).accepted, true)
  assert.equal(q.enqueueMove(200, 941, false, 2).accepted, true)
  assert.equal(q.enqueueMove(50, 941, false, 1).accepted, false, 'Older seq must be dropped')

  const flushed = q.beginFlush({ isShuttingDown: false, isParked: false, hidden: false, isStayPut: false })
  assert.equal(flushed.action, 'flush')
  assert.equal(flushed.x, 200)
  assert.equal(q.getInFlightSeq(), 2)

  // Newer move arrives while seq 2 is in-flight
  assert.equal(q.enqueueMove(300, 941, false, 3).accepted, true)
  assert.equal(q.isSeqStale(2), true, 'In-flight seq 2 is now stale compared to seq 3')
  assert.equal(q.isSeqStale(3), false)

  const end = q.endFlush()
  assert.equal(end.hasPending, true)
  const flushed2 = q.beginFlush({ isShuttingDown: false, isParked: false, hidden: false, isStayPut: false })
  assert.equal(flushed2.x, 300)
  assert.equal(q.getInFlightSeq(), 3)
})

test('settings: dogFollowFrequency defaults to sometimes, migrates legacy, and validates', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-dog-freq-'))
  const origEnv = process.env.SCREEN_BUDDY_USER_DATA_DIR
  process.env.SCREEN_BUDDY_USER_DATA_DIR = tmpDir

  try {
    fs.writeFileSync(path.join(tmpDir, 'settings.json'), JSON.stringify({ companion: 'dog' }), 'utf-8')
    delete require.cache[require.resolve('../src/main/settings.js')]
    const settingsMod = require('../src/main/settings.js')

    assert.equal(settingsMod.DEFAULT_SETTINGS.dogFollowFrequency, 'sometimes')
    const loaded = settingsMod.loadSettings()
    assert.equal(loaded.dogFollowFrequency, 'sometimes')

    assert.deepEqual(settingsMod.validateSettingsUpdate({ dogFollowFrequency: 'often' }), { dogFollowFrequency: 'often' })
    assert.deepEqual(settingsMod.validateSettingsUpdate({ dogFollowFrequency: 'rarely' }), { dogFollowFrequency: 'rarely' })
    assert.deepEqual(settingsMod.validateSettingsUpdate({ dogFollowFrequency: 'always' }), {})
  } finally {
    if (origEnv === undefined) delete process.env.SCREEN_BUDDY_USER_DATA_DIR
    else process.env.SCREEN_BUDDY_USER_DATA_DIR = origEnv
    delete require.cache[require.resolve('../src/main/settings.js')]
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('walkTweenState: single tween guard, mid-walk restart at 60%, effect re-run, and cancel never move backwards', async () => {
  const { createWalkTweenController } = await import('../src/renderer/src/walkTweenState.js')
  const ctrl = createWalkTweenController()

  // Start walk 0 -> 1000 at 200 px/s => duration = 5000ms
  const t1 = ctrl.start({
    startX: 0,
    targetX: 1000,
    nominalSpeedPxS: 200,
    nowMs: 1000,
    kind: 'roam',
  })
  assert.equal(ctrl.getActive().id, t1.id)
  assert.equal(t1.duration, 5000)

  // Step through walk to ~60% elapsed (t=4000 => 3000ms elapsed)
  const s1 = ctrl.step(2500)
  const s2 = ctrl.step(4000)
  assert.ok(s1.x > 0 && s1.x < 1000)
  assert.ok(s2.x >= s1.x, 'walk must not move backwards')

  // Simulate mid-walk restart at ~60% progress with same target 1000:
  // Recompute remaining distance from real currentX at 200 px/s
  const currentX = ctrl.getActive().lastRenderedX
  assert.equal(currentX, s2.x)
  const remainingDist = 1000 - currentX
  const t2 = ctrl.start({
    startX: currentX,
    targetX: 1000,
    nominalSpeedPxS: 200,
    nowMs: 4000,
    kind: 'roam',
  })
  assert.notEqual(t2.id, t1.id)
  assert.equal(ctrl.getActive().id, t2.id, 'only one tween active at a time')
  assert.equal(t2.startX, currentX)
  assert.ok(
    Math.abs(t2.duration - (remainingDist / 200) * 1000) < 1,
    'restarted tween duration must match remaining distance'
  )

  // Step restarted tween partway and then to completion
  const s3 = ctrl.step(4000 + t2.duration * 0.5)
  assert.ok(s3.x >= s2.x, 'restarted walk must not move backwards')
  const s4 = ctrl.step(4000 + t2.duration)
  assert.equal(s4.ended, true)
  assert.equal(s4.reason, 'arrived')
  assert.equal(s4.x, 1000)
  assert.equal(ctrl.getActive().ended, true)

  // Effect re-run / cancel mid-walk: final position equals lastRenderedX
  ctrl.start({
    startX: 1000,
    targetX: 200,
    nominalSpeedPxS: 200,
    nowMs: 10000,
    kind: 'roam',
  })
  const s5 = ctrl.step(11500)
  assert.ok(s5.x < 1000 && s5.x > 200)
  const cancelled = ctrl.cancel()
  assert.equal(cancelled.reason, 'cancelled')
  assert.equal(cancelled.finalX, s5.x)
  assert.equal(cancelled.lastRenderedX, s5.x)
  assert.equal(ctrl.step(12000), null, 'cancelled tween stops advancing')
})
