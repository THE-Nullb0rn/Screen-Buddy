'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.resolve(__dirname, '..')
const RENDERER_ROOT = path.join(ROOT, 'src', 'renderer')

async function withViteSsr(fn) {
  const { createServer } = await import('vite')
  const { default: react } = await import('@vitejs/plugin-react')
  const server = await createServer({
    configFile: false,
    root: RENDERER_ROOT,
    plugins: [react()],
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  try {
    return await fn(server)
  } finally {
    await server.close()
  }
}

test('registry: every animation name used by the code resolves to an existing strip for BOTH companions', async () => {
  await withViteSsr(async (server) => {
    const { getCompanion, resolveCompanionAnim } = await server.ssrLoadModule('/src/companions/index.js')

    const codeAnimNames = [
      'idle',
      'walk',
      'run',
      'stalk',
      'sleep',
      'eat',
      'drink',
      'fall',
      'drag',
      'pet',
      'purr',
      'talk',
      'typing',
      'typingfast',
      'stretch',
      'wakeup',
      'yawn',
      'sad',
      'curious',
      'lookaround',
      'annoyed',
      'toyplay',
      'play',
      'crouch',
      'crouchpounce',
      'pounce',
      'jump',
      'proud',
      'sitdown',
      'standup',
      'standidle',
      'tailflick',
      'groom',
      'loaf',
      'gift',
      'knockoff',
      'siderest',
      // Dog-native names
      'sitwag',
      'bark',
      'playbow',
      'headtilt',
      'carry',
      'land',
      'hungry',
      'thirsty',
    ]

    for (const id of ['cat', 'dog']) {
      const companion = getCompanion(id)
      const animDir = path.join(ROOT, 'src', 'renderer', 'src', 'assets', `${id}-sprite`, 'anims')

      for (const name of codeAnimNames) {
        if (id === 'cat' && ['sitwag', 'bark', 'playbow', 'headtilt', 'carry', 'land', 'hungry', 'thirsty'].includes(name)) {
          continue
        }
        const res = resolveCompanionAnim(id, name)
        assert.equal(res.mapped, true, `Expected ${id} to have mapping for "${name}"`)

        const inStripManifest = Boolean(companion.animsManifest?.animations?.[res.anim])
        const inLegacyManifest = Boolean(companion.defaultManifest?.animations?.[res.anim])
        assert.ok(
          inStripManifest || inLegacyManifest,
          `Expected ${id} manifest to contain "${res.anim}" (from "${name}")`
        )

        if (inStripManifest) {
          const pngPath = path.join(animDir, `${res.anim}.png`)
          assert.ok(fs.existsSync(pngPath), `Expected PNG strip at ${pngPath}`)
        }
      }
    }
  })
})

test('settings: companion defaults to cat, migrates legacy files, and validates cat|dog', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-companion-settings-'))
  const origEnv = process.env.SCREEN_BUDDY_USER_DATA_DIR
  process.env.SCREEN_BUDDY_USER_DATA_DIR = tmpDir

  try {
    fs.writeFileSync(
      path.join(tmpDir, 'settings.json'),
      JSON.stringify({ catOpacity: 85 }),
      'utf-8'
    )

    delete require.cache[require.resolve('../src/main/settings.js')]
    const settingsMod = require('../src/main/settings.js')

    assert.equal(settingsMod.DEFAULT_SETTINGS.companion, 'cat')
    assert.equal(settingsMod.DEFAULT_SETTINGS.dogFollowCursor, true)
    assert.equal(settingsMod.DEFAULT_SETTINGS.dogZoomies, true)

    const loaded = settingsMod.loadSettings()
    assert.equal(loaded.companion, 'cat')
    assert.equal(loaded.catOpacity, 85)

    fs.writeFileSync(
      path.join(tmpDir, 'settings.json'),
      JSON.stringify({ companion: 'hamster' }),
      'utf-8'
    )
    const migratedInvalid = settingsMod.loadSettings()
    assert.equal(migratedInvalid.companion, 'cat')

    assert.deepEqual(settingsMod.validateSettingsUpdate({ companion: 'dog' }), { companion: 'dog' })
    assert.deepEqual(settingsMod.validateSettingsUpdate({ companion: 'cat' }), { companion: 'cat' })
    assert.deepEqual(settingsMod.validateSettingsUpdate({ companion: 'bird' }), {})
    assert.deepEqual(settingsMod.validateSettingsUpdate({ companion: 123 }), {})
  } finally {
    if (origEnv === undefined) delete process.env.SCREEN_BUDDY_USER_DATA_DIR
    else process.env.SCREEN_BUDDY_USER_DATA_DIR = origEnv
    delete require.cache[require.resolve('../src/main/settings.js')]
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('species string helper sp() translates cat/meow/purr strings for dog and keeps cat unchanged', async () => {
  await withViteSsr(async (server) => {
    const { sp } = await server.ssrLoadModule('../main/companionsMeta.js')

    assert.equal(sp('Call cat', 'cat'), 'Call cat')
    assert.equal(sp('Call cat', 'dog'), 'Call dog')
    assert.equal(sp('Cat Style', 'dog'), 'Dog Style')
    assert.equal(sp('Cat voice / meows', 'dog'), 'Dog voice / barks')
    assert.equal(sp('Adjust how transparent the cat appears on screen', 'dog'), 'Adjust how transparent the dog appears on screen')
    assert.equal(sp('Meow when ignored', 'dog'), 'Bark when ignored')
    assert.equal(sp('purr', 'dog'), 'wag')
  })
})

test('dogBehavior: evaluateHeelFollow and shouldTriggerHeelHeadTilt', async () => {
  const { evaluateHeelFollow, shouldTriggerHeelHeadTilt } = await import('../src/renderer/src/dogBehavior.js')

  const near = evaluateHeelFollow({
    enabled: true,
    capability: true,
    cursorX: 600,
    dogX: 500,
    minX: 80,
    maxX: 1840,
  })
  assert.equal(near.shouldFollow, false)

  const right = evaluateHeelFollow({
    enabled: true,
    capability: true,
    cursorX: 900,
    dogX: 500,
    minX: 80,
    maxX: 1840,
  })
  assert.deepEqual(right, { shouldFollow: true, targetX: 780, flipped: false })

  const left = evaluateHeelFollow({
    enabled: true,
    capability: true,
    cursorX: 200,
    dogX: 500,
    minX: 80,
    maxX: 1840,
  })
  assert.deepEqual(left, { shouldFollow: true, targetX: 320, flipped: true })

  assert.equal(
    evaluateHeelFollow({ enabled: false, capability: true, cursorX: 900, dogX: 500 }).shouldFollow,
    false
  )
  assert.equal(
    evaluateHeelFollow({ enabled: true, capability: true, cursorX: 900, dogX: 500, isAwake: false }).shouldFollow,
    false
  )

  assert.equal(
    shouldTriggerHeelHeadTilt({
      enabled: true,
      capability: true,
      isSeatedAfterHeel: true,
      cursorMoved: true,
      lastHeadTiltAt: 0,
      nowMs: 25000,
    }),
    true
  )
  assert.equal(
    shouldTriggerHeelHeadTilt({
      enabled: true,
      capability: true,
      isSeatedAfterHeel: true,
      cursorMoved: true,
      lastHeadTiltAt: 10000,
      nowMs: 15000,
    }),
    false
  )
})

test('dogBehavior: zoomies scheduler respects all blockers and computes 2.2x speed plan', async () => {
  const { canRunZoomies, planZoomiesRun } = await import('../src/renderer/src/dogBehavior.js')

  const base = {
    enabled: true,
    capability: true,
    isAwake: true,
    isIdle: true,
  }
  assert.equal(canRunZoomies(base), true)

  const blockers = [
    { isTyping: true },
    { isMusicPlaying: true },
    { chatOpen: true },
    { hasActiveCard: true },
    { isTreatment: true },
    { isStayPut: true },
    { isPaused: true },
    { isLocked: true },
    { isDragging: true },
    { isFalling: true },
    { isAwake: false },
    { isIdle: false },
    { enabled: false },
    { capability: false },
  ]
  for (const b of blockers) {
    assert.equal(canRunZoomies({ ...base, ...b }), false, `Expected blocker ${JSON.stringify(b)} to block zoomies`)
  }

  const plan = planZoomiesRun({
    dogX: 900,
    minX: 80,
    maxX: 1840,
    walkSpeedPxPerSec: 120,
    rand: () => 0.5,
  })
  assert.ok(Math.abs(plan.speedPxPerSec - 264) < 0.01)
  assert.equal(plan.pantDurationMs, 4000)
  assert.ok(plan.durationMs >= 3000 && plan.durationMs <= 6000)
  assert.ok(plan.nextIntervalMs >= 240000 && plan.nextIntervalMs <= 600000)
  assert.ok(plan.targetX >= 80 && plan.targetX <= 1840)
})

test('companion switch resets SpriteAnimator asset key and Mascot resets animation state', async () => {
  await withViteSsr(async (server) => {
    const { resolveAnimation, getAssetKey } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    const catIdle = resolveAnimation('idle', false, 'cat')
    const dogIdle = resolveAnimation('idle', false, 'dog')
    assert.notEqual(getAssetKey(catIdle), getAssetKey(dogIdle))

    const dogFastTyping = resolveAnimation('typingfast', false, 'dog')
    assert.equal(dogFastTyping.name, 'typing')
    assert.equal(dogFastTyping.fpsMultiplier, 1.6)

    const mascotSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'), 'utf-8')
    assert.ok(mascotSrc.includes('prevCompanionIdRef.current === companion.id'), 'Mascot should reset on companion switch')
    assert.ok(mascotSrc.includes("poseRef.current = 'idle'"), 'Mascot should reset pose to idle on companion switch')
  })
})

test('regression: stripLoaders are populated, resolveAnimation is stable, and frame index advances for both companions', async () => {
  await withViteSsr(async (server) => {
    const { getCompanion } = await server.ssrLoadModule('/src/companions/index.js')
    const {
      resolveAnimation,
      loadStripUrl,
      advanceFrameIndex,
    } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    for (const id of ['cat', 'dog']) {
      const companion = getCompanion(id)
      const loaderKeys = Object.keys(companion.stripLoaders || {})
      assert.ok(loaderKeys.length > 0, `Expected ${id} stripLoaders to be non-empty (import.meta.glob must not be guarded)`)

      const idleUrl = await loadStripUrl('idle', false, id)
      assert.ok(typeof idleUrl === 'string' && idleUrl.length > 0, `Expected ${id} loadStripUrl('idle') to resolve to a URL`)

      const r1 = resolveAnimation('walk', false, id)
      const r2 = resolveAnimation('walk', false, id)
      assert.deepEqual(r1, r2, `Expected resolveAnimation('walk', false, '${id}') to be stable across calls`)
      assert.ok((r1.config?.frames || 0) > 1, `Expected ${id} walk frames > 1`)
      assert.ok((r1.config?.fps || 0) > 0, `Expected ${id} walk fps > 0`)

      // Simulate frame ticks
      let idx = 0
      const seen = [idx]
      for (let tick = 0; tick < r1.config.frames; tick++) {
        const step = advanceFrameIndex(idx, r1.config.frames, true)
        idx = step.nextIdx
        seen.push(idx)
      }
      assert.equal(seen[1], 1)
      assert.equal(seen[r1.config.frames], 0, `Expected ${id} loop to wrap back to frame 0`)
    }

    const cat = getCompanion('cat')
    assert.ok(Object.keys(cat.hpStripLoaders || {}).length > 0, 'Expected cat hpStripLoaders to be non-empty')
  })
})

test('missing or broken strip falls back to an available animation instead of returning null', async () => {
  await withViteSsr(async (server) => {
    const { loadStripWithFallback, getFallbackStripCandidates } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    const candidates = getFallbackStripCandidates('dog', 'idle')
    assert.ok(candidates.includes('sitwag'), 'Expected sitwag in dog fallback candidates when idle is missing')

    const res = await loadStripWithFallback('idle', false, 'dog', {
      urlLoader: async (name) => (name === 'idle' ? null : `/mock/${name}.png`),
      imageLoader: async (url) => ({ naturalWidth: 840, url }),
      logOnce: false,
    })

    assert.ok(res !== null, 'Expected loadStripWithFallback to return a fallback instead of null')
    assert.equal(res.isFallback, true)
    assert.equal(res.animName, 'sitwag')
    assert.equal(res.url, '/mock/sitwag.png')
  })
})

test('drink alias loops on eat strip for dog without changing cat drink', async () => {
  await withViteSsr(async (server) => {
    const { resolveCompanionAnim } = await server.ssrLoadModule('/src/companions/index.js')
    const { resolveAnimation } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    const dogAlias = resolveCompanionAnim('dog', 'drink')
    assert.equal(dogAlias.anim, 'eat')
    assert.equal(dogAlias.mode, 'loop')

    const dogResolved = resolveAnimation('drink', false, 'dog')
    assert.equal(dogResolved.type, 'strip')
    assert.equal(dogResolved.name, 'eat')
    assert.equal(dogResolved.config?.mode, 'loop')

    // Dog's eat strip itself remains mode=once
    const dogEat = resolveAnimation('eat', false, 'dog')
    assert.equal(dogEat.config?.mode, 'once')

    // Cat's drink mapping stays unchanged
    const catAlias = resolveCompanionAnim('cat', 'drink')
    assert.equal(catAlias.anim, 'drink')
    assert.equal(catAlias.mode, null)
  })
})

test('hold watchdog fires after 2500ms, cancels on new request, and skips exempt poses', async () => {
  await withViteSsr(async (server) => {
    const {
      HOLD_MS,
      HOLD_EXEMPT_ANIMS,
      createHoldWatchdog,
    } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    assert.equal(HOLD_MS, 2500)
    for (const anim of ['sleep', 'drag', 'fall', 'carry']) {
      assert.equal(HOLD_EXEMPT_ANIMS.has(anim), true, `Expected ${anim} in HOLD_EXEMPT_ANIMS`)
    }

    let nextId = 1
    const timers = new Map()
    const fakeSetTimer = (fn, ms) => {
      const id = nextId++
      timers.set(id, { fn, ms })
      return id
    }
    const fakeClearTimer = (id) => {
      timers.delete(id)
    }

    const fired = []
    const logs = []
    const wd = createHoldWatchdog({
      setTimer: fakeSetTimer,
      clearTimer: fakeClearTimer,
      onFire: (info) => fired.push(info),
      logger: { log: (msg) => logs.push(msg) },
    })

    // (b) Fires after 2500ms and requests idle
    const s1 = wd.notifyOnceEnded({ companionId: 'dog', animName: 'playbow', isExempt: false })
    assert.equal(s1, 'scheduled')
    assert.equal(timers.size, 1)
    const [[id1, t1]] = [...timers.entries()]
    assert.equal(t1.ms, 2500)
    timers.delete(id1)
    t1.fn()
    assert.equal(fired.length, 1)
    assert.deepEqual(fired[0], { companionId: 'dog', animName: 'playbow', heldMs: 2500 })
    assert.equal(logs.at(-1), '[sprite-hold] companion=dog anim=playbow held_ms=2500 -> idle')

    // (c) Cancelled by a new request
    wd.notifyOnceEnded({ companionId: 'dog', animName: 'headtilt', isExempt: false })
    assert.equal(timers.size, 1)
    wd.cancel()
    assert.equal(timers.size, 0)
    assert.equal(fired.length, 1)

    // (d) Exempt animations (by name and by isExempt flag) are not interrupted and log once per hold
    for (const exemptAnim of ['sleep', 'drag', 'fall', 'carry']) {
      const r = wd.notifyOnceEnded({ companionId: 'dog', animName: exemptAnim, isExempt: false })
      assert.equal(r, 'exempt')
      assert.equal(timers.size, 0)
    }
    const rFlag = wd.notifyOnceEnded({ companionId: 'dog', animName: 'eat', isExempt: true })
    assert.equal(rFlag, 'exempt')
    assert.equal(timers.size, 0)
    assert.equal(logs.at(-1), '[sprite-hold] companion=dog anim=eat exempt')
  })
})

test('dog inactivity: sleep precedes idle pause, developer mode divides sleep threshold by 10, cat flow unchanged', async () => {
  await withViteSsr(async (server) => {
    const {
      DOG_SLEEP_AFTER_MS,
      getDogSleepAfterMs,
      computeEffectiveIdlePaused,
      evaluateDogInactivitySleep,
    } = await server.ssrLoadModule('/src/dogBehavior.js')

    assert.equal(DOG_SLEEP_AFTER_MS, 120000)
    assert.equal(getDogSleepAfterMs(false), 120000)
    assert.equal(getDogSleepAfterMs(true), 12000)

    // Cat flow unchanged: idle pause can freeze cat on idle pose
    assert.equal(
      computeEffectiveIdlePaused({ companionId: 'cat', rawIdlePaused: true, pose: 'idle' }),
      true
    )

    // Dog flow: idle pause must NOT freeze dog while awake/idle; only while on sleep strip
    assert.equal(
      computeEffectiveIdlePaused({ companionId: 'dog', rawIdlePaused: true, pose: 'idle' }),
      false
    )
    assert.equal(
      computeEffectiveIdlePaused({ companionId: 'dog', rawIdlePaused: true, pose: 'sitwag' }),
      false
    )
    assert.equal(
      computeEffectiveIdlePaused({ companionId: 'dog', rawIdlePaused: true, pose: 'sleep' }),
      true
    )

    // Dog sleeps after 120s (or 12s in developerMode) or when rawIdlePaused arrives while awake
    assert.equal(
      evaluateDogInactivitySleep({ idleForMs: 11000, developerMode: true, pose: 'idle' }).shouldSleep,
      false
    )
    assert.equal(
      evaluateDogInactivitySleep({ idleForMs: 12000, developerMode: true, pose: 'idle' }).shouldSleep,
      true
    )
    assert.equal(
      evaluateDogInactivitySleep({ idleForMs: 5000, developerMode: false, rawIdlePaused: true, pose: 'idle' }).shouldSleep,
      true
    )
    assert.equal(
      evaluateDogInactivitySleep({ idleForMs: 20000, developerMode: true, pose: 'sleep' }).shouldSleep,
      false
    )

    // Wakeup on input in Mascot.jsx plays wakeup via wakeToRef
    const mascotSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'), 'utf-8')
    assert.ok(mascotSrc.includes('computeEffectiveIdlePaused({'))
    assert.ok(mascotSrc.includes("if (!rawIdlePaused && wasRawIdle && poseRef.current === 'sleep')"))
    assert.ok(mascotSrc.includes("playOneShot('wakeup'"))
  })
})

test('dog global activity sleep/wake: typing resets clock, keystroke wakes sleeping dog, recent activity prevents sleep, cat unchanged', async () => {
  await withViteSsr(async (server) => {
    const {
      evaluateDogInactivitySleep,
      normalizeActivityReason,
      shouldDogWakeOnActivity,
      formatIdleLog,
    } = await server.ssrLoadModule('/src/dogBehavior.js')

    // (a) & (c) Recent typing/mouse activity prevents sleep (even in developerMode 12s)
    assert.equal(normalizeActivityReason('typing_event'), 'typing')
    assert.equal(normalizeActivityReason('cursor_moved'), 'mouse')
    assert.equal(
      evaluateDogInactivitySleep({ idleForMs: 3000, developerMode: true, pose: 'idle' }).shouldSleep,
      false
    )

    // (b) Keystroke while sleeping triggers wake for dog; mouse respects >15px threshold
    assert.equal(
      shouldDogWakeOnActivity({ companionId: 'dog', pose: 'sleep', reason: 'typing' }),
      true
    )
    assert.equal(
      shouldDogWakeOnActivity({ companionId: 'dog', pose: 'sleep', reason: 'mouse', distancePx: 10, minMousePx: 15 }),
      false
    )
    assert.equal(
      shouldDogWakeOnActivity({ companionId: 'dog', pose: 'sleep', reason: 'mouse', distancePx: 20, minMousePx: 15 }),
      true
    )

    // (d) Cat flow unchanged: shouldDogWakeOnActivity returns false for cat
    assert.equal(
      shouldDogWakeOnActivity({ companionId: 'cat', pose: 'sleep', reason: 'typing' }),
      false
    )

    // Log format includes reason=
    assert.equal(
      formatIdleLog({ companionId: 'dog', state: 'awake', reason: 'typing', afterMs: 4200 }),
      '[idle] companion=dog state=awake reason=typing after_ms=4200'
    )

    // Mascot.jsx wires global power:activity + typing:activity into lastActivityRef before early return
    const mascotSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'), 'utf-8')
    assert.ok(mascotSrc.includes("window.api.on('power:activity'"))
    assert.ok(mascotSrc.includes("recordGlobalActivityRef.current('typing', now)"))
    assert.ok(mascotSrc.includes('idleForMs: Date.now() - lastActivityRef.current'))
  })
})
