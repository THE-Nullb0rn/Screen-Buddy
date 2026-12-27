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
      'land',
      'hungry',
      'thirsty',
    ]

    for (const id of ['cat', 'dog']) {
      const companion = getCompanion(id)
      const animDir = path.join(ROOT, 'src', 'renderer', 'src', 'assets', `${id}-sprite`, 'anims')

      for (const name of codeAnimNames) {
        if (id === 'cat' && ['sitwag', 'bark', 'playbow', 'headtilt', 'land', 'hungry', 'thirsty'].includes(name)) {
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
    assert.equal(settingsMod.DEFAULT_SETTINGS.dogFollowCursor, undefined)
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

test('drink resolves to real dog drink strip (4f loop) without changing cat drink', async () => {
  await withViteSsr(async (server) => {
    const { resolveCompanionAnim } = await server.ssrLoadModule('/src/companions/index.js')
    const { resolveAnimation } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    const dogAlias = resolveCompanionAnim('dog', 'drink')
    assert.equal(dogAlias.anim, 'drink')
    assert.equal(dogAlias.mode, 'loop')

    const dogResolved = resolveAnimation('drink', false, 'dog')
    assert.equal(dogResolved.type, 'strip')
    assert.equal(dogResolved.name, 'drink')
    assert.equal(dogResolved.config?.frames, 4)
    assert.equal(dogResolved.config?.fps, 4)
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

test('dog headphones strips and settings banner/sidebar art resolve properly', async () => {
  await withViteSsr(async (server) => {
    const { getCompanion, resolveSettingsImages } = await server.ssrLoadModule('/src/companions/index.js')
    const { resolveAnimation, loadStripUrl } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')

    const dog = getCompanion('dog')
    assert.equal(dog.capabilities.headphones, true)
    const expectedHp = [
      'idle', 'walk', 'trot', 'run', 'sitwag', 'eat', 'drink', 'pet', 'typing', 'bark',
      'headtilt', 'hungry', 'playbow', 'stretch', 'thirsty',
    ]
    assert.equal(Object.keys(dog.animsManifest.animations).length, 20)
    assert.equal(Object.keys(dog.animsManifest.headphones).length, 15)
    for (const anim of expectedHp) {
      assert.ok(dog.hpStripLoaders[anim], `Expected dog hpStripLoaders[${anim}]`)
      const hpUrl = await loadStripUrl(anim, true, 'dog')
      assert.ok(typeof hpUrl === 'string' && hpUrl.includes('headphones'), `Expected headphones URL for ${anim}`)
      const hpRes = resolveAnimation(anim, true, 'dog')
      assert.equal(hpRes.isHeadphones, true, `Expected ${anim} to resolve to headphones strip`)
    }
    // Normal stripLoaders must include every manifest animation and must not include headphones/ collisions
    for (const anim of Object.keys(dog.animsManifest.animations)) {
      assert.ok(dog.stripLoaders[anim], `Expected dog stripLoaders[${anim}]`)
      const normUrl = await loadStripUrl(anim, false, 'dog')
      assert.ok(typeof normUrl === 'string' && !normUrl.includes('headphones'), `Expected normal URL for ${anim}, got ${normUrl}`)
    }

    // talk resolves to bark with headphones; only sleep/wakeup/drag/fall/land fall back to normal strip
    const hpTalk = resolveAnimation('talk', true, 'dog')
    assert.equal(hpTalk.name, 'bark')
    assert.equal(hpTalk.isHeadphones, true)

    for (const fallbackAnim of ['sleep', 'wakeup', 'drag', 'fall', 'land']) {
      const res = resolveAnimation(fallbackAnim, true, 'dog')
      assert.equal(res.name, fallbackAnim)
      assert.equal(res.isHeadphones, false, `Expected ${fallbackAnim} to fall back to normal strip`)
    }

    // Dog banner and sidebar images resolve to dog assets, not cat placeholders
    const dogImgs = resolveSettingsImages('dog')
    assert.ok(typeof dogImgs.bannerSrc === 'string' && dogImgs.bannerSrc.includes('dog-banner'))
    assert.ok(typeof dogImgs.sidebarSrc === 'string' && dogImgs.sidebarSrc.includes('sidebar-dog'))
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
    for (const anim of ['sleep', 'drag', 'fall']) {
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
    for (const exemptAnim of ['sleep', 'drag', 'fall']) {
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

test('shared inactivity/sleep/wake parity for cat and dog + freeze-only-after-sleep-drawn guard', async () => {
  await withViteSsr(async (server) => {
    const {
      INACTIVITY_SLEEP_AFTER_MS,
      SLEEP_FREEZE_MIN_MS,
      getInactivitySleepAfterMs,
      getSleepFreezeDelayMs,
      computeEffectiveIdlePaused,
      evaluateInactivitySleep,
      normalizeActivityReason,
      shouldWakeOnActivity,
      formatIdleLog,
    } = await server.ssrLoadModule('/src/dogBehavior.js')

    // 1. Thresholds: 60s shared across main & renderer (no developerMode /10 shortcut for sleep)
    assert.equal(INACTIVITY_SLEEP_AFTER_MS, 60000)
    assert.equal(getInactivitySleepAfterMs(false), 60000)
    assert.equal(getInactivitySleepAfterMs(true), 60000)
    assert.equal(SLEEP_FREEZE_MIN_MS, 1500)
    assert.equal(getSleepFreezeDelayMs(800), 1500)
    assert.equal(getSleepFreezeDelayMs(3750), 3750)

    // 2. Parity: identical inputs produce identical sleep/wake results for cat and dog
    for (const id of ['cat', 'dog']) {
      assert.equal(
        evaluateInactivitySleep({ companionId: id, idleForMs: 12000, developerMode: true, pose: 'idle' }).shouldSleep,
        false
      )
      assert.equal(
        evaluateInactivitySleep({ companionId: id, idleForMs: 60000, developerMode: true, pose: 'idle' }).shouldSleep,
        true
      )
      assert.equal(
        evaluateInactivitySleep({ companionId: id, idleForMs: 60000, developerMode: false, pose: 'idle' }).shouldSleep,
        true
      )
      // Blockers prevent sleep
      for (const blocker of ['isCareActive', 'isReminder', 'dragging', 'falling', 'mediaPlaying', 'chatOpen', 'paused', 'animTestActive', 'isMoving']) {
        assert.equal(
          evaluateInactivitySleep({ companionId: id, idleForMs: 60000, pose: 'idle', [blocker]: true }).shouldSleep,
          false,
          `Expected ${blocker} to block sleep for ${id}`
        )
      }
    }

    // 3. Shared wake on typing & mouse (>15px) for both companions
    assert.equal(normalizeActivityReason('typing_event'), 'typing')
    assert.equal(normalizeActivityReason('cursor_moved'), 'mouse')
    assert.equal(shouldWakeOnActivity({ pose: 'sleep', reason: 'typing' }), true)
    assert.equal(shouldWakeOnActivity({ pose: 'sleep', reason: 'mouse', distancePx: 10, minMousePx: 15 }), false)
    assert.equal(shouldWakeOnActivity({ pose: 'sleep', reason: 'mouse', distancePx: 20, minMousePx: 15 }), true)
    assert.equal(shouldWakeOnActivity({ pose: 'idle', reason: 'typing' }), false)

    // 4. Freeze-on-wrong-frame guard (Part 3): never freeze before sleep strip has rendered & held >= 1500ms
    assert.equal(
      computeEffectiveIdlePaused({ rawIdlePaused: true, pose: 'idle', sleepFreezeReady: false }),
      false
    )
    assert.equal(
      computeEffectiveIdlePaused({ rawIdlePaused: true, pose: 'sleep', sleepFreezeReady: false }),
      false
    )
    assert.equal(
      computeEffectiveIdlePaused({ rawIdlePaused: true, pose: 'sleep', sleepFreezeReady: true }),
      true
    )

    // 5. Log format includes reason= and frozen_on=
    assert.equal(
      formatIdleLog({ companionId: 'cat', state: 'paused', reason: 'timeout', afterMs: 120000, frozenOn: 'sleep:2' }),
      '[idle] companion=cat state=paused reason=timeout after_ms=120000 frozen_on=sleep:2'
    )

    // 6. Mascot.jsx wires shared global power:activity, typing:activity, onFrameDrawn, and no companion-specific sleep branch
    const mascotSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'), 'utf-8')
    assert.ok(mascotSrc.includes('onFrameDrawn={handleFrameDrawn}'))
    assert.ok(mascotSrc.includes('evaluateInactivitySleep({'))
    assert.ok(mascotSrc.includes("recordGlobalActivityRef.current('typing', now)"))
    assert.ok(!mascotSrc.includes('evaluateDogInactivitySleep'))
    assert.ok(!mascotSrc.includes('evaluateCatIdlePauseSleep'))
  })
})

test('Part 3 & Part 4: raw activity detection (key_raw/mouse_button/mouse_wheel/hypr), typing separation, and no-slide walk guard', async () => {
  const { classifyRawInputEvent, parseInputEventPacket } = require('../src/main/typing/DevInputProvider.js')

  // (a) Raw key press with ctrl+alt held classifies as key_raw (never typing)
  const buf = Buffer.alloc(24)
  buf.writeUInt16LE(1, 16) // EV_KEY
  buf.writeUInt16LE(19, 18) // KEY_R (e.g. Ctrl+Alt+R)
  buf.writeInt32LE(1, 20) // KEY_DOWN
  const pkt = parseInputEventPacket(buf)
  assert.deepEqual(pkt, { type: 1, code: 19, value: 1 })
  assert.equal(classifyRawInputEvent(pkt.type, pkt.code, pkt.value), 'key_raw')
  assert.equal(classifyRawInputEvent(1, 19, 0), null) // KEY_UP ignored

  // (b) Mouse button & wheel reset inactivity clock without typing
  assert.equal(classifyRawInputEvent(1, 272, 1), 'mouse_button') // BTN_LEFT
  assert.equal(classifyRawInputEvent(1, 273, 1), 'mouse_button') // BTN_RIGHT
  assert.equal(classifyRawInputEvent(2, 8, -1), 'mouse_wheel') // REL_WHEEL

  // (c) main.js wires Hyprland workspace & activewindow events + TypingDetector raw callback
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf-8')
  assert.ok(mainSrc.includes("noteUserActivity('hypr_workspace')"))
  assert.ok(mainSrc.includes("noteUserActivity('hypr_activewindow')"))
  assert.ok(mainSrc.includes('[activity] reason='))

  // (d) Part 4: no-slide guard refuses to start walk tween when drawn anim is still idle, allows once walk is drawn
  const { shouldStartWalkWithDrawnAnim } = await import('../src/renderer/src/walkTweenState.js')
  assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: 'walk', currentDrawnAnim: 'idle' }), false)
  assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: 'walk', currentDrawnAnim: 'sitwag' }), false)
  assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: 'walk', currentDrawnAnim: 'walk' }), true)
  assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: 'trot', currentDrawnAnim: 'trot' }), true)
  assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: 'run', currentDrawnAnim: 'run' }), true)
})

