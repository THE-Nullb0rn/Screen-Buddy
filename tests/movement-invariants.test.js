'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EVENT_TYPES = [
  'start_roam',
  'retarget',
  'follow_jump_retarget',
  'cursor_flip_follow',
  'cursor_flip_stop',
  'stand_safety_net',
  'typing_during_move',
  'headtilt_bubble',
  'once_complete',
  'silent_roam_block',
  'drag_start',
  'drag_end',
  'land',
  'reminder_on',
  'reminder_off',
  'music_toggle',
  'sleep',
  'wake',
  'companion_switch',
  'hypr_drop',
  'delayed_dispatch',
  'tick',
]

function generateSequence(seed, length = 200) {
  const rng = mulberry32(seed)
  const seq = []
  for (let i = 0; i < length; i++) {
    const type = EVENT_TYPES[Math.floor(rng() * EVENT_TYPES.length)]
    const animPick = rng() < 0.4 ? 'run' : (rng() < 0.7 ? 'walk' : 'trot')
    const targetX = 120 + Math.floor(rng() * 1500)
    const dtMs = type === 'tick' ? 300 : (40 + Math.floor(rng() * 140))
    const hyprDropped = type === 'hypr_drop' || (rng() < 0.05)
    seq.push({ type, anim: animPick, targetX, dtMs, hyprDropped })
  }
  return seq
}

function runSequence(createModel, seq, legacyMode) {
  const m = createModel({ legacyMode })
  for (let i = 0; i < seq.length; i++) {
    const violation = m.applyEvent(seq[i])
    if (violation) {
      return { violation, index: i }
    }
  }
  return null
}

function shrinkSequence(createModel, seq, legacyMode) {
  let current = seq.slice()
  let changed = true
  while (changed && current.length > 1) {
    changed = false
    for (let i = 0; i < current.length; i++) {
      const candidate = current.slice(0, i).concat(current.slice(i + 1))
      if (runSequence(createModel, candidate, legacyMode)) {
        current = candidate
        changed = true
        break
      }
    }
  }
  return current
}

test('Fuzz test (5000 sequences x 200 events): legacyMode reproduces Bug A & Bug B violations; fixed mode has 0 violations', async () => {
  const { createMovementInvariantModel } = await import('../src/renderer/src/movementInvariants.js')

  const SEQUENCES = 5000
  const LENGTH = 200
  const BASE_SEED = 0x5EED2026

  // 1. Legacy mode must catch real invariant violations (prove fuzz reproduces Bug A/B)
  const legacyViolations = new Map()
  for (let s = 0; s < SEQUENCES; s++) {
    const seq = generateSequence(BASE_SEED + s, LENGTH)
    const res = runSequence(createMovementInvariantModel, seq, true)
    if (res && !legacyViolations.has(res.violation.invariant)) {
      const shrunk = shrinkSequence(createMovementInvariantModel, seq.slice(0, res.index + 1), true)
      legacyViolations.set(res.violation.invariant, {
        seed: BASE_SEED + s,
        detail: res.violation.detail || res.violation.line,
        shrunk: shrunk.map((e) => e.type),
      })
      if (legacyViolations.size >= 5) break
    }
  }
  assert.ok(legacyViolations.has('TELEPORT'), `Expected legacyMode fuzz to catch TELEPORT, got ${[...legacyViolations.keys()]}`)
  assert.ok(legacyViolations.size >= 2, `Expected legacyMode fuzz to catch Bug A/B violations, got ${legacyViolations.size}`)
  for (const [inv, info] of legacyViolations.entries()) {
    console.log(`[fuzz-legacy] invariant=${inv} seed=0x${info.seed.toString(16)} detail="${info.detail}" shrunk=${JSON.stringify(info.shrunk)}`)
  }

  // 2. Fixed mode must pass ALL 5000 sequences (1,000,000 events) with 0 violations
  let fixedViolations = 0
  for (let s = 0; s < SEQUENCES; s++) {
    const seq = generateSequence(BASE_SEED + s, LENGTH)
    const res = runSequence(createMovementInvariantModel, seq, false)
    if (res) {
      fixedViolations++
      const shrunk = shrinkSequence(createMovementInvariantModel, seq.slice(0, res.index + 1), false)
      assert.fail(
        `Fixed model violated ${res.violation.invariant} at seed=0x${(BASE_SEED + s).toString(16)}: ${res.violation.detail}; shrunk=${JSON.stringify(shrunk.map((e) => e.type))}`
      )
    }
  }
  console.log(`[fuzz-fixed] sequences=${SEQUENCES} events=${SEQUENCES * LENGTH} baseSeed=0x${BASE_SEED.toString(16)} violations=${fixedViolations}`)
  assert.equal(fixedViolations, 0)
})

