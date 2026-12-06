'use strict'

/**
 * Runtime check for Bug 1: launches the built Screen Buddy app with an isolated
 * temporary --user-data-dir, exercises real pointer drag-and-drop falls across
 * air, floor, edges, Stay put ON/OFF, chat open, and card active scenarios using
 * Chromium CDP Input.dispatchMouseEvent (since existing SCREEN_BUDDY_AUTO_DRAG=1
 * drags downward from floor and __sbSetPos bypasses drag/gravity), and verifies
 * main receives window moves all the way down to the floor cleanly.
 */

const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')

const REPO = path.resolve(__dirname, '..')
const ELECTRON_BIN = path.join(REPO, 'node_modules', '.bin', 'electron')

async function main() {
  const port = Number(process.env.SB_CDP_PORT) || 9235
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-drop-check-'))
  fs.writeFileSync(
    path.join(userDataDir, 'settings.json'),
    JSON.stringify({
      developerMode: true,
      autoCheckUpdates: false,
      autostart: false,
      showTrayIcon: false,
      chatEnabled: true,
      doubleClickAction: 'chat',
      hungerEnabled: true,
      hungerRate: 'fast',
      hungerNotify: true,
      remindersEnabled: true,
    }, null, 2)
  )

  const env = {
    ...process.env,
    ELECTRON_ENABLE_LOGGING: '1',
    SCREEN_BUDDY_DEBUG: '1',
    SCREEN_BUDDY_DEBUG_MOVE: '1',
    SCREEN_BUDDY_FAST_TIMINGS: '1',
    SCREEN_BUDDY_IGNORE_FULLSCREEN: '1',
  }

  const child = spawn(
    ELECTRON_BIN,
    ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`],
    { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] }
  )

  let logs = ''
  const append = (d) => { logs += d.toString('utf8') }
  child.stdout.on('data', append)
  child.stderr.on('data', append)

  let target = null
  for (let i = 0; i < 40; i += 1) {
    if (child.exitCode !== null) throw new Error(`Electron exited early with ${child.exitCode}`)
    await new Promise((r) => setTimeout(r, 250))
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await res.json()
      target = list.find((t) => String(t.url).includes('index.html'))
      if (target) break
    } catch (_) { /* retry until CDP ready */ }
  }
  if (!target) throw new Error('Overlay CDP target not found')

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })

  let msgId = 1
  const sendCdp = (method, params = {}) => {
    const id = msgId++
    return new Promise((resolve, reject) => {
      const handler = (ev) => {
        const data = JSON.parse(ev.data)
        if (data.id === id) {
          ws.removeEventListener('message', handler)
          if (data.error) reject(new Error(JSON.stringify(data.error)))
          else resolve(data.result)
        }
      }
      ws.addEventListener('message', handler)
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  try {
    // Allow startup spawn_fall to land
    await new Promise((r) => setTimeout(r, 2200))

    async function dragDropTo(label, targetX, targetY, { expectFallMoves = true } = {}) {
      const markLen = logs.length
      const rectRes = await sendCdp('Runtime.evaluate', {
        expression: `(() => {
          const el = document.querySelector('.mascot-container');
          const r = el.getBoundingClientRect();
          return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
        })()`,
        returnByValue: true,
      })
      const hit = JSON.parse(rectRes.result.value)

      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mousePressed', x: hit.x, y: hit.y, button: 'right', buttons: 2, clickCount: 1,
      })
      await new Promise((r) => setTimeout(r, 80))
      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: hit.x + 20, y: hit.y - 20, button: 'none', buttons: 2,
      })
      for (let k = 0; k < 30; k += 1) {
        await new Promise((r) => setTimeout(r, 50))
        const sz = await sendCdp('Runtime.evaluate', { expression: `window.innerWidth`, returnByValue: true })
        if (sz.result.value >= 1000) break
      }
      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: targetX, y: targetY, button: 'none', buttons: 2,
      })
      await new Promise((r) => setTimeout(r, 200))
      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: targetX, y: targetY, button: 'right', buttons: 0, clickCount: 1,
      })
      await new Promise((r) => setTimeout(r, 1500))

      const posRes = await sendCdp('Runtime.evaluate', {
        expression: `JSON.stringify(window.__sbGetPos?.())`,
        returnByValue: true,
      })
      const endPos = JSON.parse(posRes.result.value)
      const chunk = logs.slice(markLen)
      const hyprMoves = chunk.match(/\[main\] hyprctl dispatch movewindowpixel exact [0-9-]+ [0-9-]+/g) || []
      const persistLines = chunk.match(/\[catwin\] persist-position[^\n]+/g) || []
      const ignored = chunk.match(/\[main\] window:move ignored:[^\n]+/g) || []

      console.log(`[drop-check] ${label}: moves=${hyprMoves.length} endPos=(${Math.round(endPos.x)},${Math.round(endPos.y)}) first="${hyprMoves[0] || '-'}" last="${hyprMoves[hyprMoves.length - 1] || '-'}"`)
      if (expectFallMoves && hyprMoves.length < 5) {
        console.error(`[drop-check] diagnostic logs for ${label}:\n${chunk}`)
      }
      assert.ok(endPos.y >= 966, `${label}: expected final floor y >= 966, got ${endPos.y}`)
      if (expectFallMoves) {
        assert.ok(hyprMoves.length >= 5, `${label}: expected >= 5 moves reaching main during fall, got ${hyprMoves.length}`)
        assert.match(hyprMoves[hyprMoves.length - 1], /exact \d+ 941$/, `${label}: last main move must hit floor y=941`)
        assert.ok(persistLines.length >= 1, `${label}: expected persist-position after landing`)
        assert.equal(ignored.length, 0, `${label}: unexpected ignored moves: ${ignored.join('; ')}`)
      }
      return { hyprMoves, endPos }
    }

    await dragDropTo('1_air_normal', 500, 185, { expectFallMoves: true })
    await dragDropTo('2_floor_drop', 650, 965, { expectFallMoves: false })
    await dragDropTo('3_left_edge', 5, 185, { expectFallMoves: true })
    await dragDropTo('4_right_edge', 1915, 185, { expectFallMoves: true })
    await dragDropTo('5_bottom_edge', 500, 1075, { expectFallMoves: false })

    // 6. Stay put ON air drop + verify Stay put blocks autonomous moves after landing
    await sendCdp('Runtime.evaluate', { expression: `window.api.setStayPut(true)` })
    await new Promise((r) => setTimeout(r, 300))
    await dragDropTo('6_stay_put_air', 500, 185, { expectFallMoves: true })
    const postMark = logs.length
    await sendCdp('Runtime.evaluate', { expression: `window.api.moveWindow(620, 971)` })
    await new Promise((r) => setTimeout(r, 300))
    assert.match(logs.slice(postMark), /\[main\] window:move ignored: stay put/, 'Stay put must block non-drop moves after landing')
    await sendCdp('Runtime.evaluate', { expression: `window.api.setStayPut(false)` })
    await new Promise((r) => setTimeout(r, 300))

    // 7. Chat open air drop (open chat via left double-click)
    const hitChatRes = await sendCdp('Runtime.evaluate', {
      expression: `(() => { const r = document.querySelector('.mascot-container').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }); })()`,
      returnByValue: true,
    })
    const hitChat = JSON.parse(hitChatRes.result.value)
    await sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: hitChat.x, y: hitChat.y, button: 'left', buttons: 1, clickCount: 1 })
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hitChat.x, y: hitChat.y, button: 'left', buttons: 0, clickCount: 1 })
    await sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: hitChat.x, y: hitChat.y, button: 'left', buttons: 1, clickCount: 2 })
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hitChat.x, y: hitChat.y, button: 'left', buttons: 0, clickCount: 2 })
    await new Promise((r) => setTimeout(r, 500))
    await dragDropTo('7_chat_open_air', 700, 185, { expectFallMoves: true })

    // 8. Card active (fast hunger timing triggers around ~15s from launch)
    await new Promise((r) => setTimeout(r, 4000))
    await dragDropTo('8_card_showing_air', 900, 185, { expectFallMoves: true })

    const uncaught = logs.split('\n').filter((l) => /\b(Uncaught|ReferenceError|TypeError)\b/.test(l))
    assert.equal(uncaught.length, 0, `Unexpected runtime errors: ${uncaught.slice(0, 3).join('\n')}`)
    console.log('[drop-check] ALL 8 RUNTIME DROP SCENARIOS PASSED (0 runtime JS errors)')
  } finally {
    ws.close()
    try {
      execFileSync(ELECTRON_BIN, ['.', '--quit', `--user-data-dir=${userDataDir}`], { cwd: REPO, env, timeout: 6000, stdio: 'ignore' })
    } catch (_) { /* fallback below */ }
    await Promise.race([
      new Promise((r) => child.once('exit', r)),
      new Promise((r) => setTimeout(r, 5000)),
    ])
    if (child.exitCode === null) child.kill('SIGKILL')
    fs.rmSync(userDataDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