test('Part 1, 3, 4: reminder keeps headphones, animation chain successors complete, and speed ramp/hysteresis smooth', async () => {
  await withViteSsr(async (server) => {
    // Part 1: reminder ACTIVE / treatment keeps headphones on when mediaPlaying=true, off when false
    const { getCompanion, getAnimationSuccessor, ANIMATION_SUCCESSORS, shouldWearHeadphones } = await server.ssrLoadModule('/src/companions/index.js')
    for (const id of ['cat', 'dog']) {
      const cap = Boolean(getCompanion(id).capabilities?.headphones)
      assert.equal(shouldWearHeadphones({ hasCapability: cap, mediaPlaying: true }), true)
      assert.equal(shouldWearHeadphones({ hasCapability: cap, mediaPlaying: false }), false)
    }

    const { resolveAnimation } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')
    for (const [id, anim] of [['dog', 'stretch'], ['dog', 'talk'], ['cat', 'stretch'], ['cat', 'talk']]) {
      const hp = resolveAnimation(anim, true, id)
      assert.equal(hp.isHeadphones, true, `Expected ${id}:${anim} to use headphones when listening=true`)
      const norm = resolveAnimation(anim, false, id)
      assert.equal(norm.isHeadphones, false, `Expected ${id}:${anim} to use normal when listening=false`)
    }

    // Part 3: every animation in anims.json resolves in normal & listening mode, and every once anim has a successor
    for (const id of ['cat', 'dog']) {
      const c = getCompanion(id)
      for (const [name, cfg] of Object.entries(c.animsManifest.animations)) {
        const norm = resolveAnimation(name, false, id)
        assert.ok(norm && norm.name, `Expected normal resolution for ${id}:${name}`)
        const hp = resolveAnimation(name, true, id)
        assert.ok(hp && hp.name, `Expected listening resolution for ${id}:${name}`)
        if (cfg.mode === 'once') {
          assert.ok(ANIMATION_SUCCESSORS[name], `Expected successor for once animation ${id}:${name}`)
          const succ = getAnimationSuccessor(id, name)
          assert.ok(succ && succ !== name, `Expected non-self successor for ${id}:${name}`)
        }
      }
    }

    // Part 4: speed ramp (130 <-> 85 over 500ms, midpoint switch at 105, hysteresis 1200ms)
    const {
      evaluateSpeedRampStep,
      createSpeedRampController,
      SPEED_RAMP_DURATION_MS,
      SPEED_CLASS_HYSTERESIS_MS,
    } = await server.ssrLoadModule('/src/dogBehavior.js')

    assert.equal(SPEED_RAMP_DURATION_MS, 500)
    assert.equal(SPEED_CLASS_HYSTERESIS_MS, 1200)

    const r0 = evaluateSpeedRampStep({ startSpeed: 130, targetSpeed: 85, elapsedMs: 0 })
    assert.equal(r0.speedPxPerSec, 130)
    assert.equal(r0.anim, 'run')

    const rMid = evaluateSpeedRampStep({ startSpeed: 130, targetSpeed: 85, elapsedMs: 300 })
    assert.ok(rMid.speedPxPerSec < 105 && rMid.speedPxPerSec > 85)
    assert.equal(rMid.anim, 'walk')

    const rEnd = evaluateSpeedRampStep({ startSpeed: 130, targetSpeed: 85, elapsedMs: 500 })
    assert.equal(rEnd.speedPxPerSec, 85)
    assert.equal(rEnd.ramping, false)

    // Hysteresis blocks rapid run -> walk -> run within 1200ms of ramp start
    const ctrl = createSpeedRampController({ initialSpeed: 130, initialAnim: 'run' })
    assert.equal(ctrl.setTarget({ targetSpeed: 85, nowMs: 1000 }), true)
    const s1 = ctrl.step(1500)
    assert.equal(s1.anim, 'walk')
    assert.equal(ctrl.setTarget({ targetSpeed: 130, nowMs: 1600 }), false)
    const s2 = ctrl.step(2100) // blocked by hysteresis from ramp start at 1000
    assert.equal(s2.anim, 'walk', 'hysteresis must hold walk for 1200ms from ramp start')
    assert.equal(ctrl.setTarget({ targetSpeed: 130, nowMs: 2250 }), true) // >= 1200ms since 1000
    const s3 = ctrl.step(2750)
    assert.equal(s3.anim, 'run')
  })
})

