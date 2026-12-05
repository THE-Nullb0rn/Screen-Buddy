const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  isFocusReactionEligible,
  pickFocusReactionAnimation,
  APP_FOCUS_COOLDOWN_MS,
} = require('../src/renderer/src/focusReaction')
const {
  isOwnHyprlandWindow,
  parseHyprlandActiveWindowClass,
  createAppFocusClassTracker,
} = require('../src/main/appFocusHelpers')
const {
  MAX_ATTACHMENT_CHARS,
  MAX_ATTACHMENT_IMAGE_SIDE,
  limitAttachmentText,
  buildTextPreview,
  computeScaledDimensions,
  pickPreferredTextMimeType,
  selectCaptureErrorMessage,
  buildGeminiTurnParts,
  buildHistoryTurnParts,
} = require('../src/main/chatAttachmentHelpers')

test('focus reaction: cooldown and eligibility guards', () => {
  const base = {
    appFocusReaction: true,
    lastReactionAt: 0,
    pose: 'idle',
    wakingUp: false,
    dragging: false,
    dragPointerDown: false,
    falling: false,
    walking: false,
    isCareAction: false,
    isHoveringHead: false,
    chatState: 'idle',
    isReminder: false,
    paused: false,
    oneShotPose: null,
    isReactionActive: false,
    pomodoroCelebrating: false,
    isChasing: false,
  }

  assert.equal(isFocusReactionEligible(base, 1_000_000), true)
  assert.equal(isFocusReactionEligible({ ...base, appFocusReaction: false }, 1_000_000), false)

  // 120s cooldown
  assert.equal(
    isFocusReactionEligible({ ...base, lastReactionAt: 1_000_000 }, 1_000_000 + APP_FOCUS_COOLDOWN_MS - 1),
    false
  )
  assert.equal(
    isFocusReactionEligible({ ...base, lastReactionAt: 1_000_000 }, 1_000_000 + APP_FOCUS_COOLDOWN_MS),
    true
  )

  // Blocking states (all skip, never queue)
  for (const blockedPatch of [
    { pose: 'sleep' },
    { wakingUp: true },
    { dragging: true },
    { dragPointerDown: true },
    { pose: 'drag' },
    { falling: true },
    { pose: 'fall' },
    { walking: true },
    { pose: 'walk-left' },
    { pose: 'run-right' },
    { isCareAction: true },
    { pose: 'eat' },
    { pose: 'drink' },
    { isHoveringHead: true },
    { pose: 'pet' },
    { pose: 'purr' },
    { pose: 'typing' },
    { pose: 'typingfast' },
    { chatState: 'input' },
    { chatState: 'waiting' },
    { chatState: 'reply' },
    { isReminder: true },
    { paused: true },
    { oneShotPose: 'yawn' },
    { isReactionActive: true },
    { pomodoroCelebrating: true },
    { isChasing: true },
  ]) {
    assert.equal(
      isFocusReactionEligible({ ...base, ...blockedPatch }, 1_000_000),
      false,
      `Expected blocked for ${JSON.stringify(blockedPatch)}`
    )
  }

  assert.equal(pickFocusReactionAnimation(() => 0.1), 'curious')
  assert.equal(pickFocusReactionAnimation(() => 0.9), 'lookaround')
})

test('app-class change detection: ignores title-only changes, empty classes, activewindowv2, and own windows', () => {
  assert.equal(isOwnHyprlandWindow('', ','), true)
  assert.equal(isOwnHyprlandWindow('screen-buddy', 'screen-buddy,Settings'), true)
  assert.equal(isOwnHyprlandWindow('electron', 'electron,screen-buddy-bubbles'), true)
  assert.equal(isOwnHyprlandWindow('firefox', 'firefox,Home'), false)

  assert.equal(parseHyprlandActiveWindowClass('activewindowv2', '55a3b000'), null)
  assert.equal(parseHyprlandActiveWindowClass('activewindow', ',Untitled'), null)
  assert.equal(parseHyprlandActiveWindowClass('activewindow', 'screen-buddy,screen-buddy-settings'), null)
  assert.equal(parseHyprlandActiveWindowClass('activewindow', 'code,main.js - Screen-Buddy'), 'code')

  const tracker = createAppFocusClassTracker()
  // First observed external class triggers
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', 'firefox,Docs - Tab 1'), { changed: true })
  // Title-only change in same class does NOT trigger
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', 'firefox,Docs - Tab 2, with comma'), { changed: false })
  // activewindowv2 does NOT trigger
  assert.deepEqual(tracker.onHyprlandEvent('activewindowv2', '0x12345'), { changed: false })
  // Own window and empty class ignored without overwriting last class
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', 'screen-buddy,screen-buddy-settings'), { changed: false })
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', ',Empty'), { changed: false })
  // Returning to same app class after own window does NOT trigger
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', 'firefox,Docs - Tab 2'), { changed: false })
  // Switching to a different app class triggers
  assert.deepEqual(tracker.onHyprlandEvent('activewindow', 'kitty,zsh'), { changed: true })
})

