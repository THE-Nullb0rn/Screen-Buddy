const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const ROOT = path.join(__dirname, '..')
const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'main.js'), 'utf8')
const mascotSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'Mascot.jsx'), 'utf8')

function extractSlice(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker)
  assert.notEqual(start, -1, `Missing start marker: ${startMarker}`)
  const end = src.indexOf(endMarker, start)
  assert.notEqual(end, -1, `Missing end marker: ${endMarker}`)
  return src.slice(start, end)
}

function createFakeTimers() {
  let seq = 1
  const timers = new Map()
  return {
    setTimeout(fn, ms) {
      const id = seq++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    async fireNextPoll() {
      // Find the next non-30s poll timer and fire it
      for (const [id, entry] of timers.entries()) {
        if (entry.ms <= 1000) {
          timers.delete(id)
          await entry.fn()
          return true
        }
      }
      return false
    },
    activeCount() {
      return timers.size
    },
  }
}

function loadRealMainCallPath({ cursorRef, onSend, logs }) {
  const timers = createFakeTimers()
  const section = extractSlice(
    mainSrc,
    'const CALL_CANCEL_MOVE_PX =',
    'function installCallHotkeyFallback()'
  )
  const callStateHandler = extractSlice(
    mainSrc,
    "ipcMain.on('mascot:call-state',",
    "// On-demand cursor offset query"
  )
  const ipcHandlers = new Map()
  const sandbox = {
    Math,
    Number,
    Date,
    Boolean,
    JSON,
    console: {
      log: (msg) => logs.push(msg),
      warn: (msg) => logs.push(`WARN:${msg}`),
    },
    process: { env: {} },
    setTimeout: (fn, ms) => timers.setTimeout(fn, ms),
    clearTimeout: (id) => timers.clearTimeout(id),
    electronScreen: {
      getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
      getCursorScreenPoint: () => ({ x: cursorRef.x, y: cursorRef.y }),
    },
    execFileAsync: async () => { throw new Error('unused') },
    eyeTrackingTimer: null,
    lastKnownCursorX: null,
    lastKnownCursorY: null,
    lastEyeCursorSampleTime: 0,
    hyprctlSpawnCount: 0,
    isStayPut: false,
    isParked: false,
    isShuttingDown: false,
    effectivePauseState: () => false,
    mainWindow: {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel, payload) => onSend(channel, payload),
      },
    },
    ipcMain: {
      on: (ch, fn) => ipcHandlers.set(ch, fn),
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(`${section}\n${callStateHandler}\n;globalThis.__api = { CALL_CANCEL_MOVE_PX, triggerCallCat, stopCallCursorWatch, getActiveWatch: () => activeCallWatch, setStayPut: (v) => { isStayPut = v }, setPaused: (v) => { isParked = v } };`, sandbox)
  return {
    ...sandbox.__api,
    timers,
    sendCallState: (callId) => ipcHandlers.get('mascot:call-state')?.({}, callId),
  }
}

async function loadRealMascotCallPath({ companionId = 'cat', startX = 300, drawnAnim = null, sendCallState = () => {} } = {}) {
  const walkPlanner = await import('../src/renderer/src/walkPlanner.js')
  const dogBehavior = await import('../src/renderer/src/dogBehavior.js')
  const priorityRules = await import('../src/renderer/src/priorityRules.js')

  const beginStopSrc = extractSlice(
    mascotSrc,
    'const beginSmoothWalkStop = useCallback(',
    'beginSmoothWalkStopRef.current = beginSmoothWalkStop'
  )
  const listenerSrc = extractSlice(
    mascotSrc,
    '// ── Part 4: Call Cat Listener',
    '// ── Part 5: Launch Greeting'
  )

  const listeners = new Map()
  const logs = []
  const events = {
    accents: [],
    meows: 0,
    persisted: [],
    callStates: [],
    waits: [],
    poses: [],
    walkMs: [],
    walkRates: [],
    performMovementCalls: 0,
  }
  let fakeNow = 1000
  const posRef = { current: { x: startX, y: 30 } }
  const poseRef = { current: 'idle' }
  const currentDrawnAnimRef = { current: drawnAnim }
  const walkTweenRef = { current: null }
  const activeCallIdRef = { current: null }
  const callWalkTimeoutRef = { current: null }
  const activeMoveHandleRef = { current: null }
  const standingFacingRef = { current: 'right' }
  const facingRef = { current: 'right' }
  const shownQueue = []

  const getStrideForAnim = (anim) => {
    if (companionId === 'dog') {
      return anim === 'run'
        ? dogBehavior.DOG_RUN_PX_PER_CYCLE
        : anim === 'trot'
          ? dogBehavior.DOG_TROT_PX_PER_CYCLE
          : dogBehavior.DOG_WALK_PX_PER_CYCLE
    }
    return anim === 'run' ? walkPlanner.RUN_PX_PER_CYCLE : walkPlanner.WALK_PX_PER_CYCLE
  }

  const sandbox = {
    Math,
    Number,
    Date,
    Boolean,
    console: { log: (m) => logs.push(m), warn: (m) => logs.push(`WARN:${m}`) },
    performance: { now: () => fakeNow },
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    useCallback: (fn) => fn,
    useEffect: (fn) => fn(),
    setTimeout,
    clearTimeout,
    NORMAL_CAT_CX: 80,
    WALK_END_EASE_MS: walkPlanner.WALK_END_EASE_MS,
    CALL_STOP_EASE_MS: walkPlanner.CALL_STOP_EASE_MS,
    WALK_PX_PER_CYCLE: walkPlanner.WALK_PX_PER_CYCLE,
    DOG_TROT_SPEED_PX_S: dogBehavior.DOG_TROT_SPEED_PX_S,
    DOG_RUN_SPEED_PX_S: dogBehavior.DOG_RUN_SPEED_PX_S,
    DOG_TROT_PX_PER_CYCLE: dogBehavior.DOG_TROT_PX_PER_CYCLE,
    DOG_RUN_PX_PER_CYCLE: dogBehavior.DOG_RUN_PX_PER_CYCLE,
    FOLLOW_RUN_DIST_PX: dogBehavior.FOLLOW_RUN_DIST_PX,
    SPEED_FACTORS: { slow: 0.75, normal: 1.0, fast: 2.0 },
    evalTrapezoidTween: walkPlanner.evalTrapezoidTween,
    computeNominalSpeed: walkPlanner.computeNominalSpeed,
    computeWalkDuration: walkPlanner.computeWalkDuration,
    evaluateMovementPermission: priorityRules.evaluateMovementPermission,
    evaluateAnimationPermission: priorityRules.evaluateAnimationPermission,
    getMovementSpeedMultiplier: () => 1.0,
    companionRef: { current: { id: companionId } },
    displayGeometryRef: { current: { minCatX: 80, maxCatX: 1840 } },
    posRef,
    poseRef,
    stayPutRef: { current: false },
    pausedRef: { current: false },
    draggingRef: { current: false },
    dragPointerDownRef: { current: false },
    fallingRef: { current: false },
    fallRafRef: { current: null },
    wakingUpRef: { current: false },
    wakeTargetPoseRef: { current: null },
    wakeCallbacksRef: { current: [] },
    chatStateRef: { current: 'idle' },
    activeCardTierRef: { current: 'none' },
    isCareActionRef: { current: false },
    isReactionActiveRef: { current: false },
    typingActiveRef: { current: false },
    lastWakeSourceRef: { current: 'call' },
    isDebugRef: { current: false },
    roamGenRef: { current: 0 },
    roamTimeoutRef: { current: null },
    cancelActiveLifeChainRef: { current: () => {} },
    cancelActiveZoomiesRef: { current: (reason) => { events.zoomiesCancelled = events.zoomiesCancelled || []; events.zoomiesCancelled.push(reason) } },
    activeMoveHandleRef,
    walkTweenRef,
    activeCallIdRef,
    callWalkTimeoutRef,
    standingFacingRef,
    facingRef,
    catAnimationSpeedRef: { current: 'normal' },
    statsRef: { current: { energy: 100 } },
    getStrideForAnimRef: { current: getStrideForAnim },
    liveWalkSpeedRef: { current: 1 },
    walkCyclesCompletedRef: { current: 0 },
    dragTargetRef: { current: null },
    currentDrawnAnimRef,
    triggerAccentRef: { current: (a) => events.accents.push(a) },
    waitForAnimShownRef: {
      current: (anim, cb, opts) => {
        events.waits.push(anim)
        const entry = { anim, cb, opts, cancelled: false }
        shownQueue.push(entry)
        return () => { entry.cancelled = true }
      },
    },
    performMovementRef: {
      current: () => {
        events.performMovementCalls += 1
        throw new Error('proceedCallWalk MUST NOT go through performMovement')
      },
    },
    setIsHoveringHead: () => {},
    moodHandleShortcutCall: () => {},
    cancelIdleAndOneShot: () => {},
    playOneShot: (_name, cb) => cb?.(),
    onCallMeow: () => { events.meows += 1 },
    setPose: (p) => { poseRef.current = p; events.poses.push(p) },
    setWalkMs: (ms) => events.walkMs.push(ms),
    setWalkSpeedRate: (r) => events.walkRates.push(r),
    isReminder: false,
    chatState: 'idle',
    window: {
      api: {
        on: (ch, fn) => {
          listeners.set(ch, fn)
          return () => listeners.delete(ch)
        },
        notifyCallWalkState: (id) => {
          events.callStates.push(id)
          sendCallState(id)
        },
        persistPosition: (px, py) => events.persisted.push({ x: px, y: py }),
      },
    },
  }

  vm.createContext(sandbox)
  vm.runInContext(`${beginStopSrc}\n${listenerSrc}`, sandbox)

  const commitDrawnAnim = (anim) => {
    currentDrawnAnimRef.current = anim
    const pending = shownQueue.splice(0, shownQueue.length)
    for (const entry of pending) {
      if (!entry.cancelled && entry.anim === anim) entry.cb()
    }
  }

  // Advance the active tween using the exact Mascot.jsx rAF equations (normal + cancelling)
  const stepTween = (dtMs = 16) => {
    const tw = walkTweenRef.current
    if (!tw) return
    fakeNow += dtMs
    if (tw.arrivedPendingPose) {
      walkTweenRef.current = null
      tw.onComplete?.()
      return
    }
    if (tw.cancelling) {
      const stopElapsed = Math.max(0, fakeNow - tw.cancelStartNow)
      const stopDur = Math.max(1, tw.cancelDuration)
      const u = Math.min(1, stopElapsed / stopDur)
      const decelFrac = 1 - (1 - u) * (1 - u)
      const stopX = tw.cancelStartX + (tw.cancelTargetX - tw.cancelStartX) * decelFrac
      if (u >= 1) {
        posRef.current = { x: tw.cancelTargetX, y: posRef.current.y }
        tw.lastRenderedX = tw.cancelTargetX
        tw.targetX = tw.cancelTargetX
        tw.dist = Math.abs(tw.cancelTargetX - tw.startX)
        tw.arrivedPendingPose = true
        tw.endNow = fakeNow
      } else {
        posRef.current = { x: stopX, y: posRef.current.y }
        tw.lastRenderedX = stopX
      }
      return
    }
    const elapsed = Math.max(0, fakeNow - tw.startTime)
    const { fraction } = walkPlanner.evalTrapezoidTween(elapsed, tw.duration, tw.dist)
    const newX = tw.startX + (tw.targetX - tw.startX) * fraction
    posRef.current = { x: newX, y: posRef.current.y }
    tw.lastRenderedX = newX
    if (elapsed >= tw.duration) {
      posRef.current = { x: tw.targetX, y: posRef.current.y }
      tw.lastRenderedX = tw.targetX
      tw.arrivedPendingPose = true
      tw.endNow = fakeNow
    }
  }

  return {
    emitCall: (payload) => listeners.get('mascot:call')?.(payload),
    emitCancel: (payload) => listeners.get('mascot:call-cancel')?.(payload),
    commitDrawnAnim,
    stepTween,
    runToDone: (maxFrames = 1000) => {
      for (let i = 0; i < maxFrames && walkTweenRef.current; i++) stepTween(16)
    },
    getPos: () => posRef.current,
    getPose: () => poseRef.current,
    getTween: () => walkTweenRef.current,
    getActiveCallId: () => activeCallIdRef.current,
    events,
    logs,
  }
}

test('Real call-to-cursor path: cat walks & reaches target; dog picks trot/run with matching stride/fps/pose/waitForAnimShown/idle reset', async () => {
  // 1. Cat walks (even for > 700 px) and does NOT touch performMovement
  const cat = await loadRealMascotCallPath({ companionId: 'cat', startX: 300 })
  cat.emitCall({ callId: 1, cursorX: 1400, cursorY: 500 })
  assert.equal(cat.getPose(), 'walk-right')
  assert.deepEqual(cat.events.waits, ['walk'])
  assert.equal(cat.getTween(), null, 'waits until walk frame is drawn')
  cat.commitDrawnAnim('walk')
  const catTw = cat.getTween()
  assert.ok(catTw, 'call must start its own walkTweenRef tween')
  assert.equal(catTw.kind, 'call')
  assert.equal(catTw.anim, 'walk')
  assert.equal(catTw.baseFps, 12)
  assert.equal(catTw.totalFrames, 8)
  assert.equal(cat.events.performMovementCalls, 0)
  cat.runToDone()
  assert.equal(cat.getPos().x, 1400)
  assert.equal(cat.getPose(), 'idle')
  assert.equal(cat.getActiveCallId(), null)
  assert.equal(cat.events.meows, 1)
  assert.ok(cat.events.accents.includes('is-squash'))
  assert.deepEqual(cat.events.persisted, [{ x: 1400, y: 30 }])

  // 2. Dog <= 700 px picks trot (trot-right, 107 px/s, 58.36 px/cycle, 6f@11fps)
  const dogTrot = await loadRealMascotCallPath({ companionId: 'dog', startX: 300 })
  dogTrot.emitCall({ callId: 2, cursorX: 800, cursorY: 500 })
  assert.equal(dogTrot.getPose(), 'trot-right')
  assert.deepEqual(dogTrot.events.waits, ['trot'])
  dogTrot.commitDrawnAnim('trot')
  const trotTw = dogTrot.getTween()
  assert.equal(trotTw.anim, 'trot')
  assert.equal(trotTw.strideL, 58.36)
  assert.equal(trotTw.baseFps, 11)
  assert.equal(trotTw.totalFrames, 6)
  assert.equal(dogTrot.events.performMovementCalls, 0)
  dogTrot.runToDone()
  assert.equal(dogTrot.getPos().x, 800)
  assert.equal(dogTrot.getPose(), 'idle')
  assert.equal(dogTrot.events.meows, 1)

  // 3. Dog > 700 px picks run (run-left, 130 px/s, 60 px/cycle, 6f@13fps)
  const dogRun = await loadRealMascotCallPath({ companionId: 'dog', startX: 1500 })
  dogRun.emitCall({ callId: 3, cursorX: 300, cursorY: 500 })
  assert.equal(dogRun.getPose(), 'run-left')
  assert.deepEqual(dogRun.events.waits, ['run'])
  dogRun.commitDrawnAnim('run')
  const runTw = dogRun.getTween()
  assert.equal(runTw.anim, 'run')
  assert.equal(runTw.strideL, 60)
  assert.equal(runTw.baseFps, 13)
  assert.equal(runTw.totalFrames, 6)
  assert.equal(dogRun.events.performMovementCalls, 0)
  dogRun.runToDone()
  assert.equal(dogRun.getPos().x, 300)
  assert.equal(dogRun.getPose(), 'idle')
  assert.equal(dogRun.events.meows, 1)
})

test('Real main.js + Mascot.jsx call watch: 59 px = no cancel, 61 px = smooth cancel, second call works', async () => {
  const cursorRef = { x: 1200, y: 500 }
  const mainLogs = []
  let mascot = null

  const main = loadRealMainCallPath({
    cursorRef,
    logs: mainLogs,
    onSend: (ch, payload) => {
      if (ch === 'mascot:call') mascot?.emitCall(payload)
      if (ch === 'mascot:call-cancel') mascot?.emitCancel(payload)
    },
  })
  assert.equal(main.CALL_CANCEL_MOVE_PX, 60)

  mascot = await loadRealMascotCallPath({
    companionId: 'dog',
    startX: 200,
    sendCallState: (callId) => main.sendCallState(callId),
  })

  // Call 1: cursor moves 59 px -> NO cancel, dog runs to target 1200
  await main.triggerCallCat()
  assert.equal(mascot.getActiveCallId(), 1)
  mascot.commitDrawnAnim('run')
  cursorRef.x = 1259 // 59 px move -> no cancel
  await main.timers.fireNextPoll()
  assert.equal(mascot.getTween().cancelling, false, '59 px move must NOT cancel')
  assert.ok(main.getActiveWatch(), 'watch remains active at 59 px')
  cursorRef.x = 1260 // 60 px move -> still <= 60, no cancel
  await main.timers.fireNextPoll()
  assert.equal(mascot.getTween().cancelling, false, '60 px move must NOT cancel')
  mascot.runToDone()
  assert.equal(mascot.getPos().x, 1200)
  assert.equal(mascot.getPose(), 'idle')
  assert.equal(mascot.events.meows, 1)
  assert.equal(main.getActiveWatch(), null, 'watch cleared on arrival')

  // Call 2: cursor moves 61 px mid-walk -> mascot:call-cancel -> 700 ms smooth decel stop (~35-45 px slide), no meow/squash
  cursorRef.x = 300
  await main.triggerCallCat()
  assert.equal(mascot.getActiveCallId(), 2)
  mascot.commitDrawnAnim('run')
  for (let i = 0; i < 40; i++) mascot.stepTween(16)
  const xBeforeCancel = mascot.getPos().x
  assert.ok(xBeforeCancel < 1180 && xBeforeCancel > 300)

  cursorRef.x = 361 // 61 px move
  await main.timers.fireNextPoll()
  assert.ok(mainLogs.includes('[call] cancelled: cursor moved 61px'))
  assert.equal(main.getActiveWatch(), null)
  const cancelledTw = mascot.getTween()
  assert.equal(cancelledTw.cancelling, true, '61 px move must trigger smooth cancel')
  assert.equal(cancelledTw.cancelReason, 'call_cancel')
  assert.equal(cancelledTw.cancelDuration, 700, 'call_cancel must use CALL_STOP_EASE_MS = 700')
  const slideDist = Math.abs(cancelledTw.cancelTargetX - cancelledTw.cancelStartX)
  assert.ok(slideDist >= 30 && slideDist <= 50, `expected ~35-45 px slide, got ${slideDist.toFixed(1)} px`)
  assert.ok(cancelledTw.cancelTargetX > 300 && cancelledTw.cancelTargetX < xBeforeCancel, 'smooth decel slides past cancel point without reaching target')
  mascot.runToDone()
  assert.equal(mascot.getPose(), 'idle')
  assert.equal(mascot.events.meows, 1, 'cancelled call must not trigger arrival meow')
  assert.ok(mascot.getPos().x > 300, 'companion stopped short of target on cancel')

  // Call 3: new call mid-slide replaces the cancelling tween cleanly and reaches target
  cursorRef.x = 1400
  await main.triggerCallCat()
  assert.equal(mascot.getActiveCallId(), 3)
  assert.equal(mascot.getPose(), 'trot-right')
  mascot.commitDrawnAnim('trot')
  mascot.runToDone()
  assert.equal(mascot.getPos().x, 1400)
  assert.equal(mascot.getPose(), 'idle')
  assert.equal(mascot.events.meows, 2)
})

test('CALL_STOP_EASE_MS is used only for call_cancel; WALK_END_EASE_MS stays 250; CSP allows img-src data:', async () => {
  const { WALK_END_EASE_MS, CALL_STOP_EASE_MS } = await import('../src/renderer/src/walkPlanner.js')
  assert.equal(WALK_END_EASE_MS, 250)
  assert.equal(CALL_STOP_EASE_MS, 700)
  const indexHtml = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8')
  assert.ok(indexHtml.includes("img-src 'self' data:"), 'CSP must allow data: images for CompanionIdlePhoto')
})

test('Leftover removal check: no live cursor tracker or mascot:cursor-live remains in call path', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'renderer', 'src', 'cursorTracking.js')), false)
  assert.ok(!mascotSrc.includes('mascot:cursor-live'))
  assert.ok(!mascotSrc.includes('createLiveCursorTracker'))
  assert.ok(!mascotSrc.includes('processLiveCursorSample'))
  assert.ok(!mascotSrc.includes('computeCallBrakePlan'))
  assert.ok(!mainSrc.includes('mascot:cursor-live'))
  assert.ok(!mainSrc.includes('mascot:cursor-watch'))
  assert.ok(!mainSrc.includes('ensureLiveCursorStream'))
})
