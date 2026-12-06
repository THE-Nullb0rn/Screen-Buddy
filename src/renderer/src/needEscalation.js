import {
  evaluateMovementPermission,
  evaluateSoundPermission,
  evaluateAnimationPermission,
  CARD_TIER,
} from './priorityRules.js'

/**
 * Pure decision, timing, exclusivity, and Stay put check-in helpers for
 * Hunger & Thirst needs and ignored-need escalation.
 */

export const NEED_NORMAL_THRESHOLDS = {
  stage1Ms: 5 * 60 * 1000,
  stage2Ms: 10 * 60 * 1000,
  giveUpMs: 20 * 60 * 1000,
  stage1MeowMs: 60 * 1000,
  stage2MeowMs: 30 * 1000,
  swatCooldownMs: 12 * 1000,
  cursorPollMs: 1500,
}

export const NEED_FAST_THRESHOLDS = {
  stage1Ms: 15 * 1000,
  stage2Ms: 30 * 1000,
  giveUpMs: 60 * 1000,
  stage1MeowMs: 8 * 1000,
  stage2MeowMs: 6 * 1000,
  swatCooldownMs: 4 * 1000,
  cursorPollMs: 1000,
}

export function getNeedEscalationThresholds(fastTimings = false) {
  return fastTimings ? NEED_FAST_THRESHOLDS : NEED_NORMAL_THRESHOLDS
}

export function getNeedDurationRangeSec(rate = 'normal', fastTimings = false) {
  if (fastTimings) {
    if (rate === 'slow') return { minSec: 25, maxSec: 35, snoozeSec: 15 }
    if (rate === 'fast') return { minSec: 10, maxSec: 16, snoozeSec: 10 }
    return { minSec: 15, maxSec: 22, snoozeSec: 12 }
  }
  if (rate === 'slow') return { minSec: 40 * 60, maxSec: 80 * 60, snoozeSec: 10 * 60 }
  if (rate === 'fast') return { minSec: 10 * 60, maxSec: 20 * 60, snoozeSec: 10 * 60 }
  return { minSec: 20 * 60, maxSec: 40 * 60, snoozeSec: 10 * 60 }
}

/**
 * Determine which need card (if any) may currently show.
 * Hunger and thirst never show together: whichever became due first displays
 * while the other waits its turn. Reminder cards always keep priority over both.
 *
 * @param {{
 *   isReminderActive?: boolean,
 *   paused?: boolean,
 *   hungerReady?: boolean,
 *   thirstReady?: boolean,
 *   dueOrder?: Array<'hunger' | 'thirst'>,
 * }} params
 * @returns {'hunger' | 'thirst' | null}
 */
export function selectActiveNeedCard({
  isReminderActive = false,
  paused = false,
  hungerReady = false,
  thirstReady = false,
  dueOrder = [],
} = {}) {
  if (paused || isReminderActive) return null
  const ready = {
    hunger: Boolean(hungerReady),
    thirst: Boolean(thirstReady),
  }
  if (Array.isArray(dueOrder)) {
    for (const kind of dueOrder) {
      if ((kind === 'hunger' || kind === 'thirst') && ready[kind]) {
        return kind
      }
    }
  }
  if (ready.hunger) return 'hunger'
  if (ready.thirst) return 'thirst'
  return null
}

/**
 * Unified pure decision for whether the companion may pester for an ignored
 * hunger/thirst card, which escalation stage applies, and whether the ignored
 * clock may advance.
 *
 * Priority:
 *   quit > locked/fullscreen hidden > drag > Stay put > asleep > chat open >
 *   cards > reactions > idle life
 *
 * @param {{
 *   activeNeed: 'hunger' | 'thirst' | null,
 *   cardVisible?: boolean,
 *   ignoredElapsedMs?: number,
 *   isQuitting?: boolean,
 *   isHidden?: boolean,
 *   isDragging?: boolean,
 *   isStayPut?: boolean,
 *   isAsleep?: boolean,
 *   chatOpen?: boolean,
 *   higherCardBlocking?: boolean,
 *   meowEnabled?: boolean,
 *   swatEnabled?: boolean,
 *   fastTimings?: boolean,
 * }} [params]
 * @returns {{
 *   canCount: boolean,
 *   canPester: boolean,
 *   stage: 'none' | 'frozen' | 'paused' | 'initial' | 'meow' | 'follow' | 'given_up',
 *   meowIntervalMs: number | null,
 *   canWalk: boolean,
 *   canSwat: boolean,
 *   blockReason: string | null,
 * }}
 */
