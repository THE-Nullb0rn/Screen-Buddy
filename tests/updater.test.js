const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')

const {
  CHECK_INTERVAL_MS,
  CHECK_JITTER_MS,
  RESUME_ONLINE_DEBOUNCE_MS,
  checkForUpdates,
  getUpdateState,
  setUpdateState,
  buildRestartHint,
  initUpdater,
  notifyUpdaterSettingsChanged,
  notifyUpdaterSettingsOpened,
  notifyNetworkOnline,
  markUpdateVersionNotified,
  cleanupUpdater,
  resolveUpdateTimingConfig,
  computePeriodicCheckDelayMs,
  evaluateResumeOrOnlineCheck,
  shouldNotifyForUpdate,
  _setTestOverrides,
  _clearTestOverrides,
  _getSchedulerTimersForTest,
} = require('../src/main/updater')

test.afterEach(() => {
  cleanupUpdater()
  _clearTestOverrides()
})

test('TASK 1 & 2: 1. 20s timeout + retry + error', async () => {
  let attemptCount = 0
  const results = []

  const origLog = console.log
  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    if (line.startsWith('[updates] check')) {
      const match = line.match(/attempt=(\d+).*result=(\w+)/)
      if (match) {
        results.push({ attempt: Number(match[1]), result: match[2] })
      }
    }
  }

  try {
    _setTestOverrides({
      checkTimeoutMs: 40,
      retryDelayMs: 20,
      runCheckAttempt: async () => {
        attemptCount++
        // Simulate hung / timed out attempt
        await new Promise((resolve) => setTimeout(resolve, 100))
        return 'available'
      },
    })

    const finalState = await checkForUpdates({ manual: true, source: 'manual' })

    assert.equal(attemptCount, 2, 'Should have made exactly 2 attempts')
    assert.equal(finalState.status, 'error', 'Final state must be error')
    assert.equal(
      finalState.reason,
      "Couldn't reach GitHub. Check your connection and try again.",
      'Error message must match specification'
    )
    assert.equal(results.length, 2, 'Should log 2 timing entries')
    assert.equal(results[0].result, 'timeout', 'Attempt 1 result must be timeout')
    assert.equal(results[1].result, 'timeout', 'Attempt 2 result must be timeout')
  } finally {
    console.log = origLog
  }
})

test('TASK 1 & 2: 2. timeout then retry success', async () => {
  let attemptCount = 0
  const timingLogs = []

  const origLog = console.log
  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    if (line.startsWith('[updates] check')) {
      timingLogs.push(line)
    }
  }

  try {
    _setTestOverrides({
      checkTimeoutMs: 40,
      retryDelayMs: 20,
      runCheckAttempt: async (_mode, _attemptId, _gen, attempt) => {
        attemptCount++
        if (attempt === 1) {
          // Attempt 1: slow / times out
          await new Promise((resolve) => setTimeout(resolve, 100))
          return 'available'
        }
        // Attempt 2: succeeds quickly
        setUpdateState({
          status: 'available',
          version: '0.2.0',
          reason: null,
          canSelfUpdate: true,
        })
        return 'available'
      },
    })

    const finalState = await checkForUpdates({ manual: true, source: 'manual' })

    assert.equal(attemptCount, 2, 'Should have retried once (2 attempts total)')
    assert.equal(finalState.status, 'available', 'Final status must be available')
    assert.equal(finalState.version, '0.2.0', 'Final version must be updated')
    assert.equal(timingLogs.length, 2, 'Should have logged 2 timing lines')
    assert.ok(timingLogs[0].includes('attempt=1') && timingLogs[0].includes('result=timeout'))
    assert.ok(timingLogs[1].includes('attempt=2') && timingLogs[1].includes('result=available'))
  } finally {
    console.log = origLog
  }
})

test('TASK 1 & 2: 3. overlapping requests produce 1 check', async () => {
  let executionCount = 0

  _setTestOverrides({
    checkTimeoutMs: 200,
    runCheckAttempt: async () => {
      executionCount++
      await new Promise((resolve) => setTimeout(resolve, 60))
      setUpdateState({
        status: 'up-to-date',
        version: '0.1.1',
      })
      return 'up-to-date'
    },
  })

  // Start two concurrent checks
  const p1 = checkForUpdates({ manual: true })
  const p2 = checkForUpdates({ manual: false, source: 'startup' })

  // Both should be the exact same in-flight promise
  assert.equal(p1, p2, 'Concurrent calls must return the same in-flight check promise')

  const [res1, res2] = await Promise.all([p1, p2])
  assert.equal(executionCount, 1, 'Provider check must be invoked only once for concurrent requests')
  assert.equal(res1.status, 'up-to-date')
  assert.equal(res2.status, 'up-to-date')
})

