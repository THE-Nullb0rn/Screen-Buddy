import { evaluateAnimationPermission, CARD_TIER } from './priorityRules.js'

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
    stayPut = false,
    isCareAction = false,
    isHoveringHead = false,
    chatState = 'idle',
    isReminder = false,
    activeCard = CARD_TIER.NONE,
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

  const effectiveCard = isReminder ? CARD_TIER.REMINDER : activeCard
  const animPerm = evaluateAnimationPermission({
    isHidden: Boolean(paused),
    isDragging: Boolean(dragging || dragPointerDown),
    isDropFalling: Boolean(falling),
    isStayPut: Boolean(stayPut),
    isAsleep: pose === 'sleep',
    chatOpen: chatState !== 'idle',
    activeCard: effectiveCard,
    kind: 'reaction_focus',
  })
  if (!animPerm.allowed) return false

  if (wakingUp || walking || isCareAction || isHoveringHead) return false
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
