/**
 * Single authoritative pure priority gate for Screen Buddy renderer decisions.
 *
 * Priority order (highest first; nothing lower may override or silently undo higher):
 *   1. quit
 *   2. locked / fullscreen hidden (nothing at all; timers frozen)
 *   3. user drag and post-drop gravity fall
 *   4. Stay put (blocks self-movement only; sounds, cards and in-place animation still work)
 *   5. asleep
 *   6. chat open
 *   7. cards (reminder > hunger/thirst by due order > others: music, update, check-in, remarks)
 *   8. reactions (music, typing, app focus, call cat, mouse/eyes)
 *   9. idle life
 */

export const PRIORITY_LEVELS = {
  QUIT: 1,
  HIDDEN: 2,
  DRAG_FALL: 3,
  STAY_PUT: 4,
  ASLEEP: 5,
  CHAT_OPEN: 6,
  CARDS: 7,
  REACTIONS: 8,
  IDLE_LIFE: 9,
}

export const CARD_TIER = {
  NONE: 'none',
  OTHER: 'other',
  THIRST: 'thirst',
  HUNGER: 'hunger',
  REMINDER: 'reminder',
  BIG_TREATMENT: 'big_treatment',
}

export const TYPING_WAKE_CHANCE = 0.25
export const TYPING_WAKE_COOLDOWN_MS = 30_000

const CAT_VOICE_CLIPS = new Set(['meow', 'meow_happy', 'meow_hungry', 'purr', 'bark'])

function allow(priority = PRIORITY_LEVELS.IDLE_LIFE) {
  return { allowed: true, blockReason: null, priority }
}

function block(blockReason, priority) {
  return { allowed: false, blockReason, priority }
}

/**
 * Derive the highest currently active card tier for movement/animation gating.
 */
export function resolveActiveCardTier({
  isReminderActive = false,
  isBigTreatment = false,
  showHunger = false,
  hungerExiting = false,
  showThirst = false,
  thirstExiting = false,
  showNowPlaying = false,
  showUpdate = false,
  showRemark = false,
} = {}) {
  if (isReminderActive) {
    return isBigTreatment ? CARD_TIER.BIG_TREATMENT : CARD_TIER.REMINDER
  }
  if (showHunger || hungerExiting) return CARD_TIER.HUNGER
  if (showThirst || thirstExiting) return CARD_TIER.THIRST
  if (showNowPlaying || showUpdate || showRemark) return CARD_TIER.OTHER
  return CARD_TIER.NONE
}

/**
 * Unified permission gate for moving the cat/window.
 *
 * @param {{
 *   isQuitting?: boolean,
 *   isHidden?: boolean,
 *   isDragging?: boolean,
 *   isDropFalling?: boolean,
 *   isStayPut?: boolean,
 *   isAsleep?: boolean,
 *   chatOpen?: boolean,
 *   activeCard?: 'none'|'other'|'thirst'|'hunger'|'reminder'|'big_treatment',
 *   kind?: 'drag_release'|'drop_fall'|'window_sync'|'big_treatment'|'escalation'|'call'|'roam',
 * }} [params]
 */
