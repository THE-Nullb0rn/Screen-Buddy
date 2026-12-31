const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const {
  evaluateStayPutMoveGate,
  createDropFallQueueManager,
  isFastTimingsEnv,
} = require('../src/main/appLifecycleHelpers')

async function loadNeedEscalation() {
  const modUrl = pathToFileURL(path.resolve(__dirname, '../src/renderer/src/needEscalation.js')).href
  return import(modUrl)
}

async function loadReminderHelpers() {
  const modUrl = pathToFileURL(path.resolve(__dirname, '../src/renderer/src/reminderHelpers.js')).href
  return import(modUrl)
}

test('F1 evaluateStayPutMoveGate allows only user drag drop-fall moves until landing', () => {
  const baseDrop = { catX: 500, catY: 311, at: 10000 }

  // Blocked while parked or hidden regardless of drop fall
  assert.deepEqual(
    evaluateStayPutMoveGate({ isParked: true, isStayPut: true, isDropFall: true, moveX: 500, moveY: 400, lastDrop: baseDrop, nowMs: 10500 }),
    { allowed: false, reason: 'parked' }
  )
  assert.deepEqual(
    evaluateStayPutMoveGate({ hidden: true, isStayPut: false, moveX: 500, moveY: 400 }),
    { allowed: false, reason: 'parked' }
  )

  // Allowed normally when Stay put is off
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: false, moveX: 640, moveY: 941 }),
    { allowed: true, reason: null }
  )

  // Blocked under Stay put for autonomous walk/idle moves (isDropFall false)
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: false, moveX: 500, moveY: 941, lastDrop: baseDrop, nowMs: 10500 }),
    { allowed: false, reason: 'stay_put' }
  )

  // Allowed under Stay put for active downward drop fall at drop X
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: true, moveX: 500, moveY: 520, lastDrop: baseDrop, nowMs: 10500 }),
    { allowed: true, reason: 'drop_fall' }
  )

  // Allowed at final floor landing move before isDropFall clears
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: true, moveX: 501, moveY: 941, lastDrop: baseDrop, nowMs: 12000 }),
    { allowed: true, reason: 'drop_fall' }
  )

  // Blocked if horizontal move deviates beyond tolerance, moves upward, or expires (>15s)
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: true, moveX: 560, moveY: 600, lastDrop: baseDrop, nowMs: 10500 }),
    { allowed: false, reason: 'stay_put' }
  )
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: true, moveX: 500, moveY: 200, lastDrop: baseDrop, nowMs: 10500 }),
    { allowed: false, reason: 'stay_put' }
  )
  assert.deepEqual(
    evaluateStayPutMoveGate({ isStayPut: true, isDropFall: true, moveX: 500, moveY: 520, lastDrop: baseDrop, nowMs: 30000 }),
    { allowed: false, reason: 'stay_put' }
  )
})