test('Part 1 follow-up: stepRampedMovement keeps speed and position continuous on retarget (135 -> 85 and 85 -> 130)', async () => {
  await withViteSsr(async (server) => {
    const { stepRampedMovement } = await server.ssrLoadModule('/src/dogBehavior.js')

    // Case 1: 135 -> 85 px/s over 500 ms across a long target
    let x = 200
    const targetX = 800
    let prevX = x
    let prevSpeed = 135
    const seenAnims = []
    const dtMs = 16
    for (let elapsed = 0; elapsed <= 1000; elapsed += dtMs) {
      const step = stepRampedMovement({
        currentX: x,
        targetX,
        startSpeed: 135,
        targetSpeed: 85,
        elapsedMs: elapsed,
        dtMs,
      })
      if (elapsed === 0) {
        assert.equal(step.speedPxPerSec, 135, 'speed at t=0 must equal previous segment speed')
        assert.equal(step.anim, 'run')
      }
      assert.ok(step.speedPxPerSec >= 85 - 1e-6 && step.speedPxPerSec <= 135 + 1e-6, `speed ${step.speedPxPerSec} out of [85, 135]`)
      assert.ok(step.speedPxPerSec <= prevSpeed + 1e-6, 'speed should not spike upward during 135->85 ramp')
      assert.ok(step.newX >= prevX, 'position must advance monotonically without jumping backward')
      assert.ok(step.newX - prevX <= 135 * (dtMs / 1000) + 0.01, 'no position jump at segment boundary')
      if (elapsed < 250) {
        assert.equal(step.anim, 'run', `expected run in first half at elapsed=${elapsed}`)
      }
      if (elapsed >= 300) {
        assert.equal(step.anim, 'walk', `expected walk after midpoint at elapsed=${elapsed}`)
      }
      seenAnims.push(step.anim)
      prevX = step.newX
      prevSpeed = step.speedPxPerSec
      x = step.newX
    }
    assert.ok(seenAnims.includes('run') && seenAnims.includes('walk'))

    // Verify arrival eases cleanly to targetX with no overshoot
    let xArr = 760
    for (let i = 0; i < 60; i++) {
      const s = stepRampedMovement({
        currentX: xArr,
        targetX: 800,
        startSpeed: 85,
        targetSpeed: 85,
        elapsedMs: 500 + i * 16,
        dtMs: 16,
      })
      assert.ok(s.newX <= 800, 'must not overshoot targetX')
      xArr = s.newX
      if (s.arrived) break
    }
    assert.equal(xArr, 800)

    // Case 2: 85 -> 130 px/s over 500 ms
    let x2 = 100
    let prevX2 = x2
    let prevSpeed2 = 85
    const seenAnims2 = []
    for (let elapsed = 0; elapsed <= 1000; elapsed += dtMs) {
      const step = stepRampedMovement({
        currentX: x2,
        targetX: 900,
        startSpeed: 85,
        targetSpeed: 130,
        elapsedMs: elapsed,
        dtMs,
      })
      if (elapsed === 0) {
        assert.equal(step.speedPxPerSec, 85, 'speed at t=0 must equal previous segment speed')
        assert.equal(step.anim, 'walk')
      }
      assert.ok(step.speedPxPerSec >= 85 - 1e-6 && step.speedPxPerSec <= 130 + 1e-6, `speed ${step.speedPxPerSec} out of [85, 130]`)
      assert.ok(step.speedPxPerSec >= prevSpeed2 - 1e-6, 'speed should not drop during 85->130 ramp')
      assert.ok(step.newX >= prevX2, 'position must be continuous')
      assert.ok(step.newX - prevX2 <= 130 * (dtMs / 1000) + 0.01, 'no position jump at segment boundary')
      if (elapsed < 220) {
        assert.equal(step.anim, 'walk', `expected walk in first half at elapsed=${elapsed}`)
      }
      if (elapsed >= 300) {
        assert.equal(step.anim, 'run', `expected run after midpoint at elapsed=${elapsed}`)
      }
      seenAnims2.push(step.anim)
      prevX2 = step.newX
      prevSpeed2 = step.speedPxPerSec
      x2 = step.newX
    }
    assert.ok(seenAnims2.includes('walk') && seenAnims2.includes('run'))
  })
})