export function evaluateMovementPermission({
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isDropFalling = false,
  isStayPut = false,
  isAsleep = false,
  chatOpen = false,
  activeCard = CARD_TIER.NONE,
  kind = 'roam',
} = {}) {
  if (isQuitting) return block('quitting', PRIORITY_LEVELS.QUIT)
  if (isHidden) return block('hidden', PRIORITY_LEVELS.HIDDEN)

  if (kind === 'drag_release') {
    return allow(PRIORITY_LEVELS.DRAG_FALL)
  }
  if (kind === 'drop_fall') {
    if (isDragging) return block('dragging', PRIORITY_LEVELS.DRAG_FALL)
    if (!isDropFalling) return block('not_falling', PRIORITY_LEVELS.DRAG_FALL)
    return allow(PRIORITY_LEVELS.DRAG_FALL)
  }

  if (isDragging) return block('dragging', PRIORITY_LEVELS.DRAG_FALL)
  if (isDropFalling) return block('falling', PRIORITY_LEVELS.DRAG_FALL)

  // Renderer window:move sync during an ongoing non-drag non-fall pose:
  // Stay put still gates non-drop_fall self-moves cleanly.
  if (kind === 'window_sync') {
    if (isStayPut && activeCard !== CARD_TIER.BIG_TREATMENT) {
      return block('stay_put', PRIORITY_LEVELS.STAY_PUT)
    }
    return allow(PRIORITY_LEVELS.IDLE_LIFE)
  }

  // Big treatment positions/restores the enlarged window around a movementBreak reminder
  if (kind === 'big_treatment') {
    if (chatOpen) return block('chat_open', PRIORITY_LEVELS.CHAT_OPEN)
    if (isAsleep) return block('asleep', PRIORITY_LEVELS.ASLEEP)
    return allow(PRIORITY_LEVELS.CARDS)
  }

  if (isStayPut) return block('stay_put', PRIORITY_LEVELS.STAY_PUT)
  // Call-cat hotkey wakes the cat from sleep, then yields to chatOpen/cards if higher
  if (isAsleep && kind !== 'call') return block('asleep', PRIORITY_LEVELS.ASLEEP)
  if (chatOpen) return block('chat_open', PRIORITY_LEVELS.CHAT_OPEN)

  const hasReminderCard = activeCard === CARD_TIER.REMINDER || activeCard === CARD_TIER.BIG_TREATMENT
  const hasNeedCard = activeCard === CARD_TIER.HUNGER || activeCard === CARD_TIER.THIRST

  if (kind === 'escalation') {
    if (hasReminderCard) return block('reminder_active', PRIORITY_LEVELS.CARDS)
    if (!hasNeedCard) return block('no_active_need', PRIORITY_LEVELS.CARDS)
    return allow(PRIORITY_LEVELS.CARDS)
  }

  // Level 8 (call) and Level 9 (roam) yield to Level 7 active care/reminder cards
  if (hasReminderCard || hasNeedCard) {
    return block('card_active', PRIORITY_LEVELS.CARDS)
  }

  return allow(kind === 'call' ? PRIORITY_LEVELS.REACTIONS : PRIORITY_LEVELS.IDLE_LIFE)
}

/**
 * Unified permission gate for every sound playback path.
 *
 * @param {{
 *   isQuitting?: boolean,
 *   isHidden?: boolean,
 *   isDragging?: boolean,
 *   isDropFalling?: boolean,
 *   isStayPut?: boolean,
 *   isAsleep?: boolean,
 *   chatOpen?: boolean,
 *   clip?: string,
 *   reason?: string,
 *   soundEffects?: boolean,
 *   catVoiceSounds?: boolean,
 *   reminderSound?: boolean,
 *   notificationSounds?: boolean,
 *   needsMeowWhenIgnored?: boolean,
 *   isOverride?: boolean,
 * }} [params]
 */
export function evaluateSoundPermission({
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isDropFalling = false,
  isStayPut = false,
  isAsleep = false,
  chatOpen = false,
  clip = 'meow',
  reason = '',
  soundEffects = false,
  catVoiceSounds = false,
  reminderSound = true,
  notificationSounds = false,
  needsMeowWhenIgnored = true,
  isOverride = false,
} = {}) {
  if (isQuitting) return block('quitting', PRIORITY_LEVELS.QUIT)
  if (isOverride) return allow(PRIORITY_LEVELS.REACTIONS)
  if (isHidden) return block('hidden', PRIORITY_LEVELS.HIDDEN)
  if (isDragging || isDropFalling) {
    return block(isDragging ? 'dragging' : 'falling', PRIORITY_LEVELS.DRAG_FALL)
  }
  if (isStayPut && reason === 'need_escalation') {
    return block('stay_put', PRIORITY_LEVELS.STAY_PUT)
  }

  const isWakingUserSound = reason === 'wake_click' || reason === 'call'
  if (isAsleep && !isWakingUserSound) {
    if (CAT_VOICE_CLIPS.has(clip) || clip === 'munch' || clip === 'reminder') {
      return block('asleep', PRIORITY_LEVELS.ASLEEP)
    }
  }

  // Priority 6 (chat open): only chat_reply sound plays while chat is open
  if (chatOpen && clip !== 'chat_reply') {
    return block('chat_open', PRIORITY_LEVELS.CHAT_OPEN)
  }

  if (!soundEffects) return block('!soundEffects', PRIORITY_LEVELS.REACTIONS)
  if (clip === 'reminder' && !reminderSound) {
    return block('reminderSound=false', PRIORITY_LEVELS.CARDS)
  }
  if (clip === 'chat_reply' && !notificationSounds) {
    return block('!notificationSounds', PRIORITY_LEVELS.CHAT_OPEN)
  }
  if (CAT_VOICE_CLIPS.has(clip) && !catVoiceSounds) {
    return block('!catVoiceSounds', PRIORITY_LEVELS.REACTIONS)
  }
  if (reason === 'need_escalation' && !needsMeowWhenIgnored) {
    return block('!needsMeowWhenIgnored', PRIORITY_LEVELS.CARDS)
  }

  return allow(clip === 'chat_reply' ? PRIORITY_LEVELS.CHAT_OPEN : PRIORITY_LEVELS.CARDS)
}

