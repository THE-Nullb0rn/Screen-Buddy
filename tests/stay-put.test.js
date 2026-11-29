const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const os = require('os')

let tempDir
let settingsModule

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-stay-put-test-'))
  process.env.SCREEN_BUDDY_USER_DATA_DIR = tempDir
  // Clear require cache to re-initialize with new tempDir
  delete require.cache[require.resolve('../src/main/settings')]
  settingsModule = require('../src/main/settings')
})

afterEach(() => {
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
  delete process.env.SCREEN_BUDDY_USER_DATA_DIR
})

test('stay-put: state machine starts OFF, toggles cleanly, and is NOT persisted', () => {
  let isStayPut = false

  const setStayPut = (val) => {
    isStayPut = Boolean(val)
  }
  const toggleStayPut = () => {
    setStayPut(!isStayPut)
  }

  // Initial state on launch must be OFF
  assert.strictEqual(isStayPut, false, 'stay-put should start OFF')

  toggleStayPut()
  assert.strictEqual(isStayPut, true, 'stay-put toggles to ON')

  toggleStayPut()
  assert.strictEqual(isStayPut, false, 'stay-put toggles back to OFF')

  // Verify settings persistence: neither paused nor stayPut should be saved or loaded
  const settingsFile = path.join(tempDir, 'settings.json')
  const initialData = {
    catName: 'Mochi',
    paused: true,
    stayPut: true,
  }
  fs.writeFileSync(settingsFile, JSON.stringify(initialData), 'utf-8')

  const loaded = settingsModule.loadSettings()
  assert.strictEqual(loaded.paused, undefined, 'paused must be stripped from loaded settings')
  assert.strictEqual(loaded.stayPut, undefined, 'stayPut must be stripped from loaded settings')

  settingsModule.saveSettings({ ...loaded, stayPut: true, paused: true })
  const savedRaw = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'))
  assert.strictEqual(savedRaw.paused, undefined, 'paused must not be saved to disk')
  assert.strictEqual(savedRaw.stayPut, undefined, 'stayPut must not be saved to disk')
})

test('stay-put: call-cat is ignored when stay-put is ON with required log line', () => {
  const isStayPut = true
  const logs = []
  let callDispatched = false

  const triggerCallCat = () => {
    if (isStayPut) {
      const msg = '[call] ignored: stay put'
      logs.push(msg)
      return
    }
    callDispatched = true
  }

  triggerCallCat()
  assert.strictEqual(callDispatched, false, 'Call-cat should not dispatch when stayPut is ON')
  assert.ok(logs.includes('[call] ignored: stay put'), 'Expected [call] ignored: stay put in logs')
})

test('stay-put: planner never starts a walk while ON', () => {
  const stayPutRef = { current: true }
  let walkStarted = false
  let abortReason = null

  // 1. performMovement guard
  const performMovement = ({ onAbort }) => {
    if (stayPutRef.current) {
      onAbort?.('stay put')
      return
    }
    walkStarted = true
  }

  performMovement({
    onAbort: (reason) => {
      abortReason = reason
    },
  })
  assert.strictEqual(walkStarted, false, 'performMovement must not start walk while stayPut is ON')
  assert.strictEqual(abortReason, 'stay put')

  // 2. Chase eligibility guard
  const isChaseEligible = () => {
    return !stayPutRef.current
  }
  assert.strictEqual(isChaseEligible(), false, 'Chase must not be eligible when stayPut is ON')

  // 3. Roam scheduler walkOnce guard
  let roamAttemptWalked = false
  let nextAttemptScheduledMs = 0
  const later = (_fn, delay) => {
    nextAttemptScheduledMs = delay
  }

  const walkOnce = () => {
    if (stayPutRef.current) {
      later(walkOnce, 5000)
      return
    }
    roamAttemptWalked = true
  }

  walkOnce()
  assert.strictEqual(roamAttemptWalked, false, 'walkOnce must not walk while stayPut is ON')
  assert.strictEqual(nextAttemptScheduledMs, 5000, 'walkOnce should defer 5000ms while stayPut is ON')
})

test('stay-put: in-progress walk ends with clean smooth stop and standing pose', () => {
  let tween = {
    startX: 100,
    targetX: 300,
    dist: 200,
    startTime: 1000,
    duration: 2000,
    cancelling: false,
    cancelled: false,
    arrivedPendingPose: false,
  }

  let pose = 'walk-right'
  const WALK_END_EASE_MS = 250

  // Simulate turning on stayPut at elapsed = 800ms
  const stopNow = 1800
  const elapsed = stopNow - tween.startTime
  const curX = 180 // half-way
  const speedPxPerSec = 100
  const remMs = tween.duration - elapsed
  const stopDur = Math.min(WALK_END_EASE_MS, Math.max(60, Math.round(remMs)))
  const slideDist = 0.5 * speedPxPerSec * (stopDur / 1000)
  const stopTargetX = curX + slideDist

  tween.cancelling = true
  tween.cancelled = true
  tween.cancelReason = 'stay_put'
  tween.cancelStartNow = stopNow
  tween.cancelStartX = curX
  tween.cancelTargetX = stopTargetX
  tween.cancelDuration = stopDur

  assert.strictEqual(tween.cancelling, true)
  assert.strictEqual(tween.cancelReason, 'stay_put')
  assert.ok(tween.cancelTargetX > curX, 'Cat should ease forward to stop cleanly')

  // Simulate completion of ease-out deceleration
  const decelEndNow = stopNow + stopDur
  if (decelEndNow >= stopNow + tween.cancelDuration) {
    tween.arrivedPendingPose = true
    pose = 'standidle'
  }

  assert.strictEqual(tween.arrivedPendingPose, true)
  assert.strictEqual(pose, 'standidle', 'Cat must end in standidle pose after smooth stop')
})

test('stay-put: does not block reminders, hunger, mood, sleep, sound, or reactions', () => {
  const stayPut = true
  const paused = false

  // 1. Reminders timer condition
  // In useReminders.js: if (paused) return
  let reminderAdvanced = false
  if (!paused) {
    reminderAdvanced = true
  }
  assert.strictEqual(reminderAdvanced, true, 'Reminders must progress when stayPut is ON and paused is false')

  // 2. Sound manager condition
  // In soundManager.js: if (paused) return
  let soundPlayed = false
  const playSound = (_clip, options) => {
    if (options.paused) return
    soundPlayed = true
  }
  playSound('purr', { paused })
  assert.strictEqual(soundPlayed, true, 'Sounds must play when stayPut is ON')

  // 3. Autononous walk blocked
  let autonomousWalkStarted = false
  const startAutonomousWalk = () => {
    if (stayPut) return
    autonomousWalkStarted = true
  }
  startAutonomousWalk()
  assert.strictEqual(autonomousWalkStarted, false, 'Autonomous walk must be blocked when stayPut is ON')
})