test('attachments: text size limit (8000 chars), image downscale math, and MIME selection', () => {
  const shortRes = limitAttachmentText('hello world')
  assert.equal(shortRes.text, 'hello world')
  assert.equal(shortRes.truncated, false)

  const exactRes = limitAttachmentText('a'.repeat(MAX_ATTACHMENT_CHARS))
  assert.equal(exactRes.text.length, MAX_ATTACHMENT_CHARS)
  assert.equal(exactRes.truncated, false)

  const longRes = limitAttachmentText('x'.repeat(MAX_ATTACHMENT_CHARS + 500))
  assert.equal(longRes.text.length, MAX_ATTACHMENT_CHARS)
  assert.equal(longRes.truncated, true)
  assert.equal(longRes.originalLength, MAX_ATTACHMENT_CHARS + 500)

  const preview = buildTextPreview(longRes.text, longRes.truncated)
  assert.equal(preview.kind, 'text')
  assert.equal(preview.truncated, true)
  assert.equal(preview.charCount, MAX_ATTACHMENT_CHARS)
  assert.ok(preview.previewText.length <= 220)

  assert.deepEqual(computeScaledDimensions(1200, 800), { width: 1200, height: 800, scaled: false })
  assert.deepEqual(computeScaledDimensions(3200, 1600), {
    width: MAX_ATTACHMENT_IMAGE_SIDE,
    height: 800,
    scaled: true,
  })
  assert.deepEqual(computeScaledDimensions(1080, 3200), {
    width: 540,
    height: MAX_ATTACHMENT_IMAGE_SIDE,
    scaled: true,
  })

  assert.equal(pickPreferredTextMimeType('image/png\ntext/html\ntext/plain;charset=utf-8'), 'text/plain;charset=utf-8')
  assert.equal(pickPreferredTextMimeType('image/png\napplication/octet-stream'), null)
})

test('attachments: Gemini request parts and chatHistory sanitization with and without attachment', () => {
  // Without attachment
  assert.deepEqual(buildGeminiTurnParts('hello cat', null), [{ text: 'hello cat' }])
  assert.deepEqual(buildHistoryTurnParts('hello cat', null), [{ text: 'hello cat' }])

  // With text attachment
  const textAtt = { kind: 'text', text: 'const x = 1', truncated: false }
  assert.deepEqual(buildGeminiTurnParts('explain', textAtt), [
    { text: 'explain' },
    { text: 'const x = 1' },
  ])
  assert.deepEqual(buildHistoryTurnParts('explain', textAtt), [
    { text: 'explain\n\n[Attached text (11 chars)]' },
  ])

  // With image attachment: inlineData in request, NOT in chatHistory
  const imgAtt = { kind: 'image', mimeType: 'image/png', dataBase64: 'AAAA' }
  assert.deepEqual(buildGeminiTurnParts('what is this?', imgAtt), [
    { text: 'what is this?' },
    { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
  ])
  assert.deepEqual(buildGeminiTurnParts('', imgAtt), [
    { text: 'Please look at this attached image.' },
    { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
  ])
  const imgHistory = buildHistoryTurnParts('what is this?', imgAtt)
  assert.deepEqual(imgHistory, [{ text: 'what is this? [Attached screenshot]' }])
  assert.equal('inlineData' in imgHistory[0], false)
})

test('attachments: error message selection across Linux and Windows', () => {
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'text', code: 'ENOENT' }),
    'Install wl-clipboard to use this'
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'screen', code: 'ENOENT' }),
    'Install grim and slurp to use this'
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'text', empty: true }),
    "Couldn't get selected text from this app"
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'text', exitCode: 1, killed: false }),
    "Couldn't get selected text from this app"
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'win32', kind: 'text', empty: true }),
    'Copy some text first'
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'screen', cancelled: true }),
    null
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'linux', kind: 'screen', killed: true }),
    "This isn't possible here"
  )
  assert.equal(
    selectCaptureErrorMessage({ platform: 'win32', kind: 'screen' }),
    "This isn't possible here"
  )
})

test('settings: old settings.json with chatWindowStyle loads without errors or resetting other settings', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-legacy-chat-style-'))
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'settings.json'),
      JSON.stringify({
        intervalMinutes: 35,
        chatWindowStyle: 'bubble',
        chatWindowTransparency: 72,
      }),
      'utf-8'
    )
    process.env.SCREEN_BUDDY_USER_DATA_DIR = tmpDir
    delete require.cache[require.resolve('../src/main/settings')]
    const { loadSettings, DEFAULT_SETTINGS } = require('../src/main/settings')

    assert.equal('chatWindowStyle' in DEFAULT_SETTINGS, false)
    const loaded = loadSettings()
    assert.equal(loaded.intervalMinutes, 35)
    assert.equal(loaded.chatWindowTransparency, 72)
  } finally {
    delete process.env.SCREEN_BUDDY_USER_DATA_DIR
    delete require.cache[require.resolve('../src/main/settings')]
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
