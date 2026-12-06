const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const {
  DEFAULT_SETTINGS,
  safeSettingsForRenderer,
  validateSettingsUpdate,
} = require('../src/main/settings')

const FAKE_KEY = 'AIzaSyTEST_FAKE_KEY_DO_NOT_LEAK_98765'

test('safeSettingsForRenderer strips geminiApiKey and exposes boolean hasGeminiKey', () => {
  const withKey = safeSettingsForRenderer({
    ...DEFAULT_SETTINGS,
    geminiApiKey: FAKE_KEY,
  })
  assert.strictEqual('geminiApiKey' in withKey, false)
  assert.strictEqual(withKey.geminiApiKey, undefined)
  assert.strictEqual(withKey.hasGeminiKey, true)
  assert.strictEqual(JSON.stringify(withKey).includes(FAKE_KEY), false)
  assert.strictEqual(withKey.geminiModel, DEFAULT_SETTINGS.geminiModel)

  const withBlankKey = safeSettingsForRenderer({
    ...DEFAULT_SETTINGS,
    geminiApiKey: '   ',
  })
  assert.strictEqual('geminiApiKey' in withBlankKey, false)
  assert.strictEqual(withBlankKey.hasGeminiKey, false)

  const withEmptyKey = safeSettingsForRenderer({
    ...DEFAULT_SETTINGS,
    geminiApiKey: '',
  })
  assert.strictEqual('geminiApiKey' in withEmptyKey, false)
  assert.strictEqual(withEmptyKey.hasGeminiKey, false)

  const withoutKeyField = safeSettingsForRenderer({ catSize: 100 })
  assert.strictEqual('geminiApiKey' in withoutKeyField, false)
  assert.strictEqual(withoutKeyField.hasGeminiKey, false)

  assert.strictEqual(safeSettingsForRenderer(null), null)
  assert.strictEqual(safeSettingsForRenderer(undefined), undefined)
})

test('saving geminiApiKey updates main settings while renderer payload omits key', () => {
  let mainSettings = { ...DEFAULT_SETTINGS, geminiApiKey: '' }

  // Save a new key from Settings
  const validatedSave = validateSettingsUpdate({ geminiApiKey: `  ${FAKE_KEY}  ` })
  mainSettings = { ...mainSettings, ...validatedSave }
  assert.strictEqual(mainSettings.geminiApiKey, FAKE_KEY)

  const rendererAfterSave = safeSettingsForRenderer(mainSettings)
  assert.strictEqual(rendererAfterSave.hasGeminiKey, true)
  assert.strictEqual('geminiApiKey' in rendererAfterSave, false)
  assert.strictEqual(JSON.stringify(rendererAfterSave).includes(FAKE_KEY), false)

  // Clear the key from Settings
  const validatedClear = validateSettingsUpdate({ geminiApiKey: '' })
  mainSettings = { ...mainSettings, ...validatedClear }
  assert.strictEqual(mainSettings.geminiApiKey, '')

  const rendererAfterClear = safeSettingsForRenderer(mainSettings)
  assert.strictEqual(rendererAfterClear.hasGeminiKey, false)
  assert.strictEqual('geminiApiKey' in rendererAfterClear, false)
})

test('main.js never sends or returns raw settings to renderer without safeSettingsForRenderer', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf-8')
  const rawUpdatedSends = mainSrc.match(/webContents\.send\(\s*['"]settings:updated['"]\s*,\s*settings\s*\)/g)
  assert.strictEqual(rawUpdatedSends, null, 'Expected zero raw settings broadcasts on settings:updated')

  const settingsGetBlock = mainSrc.match(/ipcMain\.handle\(\s*['"]settings:get['"][\s\S]*?\n\s*\}\)/)
  assert.ok(settingsGetBlock, 'Expected settings:get handler in main.js')
  assert.ok(
    settingsGetBlock[0].includes('safeSettingsForRenderer(settings)'),
    'Expected settings:get to return safeSettingsForRenderer(settings)'
  )

  const chatTabSrc = fs.readFileSync(
    path.join(__dirname, '../src/renderer/src/components/settings/tabs/ChatTab.jsx'),
    'utf-8'
  )
  assert.strictEqual(
    /settings\.geminiApiKey/.test(chatTabSrc),
    false,
    'ChatTab.jsx must not read settings.geminiApiKey'
  )
  assert.ok(
    chatTabSrc.includes('settings.hasGeminiKey'),
    'ChatTab.jsx should check settings.hasGeminiKey'
  )
})
