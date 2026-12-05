/**
 * Sound Manager for Screen Buddy companion.
 *
 * Loads sound files from assets/sounds/ via import.meta.glob.
 * If a sound file is missing or audio playback fails, execution fails silently
 * without errors, console warnings, or retries.
 */

const soundModules = import.meta.glob('./assets/sounds/*.{ogg,mp3,wav}', {
  eager: true,
  import: 'default',
})

const CAT_VOICE_CLIPS = new Set(['meow', 'meow_happy', 'meow_hungry', 'purr'])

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

function resolveSoundUrl(clipName) {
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
      if (filename === 'meow') {
        return url
      }
    }
  }

  return null
}

export function playSound(clipName, { settings, paused, isAsleep }) {
  const isDebug = Boolean(settings?.developerMode) || (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))
  let blockGate = null
  if (paused) blockGate = 'paused'
  else if (!settings?.soundEffects) blockGate = '!soundEffects'
  else if (clipName === 'reminder' && settings.reminderSound === false) blockGate = 'reminderSound=false'
  else if (clipName === 'chat_reply' && !settings.notificationSounds) blockGate = '!notificationSounds'
  else if (CAT_VOICE_CLIPS.has(clipName) && !settings.catVoiceSounds) blockGate = '!catVoiceSounds'
  else if (CAT_VOICE_CLIPS.has(clipName) && isAsleep) blockGate = 'isAsleep'

  if (isDebug) {
    console.log(`[sound] clip=${clipName} paused=${Boolean(paused)} isAsleep=${Boolean(isAsleep)} soundEffects=${settings?.soundEffects} soundVolume=${settings?.soundVolume} result=${blockGate ? 'BLOCKED:' + blockGate : 'PLAYED'}`)
  }

  if (paused) return

  // Master switch: Sound Effects must be ON
  if (!settings?.soundEffects) return

  // Per-sound gating
  if (clipName === 'reminder') {
    if (settings.reminderSound === false) return
  } else if (clipName === 'chat_reply') {
    if (!settings.notificationSounds) return
  } else if (CAT_VOICE_CLIPS.has(clipName)) {
    if (!settings.catVoiceSounds) return
    // No cat voice while asleep
    if (isAsleep) return

    const now = Date.now()
    // At least 1.5s between cat voice clips
    if (now - lastVoiceTime < 1500) return
    lastVoiceTime = now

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

  const url = resolveSoundUrl(clipName)
  if (!url) {
    // Missing file is silent
    return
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
  } catch (_err) {
    // Never block, never throw, never retry
  }
}