test('Phase 0 createDropFallQueueManager flushes queued floor landing move after setDropFallState(false)', () => {
  const q = createDropFallQueueManager()
  const cx = 80
  const cy = 30

  // 1. User drops cat under Stay put at clamped edge-safe center (500, 311)
  q.recordUserDrop(500, 311, 1000)
  q.setDropFallState(true)

  // 2. Mid-air frame (winY=883 -> catCenterY=913) begins flushing while async hyprctl is in-flight
  const midGate = q.acceptIncomingMove({ isStayPut: true, moveX: 500, moveY: 913, nowMs: 1100 })
  assert.equal(midGate.allowed, true)
  q.enqueueMove(420, 883, midGate.dropFallApproved)
  const midFlush = q.beginFlush({
    isStayPut: true,
    catCenterOffsetX: cx,
    catCenterOffsetY: cy,
    nowMs: 1100,
  })
  assert.deepEqual(midFlush, { action: 'flush', x: 420, y: 883, dropFallApproved: true })

  // 3. Before mid-air hyprctl finishes, landing frame (winY=941 -> catCenterY=971) queues and setDropFallState(false) arrives
  const landGate = q.acceptIncomingMove({ isStayPut: true, moveX: 500, moveY: 971, nowMs: 1110 })
  assert.equal(landGate.allowed, true)
  q.enqueueMove(420, 941, landGate.dropFallApproved)
  q.setDropFallState(false)

  // Even if a post-landing rogue roam move arrives while queue drains, it is rejected WITHOUT clobbering the queued landing move
  const rogueGate = q.acceptIncomingMove({ isStayPut: true, moveX: 650, moveY: 971, nowMs: 1112 })
  assert.deepEqual(rogueGate, { allowed: false, reason: 'stay_put', dropFallApproved: false })

  // 4. Mid-air hyprctl finishes -> queued floor landing move (y=941) MUST flush rather than be discarded
  const drainInfo = q.endFlush()
  assert.equal(drainInfo.hasPending, true)
  const landFlush = q.beginFlush({
    isStayPut: true,
    catCenterOffsetX: cx,
    catCenterOffsetY: cy,
    nowMs: 1125,
  })
  assert.deepEqual(landFlush, { action: 'flush', x: 420, y: 941, dropFallApproved: true })
  assert.equal(q.endFlush().hasPending, false)

  // 5. After landing move completes, Stay put gate is strictly closed
  assert.deepEqual(
    q.acceptIncomingMove({ isStayPut: true, moveX: 500, moveY: 971, nowMs: 1130 }),
    { allowed: false, reason: 'stay_put', dropFallApproved: false }
  )

  // 6. Abort paths (abort: true, drag restart, or parked/hidden) discard pending fall immediately
  q.recordUserDrop(80, 200, 2000)
  q.setDropFallState(true)
  const fallMove = q.acceptIncomingMove({ isStayPut: true, moveX: 80, moveY: 600, nowMs: 2050 })
  q.enqueueMove(0, 570, fallMove.dropFallApproved)
  q.setDropFallState(false, { abort: true })
  assert.deepEqual(
    q.beginFlush({ isStayPut: true, catCenterOffsetX: cx, catCenterOffsetY: cy, nowMs: 2060 }),
    { action: 'noop' }
  )

  // Edge drop near right edge: clamped center (1840, 200) -> window x=1760
  q.recordUserDrop(1840, 200, 3000)
  q.setDropFallState(true)
  const edgeGate = q.acceptIncomingMove({ isStayPut: true, moveX: 1840, moveY: 971, nowMs: 3100 })
  assert.equal(edgeGate.allowed, true)
})

test('isFastTimingsEnv only activates in unpackaged runs when SCREEN_BUDDY_FAST_TIMINGS=1', () => {
  assert.equal(isFastTimingsEnv({ isPackaged: true, env: { SCREEN_BUDDY_FAST_TIMINGS: '1' } }), false)
  assert.equal(isFastTimingsEnv({ isPackaged: false, env: { SCREEN_BUDDY_FAST_TIMINGS: '1' } }), true)
  assert.equal(isFastTimingsEnv({ isPackaged: false, env: {} }), false)
})

test('F3 reminder suspend and single-shot restore preserves item across lock without losing it', async () => {
  const { captureInterruptedReminder, takeRestorableReminder } = await loadReminderHelpers()
  const activeItem = { id: 'water', title: 'Water Break', isDefault: true }

  // Captured once when active and interrupted by pause/lock
  const interrupted = captureInterruptedReminder('ACTIVE', activeItem, null)
  assert.deepEqual(interrupted, activeItem)

  // Subsequent ticks while already captured keep original item
  assert.deepEqual(captureInterruptedReminder('IDLE_COUNTING', null, interrupted), activeItem)

  // Still paused / locked -> must not restore yet
  assert.equal(
    takeRestorableReminder({ interrupted, paused: true, reminderState: 'IDLE_COUNTING' }),
    null
  )
  // Asleep / chat open / custom notification visible -> wait cleanly
  assert.equal(
    takeRestorableReminder({ interrupted, paused: false, isAsleep: true, reminderState: 'IDLE_COUNTING' }),
    null
  )
  assert.equal(
    takeRestorableReminder({ interrupted, paused: false, chatState: 'input', reminderState: 'IDLE_COUNTING' }),
    null
  )
  assert.equal(
    takeRestorableReminder({ interrupted, paused: false, notificationVisible: true, reminderState: 'IDLE_COUNTING' }),
    null
  )

  // Unlocked and idle -> restores exact item once
  const restored = takeRestorableReminder({
    interrupted,
    paused: false,
    remindersEnabled: true,
    chatState: 'idle',
    notificationVisible: false,
    isAsleep: false,
    reminderState: 'IDLE_COUNTING',
  })
  assert.deepEqual(restored, activeItem)
})

