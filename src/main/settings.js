/**
 * screen-buddy — Settings persistence module
 *
 * Stores settings as JSON in the Linux XDG config directory:
 *   ~/.config/screen-buddy/settings.json
 *
 * Deliberately avoids Electron's app.getPath('userData') which can vary,
 * in favour of the canonical XDG_CONFIG_HOME path expected on Fedora/Arch/etc.
 */

'use strict'

const fs = require('fs')
const path = require('path')
const os = require('os')

let SETTINGS_DIR
let SETTINGS_FILE

const userDataArg = process.argv.find((arg) => typeof arg === 'string' && arg.startsWith('--user-data-dir='))
const customUserDataDir = userDataArg
  ? userDataArg.slice('--user-data-dir='.length)
  : (process.env.SCREEN_BUDDY_USER_DATA_DIR || null)
if (customUserDataDir) {
  SETTINGS_DIR = customUserDataDir
  SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json')
} else if (process.platform === 'win32') {
  const { app } = require('electron')
  SETTINGS_DIR = app.getPath('userData')
  SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json')
} else {
  // ─── XDG config path ─────────────────────────────────────────────────────────
  // Honour XDG_CONFIG_HOME if set, fall back to ~/.config
  const XDG_CONFIG_HOME =
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')

  SETTINGS_DIR = path.join(XDG_CONFIG_HOME, 'screen-buddy')
  SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json')
}

const CLICK_ACTIONS = ['none', 'chat', 'settings']
const DRAG_BUTTONS = ['left', 'right', 'middle']

const ALLOWED_REMINDER_ICONS = [
  'Droplet',
  'Eye',
  'Footprints',
  'Bell',
  'Clock',
  'Sparkles',
  'Timer',
]

const BUILTIN_DEFAULT_INTERVALS = {
  water: 45,
  eyeRest: 20,
  movementBreak: 60,
}

const DEFAULT_REMINDERS_LIST = [
  {
    id: 'water',
    type: 'builtin',
    name: 'Drink water',
    icon: 'Droplet',
    message: 'Stay hydrated with a sip of water.',
    intervalMinutes: BUILTIN_DEFAULT_INTERVALS.water,
    enabled: true,
    order: 0,
  },
  {
    id: 'eyeRest',
    type: 'builtin',
    name: 'Rest your eyes',
    icon: 'Eye',
    message: '20-20-20 rule: look 20 feet away for 20 seconds.',
    intervalMinutes: BUILTIN_DEFAULT_INTERVALS.eyeRest,
    enabled: true,
    order: 1,
  },
  {
    id: 'movementBreak',
    type: 'builtin',
    name: 'Movement break',
    icon: 'Footprints',
    message: 'Stand up, stretch your muscles, and take a quick walk.',
    intervalMinutes: BUILTIN_DEFAULT_INTERVALS.movementBreak,
    enabled: true,
    order: 2,
  },
]

/**
 * Sanitize and normalize the remindersList array.
 * Ensures the 3 built-in reminders are present, caps custom reminders at 20,
 * clamps strings (name <= 40, message <= 120), intervals (1-1440 min),
 * strips HTML tags, and validates icons.
 *
 * @param {Array} list
 * @param {object} [fallbackRemindersObj]
 * @returns {Array} Sanitized remindersList
 */
