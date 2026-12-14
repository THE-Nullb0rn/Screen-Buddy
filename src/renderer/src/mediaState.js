/**
 * Pure media playback state and listening-gate helpers shared by cat & dog.
 */

export function normalizeMediaStatus(raw) {
  return {
    playing: Boolean(raw?.playing),
    artist: typeof raw?.artist === 'string' ? raw.artist : '',
    title: typeof raw?.title === 'string' ? raw.title : '',
  }
}

export function mediaStatusEquals(a, b) {
  const na = normalizeMediaStatus(a)
  const nb = normalizeMediaStatus(b)
  return na.playing === nb.playing && na.artist === nb.artist && na.title === nb.title
}

/**
 * Evaluate whether the companion should currently render in the listening state.
 * Re-evaluated on every render so clearing any gate (drag, once-animation, stayPut,
 * sleep, card, chat) immediately converges to listening when mediaPlaying is true.
 */
export function evaluateMediaListeningGate({
  mediaPlaying = false,
  mediaReaction = true,
  companionHasHeadphones = true,
  pomodoroCelebrating = false,
  paused = false,
  dragging = false,
  falling = false,
  stayPut = false,
  displayPose = 'idle',
  chatState = 'idle',
  activeCardTier = null,
  oneShotPose = null,
  animPermissionAllowed = true,
} = {}) {
  if (!mediaPlaying) return { allowed: false, reason: 'no_media' }
  if (!mediaReaction) return { allowed: false, reason: 'media_reaction_off' }
  if (!companionHasHeadphones) return { allowed: false, reason: 'no_capability' }
  if (pomodoroCelebrating) return { allowed: false, reason: 'pomodoro' }
  if (paused) return { allowed: false, reason: 'paused' }
  if (dragging) return { allowed: false, reason: 'dragging' }
  if (falling) return { allowed: false, reason: 'falling' }
  if (stayPut) return { allowed: false, reason: 'stay_put' }
  if (displayPose === 'sleep') return { allowed: false, reason: 'asleep' }
  if (chatState !== 'idle') return { allowed: false, reason: 'chat_open' }
  if (activeCardTier) return { allowed: false, reason: `card:${activeCardTier}` }
  if (oneShotPose) return { allowed: false, reason: `one_shot:${oneShotPose}` }
  if (!animPermissionAllowed) return { allowed: false, reason: 'permission_denied' }
  return { allowed: true, reason: 'ok' }
}

/**
 * Lightweight media subscription + initial mount pull coordinator.
 */
export function createMediaSubscriber({ getMediaStatus, subscribe, onStatus } = {}) {
  let latest = { playing: false, artist: '', title: '' }
  let disposed = false

  const apply = (raw) => {
    if (disposed) return
    const next = normalizeMediaStatus(raw)
    if (mediaStatusEquals(latest, next)) return
    latest = next
    onStatus?.(next)
  }

  const unsub = typeof subscribe === 'function' ? subscribe(apply) : () => {}
  if (typeof getMediaStatus === 'function') {
    Promise.resolve(getMediaStatus())
      .then((initial) => {
        if (initial) apply(initial)
      })
      .catch(() => {})
  }

  return {
    getLatest: () => ({ ...latest }),
    dispose: () => {
      disposed = true
      unsub?.()
    },
  }
}