test('trot ramp integration: (a)-(f) run<->trot<->walk, continuity, hp resolution, and cat unaffected', async () => {
  await withViteSsr(async (server) => {
    const {
      DOG_WALK_SPEED_PX_S,
      DOG_TROT_SPEED_PX_S,
      DOG_RUN_SPEED_PX_S,
      SPEED_RAMP_DURATION_MS,
      SPEED_RAMP_TROT_DURATION_MS,
      evaluateSpeedRampStep,
      stepRampedMovement,
      createSpeedRampController,
      getSpeedRampDurationMs,
    } = await server.ssrLoadModule('/src/dogBehavior.js')
    const { resolveAnimation } = await server.ssrLoadModule('/src/components/SpriteAnimator.jsx')
    const { getCompanion } = await server.ssrLoadModule('/src/companions/index.js')

    assert.equal(DOG_WALK_SPEED_PX_S, 85)
    assert.equal(DOG_TROT_SPEED_PX_S, 107)
    assert.equal(DOG_RUN_SPEED_PX_S, 130)
    assert.equal(getSpeedRampDurationMs(130, 85, true), SPEED_RAMP_TROT_DURATION_MS)
    assert.equal(SPEED_RAMP_TROT_DURATION_MS, 700)
    assert.equal(getSpeedRampDurationMs(130, 130, true), SPEED_RAMP_DURATION_MS)
    assert.equal(getSpeedRampDurationMs(130, 85, false), SPEED_RAMP_DURATION_MS)

    // (a) run -> walk visits run, trot, walk in order and never walk before trot
    const orderDown = []
    let prevDownSpeed = 130
    for (let t = 0; t <= 700; t += 20) {
      const s = evaluateSpeedRampStep({
        startSpeed: 130,
        targetSpeed: 85,
        elapsedMs: t,
        supportsTrot: true,
      })
      if (orderDown[orderDown.length - 1] !== s.anim) orderDown.push(s.anim)
      // (c) continuous speed (bounded step delta, monotonic decrease)
      assert.ok(s.speedPxPerSec <= prevDownSpeed + 1e-6)
      assert.ok(prevDownSpeed - s.speedPxPerSec <= 5, `speed jump too large at t=${t}`)
      prevDownSpeed = s.speedPxPerSec
    }
    assert.deepEqual(orderDown, ['run', 'trot', 'walk'])

    // (b) walk -> run visits walk, trot, run in order
    const orderUp = []
    let prevUpSpeed = 85
    for (let t = 0; t <= 700; t += 20) {
      const s = evaluateSpeedRampStep({
        startSpeed: 85,
        targetSpeed: 130,
        elapsedMs: t,
        supportsTrot: true,
      })
      if (orderUp[orderUp.length - 1] !== s.anim) orderUp.push(s.anim)
      assert.ok(s.speedPxPerSec >= prevUpSpeed - 1e-6)
      assert.ok(s.speedPxPerSec - prevUpSpeed <= 5, `speed jump too large at t=${t}`)
      prevUpSpeed = s.speedPxPerSec
    }
    assert.deepEqual(orderUp, ['walk', 'trot', 'run'])

    // Hysteresis counts from START of ramp, not between internal anim switches
    const ctrl = createSpeedRampController({ initialSpeed: 130, initialAnim: 'run', supportsTrot: true })
    assert.equal(ctrl.setTarget({ targetSpeed: 85, nowMs: 1000 }), true)
    assert.equal(ctrl.step(1000).anim, 'run')
    assert.equal(ctrl.step(1350).anim, 'trot')
    assert.equal(ctrl.step(1700).anim, 'walk')
    // Blocked if < 1200ms since ramp start at 1000
    assert.equal(ctrl.setTarget({ targetSpeed: 130, nowMs: 2000 }), false)
    // Allowed once >= 1200ms since ramp start at 1000
    assert.equal(ctrl.setTarget({ targetSpeed: 130, nowMs: 2250 }), true)

    // (d) run -> run and walk -> walk retargets never show trot
    for (let t = 0; t <= 500; t += 25) {
      const rr = evaluateSpeedRampStep({ startSpeed: 130, targetSpeed: 130, elapsedMs: t, supportsTrot: true })
      assert.equal(rr.anim, 'run')
      const ww = evaluateSpeedRampStep({ startSpeed: 85, targetSpeed: 85, elapsedMs: t, supportsTrot: true })
      assert.equal(ww.anim, 'walk')
    }

    // Arrival deceleration from run (>120px remaining) steps down through trot -> walk
    let ax = 100
    const arrivalOrder = []
    for (let i = 0; i < 200; i++) {
      const step = stepRampedMovement({
        currentX: ax,
        targetX: 320,
        startSpeed: 130,
        targetSpeed: 130,
        elapsedMs: i * 16,
        dtMs: 16,
        supportsTrot: true,
        enableArrivalStepDown: true,
      })
      if (arrivalOrder[arrivalOrder.length - 1] !== step.anim) arrivalOrder.push(step.anim)
      ax = step.newX
      if (step.arrived) break
    }
    assert.equal(ax, 320)
    assert.deepEqual(arrivalOrder, ['run', 'trot', 'walk'])

    // (e) trot resolves to hp strip when listening=true and normal strip when listening=false
    const trotHp = resolveAnimation('trot', true, 'dog')
    assert.equal(trotHp.name, 'trot')
    assert.equal(trotHp.isHeadphones, true)
    const trotNorm = resolveAnimation('trot', false, 'dog')
    assert.equal(trotNorm.name, 'trot')
    assert.equal(trotNorm.isHeadphones, false)

    // (f) cat is unaffected (no trot in cat manifest, 2-state ramp unchanged)
    const cat = getCompanion('cat')
    assert.equal(cat.animsManifest.animations.trot, undefined)
    const catOrder = []
    for (let t = 0; t <= 500; t += 25) {
      const s = evaluateSpeedRampStep({ startSpeed: 130, targetSpeed: 85, elapsedMs: t, supportsTrot: false })
      if (catOrder[catOrder.length - 1] !== s.anim) catOrder.push(s.anim)
      assert.notEqual(s.anim, 'trot')
    }
    assert.deepEqual(catOrder, ['run', 'walk'])
  })
})