test('selectActiveNeedCard enforces hunger/thirst exclusivity and reminder priority', async () => {
  const { selectActiveNeedCard } = await loadNeedEscalation()

  assert.equal(selectActiveNeedCard({ hungerReady: false, thirstReady: false }), null)
  assert.equal(selectActiveNeedCard({ hungerReady: true, thirstReady: false, dueOrder: ['hunger'] }), 'hunger')
  assert.equal(selectActiveNeedCard({ hungerReady: false, thirstReady: true, dueOrder: ['thirst'] }), 'thirst')

  // Both due: whichever became due first wins while the other waits
  assert.equal(selectActiveNeedCard({ hungerReady: true, thirstReady: true, dueOrder: ['thirst', 'hunger'] }), 'thirst')
  assert.equal(selectActiveNeedCard({ hungerReady: true, thirstReady: true, dueOrder: ['hunger', 'thirst'] }), 'hunger')

  // Reminder keeps priority over both hunger and thirst
  assert.equal(selectActiveNeedCard({ isReminderActive: true, hungerReady: true, thirstReady: true, dueOrder: ['hunger', 'thirst'] }), null)

  // Paused/locked hides both
  assert.equal(selectActiveNeedCard({ paused: true, hungerReady: true, thirstReady: true, dueOrder: ['hunger', 'thirst'] }), null)
})