/**
 * Unified permission & exclusivity gate for all bubble cards.
 * Priority:
 *   quit / hidden / dragging / falling -> nothing
 *   chatOpen -> chat bubble only
 *   cards -> reminder > hunger/thirst (mutually exclusive) > others (music, update, check-in, remarks)
 */
export function evaluateCardVisibility({
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isDropFalling = false,
  isAsleep = false,
  chatState = 'idle',
  chatExiting = false,
  notificationsEnabled = true,
  reminderNotifications = true,
  mediaReaction = false,
  notificationCardMusic = true,
  notificationCardUpdates = true,
  catRemarks = true,
  isReminderActive = false,
  reminderState = 'IDLE_COUNTING',
  showHunger = false,
  hungerExiting = false,
  showThirst = false,
  thirstExiting = false,
  activeNeedCard = null,
  timerMode = 'none',
  nowPlayingVisible = false,
  nowPlayingExiting = false,
  hasMediaMetadata = false,
  hasUpdateNotice = false,
  remarkVisible = false,
  remarkExiting = false,
  hasRemarkText = false,
  remarkSource = 'remark',
} = {}) {
  const empty = {
    hasContent: false,
    showChat: false,
    showReminderCard: false,
    showHunger: false,
    showThirst: false,
    showTimer: false,
    showNowPlaying: false,
    showUpdateCard: false,
    showRemark: false,
  }

  if (isQuitting || isHidden || isDragging || isDropFalling) {
    return empty
  }

  const chatOpen = chatState !== 'idle' || Boolean(chatExiting)
  if (chatOpen) {
    return {
      ...empty,
      hasContent: true,
      showChat: true,
    }
  }

  const masterCards = notificationsEnabled !== false

  const allowReminder = Boolean(
    masterCards &&
    reminderNotifications !== false &&
    isReminderActive
  )
  const showReminderCard = Boolean(
    allowReminder &&
    (reminderState === 'ACTIVE' || reminderState === 'EXIT')
  )

  // Hunger and thirst never show simultaneously; reminder keeps priority over both
  let effectiveHunger = false
  let effectiveThirst = false
  if (masterCards && !allowReminder) {
    const hungerWant = Boolean(showHunger || hungerExiting)
    const thirstWant = Boolean(showThirst || thirstExiting)
    if (hungerWant && thirstWant) {
      effectiveHunger = activeNeedCard !== 'thirst'
      effectiveThirst = activeNeedCard === 'thirst'
    } else {
      effectiveHunger = hungerWant
      effectiveThirst = thirstWant
    }
  }

  const higherPriorityCard = Boolean(allowReminder || effectiveHunger || effectiveThirst)

  const showTimer = Boolean(timerMode !== 'none' && reminderState !== 'ACTIVE')

  const showNowPlaying = Boolean(
    masterCards &&
    !isAsleep &&
    !higherPriorityCard &&
    mediaReaction &&
    notificationCardMusic !== false &&
    (nowPlayingVisible || nowPlayingExiting) &&
    hasMediaMetadata
  )

  const showUpdateCard = Boolean(
    masterCards &&
    !higherPriorityCard &&
    notificationCardUpdates !== false &&
    hasUpdateNotice
  )

  const isIndicatorRemark = remarkSource === 'indicator'
  const isCheckInRemark = remarkSource === 'stay_put_checkin'
  const remarkSettingOk = isIndicatorRemark || isCheckInRemark || catRemarks !== false
  const remarkSleepOk = isIndicatorRemark || !isAsleep
  const remarkCardOk = isIndicatorRemark ? !allowReminder : !higherPriorityCard
  const showRemark = Boolean(
    masterCards &&
    remarkSettingOk &&
    remarkSleepOk &&
    remarkCardOk &&
    (remarkVisible || remarkExiting) &&
    hasRemarkText
  )

  const hasContent = Boolean(
    allowReminder ||
    showTimer ||
    effectiveHunger ||
    effectiveThirst ||
    showNowPlaying ||
    showUpdateCard ||
    showRemark
  )

  return {
    hasContent,
    showChat: false,
    showReminderCard,
    showHunger: effectiveHunger,
    showThirst: effectiveThirst,
    showTimer,
    showNowPlaying,
    showUpdateCard,
    showRemark,
  }
}

