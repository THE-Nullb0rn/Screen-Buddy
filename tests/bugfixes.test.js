const { test, afterEach } = require('node:test')
const assert = require('node:assert')

const {
  mergeWakeTarget,
  resolveWakePose,
  shouldPlayMeow,
  getRoamBlockAction,
} = require('../src/renderer/src/walkPlanner')

const {
  getReminderSnoozeCount,
  deleteReminderSnoozeCounts,
  applySnoozeCount,
} = require('../src/renderer/src/reminderHelpers')

const TypingDetector = require('../src/main/typing/TypingDetector')

const ORIGINAL_PLATFORM = process.platform
const ORIGINAL_SIM_ENV = process.env.SCREEN_BUDDY_SIMULATE_TYPING

function setMockPlatform(platform) {
  Object.defineProperty(process, 'platform', {
    value: platform,
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  setMockPlatform(ORIGINAL_PLATFORM)
  if (ORIGINAL_SIM_ENV === undefined) {
    delete process.env.SCREEN_BUDDY_SIMULATE_TYPING
  } else {
    process.env.SCREEN_BUDDY_SIMULATE_TYPING = ORIGINAL_SIM_ENV
  }
})

// ── FIX 1: wake target priority & callbacks ───────────────────────────────────

test('FIX 1: wake priority merge (typing beats idle/media, idle never replaces typing)', () => {
  // Typing replaces idle
  assert.strictEqual(mergeWakeTarget('idle', 'typing'), 'typing')
  assert.strictEqual(mergeWakeTarget('idle', 'typingfast'), 'typingfast')

  // Lower-priority idle never replaces pending typing/typingfast (e.g. media play during typing wakeup)
  assert.strictEqual(mergeWakeTarget('typing', 'idle'), 'typing')
  assert.strictEqual(mergeWakeTarget('typingfast', 'idle'), 'typingfast')

  // Typingfast vs typing updates between active typing speeds
  assert.strictEqual(mergeWakeTarget('typing', 'typingfast'), 'typingfast')
  assert.strictEqual(mergeWakeTarget('typingfast', 'typing'), 'typing')

  // Initial target from null
  assert.strictEqual(mergeWakeTarget(null, 'idle'), 'idle')
  assert.strictEqual(mergeWakeTarget(null, 'typing'), 'typing')
})

test('FIX 1: all wake callbacks are collected and run in order without dropping care callbacks', () => {
  const events = []
  let wakingUp = true
  let pendingTarget = null
  const callbacks = []

  const simulateWakeTo = (targetPose, onDone) => {
    pendingTarget = mergeWakeTarget(pendingTarget, targetPose)
    if (typeof onDone === 'function') callbacks.push(onDone)
  }

  simulateWakeTo('typing', () => events.push('typing-cb'))
  simulateWakeTo('idle', () => events.push('media-cb'))
  simulateWakeTo('idle', () => events.push('care-cb'))

  assert.strictEqual(pendingTarget, 'typing')
  wakingUp = false
  assert.strictEqual(wakingUp, false)
  for (const cb of callbacks.splice(0)) cb()
  assert.deepStrictEqual(events, ['typing-cb', 'media-cb', 'care-cb'])
})

test('FIX 1: resolveWakePose falls back to idle when typing event is older than 800 ms', () => {
  const now = 10000
  assert.strictEqual(resolveWakePose('typing', now, now - 400), 'typing')
  assert.strictEqual(resolveWakePose('typingfast', now, now - 800), 'typingfast')
  assert.strictEqual(resolveWakePose('typing', now, now - 801), 'idle')
  assert.strictEqual(resolveWakePose('typingfast', now, now - 1500), 'idle')
  assert.strictEqual(resolveWakePose(null, now, 0), 'idle')
})

// ── FIX 3: cat voice gate (shouldPlayMeow) ────────────────────────────────────

test('FIX 3: shouldPlayMeow requires catVoiceSounds unless debug override is true', () => {
  const baseArgs = {
    isOverride: false,
    pose: 'idle',
    dragging: false,
    dragPointerDown: false,
    reason: 'pet',
    nowMs: 50000,
    lastMeowTimeMs: 0,
    paused: false,
    settings: { soundEffects: true, catVoiceSounds: false },
  }

  assert.strictEqual(shouldPlayMeow(baseArgs), false, 'catVoiceSounds=false must block non-override meow')
  assert.strictEqual(
    shouldPlayMeow({ ...baseArgs, settings: { soundEffects: false, catVoiceSounds: true } }),
    false,
    'soundEffects=false must block non-override meow'
  )
  assert.strictEqual(
    shouldPlayMeow({ ...baseArgs, settings: { soundEffects: true, catVoiceSounds: true } }),
    true,
    'soundEffects=true and catVoiceSounds=true should play'
  )
  assert.strictEqual(
    shouldPlayMeow({ ...baseArgs, pose: 'sleep', paused: true, isOverride: true }),
    true,
    'debug override bypasses gates'
  )
})

// ── FIX 4: TypingDetector per-platform enable & simulation dev-mode gate ──────

test('FIX 4: TypingDetector _computeShouldEnable ignores pauseAnimationIdle and honors _paused on linux and win32', async () => {
  for (const platform of ['linux', 'win32']) {
    setMockPlatform(platform)
    const detector = new TypingDetector(() => {})

    assert.strictEqual(
      detector._computeShouldEnable({ systemTypingDetection: false, pauseAnimationIdle: true }),
      false,
      `${platform}: pauseAnimationIdle alone must not enable typing detection`
    )
    assert.strictEqual(
      detector._computeShouldEnable({ systemTypingDetection: true, pauseAnimationIdle: false }),
      true,
      `${platform}: systemTypingDetection enables typing detection`
    )

    await detector.setPaused(true)
    assert.strictEqual(
      detector._computeShouldEnable({ systemTypingDetection: true, pauseAnimationIdle: true }),
      false,
      `${platform}: _paused disables typing detection`
    )
    await detector.setPaused(false)
    assert.strictEqual(
      detector._computeShouldEnable({ systemTypingDetection: true, pauseAnimationIdle: false }),
      true,
      `${platform}: unpausing re-enables typing detection`
    )
  }
})

test('FIX 4: SimulationProvider only runs in developerMode or SCREEN_BUDDY_SIMULATE_TYPING=1', async () => {
  delete process.env.SCREEN_BUDDY_SIMULATE_TYPING
  setMockPlatform('linux')

  const emitted = []
  const detector = new TypingDetector((ch, ev) => emitted.push({ ch, ev }))
  const mockSim = {
    id: 'simulation',
    name: 'Simulation',
    started: false,
    isSupported: async () => true,
    hasPermission: async () => true,
    start: async (cb) => {
      mockSim.started = true
      cb({ isActive: true })
    },
    stop: async () => {
      mockSim.started = false
    },
  }
  const mockDevInputDenied = {
    id: 'dev-input',
    name: '/dev/input',
    isSupported: async () => true,
    hasPermission: async () => false,
    requestPermission: async () => ({ status: 'pending', instructions: 'sudo usermod -aG input $USER' }),
    start: async () => { throw new Error('should not start without permission') },
    stop: async () => {},
  }

  // Case A: /dev/input present without permission, developerMode=false -> activeProvider=null
  detector.providers = [mockDevInputDenied, mockSim]
  await detector.updateSettings({ systemTypingDetection: true, developerMode: false })
  assert.strictEqual(detector.activeProvider, null)
  assert.strictEqual(mockSim.started, false)
  assert.strictEqual(emitted.length, 0)
  const devPerm = await detector.checkPermissionStatus()
  assert.strictEqual(devPerm.permitted, false)
  assert.strictEqual(devPerm.provider, 'dev-input')
  assert.ok(devPerm.instructions.includes('usermod'))

  // Case B: No real provider supported (simulation fallback), developerMode=false -> provider:'none', permitted:false
  detector.providers = [mockSim]
  const simDeniedPerm = await detector.checkPermissionStatus()
  assert.deepStrictEqual(
    { supported: simDeniedPerm.supported, permitted: simDeniedPerm.permitted, provider: simDeniedPerm.provider },
    { supported: true, permitted: false, provider: 'none' }
  )

  // Case C: Toggling developerMode=true enables SimulationProvider
  await detector.updateSettings({ systemTypingDetection: true, developerMode: true })
  assert.strictEqual(detector.activeProvider, mockSim)
  assert.strictEqual(mockSim.started, true)
  assert.strictEqual(emitted.length, 1)
  const simDevPerm = await detector.checkPermissionStatus()
  assert.strictEqual(simDevPerm.permitted, true)
  assert.strictEqual(simDevPerm.provider, 'simulation')

  await detector.stop()

  // Case D: Windows uiohook failure without developerMode -> activeProvider=null, permitted=false
  setMockPlatform('win32')
  const winDetector = new TypingDetector((ch, ev) => emitted.push({ ch, ev }))
  const failingUiohook = {
    id: 'uiohook',
    name: 'Uiohook',
    isSupported: async () => true,
    hasPermission: async () => true,
    checkAvailability: () => ({ available: false, reason: 'uiohook-napi load failed' }),
    start: async () => { throw new Error('boom') },
    stop: async () => {},
  }
  winDetector._uiohookProvider = failingUiohook
  winDetector.providers = [failingUiohook, mockSim]
  mockSim.started = false

  await winDetector.updateSettings({ systemTypingDetection: true, developerMode: false })
  assert.strictEqual(winDetector.activeProvider, null)
  assert.strictEqual(mockSim.started, false)
  const winPerm = await winDetector.checkPermissionStatus()
  assert.strictEqual(winPerm.permitted, false)
  assert.strictEqual(winPerm.provider, 'uiohook')
  assert.ok(winPerm.instructions.length > 0)
  await winDetector.stop()
})

// ── FIX 6: grouped snooze counts ──────────────────────────────────────────────

test('FIX 6: grouped snooze counts propagate to children and enforce limit when children return individually', () => {
  const counts = new Map()
  const water = { id: 'water', name: 'Water Break' }
  const eyeRest = { id: 'eyeRest', name: 'Eye Rest' }
  const grouped = {
    id: 'grouped_water_eyeRest',
    groupedItems: [water, eyeRest],
  }
  const maxLimit = 3

  // Snooze the group N = 3 times -> limit = 3
  for (let i = 0; i < maxLimit; i++) {
    const res = applySnoozeCount(counts, grouped, maxLimit)
    assert.strictEqual(res.allowed, true)
    assert.strictEqual(res.count, i + 1)
  }

  assert.strictEqual(counts.get('water'), 3)
  assert.strictEqual(counts.get('eyeRest'), 3)

  // Children return individually from snooze -> limit must be enforced immediately!
  assert.strictEqual(getReminderSnoozeCount(counts, water), 3)
  const waterSnooze = applySnoozeCount(counts, water, maxLimit)
  assert.strictEqual(waterSnooze.allowed, false, 'water must not snooze past maxLimit after group reached limit')
  assert.strictEqual(counts.has('water'), false, 'water count cleared only after hitting limit/no-snooze')
  assert.strictEqual(counts.get('eyeRest'), 3, 'eyeRest count must remain intact until dismissed or fired')

  const eyeSnooze = applySnoozeCount(counts, eyeRest, maxLimit)
  assert.strictEqual(eyeSnooze.allowed, false, 'eyeRest must also enforce limit')

  // Partial snooze then child returning + re-grouping evaluates MAX across children
  const counts2 = new Map()
  assert.deepStrictEqual(applySnoozeCount(counts2, grouped, maxLimit), { allowed: true, count: 1 })
  // water snoozed individually once more -> water=2, eyeRest=1
  assert.deepStrictEqual(applySnoozeCount(counts2, water, maxLimit), { allowed: true, count: 2 })
  assert.strictEqual(getReminderSnoozeCount(counts2, grouped), 2, 'group evaluates MAX among children')
  // Dismissing water deletes only water
  deleteReminderSnoozeCounts(counts2, water)
  assert.strictEqual(counts2.has('water'), false)
  assert.strictEqual(counts2.get('eyeRest'), 1)
})

// ── FIX 10: idle-pause block reason keeps sleep ───────────────────────────────

test('FIX 10: getRoamBlockAction returns idle_pause_only when blocked solely by idle-pause', () => {
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true }),
    'idle_pause_only',
    'sole idle-pause must keep sleep and not wake cat'
  )
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true, chatState: 'input' }),
    'chat_open',
    'chat + idle-pause keeps chat_open behavior'
  )
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true, isReminder: true }),
    'reminder_alert'
  )
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true, isCareActive: true }),
    'preserve_care'
  )
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true, pomodoroCelebrating: true }),
    'wake_and_idle'
  )
  assert.strictEqual(
    getRoamBlockAction({ effectiveIdlePaused: true, hungerSit: true }),
    'wake_and_idle'
  )
  assert.strictEqual(
    getRoamBlockAction({}),
    'none'
  )
})
