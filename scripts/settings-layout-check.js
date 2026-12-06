'use strict'

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const ELECTRON_BIN = path.join(REPO, 'node_modules', '.bin', 'electron')

const TABS = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'behavior', label: 'Behavior' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'chat', label: 'Chat & AI' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'about', label: 'About' },
]

const SIZES = [
  { name: 'min-narrow', width: 720, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
]

function parseArgs(argv) {
  const opts = {
    phase: 'check',
    screenshotDir: '',
    port: Number(process.env.SB_CDP_PORT) || 9238,
  }
  for (const arg of argv) {
    if (arg.startsWith('--phase=')) opts.phase = arg.slice('--phase='.length)
    else if (arg.startsWith('--screenshot-dir=')) opts.screenshotDir = arg.slice('--screenshot-dir='.length)
    else if (arg.startsWith('--port=')) opts.port = Number(arg.slice('--port='.length))
  }
  if (!opts.screenshotDir) {
    opts.screenshotDir = fs.mkdtempSync(path.join(os.tmpdir(), `sb-settings-${opts.phase}-`))
  } else {
    fs.mkdirSync(opts.screenshotDir, { recursive: true })
  }
  return opts
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve)
      this.ws.addEventListener('error', reject)
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        clearTimeout(timer)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    })
  }

  async send(method, params = {}, timeoutMs = 15000) {
    await this.ready
    const id = this.nextId++
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout calling ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res?.exceptionDetails) {
      throw new Error(`Renderer exception: ${JSON.stringify(res.exceptionDetails)}`)
    }
    return res?.result?.value
  }

  close() {
    try { this.ws.close() } catch { /* ignore */ }
  }
}