/**
 * Decide whether a typing burst may wake a sleeping cat:
 * - At most one random roll (`TYPING_WAKE_CHANCE` ~ 25%) per `TYPING_WAKE_COOLDOWN_MS` (30 s).
 * - Never wastes a cooldown roll when higher-priority gates (quit/hidden/drag/fall/chat/cards) block typing.
 *
 * @param {{
 *   isAsleep?: boolean,
 *   isWakingUp?: boolean,
 *   isQuitting?: boolean,
 *   isHidden?: boolean,
 *   isDragging?: boolean,
 *   isDropFalling?: boolean,
 *   chatOpen?: boolean,
 *   activeCard?: 'none'|'other'|'thirst'|'hunger'|'reminder'|'big_treatment',
 *   lastRollAt?: number|null,
 *   nowMs?: number,
 *   randomFn?: () => number,
 *   wakeChance?: number,
 *   cooldownMs?: number,
 * }} [params]
 * @returns {{ rolled: boolean, wakeAllowed: boolean, reason: string }}
 */
export function resolveTypingWakeRoll({
  isAsleep = false,
  isWakingUp = false,
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isDropFalling = false,
  chatOpen = false,
  activeCard = CARD_TIER.NONE,
  lastRollAt = null,
  nowMs = Date.now(),
  randomFn = Math.random,
  wakeChance = TYPING_WAKE_CHANCE,
  cooldownMs = TYPING_WAKE_COOLDOWN_MS,
} = {}) {
  if (!isAsleep && !isWakingUp) {
    return { rolled: false, wakeAllowed: true, reason: 'awake' }
  }
  if (isWakingUp) {
    return { rolled: false, wakeAllowed: true, reason: 'already_waking' }
  }
  const hasBlockingCard =
    activeCard === CARD_TIER.REMINDER ||
    activeCard === CARD_TIER.BIG_TREATMENT ||
    activeCard === CARD_TIER.HUNGER ||
    activeCard === CARD_TIER.THIRST
  if (isQuitting || isHidden || isDragging || isDropFalling || chatOpen || hasBlockingCard) {
    return { rolled: false, wakeAllowed: false, reason: 'higher_priority_blocked' }
  }
  if (typeof lastRollAt === 'number' && Number.isFinite(lastRollAt) && (nowMs - lastRollAt) < cooldownMs) {
    return { rolled: false, wakeAllowed: false, reason: 'cooldown' }
  }
  const roll = typeof randomFn === 'function' ? randomFn() : Math.random()
  const wakeAllowed = roll < wakeChance
  return {
    rolled: true,
    wakeAllowed,
    reason: wakeAllowed ? 'rolled_wake' : 'rolled_sleep',
  }
}

/**
 * Unified permission gate for poses and animations.
 *
 * @param {{
 *   isQuitting?: boolean,
 *   isHidden?: boolean,
 *   isDragging?: boolean,
 *   isDropFalling?: boolean,
 *   isStayPut?: boolean,
 *   isAsleep?: boolean,
 *   typingWakeAllowed?: boolean,
 *   chatOpen?: boolean,
 *   activeCard?: 'none'|'other'|'thirst'|'hunger'|'reminder'|'big_treatment',
 *   escalationCanPester?: boolean,
 *   escalationCanWalk?: boolean,
 *   escalationCanSwat?: boolean,
 *   kind?: 'drag'|'fall'|'chat'|'reminder'|'care'|'pet'|'escalation_walk'|'escalation_jump'|'escalation_swat'|'reaction_media'|'reaction_typing'|'reaction_focus'|'reaction_call'|'reaction_chase'|'reaction_eye'|'idle_life',
 * }} [params]
 */