test('AppearanceTab photo crop helper computes tight integer-scaled bounding box from alpha', async () => {
  const { computeFrameCropBox } = await import('../src/renderer/src/companions/spritePreview.js')

  const w = 20
  const h = 30
  const rgba = new Uint8ClampedArray(w * h * 4)
  // Paint opaque rectangle at x=[5..12], y=[10..19]
  for (let y = 10; y <= 19; y++) {
    for (let x = 5; x <= 12; x++) {
      const idx = (y * w + x) * 4
      rgba[idx] = 255
      rgba[idx + 3] = 255
    }
  }
  const box = computeFrameCropBox(rgba, w, h, { alphaThreshold: 20, padding: 2, targetHeightPx: 42 })
  assert.equal(box.empty, false)
  assert.equal(box.sx, 3)
  assert.equal(box.sy, 8)
  assert.equal(box.sw, 12) // (12 - 5 + 1) + 2*2
  assert.equal(box.sh, 14) // (19 - 10 + 1) + 2*2
  assert.equal(box.scale, 3) // round(42 / 14)
  assert.equal(box.drawW, 36)
  assert.equal(box.drawH, 42)

  // Fully transparent cell falls back safely
  const emptyBox = computeFrameCropBox(new Uint8ClampedArray(w * h * 4), w, h)
  assert.equal(emptyBox.empty, true)
  assert.equal(emptyBox.sw, w)
  assert.equal(emptyBox.sh, h)
})