test('STEP 4: decideCursorFlip (follow/stop/ignore) and live same-side tracking without tween restart', async () => {
  const {
    FOLLOW_REVERSE_CHANCE,
    FOLLOW_FLIP_MIN_DIST_PX,
    FOLLOW_FLIP_COOLDOWN_MS,
    FOLLOW_RETARGET_THROTTLE_MS,
    decideCursorFlip,
    createFollowStateMachine,
  } = await import('../src/renderer/src/dogBehavior.js')

  assert.equal(FOLLOW_REVERSE_CHANCE, 0.6)
  assert.equal(FOLLOW_FLIP_MIN_DIST_PX, 120)
  assert.equal(FOLLOW_FLIP_COOLDOWN_MS, 1500)
  assert.equal(FOLLOW_RETARGET_THROTTLE_MS, 100)

  // Below chance -> follow
  assert.equal(
    decideCursorFlip({ dogCenterX: 500, cursorX: 300, runDirection: 1, now: 5000, lastRollAt: 0, rng: () => 0.35 }),
    'follow'
  )
  // Above chance -> stop
  assert.equal(
    decideCursorFlip({ dogCenterX: 500, cursorX: 300, runDirection: 1, now: 5000, lastRollAt: 0, rng: () => 0.75 }),
    'stop'
  )
  // Under 120px threshold -> ignore
  assert.equal(
    decideCursorFlip({ dogCenterX: 500, cursorX: 410, runDirection: 1, now: 5000, lastRollAt: 0, rng: () => 0.1 }),
    'ignore'
  )
  // During cooldown -> ignore
  assert.equal(
    decideCursorFlip({ dogCenterX: 500, cursorX: 300, runDirection: 1, now: 2000, lastRollAt: 1000, rng: () => 0.1 }),
    'ignore'
  )
  // Same side -> ignore
  assert.equal(
    decideCursorFlip({ dogCenterX: 500, cursorX: 700, runDirection: 1, now: 5000, lastRollAt: 0, rng: () => 0.1 }),
    'ignore'
  )

  // Live same-side tracking updates target via retarget_live (throttled 100ms, no tween restart)
  const sm = createFollowStateMachine({ frequency: 'often', developerMode: true, nowMs: 0, rand: () => 0.2 })
  const startRes = sm.step({ nowMs: 10000, cursorX: 1100, dogX: 200, lastCursorMoveAtMs: 9900 })
  assert.equal(startRes.action, 'move')
  assert.equal(startRes.anim, 'run')

  // Within 100ms throttle -> none
  const throttled = sm.step({ nowMs: 10050, cursorX: 1200, dogX: 250, lastCursorMoveAtMs: 10050, isMoving: true })
  assert.equal(throttled.action, 'none')

  // After 100ms on same side -> retarget_live
  const liveTrack = sm.step({ nowMs: 10150, cursorX: 1250, dogX: 280, lastCursorMoveAtMs: 10150, isMoving: true })
  assert.equal(liveTrack.action, 'retarget_live')
  assert.equal(liveTrack.targetX, 1130)

  // Opposite-side cross with rand=0.2 (<0.6) -> retarget (follow)
  const flipFollow = sm.step({ nowMs: 10300, cursorX: 100, dogX: 320, lastCursorMoveAtMs: 10300, isMoving: true, rand: () => 0.2 })
  assert.equal(flipFollow.action, 'retarget')
  assert.equal(flipFollow.flipOutcome, 'follow')
  assert.equal(flipFollow.flipped, true)

  // Opposite-side cross after cooldown with rand=0.8 (>=0.6) -> stop_decel -> COOLDOWN
  const flipStop = sm.step({ nowMs: 12000, cursorX: 600, dogX: 280, lastCursorMoveAtMs: 12000, isMoving: true, rand: () => 0.8 })
  assert.equal(flipStop.action, 'stop_decel')
  assert.equal(flipStop.flipOutcome, 'stop')
  assert.equal(sm.getState().phase, 'COOLDOWN')
})