function sanitizeRemindersList(list, fallbackRemindersObj) {
  if (!Array.isArray(list)) {
    return DEFAULT_REMINDERS_LIST.map((item, index) => ({
      ...item,
      order: index,
      enabled:
        fallbackRemindersObj && typeof fallbackRemindersObj[item.id] === 'boolean'
          ? fallbackRemindersObj[item.id]
          : item.enabled,
    }))
  }

  const builtinMap = new Map()
  for (const b of DEFAULT_REMINDERS_LIST) {
    builtinMap.set(b.id, { ...b })
  }

  const customItems = []
  let customCount = 0

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || '')
    if (builtinMap.has(id)) {
      const def = builtinMap.get(id)
      const rawName =
        typeof item.name === 'string'
          ? item.name.replace(/<[^>]*>?/gm, '').trim()
          : def.name
      const name = rawName.slice(0, 40) || def.name
      const rawMsg =
        typeof item.message === 'string'
          ? item.message.replace(/<[^>]*>?/gm, '').trim()
          : def.message
      const message = rawMsg.slice(0, 120) || def.message
      const icon = ALLOWED_REMINDER_ICONS.includes(item.icon) ? item.icon : def.icon
      let intervalMinutes = null
      if (item.intervalMinutes !== null && item.intervalMinutes !== undefined) {
        const num = Number(item.intervalMinutes)
        if (Number.isFinite(num)) {
          intervalMinutes = Math.min(1440, Math.max(1, Math.round(num)))
        }
      }
      const enabled =
        typeof item.enabled === 'boolean'
          ? item.enabled
          : fallbackRemindersObj && typeof fallbackRemindersObj[id] === 'boolean'
            ? fallbackRemindersObj[id]
            : def.enabled
      const order =
        typeof item.order === 'number' && Number.isFinite(item.order)
          ? Math.round(item.order)
          : def.order

      builtinMap.set(id, {
        id,
        type: 'builtin',
        name,
        icon,
        message,
        intervalMinutes,
        enabled,
        order,
      })
    } else if (customCount < 20) {
      customCount++
      const rawName =
        typeof item.name === 'string'
          ? item.name.replace(/<[^>]*>?/gm, '').trim()
          : 'Reminder'
      const name = rawName.slice(0, 40) || 'Reminder'
      const rawMsg =
        typeof item.message === 'string'
          ? item.message.replace(/<[^>]*>?/gm, '').trim()
          : ''
      const message = rawMsg.slice(0, 120)
      const icon = ALLOWED_REMINDER_ICONS.includes(item.icon) ? item.icon : 'Bell'
      let intervalMinutes = 30
      if (item.intervalMinutes !== null && item.intervalMinutes !== undefined) {
        const num = Number(item.intervalMinutes)
        if (Number.isFinite(num)) {
          intervalMinutes = Math.min(1440, Math.max(1, Math.round(num)))
        }
      }
      const enabled = typeof item.enabled === 'boolean' ? item.enabled : true
      const order =
        typeof item.order === 'number' && Number.isFinite(item.order)
          ? Math.round(item.order)
          : 10 + customCount
      customItems.push({
        id: id || `custom_${Date.now()}_${customCount}`,
        type: 'custom',
        name,
        icon,
        message,
        intervalMinutes,
        enabled,
        order,
      })
    }
  }

  const combined = [...builtinMap.values(), ...customItems]
  combined.sort((a, b) => a.order - b.order)
  return combined.map((item, index) => ({ ...item, order: index }))
}


// ─── Defaults ────────────────────────────────────────────────────────────────
/**
 * Default settings object.
 * These are merged with any saved values so new keys are always present.
 */