test('Tray icon metadata and fallback resolution work for both companions on Linux and Windows', async () => {
  await withViteSsr(async (server) => {
    const { COMPANIONS_META, getTrayIconRelPaths } = await server.ssrLoadModule('../main/companionsMeta.js')

    for (const id of ['cat', 'dog']) {
      assert.ok(COMPANIONS_META[id]?.trayIcon, `Expected trayIcon metadata for ${id}`)
      assert.ok(COMPANIONS_META[id].trayIcon.linux)
      assert.ok(COMPANIONS_META[id].trayIcon.win32)
      assert.ok(fs.existsSync(path.join(ROOT, COMPANIONS_META[id].trayIcon.linux)), `Missing Linux tray icon for ${id}`)
      assert.ok(fs.existsSync(path.join(ROOT, COMPANIONS_META[id].trayIcon.win32)), `Missing Windows tray icon for ${id}`)
    }

    assert.deepEqual(getTrayIconRelPaths('cat', 'linux'), ['assets/tray-icon.png'])
    assert.deepEqual(getTrayIconRelPaths('dog', 'linux'), ['assets/tray-icon-dog.png', 'assets/tray-icon.png'])
    assert.deepEqual(getTrayIconRelPaths('dog', 'win32'), ['assets/tray-icon-dog.png', 'assets/tray-icon.png'])
    assert.deepEqual(getTrayIconRelPaths('unknown', 'linux'), ['assets/tray-icon.png'])
  })
})