async function waitForPage(port, predicate, label, child, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (child && child.exitCode !== null) {
      throw new Error(`Electron exited early with code ${child.exitCode} waiting for ${label}`)
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (res.ok) {
        const list = await res.json()
        const match = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && predicate(t))
        if (match) return match
      }
    } catch {
      // retry
    }
    await sleep(250)
  }
  throw new Error(`Timed out waiting for CDP target: ${label}`)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-layout-check-'))
  fs.writeFileSync(
    path.join(userDataDir, 'settings.json'),
    JSON.stringify({
      showTrayIcon: false,
      autoCheckUpdates: false,
    }, null, 2)
  )

  const logs = []
  const child = spawn(
    ELECTRON_BIN,
    ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${opts.port}`],
    {
      cwd: REPO,
      env: {
        ...process.env,
        ELECTRON_ENABLE_LOGGING: '1',
        SCREEN_BUDDY_DISABLE_UPDATER: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  child.stdout.on('data', (d) => logs.push(d.toString('utf8')))
  child.stderr.on('data', (d) => logs.push(d.toString('utf8')))

  let overlayCdp = null
  let settingsCdp = null
  const results = []
  const screenshotPaths = []

  try {
    const overlayPage = await waitForPage(
      opts.port,
      (p) => String(p.url).includes('index.html') && !String(p.url).includes('#'),
      'overlay (index.html)',
      child
    )
    overlayCdp = new CdpClient(overlayPage.webSocketDebuggerUrl)
    await overlayCdp.eval(`window.api.openSettings('about')`)

    const settingsPage = await waitForPage(
      opts.port,
      (p) => String(p.url).includes('#settings'),
      'settings (#settings)',
      child
    )
    settingsCdp = new CdpClient(settingsPage.webSocketDebuggerUrl)
    // Ensure SettingsModal is mounted
    await settingsCdp.eval(`new Promise((resolve) => {
      const check = () => {
        if (document.querySelector('.sb-sidebar__nav button[role="tab"]')) resolve();
        else setTimeout(check, 50);
      };
      check();
    })`)

    for (const size of SIZES) {
      await settingsCdp.send('Emulation.setDeviceMetricsOverride', {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 1,
        mobile: false,
      })
      // Switch to last tab before starting so General is mounted fresh on click
      await settingsCdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.sb-sidebar__nav button[role="tab"]'));
        const b = btns[btns.length - 1];
        if (b) b.click();
      })()`)
      await sleep(250)

      for (const tab of TABS) {
        const probe = await settingsCdp.eval(`(async () => {
          const btns = Array.from(document.querySelectorAll('.sb-sidebar__nav button[role="tab"]'));
          const btn = btns.find((b) => (b.textContent || '').includes(${JSON.stringify(tab.label)}));
          if (!btn) throw new Error('Tab button not found: ' + ${JSON.stringify(tab.label)});

          const measure = () => {
            const content = document.querySelector('.sb-content');
            const scrollTop = content ? content.scrollTop : 0;
            const cards = Array.from(document.querySelectorAll('.sb-content .sb-card')).map((el, idx) => {
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              const title = el.querySelector('.sb-card__title, .sb-about-title')?.textContent?.trim() || ('Card ' + idx);
              return {
                idx,
                title,
                left: Math.round(r.left * 10) / 10,
                top: Math.round((r.top + scrollTop) * 10) / 10,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                visible: cs.visibility !== 'hidden' && cs.display !== 'none' && r.width > 0 && r.height > 0,
              };
            });
            const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
            const contentOverflow = content ? (content.scrollWidth - content.clientWidth) : 0;
            return {
              cards,
              docOverflow,
              contentOverflow,
            };
          };

          const snapshots = {};
          const start = performance.now();
          btn.click();

          // t=0ms (first animation frame after click)
          await new Promise((r) => requestAnimationFrame(() => r()));
          snapshots['0ms'] = { elapsed: Math.round(performance.now() - start), ...measure() };

          for (const targetMs of [100, 500, 1500]) {
            const wait = Math.max(0, targetMs - (performance.now() - start));
            await new Promise((r) => setTimeout(r, wait));
            snapshots[targetMs + 'ms'] = { elapsed: Math.round(performance.now() - start), ...measure() };
          }
          return snapshots;
        })()`)

        // Analyze snapshots
        const base = probe['0ms'].cards
        let moved = false
        let maxDeltaPx = 0
        const moveDetails = []

        for (const tKey of ['100ms', '500ms', '1500ms']) {
          const cur = probe[tKey].cards
          if (cur.length !== base.length) {
            moved = true
            moveDetails.push(`${tKey}: card count ${base.length}->${cur.length}`)
          }
          for (let i = 0; i < Math.min(base.length, cur.length); i++) {
            const dx = Math.abs(cur[i].left - base[i].left)
            const dy = Math.abs(cur[i].top - base[i].top)
            const dw = Math.abs(cur[i].width - base[i].width)
            const dh = Math.abs(cur[i].height - base[i].height)
            const dPos = Math.max(dx, dy)
            if (dPos > maxDeltaPx) maxDeltaPx = dPos
            if (dPos > 1.5 || dw > 1.5 || dh > 1.5) {
              if (dPos > 1.5) {
                moved = true
                moveDetails.push(`${tKey} "${cur[i].title}" dx=${dx.toFixed(1)} dy=${dy.toFixed(1)}`)
              }
            }
          }
        }

        // Check overlap & overflow on final frame (and all frames)
        let overlap = false
        let overflow = false
        let overlapDetail = ''
        let maxOverflowPx = 0

        for (const tKey of ['0ms', '100ms', '500ms', '1500ms']) {
          const snap = probe[tKey]
          const ov = Math.max(snap.docOverflow, snap.contentOverflow)
          if (ov > maxOverflowPx) maxOverflowPx = ov
          if (ov > 1) overflow = true

          const vis = snap.cards.filter((c) => c.visible)
          for (let i = 0; i < vis.length; i++) {
            for (let j = i + 1; j < vis.length; j++) {
              const a = vis[i]
              const b = vis[j]
              const interX = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
              const interY = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
              if (interX > 1 && interY > 1) {
                overlap = true
                overlapDetail = `${tKey}: "${a.title}" & "${b.title}" (${interX.toFixed(1)}x${interY.toFixed(1)})`
              }
            }
          }
        }

        results.push({
          size: size.name,
          tab: tab.id,
          label: tab.label,
          moved,
          maxDeltaPx,
          overlap,
          overlapDetail,
          overflow,
          maxOverflowPx,
          moveDetails,
        })

        if (size.name === '1920x1080') {
          const shot = await settingsCdp.send('Page.captureScreenshot', { format: 'png' })
          const outFile = path.join(opts.screenshotDir, `${tab.id}.png`)
          fs.writeFileSync(outFile, Buffer.from(shot.data, 'base64'))
          screenshotPaths.push(outFile)
        }
      }
    }
  } finally {
    overlayCdp?.close()
    settingsCdp?.close()
    await new Promise((resolve) => {
      const q = spawn(ELECTRON_BIN, ['.', `--user-data-dir=${userDataDir}`, '--quit'], {
        cwd: REPO,
        stdio: 'ignore',
      })
      q.on('exit', resolve)
      setTimeout(resolve, 2500)
    })
    if (child.exitCode === null) {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
    }
    await sleep(400)
    fs.rmSync(userDataDir, { recursive: true, force: true })
  }

  console.log(`\n=== SETTINGS LAYOUT CHECK (${opts.phase}) ===`)
  console.log('size        | tab           | moved | maxDelta | overlap | overflow')
  console.log('------------+---------------+-------+----------+---------+---------')
  let failures = 0
  for (const r of results) {
    if (r.moved || r.overlap || r.overflow) failures++
    console.log(
      `${r.size.padEnd(11)} | ${r.tab.padEnd(13)} | ${(r.moved ? 'YES' : 'no').padEnd(5)} | ${(r.maxDeltaPx.toFixed(1) + 'px').padEnd(8)} | ${(r.overlap ? 'YES' : 'no').padEnd(7)} | ${r.overflow ? `YES (${r.maxOverflowPx}px)` : 'no'}`
    )
    if (r.moveDetails.length > 0) {
      console.log(`              details: ${r.moveDetails.slice(0, 4).join('; ')}`)
    }
    if (r.overlapDetail) {
      console.log(`              overlap: ${r.overlapDetail}`)
    }
  }

  console.log(`\nScreenshots (${screenshotPaths.length}) in ${opts.screenshotDir}:`)
  for (const p of screenshotPaths) console.log(`  ${p}`)

  if (failures > 0) {
    console.error(`\nFAILED: ${failures} tab/size combinations had movement, overlap, or overflow.`)
    process.exit(1)
  }
  console.log('\nPASS: All 9 tabs x 3 sizes rendered once with zero movement, overlap, or horizontal overflow.')
}

main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
