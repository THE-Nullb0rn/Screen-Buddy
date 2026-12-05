export const APP_FOCUS_COOLDOWN_MS = 120_000

const BLOCKED_POSES = new Set([
  'sleep',
  'drag',
  'fall',
  'eat',
  'drink',
  'pet',
  'purr',
  'typing',
  'typingfast',
])

/**
 * Determine whether the cat may play a one-shot app focus reaction right now.
 * Returns false (skip, never queue) when cooldown is active or any blocking state is active.
 */
export function isFocusReactionEligible(
  {
    appFocusReaction = false,
    lastReactionAt = 0,
    pose = 'idle',
    wakingUp = false,
    dragging = false,
    dragPointerDown = false,
    falling = false,
    walking = false,
    isCareAction = false,
    isHoveringHead = false,
    chatState = 'idle',
    isReminder = false,
    paused = false,
    oneShotPose = null,
    isReactionActive = false,
    pomodoroCelebrating = false,
    isChasing = false,
  } = {},
  now = Date.now()
) {
  if (!appFocusReaction) return false
  if (lastReactionAt > 0 && now - lastReactionAt < APP_FOCUS_COOLDOWN_MS) return false
  if (paused) return false
  if (isReminder) return false
  if (chatState !== 'idle') return false
  if (wakingUp) return false
  if (dragging || dragPointerDown) return false
  if (falling) return false
  if (walking) return false
  if (isCareAction) return false
  if (isHoveringHead) return false
  if (oneShotPose || isReactionActive || pomodoroCelebrating || isChasing) return false

  const currentPose = String(pose || 'idle')
  if (BLOCKED_POSES.has(currentPose)) return false
  if (currentPose.startsWith('walk') || currentPose.startsWith('run')) return false

  return true
}

/**
 * Pick one of the two focus-reaction animations.
 * @param {() => number} [rng]
 * @returns {'curious' | 'lookaround'}
 */
export function pickFocusReactionAnimation(rng = Math.random) {
  return rng() < 0.5 ? 'curious' : 'lookaround'
}