test('Task A(a): stuck once-animation (headtilt) recovers on hp<->normal swap and re-request', async () => {
  const { computeOnceAnimSwapState } = await import('../src/renderer/src/walkTweenState.js')

  // Mid-animation hp <-> normal swap preserves frame index without skipping end completion
  const midSwap = computeOnceAnimSwapState({
    currentIdx: 1,
    newTotalFrames: 3,
    isLoop: false,
    prevAnim: 'headtilt',
    nextAnim: 'headtilt',
    isVariantSwap: true,
    alreadyEnded: false,
  })
  assert.equal(midSwap.nextIdx, 1)
  assert.equal(midSwap.shouldNotifyEnd, false)

  // If variant swap lands on or past the last frame, it must notify end so it never freezes
  const clampEndSwap = computeOnceAnimSwapState({
    currentIdx: 5,
    newTotalFrames: 3,
    isLoop: false,
    prevAnim: 'headtilt',
    nextAnim: 'headtilt',
    isVariantSwap: true,
    alreadyEnded: false,
  })
  assert.equal(clampEndSwap.nextIdx, 2)
  assert.equal(clampEndSwap.shouldNotifyEnd, true)

  // Re-requesting an already-completed once animation (e.g. headtilt -> headtilt) restarts from 0
  const reRequest = computeOnceAnimSwapState({
    currentIdx: 2,
    newTotalFrames: 3,
    isLoop: false,
    prevAnim: 'headtilt',
    nextAnim: 'headtilt',
    isVariantSwap: false,
    alreadyEnded: true,
  })
  assert.equal(reRequest.nextIdx, 0)
  assert.equal(reRequest.shouldRestartTimer, true)

  // Mid-animation interruption by another request resets to 0 and restarts
  const interrupt = computeOnceAnimSwapState({
    currentIdx: 1,
    newTotalFrames: 16,
    isLoop: true,
    prevAnim: 'headtilt',
    nextAnim: 'idle',
    isVariantSwap: false,
    alreadyEnded: false,
  })
  assert.equal(interrupt.nextIdx, 0)
  assert.equal(interrupt.shouldRestartTimer, true)

  // Verify SpriteAnimator.jsx uses playGeneration in animationFrameKey so re-requests restart
  const animSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/SpriteAnimator.jsx'), 'utf8')
  assert.ok(animSrc.includes('playGeneration'), 'SpriteAnimator must include playGeneration to restart completed once animations')
})

test('Task A(b): sliding guard blocks translation unless drawn anim is walk/trot/run and retarget cancels cleanly', async () => {
  const { evaluateTranslatingGuard, shouldStartWalkWithDrawnAnim } = await import('../src/renderer/src/walkTweenState.js')

  for (const nonMove of ['idle', 'headtilt', 'sitwag', 'sleep', 'stretch', 'playbow']) {
    const recoverRes = evaluateTranslatingGuard({
      isTranslating: true,
      currentDrawnAnim: nonMove,
      isBlockedByHigherPriority: false,
    })
    assert.equal(recoverRes.allowTranslate, false)
    assert.equal(recoverRes.action, 'recover')

    const abortRes = evaluateTranslatingGuard({
      isTranslating: true,
      currentDrawnAnim: nonMove,
      isBlockedByHigherPriority: true,
    })
    assert.equal(abortRes.allowTranslate, false)
    assert.equal(abortRes.action, 'abort')
  }

  for (const moveAnim of ['walk', 'trot', 'run']) {
    const okRes = evaluateTranslatingGuard({
      isTranslating: true,
      currentDrawnAnim: moveAnim,
      isBlockedByHigherPriority: false,
    })
    assert.equal(okRes.allowTranslate, true)
    assert.equal(okRes.action, 'ok')
    assert.equal(shouldStartWalkWithDrawnAnim({ expectedAnim: moveAnim, currentDrawnAnim: moveAnim }), true)
  }

  // Verify Mascot.jsx includes trot in speedRef/catAnimationSpeed and cancels activeMoveHandleRef in cancelActiveLifeChain
  const mascotSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'), 'utf8')
  assert.ok(mascotSrc.includes("displayPose.startsWith('trot')"), 'SpriteAnimator props must include trot for speedRef/catAnimationSpeed')
  assert.ok(mascotSrc.includes('evaluateTranslatingGuard('), 'Mascot rAF loop must enforce evaluateTranslatingGuard')
})