test('evaluateNeedEscalation honors full priority hierarchy and escalation stages', async () => {
  const { evaluateNeedEscalation, NEED_NORMAL_THRESHOLDS, NEED_FAST_THRESHOLDS } = await loadNeedEscalation()

  // Priority: quit > hidden > cardVisible/higherCardBlocking > chatOpen > drag > Stay put > asleep > stages
  assert.deepEqual(
    evaluateNeedEscalation({
      activeNeed: 'hunger',
      cardVisible: true,
      ignoredElapsedMs: 12 * 60 * 1000,
      isQuitting: true,
      isHidden: true,
    }),
    {
      canCount: false,
      canPester: false,
      stage: 'none',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'quitting',
    }
  )

  // Hidden (locked/fullscreen) freezes escalation clock and pestering
  const hiddenRes = evaluateNeedEscalation({
    activeNeed: 'thirst',
    cardVisible: true,
    ignoredElapsedMs: 12 * 60 * 1000,
    isHidden: true,
  })
  assert.equal(hiddenRes.canCount, false)
  assert.equal(hiddenRes.canPester, false)
  assert.equal(hiddenRes.stage, 'frozen')

  // Reminder / higher card blocking hides need escalation
  const reminderBlocked = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: 12 * 60 * 1000,
    higherCardBlocking: true,
  })
  assert.equal(reminderBlocked.canCount, false)
  assert.equal(reminderBlocked.canPester, false)
  assert.equal(reminderBlocked.blockReason, 'not_visible')

  // Chat open pauses escalation clock & pestering
  const chatBlocked = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: 12 * 60 * 1000,
    chatOpen: true,
  })
  assert.equal(chatBlocked.canCount, false)
  assert.equal(chatBlocked.canPester, false)
  assert.equal(chatBlocked.stage, 'paused')

  // Drag / Stay put / Asleep allow clock while card is visible, but block pestering (card only)
  for (const [flag, expectedReason] of [
    [{ isDragging: true }, 'dragging'],
    [{ isStayPut: true }, 'stay_put'],
    [{ isAsleep: true }, 'asleep'],
  ]) {
    const res = evaluateNeedEscalation({
      activeNeed: 'thirst',
      cardVisible: true,
      ignoredElapsedMs: 12 * 60 * 1000,
      meowEnabled: true,
      swatEnabled: true,
      ...flag,
    })
    assert.equal(res.canCount, true)
    assert.equal(res.canPester, false)
    assert.equal(res.canWalk, false)
    assert.equal(res.canSwat, false)
    assert.equal(res.meowIntervalMs, null)
    assert.equal(res.blockReason, expectedReason)
  }

  // Stage 0 (0 - <2 min): initial, no pestering yet
  const s0 = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: 1 * 60 * 1000,
  })
  assert.equal(s0.stage, 'initial')
  assert.equal(s0.canCount, true)
  assert.equal(s0.canPester, false)

  // Stage 1 (5 - <10 min): meows every 60s when meowEnabled
  const s1 = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: NEED_NORMAL_THRESHOLDS.stage1Ms,
    meowEnabled: true,
    swatEnabled: true,
  })
  assert.equal(s1.stage, 'meow')
  assert.equal(s1.canPester, true)
  assert.equal(s1.meowIntervalMs, NEED_NORMAL_THRESHOLDS.stage1MeowMs)
  assert.equal(s1.canWalk, false)
  assert.equal(s1.canSwat, false)

  // Stage 1 with meowEnabled=false does not pester
  const s1Muted = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: NEED_NORMAL_THRESHOLDS.stage1Ms,
    meowEnabled: false,
  })
  assert.equal(s1Muted.stage, 'meow')
  assert.equal(s1Muted.canPester, false)
  assert.equal(s1Muted.meowIntervalMs, null)

  // Stage 2 (10 - <20 min): follow cursor + 30s meows + optional swat
  const s2Default = evaluateNeedEscalation({
    activeNeed: 'thirst',
    cardVisible: true,
    ignoredElapsedMs: NEED_NORMAL_THRESHOLDS.stage2Ms,
    meowEnabled: true,
    swatEnabled: false,
  })
  assert.equal(s2Default.stage, 'follow')
  assert.equal(s2Default.canPester, true)
  assert.equal(s2Default.meowIntervalMs, NEED_NORMAL_THRESHOLDS.stage2MeowMs)
  assert.equal(s2Default.canWalk, true)
  assert.equal(s2Default.canSwat, false)

  const s2Swat = evaluateNeedEscalation({
    activeNeed: 'thirst',
    cardVisible: true,
    ignoredElapsedMs: NEED_NORMAL_THRESHOLDS.stage2Ms + 1000,
    meowEnabled: false,
    swatEnabled: true,
  })
  assert.equal(s2Swat.stage, 'follow')
  assert.equal(s2Swat.canPester, true)
  assert.equal(s2Swat.meowIntervalMs, null)
  assert.equal(s2Swat.canWalk, true)
  assert.equal(s2Swat.canSwat, false)

  // Stage 3 (>= 20 min): gives up quietly while card stays
  const s3 = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: NEED_NORMAL_THRESHOLDS.giveUpMs,
    meowEnabled: true,
    swatEnabled: true,
  })
  assert.equal(s3.stage, 'given_up')
  assert.equal(s3.canCount, true)
  assert.equal(s3.canPester, false)
  assert.equal(s3.canWalk, false)
  assert.equal(s3.canSwat, false)

  // Fast timings mode
  const s2Fast = evaluateNeedEscalation({
    activeNeed: 'hunger',
    cardVisible: true,
    ignoredElapsedMs: NEED_FAST_THRESHOLDS.stage2Ms,
    fastTimings: true,
  })
  assert.equal(s2Fast.stage, 'follow')
  assert.equal(s2Fast.meowIntervalMs, NEED_FAST_THRESHOLDS.stage2MeowMs)
})

