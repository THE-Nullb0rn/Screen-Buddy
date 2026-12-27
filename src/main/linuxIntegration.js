'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')
const { execFile } = require('child_process')

const DESKTOP_COMMENT = 'Your desktop companion'
const MANAGED_MARKER = 'X-Screen-Buddy-Managed=true'

function resolvePackagedIconPath(appObj) {
  const candidates = []
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'build', 'icons', '512x512.png'))
    candidates.push(path.join(process.resourcesPath, 'build', 'icon.png'))
  }
  if (appObj && typeof appObj.getAppPath === 'function') {
    const appPath = appObj.getAppPath()
    candidates.push(path.join(appPath, 'build', 'icons', '512x512.png'))
    candidates.push(path.join(appPath, 'build', 'icon.png'))
  }
  candidates.push(path.join(__dirname, '..', 'build', 'icons', '512x512.png'))
  candidates.push(path.join(__dirname, '..', 'build', 'icon.png'))

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate
      }
    } catch (_) {
      /* ignore */
    }
  }
  return null
}

function buildDesktopEntry(appimagePath) {
  const escaped = String(appimagePath).replace(/"/g, '\\"')
  return `[Desktop Entry]
Type=Application
Name=Screen Buddy
Comment=${DESKTOP_COMMENT}
Exec="${escaped}"
Icon=screen-buddy
Terminal=false
Categories=Utility;
StartupWMClass=screen-buddy
${MANAGED_MARKER}
`
}

function extractExecTarget(existingContent) {
  const lines = String(existingContent).split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('Exec=')) {
      let val = trimmed.slice('Exec='.length).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      return val.replace(/\\"/g, '"')
    }
  }
  return null
}

function shouldOverwriteDesktopFile(existingContent, appimagePath) {
  const lines = String(existingContent).split(/\r?\n/)
  if (lines.some((line) => line.trim() === MANAGED_MARKER)) {
    return true
  }
  const execTarget = extractExecTarget(existingContent)
  if (execTarget && execTarget === appimagePath) {
    return true
  }
  return false
}

function runBestEffort(execFileFn, cmd, args) {
  try {
    execFileFn(cmd, args, () => {
      /* best-effort cache refresh; ignore failures */
    })
  } catch (_) {
    /* ignore */
  }
}

function ensureLinuxDesktopIntegration(options = {}) {
  const platform = options.platform ?? process.platform
  const appimage = options.appimage ?? process.env.APPIMAGE
  if (platform !== 'linux' || !appimage) {
    return { ran: false, reason: 'not-linux-appimage', iconChanged: false, desktopChanged: false }
  }

  const logger = options.logger ?? console
  const homeDir = options.homeDir ?? os.homedir()
  const execFileFn = options.execFileFn ?? execFile

  let iconChanged = false
  let desktopChanged = false

  try {
    let appObj = options.app
    if (!appObj && !options.sourceIconPath) {
      try {
        appObj = require('electron').app
      } catch (_) {
        appObj = null
      }
    }

    const hicolorDir = path.join(homeDir, '.local', 'share', 'icons', 'hicolor')
    const iconDest = path.join(hicolorDir, '512x512', 'apps', 'screen-buddy.png')
    const applicationsDir = path.join(homeDir, '.local', 'share', 'applications')
    const desktopDest = path.join(applicationsDir, 'screen-buddy.desktop')

    const sourceIconPath = options.sourceIconPath ?? resolvePackagedIconPath(appObj)
    if (sourceIconPath && fs.existsSync(sourceIconPath)) {
      const sourceBytes = fs.readFileSync(sourceIconPath)
      let sameIcon = false
      if (fs.existsSync(iconDest)) {
        try {
          const existingBytes = fs.readFileSync(iconDest)
          sameIcon = Buffer.compare(existingBytes, sourceBytes) === 0
        } catch (_) {
          sameIcon = false
        }
      }
      if (!sameIcon) {
        fs.mkdirSync(path.dirname(iconDest), { recursive: true })
        fs.writeFileSync(iconDest, sourceBytes)
        iconChanged = true
        logger.log(`[integration] Installed icon to ${iconDest}`)
      }
    } else {
      logger.warn('[integration] Packaged app icon not found; skipping icon install')
    }

    const desiredDesktop = buildDesktopEntry(appimage)
    if (fs.existsSync(desktopDest)) {
      const existingDesktop = fs.readFileSync(desktopDest, 'utf8')
      if (!shouldOverwriteDesktopFile(existingDesktop, appimage)) {
        logger.log(`[integration] Leaving existing unmanaged desktop entry untouched: ${desktopDest}`)
      } else if (existingDesktop !== desiredDesktop) {
        fs.writeFileSync(desktopDest, desiredDesktop, 'utf8')
        desktopChanged = true
        logger.log(`[integration] Updated desktop entry at ${desktopDest}`)
      }
    } else {
      fs.mkdirSync(applicationsDir, { recursive: true })
      fs.writeFileSync(desktopDest, desiredDesktop, 'utf8')
      desktopChanged = true
      logger.log(`[integration] Created desktop entry at ${desktopDest}`)
    }

    if (iconChanged) {
      runBestEffort(execFileFn, 'gtk-update-icon-cache', ['-f', '-t', hicolorDir])
    }
    if (desktopChanged) {
      runBestEffort(execFileFn, 'update-desktop-database', [applicationsDir])
    }

    return { ran: true, iconChanged, desktopChanged }
  } catch (err) {
    logger.warn(`[integration] Desktop integration error: ${err?.message || err}`)
    return { ran: true, iconChanged, desktopChanged, error: err?.message || String(err) }
  }
}

module.exports = {
  DESKTOP_COMMENT,
  MANAGED_MARKER,
  resolvePackagedIconPath,
  buildDesktopEntry,
  shouldOverwriteDesktopFile,
  ensureLinuxDesktopIntegration,
}