test('Task B & C: cat is named Blacky and gendered templates resolve cleanly for cat (she/her) and dog (he/him/his)', async () => {
  await withViteSsr(async (server) => {
    const { getCompanion, normalizeCompanionId, sp, pronoun } = await server.ssrLoadModule('/src/companions/index.js')

    assert.equal(getCompanion('cat').displayName, 'Blacky')
    assert.equal(normalizeCompanionId('blacky'), 'cat')
    assert.equal(normalizeCompanionId('cat'), 'cat')
    assert.equal(pronoun('cat', 'subject'), 'she')
    assert.equal(pronoun('cat', 'object'), 'her')
    assert.equal(pronoun('cat', 'possessive'), 'her')
    assert.equal(pronoun('dog', 'subject'), 'he')
    assert.equal(pronoun('dog', 'object'), 'him')
    assert.equal(pronoun('dog', 'possessive'), 'his')

    const templates = [
      '{His} pupils follow your mouse. Uses a little extra CPU.',
      'How often {she} comes to visit your cursor',
      'Left click gives {her} a small reaction and feeds {her} when hungry',
      'Hold the right mouse button on the cat to move {her}',
      'Mouse button that picks {her} up',
      "When {she's} ignored",
    ]

    for (const tmpl of templates) {
      const catOut = sp(tmpl, 'cat')
      const dogOut = sp(tmpl, 'dog')
      assert.equal(/\b(he|him|his|himself|he's)\b/i.test(catOut), false, `Unexpected male pronoun in cat string: ${catOut}`)
      assert.equal(/\b(she|her|hers|herself|she's)\b/i.test(dogOut), false, `Unexpected female pronoun in dog string: ${dogOut}`)
    }

    assert.equal(sp('{His} pupils follow your mouse.', 'cat'), 'Her pupils follow your mouse.')
    assert.equal(sp('{His} pupils follow your mouse.', 'dog'), 'His pupils follow your mouse.')
    assert.equal(sp('Left click gives {her} a small reaction and feeds {her} when hungry', 'dog'), 'Left click gives him a small reaction and feeds him when hungry')
    assert.equal(sp("When {she's} ignored", 'cat'), "When she's ignored")
    assert.equal(sp("When {she's} ignored", 'dog'), "When he's ignored")
  })
})

test('Task 1: media mount-pull, gate re-evaluation, and reconcile decision work for cat and dog', async () => {
  const { createMediaSubscriber, evaluateMediaListeningGate } = await import('../src/renderer/src/mediaState.js')
  const { shouldReconcileMediaState } = require('../src/main/mediaMonitor.js')

  // (a) Status arrived before renderer subscribed -> mount pull activates listening
  let observed = null
  const sub = createMediaSubscriber({
    getMediaStatus: async () => ({ playing: true, artist: 'Thaman S', title: 'Buttabomma' }),
    subscribe: () => () => {},
    onStatus: (s) => { observed = s },
  })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(observed, { playing: true, artist: 'Thaman S', title: 'Buttabomma' })
  sub.dispose()

  // (b) Gate (drag or once-animation) blocks listening while playing=true, then clears -> allowed=true
  const blockedDrag = evaluateMediaListeningGate({ mediaPlaying: true, dragging: true })
  assert.equal(blockedDrag.allowed, false)
  assert.equal(blockedDrag.reason, 'dragging')

  const blockedOnce = evaluateMediaListeningGate({ mediaPlaying: true, oneShotPose: 'headtilt' })
  assert.equal(blockedOnce.allowed, false)
  assert.equal(blockedOnce.reason, 'one_shot:headtilt')

  const cleared = evaluateMediaListeningGate({ mediaPlaying: true, dragging: false, oneShotPose: null })
  assert.equal(cleared.allowed, true)
  assert.equal(cleared.reason, 'ok')

  // (c) Reconcile detects mismatch and ignores identical state
  const mismatch = shouldReconcileMediaState(
    { playing: false, artist: '', title: '' },
    { playing: true, artist: 'Thaman S', title: 'Buttabomma' }
  )
  assert.equal(mismatch.changed, true)
  assert.equal(mismatch.nextState.playing, true)

  const same = shouldReconcileMediaState(
    { playing: true, artist: 'Thaman S', title: 'Buttabomma' },
    { playing: true, artist: 'Thaman S', title: 'Buttabomma' }
  )
  assert.equal(same.changed, false)
})

test('Task 2: processLifecycle quit/signal/crash loggers and EPIPE guard', () => {
  const {
    formatQuitLog,
    formatSignalLog,
    formatCrashLog,
    createEpipeSafeHandler,
  } = require('../src/main/processLifecycle.js')

  assert.equal(formatQuitLog('tray', 'main'), '[quit] reason=tray source=main')
  assert.equal(formatSignalLog('SIGTERM'), '[signal] SIGTERM received')
  assert.equal(formatCrashLog('uncaughtException', 'boom'), '[crash] uncaughtException boom')

  const fatal = []
  const guard = createEpipeSafeHandler((err) => fatal.push(err))
  assert.equal(guard({ code: 'EPIPE' }), false)
  assert.equal(guard({ errno: -32 }), false)
  assert.equal(fatal.length, 0)
  assert.equal(guard({ code: 'EIO' }), true)
  assert.equal(fatal.length, 1)
})

test('resolveLinuxGpuConfig disables hardware acceleration & in-process-gpu on Linux unless SCREEN_BUDDY_HWACCEL=1', () => {
  const { resolveLinuxGpuConfig } = require('../src/main/processLifecycle.js')

  assert.deepEqual(resolveLinuxGpuConfig({ platform: 'linux', env: {} }), {
    hardwareAcceleration: false,
    reason: 'default',
    useInProcessGpu: false,
  })

  assert.deepEqual(resolveLinuxGpuConfig({ platform: 'linux', env: { SCREEN_BUDDY_HWACCEL: '1' } }), {
    hardwareAcceleration: true,
    reason: 'env',
    useInProcessGpu: true,
  })

  assert.deepEqual(resolveLinuxGpuConfig({ platform: 'win32', env: {} }), {
    hardwareAcceleration: true,
    reason: 'platform-default',
    useInProcessGpu: false,
  })
})