test('TASK 1 & 2: 4. late result from timed-out attempt ignored', async () => {
  const fakeAutoUpdater = new EventEmitter()
  let checkCount = 0

  fakeAutoUpdater.checkForUpdates = () => {
    checkCount++
    if (checkCount === 1) {
      // Attempt 1: slow, does not emit in time
      return new Promise((resolve) => setTimeout(resolve, 100))
    }
    // Attempt 2: fast error
    return Promise.reject(new Error('ENOTFOUND: server down'))
  }

  _setTestOverrides({
    platform: 'win32',
    isPackaged: true,
    checkTimeoutMs: 30,
    retryDelayMs: 20,
    autoUpdater: fakeAutoUpdater,
  })

  const finalState = await checkForUpdates({ manual: true })
  assert.equal(finalState.status, 'error', 'Check should have failed with error')

  // Emit late update event from attempt 1
  fakeAutoUpdater.emit('update-available', {
    version: '99.0.0-late',
  })

  // Allow microtasks to process
  await new Promise((resolve) => setTimeout(resolve, 20))

  const currentState = getUpdateState()
  assert.equal(currentState.status, 'error', 'Late result from timed-out attempt must NOT overwrite state')
  assert.notEqual(currentState.version, '99.0.0-late', 'Late version must be ignored')
})

test('TASK 1 & 2: 5. restartHint generation across platforms and clearing outside ready', () => {
  // Subtest 5a: Linux AppImage
  const linuxAppImageInfo = {
    path: 'Screen-Buddy-x86_64.AppImage',
  }
  const hintLinux = buildRestartHint(linuxAppImageInfo, {
    platform: 'linux',
    appImageEnv: '/home/user/Applications/Screen-Buddy-0.1.0-x86_64.AppImage',
  })
  assert.deepEqual(hintLinux, {
    kind: 'appimage',
    path: '/home/user/Applications/Screen-Buddy-x86_64.AppImage',
  })

  // Subtest 5b: Linux AppImage with files array
  const hintLinuxFiles = buildRestartHint(
    { files: [{ url: 'https://github.com/org/repo/releases/Screen-Buddy-x86_64.AppImage' }] },
    {
      platform: 'linux',
      appImageEnv: '/opt/apps/Screen-Buddy-old.AppImage',
    }
  )
  assert.deepEqual(hintLinuxFiles, {
    kind: 'appimage',
    path: '/opt/apps/Screen-Buddy-x86_64.AppImage',
  })

  // Subtest 5c: Linux AppImage fallback to APPIMAGE env
  const hintLinuxFallback = buildRestartHint(null, {
    platform: 'linux',
    appImageEnv: '/usr/local/bin/Screen-Buddy-x86_64.AppImage',
  })
  assert.deepEqual(hintLinuxFallback, {
    kind: 'appimage',
    path: '/usr/local/bin/Screen-Buddy-x86_64.AppImage',
  })

  // Subtest 5d: Windows Start menu hint
  const hintWin = buildRestartHint(null, { platform: 'win32' })
  assert.deepEqual(hintWin, { kind: 'start-menu' })

  // Subtest 5e: Other platforms (macOS / deb / rpm) -> no hint
  const hintMac = buildRestartHint(null, { platform: 'darwin' })
  assert.equal(hintMac, null)

  const hintDeb = buildRestartHint(null, { platform: 'linux', appImageEnv: '' })
  assert.equal(hintDeb, null)

  // Subtest 5f: restartHint presence only in 'ready' state and cleared in other states
  _setTestOverrides({
    platform: 'linux',
    appImageEnv: '/home/user/Applications/Screen-Buddy-0.1.0-x86_64.AppImage',
  })

  setUpdateState({
    status: 'ready',
    version: '0.2.0',
    restartHint: {
      kind: 'appimage',
      path: '/home/user/Applications/Screen-Buddy-x86_64.AppImage',
    },
  })

  let readyState = getUpdateState()
  assert.equal(readyState.status, 'ready')
  assert.deepEqual(readyState.restartHint, {
    kind: 'appimage',
    path: '/home/user/Applications/Screen-Buddy-x86_64.AppImage',
  })

  // Transition away from 'ready' to 'checking'
  setUpdateState({ status: 'checking' })
  let checkingState = getUpdateState()
  assert.equal(checkingState.status, 'checking')
  assert.equal(checkingState.restartHint, undefined, 'restartHint must be removed outside ready state')

  // Transition to 'idle'
  setUpdateState({ status: 'idle' })
  assert.equal(getUpdateState().restartHint, undefined)

  // Transition to 'available'
  setUpdateState({ status: 'available', version: '0.2.0' })
  assert.equal(getUpdateState().restartHint, undefined)

  // Transition to 'error'
  setUpdateState({ status: 'error', reason: 'Failed' })
  assert.equal(getUpdateState().restartHint, undefined)
})