export function evaluateNeedEscalation({
  activeNeed = null,
  cardVisible = false,
  ignoredElapsedMs = 0,
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isStayPut = false,
  isAsleep = false,
  chatOpen = false,
  higherCardBlocking = false,
  meowEnabled = true,
  swatEnabled = false,
  fastTimings = false,
} = {}) {
  if (isQuitting) {
    return {
      canCount: false,
      canPester: false,
      stage: 'none',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'quitting',
    }
  }

  if (isHidden) {
    return {
      canCount: false,
      canPester: false,
      stage: 'frozen',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'hidden',
    }
  }

  if (!activeNeed || !cardVisible || higherCardBlocking) {
    return {
      canCount: false,
      canPester: false,
      stage: 'none',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'not_visible',
    }
  }

  if (chatOpen) {
    return {
      canCount: false,
      canPester: false,
      stage: 'paused',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'chat_open',
    }
  }

  const thresholds = getNeedEscalationThresholds(fastTimings)
  const elapsed = Math.max(0, Number(ignoredElapsedMs) || 0)

  let rawStage = 'initial'
  if (elapsed >= thresholds.giveUpMs) {
    rawStage = 'given_up'
  } else if (elapsed >= thresholds.stage2Ms) {
    rawStage = 'follow'
  } else if (elapsed >= thresholds.stage1Ms) {
    rawStage = 'meow'
  }

  if (isDragging) {
    return {
      canCount: true,
      canPester: false,
      stage: rawStage,
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'dragging',
    }
  }

  if (isStayPut) {
    return {
      canCount: true,
      canPester: false,
      stage: rawStage,
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'stay_put',
    }
  }

  if (isAsleep) {
    return {
      canCount: true,
      canPester: false,
      stage: rawStage,
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'asleep',
    }
  }

  if (rawStage === 'initial') {
    return {
      canCount: true,
      canPester: false,
      stage: 'initial',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'below_threshold',
    }
  }

  if (rawStage === 'given_up') {
    return {
      canCount: true,
      canPester: false,
      stage: 'given_up',
      meowIntervalMs: null,
      canWalk: false,
      canSwat: false,
      blockReason: 'given_up',
    }
  }

  const needCardTier = activeNeed === 'thirst' ? CARD_TIER.THIRST : CARD_TIER.HUNGER
  const walkAllowed = rawStage === 'follow' && evaluateMovementPermission({
    isQuitting,
    isHidden,
    isDragging,
    isStayPut,
    isAsleep,
    chatOpen,
    activeCard: needCardTier,
    kind: 'escalation',
  }).allowed

  const soundAllowed = (rawStage === 'meow' || rawStage === 'follow') && evaluateSoundPermission({
    isQuitting,
    isHidden,
    isDragging,
    isStayPut,
    isAsleep,
    chatOpen,
    clip: 'meow',
    reason: 'need_escalation',
    soundEffects: true,
    catVoiceSounds: true,
    needsMeowWhenIgnored: meowEnabled,
  }).allowed

  const meowIntervalMs = soundAllowed
    ? (rawStage === 'follow' ? thresholds.stage2MeowMs : thresholds.stage1MeowMs)
    : null

  const swatAllowed = rawStage === 'follow' && evaluateAnimationPermission({
    isQuitting,
    isHidden,
    isDragging,
    isStayPut,
    isAsleep,
    chatOpen,
    activeCard: needCardTier,
    escalationCanPester: true,
    escalationCanWalk: walkAllowed,
    escalationCanSwat: Boolean(swatEnabled),
    kind: 'escalation_swat',
  }).allowed

  return {
    canCount: true,
    canPester: walkAllowed || Boolean(meowIntervalMs),
    stage: rawStage,
    meowIntervalMs,
    canWalk: walkAllowed,
    canSwat: swatAllowed,
    blockReason: null,
  }
}

export function getStayPutCheckInDelayMs(fastTimings = false, rng = Math.random) {
  const unitMs = fastTimings ? 1000 : 60 * 1000
  const mins = 15 + rng() * 5
  return Math.round(mins * unitMs)
}

export function formatStayPutCheckInMessage(elapsedMs, rng = Math.random) {
  const safeMs = Math.max(1000, Number(elapsedMs) || 0)
  let durationLabel
  if (safeMs < 60 * 1000) {
    const secs = Math.max(1, Math.round(safeMs / 1000))
    durationLabel = `${secs} ${secs === 1 ? 'second' : 'seconds'}`
  } else {
    const mins = Math.max(1, Math.round(safeMs / (60 * 1000)))
    durationLabel = `${mins} ${mins === 1 ? 'minute' : 'minutes'}`
  }

  const lines = [
    `${durationLabel} here. Comfy.`,
    `Staying put for ${durationLabel}. Still cozy.`,
    `${durationLabel} in one spot — keeping you company.`,
    `Paws planted for ${durationLabel}. All good here.`,
  ]
  const idx = Math.min(lines.length - 1, Math.floor(rng() * lines.length))
  return lines[idx]
}

export function canShowStayPutCheckIn({
  stayPut = false,
  hidden = false,
  isAsleep = false,
  chatState = 'idle',
  hasActiveCard = false,
  cardsEnabled = true,
} = {}) {
  return Boolean(
    stayPut &&
    !hidden &&
    !isAsleep &&
    chatState === 'idle' &&
    !hasActiveCard &&
    cardsEnabled
  )
}