test('Task A/D/E/F: priority order, exact eat/drink care sequences, dog sad/annoyed mapping, and BubbleApp reply focus fix', async () => {
  const { evaluateAnimationPermission } = await import('../src/renderer/src/priorityRules.js')
  const { buildCareFramePlan, CARE_SEQUENCE_CONFIG } = await import('../src/renderer/src/movementInvariants.js')
  const { NEED_NORMAL_THRESHOLDS, NEED_FAST_THRESHOLDS } = await loadNeedEscalation()

  // New thresholds: 2m / 4m / 6m / 10m (normal) and 10s / 20s / 30s / 50s (fast)
  assert.equal(NEED_NORMAL_THRESHOLDS.stage1Ms, 2 * 60 * 1000)
  assert.equal(NEED_NORMAL_THRESHOLDS.stage2Ms, 4 * 60 * 1000)
  assert.equal(NEED_NORMAL_THRESHOLDS.giveUpMs, 6 * 60 * 1000)
  assert.equal(NEED_NORMAL_THRESHOLDS.returnMs, 10 * 60 * 1000)
  assert.equal(NEED_FAST_THRESHOLDS.giveUpMs, 30 * 1000)
  assert.equal(NEED_FAST_THRESHOLDS.returnMs, 50 * 1000)

  // Priority order gates
  assert.equal(evaluateAnimationPermission({ isCareActive: true, kind: 'reaction_typing' }).blockReason, 'care_active')
  assert.equal(evaluateAnimationPermission({ isWakingUp: true, kind: 'reaction_typing' }).blockReason, 'waking_up')
  assert.equal(evaluateAnimationPermission({ isReactionActive: true, kind: 'reaction_typing' }).blockReason, 'reaction_active')
  assert.equal(evaluateAnimationPermission({ isTypingActive: true, kind: 'idle_life' }).blockReason, 'typing_active')
  assert.equal(evaluateAnimationPermission({ isTypingActive: true, kind: 'reaction_typing' }).allowed, true)
  assert.equal(evaluateAnimationPermission({ isCareActive: true, kind: 'care' }).allowed, true)

  // Exact eat/drink intro | loop | outro specs (0-based = 1-based - 1)
  assert.deepEqual(CARE_SEQUENCE_CONFIG.cat.eat, { intro: [0, 1], loop: [2, 3, 5], outro: [4, 6, 7], durationMs: 6000 })
  assert.deepEqual(CARE_SEQUENCE_CONFIG.cat.drink, { intro: [0, 1, 2, 3], loop: [4, 5], outro: [6, 7], durationMs: 5000 })
  assert.deepEqual(CARE_SEQUENCE_CONFIG.dog.eat, { intro: [0], loop: [1, 2], outro: [3, 4, 5], durationMs: 6000 })
  assert.deepEqual(CARE_SEQUENCE_CONFIG.dog.drink, { intro: [0], loop: [1, 2], outro: [3], durationMs: 5000 })
  for (const [comp, action, expectedMs] of [['cat', 'eat', 6000], ['cat', 'drink', 5000], ['dog', 'eat', 6000], ['dog', 'drink', 5000]]) {
    const plan = buildCareFramePlan(comp, action, comp === 'dog' ? 4 : 3)
    assert.equal(Math.round(plan.frames.length * plan.frameDurationMs), expectedMs)
  }

  // Dog sad & annoyed both map to 'hungry'
  const dogSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'companions', 'dog.js'), 'utf8')
  assert.ok(dogSrc.includes("sad: { anim: 'hungry' }"))
  assert.ok(dogSrc.includes("annoyed: { anim: 'hungry' }"))

  // BubbleApp no longer auto-focuses followUpInputRef or sends chat:ready on reply
  const bubbleSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'BubbleApp.jsx'), 'utf8')
  const replyEffect = bubbleSrc.slice(bubbleSrc.indexOf("if (cardState?.chatState === 'reply')"), bubbleSrc.indexOf("setFollowUpText('')"))
  assert.ok(!replyEffect.includes('followUpInputRef.current.focus()'))
  assert.ok(!replyEffect.includes("window.api.bubble.action('chat:ready')"))
})