test('Typing gate defers typing during movement', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { resolveAnimationRequestGate } = await import('../src/renderer/src/movementInvariants.js')

  // Typing during movement is deferred by resolveAnimationRequestGate
  const typingGate = resolveAnimationRequestGate({ isTranslating: true, requestedAnim: 'typing', source: 'typing' })
  assert.equal(typingGate.decision, 'defer')

  const mascotSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'Mascot.jsx'), 'utf8')
  assert.ok(mascotSrc.includes("source: 'typing'"), 'typing:activity must route through resolveAnimationRequestGate')
})

test('Bug 2: drag pickup quiesces in-flight tween & dispatch via movementEpoch, drops stale dispatch, and handles walk/run/sit starts', async () => {
  const { createDropFallQueueManager } = require('../src/main/appLifecycleHelpers.js')
  const { createPositionOwner } = require('../src/main/positionOwner.js')
  const { createMovementInvariantModel } = await import('../src/renderer/src/movementInvariants.js')

  // 1. Mandatory src + teleport detector in positionOwner
  const teleports = []
  const foreignWrites = []
  const owner = createPositionOwner({
    onTeleportLog: (info) => teleports.push(info),
    onForeignDragWriteLog: (info) => foreignWrites.push(info),
  })
  owner.seed(400, 940, 'startup', 1000)
  assert.throws(() => owner.setPosition(410, 940), /mandatory src/)

  // 2. Tween & dispatch in flight at pickup
  const q = createDropFallQueueManager()
  q.enqueueMove(410, 940, false, 1)
  const step = q.beginFlush({ isShuttingDown: false, isParked: false, hidden: false, isStayPut: false })
  assert.equal(step.action, 'flush')
  const preDragSeq = q.getInFlightSeq()
  const preDragEpoch = q.getMovementEpoch()

  // Pickup starts drag: bumps movementEpoch, clears pending, starts drag session
  q.onDragStartMode()
  owner.beginDragSession(1050)
  assert.equal(q.isEpochStale(preDragEpoch), true)
  assert.equal(q.isSeqStale(preDragSeq), true)

  // Late hyprctl dispatch from pre-drag epoch arrives -> dropped, never updates owner
  const shouldApplyLateDispatch = !q.isSeqStale(preDragSeq) && !q.isEpochStale(preDragEpoch)
  assert.equal(shouldApplyLateDispatch, false)
  assert.equal(owner.getCurrent().x, 400)
  assert.equal(foreignWrites.length, 0)

  // Release ends drag session and allows drag-end position without teleport
  owner.endDragSession()
  owner.setPosition(700, 600, 'window:mode:mascot', { isDragging: true, nowMs: 1200 })
  assert.equal(teleports.length, 0)
  assert.equal(owner.getCurrent().x, 700)

  // 3. Drag start from walk, run, and sit (idle) in invariant model
  for (const startMode of ['walk', 'run', 'sit']) {
    const m = createMovementInvariantModel({ legacyMode: false })
    if (startMode === 'walk' || startMode === 'run') {
      assert.equal(m.applyEvent({ type: 'start_roam', anim: startMode, targetX: 900, dtMs: 50 }), null)
    }
    assert.equal(m.applyEvent({ type: 'drag_start', dtMs: 16 }), null)
    const st = m.getState()
    assert.equal(st.dragging, true)
    assert.equal(st.isTranslating, false)
    assert.equal(st.drawnAnim, 'drag')
    console.log(`[drag-sim] startFrom=${startMode} dragging=${st.dragging} translating=${st.isTranslating} drawn=${st.drawnAnim}`)
  }
})