test('TASK B: SCREEN_BUDDY_FAKE_LATEST honoured in unpackaged dev and ignored in packaged', async () => {
  const origFakeLatest = process.env.SCREEN_BUDDY_FAKE_LATEST
  const origDebug = process.env.SCREEN_BUDDY_DEBUG
  const origLog = console.log
  const timingLogs = []

  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    if (line.startsWith('[updates] check')) {
      timingLogs.push(line)
    }
  }

  try {
    delete process.env.SCREEN_BUDDY_DEBUG
    process.env.SCREEN_BUDDY_FAKE_LATEST = '0.9.9'

    // Case 1: Unpackaged dev run must honour SCREEN_BUDDY_FAKE_LATEST
    _setTestOverrides({
      isPackaged: false,
      appVersion: '0.1.2',
    })

    const devState = await checkForUpdates({ manual: true, source: 'manual' })
    assert.equal(devState.status, 'available', 'Unpackaged run must report status as available')
    assert.equal(devState.version, '0.9.9', 'Unpackaged run must report fake version 0.9.9')
    assert.ok(devState.htmlUrl.includes('/releases/tag/v0.9.9'), 'HTML url must point to release tag')
    assert.ok(
      timingLogs.some((l) => l.includes('source=manual') && l.includes('result=available')),
      'Must log result=available for fake latest check'
    )

    // Case 2: Packaged run must completely ignore SCREEN_BUDDY_FAKE_LATEST
    timingLogs.length = 0
    let fetchCalled = false
    _setTestOverrides({
      isPackaged: true,
      appVersion: '0.1.2',
      platform: 'linux',
      appImage: '',
      fetchJson: async () => {
        fetchCalled = true
        return {
          statusCode: 200,
          data: {
            tag_name: 'v0.1.2',
            body: 'Latest real release notes',
          },
        }
      },
    })

    const packagedState = await checkForUpdates({ manual: true, source: 'manual' })
    assert.equal(fetchCalled, true, 'Packaged run must make real network check and ignore fake latest')
    assert.equal(packagedState.status, 'up-to-date', 'Packaged run must be up-to-date against real 0.1.2')
    assert.notEqual(packagedState.version, '0.9.9', 'Packaged run must not report fake version')
  } finally {
    console.log = origLog
    if (origFakeLatest !== undefined) {
      process.env.SCREEN_BUDDY_FAKE_LATEST = origFakeLatest
    } else {
      delete process.env.SCREEN_BUDDY_FAKE_LATEST
    }
    if (origDebug !== undefined) {
      process.env.SCREEN_BUDDY_DEBUG = origDebug
    } else {
      delete process.env.SCREEN_BUDDY_DEBUG
    }
  }
})

test('autoCheckUpdates: OFF at startup means no check runs and no timers scheduled', (t) => {
  t.mock.timers.enable()
  let checkCalled = false
  _setTestOverrides({
    runCheckAttempt: async () => {
      checkCalled = true
      return 'up-to-date'
    },
  })

  initUpdater({
    getSettings: () => ({ autoCheckUpdates: false }),
    broadcast: () => {},
  })

  const timers = _getSchedulerTimersForTest()
  assert.equal(timers.initialCheckTimer, false, 'No initial check timer when autoCheckUpdates is OFF')
  assert.equal(timers.periodicCheckTimer, false, 'No periodic check timer when autoCheckUpdates is OFF')

  t.mock.timers.tick(60000)
  assert.equal(checkCalled, false, 'No background check should have run')
})

test('autoCheckUpdates: turning OFF cancels pending timer immediately', (t) => {
  t.mock.timers.enable()
  let checkCalled = false
  _setTestOverrides({
    runCheckAttempt: async () => {
      checkCalled = true
      return 'up-to-date'
    },
  })

  initUpdater({
    getSettings: () => ({ autoCheckUpdates: true }),
    broadcast: () => {},
  })

  let timers = _getSchedulerTimersForTest()
  assert.equal(timers.initialCheckTimer, true, 'Initial check timer must be active after startup')

  // Toggle OFF
  notifyUpdaterSettingsChanged({ autoCheckUpdates: false })

  timers = _getSchedulerTimersForTest()
  assert.equal(timers.initialCheckTimer, false, 'Initial check timer must be cleared immediately')
  assert.equal(timers.periodicCheckTimer, false, 'Periodic check timer must be cleared immediately')

  t.mock.timers.tick(60000)
  assert.equal(checkCalled, false, 'No check runs after cancelling')
})

test('autoCheckUpdates: turning ON resumes schedule (starts startup check delay)', (t) => {
  t.mock.timers.enable()
  let checkCount = 0
  _setTestOverrides({
    initialCheckDelayMs: 1000,
    periodicCheckDelayMs: 5000,
    runCheckAttempt: async () => {
      checkCount++
      return 'up-to-date'
    },
  })

  let currentSettings = { autoCheckUpdates: false }
  initUpdater({
    getSettings: () => currentSettings,
    broadcast: () => {},
  })

  assert.equal(_getSchedulerTimersForTest().initialCheckTimer, false)

  // Toggle ON
  currentSettings = { autoCheckUpdates: true }
  notifyUpdaterSettingsChanged(currentSettings)

  assert.equal(_getSchedulerTimersForTest().initialCheckTimer, true, 'Turning ON must schedule initial check')

  t.mock.timers.tick(1000)
  assert.equal(checkCount, 1, 'Initial check must run after startup delay')
})