test('Stay put check-ins compute delays, format elapsed text, and honor skip guards', async () => {
  const {
    getStayPutCheckInDelayMs,
    formatStayPutCheckInMessage,
    canShowStayPutCheckIn,
  } = await loadNeedEscalation()

  assert.equal(getStayPutCheckInDelayMs(false, () => 0), 15 * 60 * 1000)
  assert.equal(getStayPutCheckInDelayMs(false, () => 1), 20 * 60 * 1000)
  assert.equal(getStayPutCheckInDelayMs(true, () => 0), 15 * 1000)
  assert.equal(getStayPutCheckInDelayMs(true, () => 1), 20 * 1000)

  const minMsg = formatStayPutCheckInMessage(40 * 60 * 1000, () => 0)
  assert.equal(minMsg, '40 minutes here. Comfy.')
  const secMsg = formatStayPutCheckInMessage(18 * 1000, () => 0)
  assert.equal(secMsg, '18 seconds here. Comfy.')

  assert.equal(canShowStayPutCheckIn({ stayPut: true }), true)
  assert.equal(canShowStayPutCheckIn({ stayPut: false }), false)
  assert.equal(canShowStayPutCheckIn({ stayPut: true, hidden: true }), false)
  assert.equal(canShowStayPutCheckIn({ stayPut: true, isAsleep: true }), false)
  assert.equal(canShowStayPutCheckIn({ stayPut: true, chatState: 'input' }), false)
  assert.equal(canShowStayPutCheckIn({ stayPut: true, hasActiveCard: true }), false)
  assert.equal(canShowStayPutCheckIn({ stayPut: true, cardsEnabled: false }), false)
})

