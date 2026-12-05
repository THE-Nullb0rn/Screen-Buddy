const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  SPECIAL_PARK_WORKSPACE,
  hasQuitFlag,
  formatLinuxQuitCommand,
  createHiddenStateTracker,
  parseHyprlandLockedOutput,
  isClientOffscreen,
  shouldBlockWindowMoveWhileParked,
} = require('../src/main/appLifecycleHelpers')
const { parseLine, hasPlayingStatus } = require('../src/main/mediaMonitor')
const { filterIdleActivitiesForStayPut } = require('../src/renderer/src/walkPlanner')

const tempDirs = []
afterEach(() => {
  delete process.env.SCREEN_BUDDY_USER_DATA_DIR
  delete require.cache[require.resolve('../src/main/settings')]
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch (_) {
      /* ignore */
    }
  }
})

function loadSettingsInTempDir(initialJson = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-test-reminders-'))
  tempDirs.push(dir)
  if (initialJson !== null) {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(initialJson, null, 2), 'utf-8')
  }
  process.env.SCREEN_BUDDY_USER_DATA_DIR = dir
  delete require.cache[require.resolve('../src/main/settings')]
  return { dir, settingsMod: require('../src/main/settings') }
}

test('CLI --quit flag and Linux Settings quit command formatting', () => {
  assert.equal(hasQuitFlag(['electron', '.', '--quit']), true)
  assert.equal(hasQuitFlag(['electron', '.', '--settings']), false)
  assert.equal(hasQuitFlag(null), false)

  assert.equal(
    formatLinuxQuitCommand({ platform: 'linux', appImagePath: '' }),
    'screen-buddy --quit'
  )
  assert.equal(
    formatLinuxQuitCommand({ platform: 'linux', appImagePath: '/home/user/Applications/Screen Buddy.AppImage' }),
    '"/home/user/Applications/Screen Buddy.AppImage" --quit'
  )
  assert.equal(
    formatLinuxQuitCommand({ platform: 'win32', appImagePath: '/some/path' }),
    null
  )
})

test('Stay put activity filtering excludes movement chains and keeps seated/in-place activities', () => {
  const fullPool = [
    { pose: 'groom', type: 'loop', weight: 15 },
    { pose: 'yawn', type: 'oneshot', weight: 15 },
    { pose: 'proud', type: 'loop', weight: 12 },
    { pose: 'play', type: 'loop', weight: 12 },
    { pose: 'toyplay', type: 'loop', weight: 14 },
    { pose: 'curious', type: 'loop', weight: 14 },
    { id: 'lookaround', pose: 'lookaround', isChain: true, weight: 10 },
    { id: 'tailflick', pose: 'tailflick', isChain: true, weight: 8 },
    { id: 'stretch_in_place', pose: 'stretch_in_place', isChain: true, weight: 8 },
    { id: 'patrol', pose: 'patrol', isChain: true, weight: 8 },
    { id: 'walk_then_act', pose: 'walk_then_act', isChain: true, weight: 10 },
    { id: 'run_burst', pose: 'run_burst', isChain: true, weight: 6 },
    { id: 'nap_elsewhere', pose: 'nap_elsewhere', isChain: true, weight: 5 },
  ]

  const filtered = filterIdleActivitiesForStayPut(fullPool)
  const keys = filtered.map((i) => i.id || i.pose)

  assert.equal(keys.includes('patrol'), false)
  assert.equal(keys.includes('walk_then_act'), false)
  assert.equal(keys.includes('run_burst'), false)
  assert.equal(keys.includes('nap_elsewhere'), false)

  for (const expected of ['groom', 'yawn', 'proud', 'play', 'toyplay', 'curious', 'lookaround', 'tailflick', 'stretch_in_place', 'nap_in_place']) {
    assert.ok(keys.includes(expected), `Expected ${expected} in Stay put pool`)
  }
  const nap = filtered.find((i) => i.id === 'nap_in_place')
  assert.equal(nap.pose, 'sleep')
  assert.equal(nap.weight, 5)
})

test('Hidden state tracker separates fullscreen and locked reasons; ignoreFullscreen does not disable lock', () => {
  const tracker = createHiddenStateTracker({ ignoreFullscreen: false })
  assert.equal(tracker.isHidden(), false)

  // Both reasons active: clearing one keeps hidden true until both clear
  const fsOn = tracker.setFullscreen(true)
  assert.equal(fsOn.changed, true)
  assert.equal(fsOn.hidden, true)

  const lockOn = tracker.setLocked(true)
  assert.equal(lockOn.reasonChanged, true)
  assert.equal(lockOn.changed, false)
  assert.equal(lockOn.hidden, true)

  const lockOffWhileFs = tracker.setLocked(false)
  assert.equal(lockOffWhileFs.reasonChanged, true)
  assert.equal(lockOffWhileFs.changed, false)
  assert.equal(lockOffWhileFs.hidden, true, 'Must remain hidden while fullscreen is still active')

  const fsOff = tracker.setFullscreen(false)
  assert.equal(fsOff.changed, true)
  assert.equal(fsOff.hidden, false, 'Returns only when neither fullscreen nor locked applies')

  // Reverse order
  tracker.setLocked(true)
  tracker.setFullscreen(true)
  assert.equal(tracker.setFullscreen(false).hidden, true)
  assert.equal(tracker.setLocked(false).hidden, false)

  // SCREEN_BUDDY_IGNORE_FULLSCREEN disables fullscreen only, never lock handling
  const ignoreFsTracker = createHiddenStateTracker({ ignoreFullscreen: true })
  assert.equal(ignoreFsTracker.setFullscreen(true).hidden, false)
  assert.equal(ignoreFsTracker.setLocked(true).hidden, true)
  assert.equal(ignoreFsTracker.setLocked(false).hidden, false)
})

