'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  DESKTOP_COMMENT,
  MANAGED_MARKER,
  buildDesktopEntry,
  shouldOverwriteDesktopFile,
  ensureLinuxDesktopIntegration,
} = require('../src/main/linuxIntegration')

function withTempHome(fn) {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-linux-int-'))
  const sourceIcon = path.join(tempHome, 'src-icon.png')
  fs.writeFileSync(sourceIcon, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
  try {
    return fn(tempHome, sourceIcon)
  } finally {
    fs.rmSync(tempHome, { recursive: true, force: true })
  }
}

test('skips when not linux or APPIMAGE is not set', () => {
  withTempHome((tempHome, sourceIcon) => {
    const resWin = ensureLinuxDesktopIntegration({
      platform: 'win32',
      appimage: '/tmp/Screen-Buddy.AppImage',
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
    })
    assert.equal(resWin.ran, false)

    const resDev = ensureLinuxDesktopIntegration({
      platform: 'linux',
      appimage: '',
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
    })
    assert.equal(resDev.ran, false)
    assert.equal(fs.existsSync(path.join(tempHome, '.local')), false)
  })
})

test('installs icon and desktop file on first AppImage run, then skips on second run', () => {
  withTempHome((tempHome, sourceIcon) => {
    const cmds = []
    const appimage = '/home/user/.local/bin/Screen-Buddy-x86_64.AppImage'
    const execFileFn = (cmd, args, cb) => {
      cmds.push([cmd, args])
      if (cb) cb(null)
    }
    const logs = []
    const logger = { log: (m) => logs.push(m), warn: (m) => logs.push(m) }

    const first = ensureLinuxDesktopIntegration({
      platform: 'linux',
      appimage,
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
      execFileFn,
      logger,
    })
    assert.equal(first.ran, true)
    assert.equal(first.iconChanged, true)
    assert.equal(first.desktopChanged, true)

    const iconDest = path.join(tempHome, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', 'screen-buddy.png')
    const desktopDest = path.join(tempHome, '.local', 'share', 'applications', 'screen-buddy.desktop')
    assert.equal(Buffer.compare(fs.readFileSync(iconDest), fs.readFileSync(sourceIcon)), 0)

    const desktopText = fs.readFileSync(desktopDest, 'utf8')
    assert.match(desktopText, /^Type=Application$/m)
    assert.match(desktopText, /^Name=Screen Buddy$/m)
    assert.match(desktopText, new RegExp(`^Comment=${DESKTOP_COMMENT}$`, 'm'))
    assert.match(desktopText, /^Exec="\/home\/user\/\.local\/bin\/Screen-Buddy-x86_64\.AppImage"$/m)
    assert.match(desktopText, /^Icon=screen-buddy$/m)
    assert.match(desktopText, /^Terminal=false$/m)
    assert.match(desktopText, /^Categories=Utility;$/m)
    assert.match(desktopText, /^StartupWMClass=screen-buddy$/m)
    assert.match(desktopText, new RegExp(`^${MANAGED_MARKER}$`, 'm'))
    assert.equal(cmds.length, 2)
    assert.equal(cmds[0][0], 'gtk-update-icon-cache')
    assert.equal(cmds[1][0], 'update-desktop-database')

    // Second run: byte-identical icon & desktop entry -> no changes, no refresh commands
    cmds.length = 0
    const second = ensureLinuxDesktopIntegration({
      platform: 'linux',
      appimage,
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
      execFileFn,
      logger,
    })
    assert.equal(second.ran, true)
    assert.equal(second.iconChanged, false)
    assert.equal(second.desktopChanged, false)
    assert.equal(cmds.length, 0)
  })
})

test('desktop file overwrite rules respect managed marker and matching Exec path', () => {
  const appimage = '/home/user/.local/bin/Screen-Buddy-x86_64.AppImage'
  assert.equal(
    shouldOverwriteDesktopFile('[Desktop Entry]\nExec=/other/AppImage\n', appimage),
    false
  )
  assert.equal(
    shouldOverwriteDesktopFile(`[Desktop Entry]\nExec=${appimage}\n`, appimage),
    true
  )
  assert.equal(
    shouldOverwriteDesktopFile(`[Desktop Entry]\nExec=/old/AppImage\n${MANAGED_MARKER}\n`, appimage),
    true
  )

  withTempHome((tempHome, sourceIcon) => {
    const applicationsDir = path.join(tempHome, '.local', 'share', 'applications')
    const desktopDest = path.join(applicationsDir, 'screen-buddy.desktop')
    fs.mkdirSync(applicationsDir, { recursive: true })
    const customEntry = '[Desktop Entry]\nName=Custom\nExec=/usr/bin/custom-buddy\n'
    fs.writeFileSync(desktopDest, customEntry, 'utf8')

    const logs = []
    const res = ensureLinuxDesktopIntegration({
      platform: 'linux',
      appimage,
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
      execFileFn: () => {},
      logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    })
    assert.equal(res.desktopChanged, false)
    assert.equal(fs.readFileSync(desktopDest, 'utf8'), customEntry)
    assert.ok(logs.some((l) => l.includes('[integration]')))

    // Now test matching Exec without managed marker -> gets upgraded
    fs.writeFileSync(desktopDest, `[Desktop Entry]\nExec=${appimage}\n`, 'utf8')
    const resUpgrade = ensureLinuxDesktopIntegration({
      platform: 'linux',
      appimage,
      homeDir: tempHome,
      sourceIconPath: sourceIcon,
      execFileFn: () => {},
      logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    })
    assert.equal(resUpgrade.desktopChanged, true)
    assert.equal(fs.readFileSync(desktopDest, 'utf8'), buildDesktopEntry(appimage))
  })
})
