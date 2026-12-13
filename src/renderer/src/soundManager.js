/**
 * Sound Manager for Screen Buddy companion.
 *
 * Loads sound files from assets/sounds/ via import.meta.glob.
 * If a sound file is missing or audio playback fails, execution fails silently
 * without errors, console warnings, or retries.
 */

import { evaluateSoundPermission } from './priorityRules.js'
import { getCompanion } from './companions/index.js'

const soundModules = import.meta.glob('./assets/sounds/*.{ogg,mp3,wav}', {
  eager: true,
  import: 'default',
})

const CAT_VOICE_CLIPS = new Set(['meow', 'meow_happy', 'meow_hungry', 'purr', 'bark'])

let currentVoiceAudio = null
let lastVoiceTime = 0
const activeAudios = new Set()

export function stopActiveSounds() {
  for (const audio of Array.from(activeAudios)) {
    try {
      audio.pause()
      audio.currentTime = 0
      audio.src = ''
    } catch (_err) {
      /* ignore */
    }
    activeAudios.delete(audio)
  }
  currentVoiceAudio = null
}

function resolveSoundUrl(clipName, companionId = 'cat') {
  const companion = getCompanion(companionId)
  const voiceClip = companion.voiceSound || 'meow'

  if (companion.id === 'dog') {
    const targetClip = clipName === 'munch' ? 'munch' : voiceClip
    for (const [path, url] of Object.entries(soundModules)) {
      const filename = path.split('/').pop().replace(/\.[^/.]+$/, '')
      if (filename === targetClip) {
        return url
      }
    }
    // Never fall back to meow for the dog; stay silent if bark.wav is missing.
    return null
  }

  for (const [path, url] of Object.entries(soundModules)) {
    const filename = path.split('/').pop().replace(/\.[^/.]+$/, '')
    if (filename === clipName) {
      return url
    }
  }

  // Fallback to 'meow' for all sounds except 'munch'
  if (clipName !== 'munch') {
    for (const [path, url] of Object.entries(soundModules)) {
      const filename = path.split('/').pop().replace(/\.[^/.]+$/, '')
      if (filename === voiceClip) {
        return url
      }
    }
  }

  return null
}

export function playSound(
  clipName,
  {
    settings,
    paused = false,
    isAsleep = false,
    isQuitting = false,
    isDragging = false,
    isDropFalling = false,
    isStayPut = false,
    chatOpen = false,
    reason = '',
    isOverride = false,
    cooldownMs = null,
    nowMs = Date.now(),
  } = {}
) {
  const isDebug =
    Boolean(settings?.developerMode) ||
    (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))

  const gate = evaluateSoundPermission({
    isQuitting,
    isHidden: Boolean(paused),
    isDragging,
    isDropFalling,
    isStayPut,
    isAsleep,
    chatOpen,
    clip: clipName,
    reason,
    soundEffects: Boolean(settings?.soundEffects),
    catVoiceSounds: Boolean(settings?.catVoiceSounds),
    reminderSound: settings?.reminderSound !== false,
    notificationSounds: Boolean(settings?.notificationSounds),
    needsMeowWhenIgnored: settings?.needsMeowWhenIgnored !== false,
    isOverride,
  })

  if (isDebug) {
    console.log(
      `[sound] clip=${clipName} reason=${reason || '-'} paused=${Boolean(paused)} isAsleep=${Boolean(isAsleep)} soundEffects=${settings?.soundEffects} soundVolume=${settings?.soundVolume} result=${gate.allowed ? 'PLAYED' : 'BLOCKED:' + gate.blockReason}`
    )
  }

  if (!gate.allowed) return false

  if (CAT_VOICE_CLIPS.has(clipName) && !isOverride) {
    const minCooldown = typeof cooldownMs === 'number' ? cooldownMs : 1500
    if (nowMs - lastVoiceTime < minCooldown) return false
    lastVoiceTime = nowMs

    // At most one cat voice clip at a time
    if (currentVoiceAudio) {
      try {
        currentVoiceAudio.pause()
        currentVoiceAudio.currentTime = 0
      } catch (_err) {
        // ignore error stopping previous audio
      }
      currentVoiceAudio = null
    }
  }

  const url = resolveSoundUrl(clipName, settings?.companion)
  if (!url) {
    // Missing file is silent
    return false
  }

  try {
    const audio = new Audio(url)
    const vol = typeof settings?.soundVolume === 'number' ? settings.soundVolume : 70
    audio.volume = Math.max(0, Math.min(1, vol / 100))
    activeAudios.add(audio)

    const cleanupAudio = () => {
      activeAudios.delete(audio)
      audio.src = ''
      if (currentVoiceAudio === audio) {
        currentVoiceAudio = null
      }
    }

    if (CAT_VOICE_CLIPS.has(clipName)) {
      currentVoiceAudio = audio
    }
    audio.onended = cleanupAudio

    const playPromise = audio.play()
    if (playPromise !== undefined && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        cleanupAudio()
      })
    }
    return true
  } catch (_err) {
    // Never block, never throw, never retry
    return false
  }
}