export function evaluateAnimationPermission({
  isQuitting = false,
  isHidden = false,
  isDragging = false,
  isDropFalling = false,
  isStayPut = false,
  isAsleep = false,
  isCareActive = false,
  isWakingUp = false,
  isReactionActive = false,
  isTypingActive = false,
  typingWakeAllowed = false,
  chatOpen = false,
  activeCard = CARD_TIER.NONE,
  escalationCanPester = false,
  escalationCanWalk = false,
  escalationCanSwat = false,
  kind = 'idle_life',
} = {}) {
  if (isQuitting) return block('quitting', PRIORITY_LEVELS.QUIT)
  if (isHidden) return block('hidden', PRIORITY_LEVELS.HIDDEN)

  // Priority 1: drag / fall
  if (kind === 'drag') {
    return isDragging ? allow(PRIORITY_LEVELS.DRAG_FALL) : block('not_dragging', PRIORITY_LEVELS.DRAG_FALL)
  }
  if (kind === 'fall') {
    if (isDragging) return block('dragging', PRIORITY_LEVELS.DRAG_FALL)
    return isDropFalling ? allow(PRIORITY_LEVELS.DRAG_FALL) : block('not_falling', PRIORITY_LEVELS.DRAG_FALL)
  }

  if (isDragging) return block('dragging', PRIORITY_LEVELS.DRAG_FALL)
  if (isDropFalling) return block('falling', PRIORITY_LEVELS.DRAG_FALL)

  // Priority 2: eat/drink care
  if (isCareActive && kind !== 'care') {
    return block('care_active', PRIORITY_LEVELS.CARDS)
  }

  // Priority 3: waking up
  if (isWakingUp && kind !== 'care' && kind !== 'wakeup') {
    return block('waking_up', PRIORITY_LEVELS.ASLEEP)
  }

  if (
    isStayPut &&
    (kind === 'reaction_call' ||
      kind === 'reaction_chase' ||
      kind === 'escalation_walk' ||
      kind === 'escalation_jump' ||
      kind === 'escalation_swat')
  ) {
    return block('stay_put', PRIORITY_LEVELS.STAY_PUT)
  }

  // Sleep blocks lower layers except direct pet/care, call-cat hotkey, and successful typing wake rolls
  if (isAsleep) {
    if (kind === 'pet' || kind === 'care') {
      return allow(PRIORITY_LEVELS.ASLEEP)
    }
    const wakesFromSleep = kind === 'reaction_call' || (kind === 'reaction_typing' && Boolean(typingWakeAllowed))
    if (!wakesFromSleep) {
      return block('asleep', PRIORITY_LEVELS.ASLEEP)
    }
  }

  // Chat open blocks cards/escalation, reactions, and idle life
  if (kind === 'chat') {
    return chatOpen ? allow(PRIORITY_LEVELS.CHAT_OPEN) : block('chat_closed', PRIORITY_LEVELS.CHAT_OPEN)
  }
  if (chatOpen) {
    return block('chat_open', PRIORITY_LEVELS.CHAT_OPEN)
  }

  const hasReminder = activeCard === CARD_TIER.REMINDER || activeCard === CARD_TIER.BIG_TREATMENT
  const hasNeed = activeCard === CARD_TIER.HUNGER || activeCard === CARD_TIER.THIRST

  // Priority 4: sad/annoyed/reminder reaction
  if (kind === 'reminder') {
    return hasReminder ? allow(PRIORITY_LEVELS.CARDS) : block('no_reminder', PRIORITY_LEVELS.CARDS)
  }
  if (kind === 'care') {
    return hasReminder ? block('reminder_active', PRIORITY_LEVELS.CARDS) : allow(PRIORITY_LEVELS.CARDS)
  }
  if (isReactionActive && kind !== 'reminder' && kind !== 'care' && kind !== 'reaction') {
    return block('reaction_active', PRIORITY_LEVELS.CARDS)
  }
  if (kind === 'pet') {
    return (hasReminder || hasNeed) ? block('card_active', PRIORITY_LEVELS.CARDS) : allow(PRIORITY_LEVELS.CARDS)
  }

  // Priority 5: typing blocks escalation, call, idle life, roam, dog steps, zoomies, chase
  if (isTypingActive && kind !== 'reaction_typing' && kind !== 'reminder' && kind !== 'care' && kind !== 'reaction') {
    return block('typing_active', PRIORITY_LEVELS.REACTIONS)
  }

  if (kind === 'escalation_walk' || kind === 'escalation_jump' || kind === 'escalation_swat') {
    if (hasReminder) return block('reminder_active', PRIORITY_LEVELS.CARDS)
    if (!hasNeed || !escalationCanPester || !escalationCanWalk) return block('escalation_inactive', PRIORITY_LEVELS.CARDS)
    if (kind === 'escalation_swat' && !escalationCanSwat) return block('!swat', PRIORITY_LEVELS.CARDS)
    return allow(PRIORITY_LEVELS.CARDS)
  }

  // Level 8 (reactions) & Level 9 (idle_life)
  if (hasReminder || hasNeed) {
    return block('card_active', PRIORITY_LEVELS.CARDS)
  }

  if (kind === 'idle_life' && escalationCanPester) {
    return block('need_escalation', PRIORITY_LEVELS.CARDS)
  }

  return allow(kind === 'idle_life' ? PRIORITY_LEVELS.IDLE_LIFE : PRIORITY_LEVELS.REACTIONS)
}
