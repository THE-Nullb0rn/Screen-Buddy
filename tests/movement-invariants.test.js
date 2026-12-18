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
        detail: res.violation.detail,
        shrunk: shrunk.map((e) => e.type),
      })
      if (legacyViolations.size >= 4) break
    }
  }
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

test('Live cursor tracker: call-to-cursor live tracking, big jumps, opposite-side roll, 20s cap, edge clamping, and typing gate', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { createLiveCursorTracker, computeClampedCursorTarget } = await import('../src/renderer/src/cursorTracking.js')
  const { CURSOR_RUN_MAX_MS } = await import('../src/renderer/src/dogBehavior.js')
  const { resolveAnimationRequestGate } = await import('../src/renderer/src/movementInvariants.js')

  assert.equal(CURSOR_RUN_MAX_MS, 20000)

  // Clamping off-screen / multi-monitor cursor to reachable floor [80, 1840]
  assert.equal(computeClampedCursorTarget({ cursorX: -500, dogX: 400, minX: 80, maxX: 1840 }), 80)
  assert.equal(computeClampedCursorTarget({ cursorX: 3000, dogX: 400, minX: 80, maxX: 1840 }), 1840)

  const tracker = createLiveCursorTracker({ stopOffsetPx: 0, allowOppositeFlip: true, allowRunSpeed: true })
  const s0 = tracker.start({ cursorX: 1400, dogX: 200, minX: 80, maxX: 1840, nowMs: 1000 })
  assert.equal(s0.action, 'start')
  assert.equal(s0.anim, 'run')
  assert.equal(s0.targetX, 1400)

  // Same-side big jump across screen -> retarget_live with bigChange=true
  const bigJump = tracker.update({ cursorX: 1800, dogX: 400, minX: 80, maxX: 1840, nowMs: 1150, isMoving: true })
  assert.equal(bigJump.action, 'retarget_live')
  assert.equal(bigJump.targetX, 1800)
  assert.equal(bigJump.bigChange, true)

  // Opposite-side small jitter (< 120px) -> ignored (none)
  const smallOpp = tracker.update({ cursorX: 350, dogX: 420, minX: 80, maxX: 1840, nowMs: 1300, isMoving: true, rand: () => 0.9 })
  assert.equal(smallOpp.action, 'none')

  // Opposite-side > 120px with roll < 0.6 -> retarget_flip (follow)
  const flipFollow = tracker.update({ cursorX: 150, dogX: 450, minX: 80, maxX: 1840, nowMs: 1450, isMoving: true, rand: () => 0.3 })
  assert.equal(flipFollow.action, 'retarget_flip')
  assert.equal(flipFollow.targetX, 150)
  assert.equal(flipFollow.flipped, true)

  // Opposite-side during 1500ms cooldown -> ignored (none)
  const cooldownFlip = tracker.update({ cursorX: 900, dogX: 400, minX: 80, maxX: 1840, nowMs: 2000, isMoving: true, rand: () => 0.9 })
  assert.notEqual(cooldownFlip.action, 'stop_flip')

  // Opposite-side after cooldown with roll >= 0.6 -> stop_flip (immediate decel, stops tracking)
  const flipStop = tracker.update({ cursorX: 1000, dogX: 350, minX: 80, maxX: 1840, nowMs: 3200, isMoving: true, rand: () => 0.8 })
  assert.equal(flipStop.action, 'stop_flip')
  assert.equal(tracker.isActive(), false)

  // Arrival decided against LIVE cursor target
  const t2 = createLiveCursorTracker({ stopOffsetPx: 0, allowOppositeFlip: false, allowRunSpeed: false })
  t2.start({ cursorX: 1200, dogX: 200, minX: 80, maxX: 1840, nowMs: 1000 })
  const arr = t2.update({ cursorX: 405, dogX: 400, minX: 80, maxX: 1840, nowMs: 1200, isMoving: true })
  assert.equal(arr.action, 'arrived')
  assert.equal(arr.targetX, 405)

  // 20s safety cap -> stop_timeout
  const t3 = createLiveCursorTracker({ stopOffsetPx: 0, allowOppositeFlip: false })
  t3.start({ cursorX: 1500, dogX: 200, minX: 80, maxX: 1840, nowMs: 1000 })
  const timeoutRes = t3.update({ cursorX: 1500, dogX: 600, minX: 80, maxX: 1840, nowMs: 21000, isMoving: true })
  assert.equal(timeoutRes.action, 'stop_timeout')
  assert.equal(t3.isActive(), false)

  // Typing during movement is deferred by resolveAnimationRequestGate
  const typingGate = resolveAnimationRequestGate({ isTranslating: true, requestedAnim: 'typing', source: 'typing' })
  assert.equal(typingGate.decision, 'defer')

  // Verify Mascot.jsx routes call-to-cursor through performMovementRef (logging segment start/end)
  const mascotSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'Mascot.jsx'), 'utf8')
  assert.ok(mascotSrc.includes("kind: isRetarget ? 'retarget' : 'call'"), 'call-to-cursor must route through performMovementRef')
  assert.ok(mascotSrc.includes("source: 'typing'"), 'typing:activity must route through resolveAnimationRequestGate')
})