const DEFAULT_SETTINGS = {
  /** How often reminders fire, in minutes */
  intervalMinutes: 20,

  /** Last settled top-left position of the 350×350 mascot window. */
  mascotPosition: {
    x: 0,
    y: 0,
  },

  /** Write ~/.config/autostart/screen-buddy.desktop on login */
  autostart: false,

  /** Which reminder types are enabled */
  reminders: {
    water: true,
    eyeRest: true,
    movementBreak: true,
  },

  /** Full list of builtin and custom reminders */
  remindersList: DEFAULT_REMINDERS_LIST,

  /** Master toggle for reminders */
  remindersEnabled: true,

  /** Reminder notifications, sounds, and animations */
  reminderNotifications: true,
  reminderSound: true,
  reminderCatAnimation: true,

  /** Reminder advanced options */
  reminderSnoozeDuration: 5,
  reminderAutoSnoozeLimit: 3,
  reminderShowMissed: true,
  reminderBuiltinIntervalsMigrated: true,

  /** Whether Screen Buddy cards (reminders, hunger, music) are enabled */
  notificationsEnabled: true,

  /** Chat & AI settings */
  chatEnabled: true,
  geminiModel: 'gemini-3.5-flash-lite',
  geminiTemperature: 0.7,
  geminiMaxTokens: 1024,
  chatResponseLength: 'medium',
  chatTone: 'casual',
  chatUseEmojis: true,
  chatUseCatPersonality: true,
  chatThinkingIndicator: true,
  chatCatAnimations: true,
  chatAutoHide: true,
  chatInputTimeoutSec: 60,
  chatWindowTransparency: 85,
  chatBlurBackground: true,

  // ── General Sounds (Soon) ──
  soundEffects: false,
  soundVolume: 70,
  catVoiceSounds: false,

  /** Global typing activity detection */
  systemTypingDetection: false,

  /** Check for updates when Settings opens */
  autoCheckUpdates: true,

  // ── Appearance ──
  companion: 'cat',
  catStyle: 'black-cat',
  catSize: 100,
  catOpacity: 100,
  catAnimationSpeed: 'normal',

  // ── Behavior ──
  mouseReaction: false,
  eyeTracking: false,
  appFocusReaction: false,
  mediaReaction: false,
  clickToInteract: true,
  dragBehavior: true,
  dragButton: 'right',
  doubleClickAction: 'chat',
  rightDoubleClickAction: 'settings',
  catRemarks: true,
  dogFollowCursor: true,
  dogFollowFrequency: 'sometimes',
  dogZoomies: true,
  shortcutCallCat: process.platform === 'win32' ? 'Ctrl+Alt+Shift+C' : 'Ctrl+Alt+C',
  shortcutTogglePause: 'Ctrl+Alt+P',
  shortcutChat: process.platform === 'win32' ? 'Ctrl+Alt+C' : 'Ctrl+Super+C',
  hungerEnabled: false,
  hungerRate: 'normal',
  hungerNotify: true,
  hungerBehavior: 'search-food',
  hungerPauseSleeping: true,
  thirstEnabled: false,
  thirstRate: 'normal',
  thirstNotify: true,
  thirstBehavior: 'search-water',
  thirstPauseSleeping: true,
  needsMeowWhenIgnored: true,
  needsSwatWhenIgnored: false,
  moodEnabled: true,
  moodIndicator: 'hover',

  // ── Notifications ──
  notificationAnimations: true,
  notificationSounds: false,
  notificationAutoHide: true,
  notificationDuration: 5,
  notificationCardMusic: true,
  notificationCardUpdates: true,

  // ── Advanced ──
  animationFps: 60,
  reduceResourceUsage: false,
  pauseAnimationIdle: false,
  limitBackgroundCpu: false,
  delayStartup: false,
  showTrayIcon: true,
  developerMode: false,
  lastUpdateCheck: null,
  notifiedUpdateVersion: null,
  settingsWindowBounds: null,
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Load settings from disk, merging with defaults.
 * Creates the settings file with defaults if it doesn't exist.
 *
 * @returns {object} Resolved settings object
 */
function loadSettings() {
  try {
    // Ensure the config directory exists
    fs.mkdirSync(SETTINGS_DIR, { recursive: true })

    if (!fs.existsSync(SETTINGS_FILE)) {
      // First run: write defaults to disk
      saveSettings(DEFAULT_SETTINGS)
      console.log('[settings] Created default settings at', SETTINGS_FILE)
      return { ...DEFAULT_SETTINGS }
    }

    const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8')
    const saved = JSON.parse(raw)

    let needsSave = false

    // Remove legacy notification daemon keys and persisted pause/stayPut flags
    if (saved && typeof saved === 'object') {
      if ('notificationMode' in saved) {
        delete saved.notificationMode
        needsSave = true
      }
      if ('notificationAppBlocklist' in saved) {
        delete saved.notificationAppBlocklist
        needsSave = true
      }
      if ('allowCustomCss' in saved) {
        delete saved.allowCustomCss
        needsSave = true
      }
      if ('paused' in saved) {
        delete saved.paused
        needsSave = true
      }
      if ('stayPut' in saved) {
        delete saved.stayPut
        needsSave = true
      }
      if ('reminderGroupSimilar' in saved) {
        delete saved.reminderGroupSimilar
        needsSave = true
      }
    }

    // Backwards compatibility migration: merge old 'posture' and 'stretch' into 'movementBreak'
    if (saved.reminders) {
      if (saved.reminders.movementBreak === undefined) {
        const hadPostureOrStretch =
          saved.reminders.stretch === true || saved.reminders.posture === true
        saved.reminders.movementBreak =
          hadPostureOrStretch ||
          (saved.reminders.stretch === undefined && saved.reminders.posture === undefined)
      }
      delete saved.reminders.posture
      delete saved.reminders.stretch
    }

    // Migration for remindersList: ensure builtins exist, sync with saved.reminders, limit custom to 20
    if (saved && typeof saved === 'object') {
      const hadRemindersList = Array.isArray(saved.remindersList)
      const globalInterval = typeof saved.intervalMinutes === 'number'
        ? saved.intervalMinutes
        : DEFAULT_SETTINGS.intervalMinutes
      saved.remindersList = sanitizeRemindersList(saved.remindersList, saved.reminders)
      if (!hadRemindersList && globalInterval !== 20) {
        // Legacy config without remindersList but with a user-customized global interval:
        // keep built-ins following the custom global interval.
        saved.remindersList = saved.remindersList.map((item) => (
          item.type === 'builtin' ? { ...item, intervalMinutes: null } : item
        ))
      }
      if (saved.reminderBuiltinIntervalsMigrated !== true) {
        if (globalInterval === 20) {
          saved.remindersList = saved.remindersList.map((item) => {
            if (
              item.type === 'builtin' &&
              (item.intervalMinutes === null || item.intervalMinutes === undefined) &&
              BUILTIN_DEFAULT_INTERVALS[item.id] !== undefined
            ) {
              return { ...item, intervalMinutes: BUILTIN_DEFAULT_INTERVALS[item.id] }
            }
            return item
          })
        }
        saved.reminderBuiltinIntervalsMigrated = true
        needsSave = true
      }
      if (!saved.reminders) {
        saved.reminders = {}
      }
      for (const item of saved.remindersList) {
        if (item.type === 'builtin') {
          saved.reminders[item.id] = item.enabled
        }
      }
      if (!hadRemindersList) {
        needsSave = true
      }
    }

    // Migration for simplified interaction actions & swapped Windows default hotkeys
    if (saved && typeof saved === 'object') {
      if ('rightClickAction' in saved) {
        delete saved.rightClickAction
        needsSave = true
      }
      if ('leftClickAction' in saved) {
        delete saved.leftClickAction
        needsSave = true
      }
      if ('shortcutSettings' in saved) {
        delete saved.shortcutSettings
        needsSave = true
      }
      if (saved.doubleClickAction !== undefined && !CLICK_ACTIONS.includes(saved.doubleClickAction)) {
        saved.doubleClickAction = 'chat'
        needsSave = true
      }
      if (saved.rightDoubleClickAction !== undefined && !CLICK_ACTIONS.includes(saved.rightDoubleClickAction)) {
        saved.rightDoubleClickAction = 'settings'
        needsSave = true
      }
      if (
        process.platform === 'win32' &&
        saved.shortcutCallCat === 'Ctrl+Alt+C' &&
        saved.shortcutChat === 'Ctrl+Alt+Shift+C'
      ) {
        saved.shortcutCallCat = 'Ctrl+Alt+Shift+C'
        saved.shortcutChat = 'Ctrl+Alt+C'
        needsSave = true
      }
      if (saved.dragButton !== undefined && !DRAG_BUTTONS.includes(saved.dragButton)) {
        delete saved.dragButton
        needsSave = true
      }
      if (saved.hungerBehavior !== undefined && !['search-food', 'sit'].includes(saved.hungerBehavior)) {
        if (saved.hungerBehavior === 'sad') {
          saved.hungerBehavior = 'search-food'
        } else {
          delete saved.hungerBehavior
        }
        needsSave = true
      }
      if (saved.moodIndicator !== undefined && !['always', 'hover', 'off'].includes(saved.moodIndicator)) {
        delete saved.moodIndicator
        needsSave = true
      }
      if (saved.moodEnabled !== undefined && typeof saved.moodEnabled !== 'boolean') {
        delete saved.moodEnabled
        needsSave = true
      }
      if (saved.startMinimized !== undefined) {
        delete saved.startMinimized
        needsSave = true
      }
      if (saved.minimizeToTray !== undefined) {
        delete saved.minimizeToTray
        needsSave = true
      }
      if (saved.notificationCardReminders !== undefined) {
        if (saved.reminderNotifications === undefined) {
          saved.reminderNotifications = Boolean(saved.notificationCardReminders)
        }
        delete saved.notificationCardReminders
        needsSave = true
      }
      if (saved.notificationCardHunger !== undefined) {
        if (saved.hungerNotify === undefined) {
          saved.hungerNotify = Boolean(saved.notificationCardHunger)
        }
        delete saved.notificationCardHunger
        needsSave = true
      }
      if (saved.notificationCardChat !== undefined) {
        delete saved.notificationCardChat
        needsSave = true
      }
      if (saved.notificationPosition !== undefined) {
        delete saved.notificationPosition
        needsSave = true
      }
      if (saved.companion === undefined || !['cat', 'dog'].includes(saved.companion)) {
        saved.companion = 'cat'
        needsSave = true
      }
      if (saved.dogFollowFrequency === undefined || !['often', 'sometimes', 'rarely'].includes(saved.dogFollowFrequency)) {
        saved.dogFollowFrequency = 'sometimes'
        needsSave = true
      }
      if (saved.developerMode) {
        process.env.SCREEN_BUDDY_DEBUG = '1'
      }
    }

    // Deep merge: saved values override defaults, but new default keys are added
    const merged = deepMerge(DEFAULT_SETTINGS, saved)
    if (needsSave) {
      saveSettings(merged)
      console.log('[settings] Migrated legacy settings')
    }
    console.log('[settings] Loaded from', SETTINGS_FILE)
    return merged
  } catch (err) {
    console.error('[settings] Failed to load settings, using defaults:', err)
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * Persist the given settings object to disk.
 *
 * @param {object} settings — The full settings object to write
 */
function saveSettings(settings) {
  try {
    fs.mkdirSync(SETTINGS_DIR, { recursive: true })
    const toSave = { ...settings }
    delete toSave.paused
    delete toSave.stayPut
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(toSave, null, 2), 'utf-8')
  } catch (err) {
    console.error('[settings] Failed to save settings:', err)
  }
}

/**
 * Return a copy of the settings object safe to send to any renderer process.
 * Strips the raw Gemini API key and exposes only a boolean `hasGeminiKey`.
 *
 * @param {object} s
 * @returns {object}
 */
function safeSettingsForRenderer(s) {
  if (!s || typeof s !== 'object') return s
  const { geminiApiKey, ...safe } = s
  return {
    ...safe,
    hasGeminiKey: Boolean(typeof geminiApiKey === 'string' && geminiApiKey.trim()),
  }
}

/**
 * Return the absolute path to the settings file (for display in the UI).
 *
 * @returns {string}
 */
function getSettingsPath() {
  return SETTINGS_FILE
}

function debugLog(key, reason) {
  if (process.env.SCREEN_BUDDY_DEBUG === '1') {
    console.debug(`[settings] Dropping invalid setting for "${key}": ${reason}`)
  }
}

/**
 * Validate and sanitize a settings update patch.
 * Keys not in the defined validation list pass through unchanged.
 * Drops invalid values silently (debug-log only when SCREEN_BUDDY_DEBUG=1).
 * Never throws and never logs the value of geminiApiKey.
 *
 * @param {object} patch
 * @returns {object} Sanitized copy of patch
 */
function validateSettingsUpdate(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return {}
  }

  const sanitized = {}

  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'intervalMinutes': {
        if (typeof value === 'number' && Number.isFinite(value)) {
          const clamped = Math.min(120, Math.max(1, Math.round(value)))
          sanitized.intervalMinutes = clamped
        } else {
          debugLog('intervalMinutes', 'must be a finite number')
        }
        break
      }

      case 'paused':
      case 'stayPut': {
        break
      }

      case 'autostart':
      case 'notificationsEnabled':
      case 'systemTypingDetection':
      case 'autoCheckUpdates':
      case 'mouseReaction':
      case 'eyeTracking':
      case 'appFocusReaction':
      case 'mediaReaction':
      case 'clickToInteract':
      case 'dragBehavior':
      case 'catRemarks':
      case 'dogFollowCursor':
      case 'dogZoomies':
      case 'hungerEnabled':
      case 'hungerNotify':
      case 'hungerPauseSleeping':
      case 'thirstEnabled':
      case 'thirstNotify':
      case 'thirstPauseSleeping':
      case 'needsMeowWhenIgnored':
      case 'needsSwatWhenIgnored':
      case 'moodEnabled':
      case 'notificationAnimations':
      case 'notificationSounds':
      case 'notificationAutoHide':
      case 'notificationCardMusic':
      case 'notificationCardUpdates':
      case 'remindersEnabled':
      case 'reminderNotifications':
      case 'reminderSound':
      case 'reminderCatAnimation':
      case 'reminderShowMissed':
      case 'reminderBuiltinIntervalsMigrated':
      case 'reduceResourceUsage':
      case 'pauseAnimationIdle':
      case 'limitBackgroundCpu':
      case 'delayStartup':
      case 'showTrayIcon':
      case 'developerMode':
      case 'chatEnabled':
      case 'chatUseEmojis':
      case 'chatUseCatPersonality':
      case 'chatThinkingIndicator':
      case 'chatCatAnimations':
      case 'chatAutoHide':
      case 'chatBlurBackground':
      case 'soundEffects':
      case 'catVoiceSounds': {
        if (typeof value === 'boolean') {
          sanitized[key] = value
        } else {
          debugLog(key, 'must be a boolean')
        }
        break
      }

      case 'notificationCardReminders': {
        if (typeof value === 'boolean') {
          sanitized.reminderNotifications = value
        } else {
          debugLog(key, 'must be a boolean')
        }
        break
      }

      case 'notificationCardHunger': {
        if (typeof value === 'boolean') {
          sanitized.hungerNotify = value
        } else {
          debugLog(key, 'must be a boolean')
        }
        break
      }

      case 'startMinimized':
      case 'minimizeToTray':
      case 'notificationCardChat':
      case 'notificationPosition':
      case 'notificationMode':
      case 'notificationAppBlocklist':
      case 'reminderGroupSimilar':
      case 'allowCustomCss': {
        // Dropped / ignored
        break
      }

      case 'reminders': {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const cleanedReminders = {}
          for (const rKey of ['water', 'eyeRest', 'movementBreak']) {
            if (typeof value[rKey] === 'boolean') {
              cleanedReminders[rKey] = value[rKey]
            }
          }
          sanitized.reminders = cleanedReminders
        } else {
          debugLog('reminders', 'must be an object')
        }
        break
      }

      case 'remindersList': {
        if (Array.isArray(value)) {
          const sanitizedList = sanitizeRemindersList(value)
          sanitized.remindersList = sanitizedList
          const syncedReminders = {}
          for (const item of sanitizedList) {
            if (item.type === 'builtin') {
              syncedReminders[item.id] = item.enabled
            }
          }
          sanitized.reminders = syncedReminders
        } else {
          debugLog('remindersList', 'must be an array')
        }
        break
      }

      case 'geminiModel': {
        if (typeof value === 'string') {
          const trimmed = value.trim()
          if (trimmed.length > 0 && trimmed.length <= 80 && /^[A-Za-z0-9._-]+$/.test(trimmed)) {
            sanitized.geminiModel = trimmed
          } else {
            debugLog('geminiModel', 'must be non-empty, max 80 chars, matching [A-Za-z0-9._-]')
          }
        } else {
          debugLog('geminiModel', 'must be a string')
        }
        break
      }

      case 'geminiApiKey': {
        if (typeof value === 'string') {
          const trimmed = value.trim()
          if (trimmed.length <= 300) {
            sanitized.geminiApiKey = trimmed
          } else {
            debugLog('geminiApiKey', 'exceeds max 300 chars')
          }
        } else {
          debugLog('geminiApiKey', 'must be a string')
        }
        break
      }

      case 'geminiTemperature': {
        const num = Number(value)
        if (Number.isFinite(num) && num >= 0 && num <= 2) {
          sanitized.geminiTemperature = Math.round(num * 10) / 10
        } else {
          debugLog('geminiTemperature', 'must be a number between 0.0 and 2.0')
        }
        break
      }

      case 'geminiMaxTokens': {
        const num = Number(value)
        if (Number.isFinite(num) && num >= 64 && num <= 8192) {
          sanitized.geminiMaxTokens = Math.round(num)
        } else {
          debugLog('geminiMaxTokens', 'must be an integer between 64 and 8192')
        }
        break
      }

      case 'chatResponseLength': {
        if (['short', 'medium', 'detailed'].includes(value)) {
          sanitized.chatResponseLength = value
        } else {
          debugLog('chatResponseLength', 'must be short, medium, or detailed')
        }
        break
      }

      case 'chatTone': {
        if (['casual', 'friendly', 'formal'].includes(value)) {
          sanitized.chatTone = value
        } else {
          debugLog('chatTone', 'must be casual, friendly, or formal')
        }
        break
      }

      case 'chatWindowTransparency': {
        const num = Number(value)
        if (Number.isFinite(num) && num >= 40 && num <= 100) {
          sanitized.chatWindowTransparency = Math.round(num)
        } else {
          debugLog('chatWindowTransparency', 'must be a number between 40 and 100')
        }
        break
      }

      case 'chatInputTimeoutSec': {
        const num = Number(value)
        if (Number.isFinite(num)) {
          sanitized.chatInputTimeoutSec = Math.min(180, Math.max(15, Math.round(num)))
        } else {
          debugLog('chatInputTimeoutSec', 'must be a number between 15 and 180')
        }
        break
      }

      case 'soundVolume': {
        const num = Number(value)
        if (Number.isFinite(num) && num >= 0 && num <= 100) {
          sanitized.soundVolume = Math.round(num)
        } else {
          debugLog('soundVolume', 'must be a number between 0 and 100')
        }
        break
      }

      case 'companion': {
        if (typeof value === 'string' && ['cat', 'dog'].includes(value)) {
          sanitized.companion = value
        } else {
          debugLog('companion', 'must be cat or dog')
        }
        break
      }

      case 'dogFollowFrequency': {
        if (typeof value === 'string' && ['often', 'sometimes', 'rarely'].includes(value)) {
          sanitized.dogFollowFrequency = value
        } else {
          debugLog('dogFollowFrequency', 'must be often, sometimes, or rarely')
        }
        break
      }

      case 'catStyle': {
        if (typeof value === 'string' && ['black-cat', 'shih-tzu'].includes(value)) {
          sanitized.catStyle = value
        } else {
          debugLog('catStyle', 'invalid cat style')
        }
        break
      }

      case 'shortcutCallCat':
      case 'shortcutTogglePause':
      case 'shortcutChat': {
        if (typeof value === 'string' && value.trim() && value.trim().length <= 64) {
          sanitized[key] = value.trim()
        } else {
          debugLog(key, 'must be a non-empty string (max 64 chars)')
        }
        break
      }

      case 'shortcutSettings':
      case 'leftClickAction':
      case 'rightClickAction': {
        break
      }

      case 'catSize': {
        if (typeof value === 'number' && Number.isFinite(value)) {
          sanitized.catSize = Math.min(150, Math.max(50, Math.round(value)))
        } else {
          debugLog('catSize', 'must be a number between 50 and 150')
        }
        break
      }

      case 'catOpacity': {
        if (typeof value === 'number' && Number.isFinite(value)) {
          sanitized.catOpacity = Math.min(100, Math.max(20, Math.round(value)))
        } else {
          debugLog('catOpacity', 'must be a number between 20 and 100')
        }
        break
      }

      case 'catAnimationSpeed': {
        if (typeof value === 'string' && ['slow', 'normal', 'fast'].includes(value)) {
          sanitized.catAnimationSpeed = value
        } else {
          debugLog('catAnimationSpeed', 'must be slow, normal, or fast')
        }
        break
      }

      case 'dragButton': {
        if (typeof value === 'string' && DRAG_BUTTONS.includes(value)) {
          sanitized.dragButton = value
        } else {
          debugLog('dragButton', 'must be left, right, or middle')
        }
        break
      }

      case 'doubleClickAction':
      case 'rightDoubleClickAction': {
        if (typeof value === 'string' && CLICK_ACTIONS.includes(value)) {
          sanitized[key] = value
        } else {
          debugLog(key, 'invalid click action')
        }
        break
      }

      case 'hungerRate':
      case 'thirstRate': {
        if (typeof value === 'string' && ['slow', 'normal', 'fast'].includes(value)) {
          sanitized[key] = value
        } else {
          debugLog(key, 'must be slow, normal, or fast')
        }
        break
      }

      case 'hungerBehavior': {
        if (typeof value === 'string' && ['search-food', 'sit'].includes(value)) {
          sanitized.hungerBehavior = value
        } else if (value === 'sad') {
          sanitized.hungerBehavior = 'search-food'
        } else {
          debugLog('hungerBehavior', 'invalid hunger behavior')
        }
        break
      }

      case 'thirstBehavior': {
        if (typeof value === 'string' && ['search-water', 'sit'].includes(value)) {
          sanitized.thirstBehavior = value
        } else {
          debugLog('thirstBehavior', 'invalid thirst behavior')
        }
        break
      }

      case 'moodIndicator': {
        if (typeof value === 'string' && ['always', 'hover', 'off'].includes(value)) {
          sanitized.moodIndicator = value
        } else {
          debugLog('moodIndicator', 'must be always, hover, or off')
        }
        break
      }

      case 'notificationDuration': {
        if (typeof value === 'number' && Number.isFinite(value)) {
          sanitized.notificationDuration = Math.min(30, Math.max(2, Math.round(value)))
        } else {
          debugLog('notificationDuration', 'must be a number between 2 and 30')
        }
        break
      }

      case 'reminderSnoozeDuration': {
        const num = Number(value)
        if ([5, 10, 15].includes(num)) {
          sanitized.reminderSnoozeDuration = num
        } else {
          debugLog('reminderSnoozeDuration', 'must be 5, 10, or 15')
        }
        break
      }

      case 'reminderAutoSnoozeLimit': {
        const num = Number(value)
        if ([1, 2, 3, 5].includes(num)) {
          sanitized.reminderAutoSnoozeLimit = num
        } else {
          debugLog('reminderAutoSnoozeLimit', 'must be 1, 2, 3, or 5')
        }
        break
      }

      case 'animationFps': {
        if (value === 30 || value === 60) {
          sanitized.animationFps = value
        } else {
          debugLog('animationFps', 'must be 30 or 60')
        }
        break
      }

      case 'lastUpdateCheck': {
        if (value === null || (typeof value === 'number' && Number.isFinite(value))) {
          sanitized.lastUpdateCheck = value
        } else {
          debugLog('lastUpdateCheck', 'must be a timestamp or null')
        }
        break
      }

      case 'notifiedUpdateVersion': {
        if (value === null || typeof value === 'string') {
          sanitized.notifiedUpdateVersion = value
        } else {
          debugLog('notifiedUpdateVersion', 'must be a string or null')
        }
        break
      }

      case 'mascotPosition': {
        if (
          value &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          typeof value.x === 'number' &&
          Number.isFinite(value.x) &&
          typeof value.y === 'number' &&
          Number.isFinite(value.y)
        ) {
          sanitized.mascotPosition = { x: value.x, y: value.y }
        } else {
          debugLog('mascotPosition', 'must be an object with finite numeric x and y')
        }
        break
      }

      case 'settingsWindowBounds': {
        if (value === null) {
          sanitized.settingsWindowBounds = null
        } else if (
          value &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          typeof value.width === 'number' &&
          Number.isFinite(value.width) &&
          typeof value.height === 'number' &&
          Number.isFinite(value.height)
        ) {
          const nextBounds = {
            width: Math.round(value.width),
            height: Math.round(value.height),
            maximized: Boolean(value.maximized),
          }
          if (typeof value.x === 'number' && Number.isFinite(value.x)) nextBounds.x = Math.round(value.x)
          if (typeof value.y === 'number' && Number.isFinite(value.y)) nextBounds.y = Math.round(value.y)
          sanitized.settingsWindowBounds = nextBounds
        } else {
          debugLog('settingsWindowBounds', 'must be null or { width, height, x?, y?, maximized? }')
        }
        break
      }

      default: {
        sanitized[key] = value
        break
      }
    }
  }

  return sanitized
}

/**
 * Determine the effective notification mode.
 * Screen Buddy no longer acts as an OS notification daemon on any platform.
 *
 * @returns {'system'}
 */
function getEffectiveNotificationMode() {
  return 'system'
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Shallow-recursive merge: for each key in `defaults`, if `override` has
 * the same key and both values are plain objects, recurse; otherwise use
 * the override value.  New keys from `defaults` not present in `override`
 * are preserved.
 *
 * @param {object} defaults
 * @param {object} override
 * @returns {object}
 */
function deepMerge(defaults, override) {
  const result = { ...defaults }
  for (const key of Object.keys(override)) {
    if (
      typeof override[key] === 'object' &&
      override[key] !== null &&
      !Array.isArray(override[key]) &&
      typeof defaults[key] === 'object' &&
      defaults[key] !== null
    ) {
      result[key] = deepMerge(defaults[key], override[key])
    } else {
      result[key] = override[key]
    }
  }
  return result
}

module.exports = {
  ALLOWED_REMINDER_ICONS,
  BUILTIN_DEFAULT_INTERVALS,
  DEFAULT_REMINDERS_LIST,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  safeSettingsForRenderer,
  getSettingsPath,
  validateSettingsUpdate,
  getEffectiveNotificationMode,
}
