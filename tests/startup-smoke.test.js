const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const React = require('react')
const { renderToString } = require('react-dom/server')

const { DEFAULT_SETTINGS } = require('../src/main/settings')

test('renderer startup smoke: App, BubbleApp, SettingsApp, Mascot, and tabs render cleanly without ReferenceError', async () => {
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
  const prevLocalStorage = globalThis.localStorage

  const noop = () => {}
  const noopUnsub = () => noop
  globalThis.localStorage = {
    getItem: () => null,
    setItem: noop,
    removeItem: noop,
  }
  globalThis.window = {
    localStorage: globalThis.localStorage,
    screen: { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080, width: 1920, height: 1080 },
    devicePixelRatio: 1,
    api: {
      platform: 'linux',
      on: noopUnsub,
      getSettings: async () => ({ ...DEFAULT_SETTINGS }),
      getFastTimings: async () => false,
      getStayPut: async () => false,
      getAppInfo: async () => ({ version: '0.1.5', quitCommand: 'screen-buddy --quit' }),
      getDisplayGeometry: async () => ({ minCatX: 80, maxCatX: 1840, floorY: 971 }),
      getReminders: async () => ({ active: [] }),
      sendReminderState: noop,
      updateTimerStatus: noop,
      setEyeTrackingActive: noop,
      bubble: {
        sendCardState: noop,
        action: noop,
        reportSize: noop,
      },
      chat: {
        clearAttachment: async () => ({ ok: true }),
      },
    },
  }

  try {
    const appMod = await server.ssrLoadModule('/src/App.jsx')
    const bubbleMod = await server.ssrLoadModule('/src/BubbleApp.jsx')
    const settingsMod = await server.ssrLoadModule('/src/SettingsApp.jsx')
    const mascotMod = await server.ssrLoadModule('/src/components/Mascot.jsx')
    const generalTabMod = await server.ssrLoadModule('/src/components/settings/tabs/GeneralTab.jsx')
    const behaviorTabMod = await server.ssrLoadModule('/src/components/settings/tabs/BehaviorTab.jsx')

    assert.doesNotThrow(() => {
      renderToString(React.createElement(appMod.default))
    })
    assert.doesNotThrow(() => {
      renderToString(React.createElement(bubbleMod.default))
    })
    assert.doesNotThrow(() => {
      renderToString(React.createElement(settingsMod.default))
    })
    assert.doesNotThrow(() => {
      renderToString(
        React.createElement(mascotMod.default, {
          settings: { ...DEFAULT_SETTINGS },
          REMINDER_STATE: {
            IDLE_COUNTING: 'IDLE_COUNTING',
            ENTRANCE: 'ENTRANCE',
            ACTIVE: 'ACTIVE',
            EXIT: 'EXIT',
          },
          activeNeedCard: 'hunger',
          activeEscalationElapsedMs: 12 * 60 * 1000,
        })
      )
    })
    assert.doesNotThrow(() => {
      renderToString(
        React.createElement(generalTabMod.default, {
          settings: { ...DEFAULT_SETTINGS },
          saveSettingsPatch: noop,
          capabilities: {},
        })
      )
    })
    assert.doesNotThrow(() => {
      renderToString(
        React.createElement(behaviorTabMod.default, {
          settings: { ...DEFAULT_SETTINGS },
          saveSettingsPatch: noop,
          capabilities: {},
        })
      )
    })
  } finally {
    globalThis.window = prevWindow
    globalThis.localStorage = prevLocalStorage
    await server.close()
  }
})
