const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const React = require('react')
const { renderToString } = require('react-dom/server')

const { DEFAULT_SETTINGS, validateSettingsUpdate } = require('../src/main/settings')

test('BehaviorTab renders split Hunger, Thirst, and When she\'s ignored cards with accurate defaults', async () => {
  const { createServer } = await import('vite')
  const { default: react } = await import('@vitejs/plugin-react')

  const rendererRoot = path.resolve(__dirname, '../src/renderer')
  const server = await createServer({
    configFile: false,
    root: rendererRoot,
    plugins: [react()],
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })

  const prevWindow = globalThis.window
  globalThis.window = { api: { platform: 'linux' } }

  try {
    const behaviorMod = await server.ssrLoadModule('/src/components/settings/tabs/BehaviorTab.jsx')
    const html = renderToString(
      React.createElement(behaviorMod.default, {
        settings: { ...DEFAULT_SETTINGS },
        saveSettingsPatch: () => {},
        capabilities: { typing: { available: true }, media: { available: true }, appFocus: { available: true } },
      })
    )

    assert.ok(!html.includes('Hunger &amp; Needs'), 'Combined Hunger & Needs card must not appear')
    assert.ok(html.includes('>Hunger<'), 'Hunger card title missing')
    assert.ok(html.includes('>Thirst<'), 'Thirst card title missing')
    assert.ok(html.includes('>When she&#x27;s ignored<') || html.includes(">When she's ignored<"), 'Shared card title missing')
    assert.ok(html.includes('off by default'), 'Should state hunger/thirst are off by default')

    for (const label of [
      'Enable hunger system',
      'Hunger rate',
      'Notify when hungry',
      'Behavior when hungry',
      'Pause hunger while sleeping',
      'Enable thirst system',
      'Thirst rate',
      'Notify when thirsty',
      'Behavior when thirsty',
      'Pause thirst while sleeping',
      'Meow when ignored',
      'Swat at cursor when ignored',
    ]) {
      assert.ok(html.includes(label), `Expected control label "${label}" in BehaviorTab`)
    }
  } finally {
    globalThis.window = prevWindow
    await server.close()
  }
})

test('Hunger, thirst, and shared ignored-need settings keys retain defaults and validation', () => {
  assert.strictEqual(DEFAULT_SETTINGS.hungerEnabled, false)
  assert.strictEqual(DEFAULT_SETTINGS.hungerRate, 'normal')
  assert.strictEqual(DEFAULT_SETTINGS.hungerNotify, true)
  assert.strictEqual(DEFAULT_SETTINGS.hungerBehavior, 'search-food')
  assert.strictEqual(DEFAULT_SETTINGS.hungerPauseSleeping, true)
  assert.strictEqual(DEFAULT_SETTINGS.thirstEnabled, false)
  assert.strictEqual(DEFAULT_SETTINGS.thirstRate, 'normal')
  assert.strictEqual(DEFAULT_SETTINGS.thirstNotify, true)
  assert.strictEqual(DEFAULT_SETTINGS.thirstBehavior, 'search-water')
  assert.strictEqual(DEFAULT_SETTINGS.thirstPauseSleeping, true)
  assert.strictEqual(DEFAULT_SETTINGS.needsMeowWhenIgnored, true)
  assert.strictEqual(DEFAULT_SETTINGS.needsSwatWhenIgnored, false)

  const sanitized = validateSettingsUpdate({
    hungerEnabled: true,
    hungerRate: 'fast',
    hungerNotify: false,
    hungerBehavior: 'sit',
    hungerPauseSleeping: false,
    thirstEnabled: true,
    thirstRate: 'slow',
    thirstNotify: false,
    thirstBehavior: 'sit',
    thirstPauseSleeping: false,
    needsMeowWhenIgnored: false,
    needsSwatWhenIgnored: true,
  })

  assert.deepStrictEqual(sanitized, {
    hungerEnabled: true,
    hungerRate: 'fast',
    hungerNotify: false,
    hungerBehavior: 'sit',
    hungerPauseSleeping: false,
    thirstEnabled: true,
    thirstRate: 'slow',
    thirstNotify: false,
    thirstBehavior: 'sit',
    thirstPauseSleeping: false,
    needsMeowWhenIgnored: false,
    needsSwatWhenIgnored: true,
  })
})