test('settings validates thirst and ignored-need escalation keys in temporary userData dir', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-needs-settings-'))
  process.env.SCREEN_BUDDY_USER_DATA_DIR = tempDir
  delete require.cache[require.resolve('../src/main/settings')]
  try {
    const settingsMod = require('../src/main/settings')
    const defaults = settingsMod.DEFAULT_SETTINGS
    assert.equal(defaults.thirstEnabled, false)
    assert.equal(defaults.thirstRate, 'normal')
    assert.equal(defaults.thirstNotify, true)
    assert.equal(defaults.thirstBehavior, 'search-water')
    assert.equal(defaults.thirstPauseSleeping, true)
    assert.equal(defaults.needsMeowWhenIgnored, true)
    assert.equal(defaults.needsSwatWhenIgnored, false)

    const initial = settingsMod.loadSettings()
    const validPatch = settingsMod.validateSettingsUpdate({
      thirstEnabled: true,
      thirstRate: 'fast',
      thirstNotify: false,
      thirstBehavior: 'sit',
      thirstPauseSleeping: false,
      needsMeowWhenIgnored: false,
      needsSwatWhenIgnored: true,
    })
    settingsMod.saveSettings({ ...initial, ...validPatch })
    const reloaded = settingsMod.loadSettings()
    assert.equal(reloaded.thirstEnabled, true)
    assert.equal(reloaded.thirstRate, 'fast')
    assert.equal(reloaded.thirstNotify, false)
    assert.equal(reloaded.thirstBehavior, 'sit')
    assert.equal(reloaded.thirstPauseSleeping, false)
    assert.equal(reloaded.needsMeowWhenIgnored, false)
    assert.equal(reloaded.needsSwatWhenIgnored, true)

    // Invalid enum values are stripped by validateSettingsUpdate
    const invalidPatch = settingsMod.validateSettingsUpdate({
      thirstRate: 'instant',
      thirstBehavior: 'fly',
    })
    const afterInvalid = { ...reloaded, ...invalidPatch }
    assert.equal(afterInvalid.thirstRate, 'fast')
    assert.equal(afterInvalid.thirstBehavior, 'sit')
  } finally {
    delete require.cache[require.resolve('../src/main/settings')]
    delete process.env.SCREEN_BUDDY_USER_DATA_DIR
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('useHunger keeps escalation state updater pure and guards give-up once per card; Mascot wakes on media', () => {
  const hungerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'hooks', 'useHunger.js'), 'utf8')
  const mascotSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'Mascot.jsx'), 'utf8')

  // Guard ref prevents double give-up per shown card before React re-renders to IDLE
  assert.match(hungerSrc, /const givenUpCardRef = useRef\(\{ hunger: false, thirst: false \}\)/)
  assert.match(hungerSrc, /if \(!visibleNeed \|\| givenUpCardRef\.current\[visibleNeed\]\) return/)
  assert.match(hungerSrc, /givenUpCardRef\.current\[visibleNeed\] = true/)

  // Pure state updaters only (StrictMode invokes updaters twice)
  const updaterMatches = [...hungerSrc.matchAll(/setEscalationElapsed\(\(prev\) => ([\s\S]*?)\)\n/g)]
  assert.ok(updaterMatches.length >= 2)
  for (const m of updaterMatches) {
    assert.ok(!m[1].includes('ignoredCountRef'), `Side effect in state updater: ${m[1]}`)
    assert.ok(!m[1].includes('onNeedIgnoredRef'), `Side effect in state updater: ${m[1]}`)
    assert.ok(!m[1].includes('GiveUpRef'), `Side effect in state updater: ${m[1]}`)
    assert.ok(!m[1].includes('setTimeout'), `Side effect in state updater: ${m[1]}`)
  }

  // Music wakes sleeping pet with source='media' and sleep check stays blocked while music plays
  assert.match(mascotSrc, /pendingWakeReasonRef\.current = 'media'[\s\S]{0,160}wakeTo\('idle', \(\) => \{\s*suppressWakeStretchRef\.current = false\s*\}, 'media'\)/)
  assert.match(mascotSrc, /mediaPlaying:\s*Boolean\(mediaPlayingRef\.current\)/)
})

test('need cards enforce no-stacking gap, no escalation swat/jump, care bubble clear, and 5s calm cooldown', async () => {
  const { selectActiveNeedCard, NEED_NORMAL_THRESHOLDS, NEED_FAST_THRESHOLDS } = await loadNeedEscalation()
  assert.equal(NEED_NORMAL_THRESHOLDS.nextCardGapMs, 10 * 60 * 1000)
  assert.equal(NEED_FAST_THRESHOLDS.nextCardGapMs, 30 * 1000)
  assert.equal(selectActiveNeedCard({ hungerReady: true, thirstReady: true, inCardGap: true, dueOrder: ['hunger', 'thirst'] }), null)
  assert.equal(selectActiveNeedCard({ hungerReady: true, thirstReady: true, inCardGap: false, dueOrder: ['thirst', 'hunger'] }), 'thirst')

  const mascotSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'Mascot.jsx'), 'utf8')
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'App.jsx'), 'utf8')
  assert.match(mascotSrc, /export const NEED_POST_CALM_MS = 5000/)
  assert.match(mascotSrc, /onClearRemark\?\.\(\)/)
  assert.ok(!mascotSrc.includes('lastEscalationSwatAtRef'), 'escalation swat ref should be removed')
  assert.ok(!mascotSrc.includes('lastEscalationJumpAtRef'), 'escalation jump ref should be removed')
  assert.match(mascotSrc, /if \(activeNeedCard === 'hunger'\) \{\s*animationName = 'hungry'/)
  assert.match(mascotSrc, /else if \(activeNeedCard === 'thirst'\) \{\s*animationName = 'thirsty'/)
  assert.match(appSrc, /onClearRemark=\{\(\) => dismissRemark\(true\)\}/)
})
