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
      nowMs: 20000,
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