test('Hyprland locked JSON parsing and offscreen / parked move blocking', () => {
  assert.deepEqual(parseHyprlandLockedOutput('{"locked": true}\n'), { ok: true, locked: true })
  assert.deepEqual(parseHyprlandLockedOutput('{"locked": false}\n'), { ok: true, locked: false })
  assert.deepEqual(parseHyprlandLockedOutput('unknown request'), { ok: false, locked: false })
  assert.deepEqual(parseHyprlandLockedOutput(''), { ok: false, locked: false })

  const displays = [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]
  assert.equal(isClientOffscreen({ at: [148, 941], size: [160, 128], workspace: { id: 1, name: '1' } }, displays), false)
  assert.equal(isClientOffscreen({ at: [-3000, -3000], size: [160, 128], workspace: { id: 1, name: '1' } }, displays), true)
  assert.equal(isClientOffscreen({ at: [148, 941], size: [160, 128], workspace: { id: -99, name: SPECIAL_PARK_WORKSPACE } }, displays), true)

  assert.equal(shouldBlockWindowMoveWhileParked({ isParked: true, hidden: false }), true)
  assert.equal(shouldBlockWindowMoveWhileParked({ isParked: false, hidden: true }), true)
  assert.equal(shouldBlockWindowMoveWhileParked({ isParked: false, hidden: false }), false)
})

test('mediaMonitor parseLine clears playback on blank line and hasPlayingStatus detects active players', () => {
  assert.deepEqual(parseLine(''), { playing: false, artist: '', title: '' })
  assert.deepEqual(parseLine('   \r\n'), { playing: false, artist: '', title: '' })
  assert.deepEqual(parseLine('Playing||Artist||Track'), { playing: true, artist: 'Artist', title: 'Track' })
  assert.deepEqual(parseLine('Paused||Artist||Track'), { playing: false, artist: 'Artist', title: 'Track' })
  assert.equal(parseLine('malformed-line'), null)

  assert.equal(hasPlayingStatus('Playing\nPaused\n'), true)
  assert.equal(hasPlayingStatus('Paused\nStopped\n'), false)
  assert.equal(hasPlayingStatus(''), false)
})

test('Reminders defaults (20/45/60), removal of reminderGroupSimilar, and one-time migration', () => {
  // 1. Fresh install gets new built-in defaults and no reminderGroupSimilar
  const fresh = loadSettingsInTempDir(null)
  const freshLoaded = fresh.settingsMod.loadSettings()
  assert.equal('reminderGroupSimilar' in freshLoaded, false)
  const byId = Object.fromEntries(freshLoaded.remindersList.map((r) => [r.id, r]))
  assert.equal(byId.eyeRest.intervalMinutes, 20)
  assert.equal(byId.water.intervalMinutes, 45)
  assert.equal(byId.movementBreak.intervalMinutes, 60)

  // 2. Old settings with intervalMinutes: 20 and null built-ins migrate once; custom water value preserved; reminderGroupSimilar dropped
  const legacy = loadSettingsInTempDir({
    intervalMinutes: 20,
    reminderGroupSimilar: true,
    remindersList: [
      { id: 'water', type: 'builtin', name: 'Drink water', intervalMinutes: 30, enabled: true, order: 0 },
      { id: 'eyeRest', type: 'builtin', name: 'Rest your eyes', intervalMinutes: null, enabled: true, order: 1 },
      { id: 'movementBreak', type: 'builtin', name: 'Movement break', intervalMinutes: null, enabled: true, order: 2 },
    ],
  })
  const migrated = legacy.settingsMod.loadSettings()
  assert.equal('reminderGroupSimilar' in migrated, false)
  const migById = Object.fromEntries(migrated.remindersList.map((r) => [r.id, r]))
  assert.equal(migById.water.intervalMinutes, 30, 'User-chosen value must not be overwritten')
  assert.equal(migById.eyeRest.intervalMinutes, 20)
  assert.equal(migById.movementBreak.intervalMinutes, 60)
  assert.equal(migrated.reminderBuiltinIntervalsMigrated, true)

  // 3. Never migrate twice: setting movementBreak back to null stays null on subsequent load
  const updatedList = migrated.remindersList.map((r) => (r.id === 'movementBreak' ? { ...r, intervalMinutes: null } : r))
  legacy.settingsMod.saveSettings({ ...migrated, remindersList: updatedList })
  delete require.cache[require.resolve('../src/main/settings')]
  const reloaded = require('../src/main/settings').loadSettings()
  assert.equal(reloaded.remindersList.find((r) => r.id === 'movementBreak').intervalMinutes, null)

  // 4. Old settings with user-changed global interval (!== 20) keep null built-ins intact
  const customGlobal = loadSettingsInTempDir({
    intervalMinutes: 15,
    remindersList: [
      { id: 'water', type: 'builtin', name: 'Drink water', intervalMinutes: null, enabled: true, order: 0 },
      { id: 'eyeRest', type: 'builtin', name: 'Rest your eyes', intervalMinutes: null, enabled: true, order: 1 },
      { id: 'movementBreak', type: 'builtin', name: 'Movement break', intervalMinutes: null, enabled: true, order: 2 },
    ],
  })
  const customLoaded = customGlobal.settingsMod.loadSettings()
  for (const r of customLoaded.remindersList) {
    assert.equal(r.intervalMinutes, null, `Built-in ${r.id} must stay null when global interval !== 20`)
  }
})