test('autoCheckUpdates: manual check always works while autoCheckUpdates is OFF', async () => {
  let checkCalled = false
  _setTestOverrides({
    runCheckAttempt: async () => {
      checkCalled = true
      setUpdateState({
        status: 'up-to-date',
        version: '0.1.1',
        reason: null,
      })
      return 'up-to-date'
    },
  })

  initUpdater({
    getSettings: () => ({ autoCheckUpdates: false }),
    broadcast: () => {},
  })

  const state = await checkForUpdates({ manual: true, source: 'manual' })
  assert.equal(checkCalled, true, 'Manual check must execute even if autoCheckUpdates is OFF')
  assert.equal(state.status, 'up-to-date')
})

async function flushMicrotasks(iterations = 15) {
  for (let i = 0; i < iterations; i++) {
    await Promise.resolve()
  }
}

test('resilience: startup check fails twice -> retry scheduled at 1 min, then 3 min, 10 min, 30 min, then 1h fallback', async (t) => {
  t.mock.timers.enable()
  const retryLogs = []
  let attemptCalls = 0
  let checkCount = 0

  const origLog = console.log
  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    if (line.startsWith('[updates] retry-scheduled')) {
      retryLogs.push(line)
    }
  }

  try {
    _setTestOverrides({
      retryDelayMs: 10,
      checkTimeoutMs: 50,
      jitterMs: 0,
      runCheckAttempt: async (_mode, _attemptId, _gen, attempt) => {
        attemptCalls++
        if (attempt === 1) checkCount++
        const err = new Error('getaddrinfo ENOTFOUND api.github.com')
        err.code = 'ENOTFOUND'
        throw err
      },
    })

    initUpdater({
      getSettings: () => ({ autoCheckUpdates: true }),
      broadcast: () => {},
    })

    // Fire 30s startup check
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    // Fire intra-check 2s retry (overridden to 10ms)
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(checkCount, 1, 'Startup check should have run once')
    assert.equal(attemptCalls, 2, 'Startup check should have made 2 attempts')
    assert.equal(getUpdateState().status, 'error')
    assert.equal(retryLogs.length, 1)
    assert.equal(retryLogs[0], '[updates] retry-scheduled in=60000 reason=ENOTFOUND n=1')
    assert.deepEqual(
      {
        networkRetryTimer: _getSchedulerTimersForTest().networkRetryTimer,
        periodicCheckTimer: _getSchedulerTimersForTest().periodicCheckTimer,
      },
      { networkRetryTimer: true, periodicCheckTimer: false },
      'Must schedule backoff retry without stacking periodic 1h timer'
    )

    // 1 min retry -> fails -> schedules 3 min (n=2)
    t.mock.timers.tick(60_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(checkCount, 2)
    assert.equal(attemptCalls, 4)
    assert.equal(retryLogs.length, 2)
    assert.equal(retryLogs[1], '[updates] retry-scheduled in=180000 reason=ENOTFOUND n=2')
    assert.equal(_getSchedulerTimersForTest().periodicCheckTimer, false)

    // 3 min retry -> fails -> schedules 10 min (n=3)
    t.mock.timers.tick(180_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(checkCount, 3)
    assert.equal(retryLogs[2], '[updates] retry-scheduled in=600000 reason=ENOTFOUND n=3')

    // 10 min retry -> fails -> schedules 30 min (n=4)
    t.mock.timers.tick(600_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(checkCount, 4)
    assert.equal(retryLogs[3], '[updates] retry-scheduled in=1800000 reason=ENOTFOUND n=4')

    // 30 min retry -> fails -> exhausts backoff and falls back to normal 1h schedule
    t.mock.timers.tick(1_800_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(checkCount, 5)
    assert.equal(retryLogs.length, 4, 'No 5th short backoff retry after 30 min')
    assert.equal(_getSchedulerTimersForTest().networkRetryTimer, false)
    assert.equal(_getSchedulerTimersForTest().periodicCheckTimer, true, 'Must fall back to 1h periodic schedule')

    // Confirm normal 1h schedule fires at 1h (not 6h or 24h)
    t.mock.timers.tick(1 * 60 * 60 * 1000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()
    assert.equal(checkCount, 6, '1h fallback periodic check should run after 1 hour')
  } finally {
    console.log = origLog
  }
})

test('resilience: success resets backoff and clears error state', async (t) => {
  t.mock.timers.enable()
  const retryLogs = []
  let shouldFail = true

  const origLog = console.log
  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    if (line.startsWith('[updates] retry-scheduled')) {
      retryLogs.push(line)
    }
  }

  try {
    _setTestOverrides({
      retryDelayMs: 10,
      checkTimeoutMs: 50,
      jitterMs: 0,
      runCheckAttempt: async () => {
        if (shouldFail) {
          const err = new Error('connect ECONNREFUSED 1.2.3.4:443')
          err.code = 'ECONNREFUSED'
          throw err
        }
        setUpdateState({
          status: 'up-to-date',
          version: '0.1.5',
          reason: null,
        })
        return 'up-to-date'
      },
    })

    initUpdater({
      getSettings: () => ({ autoCheckUpdates: true }),
      broadcast: () => {},
    })

    // Startup fails -> n=1 (1 min)
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()
    assert.equal(_getSchedulerTimersForTest().networkBackoffIndex, 1)
    assert.equal(getUpdateState().status, 'error')

    // 1 min retry succeeds -> resets backoff & clears error
    shouldFail = false
    t.mock.timers.tick(60_000)
    await flushMicrotasks()

    assert.equal(getUpdateState().status, 'up-to-date')
    assert.equal(getUpdateState().error, null)
    assert.equal(_getSchedulerTimersForTest().networkBackoffIndex, 0, 'Success must reset backoff index')
    assert.equal(_getSchedulerTimersForTest().networkRetryTimer, false)
    assert.equal(_getSchedulerTimersForTest().periodicCheckTimer, true)

    // Subsequent failure 1h later must start again at n=1 (1 min)
    shouldFail = true
    t.mock.timers.tick(1 * 60 * 60 * 1000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(retryLogs.length, 2)
    assert.equal(retryLogs[1], '[updates] retry-scheduled in=60000 reason=ECONNREFUSED n=1')
  } finally {
    console.log = origLog
  }
})

test('resilience: autoCheckUpdates OFF schedules nothing and cancels a pending retry and poll', async (t) => {
  t.mock.timers.enable()
  let checkCount = 0

  _setTestOverrides({
    retryDelayMs: 10,
    net: { isOnline: () => false },
    runCheckAttempt: async () => {
      checkCount++
      const err = new Error('ENETUNREACH')
      err.code = 'ENETUNREACH'
      throw err
    },
  })

  let autoCheck = true
  initUpdater({
    getSettings: () => ({ autoCheckUpdates: autoCheck }),
    broadcast: () => {},
  })

  t.mock.timers.tick(30_000)
  await flushMicrotasks()
  t.mock.timers.tick(10)
  await flushMicrotasks()

  assert.equal(checkCount, 2)
  assert.equal(_getSchedulerTimersForTest().networkRetryTimer, true)
  assert.equal(_getSchedulerTimersForTest().onlinePollTimer, true)

  // Turn autoCheckUpdates OFF -> must cancel pending retry and online poll immediately
  autoCheck = false
  notifyUpdaterSettingsChanged({ autoCheckUpdates: false })

  const timers = _getSchedulerTimersForTest()
  assert.equal(timers.initialCheckTimer, false)
  assert.equal(timers.periodicCheckTimer, false)
  assert.equal(timers.networkRetryTimer, false, 'Pending retry timer must be cancelled when autoCheckUpdates turns OFF')
  assert.equal(timers.onlinePollTimer, false, 'Online poll must be stopped when autoCheckUpdates turns OFF')

  t.mock.timers.tick(120_000)
  await flushMicrotasks()
  assert.equal(checkCount, 2, 'No further automatic checks may run when autoCheckUpdates is OFF')
})

test('resilience: offline->online flip triggers exactly one source=online check and stops polling on success', async (t) => {
  t.mock.timers.enable()
  let online = false
  const sources = []

  _setTestOverrides({
    retryDelayMs: 10,
    net: { isOnline: () => online },
    runCheckAttempt: async () => {
      if (!online) {
        const err = new Error('offline')
        throw err
      }
      setUpdateState({
        status: 'available',
        version: '0.1.6',
        reason: null,
      })
      return 'available'
    },
  })

  const origLog = console.log
  console.log = (...args) => {
    origLog(...args)
    const line = args.join(' ')
    const m = line.match(/^\[updates\] check source=(\w+) attempt=(\d+) .* result=(\S+)/)
    if (m) {
      sources.push({ source: m[1], attempt: Number(m[2]), result: m[3] })
    }
  }

  try {
    initUpdater({
      getSettings: () => ({ autoCheckUpdates: true }),
      broadcast: () => {},
    })

    // Startup check fails while offline -> starts 15s poll
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    t.mock.timers.tick(10)
    await flushMicrotasks()

    assert.equal(getUpdateState().status, 'error')
    assert.equal(_getSchedulerTimersForTest().onlinePollTimer, true)

    // Still offline at +15s -> no new check
    t.mock.timers.tick(15_000)
    await flushMicrotasks()
    assert.equal(sources.length, 2)

    // Flip to online -> next 15s poll tick triggers exactly one source=online check
    online = true
    t.mock.timers.tick(15_000)
    await flushMicrotasks()

    const onlineChecks = sources.filter((s) => s.source === 'online')
    assert.equal(onlineChecks.length, 1, 'Offline->online flip must trigger exactly one source=online check')
    assert.equal(onlineChecks[0].result, 'available')
    assert.equal(getUpdateState().status, 'available')
    assert.equal(getUpdateState().error, null)
    assert.equal(_getSchedulerTimersForTest().onlinePollTimer, false, 'Polling must stop after check succeeds')
    assert.equal(_getSchedulerTimersForTest().networkRetryTimer, false, 'Retry timer must clear after check succeeds')
  } finally {
    console.log = origLog
  }
})

test('resilience: overlapping triggers (resume, unlock-screen, poll, settings open) produce one check', async (t) => {
  t.mock.timers.enable()
  const fakePowerMonitor = new EventEmitter()
  let online = false
  let inFlightCalls = 0
  let resolveCheck = null
  let shouldHangOnOnline = false

  _setTestOverrides({
    retryDelayMs: 10,
    powerMonitor: fakePowerMonitor,
    net: { isOnline: () => online },
    runCheckAttempt: () => {
      if (!shouldHangOnOnline) {
        const err = new Error('EAI_AGAIN')
        err.code = 'EAI_AGAIN'
        return Promise.reject(err)
      }
      inFlightCalls++
      return new Promise((resolve) => {
        resolveCheck = () => {
          setUpdateState({ status: 'up-to-date', version: '0.1.5', reason: null })
          resolve('up-to-date')
        }
      })
    },
  })

  initUpdater({
    getSettings: () => ({ autoCheckUpdates: true }),
    broadcast: () => {},
  })

  // Startup fails while offline
  t.mock.timers.tick(30_000)
  await flushMicrotasks()
  t.mock.timers.tick(10)
  await flushMicrotasks()
  assert.equal(getUpdateState().status, 'error')

  // Advance >60s so notifyUpdaterSettingsOpened would also be eligible (note: 1m retry also fires at 60s; test after 1m retry fails)
  t.mock.timers.tick(60_000)
  await flushMicrotasks()
  t.mock.timers.tick(10)
  await flushMicrotasks()

  // Advance 61s (still < 3m retry, > 60s stale threshold)
  t.mock.timers.tick(61_000)
  await flushMicrotasks()

  // Now flip online and fire overlapping triggers simultaneously
  shouldHangOnOnline = true
  online = true
  fakePowerMonitor.emit('resume')
  fakePowerMonitor.emit('unlock-screen')
  t.mock.timers.tick(15_000)
  notifyUpdaterSettingsOpened()
  await flushMicrotasks()

  assert.equal(inFlightCalls, 1, 'Overlapping resume/unlock/poll/settings triggers must produce only 1 check')

  resolveCheck()
  await flushMicrotasks()
  assert.equal(getUpdateState().status, 'up-to-date')
  assert.equal(_getSchedulerTimersForTest().onlinePollTimer, false)
  assert.equal(_getSchedulerTimersForTest().networkRetryTimer, false)
})

test('resilience: Settings open triggers check only when error is network-type >60s old and autoCheckUpdates is ON', async (t) => {
  t.mock.timers.enable()
  let calls = 0
  let mode = 'network-error'

  _setTestOverrides({
    initialCheckDelayMs: 60 * 60 * 1000,
    retryDelayMs: 10,
    runCheckAttempt: async () => {
      calls++
      if (mode === 'network-error') {
        const err = new Error('ENOTFOUND')
        err.code = 'ENOTFOUND'
        throw err
      }
      if (mode === 'rate-limit') {
        const err = new Error('GitHub rate limit reached')
        err.statusCode = 403
        throw err
      }
      setUpdateState({ status: 'up-to-date', version: '0.1.5', reason: null })
      return 'up-to-date'
    },
  })

  let autoCheck = true
  initUpdater({
    getSettings: () => ({ autoCheckUpdates: autoCheck }),
    broadcast: () => {},
  })

  // Fail via manual check while autoCheck is ON
  const pFail = checkForUpdates({ manual: true })
  await flushMicrotasks()
  t.mock.timers.tick(10)
  await flushMicrotasks()
  await pFail
  assert.equal(getUpdateState().status, 'error')
  const callsAfterFail = calls

  // <= 60s: Settings open must NOT trigger
  t.mock.timers.tick(30_000)
  assert.equal(notifyUpdaterSettingsOpened(), null)
  assert.equal(calls, callsAfterFail)

  // > 60s with autoCheckUpdates OFF: must NOT trigger
  t.mock.timers.tick(31_000)
  autoCheck = false
  notifyUpdaterSettingsChanged({ autoCheckUpdates: false })
  assert.equal(notifyUpdaterSettingsOpened(), null)
  assert.equal(calls, callsAfterFail)

  // > 60s with autoCheckUpdates ON: must trigger 1 check and clear error
  autoCheck = true
  notifyUpdaterSettingsChanged({ autoCheckUpdates: true })
  mode = 'success'
  const pSettings = notifyUpdaterSettingsOpened()
  assert.ok(pSettings, 'Settings open with >60s network error and autoCheckUpdates ON must trigger check')
  await pSettings
  assert.equal(calls, callsAfterFail + 1)
  assert.equal(getUpdateState().status, 'up-to-date')

  // Non-network error (403 rate limit) >60s: must NOT trigger
  mode = 'rate-limit'
  await checkForUpdates({ manual: true })
  assert.equal(getUpdateState().status, 'error')
  t.mock.timers.tick(65_000)
  assert.equal(notifyUpdaterSettingsOpened(), null)
})

test('resilience: cleanupUpdater clears retry timer, online poll, and powerMonitor listeners', async (t) => {
  t.mock.timers.enable()
  const fakePowerMonitor = new EventEmitter()
  let checkCount = 0

  _setTestOverrides({
    retryDelayMs: 10,
    powerMonitor: fakePowerMonitor,
    net: { isOnline: () => false },
    runCheckAttempt: async () => {
      checkCount++
      const err = new Error('ENOTFOUND')
      err.code = 'ENOTFOUND'
      throw err
    },
  })

  initUpdater({
    getSettings: () => ({ autoCheckUpdates: true }),
    broadcast: () => {},
  })

  t.mock.timers.tick(30_000)
  await flushMicrotasks()
  t.mock.timers.tick(10)
  await flushMicrotasks()

  assert.equal(_getSchedulerTimersForTest().networkRetryTimer, true)
  assert.equal(_getSchedulerTimersForTest().onlinePollTimer, true)
  assert.equal(fakePowerMonitor.listenerCount('resume'), 1)
  assert.equal(fakePowerMonitor.listenerCount('unlock-screen'), 1)

  cleanupUpdater()

  const afterCleanup = _getSchedulerTimersForTest()
  assert.equal(afterCleanup.initialCheckTimer, false)
  assert.equal(afterCleanup.periodicCheckTimer, false)
  assert.equal(afterCleanup.networkRetryTimer, false, 'cleanupUpdater must clear networkRetryTimer')
  assert.equal(afterCleanup.onlinePollTimer, false, 'cleanupUpdater must clear onlinePollTimer')
  assert.equal(fakePowerMonitor.listenerCount('resume'), 0, 'cleanupUpdater must remove resume listener')
  assert.equal(fakePowerMonitor.listenerCount('unlock-screen'), 0, 'cleanupUpdater must remove unlock-screen listener')

  const countAtCleanup = checkCount
  fakePowerMonitor.emit('resume')
  t.mock.timers.tick(120_000)
  await flushMicrotasks()
  assert.equal(checkCount, countAtCleanup, 'No checks may fire after cleanupUpdater')
})

test('pure scheduling helpers: 1h +-5min jitter, dev env override ignored when packaged, 10m resume/online debounce, dedup notification', () => {
  const prodConfig = resolveUpdateTimingConfig({
    isPackaged: true,
    env: {
      SCREEN_BUDDY_UPDATE_INTERVAL_MS: '500',
      SCREEN_BUDDY_UPDATE_INITIAL_DELAY_MS: '100',
    },
  })
  assert.equal(prodConfig.initialDelayMs, 30_000)
  assert.equal(prodConfig.intervalMs, CHECK_INTERVAL_MS)
  assert.equal(prodConfig.intervalMs, 60 * 60 * 1000)
  assert.equal(prodConfig.jitterMs, CHECK_JITTER_MS)
  assert.equal(prodConfig.jitterMs, 5 * 60 * 1000)
  assert.equal(prodConfig.resumeDebounceMs, RESUME_ONLINE_DEBOUNCE_MS)
  assert.equal(prodConfig.resumeDebounceMs, 10 * 60 * 1000)

  const devConfig = resolveUpdateTimingConfig({
    isPackaged: false,
    env: { SCREEN_BUDDY_UPDATE_INTERVAL_MS: '1200' },
  })
  assert.equal(devConfig.intervalMs, 1200)
  assert.equal(devConfig.initialDelayMs, 600)

  // Symmetric +-5 min jitter bounds: [55 min, 65 min]
  assert.equal(computePeriodicCheckDelayMs({ randomFn: () => 0 }), 55 * 60 * 1000)
  assert.equal(computePeriodicCheckDelayMs({ randomFn: () => 0.5 }), 60 * 60 * 1000)
  assert.equal(computePeriodicCheckDelayMs({ randomFn: () => 1 }), 65 * 60 * 1000)

  // Resume / online debounce decision
  const now = 1_000_000
  assert.deepEqual(
    evaluateResumeOrOnlineCheck({ autoCheckEnabled: false, nowMs: now, lastAutomaticCheckAt: 0 }),
    { shouldCheck: false, reason: 'disabled' }
  )
  assert.deepEqual(
    evaluateResumeOrOnlineCheck({ autoCheckEnabled: true, status: 'ready', nowMs: now }),
    { shouldCheck: false, reason: 'busy_or_ready' }
  )
  assert.deepEqual(
    evaluateResumeOrOnlineCheck({ autoCheckEnabled: true, nowMs: now, lastAutomaticCheckAt: now - (9 * 60 * 1000) }),
    { shouldCheck: false, reason: 'debounced' }
  )
  assert.deepEqual(
    evaluateResumeOrOnlineCheck({ autoCheckEnabled: true, nowMs: now, lastAutomaticCheckAt: now - (10 * 60 * 1000) }),
    { shouldCheck: true, reason: 'ready' }
  )

  // Never notify twice for the same version
  assert.equal(shouldNotifyForUpdate({ status: 'available', version: '0.1.8', currentVersion: '0.1.7', notifiedVersion: null }), true)
  assert.equal(shouldNotifyForUpdate({ status: 'available', version: '0.1.8', currentVersion: '0.1.7', notifiedVersion: '0.1.8' }), false)
  assert.equal(shouldNotifyForUpdate({ status: 'available', version: '0.1.9', currentVersion: '0.1.7', notifiedVersion: '0.1.8' }), true)
})

test('conditional ETag (If-None-Match / 304) and debounced resume/online checks + single-notification guard', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const fakePowerMonitor = new EventEmitter()
  const seenHeaders = []
  let serverCalls = 0
  let currentSettings = { autoCheckUpdates: true, notifiedUpdateVersion: null }

  _setTestOverrides({
    isPackaged: false,
    platform: 'linux',
    appVersion: '0.1.7',
    powerMonitor: fakePowerMonitor,
    jitterMs: 0,
    fetchJson: async (_url, { headers }) => {
      serverCalls++
      seenHeaders.push(headers || {})
      if (serverCalls === 1) {
        return {
          statusCode: 200,
          etag: 'W/"rel-018"',
          data: { tag_name: 'v0.1.8', body: 'Bug fixes', html_url: 'https://github.com/THE-Nullb0rn/Screen-Buddy/releases/tag/v0.1.8' },
        }
      }
      return {
        statusCode: 304,
        etag: 'W/"rel-018"',
        data: null,
      }
    },
  })

  initUpdater({
    getSettings: () => currentSettings,
    broadcast: () => {},
    onVersionNotified: (v) => {
      currentSettings = { ...currentSettings, notifiedUpdateVersion: v }
    },
  })

  // Startup check at 30s -> 200 OK with ETag
  t.mock.timers.tick(30_000)
  await flushMicrotasks()
  assert.equal(serverCalls, 1)
  assert.equal(getUpdateState().status, 'available')
  assert.equal(getUpdateState().version, '0.1.8')
  assert.equal(getUpdateState().alreadyNotified, false)

  // Renderer marks v0.1.8 notified
  markUpdateVersionNotified('0.1.8')
  assert.equal(currentSettings.notifiedUpdateVersion, '0.1.8')
  assert.equal(getUpdateState().alreadyNotified, true)

  // Resume within 10 min -> debounced (skipped)
  t.mock.timers.tick(5 * 60 * 1000)
  fakePowerMonitor.emit('resume')
  notifyNetworkOnline()
  await flushMicrotasks()
  assert.equal(serverCalls, 1, 'Resume/online within 10 min must be debounced')

  // Manual check ALWAYS runs even inside 10-min debounce and sends If-None-Match -> 304
  const manualState = await checkForUpdates({ manual: true, source: 'manual' })
  assert.equal(serverCalls, 2)
  assert.equal(seenHeaders[1]['If-None-Match'], 'W/"rel-018"')
  assert.equal(manualState.status, 'available')
  assert.equal(manualState.alreadyNotified, true, '304 re-check for same version must keep alreadyNotified=true')

  // Resume after >= 10 min -> triggers automatic check with ETag 304
  t.mock.timers.tick(11 * 60 * 1000)
  fakePowerMonitor.emit('resume')
  await flushMicrotasks()
  assert.equal(serverCalls, 3)
  assert.equal(seenHeaders[2]['If-None-Match'], 'W/"rel-018"')

  // autoCheckUpdates OFF -> resume/online must NOT run
  currentSettings = { ...currentSettings, autoCheckUpdates: false }
  notifyUpdaterSettingsChanged(currentSettings)
  t.mock.timers.tick(20 * 60 * 1000)
  fakePowerMonitor.emit('resume')
  notifyNetworkOnline()
  await flushMicrotasks()
  assert.equal(serverCalls, 3, 'No resume/online checks when autoCheckUpdates is OFF')
})
