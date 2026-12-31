import React, { useCallback, useEffect, useRef, useState } from 'react'
import './Mascot.css'
import SpriteAnimator, { SPEED_FACTORS } from './SpriteAnimator'
import { getCompanion, resolveCompanionAnim, shouldWearHeadphones } from '../companions/index.js'
import {
  DOG_WALK_SPEED_PX_S,
  DOG_TROT_SPEED_PX_S,
  DOG_RUN_SPEED_PX_S,
  DOG_WALK_PX_PER_CYCLE,
  DOG_TROT_PX_PER_CYCLE,
  DOG_RUN_PX_PER_CYCLE,
  FOLLOW_RUN_DIST_PX,
  chooseMovementAnimForSpeed,
  createDogBehaviorStateMachine,
  canRunZoomies,
  evaluateDogReactionCooldown,
  getSleepFreezeDelayMs,
  computeEffectiveIdlePaused,
  evaluateInactivitySleep,
  normalizeActivityReason,
  formatIdleLog,
  SPEED_RAMP_DURATION_MS,
  ARRIVAL_STEPDOWN_MIN_DIST_PX,
  getSpeedRampDurationMs,
  stepRampedMovement,
} from '../dogBehavior.js'
import { useMood, moodModifiers, MOOD_EMOJIS } from '../hooks/useMood'
import { isFocusReactionEligible, pickFocusReactionAnimation } from '../focusReaction'
import { evaluateNeedEscalation, getNeedEscalationThresholds } from '../needEscalation'
import {
  evaluateMovementPermission,
  evaluateAnimationPermission,
  resolveActiveCardTier,
  resolveTypingWakeRoll,
} from '../priorityRules'
import { runGravityDropFall } from '../gravityFall'
import { playSound } from '../soundManager'

const MARGIN = 16
const SPRITE_WIDTH = 126
const SPRITE_HEIGHT = 180

// NORMAL_CAT_CY = window height (128) − CSS bottom inset (8, must match Mascot.css) − sprite half-height (90).
// main.js has a copy that must change with this. The 8 must match Mascot.css `bottom: 8px`.
export const NORMAL_WIN_H = 128
export const NORMAL_BOTTOM_INSET_PX = 8
export const NORMAL_CAT_CX = 80
export const NORMAL_CAT_CY = NORMAL_WIN_H - NORMAL_BOTTOM_INSET_PX - SPRITE_HEIGHT / 2 // 128 - 8 - 90 = 30
export const TREATMENT_CAT_CX = 175
export const TREATMENT_CAT_CY = 192
// ── Activity & Roam Timing Constants ────────────────────────────────────────
export const TIME_OF_DAY_SHIFT = 0.30

export const ROAM_INTERVAL_MIN_MS = 12000
export const ROAM_INTERVAL_MAX_MS = 35000
export const ROAM_CHANCE = 0.7
export const ROAM_DISTANCE_MIN_PX = 60
export const ROAM_DISTANCE_MAX_PX = 260
export const ACTIVITY_GAP_MIN_MS = 6000
export const IDLE_LIFE_INTERVAL_MIN_MS = 10000
export const IDLE_LIFE_INTERVAL_MAX_MS = 25000
export const IDLE_LIFE_SIT_CHANCE = 0.25
export const TYPING_REVERT_MS = 3500
export const TYPING_POST_IDLE_WAIT_MS = 4000
export const NEED_POST_CALM_MS = 5000

import { shouldStartWalkWithDrawnAnim, evaluateTranslatingGuard } from '../walkTweenState.js'
import { evaluateMediaListeningGate } from '../mediaState.js'
import {
  MOVEMENT_ANIMS,
  resolveAnimationRequestGate,
  checkMovementInvariants,
  formatInvariantViolationLog,
} from '../movementInvariants.js'
import {
  WALK_SPEED_MIN_PX_S,
  WALK_SPEED_MAX_PX_S,
  RUN_SPEED_MIN_PX_S,
  RUN_SPEED_MAX_PX_S,
  WALK_PX_PER_CYCLE,
  RUN_PX_PER_CYCLE,
  WALK_END_EASE_MS,
  CALL_STOP_EASE_MS,
  evalTrapezoidTween,
  computeNominalSpeed,
  computeWalkDuration,
  simulateWalk,
  mergeWakeTarget,
  resolveWakePose,
  shouldPlayMeow,
  getRoamBlockAction,
  filterIdleActivitiesForStayPut,
} from '../walkPlanner'

export {
  WALK_SPEED_MIN_PX_S,
  WALK_SPEED_MAX_PX_S,
  RUN_SPEED_MIN_PX_S,
  RUN_SPEED_MAX_PX_S,
  WALK_PX_PER_CYCLE,
  RUN_PX_PER_CYCLE,
  WALK_END_EASE_MS,
  CALL_STOP_EASE_MS,
  evalTrapezoidTween,
  computeNominalSpeed,
  computeWalkDuration,
  simulateWalk,
}

// Knockoff constants
export const KNOCKOFF_ARRIVE_CHANCE = 0.40
export const KNOCKOFF_IDLE_CHANCE = 0.35
export const KNOCKOFF_COOLDOWN_MS = 180000 // 3 minutes
export const KNOCKOFF_EDGE_WALK_CHANCE = 0.15
export const KNOCKOFF_EDGE_DIST_PX = 70

// Gift constants
export const GIFT_CHANCE = 0.10
export const GIFT_COOLDOWN_MS = 600000 // 10 minutes
export const GIFT_MIN_AFFECTION = 95

// Reaction cooldown constants
export const REACTION_COOLDOWN_EVENT_MS = 60000
export const REACTION_COOLDOWN_IDLE_MS = 180000

const FALLBACK_WIDTH = SPRITE_WIDTH
const FALLBACK_HEIGHT = SPRITE_HEIGHT

export const ONE_SHOT_ANIMATIONS = new Set(['yawn', 'pounce', 'crouch', 'crouchpounce', 'jump', 'wakeup', 'gift', 'knockoff', 'annoyed', 'sad', 'standup', 'sitdown', 'stretch', 'lookaround', 'tailflick', 'eat', 'drink', 'headtilt', 'playbow', 'land'])

export function getAnimationDuration(name, speed = 'normal', holdMs = 800, companionId = 'cat') {
  if (name === 'eat') return 6000
  if (name === 'drink') return 5000
  const companion = getCompanion(companionId)
  const { anim: animName, fpsMultiplier } = resolveCompanionAnim(companion.id, name)
  const anim = companion.animsManifest?.animations?.[animName]
  const speedFactor = (typeof speed === 'number' ? speed : (SPEED_FACTORS[speed] || 1)) * (fpsMultiplier || 1)
  if (anim && anim.frames && anim.fps) {
    const extraHold = animName === 'wakeup' ? 250 : (animName === 'standup' || animName === 'sitdown' || animName === 'land') ? 0 : holdMs
    return Math.round((anim.frames / (anim.fps * speedFactor)) * 1000 + extraHold)
  }
  return 2000
}

export function getTimeOfDayPeriod(date = new Date()) {
  const hour = date.getHours()
  if (hour >= 6 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 22) return 'evening'
  return 'night'
}

export function getMovementSpeedMultiplier(energy = 100, date = new Date()) {
  let mult = 1.0
  if (energy <= 35) mult *= 0.85
  const period = getTimeOfDayPeriod(date)
  if (period === 'night') mult *= 0.9
  return mult
}

export function getRoamIntervalMultiplier(date = new Date()) {
  const period = getTimeOfDayPeriod(date)
  if (period === 'night') return 1.3
  return 1.0
}

export const LIFE_CHAINS = [
  { id: 'lookaround', baseWeight: 10, isChain: true },
  { id: 'tailflick', baseWeight: 8, isChain: true },
  { id: 'stretch_in_place', baseWeight: 8, isChain: true },
  { id: 'wake_stretch', baseWeight: 0, isChain: true },
  { id: 'patrol', baseWeight: 8, isChain: true },
  { id: 'walk_then_act', baseWeight: 10, isChain: true },
  { id: 'run_burst', baseWeight: 6, isChain: true },
  { id: 'nap_elsewhere', baseWeight: 5, isChain: true },
]

export function getIdleWeights(mood = null, energy = 100, date = new Date(), options = {}) {
  const mods = moodModifiers(mood)
  const period = getTimeOfDayPeriod(date)
  const shift = TIME_OF_DAY_SHIFT

  // Base seated items
  let groomWeight = 15 * mods.groom
  let yawnWeight = 15 * mods.yawn
  let proudWeight = 12 * mods.proud
  let playWeight = 12 * mods.play
  let toyplayWeight = 14 * mods.toyplay
  let curiousWeight = 14 * mods.curious
  let sadWeight = mood === 'Lonely' ? 14 : 0
  let annoyedWeight = mood === 'Annoyed' ? 14 : 0

  // Base chain items
  let lookaroundWeight = 10
  let tailflickWeight = 8
  let stretchWeight = 8
  let wakeStretchWeight = 0
  let patrolWeight = 8
  let walkThenActWeight = 10
  let runBurstWeight = 6
  let napElsewhereWeight = 5

  // ── Energy modifiers ──
  if (energy >= 65) {
    runBurstWeight *= 1.6
    yawnWeight *= 0.6
    napElsewhereWeight = 0
  } else if (energy <= 35) {
    runBurstWeight *= 0.2
    yawnWeight *= 1.8
    napElsewhereWeight *= 2.5
  }

  // ── Mood modifiers ──
  if (mood === 'Sleepy') {
    napElsewhereWeight *= 2
    runBurstWeight = 0
  } else if (mood === 'Hungry') {
    runBurstWeight *= 0.3
  } else if (mood === 'Lonely' || mood === 'Annoyed') {
    runBurstWeight = 0
  }

  // ── Time-of-day modifiers ──
  if (period === 'morning') {
    stretchWeight *= (1 + shift)
    wakeStretchWeight *= (1 + shift)
    yawnWeight *= (1 + shift)
    runBurstWeight *= (1 + shift / 2)
  } else if (period === 'evening') {
    runBurstWeight *= (1 - shift / 2)
  } else if (period === 'night') {
    napElsewhereWeight *= (1 + shift)
    yawnWeight *= (1 + shift)
    runBurstWeight *= (1 - shift)
  }

  // ── Requirement gates ──
  const companion = getCompanion(options?.companionId || 'cat')
  if (!companion.capabilities?.groom) groomWeight = 0
  if (!companion.capabilities?.tailFlick) tailflickWeight = 0
  if (companion.id === 'dog') {
    sadWeight = 0
    annoyedWeight = 0
    playWeight = 0
  }

  const canNap = energy < 40 || mood === 'Sleepy' || period === 'night'
  if (!canNap) napElsewhereWeight = 0

  const canRun = energy >= 45 && mood !== 'Sleepy' && mood !== 'Lonely' && mood !== 'Annoyed'
  if (!canRun) runBurstWeight = 0

  const base = [
    { pose: 'groom', type: 'loop', duration: getAnimationDuration('groom'), weight: groomWeight },
    { pose: 'yawn', type: 'oneshot', duration: getAnimationDuration('yawn'), weight: yawnWeight },
    { pose: 'proud', type: 'loop', duration: getAnimationDuration('proud'), weight: proudWeight },
    { pose: 'play', type: 'loop', duration: getAnimationDuration('play'), weight: playWeight },
    { pose: 'toyplay', type: 'loop', duration: getAnimationDuration('toyplay'), weight: toyplayWeight },
    { pose: 'curious', type: 'loop', duration: getAnimationDuration('curious'), weight: curiousWeight },
    { pose: 'sad', type: 'oneshot', duration: getAnimationDuration('sad'), weight: sadWeight },
    { pose: 'annoyed', type: 'oneshot', duration: getAnimationDuration('annoyed'), weight: annoyedWeight },
    // Life chains
    { id: 'lookaround', pose: 'lookaround', type: 'oneshot', isChain: true, weight: lookaroundWeight },
    { id: 'tailflick', pose: 'tailflick', type: 'oneshot', isChain: true, weight: tailflickWeight },
    { id: 'stretch_in_place', pose: 'stretch_in_place', isChain: true, weight: stretchWeight },
    { id: 'wake_stretch', pose: 'wake_stretch', isChain: true, weight: wakeStretchWeight },
    { id: 'patrol', pose: 'patrol', isChain: true, weight: patrolWeight },
    { id: 'walk_then_act', pose: 'walk_then_act', isChain: true, weight: walkThenActWeight },
    { id: 'run_burst', pose: 'run_burst', isChain: true, weight: runBurstWeight },
    { id: 'nap_elsewhere', pose: 'nap_elsewhere', isChain: true, weight: napElsewhereWeight },
  ]
  const active = base.filter((item) => item.weight > 0)
  return options?.stayPut ? filterIdleActivitiesForStayPut(active) : active
}

// Click vs drag distinction
const CLICK_MAX_DISTANCE = 5     // pixels
const CLICK_MAX_DURATION = 300   // ms
export const DRAG_START_THRESHOLD_PX = 5

const DEBUG_MOVE_WINDOW = false


function randBetween(min, max) {
  return min + Math.random() * (max - min)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function defaultPosition() {
  return {
    x: NORMAL_CAT_CX,
    y: NORMAL_CAT_CY,
  }
}

const DRAG_BUTTON_MAP = {
  left: 0,
  middle: 1,
  right: 2,
}
const BUTTON_MASK = {
  0: 1, // left
  1: 4, // middle
  2: 2, // right
}

if (typeof window !== 'undefined') {
  window.__sbPerfCounters = window.__sbPerfCounters || {
    mascotRenders: 0,
    rafTicks: 0,
    canvasDraws: 0,
    timerTicks: 0,
  }
}

export default function Mascot({
  settings = null,
  reminderState,
  reminderType = 'water',
  hungerState = 'IDLE',
  onFeed,
  feedSignal = 0,
  drinkSignal = 0,
  hungerLaterSignal = 0,
  hungerBehavior = 'search-food',
  thirstState = 'IDLE',
  onWater,
  waterSignal = 0,
  thirstLaterSignal = 0,
  thirstBehavior = 'search-water',
  activeNeedCard = null,
  activeEscalationElapsedMs = 0,
  needIgnoredEvent = null,
  fastTimings = false,
  pomodoroCelebrating = false,
  REMINDER_STATE,
  mediaPlaying = false,
  chatState = 'idle',
  chatReply = '',
  chatAnimPhase = 'done',
  chatCatAnimations = true,
  isSystemIdle = false,
  pauseAnimationIdle = false,
  limitBackgroundCpu = false,
  onChatSend,
  onChatDismiss,
  onChatActivity,
  onChatOpen,
  clickToInteract = true,
  dragBehavior = true,
  dragButton = 'right',
  doubleClickAction = 'chat',
  rightDoubleClickAction = 'settings',
  notificationVisible = false,
  // Coordinates are the global cat centre; App converts the persisted
  // BrowserWindow top-left position before passing this value.
  initialPosition = null,
  onSleepChange,
  catOpacity = 100,
  catAnimationSpeed = 'normal',
  mouseReaction = false,
  eyeTracking = false,
  paused = false,
  stayPut = false,
  reminderCatAnimation = true,
  animationFps = 60,
  reduceResourceUsage = false,
  onPetStart,
  onEatStart,
  onFeedComplete,
  onWaterComplete,
  onDragFallChange,
  onLeftClickReact,
  onWakeUpClick,
  onTriggerRemark,
  onClearRemark,
  onCallMeow,
  onLaunchMeow,
  developerMode = false,
  moodEnabled = true,
  moodIndicator = 'hover',
  catRemarks = true,
  catSize = 100,
  appFocusReaction = false,
}) {
  const containerRef = useRef(null)
  
  const clampedOpacity = Math.min(
    100,
    Math.max(20, typeof catOpacity === 'number' ? catOpacity : 100)
  )
  const effectiveOpacity = clampedOpacity / 100
  const effectiveFps = reduceResourceUsage ? 30 : (animationFps || 60)
  if (typeof window !== 'undefined' && window.__sbPerfCounters) {
    window.__sbPerfCounters.mascotRenders++
  }

  const companion = getCompanion(settings?.companion)
  const companionRef = useRef(companion)
  companionRef.current = companion

  const isDebug = Boolean(developerMode) || process.env.NODE_ENV === 'development' || (typeof process !== 'undefined' && process.env?.SCREEN_BUDDY_DEBUG === '1')
  const isDebugRef = useRef(isDebug)
  isDebugRef.current = isDebug

  const perfIntervalRef = useRef(null)

  const chatPropsRef = useRef({ chatReply, onChatSend, onChatDismiss, onChatActivity, onChatOpen })
  chatPropsRef.current = { chatReply, onChatSend, onChatDismiss, onChatActivity, onChatOpen }

  const [debugIdlePauseOverride, setDebugIdlePauseOverride] = useState(null)
  const rawIdlePaused = debugIdlePauseOverride !== null ? debugIdlePauseOverride : Boolean(pauseAnimationIdle && isSystemIdle)

  const [headphonesOverride, setHeadphonesOverride] = useState(null)
  const headphonesOverrideRef = useRef(null)
  headphonesOverrideRef.current = headphonesOverride
  

  const [cursorOffset, setCursorOffset] = useState(null)
  const [pose, setPose] = useState('idle')
  const [x, setX] = useState(() => Number.isFinite(initialPosition?.x) ? initialPosition.x : defaultPosition().x)
  const [y, setY] = useState(() => Number.isFinite(initialPosition?.y) ? initialPosition.y : defaultPosition().y)
  const [walkMs, setWalkMs] = useState(0)
  const [walkSpeedRate, setWalkSpeedRate] = useState(1)
  const [dragging, setDragging] = useState(false)
  const [dragContainerHidden, setDragContainerHidden] = useState(false)
  const movementEpochRef = useRef(1)
  const [treatmentWindowReady, setTreatmentWindowReady] = useState(false)
  const [falling, setFalling] = useState(false)
  const fallRafRef = useRef(null)
  const fallVelocityRef = useRef(0)
  const [roamEpoch, setRoamEpoch] = useState(0)
  const stayPutRef = useRef(stayPut)
  stayPutRef.current = stayPut
  const catAnimationSpeedRef = useRef(catAnimationSpeed)
  catAnimationSpeedRef.current = catAnimationSpeed
  
  // Hover state for petting and mood indicator
  const [isHoveringHead, setIsHoveringHead] = useState(false)
  const [isHoveringCat, setIsHoveringCat] = useState(false)

  // Walk tween: rAF-driven trapezoid interpolation + live distance-driven stride telemetry
  const walkTweenRef = useRef(null)
  const activeMoveHandleRef = useRef(null)
  const moveSeqRef = useRef(0)
  const lastSpeedClassSwitchAtRef = useRef(0)
  const lastActiveWalkSpeedRef = useRef(0)
  const liveWalkSpeedRef = useRef(1)
  const walkCyclesCompletedRef = useRef(0)
  const lastWalkReportRef = useRef({ at: 0, walking: false })
  const handleWalkCycleFrame = useCallback((cycleFraction) => {
    if (walkTweenRef.current) {
      walkCyclesCompletedRef.current += cycleFraction
    }
  }, [])

  // Squash & stretch accent class
  const [spriteAccent, setSpriteAccent] = useState(null)
  const spriteWrapRef = useRef(null)
  const accentTimerRef = useRef(null)
  const roamTimeoutRef = useRef(null)
  const lastActivityEndRef = useRef(Date.now())
  const justDroppedRef = useRef(false)
  const justDroppedTimeoutRef = useRef(null)

  // Idle behavior timeout ref & dedicated typing session refs
  const idleBehaviorTimeoutRef = useRef(null)
  const typingRevertTimeoutRef = useRef(null)
  const typingActiveRef = useRef(false)
  const typingCooldownUntilRef = useRef(0)
  const lastWakeSourceRef = useRef('unknown')
  const lastAnimSourceRef = useRef('init')
  const prevLoggedAnimRef = useRef('idle')
  const eatTimeoutRef = useRef(null)

  // One-shot animation and pose management refs
  const oneShotPoseRef = useRef(null)
  const oneShotTimeoutRef = useRef(null)
  const oneShotCallbackRef = useRef(null)
  const [oneShotPose, setOneShotPose] = useState(null)

  // Chase and movement tracking refs
  const facingRef = useRef('right')
  const chaseFlippedRef = useRef(null)
  const isChasingRef = useRef(false)
  const lastChaseTimeRef = useRef(0)
  const cursorHistoryRef = useRef([])
  const chaseStartTimeoutRef = useRef(null)
  const chaseRafRef = useRef(null)
  const lastIdleBehaviorRef = useRef(null)
  const activeCallIdRef = useRef(null)

  // Life chain refs
  const chainTokenRef = useRef(0)
  const isChainActiveRef = useRef(false)
  const activeChainIdRef = useRef(null)
  const lastLifeChainIdRef = useRef(null)
  const chainTimeoutsRef = useRef([])
  const postureRef = useRef('sit')
  const standingFacingRef = useRef('right')
  const standSafetyTimeoutRef = useRef(null)
  const standSitdownTimeoutRef = useRef(null)
  const lastSeatedTimeRef = useRef(Date.now())
  const startLifeChainRef = useRef(null)
  const cancelActiveLifeChainRef = useRef(null)
  const scheduleStandSafetyNetRef = useRef(null)
  const executeChainMoveRef = useRef(null)
  const unbindDragPointerListenersRef = useRef(null)
  const beginSmoothWalkStopRef = useRef(null)
  const clearWalkTweenRef = useRef(null)
  const lastTweenEndedAtRef = useRef(0)
  const walkDrawnSinceRef = useRef(null)
  const lastInvariantLogAtRef = useRef(0)
  const currentDrawnAnimRef = useRef('idle')
  const shownListenersRef = useRef(new Set())
  const onceAnimEndListenersRef = useRef(new Set())
  const chainAnimEndListenersRef = useRef(new Map())
  const restartIdleVariantTimerRef = useRef(null)
  const suppressWakeStretchRef = useRef(false)
  const waitForAnimShownRef = useRef(null)
  const playOnceAnimationRef = useRef(null)
  const ensureStandingRef = useRef(null)
  const ensureSittingRef = useRef(null)
  const performMovementRef = useRef(null)
  const getStrideForAnimRef = useRef(null)
  const strideOverridesRef = useRef({
    walk: null,
    run: null
  })
  const isCareActionRef = useRef(false)
  const careTokenRef = useRef(0)
  const performCareActionRef = useRef(null)
  const lastDrinkAffectionTimeRef = useRef(0)
  const runBurstDebugTrackingRef = useRef(false)
  const moveHistoryRef = useRef([])
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const lastMeowTimeRef = useRef(0)
  const isReactionActiveRef = useRef(false)
  const reactionTokenRef = useRef(0)
  const reactionTimeoutRef = useRef(null)
  const lastReactionTimesRef = useRef({ sad: 0, annoyed: 0 })
  const isKnockoffActiveRef = useRef(false)
  const knockoffDelayTimeoutRef = useRef(null)
  const pendingKnockoffAnnoyedRef = useRef(false)
  const lastLongNoInteractSadTimeRef = useRef(0)
  const hungerLaterTimeoutRef = useRef(null)
  const performReactionRef = useRef(null)
  const playMeowRef = useRef(null)

  // Wakeup from sleep transition refs
  const wakingUpRef = useRef(false)
  const wakeTargetPoseRef = useRef(null)
  const wakeCallbacksRef = useRef([])
  const lastTypingEventTimeRef = useRef(0)

  // Calm window after pet & call walk timeout refs
  const calmUntilRef = useRef(0)
  const callWalkTimeoutRef = useRef(null)

  // Dog behavior refs (persistent state machine, active zoomies, reactions)
  const dogSmRef = useRef(null)
  const activeZoomiesRef = useRef(null)
  const cancelActiveZoomiesRef = useRef(null)
  const isSystemIdleRef = useRef(Boolean(isSystemIdle))
  isSystemIdleRef.current = Boolean(isSystemIdle)
  const lastDogHeadTiltRef = useRef(0)
  const lastDogPlayBowRef = useRef(0)
  const prevCompanionIdRef = useRef(companion.id)

  // Idle variant alternating between 'old' (2-frame blink) and 'new' (6-frame ear twitch)
  const [idleVariant, setIdleVariant] = useState('old')

  // Battery and launch refs
  const isLowBatteryRef = useRef(false)
  const lastLowBatteryRemarkRef = useRef(0)
  const hasLaunchedRef = useRef(false)
  
  // Typing event tracking for real typing detection
  const typingEventsRef = useRef([])

  // Interaction & drag tracking refs
  const buttonPointersRef = useRef({ 0: null, 1: null, 2: null })
  const lastLeftClickRef = useRef({ time: 0, x: 0, y: 0 })
  const leftClickTimerRef = useRef(null)
  const lastRightClickRef = useRef({ time: 0, x: 0, y: 0 })
  const rightClickTimerRef = useRef(null)
  const isStartingDragRef = useRef(false)
  const dragStartedRef = useRef(false)
  const strokeTrackingRef = useRef({ currentDir: 0, apexX: 0, reversals: [] })
  const petLeaveTimeoutRef = useRef(null)
  const petLeaveRoamTimeoutRef = useRef(null)
  const isPointerInHeadRef = useRef(false)

  const targetDragButton = DRAG_BUTTON_MAP[dragButton] ?? 2

  const [displayGeometry, setDisplayGeometry] = useState(null)
  const displayGeometryRef = useRef(null)
  displayGeometryRef.current = displayGeometry

  useEffect(() => {
    let active = true
    let retryTimer = null
    let fallbackTimer = null
    const buildFallbackGeometry = () => {
      const waX = typeof window.screen?.availLeft === 'number' ? window.screen.availLeft : 0
      const waY = typeof window.screen?.availTop === 'number' ? window.screen.availTop : 0
      const waW = Math.max(320, window.screen?.availWidth || window.screen?.width || 1280)
      const waH = Math.max(240, window.screen?.availHeight || window.screen?.height || 720)
      const minCatX = waX + NORMAL_CAT_CX
      const maxCatX = Math.max(minCatX, waX + waW - NORMAL_CAT_CX)
      return {
        workArea: { x: waX, y: waY, width: waW, height: waH },
        bounds: { x: waX, y: waY, width: waW, height: waH },
        scaleFactor: window.devicePixelRatio || 1,
        minCatX,
        maxCatX,
        floorY: waY + waH - NORMAL_CAT_CY,
        source: 'fallback-primary',
      }
    }
    const applyGeometry = (geom) => {
      if (!active || !geom) return
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
      displayGeometryRef.current = geom
      setDisplayGeometry(geom)
    }
    const requestGeometry = () => {
      if (!window.api?.getDisplayGeometry) return Promise.resolve(null)
      return window.api.getDisplayGeometry().then((geom) => {
        if (geom) applyGeometry(geom)
        return geom
      }).catch((err) => {
        console.warn('[Mascot] getDisplayGeometry failed:', err?.message)
        return null
      })
    }
    requestGeometry()
    retryTimer = setTimeout(() => {
      if (!active || displayGeometryRef.current) return
      console.warn('[Mascot] displayGeometry missing after 3s, re-requesting')
      requestGeometry().then((geom) => {
        if (!active || displayGeometryRef.current || geom) return
        fallbackTimer = setTimeout(() => {
          if (!active || displayGeometryRef.current) return
          const fb = buildFallbackGeometry()
          console.warn('[Mascot] displayGeometry unavailable after retry, using primary fallback:', fb.workArea)
          applyGeometry(fb)
        }, 500)
      })
    }, 3000)
    const unsub = window.api?.on?.('display:changed', applyGeometry)
    return () => {
      active = false
      if (retryTimer) clearTimeout(retryTimer)
      if (fallbackTimer) clearTimeout(fallbackTimer)
      unsub?.()
    }
  }, [])

  useEffect(() => {
    clearTimeout(leftClickTimerRef.current)
    clearTimeout(rightClickTimerRef.current)
    leftClickTimerRef.current = null
    rightClickTimerRef.current = null
  }, [clickToInteract, dragBehavior, dragButton, doubleClickAction, rightDoubleClickAction])

  const triggerAccent = useCallback((cls) => {
    clearTimeout(accentTimerRef.current)
    setSpriteAccent(null)
    // Double-rAF ensures the class removal flushes before re-adding (forces restart)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setSpriteAccent(cls)
        accentTimerRef.current = setTimeout(() => setSpriteAccent(null), 250)
      })
    })
  }, [])
  const triggerAccentRef = useRef(triggerAccent)
  triggerAccentRef.current = triggerAccent

  

  const poseRef = useRef(pose)
  const posRef = useRef({ x, y })
  const draggingRef = useRef(false)
  const lastInteractRef = useRef(Date.now())
  const roamGenRef = useRef(0)
  const dragOffsetRef = useRef({ x: 0, y: 0 })
  const dragTargetRef = useRef({ x, y })
  const savedPosRef = useRef(null)
  const lastSentMoveRef = useRef({ x: -1, y: -1 })
  const dragPointerDownRef = useRef(false)
  const lastDragPointerRef = useRef(null)
  const dragExpandingRef = useRef(false)
  const dragEndingRef = useRef(false)
  const pendingDragReleaseRef = useRef(null)
  const dragPointerIdRef = useRef(null)
  const dragOriginRef = useRef({ x: 0, y: 0 })
  const fallHandleRef = useRef(null)
  const lastTypingWakeRollAtRef = useRef(null)

  const mediaPlayingRef = useRef(mediaPlaying)
  useEffect(() => {
    mediaPlayingRef.current = mediaPlaying
  }, [mediaPlaying])

  poseRef.current = pose
  if (!draggingRef.current && !dragPointerDownRef.current) {
    posRef.current = { x, y }
  }

  const isReminder =
    reminderState === REMINDER_STATE.ENTRANCE ||
    reminderState === REMINDER_STATE.ACTIVE ||
    reminderState === REMINDER_STATE.EXIT
  const isReminderRef = useRef(isReminder)
  isReminderRef.current = isReminder

  const isBigTreatment = isReminder && (reminderCatAnimation !== false) && reminderType === 'movementBreak'
  const isBigTreatmentRef = useRef(isBigTreatment)
  isBigTreatmentRef.current = isBigTreatment

  const pomodoroCelebratingRef = useRef(pomodoroCelebrating)
  pomodoroCelebratingRef.current = pomodoroCelebrating

  const chatStateRef = useRef(chatState)
  chatStateRef.current = chatState

  const isCareActive = pose === 'eat' || pose === 'drink' || isCareActionRef.current
  const activeNeedCardRef = useRef(activeNeedCard)
  activeNeedCardRef.current = activeNeedCard
  const isNeedSit =
    (activeNeedCard === 'hunger' && hungerBehavior === 'sit') ||
    (activeNeedCard === 'thirst' && thirstBehavior === 'sit')
  const [sleepFreezeReady, setSleepFreezeReady] = useState(false)
  const sleepFreezeReadyRef = useRef(false)
  sleepFreezeReadyRef.current = sleepFreezeReady
  const sleepFreezeTimerRef = useRef(null)
  const lastDrawnFrameRef = useRef({ anim: 'idle', frame: 0 })

  useEffect(() => {
    if (pose !== 'sleep') {
      if (sleepFreezeTimerRef.current) {
        clearTimeout(sleepFreezeTimerRef.current)
        sleepFreezeTimerRef.current = null
      }
      if (sleepFreezeReadyRef.current) {
        setSleepFreezeReady(false)
      }
    }
  }, [pose, companion.id])

  const handleFrameDrawn = useCallback(({ anim, frame, cycleMs }) => {
    lastDrawnFrameRef.current = { anim, frame }
    if (poseRef.current === 'sleep' && anim === 'sleep' && !sleepFreezeReadyRef.current && !sleepFreezeTimerRef.current) {
      const delayMs = getSleepFreezeDelayMs(cycleMs)
      sleepFreezeTimerRef.current = setTimeout(() => {
        sleepFreezeTimerRef.current = null
        if (poseRef.current === 'sleep') {
          setSleepFreezeReady(true)
        }
      }, delayMs)
    }
  }, [])

  const effectiveIdlePaused = computeEffectiveIdlePaused({
    rawIdlePaused,
    isReminder,
    hungerActive: activeNeedCard === 'hunger',
    thirstActive: activeNeedCard === 'thirst',
    pomodoroCelebrating,
    dragging,
    isCareActive,
    pose: oneShotPose || pose,
    sleepFreezeReady,
  })
  const [animTestOverride, setAnimTestOverride] = useState(null)
  const animTestTimerRef = useRef(null)
  const animTestSessionRef = useRef(0)

  const isRoamBlocked = Boolean(
    paused ||
    isReminder ||
    pomodoroCelebrating ||
    chatState !== 'idle' ||
    notificationVisible ||
    isNeedSit ||
    isCareActive ||
    effectiveIdlePaused ||
    animTestOverride
  )
  const roamBlockedRef = useRef(isRoamBlocked)
  roamBlockedRef.current = isRoamBlocked

  useEffect(() => {
    const clearTestTimer = () => {
      if (animTestTimerRef.current) {
        clearTimeout(animTestTimerRef.current)
        animTestTimerRef.current = null
      }
    }

    const cancelAnimTest = () => {
      animTestSessionRef.current += 1
      clearTestTimer()
      setAnimTestOverride(null)
    }

    if (!window.api?.on) return undefined
    const unsub = window.api.on('debug:anim-test', (payload) => {
      if (!payload || typeof payload !== 'object') return
      cancelAnimTest()
      const sessionId = animTestSessionRef.current
      const activeCompanion = companionRef.current
      const anims = activeCompanion.animsManifest?.animations || {}

      if (payload.mode === 'single' && payload.anim) {
        const cfg = anims[payload.anim]
        if (!cfg) return
        const frames = cfg.frames || 1
        const fps = cfg.fps || 1
        const mode = cfg.mode || 'loop'
        const cycleMs = Math.max(250, Math.round((frames / fps) * 1000))
        const durationMs = cycleMs * (mode === 'once' ? 1 : 3)
        console.log(
          `[sprite-test] companion=${activeCompanion.id} name=${payload.anim} frames=${frames} fps=${fps} mode=${mode}`
        )
        setAnimTestOverride({ anim: payload.anim, mode: 'single', nonce: Date.now() })
        animTestTimerRef.current = setTimeout(() => {
          if (animTestSessionRef.current !== sessionId) return
          setAnimTestOverride(null)
        }, durationMs)
        return
      }

      if (payload.mode === 'all') {
        const entries = Object.entries(anims)
        if (entries.length === 0) return
        let idx = 0
        const runNext = () => {
          if (animTestSessionRef.current !== sessionId) return
          if (idx >= entries.length) {
            setAnimTestOverride(null)
            return
          }
          const [name, cfg] = entries[idx++]
          const frames = cfg?.frames || 1
          const fps = cfg?.fps || 1
          const mode = cfg?.mode || 'loop'
          console.log(
            `[sprite-test] companion=${activeCompanion.id} name=${name} frames=${frames} fps=${fps} mode=${mode}`
          )
          setAnimTestOverride({ anim: name, mode: 'all', nonce: Date.now() })
          animTestTimerRef.current = setTimeout(runNext, 3000)
        }
        runNext()
      }
    })

    return () => {
      unsub?.()
      cancelAnimTest()
    }
  }, [companion.id])

  const escalationDecision = evaluateNeedEscalation({
    activeNeed: activeNeedCard,
    cardVisible: Boolean(activeNeedCard),
    ignoredElapsedMs: activeEscalationElapsedMs,
    isHidden: paused,
    isDragging: dragging,
    isStayPut: stayPut,
    isAsleep: pose === 'sleep',
    chatOpen: chatState !== 'idle',
    higherCardBlocking: isReminder,
    meowEnabled: settings?.needsMeowWhenIgnored !== false,
    fastTimings,
  })
  const escalationDecisionRef = useRef(escalationDecision)
  escalationDecisionRef.current = escalationDecision
  const activeCardTier = resolveActiveCardTier({
    isReminderActive: isReminder,
    isBigTreatment,
    showHunger: activeNeedCard === 'hunger',
    showThirst: activeNeedCard === 'thirst',
  })
  const activeCardTierRef = useRef(activeCardTier)
  activeCardTierRef.current = activeCardTier
  const escalationFollowBusyRef = useRef(false)
  const lastEscalationCursorXRef = useRef(null)

  useEffect(() => {
    onDragFallChange?.({ isDragging: dragging, isDropFalling: falling })
  }, [dragging, falling, onDragFallChange])

  const effectiveIdlePausedRef = useRef(effectiveIdlePaused)
  effectiveIdlePausedRef.current = effectiveIdlePaused

  const prevEffectiveIdlePausedRef = useRef(false)
  useEffect(() => {
    if (effectiveIdlePaused && !prevEffectiveIdlePausedRef.current) {
      if (isDebugRef.current) {
        console.log('[power] Mascot entering idle pause')
      }
      clearTimeout(roamTimeoutRef.current)
      cancelActiveLifeChainRef.current?.('idle_paused')
    } else if (!effectiveIdlePaused && prevEffectiveIdlePausedRef.current) {
      if (isDebugRef.current) {
        console.log('[power] Mascot waking from idle pause')
      }
      setRoamEpoch((e) => e + 1)
      restartIdleVariantTimerRef.current?.('old')
      window.api?.reportActivity?.()
    }
    prevEffectiveIdlePausedRef.current = effectiveIdlePaused
  }, [effectiveIdlePaused])

  const lastActivityRef = useRef(Date.now())
  const pendingWakeReasonRef = useRef('click')
  const recordGlobalActivity = useCallback((reason = 'click', nowMs = Date.now()) => {
    const normalized = normalizeActivityReason(reason)
    lastActivityRef.current = Math.max(lastActivityRef.current, nowMs)
    // Only explicit user actions (click, drag, call, chat, typing roll) or due care/reminders may wake a sleeping pet.
    // Passive global activity (mouse wiggle, focus change, wheel, raw key) only resets the sleep timer while awake.
    if (poseRef.current === 'sleep' && isDebugRef.current) {
      console.log(`[wake] suppressed source=${normalized} reason=not_explicit_wake`)
    }
  }, [])
  const recordGlobalActivityRef = useRef(recordGlobalActivity)
  recordGlobalActivityRef.current = recordGlobalActivity

  useEffect(() => {
    if (!window.api?.on) return undefined
    return window.api.on('power:activity', (payload) => {
      const reason = normalizeActivityReason(payload?.reason)
      const ts = typeof payload?.timestamp === 'number' ? payload.timestamp : Date.now()
      recordGlobalActivityRef.current(reason, ts)
    })
  }, [])

  const idleLogStateRef = useRef({ state: 'awake', enteredAt: Date.now() })
  const currentIdleLogState = effectiveIdlePaused ? 'paused' : (pose === 'sleep' ? 'sleeping' : 'awake')
  useEffect(() => {
    if (idleLogStateRef.current.state === currentIdleLogState) return
    const now = Date.now()
    const afterMs = currentIdleLogState === 'awake'
      ? Math.max(0, Math.round(now - idleLogStateRef.current.enteredAt))
      : Math.max(0, Math.round(now - lastActivityRef.current))
    const reason = currentIdleLogState === 'awake'
      ? (pendingWakeReasonRef.current || 'click')
      : 'timeout'
    const frozenOn = currentIdleLogState === 'paused'
      ? `${lastDrawnFrameRef.current.anim}:${lastDrawnFrameRef.current.frame}`
      : null
    idleLogStateRef.current = { state: currentIdleLogState, enteredAt: now }
    console.log(formatIdleLog({
      companionId: companion.id,
      state: currentIdleLogState,
      reason,
      afterMs,
      frozenOn,
    }))
  }, [companion.id, currentIdleLogState])

  // Shared inactivity -> sleep first (both companions); idle pause freezes only after sleep strip has rendered
  const prevRawIdlePausedRef = useRef(rawIdlePaused)
  useEffect(() => {
    const wasRawIdle = prevRawIdlePausedRef.current
    prevRawIdlePausedRef.current = rawIdlePaused

    if (!rawIdlePaused && wasRawIdle && poseRef.current === 'sleep') {
      if (isDebugRef.current) {
        console.log('[wake] suppressed source=idle_resume reason=not_explicit_wake')
      }
      return undefined
    }

    const checkInactivitySleep = () => {
      const decision = evaluateInactivitySleep({
        idleForMs: Date.now() - lastActivityRef.current,
        developerMode: Boolean(developerMode),
        rawIdlePaused,
        pose: poseRef.current,
        isWakingUp: wakingUpRef.current,
        dragging: Boolean(draggingRef.current || dragPointerDownRef.current),
        falling: Boolean(fallingRef.current || fallRafRef.current),
        isCareActive: Boolean(isCareActive),
        isReminder: Boolean(isReminder),
        mediaPlaying: Boolean(mediaPlayingRef.current),
        chatOpen: chatState !== 'idle',
        isMoving: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
        paused: Boolean(pausedRef.current),
        animTestActive: Boolean(animTestOverride),
        hungerActive: activeNeedCard === 'hunger',
        thirstActive: activeNeedCard === 'thirst',
        pomodoroCelebrating: Boolean(pomodoroCelebrating),
      })
      if (decision.shouldSleep) {
        clearTimeout(roamTimeoutRef.current)
        cancelIdleAndOneShotRef.current?.()
        setWalkMs(0)
        poseRef.current = 'sleep'
        setPose('sleep')
      }
    }

    checkInactivitySleep()
    const id = setInterval(checkInactivitySleep, 1000)
    return () => clearInterval(id)
  }, [companion.id, developerMode, rawIdlePaused, isCareActive, isReminder, chatState, animTestOverride, activeNeedCard, pomodoroCelebrating])

  // Wake with wakeup animation on significant cursor movement (> 15px) while sleeping (both companions)
  const prevSleepCursorRef = useRef(null)
  useEffect(() => {
    if (!cursorOffset || typeof cursorOffset.x !== 'number' || typeof cursorOffset.y !== 'number') return
    if (!prevSleepCursorRef.current) {
      prevSleepCursorRef.current = { x: cursorOffset.x, y: cursorOffset.y }
      return
    }
    const dist = Math.hypot(cursorOffset.x - prevSleepCursorRef.current.x, cursorOffset.y - prevSleepCursorRef.current.y)
    if (dist > 15) {
      prevSleepCursorRef.current = { x: cursorOffset.x, y: cursorOffset.y }
      recordGlobalActivityRef.current('mouse', Date.now(), dist)
    }
  }, [cursorOffset])

  const measure = useCallback(() => ({
    width: SPRITE_WIDTH,    // always the sprite, never the container
    height: SPRITE_HEIGHT,  // bubbles must not affect floor math
  }), [])

  const clampToViewport = useCallback(
    (nx, ny) => {
      const geom = displayGeometryRef.current
      if (!geom) {
        return { x: nx, y: ny }
      }
      return {
        x: clamp(nx, geom.minCatX, geom.maxCatX),
        y: clamp(ny, geom.minCatY, geom.floorY),
      }
    },
    []
  )

  const prevPausedStateRef = useRef(paused)
  useEffect(() => {
    const wasPaused = prevPausedStateRef.current
    prevPausedStateRef.current = paused

    if (paused && !wasPaused) {
      if (isDebugRef.current) console.log('[life] pause: pausing mascot')
      clearTimeout(roamTimeoutRef.current)
      roamTimeoutRef.current = null
      clearWalkTweenRef.current?.({ reason: 'paused', resetPose: true })
      setWalkMs(0)
      activeCallIdRef.current = null
      window.api?.notifyCallWalkState?.(null)
      if (callWalkTimeoutRef.current) {
        if (typeof callWalkTimeoutRef.current === 'function') {
          callWalkTimeoutRef.current()
        } else {
          clearTimeout(callWalkTimeoutRef.current)
        }
        callWalkTimeoutRef.current = null
      }
      if (chaseStartTimeoutRef.current) {
        clearTimeout(chaseStartTimeoutRef.current)
        chaseStartTimeoutRef.current = null
      }
      if (chaseRafRef.current) {
        cancelAnimationFrame(chaseRafRef.current)
        chaseRafRef.current = null
      }
      isChasingRef.current = false
      chaseFlippedRef.current = null
      if (fallHandleRef.current || fallRafRef.current) {
        if (fallHandleRef.current) {
          fallHandleRef.current.cancel({ notifyGate: true })
          fallHandleRef.current = null
        } else {
          cancelAnimationFrame(fallRafRef.current)
          window.api?.setDropFallState?.(false, { abort: true })
        }
        fallRafRef.current = null
        setFalling(false)
      }
      if (draggingRef.current || dragPointerDownRef.current || dragStartedRef.current || isStartingDragRef.current) {
        unbindDragPointerListenersRef.current?.()
        if (dragPointerIdRef.current != null) {
          try {
            containerRef.current?.releasePointerCapture(dragPointerIdRef.current)
          } catch (_) {
            /* ignore */
          }
          dragPointerIdRef.current = null
        }
        dragExpandingRef.current = false
        dragEndingRef.current = false
        dragPointerDownRef.current = false
        dragStartedRef.current = false
        isStartingDragRef.current = false
        draggingRef.current = false
        setDragging(false)
      }
      cancelActiveLifeChainRef.current?.('paused')
      if (poseRef.current !== 'sleep' && !wakingUpRef.current) {
        postureRef.current = 'sit'
        lastSeatedTimeRef.current = Date.now()
        poseRef.current = 'idle'
        setPose('idle')
      }
    } else if (!paused && wasPaused) {
      if (isDebugRef.current) console.log('[life] resume: resuming mascot')
      const { y: floorY } = clampToViewport(posRef.current.x, 999999)
      posRef.current.y = floorY
      setY(floorY)
      dragTargetRef.current = { ...posRef.current }

      if (poseRef.current !== 'sleep' && !wakingUpRef.current) {
        postureRef.current = 'sit'
        lastSeatedTimeRef.current = Date.now()
        poseRef.current = 'idle'
        setPose('idle')
      }

      setRoamEpoch((e) => e + 1)
      restartIdleVariantTimerRef.current?.('new')
      lastInteractRef.current = Date.now()
      lastActivityEndRef.current = Date.now()
    }
  }, [paused, clampToViewport])

  const snapVisualPosition = useCallback(() => {
    // The window is physically moved now; we don't need to read DOM rects.
    // posRef already perfectly tracks the physical screen position.
    return posRef.current
  }, [])

  const scheduleStandSafetyNet = useCallback(() => {
    if (standSafetyTimeoutRef.current) {
      clearTimeout(standSafetyTimeoutRef.current)
      standSafetyTimeoutRef.current = null
    }
    if (standSitdownTimeoutRef.current) {
      clearTimeout(standSitdownTimeoutRef.current)
      standSitdownTimeoutRef.current = null
    }
    if (postureRef.current === 'stand' && !isChainActiveRef.current) {
      standSafetyTimeoutRef.current = setTimeout(() => {
        standSafetyTimeoutRef.current = null
        if (postureRef.current === 'stand' && !isChainActiveRef.current) {
          const gate = resolveAnimationRequestGate({
            isTranslating: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
            requestedAnim: 'sitdown',
            source: 'stand_safety_net',
          })
          if (gate.decision === 'defer') {
            return
          }
          if (isDebugRef.current) {
            console.log('[life] Stand safety net triggered: playing sitdown')
          }
          if (roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) {
            postureRef.current = 'sit'
            lastSeatedTimeRef.current = Date.now()
            poseRef.current = 'idle'
            setPose('idle')
          } else {
            standingFacingRef.current = 'right'
            poseRef.current = 'sitdown'
            setPose('sitdown')
            standSitdownTimeoutRef.current = setTimeout(() => {
              standSitdownTimeoutRef.current = null
              if (draggingRef.current || dragPointerDownRef.current) return
              postureRef.current = 'sit'
              lastSeatedTimeRef.current = Date.now()
              poseRef.current = 'idle'
              setPose('idle')
            }, 1000)
          }
        }
      }, 3000)
    }
  }, [])
  scheduleStandSafetyNetRef.current = scheduleStandSafetyNet

  const cancelActiveLifeChain = useCallback((reason = 'interrupted') => {
    const isCareInterrupt = reason.startsWith('care_') || reason === 'pointerdown' || reason === 'unmount' || reason === 'paused'
    const isReactionInterrupt = reason.startsWith('react_') || reason === 'pointerdown' || reason === 'unmount' || reason === 'paused' || reason === 'chat_open' || reason === 'roam_blocked' || reason.startsWith('care_')
    if (reason === 'paused' || reason === 'chat_open' || reason === 'roam_blocked' || reason === 'pointerdown' || reason === 'unmount') {
      escalationFollowBusyRef.current = false
    }
    if (!isChainActiveRef.current && (!isCareActionRef.current || !isCareInterrupt) && (!isReactionActiveRef.current || !isReactionInterrupt)) return
    if (isDebugRef.current) {
      if (isChainActiveRef.current) {
        console.log(`[life] chain ${activeChainIdRef.current || 'unknown'} abort ${reason}`)
      }
      if (isCareActionRef.current && isCareInterrupt) {
        console.log(`[life] care abort ${reason}`)
      }
      if (isReactionActiveRef.current && isReactionInterrupt) {
        console.log(`[life] react abort ${reason}`)
      }
    }
    if (isKnockoffActiveRef.current) {
      isKnockoffActiveRef.current = false
      if (Math.random() < 0.60) {
        pendingKnockoffAnnoyedRef.current = true
      }
    }
    if (isCareInterrupt && isCareActionRef.current) {
      careTokenRef.current += 1
      isCareActionRef.current = false
      if (eatTimeoutRef.current) {
        clearTimeout(eatTimeoutRef.current)
        eatTimeoutRef.current = null
      }
    }
    if (isReactionInterrupt && isReactionActiveRef.current) {
      reactionTokenRef.current += 1
      isReactionActiveRef.current = false
      if (reactionTimeoutRef.current) {
        clearTimeout(reactionTimeoutRef.current)
        reactionTimeoutRef.current = null
      }
    }
    if (isChainActiveRef.current) {
      const cancelledToken = chainTokenRef.current
      chainTokenRef.current += 1
      const tokenListeners = chainAnimEndListenersRef.current.get(cancelledToken)
      if (tokenListeners) {
        for (const listener of tokenListeners) {
          onceAnimEndListenersRef.current.delete(listener)
        }
        chainAnimEndListenersRef.current.delete(cancelledToken)
      }
      isChainActiveRef.current = false
      activeChainIdRef.current = null
      runBurstDebugTrackingRef.current = false
      chainTimeoutsRef.current.forEach((t) => {
        if (typeof t === 'function') t()
        else clearTimeout(t)
      })
      chainTimeoutsRef.current = []
      const keepCancellingTween =
        walkTweenRef.current?.cancelling &&
        (reason === 'chat_open' || reason === 'roam_blocked' || reason === 'cancelIdleAndOneShot')
      if (walkTweenRef.current && !keepCancellingTween) {
        if (activeMoveHandleRef.current) {
          activeMoveHandleRef.current.cancel(reason || 'cancelled_by_chain')
          activeMoveHandleRef.current = null
        }
        walkTweenRef.current = null
        setWalkMs(0)
        setWalkSpeedRate(1)
      }
      scheduleStandSafetyNetRef.current?.()
    }
  }, [])
  cancelActiveLifeChainRef.current = cancelActiveLifeChain

  const cancelIdleAndOneShot = useCallback((opts = {}) => {
    cancelActiveLifeChainRef.current?.('cancelIdleAndOneShot')
    if (isKnockoffActiveRef.current) {
      isKnockoffActiveRef.current = false
      if (Math.random() < 0.60) {
        pendingKnockoffAnnoyedRef.current = true
      }
    }
    clearTimeout(idleBehaviorTimeoutRef.current)
    idleBehaviorTimeoutRef.current = null
    // Protect active wakeup one-shot unless explicitly force-cancelled; never strand wakingUpRef=true.
    const protectWake = wakingUpRef.current && oneShotPoseRef.current === 'wakeup' && !opts?.forceCancelWake
    if (!protectWake) {
      clearTimeout(oneShotTimeoutRef.current)
      oneShotTimeoutRef.current = null
      oneShotPoseRef.current = null
      setOneShotPose(null)
      oneShotCallbackRef.current = null
      if (opts?.forceCancelWake && wakingUpRef.current) {
        wakingUpRef.current = false
        wakeTargetPoseRef.current = null
        const cbs = wakeCallbacksRef.current.splice(0)
        for (const cb of cbs) {
          try {
            cb?.()
          } catch (err) {
            console.error('[Mascot] error flushing wake callback', err)
          }
        }
      }
    }
    if (chaseStartTimeoutRef.current) {
      clearTimeout(chaseStartTimeoutRef.current)
      chaseStartTimeoutRef.current = null
    }
    if (chaseRafRef.current) {
      cancelAnimationFrame(chaseRafRef.current)
      chaseRafRef.current = null
    }
    if (callWalkTimeoutRef.current) {
      if (typeof callWalkTimeoutRef.current === 'function') {
        callWalkTimeoutRef.current()
      } else {
        clearTimeout(callWalkTimeoutRef.current)
      }
      callWalkTimeoutRef.current = null
    }
    chaseFlippedRef.current = null
    isChasingRef.current = false
  }, [])
  const cancelIdleAndOneShotRef = useRef(cancelIdleAndOneShot)
  cancelIdleAndOneShotRef.current = cancelIdleAndOneShot

  // ── Single central tween-clear helper (I3: never drop a tween silently) ──
  const clearWalkTween = useCallback(({ reason = 'cancelled', resetPose = true } = {}) => {
    const tw = walkTweenRef.current
    if (activeMoveHandleRef.current) {
      activeMoveHandleRef.current.cancel(reason)
      activeMoveHandleRef.current = null
    } else if (tw) {
      const elapsedMs = Math.max(0, Math.round(performance.now() - (tw.startTime || performance.now())))
      console.log(`[walk] segment end anim=${tw.anim} speed=${(tw.currentSpeedPxS ?? 0).toFixed(1)} reason=${reason} elapsed_ms=${elapsedMs}`)
      walkTweenRef.current = null
    }
    lastTweenEndedAtRef.current = performance.now()
    liveWalkSpeedRef.current = 0
    setWalkMs(0)
    setWalkSpeedRate(1)
    if (
      resetPose &&
      !draggingRef.current &&
      !fallingRef.current &&
      poseRef.current !== 'sleep' &&
      (poseRef.current.startsWith('walk') || poseRef.current.startsWith('trot') || poseRef.current.startsWith('run'))
    ) {
      poseRef.current = 'idle'
      setPose('idle')
    }
  }, [])
  clearWalkTweenRef.current = clearWalkTween

  // ── Helper: play a one-shot animation (yawn, pounce, wakeup, crouchpounce, etc.) ──
  const playOneShot = useCallback((animName, onComplete) => {
    let targetAnim = animName
    if (targetAnim === 'crouch' || targetAnim === 'pounce') {
      targetAnim = 'crouchpounce'
    }
    const isWakeAnim = targetAnim === 'wakeup'
    const isNeedAllowedAnim = isWakeAnim || targetAnim === 'eat' || targetAnim === 'drink' || targetAnim === 'sad' || targetAnim === 'annoyed' || targetAnim === 'sitdown' || targetAnim === 'standup'
    // Lower-priority one-shots must never interrupt care, wake, reaction, typing, or a visible hunger/thirst card.
    if (!isNeedAllowedAnim && (activeNeedCardRef.current || isCareActionRef.current || wakingUpRef.current || isReactionActiveRef.current || typingActiveRef.current)) {
      if (isDebugRef.current) {
        const blockReason = isCareActionRef.current ? 'care_active' : wakingUpRef.current ? 'waking_up' : isReactionActiveRef.current ? 'reaction_active' : typingActiveRef.current ? 'typing_active' : 'need_card_active'
        console.log(`[anim] ${companionRef.current.id} blocked ${targetAnim} reason=${blockReason}`)
      }
      onComplete?.()
      return
    }
    const gate = resolveAnimationRequestGate({
      isTranslating: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
      requestedAnim: targetAnim,
      source: targetAnim === 'headtilt' ? 'headtilt_bubble' : 'care',
    })
    if (gate.decision === 'defer') {
      onComplete?.()
      return
    }
    if (gate.decision === 'cancel_tween_first') {
      clearWalkTweenRef.current?.({ reason: gate.reason, resetPose: false })
    }
    cancelIdleAndOneShot()
    lastAnimSourceRef.current = isWakeAnim ? `wake:${lastWakeSourceRef.current}` : 'oneshot'
    oneShotPoseRef.current = targetAnim
    setOneShotPose(targetAnim)
    oneShotCallbackRef.current = onComplete || null

    const duration = getAnimationDuration(targetAnim, catAnimationSpeed, 800, companionRef.current.id)
    if (oneShotTimeoutRef.current) clearTimeout(oneShotTimeoutRef.current)
    oneShotTimeoutRef.current = setTimeout(() => {
      oneShotTimeoutRef.current = null
      if (oneShotPoseRef.current === targetAnim) {
        oneShotPoseRef.current = null
        setOneShotPose(null)
        lastActivityEndRef.current = Date.now()
        const cb = oneShotCallbackRef.current
        oneShotCallbackRef.current = null
        cb?.()
      }
    }, duration)
  }, [cancelIdleAndOneShot, catAnimationSpeed])

  const wakeTo = useCallback((targetPose, onDone, source = 'unknown') => {
    lastInteractRef.current = Date.now()
    if (poseRef.current !== 'sleep' && !wakingUpRef.current) {
      if (targetPose && poseRef.current !== targetPose) {
        lastAnimSourceRef.current = source
        poseRef.current = targetPose
        setPose(targetPose)
      }
      onDone?.()
      return
    }

    if (wakingUpRef.current) {
      wakeTargetPoseRef.current = mergeWakeTarget(wakeTargetPoseRef.current, targetPose)
      if (typeof onDone === 'function') {
        wakeCallbacksRef.current.push(onDone)
      }
      return
    }

    lastWakeSourceRef.current = source
    pendingWakeReasonRef.current = source
    console.log(`[wake] source=${source} target=${targetPose || 'idle'} companion=${companionRef.current.id}`)
    wakingUpRef.current = true
    wakeTargetPoseRef.current = mergeWakeTarget(null, targetPose)
    wakeCallbacksRef.current = typeof onDone === 'function' ? [onDone] : []

    cancelIdleAndOneShot()
    playOneShot('wakeup', () => {
      const wakeSrc = lastWakeSourceRef.current
      wakingUpRef.current = false
      const nextPose = resolveWakePose(
        wakeTargetPoseRef.current,
        Date.now(),
        lastTypingEventTimeRef.current
      )
      wakeTargetPoseRef.current = null
      lastAnimSourceRef.current = `wake:${wakeSrc}`
      poseRef.current = nextPose
      setPose(nextPose)
      const cbs = wakeCallbacksRef.current.splice(0)
      for (const cb of cbs) {
        try {
          cb?.()
        } catch (err) {
          console.error('[Mascot] error in wake callback', err)
        }
      }

      if (
        companionRef.current.id === 'dog' &&
        nextPose === 'idle' &&
        poseRef.current === 'idle'
      ) {
        const wakeRes = dogSmRef.current?.scheduleWakeZoomie({
          now: Date.now(),
          enabled: settingsRef.current?.dogZoomies !== false,
        })
        if (wakeRes?.scheduled) {
          console.log(`[zoomies] wake-scheduled delay_ms=${wakeRes.delayMs}`)
        }
      }
      const suppressForSource = wakeSrc === 'typing' || wakeSrc === 'care' || wakeSrc === 'chat'
      if (
        companionRef.current.id !== 'dog' &&
        !suppressForSource &&
        nextPose === 'idle' &&
        poseRef.current === 'idle' &&
        !isCareActionRef.current &&
        !suppressWakeStretchRef.current &&
        !isChainActiveRef.current &&
        Math.random() < 0.60 &&
        !roamBlockedRef.current &&
        !draggingRef.current
      ) {
        startLifeChainRef.current?.('wake_stretch')
      }
    })
  }, [cancelIdleAndOneShot, playOneShot])
  const wakeToRef = useRef(wakeTo)
  wakeToRef.current = wakeTo

  const wakeUp = useCallback((source = 'unknown') => {
    wakeTo('idle', undefined, source)
  }, [wakeTo])

  const markInteraction = useCallback(() => {
    cancelIdleAndOneShot()
    wakeUp('interaction')
  }, [wakeUp, cancelIdleAndOneShot])

  const handleAnimationEnd = useCallback((anim) => {
    let animName = anim
    if (animName === 'crouch' || animName === 'pounce') {
      animName = 'crouchpounce'
    }
    const listeners = Array.from(onceAnimEndListenersRef.current)
    for (const listener of listeners) {
      try {
        listener(animName)
      } catch (err) {
        console.error('[life] error in animEnd listener', err)
      }
    }

    if (ONE_SHOT_ANIMATIONS.has(animName) && oneShotPoseRef.current === animName) {
      if (oneShotTimeoutRef.current) clearTimeout(oneShotTimeoutRef.current)
      oneShotTimeoutRef.current = setTimeout(() => {
        oneShotTimeoutRef.current = null
        if (oneShotPoseRef.current === animName) {
          oneShotPoseRef.current = null
          setOneShotPose(null)
          lastActivityEndRef.current = Date.now()
          const cb = oneShotCallbackRef.current
          oneShotCallbackRef.current = null
          cb?.()
        }
      }, 800)
    }

    if (animName === 'curious' && (chatAnimPhaseRef.current === 'sending' || chatAnimPhaseRef.current === 'thinking')) {
      if (chatCatAnimationsRef.current && !isChatAnimBlockedRef.current?.()) {
        setPose('purr')
        postureRef.current = 'sit'
      }
    }
  }, [])

  const handleSpriteShown = useCallback((animName) => {
    currentDrawnAnimRef.current = animName
    if (MOVEMENT_ANIMS.has(animName)) {
      if (walkDrawnSinceRef.current === null) {
        walkDrawnSinceRef.current = performance.now()
      }
    } else {
      walkDrawnSinceRef.current = null
    }
    const listeners = Array.from(shownListenersRef.current)
    for (const listener of listeners) {
      try {
        listener(animName)
      } catch (err) {
        console.error('[life] error in shown listener', err)
      }
    }
  }, [])

  const waitForAnimShown = useCallback((expectedAnim, onShownReady, { onTimeout = null, timeoutMs = 600 } = {}) => {
    let fired = false
    let fallbackTimer = null

    const done = () => {
      if (fired) return
      fired = true
      if (fallbackTimer) clearTimeout(fallbackTimer)
      shownListenersRef.current.delete(listener)
      onShownReady()
    }

    const listener = (anim) => {
      if (anim === expectedAnim) {
        done()
      }
    }

    shownListenersRef.current.add(listener)
    fallbackTimer = setTimeout(() => {
      if (fired) return
      if (onTimeout) {
        fired = true
        shownListenersRef.current.delete(listener)
        onTimeout()
      } else {
        done()
      }
    }, timeoutMs)
    return () => {
      if (fallbackTimer) clearTimeout(fallbackTimer)
      shownListenersRef.current.delete(listener)
    }
  }, [])
  waitForAnimShownRef.current = waitForAnimShown

  const playOnceAnimation = useCallback((token, animName, onFinish) => {
    let completed = false
    let fallbackTimer = null
    let cancelShown = null

    let listener = null

    const cleanup = () => {
      if (fallbackTimer) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
      if (cancelShown) {
        cancelShown()
        cancelShown = null
      }
      if (listener) {
        onceAnimEndListenersRef.current.delete(listener)
        if (token) {
          const tokenSet = chainAnimEndListenersRef.current.get(token)
          if (tokenSet) {
            tokenSet.delete(listener)
            if (tokenSet.size === 0) {
              chainAnimEndListenersRef.current.delete(token)
            }
          }
        }
      }
    }

    const finish = () => {
      if (completed || (token && chainTokenRef.current !== token)) {
        cleanup()
        return
      }
      completed = true
      cleanup()
      onFinish()
    }

    listener = (anim) => {
      if (anim === animName) {
        finish()
      }
    }

    onceAnimEndListenersRef.current.add(listener)
    if (token) {
      let tokenSet = chainAnimEndListenersRef.current.get(token)
      if (!tokenSet) {
        tokenSet = new Set()
        chainAnimEndListenersRef.current.set(token, tokenSet)
      }
      tokenSet.add(listener)
    }

    poseRef.current = animName
    setPose(animName)

    cancelShown = waitForAnimShown(animName, () => {
      if (completed || (token && chainTokenRef.current !== token)) {
        cleanup()
        return
      }
      const duration = getAnimationDuration(animName, catAnimationSpeed, 800, companionRef.current.id)
      const fallbackMs = duration + 300
      fallbackTimer = setTimeout(finish, fallbackMs)
      if (token) {
        chainTimeoutsRef.current.push(fallbackTimer)
      }
    })
    if (token && cancelShown) {
      chainTimeoutsRef.current.push(cancelShown)
    }
  }, [waitForAnimShown, catAnimationSpeed])
  playOnceAnimationRef.current = playOnceAnimation

  // ── Helper: start an idle behavior pose for a duration, then return to idle ──
  const startIdleBehavior = useCallback((behaviorPose, durationMs) => {
    if (activeCallIdRef.current != null || walkTweenRef.current?.kind === 'call') return
    const gate = resolveAnimationRequestGate({
      isTranslating: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
      requestedAnim: behaviorPose,
      source: 'idle_life',
    })
    if (gate.decision === 'defer') return
    cancelIdleAndOneShot()
    poseRef.current = behaviorPose
    setPose(behaviorPose)
    const duration = getAnimationDuration(behaviorPose, catAnimationSpeed) || durationMs || 3000
    if (idleBehaviorTimeoutRef.current) clearTimeout(idleBehaviorTimeoutRef.current)
    idleBehaviorTimeoutRef.current = setTimeout(() => {
      // Only revert if still in the behavior pose (wasn't interrupted)
      if (poseRef.current === behaviorPose) {
        poseRef.current = 'idle'
        setPose('idle')
      }
      idleBehaviorTimeoutRef.current = null
      lastActivityEndRef.current = Date.now()
    }, duration)
  }, [cancelIdleAndOneShot, catAnimationSpeed])

  const playOneShotRef = useRef(playOneShot)
  playOneShotRef.current = playOneShot
  const startIdleBehaviorRef = useRef(startIdleBehavior)
  startIdleBehaviorRef.current = startIdleBehavior

  const appFocusReactionRef = useRef(Boolean(appFocusReaction))
  appFocusReactionRef.current = Boolean(appFocusReaction)
  const lastAppFocusReactionAtRef = useRef(0)
  const fallingRef = useRef(false)
  fallingRef.current = falling
  const isHoveringHeadRef = useRef(false)
  isHoveringHeadRef.current = isHoveringHead
  const pausedRef = useRef(false)
  pausedRef.current = Boolean(paused)

  useEffect(() => {
    if (!window.api?.on) return undefined
    const unsub = window.api.on('app:focus-changed', () => {
      if (escalationDecisionRef.current?.canPester) return
      const now = Date.now()
      const eligible = isFocusReactionEligible(
        {
          appFocusReaction: appFocusReactionRef.current,
          lastReactionAt: lastAppFocusReactionAtRef.current,
          pose: poseRef.current,
          wakingUp: wakingUpRef.current,
          dragging: draggingRef.current,
          dragPointerDown: dragPointerDownRef.current,
          falling: fallingRef.current || Boolean(fallRafRef.current),
          walking: Boolean(walkTweenRef.current) || activeCallIdRef.current != null,
          stayPut: stayPutRef.current,
          isCareAction: isCareActionRef.current,
          isHoveringHead: isHoveringHeadRef.current,
          chatState: chatStateRef.current,
          isReminder: isReminderRef.current,
          activeCard: activeCardTierRef.current,
          paused: pausedRef.current,
          oneShotPose: oneShotPoseRef.current,
          isReactionActive: isReactionActiveRef.current,
          pomodoroCelebrating: pomodoroCelebratingRef.current,
          isChasing: isChasingRef.current,
        },
        now
      )
      if (!eligible) return
      lastAppFocusReactionAtRef.current = now
      const anim = pickFocusReactionAnimation()
      playOneShotRef.current?.(anim)
    })
    return unsub
  }, [])

  const isIdleForRemarks = Boolean(
    pose === 'idle' &&
    !oneShotPose &&
    !dragging &&
    !isReminder &&
    chatState === 'idle' &&
    !paused
  )

  const {
    mood,
    stats,
    recentMoodChange,
    handlePetStart: moodHandlePetStart,
    handlePetStateChange: moodHandlePetStateChange,
    handleBodyClick: moodHandleBodyClick,
    handleShortcutCall: moodHandleShortcutCall,
    handleChatReply: moodHandleChatReply,
    handleNeedIgnored: moodHandleNeedIgnored,
    addAffection: moodAddAffection,
  } = useMood({
    moodEnabled,
    hungerState,
    thirstState,
    isSleeping: pose === 'sleep',
    catRemarks,
    onTriggerRemark,
    playOneShot,
    developerMode,
    isIdleForRemarks,
    limitBackgroundCpu,
    idlePaused: effectiveIdlePaused,
  })

  // Log mood changes and initial state on mount (guarded against spam)
  const lastLoggedMoodRef = useRef('')
  useEffect(() => {
    const statsStr = JSON.stringify(stats)
    const logKey = `${moodEnabled}|${moodIndicator}|${mood}|${statsStr}`
    if (lastLoggedMoodRef.current !== logKey) {
      lastLoggedMoodRef.current = logKey
      console.log(`[mood] enabled=${moodEnabled} indicator=${moodIndicator} mood=${mood} stats=${statsStr}`)
    }
  }, [moodEnabled, moodIndicator, mood, stats])

  const moodRef = useRef(mood)
  moodRef.current = mood
  const statsRef = useRef(stats)
  statsRef.current = stats
  const moodEnabledRef = useRef(moodEnabled)
  moodEnabledRef.current = moodEnabled
  const lastKnockoffRef = useRef(0)
  const lastGiftRef = useRef(0)

  const ensureStanding = (token, onReady) => {
    if (token && chainTokenRef.current !== token) return
    if (postureRef.current === 'stand') {
      onReady()
      return
    }
    postureRef.current = 'stand'
    standingFacingRef.current = 'right'
    playOnceAnimationRef.current?.(token, 'standup', () => {
      if (token && chainTokenRef.current !== token) return
      poseRef.current = 'standidle'
      setPose('standidle')
      onReady()
    })
  }
  ensureStandingRef.current = ensureStanding

  const ensureSitting = (token, onReady) => {
    if (token && chainTokenRef.current !== token) return
    if (postureRef.current === 'sit') {
      onReady()
      return
    }
    standingFacingRef.current = 'right'
    playOnceAnimationRef.current?.(token, 'sitdown', () => {
      if (token && chainTokenRef.current !== token) return
      postureRef.current = 'sit'
      lastSeatedTimeRef.current = Date.now()
      poseRef.current = 'idle'
      setPose('idle')
      restartIdleVariantTimerRef.current?.('new')
      lastActivityEndRef.current = Date.now()
      onReady()
    })
  }
  ensureSittingRef.current = ensureSitting

  const getStrideForAnim = (anim) => {
    const override = strideOverridesRef.current?.[anim]
    if (typeof override === 'number' && override > 0) return override
    const isDog = companionRef.current.id === 'dog'
    const base = isDog
      ? (anim === 'run' ? DOG_RUN_PX_PER_CYCLE : anim === 'trot' ? DOG_TROT_PX_PER_CYCLE : DOG_WALK_PX_PER_CYCLE)
      : (anim === 'run' ? RUN_PX_PER_CYCLE : WALK_PX_PER_CYCLE)
    return Math.round(base * ((catSize || 100) / 100))
  }
  getStrideForAnimRef.current = getStrideForAnim

  const emitWalkSummaryLog = (tween, endNow = performance.now()) => {
    if (!tween || tween.loggedSummary) return
    tween.loggedSummary = true
    const actualMs = Math.max(1, Math.round((tween.endNow || endNow) - tween.startTime))
    const distPx = Number(tween.dist || 0)
    const avgPxS = distPx / (actualMs / 1000)
    const cycles = walkCyclesCompletedRef.current > 0 ? walkCyclesCompletedRef.current : (tween.cyclesAccum || 0)
    const rafHz = tween.rafCount / (actualMs / 1000)
    const avgMoveIpcMs = tween.ipcCount > 0 ? tween.ipcTimeTotalMs / tween.ipcCount : 0
    console.log(
      `[walk] kind=${tween.kind || tween.anim || 'walk'} ` +
      `dist=${Math.round(distPx)} planned=${Math.round(tween.duration)} actual=${actualMs} ` +
      `avgPxS=${avgPxS.toFixed(1)} cycles=${cycles.toFixed(2)} L=${Math.round(tween.strideL)} ` +
      `rafHz=${rafHz.toFixed(1)} avgMoveIpcMs=${avgMoveIpcMs.toFixed(3)}`
    )
    const startRounded = Math.round(tween.startX)
    const targetRounded = Math.round(tween.targetX)
    const lastRenderedRounded = Math.round(tween.lastRenderedX ?? posRef.current.x)
    const finalRounded = Math.round(posRef.current.x)
    const endReason = tween.endReason || (tween.cancelled ? 'cancelled' : 'arrived')
    console.log(
      `[walk-end] kind=${tween.kind || tween.anim || 'walk'} start=${startRounded} target=${targetRounded} ` +
      `lastRendered=${lastRenderedRounded} final=${finalRounded} elapsed=${actualMs} planned=${Math.round(tween.duration)} reason=${endReason}`
    )
    if (endReason === 'arrived' && Math.abs(finalRounded - targetRounded) > 4) {
      console.warn(`[walk-end] MISMATCH final=${finalRounded} differs from target=${targetRounded} by ${Math.abs(finalRounded - targetRounded)}px`)
    }
    const lastSentX = lastSentMoveRef.current?.x
    if (Number.isFinite(lastSentX) && Math.abs(finalRounded - Math.round(lastSentX)) > 40) {
      console.warn(`[walk-end] MISMATCH final=${finalRounded} lastSent=${Math.round(lastSentX)}`)
    }
  }

  const performMovement = ({
    kind = null,
    anim = 'walk',
    distanceOrTarget,
    token = null,
    gen = null,
    forcedDir = null,
    holdPose = false,
    skipStartAccent = false,
    startSpeedOverride = null,
    targetSpeedOverride = null,
    onArrive,
    onAbort
  }) => {
    if (token && chainTokenRef.current !== token) return
    if (gen && gen !== roamGenRef.current) return
    const isEscalationMove = kind === 'escalation'
    const movePerm = evaluateMovementPermission({
      isHidden: pausedRef.current,
      isDragging: draggingRef.current || dragPointerDownRef.current,
      isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
      isStayPut: stayPutRef.current,
      isAsleep: poseRef.current === 'sleep',
      chatOpen: chatStateRef.current !== 'idle',
      activeCard: activeCardTierRef.current,
      kind: isEscalationMove ? 'escalation' : 'roam',
    })
    const moveBlockedNow = !movePerm.allowed || (isEscalationMove ? (pomodoroCelebratingRef.current || isCareActionRef.current) : roamBlockedRef.current)
    if (moveBlockedNow) {
      onAbort?.(movePerm.blockReason || 'paused')
      return
    }
    if (stayPutRef.current) {
      onAbort?.('stay put')
      return
    }
    if (kind !== 'call' && kind !== 'retarget' && (activeCallIdRef.current != null || walkTweenRef.current?.kind === 'call')) {
      onAbort?.('call walk active')
      return
    }

    const geom = displayGeometryRef.current
    if (!geom) {
      onAbort?.('no displayGeometry')
      return
    }
    const minX = geom.minCatX
    const maxX = geom.maxCatX
    const currentX = posRef.current.x

    let targetX
    let dir
    let plannedDist
    let realDist

    if (
      typeof distanceOrTarget === 'object' &&
      distanceOrTarget !== null &&
      !Array.isArray(distanceOrTarget) &&
      typeof distanceOrTarget.targetX === 'number'
    ) {
      const plannedTargetX = distanceOrTarget.targetX
      targetX = clamp(plannedTargetX, minX, maxX)
      dir = forcedDir || (targetX < currentX ? 'left' : 'right')
      plannedDist = Math.abs(plannedTargetX - currentX)
      realDist = Math.abs(targetX - currentX)
    } else if (typeof distanceOrTarget === 'number' && distanceOrTarget > 500) {
      const plannedTargetX = distanceOrTarget
      targetX = clamp(plannedTargetX, minX, maxX)
      dir = forcedDir || (targetX < currentX ? 'left' : 'right')
      plannedDist = Math.abs(plannedTargetX - currentX)
      realDist = Math.abs(targetX - currentX)
    } else if (typeof distanceOrTarget === 'number' && forcedDir) {
      plannedDist = Math.abs(distanceOrTarget)
      dir = forcedDir
      const plannedTargetX = dir === 'left' ? currentX - plannedDist : currentX + plannedDist
      targetX = clamp(plannedTargetX, minX, maxX)
      realDist = Math.abs(targetX - currentX)
    } else if (typeof distanceOrTarget === 'number' && !Array.isArray(distanceOrTarget)) {
      plannedDist = Math.abs(distanceOrTarget)
      dir = distanceOrTarget < 0
        ? 'left'
        : (currentX <= minX + 24 ? 'right' : (currentX >= maxX - 24 ? 'left' : (Math.random() < 0.5 ? 'left' : 'right')))
      const plannedTargetX = dir === 'left' ? currentX - plannedDist : currentX + plannedDist
      targetX = clamp(plannedTargetX, minX, maxX)
      realDist = Math.abs(targetX - currentX)
    } else {
      const [distMin, distMax] = Array.isArray(distanceOrTarget) ? distanceOrTarget : [80, 260]
      plannedDist = randBetween(distMin, distMax)
      dir = forcedDir || (Math.random() < 0.5 ? 'left' : 'right')
      if (!forcedDir && currentX <= minX + 24) dir = 'right'
      if (!forcedDir && currentX >= maxX - 24) dir = 'left'

      const plannedTargetX = dir === 'left' ? currentX - plannedDist : currentX + plannedDist
      targetX = clamp(plannedTargetX, minX, maxX)
      realDist = Math.abs(targetX - currentX)

      if (!forcedDir && realDist < 40) {
        const oppDir = dir === 'left' ? 'right' : 'left'
        const oppTargetX = clamp(oppDir === 'left' ? currentX - plannedDist : currentX + plannedDist, minX, maxX)
        const oppDist = Math.abs(oppTargetX - currentX)
        if (oppDist >= 40) {
          dir = oppDir
          targetX = oppTargetX
          realDist = oppDist
        }
      }
    }

    if (realDist < 30) {
      if (isDebugRef.current) {
        console.log(`[move] anim=${anim} skipped: real=${realDist.toFixed(1)}px < 30px (planned=${plannedDist.toFixed(1)}px)`)
      }
      onArrive?.()
      return
    }

    standingFacingRef.current = dir
    facingRef.current = dir

    const isDog = companionRef.current.id === 'dog'
    const speedFactor = typeof catAnimationSpeedRef.current === 'number'
      ? catAnimationSpeedRef.current
      : (SPEED_FACTORS[catAnimationSpeedRef.current] || 1.0)
    const speedMult = getMovementSpeedMultiplier(statsRef.current?.energy ?? 100, new Date())
    const nominalSpeed = isDog
      ? (anim === 'run' ? DOG_RUN_SPEED_PX_S : DOG_WALK_SPEED_PX_S) * speedMult * speedFactor
      : computeNominalSpeed({ anim, speedFactor, speedMult })

    const duration = computeWalkDuration({ dist: realDist, nominalSpeed, minDuration: 400 })
    const groundSpeed = realDist / (duration / 1000)

    const baseFps = isDog ? (anim === 'run' ? 13 : 9) : (anim === 'run' ? 14 : 12)
    const totalFrames = isDog ? 6 : 8
    const stridePxPerCycle = Math.max(1, getStrideForAnim(anim))

    // Distance-driven rate: cycles/s = speed / L; normalized to baseFps / totalFrames
    const initialRate = clamp(groundSpeed / (stridePxPerCycle * (baseFps / totalFrames)), 0.05, 4.0)
    liveWalkSpeedRef.current = initialRate
    setWalkSpeedRate(initialRate)

    const cycles = realDist / stridePxPerCycle
    const moveRecord = {
      anim,
      plannedPx: Number(plannedDist.toFixed(1)),
      realPx: Number(realDist.toFixed(1)),
      durationMs: Math.round(duration),
      speedPxS: Number(groundSpeed.toFixed(1)),
      rate: Number(initialRate.toFixed(2)),
      impliedCycles: Number(cycles.toFixed(2)),
      impliedPxPerCycle: stridePxPerCycle
    }
    moveHistoryRef.current.push(moveRecord)
    if (moveHistoryRef.current.length > 5) {
      moveHistoryRef.current.shift()
    }

    if (isDebugRef.current) {
      console.log(`[move] anim=${anim} planned=${plannedDist.toFixed(1)} real=${realDist.toFixed(1)} duration=${Math.round(duration)} speed=${groundSpeed.toFixed(1)} rate=${initialRate.toFixed(2)} cycles=${cycles.toFixed(2)}`)
    }

    const movePose = anim === 'walk'
      ? (dir === 'left' ? 'walk-left' : 'walk-right')
      : (dir === 'left' ? `${anim}-left` : `${anim}-right`)
    poseRef.current = movePose
    setPose(movePose)

    // Single-tween guard: cancel any prior in-flight movement/timeout/waitForAnimShown before starting a new one.
    if (activeMoveHandleRef.current) {
      activeMoveHandleRef.current.cancel(kind === 'retarget' ? 'retarget' : 'cancelled_by_new_move')
      activeMoveHandleRef.current = null
    }

    const moveId = ++moveSeqRef.current
    const capturedPrevSpeed = walkTweenRef.current?.currentSpeedPxS ?? lastActiveWalkSpeedRef.current
    const effectiveStartSpeed = Number.isFinite(startSpeedOverride) && startSpeedOverride > 0
      ? startSpeedOverride
      : (kind === 'retarget' && Number.isFinite(capturedPrevSpeed) && capturedPrevSpeed > 0 ? capturedPrevSpeed : null)
    let moveEnded = false
    let fallbackTimeout = null
    let cancelWaitShown = null

    const cancelThisMove = (cancelReason = 'cancelled_by_new_move') => {
      moveEnded = true
      if (fallbackTimeout) {
        clearTimeout(fallbackTimeout)
        fallbackTimeout = null
      }
      if (cancelWaitShown) {
        cancelWaitShown()
        cancelWaitShown = null
      }
      if (walkTweenRef.current?.moveId === moveId) {
        const tw = walkTweenRef.current
        const elapsedMs = Math.max(0, Math.round(performance.now() - tw.startTime))
        console.log(`[walk] segment end anim=${tw.anim} speed=${(tw.currentSpeedPxS ?? 0).toFixed(1)} reason=${cancelReason} elapsed_ms=${elapsedMs}`)
        walkTweenRef.current = null
      }
    }
    activeMoveHandleRef.current = { id: moveId, cancel: cancelThisMove }

    const finishMove = (reason = 'complete') => {
      if (moveEnded) return
      if (token && chainTokenRef.current !== token) return
      if (gen && gen !== roamGenRef.current) return
      moveEnded = true
      if (fallbackTimeout) {
        clearTimeout(fallbackTimeout)
        fallbackTimeout = null
      }
      if (activeMoveHandleRef.current?.id === moveId) {
        activeMoveHandleRef.current = null
      }
      const twEnded = walkTweenRef.current
      if (twEnded) {
        const elapsedMs = Math.max(0, Math.round(performance.now() - twEnded.startTime))
        const endReason = reason === 'complete' ? 'arrived' : reason
        console.log(`[walk] segment end anim=${twEnded.anim} speed=0.0 reason=${endReason} elapsed_ms=${elapsedMs}`)
      }
      lastActiveWalkSpeedRef.current = 0
      walkTweenRef.current = null
      setWalkMs(0)
      if (holdPose) {
        // Continuous movement across legs: keep playing run animation
      } else {
        liveWalkSpeedRef.current = 1
        setWalkSpeedRate(1)
        if (postureRef.current === 'stand') {
          poseRef.current = 'standidle'
          setPose('standidle')
        }
        triggerAccentRef.current('is-squash')
      }
      lastActivityEndRef.current = Date.now()
      if (reason === 'blocked') {
        onAbort?.('blocked during move')
      } else {
        onArrive?.()
      }
    }

    const startMoving = () => {
      if (moveEnded || activeMoveHandleRef.current?.id !== moveId) return
      if (token && chainTokenRef.current !== token) return
      if (gen && (gen !== roamGenRef.current || roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current)) {
        scheduleStandSafetyNetRef.current?.()
        return
      }

      // Recompute start, dist, and duration from the REAL current position when movement begins.
      const realStartX = posRef.current.x
      const realMoveDist = Math.abs(targetX - realStartX)
      const realDuration = computeWalkDuration({ dist: realMoveDist, nominalSpeed, minDuration: 400 })

      setWalkMs(realDuration)
      if (!skipStartAccent) {
        triggerAccentRef.current('is-stretch')
      }

      walkCyclesCompletedRef.current = 0
      const startNow = performance.now()
      const moveSource = kind || (anim === 'run' ? 'run' : 'roam')
      const targetClassSpeed = Number.isFinite(targetSpeedOverride) && targetSpeedOverride > 0 ? targetSpeedOverride : groundSpeed
      const hasStartSpeed = Number.isFinite(effectiveStartSpeed) && effectiveStartSpeed > 0
      const isRamping = hasStartSpeed && Math.abs(targetClassSpeed - effectiveStartSpeed) >= 5
      const rampMs = isRamping ? getSpeedRampDurationMs(effectiveStartSpeed, targetClassSpeed, isDog) : 0
      const enableArrivalStepDown = isDog && realMoveDist > ARRIVAL_STEPDOWN_MIN_DIST_PX
      const startLogSpeed = hasStartSpeed ? effectiveStartSpeed : groundSpeed
      if (isRamping) {
        lastSpeedClassSwitchAtRef.current = startNow
      }
      console.log(`[move] start source=${moveSource} anim=${anim} from=(${Math.round(realStartX)},${Math.round(posRef.current.y)}) to=(${Math.round(targetX)},${Math.round(posRef.current.y)}) dist=${Math.round(realMoveDist)}`)
      console.log(`[walk] segment start anim=${anim} speed=${startLogSpeed.toFixed(1)} target=${targetClassSpeed.toFixed(1)} ramp_ms=${rampMs} reason=${moveSource}`)
      walkTweenRef.current = {
        moveId,
        epoch: movementEpochRef.current,
        kind: moveSource,
        anim,
        dir,
        isDog,
        totalFrames,
        startX: realStartX,
        lastRenderedX: realStartX,
        targetX,
        dist: realMoveDist,
        strideL: stridePxPerCycle,
        baseFps,
        startTime: startNow,
        lastTickNow: startNow,
        lastMoveSampleAt: startNow,
        duration: realDuration,
        nominalSpeed,
        rampFromSpeed: isRamping ? effectiveStartSpeed : null,
        rampToSpeed: targetClassSpeed,
        rampDurationMs: rampMs,
        enableArrivalStepDown,
        rampDoneLogged: false,
        currentSpeedPxS: hasStartSpeed ? effectiveStartSpeed : 0,
        warnedWrongDrawnAnim: false,
        rafCount: 0,
        cyclesAccum: 0,
        ipcTimeTotalMs: 0,
        ipcCount: 0,
        arrivedPendingPose: false,
        endNow: null,
        loggedSummary: false,
        onComplete: () => {
          finishMove('complete')
        }
      }
      dragTargetRef.current = { x: targetX, y: posRef.current.y }

      // Emergency watchdog only if rAF completely stops firing: snap x first, then change pose next frame.
      fallbackTimeout = setTimeout(() => {
        fallbackTimeout = null
        if (moveEnded || activeMoveHandleRef.current?.id !== moveId || !walkTweenRef.current) return
        if (token && chainTokenRef.current !== token) return
        if (gen && gen !== roamGenRef.current) return
        const tw = walkTweenRef.current
        const reason = (roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) ? 'blocked' : 'complete'
        tw.arrivedPendingPose = true
        tw.endNow = performance.now()
        liveWalkSpeedRef.current = 0
        if (reason === 'complete') {
          posRef.current = { x: tw.targetX, y: posRef.current.y }
          setX(tw.targetX)
          tw.lastRenderedX = tw.targetX
          tw.endReason = 'timeout'
        } else {
          tw.endReason = 'cancelled'
        }
        requestAnimationFrame(() => {
          if (moveEnded || activeMoveHandleRef.current?.id !== moveId) return
          emitWalkSummaryLog(tw)
          finishMove(reason)
        })
      }, realDuration + 1500)
      if (token) {
        chainTimeoutsRef.current.push(fallbackTimeout)
      }
    }

    const waitStartNow = performance.now()
    const abortAnimNotShown = () => {
      if (moveEnded || activeMoveHandleRef.current?.id !== moveId) return
      console.warn('[walk] ABORT reason=anim_not_shown')
      cancelThisMove()
      if (activeMoveHandleRef.current?.id === moveId) {
        activeMoveHandleRef.current = null
      }
      liveWalkSpeedRef.current = 1
      setWalkSpeedRate(1)
      poseRef.current = 'idle'
      setPose('idle')
      onAbort?.('anim_not_shown')
    }

    if (shouldStartWalkWithDrawnAnim({ expectedAnim: anim, currentDrawnAnim: currentDrawnAnimRef.current })) {
      console.log(`[walk] anim_shown=${anim} after_ms=0`)
      startMoving()
    } else {
      cancelWaitShown = waitForAnimShownRef.current?.(
        anim,
        () => {
          cancelWaitShown = null
          if (!shouldStartWalkWithDrawnAnim({ expectedAnim: anim, currentDrawnAnim: currentDrawnAnimRef.current })) {
            abortAnimNotShown()
            return
          }
          console.log(`[walk] anim_shown=${anim} after_ms=${Math.round(performance.now() - waitStartNow)}`)
          startMoving()
        },
        {
          onTimeout: abortAnimNotShown,
          timeoutMs: 600,
        }
      )
      if (cancelWaitShown && token) {
        chainTimeoutsRef.current.push(cancelWaitShown)
      }
    }
  }
  performMovementRef.current = performMovement

  const executeChainMove = (
    token,
    anim,
    distanceOrTarget,
    pxPerCycle,
    speedRange,
    edgeMargin,
    onArrive,
    onAbort,
    options = {}
  ) => {
    performMovement({
      anim,
      distanceOrTarget,
      speedRange,
      edgeMargin,
      token,
      onArrive,
      onAbort,
      ...options
    })
  }
  executeChainMoveRef.current = executeChainMove

  const startLifeChain = useCallback((chainId, isDebugOverride = false, forcedActionX = null) => {
    if (pausedRef.current) {
      return false
    }
    if (activeCallIdRef.current != null || walkTweenRef.current?.kind === 'call') {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort call walk active`)
      return false
    }
    if (isChainActiveRef.current) {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort active chain already running`)
      return false
    }
    if (
      poseRef.current === 'sleep' ||
      wakingUpRef.current ||
      poseRef.current !== 'idle' ||
      oneShotPoseRef.current ||
      postureRef.current !== 'sit' ||
      draggingRef.current ||
      dragPointerDownRef.current ||
      fallRafRef.current ||
      falling ||
      poseRef.current === 'eat' ||
      poseRef.current === 'drink' ||
      poseRef.current === 'sad' ||
      poseRef.current === 'annoyed' ||
      isCareActionRef.current ||
      isReactionActiveRef.current ||
      eatTimeoutRef.current ||
      reactionTimeoutRef.current
    ) {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort not seated idle (pose=${poseRef.current}, posture=${postureRef.current})`)
      return false
    }
    if (mediaPlayingRef.current && (chainId === 'nap_elsewhere' || chainId === 'nap_in_place' || chainId === 'sleep')) {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort sleep chain blocked during music`)
      return false
    }
    if (isReminder || notificationVisible || chatState !== 'idle') {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort reminder/bubble active`)
      return false
    }
    if (roamBlockedRef.current) {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort roam blocked`)
      return false
    }
    if (moodRef.current === 'Annoyed') {
      const isPlayful = chainId === 'run_burst' || (chainId === 'walk_then_act' && forcedActionX === 'toyplay')
      if (isPlayful) {
        if (isDebugRef.current) console.log(`[life] chain ${chainId} abort annoyed mood`)
        return false
      }
    }

    if (!isDebugOverride && chainId === lastLifeChainIdRef.current) {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort duplicate chain`)
      return false
    }

    const token = ++chainTokenRef.current
    isChainActiveRef.current = true
    activeChainIdRef.current = chainId
    lastLifeChainIdRef.current = chainId
    if (standSafetyTimeoutRef.current) {
      clearTimeout(standSafetyTimeoutRef.current)
      standSafetyTimeoutRef.current = null
    }

    if (isDebugRef.current) {
      console.log(`[life] chain ${chainId} start`)
    }

    const completedSteps = new Set()
    const advanceStep = (stepIndex, fn) => {
      if (chainTokenRef.current !== token) return
      if (completedSteps.has(stepIndex)) return
      completedSteps.add(stepIndex)
      fn()
    }

    const chainLater = (fn, ms) => {
      const t = setTimeout(() => {
        if (chainTokenRef.current !== token) return
        fn()
      }, ms)
      chainTimeoutsRef.current.push(t)
      return t
    }

    let chainEnded = false
    const endChain = (reason = 'complete') => {
      if (chainEnded || chainTokenRef.current !== token) return
      chainEnded = true
      isChainActiveRef.current = false
      activeChainIdRef.current = null
      lastActivityEndRef.current = Date.now()
      if (isDebugRef.current) {
        if (reason === 'complete') {
          console.log(`[life] chain ${chainId} end`)
        } else {
          console.log(`[life] chain ${chainId} abort ${reason}`)
        }
      }
      scheduleStandSafetyNetRef.current?.()
    }

    if (chainId === 'stretch_in_place' || chainId === 'wake_stretch') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log(`[life] chain ${chainId} step 1 standup`)
        ensureStandingRef.current?.(token, () => {
          advanceStep(2, () => {
            if (isDebugRef.current) console.log(`[life] chain ${chainId} step 2 stretch`)
            playOnceAnimationRef.current?.(token, 'stretch', () => {
              advanceStep(3, () => {
                if (isDebugRef.current) console.log(`[life] chain ${chainId} step 3 standidle`)
                poseRef.current = 'standidle'
                setPose('standidle')
                waitForAnimShownRef.current?.('standidle', () => {
                  chainLater(() => {
                    advanceStep(4, () => {
                      if (isDebugRef.current) console.log(`[life] chain ${chainId} step 4 sitdown`)
                      ensureSittingRef.current?.(token, () => {
                        endChain('complete')
                      })
                    })
                  }, randBetween(1000, 3000))
                })
              })
            })
          })
        })
      })
    } else if (chainId === 'patrol') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain patrol step 1 standup')
        ensureStandingRef.current?.(token, () => {
          advanceStep(2, () => {
            if (isDebugRef.current) console.log('[life] chain patrol step 2 walk')
            executeChainMoveRef.current(
              token,
              'walk',
              [80, 260],
              WALK_PX_PER_CYCLE,
              [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
              40,
              () => {
                advanceStep(3, () => {
                  if (isDebugRef.current) console.log('[life] chain patrol step 3 standidle')
                  poseRef.current = 'standidle'
                  setPose('standidle')
                  waitForAnimShownRef.current?.('standidle', () => {
                    chainLater(() => {
                      advanceStep(4, () => {
                        if (isDebugRef.current) console.log('[life] chain patrol step 4 sitdown')
                        ensureSittingRef.current?.(token, () => {
                          if (Math.random() < 0.50) {
                            advanceStep(5, () => {
                              if (isDebugRef.current) console.log('[life] chain patrol step 5 lookaround')
                              playOnceAnimationRef.current?.(token, 'lookaround', () => {
                                poseRef.current = 'idle'
                                setPose('idle')
                                endChain('complete')
                              })
                            })
                          } else {
                            endChain('complete')
                          }
                        })
                      })
                    }, randBetween(1500, 4000))
                  })
                })
              },
              (abortReason) => {
                endChain(abortReason)
              },
              { kind: 'patrol' }
            )
          })
        })
      })
    } else if (chainId === 'walk_then_act') {
      let actionX = forcedActionX
      const allowedActions = ['toyplay', 'groom', 'yawn', 'curious']
      if (!actionX || !allowedActions.includes(actionX)) {
        const candidates = allowedActions.filter(
          (a) => moodRef.current !== 'Annoyed' || a !== 'toyplay'
        )
        actionX = candidates[Math.floor(Math.random() * candidates.length)]
      }
      if (moodRef.current === 'Annoyed' && actionX === 'toyplay') {
        actionX = 'groom'
      }
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain walk_then_act step 1 standup')
        ensureStandingRef.current?.(token, () => {
          advanceStep(2, () => {
            if (isDebugRef.current) console.log('[life] chain walk_then_act step 2 walk')
            executeChainMoveRef.current(
              token,
              'walk',
              [60, 200],
              WALK_PX_PER_CYCLE,
              [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
              40,
              () => {
                advanceStep(3, () => {
                  if (isDebugRef.current) console.log('[life] chain walk_then_act step 3 sitdown')
                  ensureSittingRef.current?.(token, () => {
                    advanceStep(4, () => {
                      if (isDebugRef.current) console.log(`[life] chain walk_then_act step 4 ${actionX}`)
                      playOnceAnimationRef.current?.(token, actionX, () => {
                        poseRef.current = 'idle'
                        setPose('idle')
                        endChain('complete')
                      })
                    })
                  })
                })
              },
              (abortReason) => {
                endChain(abortReason)
              },
              { kind: 'walk_then_act' }
            )
          })
        })
      })
    } else if (chainId === 'run_burst') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain run_burst step 1 standup')
        ensureStandingRef.current?.(token, () => {
          const totalLegs = Math.floor(randBetween(1, 3.99))
          let currentLeg = 0
          runBurstDebugTrackingRef.current = true
          const runNextLeg = () => {
            if (chainTokenRef.current !== token) {
              runBurstDebugTrackingRef.current = false
              return
            }
            currentLeg += 1
            const isLastLeg = currentLeg === totalLegs
            if (isDebugRef.current) {
              console.log(`[life] chain run_burst step 2 run (leg ${currentLeg}/${totalLegs})`)
            }
            executeChainMoveRef.current(
              token,
              'run',
              [100, 260],
              RUN_PX_PER_CYCLE,
              [RUN_SPEED_MIN_PX_S, RUN_SPEED_MAX_PX_S],
              60,
              () => {
                if (currentLeg < totalLegs) {
                  runNextLeg()
                } else {
                  advanceStep(3, () => {
                    if (isDebugRef.current) console.log('[life] chain run_burst step 3 standidle')
                    runBurstDebugTrackingRef.current = false
                    setWalkSpeedRate(1)
                    poseRef.current = 'standidle'
                    setPose('standidle')
                    waitForAnimShownRef.current?.('standidle', () => {
                      chainLater(() => {
                        advanceStep(4, () => {
                          if (isDebugRef.current) console.log('[life] chain run_burst step 4 sitdown')
                          ensureSittingRef.current?.(token, () => {
                            endChain('complete')
                          })
                        })
                      }, randBetween(1000, 2000))
                    })
                  })
                }
              },
              (abortReason) => {
                runBurstDebugTrackingRef.current = false
                endChain(abortReason)
              },
              {
                holdPose: !isLastLeg,
                skipStartAccent: currentLeg > 1
              }
            )
          }
          runNextLeg()
        })
      })
    } else if (chainId === 'lookaround') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain lookaround step 1 lookaround')
        playOnceAnimationRef.current?.(token, 'lookaround', () => {
          poseRef.current = 'idle'
          setPose('idle')
          endChain('complete')
        })
      })
    } else if (chainId === 'tailflick') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain tailflick step 1 tailflick')
        playOnceAnimationRef.current?.(token, 'tailflick', () => {
          poseRef.current = 'idle'
          setPose('idle')
          endChain('complete')
        })
      })
    } else if (chainId === 'nap_in_place') {
      advanceStep(1, () => {
        if (isDebugRef.current) console.log('[life] chain nap_in_place step 1 sleep')
        setWalkMs(0)
        poseRef.current = 'sleep'
        setPose('sleep')
        endChain('complete')
      })
    } else if (chainId === 'nap_elsewhere') {
      advanceStep(1, () => {
        ensureStandingRef.current?.(token, () => {
          const geom = displayGeometryRef.current
          if (!geom) {
            endChain('no displayGeometry')
            return
          }
          const minX = geom.minCatX
          const maxX = geom.maxCatX
          const currentX = posRef.current.x
          let napTargetX

          const roomLeft = currentX - minX
          const roomRight = maxX - currentX

          if (roomLeft >= 150 && roomRight >= 150) {
            const goLeft = Math.random() < 0.5
            napTargetX = goLeft
              ? randBetween(minX, currentX - 150)
              : randBetween(currentX + 150, maxX)
          } else if (roomRight >= 150) {
            napTargetX = randBetween(currentX + 150, maxX)
          } else if (roomLeft >= 150) {
            napTargetX = randBetween(minX, currentX - 150)
          } else {
            napTargetX = roomRight > roomLeft ? maxX : minX
          }

          advanceStep(2, () => {
            if (isDebugRef.current) console.log('[life] chain nap_elsewhere step 2 walk')
            executeChainMoveRef.current(
              token,
              'walk',
              { targetX: napTargetX },
              WALK_PX_PER_CYCLE,
              [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
              40,
              () => {
                advanceStep(3, () => {
                  if (isDebugRef.current) console.log('[life] chain nap_elsewhere step 3 sitdown')
                  ensureSittingRef.current?.(token, () => {
                    advanceStep(4, () => {
                      if (isDebugRef.current) console.log('[life] chain nap_elsewhere step 4 sleep')
                      setWalkMs(0)
                      poseRef.current = 'sleep'
                      setPose('sleep')
                      endChain('complete')
                    })
                  })
                })
              },
              (abortReason) => {
                endChain(abortReason)
              },
              { kind: 'nap' }
            )
          })
        })
      })
    } else {
      if (isDebugRef.current) console.log(`[life] chain ${chainId} abort unknown chain id`)
      isChainActiveRef.current = false
      activeChainIdRef.current = null
      return false
    }

    return true
  }, [falling, isReminder, notificationVisible, chatState])

  startLifeChainRef.current = startLifeChain

  const prevChatStateRef = useRef(chatState)
  useEffect(() => {
    if (prevChatStateRef.current !== 'reply' && chatState === 'reply') {
      moodHandleChatReply()
    }
    prevChatStateRef.current = chatState
  }, [chatState, moodHandleChatReply])

  const performCareAction = useCallback((actionType, isDebugOverride = false, { isThirstCare = false } = {}) => {
    if (!['eat', 'drink'].includes(actionType)) {
      console.warn(`[life] care: unknown actionType '${actionType}'`)
      return
    }

    if (!isDebugOverride) {
      if (isCareActionRef.current) {
        console.log(`[life] care ${actionType} ignored: care action already in progress`)
        return
      }
      if (draggingRef.current || dragPointerDownRef.current) {
        console.log(`[life] care ${actionType} ignored: dragging active`)
        return
      }
    }

    // Interrupt whatever she was doing (cancel typing timer/state cleanly)
    clearTimeout(typingRevertTimeoutRef.current)
    typingRevertTimeoutRef.current = null
    typingActiveRef.current = false
    cancelActiveZoomiesRef.current?.('care')
    cancelActiveLifeChainRef.current?.(`care_${actionType}`)
    const token = ++chainTokenRef.current
    careTokenRef.current = token
    isCareActionRef.current = true
    lastAnimSourceRef.current = `care:${actionType}`
    console.log(`[life] care ${actionType} start (token=${token})`)

    walkTweenRef.current = null
    setWalkMs(0)
    setWalkSpeedRate(1)
    clearTimeout(roamTimeoutRef.current)
    clearTimeout(idleBehaviorTimeoutRef.current)
    clearTimeout(eatTimeoutRef.current)
    if (!wakingUpRef.current) {
      if (oneShotTimeoutRef.current) {
        clearTimeout(oneShotTimeoutRef.current)
        oneShotTimeoutRef.current = null
      }
      oneShotPoseRef.current = null
      setOneShotPose(null)
    }
    setIsHoveringHead(false)

    let isFinished = false

    const finishCare = (reason) => {
      if (isFinished || careTokenRef.current !== token || chainTokenRef.current !== token) return
      isFinished = true
      if (eatTimeoutRef.current) {
        clearTimeout(eatTimeoutRef.current)
        eatTimeoutRef.current = null
      }

      isCareActionRef.current = false
      postureRef.current = 'sit'
      lastSeatedTimeRef.current = Date.now()
      calmUntilRef.current = Math.max(calmUntilRef.current, Date.now() + NEED_POST_CALM_MS)
      lastAnimSourceRef.current = 'care_end'
      onClearRemark?.()
      poseRef.current = 'idle'
      setPose('idle')
      restartIdleVariantTimerRef.current?.('new')
      lastActivityEndRef.current = Date.now()

      if (actionType === 'eat') {
        onFeedComplete?.()
      } else if (actionType === 'drink' && isThirstCare) {
        onWaterComplete?.()
      }

      console.log(`[life] care ${actionType} end (${reason})`)
    }

    const runCareAnimation = () => {
      if (careTokenRef.current !== token || chainTokenRef.current !== token) return
      console.log(`[life] care ${actionType} posture: sitting ready`)

      // Wait for strip first frame to be shown
      waitForAnimShownRef.current?.(actionType, () => {
        if (careTokenRef.current !== token || chainTokenRef.current !== token) return
        console.log(`[life] care ${actionType} strip shown: ${actionType}`)
      })

      // Audio & speech bubble
      if (actionType === 'eat') {
        onEatStart?.()
        onTriggerRemark?.('Yum!')
        moodAddAffection?.(3)
      } else if (actionType === 'drink') {
        if (isThirstCare) {
          moodAddAffection?.(3)
        } else {
          const now = Date.now()
          if (now - lastDrinkAffectionTimeRef.current >= 3 * 60 * 1000) {
            lastDrinkAffectionTimeRef.current = now
            moodAddAffection?.(2)
          }
        }
        onTriggerRemark?.('Cheers!')
      }

      // Safety net timeout (must pass companionId so dog uses dog timings)
      const animDuration = getAnimationDuration(actionType, catAnimationSpeed, 800, companionRef.current.id) || (actionType === 'drink' ? 5000 : 6000)
      clearTimeout(eatTimeoutRef.current)
      eatTimeoutRef.current = setTimeout(() => {
        eatTimeoutRef.current = null
        finishCare('timeout_safety')
      }, animDuration + 1500)

      playOnceAnimationRef.current?.(token, actionType, () => {
        if (eatTimeoutRef.current) {
          clearTimeout(eatTimeoutRef.current)
          eatTimeoutRef.current = null
        }
        finishCare('complete')
      })
    }

    const prepareAndRun = () => {
      if (careTokenRef.current !== token || chainTokenRef.current !== token) return
      ensureSittingRef.current?.(token, runCareAnimation)
    }

    if (poseRef.current === 'sleep' || wakingUpRef.current) {
      suppressWakeStretchRef.current = true
      wakeTo('idle', () => {
        suppressWakeStretchRef.current = false
        prepareAndRun()
      }, 'care')
    } else {
      prepareAndRun()
    }
  }, [wakeTo, onEatStart, onFeedComplete, onWaterComplete, onTriggerRemark, onClearRemark, moodAddAffection, catAnimationSpeed])
  performCareActionRef.current = performCareAction

  const playMeow = useCallback((reason, isOverride = false) => {
    const cooldownMs = (reason === 'reminder' || reason === 'hunger' || reason === 'need_escalation') ? 4000 : 12000
    if (!shouldPlayMeow({
      isOverride,
      pose: poseRef.current,
      dragging: draggingRef.current,
      dragPointerDown: dragPointerDownRef.current,
      falling: fallingRef.current || Boolean(fallRafRef.current),
      stayPut: stayPutRef.current,
      chatOpen: chatStateRef.current !== 'idle',
      reason,
      nowMs: Date.now(),
      lastMeowTimeMs: lastMeowTimeRef.current,
      paused,
      settings: settingsRef.current,
    })) {
      return
    }

  const played = playSound(companionRef.current.voiceSound || 'meow', {
      settings: settingsRef.current,
      paused,
      isAsleep: poseRef.current === 'sleep',
      isDragging: draggingRef.current || dragPointerDownRef.current,
      isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
      isStayPut: stayPutRef.current,
      chatOpen: chatStateRef.current !== 'idle',
      reason,
      isOverride,
      cooldownMs,
    })
    if (played && companionRef.current.id === 'dog' && poseRef.current === 'idle') {
      playOneShotRef.current?.('bark')
    }
    if (played) {
      lastMeowTimeRef.current = Date.now()
      if (isDebugRef.current) {
        console.log(`[life] meow ${reason}`)
      }
    }
  }, [paused])
  playMeowRef.current = playMeow

  const performReaction = useCallback((reactionType, reason, isOverride = false) => {
    if (!['sad', 'annoyed'].includes(reactionType)) {
      console.warn(`[life] react: unknown reaction '${reactionType}'`)
      return false
    }

    if (!isOverride) {
      if (isCareActionRef.current) return false
      if (isReactionActiveRef.current) return false
      if (draggingRef.current || dragPointerDownRef.current) return false
      if (poseRef.current === 'sleep') return false
      if (poseRef.current === 'typing' || poseRef.current === 'typingfast') return false
      if (isReminder) return false

      const isExplicitTrigger = reason === 'hunger_later' || reason === 'no_interaction' || reason === 'wake_click' || reason === 'knockoff_aborted'
      if (isChainActiveRef.current && !isExplicitTrigger) return false

      const now = Date.now()
      const lastTime = lastReactionTimesRef.current[reactionType] || 0
      const cooldown = isExplicitTrigger ? REACTION_COOLDOWN_EVENT_MS : REACTION_COOLDOWN_IDLE_MS
      if (now - lastTime < cooldown) return false
    } else {
      if (isCareActionRef.current || isReactionActiveRef.current || draggingRef.current || dragPointerDownRef.current || poseRef.current === 'sleep' || poseRef.current === 'typing' || poseRef.current === 'typingfast' || isReminder) {
        return false
      }
    }

    cancelActiveLifeChainRef.current?.(`react_${reactionType}`)
    const token = ++chainTokenRef.current
    reactionTokenRef.current = token
    isReactionActiveRef.current = true
    lastAnimSourceRef.current = `reaction:${reactionType}`
    lastReactionTimesRef.current[reactionType] = Date.now()

    console.log(`[life] react ${reactionType} (${reason})`)
    console.log(`[life] react ${reactionType} start (reason=${reason}, token=${token})`)

    walkTweenRef.current = null
    setWalkMs(0)
    setWalkSpeedRate(1)
    clearTimeout(roamTimeoutRef.current)
    clearTimeout(idleBehaviorTimeoutRef.current)
    clearTimeout(eatTimeoutRef.current)
    if (oneShotTimeoutRef.current) {
      clearTimeout(oneShotTimeoutRef.current)
      oneShotTimeoutRef.current = null
    }
    oneShotPoseRef.current = null
    setOneShotPose(null)
    setIsHoveringHead(false)

    let isFinished = false

    const finishReaction = (finishReason) => {
      if (isFinished || reactionTokenRef.current !== token || chainTokenRef.current !== token) return
      isFinished = true
      if (reactionTimeoutRef.current) {
        clearTimeout(reactionTimeoutRef.current)
        reactionTimeoutRef.current = null
      }

      isReactionActiveRef.current = false
      postureRef.current = 'sit'
      lastSeatedTimeRef.current = Date.now()
      if (reason === 'need_ignored') {
        calmUntilRef.current = Math.max(calmUntilRef.current, Date.now() + NEED_POST_CALM_MS)
      }
      lastAnimSourceRef.current = 'reaction_end'
      poseRef.current = 'idle'
      setPose('idle')
      restartIdleVariantTimerRef.current?.('new')
      lastActivityEndRef.current = Date.now()

      console.log(`[life] react ${reactionType} end (${finishReason})`)
    }

    const runReactionAnimation = () => {
      if (reactionTokenRef.current !== token || chainTokenRef.current !== token) return
      console.log(`[life] react ${reactionType} posture: sitting ready`)

      waitForAnimShownRef.current?.(reactionType, () => {
        if (reactionTokenRef.current !== token || chainTokenRef.current !== token) return
        console.log(`[life] react ${reactionType} strip shown: ${reactionType}`)
      })

      const animDuration = getAnimationDuration(reactionType, catAnimationSpeed, 800, companionRef.current.id) || 2670
      clearTimeout(reactionTimeoutRef.current)
      reactionTimeoutRef.current = setTimeout(() => {
        reactionTimeoutRef.current = null
        finishReaction('timeout_safety')
      }, animDuration + 1500)

      playOnceAnimationRef.current?.(token, reactionType, () => {
        if (reactionTimeoutRef.current) {
          clearTimeout(reactionTimeoutRef.current)
          reactionTimeoutRef.current = null
        }
        finishReaction('complete')
      })
    }

    ensureSittingRef.current?.(token, runReactionAnimation)
    return true
  }, [isReminder, catAnimationSpeed])
  performReactionRef.current = performReaction

  const handleFeedTrigger = useCallback(() => {
    if (hungerState === 'ACTIVE') {
      if (onFeed) onFeed()
      performCareAction('eat')
    }
  }, [hungerState, onFeed, performCareAction])

  const handleWaterTrigger = useCallback(() => {
    if (thirstState === 'ACTIVE') {
      if (onWater) onWater()
      performCareAction('drink', false, { isThirstCare: true })
    }
  }, [thirstState, onWater, performCareAction])

  const handleBuiltInLeftClick = useCallback(() => {
    lastInteractRef.current = Date.now()
    if (poseRef.current === 'sleep') {
      const rollAnnoyed = Math.random() < 0.50
      if (rollAnnoyed) {
        suppressWakeStretchRef.current = true
        wakeTo('idle', () => {
          suppressWakeStretchRef.current = false
          setRoamEpoch((n) => n + 1)
          performReactionRef.current?.('annoyed', 'wake_click')
        }, 'click')
      } else {
        wakeTo('idle', () => {
          setRoamEpoch((n) => n + 1)
        }, 'click')
      }
      onWakeUpClick?.()
    } else if (thirstState === 'ACTIVE' && (activeNeedCard === 'thirst' || hungerState !== 'ACTIVE')) {
      handleWaterTrigger()
    } else if (hungerState === 'ACTIVE') {
      handleFeedTrigger()
    } else {
      triggerAccentRef.current('is-stretch')
      onLeftClickReact?.()
      if (Math.random() < 0.40) {
        playMeowRef.current?.('click')
      }
    }
  }, [hungerState, thirstState, activeNeedCard, handleFeedTrigger, handleWaterTrigger, wakeTo, onWakeUpClick, onLeftClickReact])

  const executeDoubleClickAction = useCallback((action) => {
    lastInteractRef.current = Date.now()
    switch (action) {
      case 'chat':
        console.log('[chat] mascot double-click action triggered')
        if (onChatOpen) onChatOpen()
        break
      case 'settings':
        if (window.api?.openSettings) window.api.openSettings()
        break
      case 'none':
      default:
        break
    }
  }, [onChatOpen])

  const prevFeedSignalRef = useRef(feedSignal)
  useEffect(() => {
    if (prevFeedSignalRef.current !== feedSignal) {
      prevFeedSignalRef.current = feedSignal
      performCareAction('eat')
    }
  }, [feedSignal, performCareAction])

  const prevWaterSignalRef = useRef(waterSignal)
  useEffect(() => {
    if (prevWaterSignalRef.current !== waterSignal) {
      prevWaterSignalRef.current = waterSignal
      performCareAction('drink', false, { isThirstCare: true })
    }
  }, [waterSignal, performCareAction])

  const pendingDrinkRef = useRef(false)
  const pendingDrinkTimerRef = useRef(null)

  const prevDrinkSignalRef = useRef(drinkSignal)
  useEffect(() => {
    if (prevDrinkSignalRef.current !== drinkSignal) {
      prevDrinkSignalRef.current = drinkSignal
      if (isReminder) {
        pendingDrinkRef.current = true
        if (pendingDrinkTimerRef.current) clearTimeout(pendingDrinkTimerRef.current)
        pendingDrinkTimerRef.current = setTimeout(() => {
          if (pendingDrinkRef.current) {
            pendingDrinkRef.current = false
            performCareAction('drink')
          }
        }, 350)
      } else {
        performCareAction('drink')
      }
    }
  }, [drinkSignal, isReminder, performCareAction])

  useEffect(() => {
    if (!isReminder && pendingDrinkRef.current) {
      pendingDrinkRef.current = false
      if (pendingDrinkTimerRef.current) {
        clearTimeout(pendingDrinkTimerRef.current)
        pendingDrinkTimerRef.current = null
      }
      performCareAction('drink')
    }
  }, [isReminder, performCareAction])

  useEffect(() => {
    return () => {
      if (pendingDrinkTimerRef.current) {
        clearTimeout(pendingDrinkTimerRef.current)
      }
    }
  }, [])

  const prevReminderStateRef = useRef(reminderState)
  useEffect(() => {
    if (prevReminderStateRef.current !== reminderState) {
      if (reminderState === REMINDER_STATE?.ACTIVE) {
        playMeowRef.current?.('reminder')
      }
      prevReminderStateRef.current = reminderState
    }
  }, [reminderState, REMINDER_STATE])

  const prevNeedLaterSignalsRef = useRef({ hunger: hungerLaterSignal, thirst: thirstLaterSignal })
  useEffect(() => {
    const prev = prevNeedLaterSignalsRef.current
    const hungerTriggered = prev.hunger !== hungerLaterSignal && hungerLaterSignal > 0
    const thirstTriggered = prev.thirst !== thirstLaterSignal && thirstLaterSignal > 0
    prevNeedLaterSignalsRef.current = { hunger: hungerLaterSignal, thirst: thirstLaterSignal }

    if (hungerTriggered || thirstTriggered) {
      if (Math.random() < 0.60) {
        if (hungerLaterTimeoutRef.current) {
          clearTimeout(hungerLaterTimeoutRef.current)
        }
        hungerLaterTimeoutRef.current = setTimeout(() => {
          hungerLaterTimeoutRef.current = null
          if (draggingRef.current || dragPointerDownRef.current) return
          performReactionRef.current?.('sad', hungerTriggered ? 'hunger_later' : 'thirst_later')
        }, 400)
      }
    }
    return () => {
      if (hungerLaterTimeoutRef.current) {
        clearTimeout(hungerLaterTimeoutRef.current)
        hungerLaterTimeoutRef.current = null
      }
    }
  }, [hungerLaterSignal, thirstLaterSignal])

  // ── Ignored Hunger/Thirst escalation (meows + cursor walking only; no swat/jump) ──
  useEffect(() => {
    if (!escalationDecision.canPester || !escalationDecision.meowIntervalMs) {
      return undefined
    }
    playMeowRef.current?.('need_escalation')
    const id = setInterval(() => {
      if (!escalationDecisionRef.current?.canPester) return
      playMeowRef.current?.('need_escalation')
    }, escalationDecision.meowIntervalMs)
    return () => clearInterval(id)
  }, [escalationDecision.canPester, escalationDecision.meowIntervalMs, escalationDecision.stage])

  useEffect(() => {
    escalationFollowBusyRef.current = false
    lastEscalationCursorXRef.current = null
    if (!escalationDecision.canPester || !escalationDecision.canWalk) {
      return undefined
    }
    const thresholds = getNeedEscalationThresholds(fastTimings)
    let cancelled = false

    const tick = async () => {
      if (cancelled) return
      const dec = escalationDecisionRef.current
      if (!dec?.canPester || !dec?.canWalk) return
      if (
        escalationFollowBusyRef.current ||
        walkTweenRef.current ||
        isChainActiveRef.current ||
        oneShotPoseRef.current ||
        isCareActionRef.current ||
        draggingRef.current ||
        dragPointerDownRef.current ||
        fallingRef.current ||
        fallRafRef.current ||
        pausedRef.current ||
        stayPutRef.current ||
        wakingUpRef.current ||
        poseRef.current === 'sleep' ||
        isReminderRef.current ||
        chatStateRef.current !== 'idle' ||
        !window.api?.getCursorOffset
      ) {
        return
      }
      const offset = await window.api.getCursorOffset().catch(() => null)
      if (cancelled || !offset || typeof offset.x !== 'number' || typeof offset.y !== 'number') return
      const decAfter = escalationDecisionRef.current
      if (!decAfter?.canPester || !decAfter?.canWalk) return

      const geom = displayGeometryRef.current
      if (!geom) return
      const relX = offset.x
      const cursorWorldX = posRef.current.x + relX

      // Follow cursor horizontally only if cursor moved meaningfully since last move
      if (
        Math.abs(relX) >= 70 &&
        (lastEscalationCursorXRef.current == null || Math.abs(cursorWorldX - lastEscalationCursorXRef.current) >= 140)
      ) {
        const targetX = clamp(cursorWorldX, geom.minCatX, geom.maxCatX)
        if (Math.abs(targetX - posRef.current.x) >= 35) {
          escalationFollowBusyRef.current = true
          lastEscalationCursorXRef.current = cursorWorldX
          ensureStandingRef.current?.(null, () => {
            if (
              cancelled ||
              !escalationDecisionRef.current?.canPester ||
              !escalationDecisionRef.current?.canWalk ||
              pausedRef.current ||
              stayPutRef.current
            ) {
              escalationFollowBusyRef.current = false
              return
            }
            performMovementRef.current?.({
              kind: 'escalation',
              anim: 'walk',
              distanceOrTarget: { targetX },
              forcedDir: targetX < posRef.current.x ? 'left' : 'right',
              speedRange: [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
              edgeMargin: MARGIN,
              onArrive: () => {
                ensureSittingRef.current?.(null, () => {
                  escalationFollowBusyRef.current = false
                })
              },
              onAbort: () => {
                escalationFollowBusyRef.current = false
              },
            })
          })
          return
        }
      }
    }

    const id = setInterval(tick, thresholds.cursorPollMs)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [escalationDecision.canPester, escalationDecision.canWalk, activeNeedCard, fastTimings])

  useEffect(() => {
    const checkInterval = limitBackgroundCpu ? 30000 : 15000
    const interval = setInterval(() => {
      const now = Date.now()
      const idleTime = now - lastInteractRef.current
      const sinceLastSad = now - lastLongNoInteractSadTimeRef.current
      if (idleTime >= 20 * 60 * 1000 && sinceLastSad >= 20 * 60 * 1000) {
        const started = performReactionRef.current?.('sad', 'no_interaction')
        if (started) {
          lastLongNoInteractSadTimeRef.current = now
        }
      }
    }, checkInterval)
    return () => clearInterval(interval)
  }, [limitBackgroundCpu])

  // ── Chat animations ────────────────────────────────────────────────────────
  const chatCatAnimationsRef = useRef(chatCatAnimations)
  chatCatAnimationsRef.current = chatCatAnimations
  const chatAnimPhaseRef = useRef(chatAnimPhase)
  chatAnimPhaseRef.current = chatAnimPhase
  const chatAnimTokenRef = useRef(0)
  const chatDoneTimerRef = useRef(null)

  const isChatAnimBlocked = useCallback(() => {
    return (
      !chatCatAnimationsRef.current ||
      isReminder ||
      isCareActionRef.current ||
      poseRef.current === 'eat' ||
      poseRef.current === 'drink' ||
      draggingRef.current ||
      poseRef.current === 'sleep' ||
      wakingUpRef.current ||
      poseRef.current === 'typing' ||
      poseRef.current === 'typingfast'
    )
  }, [isReminder])
  const isChatAnimBlockedRef = useRef(isChatAnimBlocked)
  isChatAnimBlockedRef.current = isChatAnimBlocked

  const triggerChatAnimPhase = useCallback((phase) => {
    if (isDebugRef.current) {
      console.log(`[chat-anim] phase: ${phase}`)
    }
    chatAnimPhaseRef.current = phase
    if (chatDoneTimerRef.current) {
      clearTimeout(chatDoneTimerRef.current)
      chatDoneTimerRef.current = null
    }

    if (phase === 'done') {
      chatAnimTokenRef.current += 1
      chatDoneTimerRef.current = setTimeout(() => {
        chatDoneTimerRef.current = null
        if (poseRef.current === 'curious' || poseRef.current === 'purr' || poseRef.current === 'talk') {
          setPose('idle')
          postureRef.current = 'sit'
        }
      }, 200)
      return
    }

    if (isChatAnimBlocked()) {
      if (isDebugRef.current) {
        console.log('[chat-anim] blocked by active state or pose')
      }
      return
    }

    const gate = resolveAnimationRequestGate({
      isTranslating: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
      requestedAnim: 'curious',
      source: 'chat',
    })
    if (gate.decision === 'cancel_tween_first') {
      clearWalkTweenRef.current?.({ reason: 'chat', resetPose: true })
    }
    cancelActiveLifeChainRef.current?.('chat_anim')
    const token = ++chatAnimTokenRef.current

    if (phase === 'sending') {
      ensureSittingRef.current?.(null, () => {
        if (token !== chatAnimTokenRef.current || isChatAnimBlocked()) return
        setPose('curious')
        postureRef.current = 'sit'
      })
    } else if (phase === 'thinking') {
      if (poseRef.current !== 'curious') {
        ensureSittingRef.current?.(null, () => {
          if (token !== chatAnimTokenRef.current || isChatAnimBlocked()) return
          setPose('purr')
          postureRef.current = 'sit'
        })
      }
    } else if (phase === 'replying') {
      ensureSittingRef.current?.(null, () => {
        if (token !== chatAnimTokenRef.current || isChatAnimBlocked()) return
        setPose('talk')
        postureRef.current = 'sit'
      })
    }
  }, [isChatAnimBlocked])

  const triggerChatAnimPhaseRef = useRef(triggerChatAnimPhase)
  triggerChatAnimPhaseRef.current = triggerChatAnimPhase

  useEffect(() => {
    if (!chatCatAnimations && chatAnimPhase !== 'done') return
    triggerChatAnimPhase(chatAnimPhase)
  }, [chatAnimPhase, chatCatAnimations, triggerChatAnimPhase])

  useEffect(() => {
    if (pendingKnockoffAnnoyedRef.current && pose === 'idle' && postureRef.current === 'sit' && !dragging && !isCareActionRef.current && !isReactionActiveRef.current) {
      const timer = setTimeout(() => {
        if (pendingKnockoffAnnoyedRef.current && poseRef.current === 'idle' && postureRef.current === 'sit' && !draggingRef.current && !isCareActionRef.current && !isReactionActiveRef.current) {
          pendingKnockoffAnnoyedRef.current = false
          performReactionRef.current?.('annoyed', 'knockoff_aborted')
        }
      }, 300)
      return () => clearTimeout(timer)
    }
  }, [pose, dragging])

  // Wake cat from sleep when music starts playing and manage sleep timer
  const prevMediaPlayingStateRef = useRef(mediaPlaying)
  useEffect(() => {
    const wasPlaying = prevMediaPlayingStateRef.current
    prevMediaPlayingStateRef.current = mediaPlaying

    if (mediaPlaying) {
      lastInteractRef.current = Date.now()
      lastActivityRef.current = Date.now()
      if (poseRef.current === 'sleep' || pose === 'sleep' || wakingUpRef.current) {
        pendingWakeReasonRef.current = 'media'
        suppressWakeStretchRef.current = true
        wakeTo('idle', () => {
          suppressWakeStretchRef.current = false
        }, 'media')
      }
    } else if (wasPlaying && !mediaPlaying) {
      // Music stopped: restart sleep timer counting from this moment
      lastInteractRef.current = Date.now()
      lastActivityRef.current = Date.now()
    }
  }, [mediaPlaying, pose, wakeTo])

  const isAsleep = pose === 'sleep'
  useEffect(() => {
    onSleepChange?.(isAsleep)
  }, [isAsleep, onSleepChange])

  // Squash on jump/pomodoro celebration landing
  const prevCelebratingRef = useRef(pomodoroCelebrating)
  useEffect(() => {
    if (prevCelebratingRef.current && !pomodoroCelebrating) {
      triggerAccent('is-squash')
    }
    prevCelebratingRef.current = pomodoroCelebrating
  }, [pomodoroCelebrating, triggerAccent])


  // ── Ensure cat falls if spawned in the air ──
  useEffect(() => {
    if (!displayGeometry) return
    requestAnimationFrame(() => {
      if (draggingRef.current || fallRafRef.current || pausedRef.current) return;
      const { x: clampedX, y: floorY } = clampToViewport(posRef.current.x, 999999)
      if (clampedX !== posRef.current.x) {
        posRef.current = { x: clampedX, y: posRef.current.y }
        setX(clampedX)
        dragTargetRef.current = { ...posRef.current }
        if (posRef.current.y >= floorY - 5 && posRef.current.y <= floorY + 5) {
          sendWindowMoveRef.current?.(clampedX, posRef.current.y, 'window_sync')
        }
      }
      if (posRef.current.y < floorY - 5) {
        console.log(`[move] start source=spawn_fall from=(${Math.round(posRef.current.x)},${Math.round(posRef.current.y)}) to=(${Math.round(posRef.current.x)},${Math.round(floorY)})`)
        setFalling(true)
        poseRef.current = 'fall'
        setPose('fall')
        fallVelocityRef.current = 0
        justDroppedRef.current = true
        fallRafRef.current = true
        fallHandleRef.current = runGravityDropFall({
          startX: posRef.current.x,
          startY: posRef.current.y,
          getFloorY: (cx) => clampToViewport(cx, 999999).y,
          shouldAbort: () => draggingRef.current || dragPointerDownRef.current || isBigTreatmentRef.current || pausedRef.current,
          onFrame: (cx, ny) => {
            posRef.current = { x: cx, y: ny }
            setY(ny)
            dragTargetRef.current = { ...posRef.current }
          },
          onLand: (cx, ny) => {
            posRef.current = { x: cx, y: ny }
            setY(ny)
            dragTargetRef.current = { ...posRef.current }
            setFalling(false)
            triggerAccentRef.current('is-squash')
            setRoamEpoch((n) => n + 1)
            fallRafRef.current = null
            fallHandleRef.current = null
            const landAnim = companionRef.current.landAnim
            if (landAnim && playOnceAnimationRef.current) {
              playOnceAnimationRef.current(null, landAnim, () => {
                poseRef.current = 'idle'
                setPose('idle')
              })
            } else {
              poseRef.current = 'idle'
              setPose('idle')
            }
          },
          onAbort: () => {
            setFalling(false)
            fallRafRef.current = null
            fallHandleRef.current = null
          },
          sendMove: (rx, ry, kind) => sendWindowMoveRef.current?.(rx, ry, kind),
          setDropFallState: (active, opts) => window.api?.setDropFallState?.(active, opts),
          persistPosition: (px, py) => window.api?.persistPosition?.(px, py),
        })
      } else if (posRef.current.y > floorY + 5) {
        // Below floor (stale saved position from old geometry) — snap up
        posRef.current = { x: posRef.current.x, y: floorY }
        setY(floorY)
        dragTargetRef.current = { ...posRef.current }
        sendWindowMoveRef.current?.(posRef.current.x, floorY, 'window_sync')
        triggerAccentRef.current('is-squash')
        setRoamEpoch((n) => n + 1)
        window.api?.persistPosition?.(posRef.current.x, floorY)
      }
    })
  }, [clampToViewport, isReminder, displayGeometry])
  // ── Typing Activity Listener ──────────────────────────────────────────────
  useEffect(() => {
    const unsub = window.api.on('typing:activity', () => {
      const now = Date.now()
      recordGlobalActivityRef.current('typing', now)
      const isHiddenNow = pausedRef.current
      const isDraggingNow = draggingRef.current || dragPointerDownRef.current
      const isFallingNow = fallingRef.current || Boolean(fallRafRef.current)
      const chatOpenNow = chatStateRef.current !== 'idle'
      const wakeRoll = resolveTypingWakeRoll({
        isAsleep: poseRef.current === 'sleep',
        isWakingUp: wakingUpRef.current,
        isHidden: isHiddenNow,
        isDragging: isDraggingNow,
        isDropFalling: isFallingNow,
        chatOpen: chatOpenNow,
        activeCard: activeCardTierRef.current,
        lastRollAt: lastTypingWakeRollAtRef.current,
        nowMs: now,
      })
      if (wakeRoll.rolled) {
        lastTypingWakeRollAtRef.current = now
      }
      const animPerm = evaluateAnimationPermission({
        isHidden: isHiddenNow,
        isDragging: isDraggingNow,
        isDropFalling: isFallingNow,
        isStayPut: stayPutRef.current,
        isAsleep: poseRef.current === 'sleep' || wakingUpRef.current,
        typingWakeAllowed: wakeRoll.wakeAllowed,
        chatOpen: chatOpenNow,
        activeCard: activeCardTierRef.current,
        escalationCanPester: escalationDecisionRef.current?.canPester,
        kind: 'reaction_typing',
      })
      if (!animPerm.allowed || pomodoroCelebrating || escalationDecisionRef.current?.canPester) {
        return
      }
      
      // Do not interrupt higher-priority care, reactions, reminders, drag, or fall
      if (
        isCareActionRef.current ||
        isReactionActiveRef.current ||
        isReminder ||
        draggingRef.current ||
        dragPointerDownRef.current ||
        fallingRef.current ||
        ['eat', 'drink', 'pet', 'purr', 'play', 'toyplay'].includes(poseRef.current)
      ) {
        if (isDebugRef.current) {
          console.log(`[anim] ${companionRef.current.id} blocked typing reason=${isCareActionRef.current ? 'care_active' : isReactionActiveRef.current ? 'reaction_active' : isReminder ? 'reminder_active' : 'higher_priority'}`)
        }
        return
      }
      cancelActiveZoomiesRef.current?.('typing')

      // Keep events for 1000ms for rate calculation
      typingEventsRef.current = typingEventsRef.current.filter(t => now - t < 1000)
      typingEventsRef.current.push(now)
      lastTypingEventTimeRef.current = now

      lastInteractRef.current = now

      // Defer typing animation while a movement tween is translating (I6)
      const typingGate = resolveAnimationRequestGate({
        isTranslating: Boolean(walkTweenRef.current || activeMoveHandleRef.current),
        requestedAnim: 'typing',
        source: 'typing',
      })
      if (typingGate.decision === 'defer') {
        return
      }

      // Switch to typing or typingfast based on event frequency in the last 1000ms
      const rate = typingEventsRef.current.length

      // Hysteresis: escalate at > 12, de-escalate at < 8
      let targetPose = poseRef.current
      if (poseRef.current === 'typingfast') {
        if (rate < 8) targetPose = 'typing'
      } else {
        targetPose = rate > 12 ? 'typingfast' : 'typing'
      }

      const scheduleTypingRevert = () => {
        clearTimeout(typingRevertTimeoutRef.current)
        typingRevertTimeoutRef.current = setTimeout(() => {
          typingRevertTimeoutRef.current = null
          typingActiveRef.current = false
          typingCooldownUntilRef.current = Date.now() + TYPING_POST_IDLE_WAIT_MS
          if (poseRef.current === 'typing' || poseRef.current === 'typingfast') {
            lastAnimSourceRef.current = 'typing_end'
            poseRef.current = 'idle'
            setPose('idle')
          }
        }, TYPING_REVERT_MS)
      }

      if (poseRef.current === 'sleep' || wakingUpRef.current) {
        // Start the 3.5s revert timer ONLY once the typing pose actually begins after wake
        wakeTo(targetPose, () => {
          typingActiveRef.current = true
          scheduleTypingRevert()
        }, 'typing')
      } else if (!oneShotPoseRef.current) {
        typingActiveRef.current = true
        if (poseRef.current !== targetPose) {
          lastAnimSourceRef.current = 'typing'
          poseRef.current = targetPose
          setPose(targetPose)
        }
        scheduleTypingRevert()
      }
    })
    return unsub
  }, [isReminder, pomodoroCelebrating, wakeTo])

  // Walk tween is idle-only. Active drag writes pointer coords 1:1 in onDragMove.

  // ── Walk Tween (rAF trapezoid constant-speed + short end eases) ────────────
  useEffect(() => {
    let rafId

    const step = (now) => {
      if (roamBlockedRef.current) {
        const activeTween = walkTweenRef.current
        const allowChatSmoothStop =
          Boolean(activeTween) &&
          !isReminderRef.current &&
          !pomodoroCelebratingRef.current &&
          chatStateRef.current !== 'idle'
        if (allowChatSmoothStop) {
          if (isChainActiveRef.current) {
            cancelActiveLifeChainRef.current?.('chat_open')
          }
          if (!activeTween.cancelling && !activeTween.arrivedPendingPose) {
            beginSmoothWalkStopRef.current?.('chat_open')
          }
        } else {
          if (isChainActiveRef.current) {
            cancelActiveLifeChainRef.current?.('roam_blocked')
          }
          if (walkTweenRef.current?.kind === 'call' || activeCallIdRef.current != null) {
            activeCallIdRef.current = null
            window.api?.notifyCallWalkState?.(null)
          }
          clearWalkTweenRef.current?.({ reason: 'roam_blocked', resetPose: true })
          if (poseRef.current.startsWith('walk') || poseRef.current.startsWith('trot') || poseRef.current.startsWith('run')) {
            poseRef.current = 'idle'
            setPose('idle')
          }
        }
      }
      const tween = walkTweenRef.current
      if (tween && tween.epoch != null && tween.epoch !== movementEpochRef.current) {
        walkTweenRef.current = null
        liveWalkSpeedRef.current = 0
        setWalkMs(0)
        setWalkSpeedRate(1)
        rafId = requestAnimationFrame(step)
        return
      }
      if (tween && !draggingRef.current && !dragPointerDownRef.current) {
        if (tween.arrivedPendingPose) {
          // Final frame at targetX was already committed while in walk pose; now transition cleanly with dx === 0.
          const onComplete = tween.onComplete
          const cancelReason = tween.cancelReason
          emitWalkSummaryLog(tween, now)
          lastTweenEndedAtRef.current = now
          walkTweenRef.current = null
          if (cancelReason === 'chat_open') {
            liveWalkSpeedRef.current = 1
            setWalkMs(0)
            setWalkSpeedRate(1)
            postureRef.current = 'sit'
            lastSeatedTimeRef.current = Date.now()
            if (poseRef.current.startsWith('walk') || poseRef.current.startsWith('trot') || poseRef.current.startsWith('run')) {
              poseRef.current = 'idle'
              setPose('idle')
            }
            triggerAccentRef.current('is-squash')
            lastActivityEndRef.current = Date.now()
          } else if (onComplete) {
            onComplete()
          } else {
            liveWalkSpeedRef.current = 1
            setWalkMs(0)
            setWalkSpeedRate(1)
            if (postureRef.current === 'stand') {
              poseRef.current = 'standidle'
              setPose('standidle')
            } else if (poseRef.current.startsWith('walk') || poseRef.current.startsWith('trot') || poseRef.current.startsWith('run')) {
              poseRef.current = 'idle'
              setPose('idle')
            }
            triggerAccentRef.current('is-squash')
            lastActivityEndRef.current = Date.now()
          }
          rafId = requestAnimationFrame(step)
          return
        }

        if (tween.cancelling) {
          const stopElapsed = Math.max(0, now - tween.cancelStartNow)
          const stopDur = Math.max(1, tween.cancelDuration)
          const u = Math.min(1, stopElapsed / stopDur)
          const decelFrac = 1 - (1 - u) * (1 - u)
          const stopX = tween.cancelStartX + (tween.cancelTargetX - tween.cancelStartX) * decelFrac
          const stopSpan = Math.abs(tween.cancelTargetX - tween.cancelStartX)
          const speedPxPerSec = (2 * stopSpan * (1 - u)) / (stopDur / 1000)

          const strideL = Math.max(1, tween.strideL || WALK_PX_PER_CYCLE)
          const baseFps = tween.baseFps || 12
          const totalFrames = tween.totalFrames || 8
          const cyclesPerSec = speedPxPerSec / strideL
          const rate = clamp(cyclesPerSec / (baseFps / totalFrames), 0, 4.0)
          liveWalkSpeedRef.current = rate
          setWalkSpeedRate(rate)

          const dtMs = Math.max(0, now - (tween.lastTickNow || tween.cancelStartNow))
          tween.cyclesAccum = (tween.cyclesAccum || 0) + (dtMs / 1000) * cyclesPerSec
          tween.lastTickNow = now
          tween.rafCount = (tween.rafCount || 0) + 1

          if (u >= 1) {
            const finalX = tween.cancelTargetX
            posRef.current = { x: finalX, y: posRef.current.y }
            tween.lastRenderedX = finalX
            tween.endReason = 'cancelled'
            setX(finalX)
            liveWalkSpeedRef.current = 0
            tween.targetX = finalX
            tween.dist = Math.abs(finalX - tween.startX)
            tween.arrivedPendingPose = true
            tween.endNow = now
          } else {
            posRef.current = { x: stopX, y: posRef.current.y }
            tween.lastRenderedX = stopX
            setX(stopX)
          }
          rafId = requestAnimationFrame(step)
          return
        }

        const higherPriorityBlocking = Boolean(
          draggingRef.current ||
          dragPointerDownRef.current ||
          fallingRef.current ||
          fallRafRef.current ||
          pausedRef.current ||
          isReminderRef.current ||
          poseRef.current === 'sleep' ||
          oneShotPoseRef.current
        )
        const guard = evaluateTranslatingGuard({
          isTranslating: true,
          currentDrawnAnim: currentDrawnAnimRef.current,
          isBlockedByHigherPriority: higherPriorityBlocking,
        })
        if (!guard.allowTranslate) {
          if (!tween.warnedWrongDrawnAnim) {
            tween.warnedWrongDrawnAnim = true
            console.warn(`[walk] WARN translating while drawn=${currentDrawnAnimRef.current} action=${guard.action}`)
          }
          if (guard.action === 'abort') {
            if (activeMoveHandleRef.current?.id === tween.moveId) {
              activeMoveHandleRef.current.cancel('anim_mismatch')
              activeMoveHandleRef.current = null
            } else {
              walkTweenRef.current = null
            }
            liveWalkSpeedRef.current = 0
            setWalkMs(0)
            setWalkSpeedRate(1)
            rafId = requestAnimationFrame(step)
            return
          }
          const expectedMovePose = tween.anim === 'walk'
            ? (tween.dir === 'left' ? 'walk-left' : 'walk-right')
            : (tween.dir === 'left' ? `${tween.anim}-left` : `${tween.anim}-right`)
          if (poseRef.current !== expectedMovePose) {
            poseRef.current = expectedMovePose
            setPose(expectedMovePose)
          }
          tween.lastTickNow = now
          rafId = requestAnimationFrame(step)
          return
        }

        const elapsed = Math.max(0, now - tween.startTime)
        const dtMs = Math.max(0, Math.min(100, now - (tween.lastTickNow || tween.startTime)))
        const targetX = tween.targetX
        let newX = targetX
        let effectiveSpeedPxS = 0
        let reachedTarget = false

        if (tween.rampFromSpeed != null || (tween.isDog && tween.enableArrivalStepDown)) {
          const rampStep = stepRampedMovement({
            currentX: tween.lastRenderedX,
            targetX,
            startSpeed: tween.rampFromSpeed ?? tween.rampToSpeed,
            targetSpeed: tween.rampToSpeed,
            elapsedMs: elapsed,
            dtMs,
            rampDurationMs: tween.rampDurationMs ?? SPEED_RAMP_DURATION_MS,
            supportsTrot: Boolean(tween.isDog),
            enableArrivalStepDown: Boolean(tween.enableArrivalStepDown),
          })
          newX = rampStep.newX
          effectiveSpeedPxS = rampStep.speedPxPerSec
          reachedTarget = rampStep.arrived

          if (tween.rampFromSpeed != null && !rampStep.ramping && !tween.rampDoneLogged) {
            tween.rampDoneLogged = true
            console.log(`[walk] ramp done speed=${tween.rampToSpeed.toFixed(1)}`)
          }
          if (rampStep.anim !== tween.anim) {
            console.log(`[walk] anim switch ${tween.anim}->${rampStep.anim} speed=${effectiveSpeedPxS.toFixed(1)} reason=ramp`)
            tween.anim = rampStep.anim
            const nextMovePose = rampStep.anim === 'walk'
              ? (tween.dir === 'left' ? 'walk-left' : 'walk-right')
              : (tween.dir === 'left' ? `${rampStep.anim}-left` : `${rampStep.anim}-right`)
            if (poseRef.current !== nextMovePose) {
              poseRef.current = nextMovePose
              setPose(nextMovePose)
            }
          }
        } else {
          const { fraction, speedPxPerSec } = evalTrapezoidTween(elapsed, tween.duration, tween.dist)
          newX = tween.startX + (targetX - tween.startX) * fraction
          effectiveSpeedPxS = speedPxPerSec
          reachedTarget = elapsed >= tween.duration
        }

        tween.currentSpeedPxS = effectiveSpeedPxS
        lastActiveWalkSpeedRef.current = effectiveSpeedPxS

        const strideL = Math.max(1, tween.strideL || WALK_PX_PER_CYCLE)
        const baseFps = tween.baseFps || 12
        const totalFrames = tween.totalFrames || 8
        const cyclesPerSec = effectiveSpeedPxS / strideL
        const rate = clamp(cyclesPerSec / (baseFps / totalFrames), 0, 4.0)
        liveWalkSpeedRef.current = rate
        setWalkSpeedRate(rate)

        if (tween.isDog && isDebugRef.current && now - (tween.lastMoveSampleAt || 0) >= 1000) {
          tween.lastMoveSampleAt = now
          const activeAnim = chooseMovementAnimForSpeed(effectiveSpeedPxS, tween.anim, 'idle')
          console.log(`[move] anim=${activeAnim} speed=${Math.round(effectiveSpeedPxS)} pos=${Math.round(newX)}`)
        }

        tween.cyclesAccum = (tween.cyclesAccum || 0) + (dtMs / 1000) * cyclesPerSec
        tween.lastTickNow = now
        tween.rafCount = (tween.rafCount || 0) + 1

        if (reachedTarget) {
          posRef.current = { x: targetX, y: posRef.current.y }
          tween.lastRenderedX = targetX
          tween.endReason = 'arrived'
          setX(targetX)
          liveWalkSpeedRef.current = 0
          tween.arrivedPendingPose = true
          tween.endNow = now
        } else {
          posRef.current = { x: newX, y: posRef.current.y }
          tween.lastRenderedX = newX
          setX(newX)
        }
      } else if (!draggingRef.current && !dragPointerDownRef.current && !fallingRef.current && !fallRafRef.current) {
        // Always-on runtime invariant watchdog (I2: walk-in-place heal)
        const inv = checkMovementInvariants(
          {
            isTranslating: false,
            tween: null,
            drawnAnim: currentDrawnAnimRef.current,
            dragging: draggingRef.current,
            falling: fallingRef.current,
            lastTweenEndedAtMs: lastTweenEndedAtRef.current,
            walkDrawnSinceMs: walkDrawnSinceRef.current,
          },
          now
        )
        if (inv && inv.invariant === 'I2') {
          if (now - lastInvariantLogAtRef.current >= 1000) {
            lastInvariantLogAtRef.current = now
            console.warn(
              formatInvariantViolationLog(
                { ...inv, action: 'heal' },
                {
                  tween: null,
                  pose: poseRef.current,
                  oneShotPose: oneShotPoseRef.current,
                  useHeadphones: Boolean(mediaPlayingRef.current),
                  idlePaused: effectiveIdlePausedRef.current,
                  dragging: draggingRef.current,
                  isReminder: isReminderRef.current,
                  mediaPlaying: mediaPlayingRef.current,
                }
              )
            )
          }
          walkDrawnSinceRef.current = null
          clearWalkTweenRef.current?.({ reason: 'invariant_i2_heal', resetPose: true })
        }
      }
      const isActivelyWalking = Boolean(walkTweenRef.current && !draggingRef.current && !dragPointerDownRef.current && !roamBlockedRef.current)
      if (isActivelyWalking) {
        if (!lastWalkReportRef.current.walking || now - lastWalkReportRef.current.at >= 400) {
          lastWalkReportRef.current = { at: now, walking: true }
          window.api?.reportWalkState?.({
            x: Math.round(posRef.current.x),
            y: Math.round(posRef.current.y),
            walking: true,
            pose: poseRef.current,
            paused: pausedRef.current,
            dragging: draggingRef.current,
          })
        }
      } else if (lastWalkReportRef.current.walking) {
        lastWalkReportRef.current = { at: now, walking: false }
        window.api?.reportWalkState?.({
          x: Math.round(posRef.current.x),
          y: Math.round(posRef.current.y),
          walking: false,
          pose: poseRef.current,
          paused: pausedRef.current,
          dragging: draggingRef.current,
        })
      }
      rafId = requestAnimationFrame(step)
    }
    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const effectiveIsBigTreatment = Boolean(isBigTreatment && !paused && chatState === 'idle')

  // ── Save position and handle center-screen treatment transitions ──────────
  useEffect(() => {
    if (effectiveIsBigTreatment) {
      if (reminderState === REMINDER_STATE.ENTRANCE || reminderState === REMINDER_STATE.ACTIVE) {
        if (!savedPosRef.current) {
          savedPosRef.current = { x: posRef.current.x, y: posRef.current.y }
        }
        setWalkMs(0)
        const geom = displayGeometryRef.current
        if (!geom?.workArea) return
        const screenW = geom.workArea.width
        const screenH = geom.workArea.height
        const waX = geom.workArea.x
        const waY = geom.workArea.y
        const cX = Math.round(waX + screenW / 2)
        const cY = Math.round(waY + screenH / 2)
        const movePerm = evaluateMovementPermission({
          isHidden: pausedRef.current,
          isDragging: draggingRef.current,
          isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
          isStayPut: stayPutRef.current,
          isAsleep: poseRef.current === 'sleep',
          chatOpen: chatStateRef.current !== 'idle',
          activeCard: activeCardTierRef.current,
          kind: 'big_treatment',
        })
        if (movePerm.allowed && window.api?.setWindowMode) {
          console.log(`[move] start source=treatment from=(${Math.round(posRef.current.x)},${Math.round(posRef.current.y)}) to=(${cX},${cY})`)
          window.api.setWindowMode('treatment', cX, cY).then(() => {
            setTreatmentWindowReady(true)
          })
        } else if (movePerm.allowed) {
          setTreatmentWindowReady(true)
        }
      }
    } else {
      setTreatmentWindowReady(false)
      if (!paused && !draggingRef.current && !dragPointerDownRef.current && savedPosRef.current && (!isBigTreatment || reminderState === REMINDER_STATE.IDLE_COUNTING || chatState !== 'idle')) {
        const saved = savedPosRef.current
        savedPosRef.current = null
        // Returned from big treatment (or interrupted by lock/fullscreen/chat): resume at saved position
        console.log(`[move] start source=treatment_restore to=(${Math.round(saved.x)},${Math.round(saved.y)})`)
        posRef.current = saved
        setX(saved.x)
        setY(saved.y)
        dragTargetRef.current = saved
        if (window.api?.setWindowMode) {
          window.api.setWindowMode('mascot', saved.x, saved.y)
        }
        postureRef.current = 'sit'
        lastSeatedTimeRef.current = Date.now()
        restartIdleVariantTimerRef.current?.('new')
        lastActivityEndRef.current = Date.now()
      }
    }
  }, [reminderState, isBigTreatment, effectiveIsBigTreatment, paused, chatState, REMINDER_STATE])

  // ── Roaming loop (idle only) ──────────────────────────────────────────────
  useEffect(() => {
    const gen = ++roamGenRef.current

    const later = (fn, ms) => {
      roamTimeoutRef.current = setTimeout(fn, ms)
    }

    if (isRoamBlocked) {
      clearTimeout(roamTimeoutRef.current)
      if (!isCareActive) {
        clearTimeout(idleBehaviorTimeoutRef.current)
      }
      const blockAction = getRoamBlockAction({
        isReminder,
        pomodoroCelebrating,
        chatState,
        notificationVisible,
        hungerSit: isNeedSit,
        isCareActive,
        effectiveIdlePaused: effectiveIdlePaused || Boolean(paused),
        hasActiveCall: activeCallIdRef.current != null,
        dragging: draggingRef.current || dragPointerDownRef.current,
      })
      if (blockAction === 'preserve_care') {
        clearWalkTweenRef.current?.({ reason: 'preserve_care', resetPose: false })
      } else if (blockAction === 'reminder_alert') {
        clearWalkTweenRef.current?.({ reason: 'reminder_alert', resetPose: false })
        lastInteractRef.current = Date.now()
        poseRef.current = 'alert'
        setPose('alert')
      } else if (blockAction === 'idle_pause_only') {
        clearWalkTweenRef.current?.({ reason: 'idle_pause_only', resetPose: true })
        // Idle-pause only: stop roaming/walks without waking a sleeping cat or altering non-walk pose
      } else if (blockAction === 'chat_open') {
        const activeTween = walkTweenRef.current
        if (activeTween && !activeTween.arrivedPendingPose) {
          if (!activeTween.cancelling) {
            beginSmoothWalkStopRef.current?.('chat_open')
          }
        } else {
          clearWalkTweenRef.current?.({ reason: 'chat_open', resetPose: true })
          if (poseRef.current === 'sleep' || wakingUpRef.current) {
            wakeToRef.current?.('idle', undefined, 'chat')
          } else if (poseRef.current !== 'idle') {
            lastAnimSourceRef.current = 'chat_open'
            poseRef.current = 'idle'
            setPose('idle')
          }
        }
      } else {
        clearWalkTweenRef.current?.({ reason: 'roam_blocked', resetPose: true })
        // Do not randomly wake a sleeping pet on generic roam_blocked transitions
        if (poseRef.current !== 'sleep' && poseRef.current !== 'idle' && !wakingUpRef.current) {
          lastAnimSourceRef.current = 'roam_blocked'
          poseRef.current = 'idle'
          setPose('idle')
        }
      }
      return () => {
        roamGenRef.current += 1
        clearTimeout(roamTimeoutRef.current)
        if (!isCareActive) {
          clearTimeout(idleBehaviorTimeoutRef.current)
        }
      }
    }

    if (poseRef.current === 'alert' && !isCareActive) {
      poseRef.current = 'idle'
      setPose('idle')
    }
    lastInteractRef.current = Date.now()

    if (companionRef.current.id === 'dog') {
      if (!dogSmRef.current) {
        dogSmRef.current = createDogBehaviorStateMachine({
          nowMs: Date.now(),
          initialState: poseRef.current || 'idle',
          developerMode: isDebugRef.current,
        })
      } else {
        dogSmRef.current.setDeveloperMode(isDebugRef.current, { now: Date.now() })
      }
      const dogSm = dogSmRef.current
      const runDogStep = () => {
        if (gen !== roamGenRef.current) return
        if (activeZoomiesRef.current) {
          later(runDogStep, 500)
          return
        }
        if (
          pausedRef.current ||
          roamBlockedRef.current ||
          stayPutRef.current ||
          effectiveIdlePausedRef.current ||
          Boolean(activeNeedCardRef.current) ||
          escalationDecisionRef.current?.canPester ||
          draggingRef.current ||
          dragPointerDownRef.current ||
          poseRef.current === 'sleep' ||
          wakingUpRef.current ||
          isCareActionRef.current ||
          isReactionActiveRef.current ||
          oneShotPoseRef.current ||
          typingActiveRef.current ||
          Date.now() < typingCooldownUntilRef.current ||
          activeCallIdRef.current != null ||
          walkTweenRef.current
        ) {
          later(runDogStep, 1500)
          return
        }
        if (Date.now() < calmUntilRef.current) {
          later(runDogStep, Math.max(400, calmUntilRef.current - Date.now()))
          return
        }
        const geom = displayGeometryRef.current
        if (!geom) {
          later(runDogStep, 500)
          return
        }
        const speedFactor = typeof catAnimationSpeedRef.current === 'number'
          ? catAnimationSpeedRef.current
          : (SPEED_FACTORS[catAnimationSpeedRef.current] || 1)
        const zoomiesAllowed = canRunZoomies({
          enabled: settingsRef.current?.dogZoomies !== false,
          capability: Boolean(companionRef.current.capabilities?.zoomies),
          isAwake: poseRef.current !== 'sleep',
          isIdle: !oneShotPoseRef.current && !walkTweenRef.current && !activeMoveHandleRef.current,
          isTyping: poseRef.current === 'typing' || poseRef.current === 'typingfast',
          isMusicPlaying: mediaPlayingRef.current,
          chatOpen: chatStateRef.current !== 'idle',
          hasActiveCard: activeCardTierRef.current !== 'none',
          isTreatment: isBigTreatmentRef.current,
          isStayPut: stayPutRef.current,
          isPaused: pausedRef.current,
          isLocked: Boolean(isSystemIdleRef.current),
          isDragging: draggingRef.current || dragPointerDownRef.current,
          isFalling: fallingRef.current || Boolean(fallRafRef.current),
        })
        const step = dogSm.pickNext({
          now: Date.now(),
          dogX: posRef.current.x,
          minX: geom.minCatX,
          maxX: geom.maxCatX,
          zoomiesAllowed,
          walkSpeedPxPerSec: DOG_WALK_SPEED_PX_S * speedFactor,
        })
        console.log(`[dog-state] ${step.prevState} -> ${step.state}, duration=${step.dwellMs}ms`)
        if (step.state === 'zoomies') {
          activeZoomiesRef.current = { phase: 'run', gen }
          console.log(`[zoomies] start reason=${step.zoomiesReason} from=${Math.round(posRef.current.x)} to=${step.targetX} speed=${Math.round(step.speedPxS)} next_ms=${step.nextIntervalMs}`)
          cancelIdleAndOneShotRef.current?.()
          performMovementRef.current?.({
            gen,
            anim: 'run',
            distanceOrTarget: { targetX: step.targetX },
            forcedDir: step.dir,
            speedRange: [step.speedPxS, step.speedPxS],
            kind: 'roam',
            onArrive: () => {
              if (gen !== roamGenRef.current || !activeZoomiesRef.current) return
              const stillAllowed = canRunZoomies({
                enabled: settingsRef.current?.dogZoomies !== false,
                capability: Boolean(companionRef.current.capabilities?.zoomies),
                isAwake: poseRef.current !== 'sleep',
                isIdle: true,
                isTyping: poseRef.current === 'typing' || poseRef.current === 'typingfast',
                isMusicPlaying: mediaPlayingRef.current,
                chatOpen: chatStateRef.current !== 'idle',
                hasActiveCard: activeCardTierRef.current !== 'none',
                isTreatment: isBigTreatmentRef.current,
                isStayPut: stayPutRef.current,
                isPaused: pausedRef.current,
                isLocked: Boolean(isSystemIdleRef.current),
                isDragging: draggingRef.current || dragPointerDownRef.current,
                isFalling: fallingRef.current || Boolean(fallRafRef.current),
              })
              if (!stillAllowed) {
                cancelActiveZoomiesRef.current?.('blocked_on_arrive')
                later(runDogStep, 1500)
                return
              }
              activeZoomiesRef.current = { phase: 'pant', gen }
              poseRef.current = 'sitwag'
              setPose('sitwag')
              console.log(`[dog-state] zoomies -> sitwag, duration=${step.pantDurationMs}ms`)
              later(() => {
                if (gen !== roamGenRef.current || activeZoomiesRef.current?.phase !== 'pant') return
                activeZoomiesRef.current = null
                if (poseRef.current === 'sitwag') {
                  poseRef.current = 'idle'
                  setPose('idle')
                }
                dogSm.recordZoomiesCompleted({ now: Date.now() })
                console.log('[zoomies] end reason=completed')
                later(runDogStep, randBetween(400, 900))
              }, step.pantDurationMs)
            },
            onAbort: () => {
              if (activeZoomiesRef.current) {
                activeZoomiesRef.current = null
                dogSm.cancelZoomies({ now: Date.now() })
                console.log('[zoomies] cancel reason=move_aborted')
              }
              if (gen === roamGenRef.current) {
                later(runDogStep, 1500)
              }
            },
          })
        } else if (step.category === 'move') {
          const dist = Math.abs(step.targetX - posRef.current.x)
          if (dist < 40) {
            later(runDogStep, 600)
            return
          }
          performMovementRef.current?.({
            gen,
            anim: step.anim,
            distanceOrTarget: { targetX: step.targetX },
            forcedDir: step.dir,
            kind: 'roam',
            onArrive: () => {
              if (gen !== roamGenRef.current) return
              poseRef.current = 'idle'
              setPose('idle')
              later(runDogStep, randBetween(400, 900))
            },
            onAbort: () => {
              if (gen !== roamGenRef.current) return
              later(runDogStep, 1500)
            },
          })
        } else if (step.state === 'headtilt' || step.state === 'playbow' || step.state === 'stretch' || step.state === 'sniff') {
          playOneShotRef.current?.(step.anim, () => {
            if (gen !== roamGenRef.current) return
            poseRef.current = 'idle'
            setPose('idle')
          })
          later(runDogStep, step.dwellMs)
        } else {
          poseRef.current = step.anim
          setPose(step.anim)
          later(runDogStep, step.dwellMs)
        }
      }
      const initialDogDelay = justDroppedRef.current ? 1200 : randBetween(1200, 2800)
      justDroppedRef.current = false
      later(runDogStep, initialDogDelay)
      return () => {
        roamGenRef.current += 1
        clearTimeout(roamTimeoutRef.current)
      }
    }

    const walkOnce = () => {
      if (gen !== roamGenRef.current) return
      if (pausedRef.current || roamBlockedRef.current) {
        return
      }
      if (stayPutRef.current) {
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: blocked by guard (stay put), next attempt in 5000ms')
        }
        later(walkOnce, 5000)
        return
      }
      if (effectiveIdlePausedRef.current || Boolean(activeNeedCardRef.current) || escalationDecisionRef.current?.canPester) {
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: blocked by guard (idle paused/escalation), next attempt in 5000ms')
        }
        later(walkOnce, 5000)
        return
      }
      if (Date.now() < calmUntilRef.current) {
        const retryDelay = Math.max(500, calmUntilRef.current - Date.now())
        if (isDebugRef.current) {
          console.log(`[Mascot] Roam outcome: blocked by guard (calm window), next attempt in ${Math.round(retryDelay)}ms`)
        }
        later(walkOnce, retryDelay)
        return
      }
      if (draggingRef.current || dragPointerDownRef.current) {
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: blocked by guard (dragging), next attempt in 400ms')
        }
        console.log(`[Renderer] walkOnce deferred (still dragging) gen=${gen}`)
        later(walkOnce, 400)
        return
      }
      if (poseRef.current === 'sleep') {
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: blocked by guard (sleep)')
        }
        return
      }
      if (
        typingActiveRef.current ||
        Date.now() < typingCooldownUntilRef.current ||
        isCareActionRef.current ||
        isReactionActiveRef.current ||
        wakingUpRef.current ||
        activeCallIdRef.current != null ||
        walkTweenRef.current ||
        poseRef.current.startsWith('walk') ||
        poseRef.current.startsWith('run')
      ) {
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: blocked by guard (movement or call active), next attempt in 3000ms')
        }
        later(walkOnce, 3000)
        return
      }
      // Don't interrupt active idle behaviors or one-shots, or active life chains
      if (
        isChainActiveRef.current ||
        oneShotPoseRef.current ||
        poseRef.current !== 'idle'
      ) {
        const reason = isChainActiveRef.current ? 'active chain' : oneShotPoseRef.current ? `oneShot ${oneShotPoseRef.current}` : `pose ${poseRef.current}`
        const retryDelay = isChainActiveRef.current ? randBetween(4000, 6000) : randBetween(3000, 5000)
        if (isDebugRef.current) {
          console.log(`[Mascot] Roam outcome: blocked by guard (${reason}), next attempt in ${Math.round(retryDelay)}ms`)
        }
        later(walkOnce, retryDelay)
        return
      }

      // Check activity gap: do not start anything if inside ACTIVITY_GAP_MIN_MS of last activity
      const timeSinceActivity = Date.now() - lastActivityEndRef.current
      if (timeSinceActivity < ACTIVITY_GAP_MIN_MS) {
        const retryDelay = randBetween(3000, 5000)
        if (isDebugRef.current) {
          console.log(`[Mascot] Roam outcome: blocked by activity gap (${Math.round(timeSinceActivity)}ms < ${ACTIVITY_GAP_MIN_MS}ms), next attempt in ${Math.round(retryDelay)}ms`)
        }
        later(walkOnce, retryDelay)
        return
      }

      // Roll roam chance (50% base chance to walk, otherwise sit still)
      const mods = moodModifiers(moodRef.current)
      let effectiveRoamChance = ROAM_CHANCE * mods.roamChance
      if (mods.roamChanceCap !== null) {
        effectiveRoamChance = Math.min(mods.roamChanceCap, effectiveRoamChance)
      }
      if (Math.random() >= effectiveRoamChance) {
        const roamIntervalMult = getRoamIntervalMultiplier(new Date())
        const nextDelay = randBetween(ROAM_INTERVAL_MIN_MS * mods.roamInterval * roamIntervalMult, ROAM_INTERVAL_MAX_MS * mods.roamInterval * roamIntervalMult)
        if (isDebugRef.current) {
          console.log(`[Mascot] Roam outcome: skipped by chance (${Math.round(effectiveRoamChance * 100)}%), next attempt in ${Math.round(nextDelay)}ms`)
        }
        later(walkOnce, nextDelay)
        return
      }

      // ── Normal walk ──
      const geom = displayGeometryRef.current
      if (!geom) {
        later(walkOnce, 500)
        return
      }
      const minX = geom.minCatX
      const maxX = geom.maxCatX
      const currentX = posRef.current.x
      let dir
      let targetX
      let realDist

      // Edge walk roll: 15% chance to intentionally pick an edge-zone destination
      const trueRightEdge = geom.maxCatX
      if (Math.random() < KNOCKOFF_EDGE_WALK_CHANCE && currentX < trueRightEdge - 50) {
        targetX = trueRightEdge
        dir = 'right'
        realDist = Math.abs(targetX - currentX)
      } else {
        dir = Math.random() < 0.5 ? 'left' : 'right'
        if (currentX <= minX + 24) dir = 'right'
        if (currentX >= maxX - 24) dir = 'left'

        const distance = randBetween(ROAM_DISTANCE_MIN_PX, ROAM_DISTANCE_MAX_PX)

        // Compute clamped destination BEFORE starting the walk
        targetX = clamp(
          dir === 'left' ? currentX - distance : currentX + distance,
          minX,
          maxX
        )
        realDist = Math.abs(targetX - currentX)

        // If the real distance in chosen direction is < 40 px, pick opposite direction if room, else skip
        if (realDist < 40) {
          const oppDir = dir === 'left' ? 'right' : 'left'
          const oppTargetX = clamp(
            oppDir === 'left' ? currentX - distance : currentX + distance,
            minX,
            maxX
          )
          const oppDist = Math.abs(oppTargetX - currentX)
          if (oppDist >= 40) {
            dir = oppDir
            targetX = oppTargetX
            realDist = oppDist
          } else {
            // Neither direction has room: skip this roam and stay idle
            const roamIntervalMult = getRoamIntervalMultiplier(new Date())
            const nextDelay = randBetween(ROAM_INTERVAL_MIN_MS * mods.roamInterval * roamIntervalMult, ROAM_INTERVAL_MAX_MS * mods.roamInterval * roamIntervalMult)
            if (isDebugRef.current) {
              console.log(`[Mascot] Roam outcome: skipped by guard (no room >= 40px), next attempt in ${Math.round(nextDelay)}ms`)
            }
            later(walkOnce, nextDelay)
            return
          }
        }
      }

      const startRoamWalk = () => {
        if (gen !== roamGenRef.current || roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current || walkTweenRef.current || activeMoveHandleRef.current) return

        performMovementRef.current?.({
          gen,
          anim: 'walk',
          distanceOrTarget: { targetX },
          forcedDir: dir,
          speedRange: [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
          edgeMargin: MARGIN,
          onArrive: () => {
            poseRef.current = 'standidle'
            setPose('standidle')

            later(() => {
              if (gen !== roamGenRef.current || roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) {
                scheduleStandSafetyNetRef.current?.()
                return
              }

              // Knockoff trigger (a): roam walk ends in edge zone
              const inEdgeZone = posRef.current.x >= trueRightEdge - KNOCKOFF_EDGE_DIST_PX
              const now = Date.now()
              if (
                companionRef.current.capabilities?.knockOff &&
                inEdgeZone &&
                now - lastKnockoffRef.current >= KNOCKOFF_COOLDOWN_MS &&
                Math.random() < KNOCKOFF_ARRIVE_CHANCE
              ) {
                lastKnockoffRef.current = now
                isKnockoffActiveRef.current = true
                const remainingDist = trueRightEdge - posRef.current.x
                if (remainingDist <= 3) {
                  standingFacingRef.current = 'right'
                  playOnceAnimationRef.current?.(null, 'sitdown', () => {
                    postureRef.current = 'sit'
                    lastSeatedTimeRef.current = Date.now()
                    facingRef.current = 'right'
                    poseRef.current = 'idle'
                    setPose('idle')
                    restartIdleVariantTimerRef.current?.('new')
                    playOneShotRef.current?.('knockoff', () => {
                      isKnockoffActiveRef.current = false
                    })
                  })
                } else if (!roamBlockedRef.current) {
                  performMovementRef.current?.({
                    gen,
                    anim: 'walk',
                    distanceOrTarget: { targetX: trueRightEdge },
                    forcedDir: 'right',
                    speedRange: [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
                    edgeMargin: 0,
                    kind: 'knockoff',
                    onArrive: () => {
                      poseRef.current = 'standidle'
                      setPose('standidle')
                      later(() => {
                        if (gen !== roamGenRef.current || roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) {
                          isKnockoffActiveRef.current = false
                          scheduleStandSafetyNetRef.current?.()
                          return
                        }
                        standingFacingRef.current = 'right'
                        playOnceAnimationRef.current?.(null, 'sitdown', () => {
                          postureRef.current = 'sit'
                          lastSeatedTimeRef.current = Date.now()
                          facingRef.current = 'right'
                          poseRef.current = 'idle'
                          setPose('idle')
                          restartIdleVariantTimerRef.current?.('new')
                          playOneShotRef.current?.('knockoff', () => {
                            isKnockoffActiveRef.current = false
                          })
                        })
                      }, randBetween(600, 1000))
                    },
                    onAbort: () => {
                      scheduleStandSafetyNetRef.current?.()
                      if (isKnockoffActiveRef.current) {
                        isKnockoffActiveRef.current = false
                        if (Math.random() < 0.60) {
                          pendingKnockoffAnnoyedRef.current = true
                        }
                      }
                    }
                  })
                }
              } else {
                // Normal roam arrival: sit down
                standingFacingRef.current = 'right'
                playOnceAnimationRef.current?.(null, 'sitdown', () => {
                  postureRef.current = 'sit'
                  lastSeatedTimeRef.current = Date.now()
                  poseRef.current = 'idle'
                  setPose('idle')
                  restartIdleVariantTimerRef.current?.('new')
                })
              }

              const roamIntervalMult = getRoamIntervalMultiplier(new Date())
              const nextDelay = randBetween(ROAM_INTERVAL_MIN_MS * mods.roamInterval * roamIntervalMult, ROAM_INTERVAL_MAX_MS * mods.roamInterval * roamIntervalMult)
              if (isDebugRef.current) {
                console.log(`[Mascot] Roam walk ended, next attempt in ${Math.round(nextDelay)}ms`)
              }
              later(walkOnce, nextDelay)
            }, randBetween(800, 1500))
          },
          onAbort: () => {
            scheduleStandSafetyNetRef.current?.()
          }
        })
      }

      if (postureRef.current === 'sit') {
        postureRef.current = 'stand'
        standingFacingRef.current = 'right'
        if (isDebugRef.current) {
          console.log('[Mascot] Roam outcome: standing up for walk')
        }
        playOnceAnimationRef.current?.(null, 'standup', () => {
          if (gen !== roamGenRef.current || roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) {
            scheduleStandSafetyNetRef.current?.()
            return
          }
          poseRef.current = 'standidle'
          setPose('standidle')
          later(startRoamWalk, randBetween(300, 600))
        })
      } else {
        startRoamWalk()
      }
    }

    const initialMods = moodModifiers(moodRef.current)
    const roamIntervalMult = getRoamIntervalMultiplier(new Date())
    const initialDelay = randBetween(ROAM_INTERVAL_MIN_MS * initialMods.roamInterval * roamIntervalMult, ROAM_INTERVAL_MAX_MS * initialMods.roamInterval * roamIntervalMult)
    if (isDebugRef.current) {
      console.log(`[Mascot] Roam scheduler started, next attempt in ${Math.round(initialDelay)}ms`)
    }
    console.log(`[Renderer] roam loop start gen=${gen} justDropped=${justDroppedRef.current} initialDelay=${Math.round(initialDelay)}ms draggingRef=${draggingRef.current}`)
    justDroppedRef.current = false
    later(walkOnce, initialDelay)

    return () => {
      roamGenRef.current += 1
      clearTimeout(roamTimeoutRef.current)
      if (!isCareActive) {
        clearTimeout(idleBehaviorTimeoutRef.current)
      }
    }
  }, [isReminder, roamEpoch, measure, pomodoroCelebrating, chatState, notificationVisible, wakeUp, isRoamBlocked, isCareActive, effectiveIdlePaused, isNeedSit, paused])

  // ── Part 2: Idle Life Scheduler (every 10–25s) ────────────────────────────
  useEffect(() => {
    let timerId = null

    const scheduleNextIdle = (delay) => {
      timerId = setTimeout(() => {
        const nextDelay = triggerIdleLife()
        scheduleNextIdle(nextDelay)
      }, delay)
    }

    const triggerIdleLife = () => {
      if (companionRef.current.id === 'dog') {
        return 15000
      }
      let blockReason = null
      if (isChainActiveRef.current) blockReason = 'chain active'
      else if (typingActiveRef.current || Date.now() < typingCooldownUntilRef.current) blockReason = 'typing active/cooldown'
      else if (isCareActionRef.current) blockReason = 'care active'
      else if (isReactionActiveRef.current) blockReason = 'reaction active'
      else if (wakingUpRef.current) blockReason = 'waking up'
      else if (postureRef.current === 'stand') blockReason = 'standing'
      else if (Date.now() < calmUntilRef.current) blockReason = 'calm window'
      else if (poseRef.current !== 'idle') blockReason = `pose is ${poseRef.current}`
      else if (oneShotPoseRef.current) blockReason = `oneShot is ${oneShotPoseRef.current}`
      else if (walkTweenRef.current) blockReason = 'walking/roaming'
      else if (draggingRef.current || dragPointerDownRef.current) blockReason = 'dragging'
      else if (activeNeedCardRef.current) blockReason = 'need card active'
      else if (escalationDecisionRef.current?.canPester) blockReason = 'need escalation'
      else if (pausedRef.current || roamBlockedRef.current) blockReason = 'roam blocked'

      if (blockReason) {
        const retryDelay = randBetween(3000, 5000)
        if (isDebugRef.current) {
          console.log(`[Mascot] Idle-life outcome: blocked by guard (${blockReason}), next attempt in ${Math.round(retryDelay)}ms`)
        }
        return retryDelay
      }

      const timeSinceActivity = Date.now() - lastActivityEndRef.current
      if (timeSinceActivity < ACTIVITY_GAP_MIN_MS) {
        const retryDelay = randBetween(3000, 5000)
        if (isDebugRef.current) {
          console.log(`[Mascot] Idle-life outcome: blocked by activity gap (${Math.round(timeSinceActivity)}ms < ${ACTIVITY_GAP_MIN_MS}ms), next attempt in ${Math.round(retryDelay)}ms`)
        }
        return retryDelay
      }

      const nextDelay = randBetween(IDLE_LIFE_INTERVAL_MIN_MS, IDLE_LIFE_INTERVAL_MAX_MS)

      // Boredom rule: if continuously seated with no activity for 60 s, ignore sit chance and pick movement chain
      const continuouslySeatedMs = Date.now() - lastSeatedTimeRef.current
      const isBored = postureRef.current === 'sit' && continuouslySeatedMs >= 60000

      if (!isBored) {
        // 25% chance that it does nothing at all (she just keeps sitting)
        if (Math.random() < IDLE_LIFE_SIT_CHANCE) {
          if (isDebugRef.current) {
            console.log(`[Mascot] Idle-life outcome: skipped by chance (25% sit), next attempt in ${Math.round(nextDelay)}ms`)
          }
          return nextDelay
        }
      }

      // Gift trigger: peak mood (or mood disabled)
      const now = Date.now()
      const moodActive = moodEnabledRef.current
      const isPeakMood = !moodActive || (moodRef.current === 'Happy' && (statsRef.current?.affection ?? 0) >= GIFT_MIN_AFFECTION)
      const canGift = companionRef.current.capabilities?.gift && (now - lastGiftRef.current >= GIFT_COOLDOWN_MS)
      if (isPeakMood && canGift && Math.random() < GIFT_CHANCE) {
        lastGiftRef.current = now
        lastIdleBehaviorRef.current = 'gift'
        if (isDebugRef.current) {
          console.log(`[Mascot] Idle-life outcome: started gift, next attempt in ${Math.round(nextDelay)}ms`)
        }
        playOneShotRef.current?.('gift')
        return nextDelay
      }

      // Knockoff trigger (b): idle-life roll while already in edge zone
      const geom = displayGeometryRef.current
      if (!geom) return 1000
      const trueRightEdge = geom.maxCatX
      const inEdgeZone = posRef.current.x >= trueRightEdge - KNOCKOFF_EDGE_DIST_PX
      const canKnockoff = companionRef.current.capabilities?.knockOff && (now - lastKnockoffRef.current >= KNOCKOFF_COOLDOWN_MS)
      if (inEdgeZone && canKnockoff && Math.random() < KNOCKOFF_IDLE_CHANCE) {
        lastKnockoffRef.current = now
        lastIdleBehaviorRef.current = 'knockoff'
        isKnockoffActiveRef.current = true
        const remainingDist = trueRightEdge - posRef.current.x
        if (remainingDist <= 3) {
          facingRef.current = 'right'
          if (isDebugRef.current) {
            console.log(`[Mascot] Idle-life outcome: started knockoff at edge zone, next attempt in ${Math.round(nextDelay)}ms`)
          }
          playOneShotRef.current?.('knockoff', () => {
            isKnockoffActiveRef.current = false
          })
          return nextDelay
        } else if (!roamBlockedRef.current && !stayPutRef.current) {
          ensureStandingRef.current?.(null, () => {
            if (roamBlockedRef.current || draggingRef.current || dragPointerDownRef.current) {
              scheduleStandSafetyNetRef.current?.()
              if (isKnockoffActiveRef.current) {
                isKnockoffActiveRef.current = false
                if (Math.random() < 0.60) {
                  pendingKnockoffAnnoyedRef.current = true
                }
              }
              return
            }
            performMovementRef.current?.({
              anim: 'walk',
              distanceOrTarget: { targetX: trueRightEdge },
              forcedDir: 'right',
              speedRange: [WALK_SPEED_MIN_PX_S, WALK_SPEED_MAX_PX_S],
              edgeMargin: 0,
              onArrive: () => {
                poseRef.current = 'standidle'
                setPose('standidle')
                if (knockoffDelayTimeoutRef.current) {
                  clearTimeout(knockoffDelayTimeoutRef.current)
                }
                knockoffDelayTimeoutRef.current = setTimeout(() => {
                  knockoffDelayTimeoutRef.current = null
                  if (draggingRef.current || dragPointerDownRef.current || roamBlockedRef.current) {
                    isKnockoffActiveRef.current = false
                    scheduleStandSafetyNetRef.current?.()
                    return
                  }
                  standingFacingRef.current = 'right'
                  playOnceAnimationRef.current?.(null, 'sitdown', () => {
                    postureRef.current = 'sit'
                    lastSeatedTimeRef.current = Date.now()
                    facingRef.current = 'right'
                    poseRef.current = 'idle'
                    setPose('idle')
                    restartIdleVariantTimerRef.current?.('new')
                    if (isDebugRef.current) {
                      console.log(`[Mascot] Idle-life outcome: completed edge walk and started knockoff, next attempt in ${Math.round(nextDelay)}ms`)
                    }
                    playOneShotRef.current?.('knockoff', () => {
                      isKnockoffActiveRef.current = false
                    })
                  })
                }, randBetween(600, 1000))
              },
              onAbort: () => {
                scheduleStandSafetyNetRef.current?.()
                if (isKnockoffActiveRef.current) {
                  isKnockoffActiveRef.current = false
                  if (Math.random() < 0.60) {
                    pendingKnockoffAnnoyedRef.current = true
                  }
                }
              }
            })
          })
          return nextDelay + 2500
        }
      }

      const isStayPut = Boolean(stayPutRef.current)
      const allWeights = getIdleWeights(moodRef.current, statsRef.current?.energy ?? 100, new Date(), {
        stayPut: isStayPut,
        companionId: companionRef.current.id,
      })
      let pool = allWeights
      if (isBored && !isStayPut) {
        const movementIds = new Set(['patrol', 'walk_then_act', 'stretch_in_place'])
        const canRun = (statsRef.current?.energy ?? 100) >= 45 && moodRef.current !== 'Sleepy' && moodRef.current !== 'Lonely' && moodRef.current !== 'Annoyed'
        if (canRun) movementIds.add('run_burst')
        pool = allWeights.filter((item) => movementIds.has(item.id))
        if (pool.length === 0) pool = allWeights.filter((item) => movementIds.has(item.id) || item.isChain)
      }

      let availableWeights = pool.filter((item) => item.id !== lastIdleBehaviorRef.current && item.pose !== lastIdleBehaviorRef.current)
      if (availableWeights.length === 0) availableWeights = pool
      if (availableWeights.length === 0) availableWeights = allWeights

      const totalWeight = availableWeights.reduce((acc, w) => acc + w.weight, 0)
      let r = Math.random() * totalWeight
      let selected = availableWeights[0]
      for (const item of availableWeights) {
        if (r < item.weight) {
          selected = item
          break
        }
        r -= item.weight
      }

      if (selected.isChain) {
        lastIdleBehaviorRef.current = selected.id
        if (isDebugRef.current) {
          console.log(`[Mascot] Idle-life outcome: started chain ${selected.id}, next attempt in ${Math.round(nextDelay)}ms`)
        }
        startLifeChainRef.current?.(selected.id)
      } else {
        // 40% of the time a seated action is chosen it is turned into walk_then_act (only when not Stay put)
        const allowedWalkActions = ['toyplay', 'groom', 'yawn', 'curious']
        const canConvert = !isStayPut && allowedWalkActions.includes(selected.pose) && !(moodRef.current === 'Annoyed' && selected.pose === 'toyplay')
        if (Math.random() < 0.40 && canConvert) {
          lastIdleBehaviorRef.current = 'walk_then_act'
          if (isDebugRef.current) {
            console.log(`[Mascot] Idle-life outcome: converted ${selected.pose} to walk_then_act, next attempt in ${Math.round(nextDelay)}ms`)
          }
          startLifeChainRef.current?.('walk_then_act', false, selected.pose)
        } else {
          lastIdleBehaviorRef.current = selected.pose
          if (isDebugRef.current) {
            console.log(`[Mascot] Idle-life outcome: started ${selected.pose} (${selected.type}), next attempt in ${Math.round(nextDelay)}ms`)
          }
          if (selected.type === 'oneshot') {
            if (selected.pose === 'sad' || selected.pose === 'annoyed') {
              performReactionRef.current?.(selected.pose, 'idle_life')
            } else {
              playOneShotRef.current?.(selected.pose)
            }
          } else {
            startIdleBehaviorRef.current?.(selected.pose, selected.duration)
          }
        }
      }

      return nextDelay
    }

    const initialDelay = randBetween(IDLE_LIFE_INTERVAL_MIN_MS, IDLE_LIFE_INTERVAL_MAX_MS)
    if (isDebugRef.current) {
      console.log(`[Mascot] Idle-life scheduler started, next attempt in ${Math.round(initialDelay)}ms`)
    }
    scheduleNextIdle(initialDelay)
    return () => {
      if (timerId) clearTimeout(timerId)
    }
  }, [])

  // ── Part 3: Chase Cursor Effect ───────────────────────────────────────────
  const processChaseCursorOffset = useCallback((offset) => {
    if (!offset || typeof offset.x !== 'number' || typeof offset.y !== 'number') return

    const now = performance.now()
    const hist = cursorHistoryRef.current
    hist.push({ x: offset.x, y: offset.y, time: now })

    // Retain samples within the last 600ms
    while (hist.length > 0 && now - hist[0].time > 600) {
      hist.shift()
    }

    // Check horizontal distance: between 100px and 300px away horizontally
    const absX = Math.abs(offset.x)
    if (absX < 100 || absX > 300 || Math.abs(offset.y) > 300) return

    // Eligible: priority gate + cat idle + cooldown 30s
    const chaseAnimPerm = evaluateAnimationPermission({
      isHidden: pausedRef.current,
      isDragging: draggingRef.current || dragPointerDownRef.current,
      isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
      isStayPut: stayPutRef.current,
      isAsleep: poseRef.current === 'sleep',
      isCareActive: isCareActionRef.current,
      isWakingUp: wakingUpRef.current,
      isReactionActive: isReactionActiveRef.current,
      isTypingActive: typingActiveRef.current || Date.now() < typingCooldownUntilRef.current,
      chatOpen: chatStateRef.current !== 'idle',
      activeCard: activeCardTierRef.current,
      kind: 'reaction_chase',
    })
    if (
      !companionRef.current.capabilities?.pounceAtCursor ||
      !chaseAnimPerm.allowed ||
      isChainActiveRef.current ||
      poseRef.current !== 'idle' ||
      oneShotPoseRef.current ||
      walkTweenRef.current ||
      chaseRafRef.current ||
      isRoamBlocked ||
      isChasingRef.current ||
      Date.now() < calmUntilRef.current ||
      Date.now() - lastChaseTimeRef.current < 30000 ||
      mediaPlayingRef.current ||
      isCareActive
    ) {
      return
    }

    // Check if cursor is ahead of her in the direction she is currently facing
    const facing = facingRef.current || 'right'
    const isAhead = (facing === 'right' && offset.x > 0) || (facing === 'left' && offset.x < 0)
    if (!isAhead) {
      // Behind her: do nothing (no pounce, no move, no remark, NO cooldown started)
      return
    }

    if (hist.length < 2) return

    const dt = (now - hist[0].time) / 1000
    if (dt < 0.25) return

    const dx = offset.x - hist[0].x
    const dy = offset.y - hist[0].y
    const cursorSpeed = Math.hypot(dx, dy) / dt
    if (cursorSpeed < 250) return

    // Random chance: roll Math.random() < 0.4
    if (Math.random() >= 0.4) {
      // Roll failed: short re-roll cooldown (8s) so she doesn't re-test every tick
      lastChaseTimeRef.current = Date.now() - 22000
      return
    }

    // Roll succeeded: start chase with 30s cooldown
    lastChaseTimeRef.current = Date.now()
    isChasingRef.current = true

    // Never turn her around just to chase the cursor. Facing must NOT change.
    chaseFlippedRef.current = facing === 'left'

    // Lock target position before mouse moves
    const geom = displayGeometryRef.current
    if (!geom) return
    const minX = geom.minCatX
    const maxX = geom.maxCatX
    const lockedStartX = posRef.current.x
    const lockedTargetX = clamp(posRef.current.x + offset.x - Math.sign(offset.x) * 40, minX, maxX)

    cancelIdleAndOneShot()
    playOneShot('crouchpounce', () => {
      if (chaseStartTimeoutRef.current) {
        clearTimeout(chaseStartTimeoutRef.current)
        chaseStartTimeoutRef.current = null
      }
      if (chaseRafRef.current) {
        cancelAnimationFrame(chaseRafRef.current)
        chaseRafRef.current = null
      }
      isChasingRef.current = false
      chaseFlippedRef.current = null
      poseRef.current = 'idle'
      setPose('idle')
      onTriggerRemark?.('pounce')
    })

    // Frame 4 is the leap (roughly 400-500ms into the animation)
    // Smoothly move window towards cursor position using rAF tween over ~400ms with ease-out
    chaseStartTimeoutRef.current = setTimeout(() => {
      chaseStartTimeoutRef.current = null
      const checkChaseMovePerm = () => {
        if (dragPointerDownRef.current) return { allowed: false }
        return evaluateMovementPermission({
          isHidden: pausedRef.current,
          isDragging: draggingRef.current,
          isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
          isStayPut: stayPutRef.current,
          isAsleep: poseRef.current === 'sleep',
          chatOpen: chatStateRef.current !== 'idle',
          activeCard: activeCardTierRef.current,
          kind: 'call',
        })
      }
      if (!checkChaseMovePerm().allowed) {
        return
      }
      const startTime = performance.now()
      const leapDist = Math.abs(lockedTargetX - lockedStartX)
      console.log(`[move] start source=chase from=(${Math.round(lockedStartX)},${Math.round(posRef.current.y)}) to=(${Math.round(lockedTargetX)},${Math.round(posRef.current.y)}) dist=${Math.round(leapDist)}`)
      const speedFactor = typeof catAnimationSpeedRef.current === 'number'
        ? catAnimationSpeedRef.current
        : (SPEED_FACTORS[catAnimationSpeedRef.current] || 1.0)
      const speedMult = getMovementSpeedMultiplier(statsRef.current?.energy ?? 100, new Date())
      const nominalSpeed = computeNominalSpeed({ anim: 'walk', speedFactor, speedMult })
      const duration = computeWalkDuration({ dist: leapDist, nominalSpeed, minDuration: 400 })
      const easeOut = (t) => 1 - Math.pow(1 - t, 3)
      let chaseRafCount = 0
      let chaseIpcMs = 0
      let chaseIpcCount = 0

      const step = (tNow) => {
        if (!checkChaseMovePerm().allowed) {
          chaseRafRef.current = null
          return
        }
        chaseRafCount += 1
        const elapsed = tNow - startTime
        const t = Math.min(1, elapsed / duration)
        const eased = easeOut(t)
        const currentX = lockedStartX + (lockedTargetX - lockedStartX) * eased
        posRef.current = { x: currentX, y: posRef.current.y }
        setX(currentX)
        const ipcStart = performance.now()
        sendWindowMoveRef.current?.(Math.round(currentX), Math.round(posRef.current.y), 'call')
        chaseIpcMs += performance.now() - ipcStart
        chaseIpcCount += 1

        if (t < 1) {
          chaseRafRef.current = requestAnimationFrame(step)
        } else {
          chaseRafRef.current = null
          const actualMs = Math.max(1, Math.round(tNow - startTime))
          const avgPxS = leapDist / (actualMs / 1000)
          const strideL = getStrideForAnimRef.current?.('walk') ?? WALK_PX_PER_CYCLE
          const cycles = strideL > 0 ? (leapDist / strideL) : 0
          const rafHz = chaseRafCount / (actualMs / 1000)
          const avgMoveIpcMs = chaseIpcCount > 0 ? (chaseIpcMs / chaseIpcCount) : 0
          console.log(
            `[walk] kind=chase dist=${Math.round(leapDist)} planned=${duration} actual=${actualMs} ` +
            `avgPxS=${avgPxS.toFixed(1)} cycles=${cycles.toFixed(2)} L=${Math.round(strideL)} ` +
            `rafHz=${rafHz.toFixed(1)} avgMoveIpcMs=${avgMoveIpcMs.toFixed(3)}`
          )
          window.api?.persistPosition?.(Math.round(lockedTargetX), Math.round(posRef.current.y))
        }
      }

      chaseRafRef.current = requestAnimationFrame(step)
    }, 450)
  }, [
    isRoamBlocked,
    isCareActive,
    cancelIdleAndOneShot,
    playOneShot,
    onTriggerRemark,
  ])

  // On-demand chase sampling when eyeTracking is OFF
  const activeChaseCheckRef = useRef(false)
  const isChaseEligible = useCallback(() => {
    const chaseAnimPerm = evaluateAnimationPermission({
      isHidden: paused,
      isDragging: draggingRef.current || dragPointerDownRef.current,
      isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
      isStayPut: stayPutRef.current,
      isAsleep: poseRef.current === 'sleep',
      chatOpen: chatState !== 'idle',
      activeCard: activeCardTierRef.current,
      kind: 'reaction_chase',
    })
    return Boolean(
      chaseAnimPerm.allowed &&
      activeCallIdRef.current == null &&
      walkTweenRef.current?.kind !== 'call' &&
      mouseReaction &&
      !reduceResourceUsage &&
      !isChainActiveRef.current &&
      poseRef.current === 'idle' &&
      !oneShotPoseRef.current &&
      !walkTweenRef.current &&
      !chaseRafRef.current &&
      !isRoamBlocked &&
      !isChasingRef.current &&
      Date.now() >= calmUntilRef.current &&
      Date.now() - lastChaseTimeRef.current >= 30000 &&
      !mediaPlayingRef.current &&
      !isCareActive
    )
  }, [mouseReaction, reduceResourceUsage, paused, isRoamBlocked, chatState, isCareActive])

  const handlePointerNearForChase = useCallback(async () => {
    if (eyeTracking || !mouseReaction || activeChaseCheckRef.current || !isChaseEligible()) return
    activeChaseCheckRef.current = true
    let ticks = 0
    const checkInterval = setInterval(async () => {
      ticks++
      if (ticks > 4 || !isChaseEligible() || !window.api?.getCursorOffset) {
        clearInterval(checkInterval)
        activeChaseCheckRef.current = false
        return
      }
      const offset = await window.api.getCursorOffset()
      if (offset) {
        processChaseCursorOffset(offset)
      }
    }, 300)
  }, [eyeTracking, mouseReaction, isChaseEligible, processChaseCursorOffset])

  useEffect(() => {
    if (!mouseReaction || reduceResourceUsage || paused) {
      cursorHistoryRef.current = []
      return undefined
    }

    if (!eyeTracking) {
      return undefined
    }

    const unsub = window.api?.on?.('mascot:cursor-offset', (offset) => {
      processChaseCursorOffset(offset)
    })

    return () => {
      unsub?.()
    }
  }, [mouseReaction, reduceResourceUsage, paused, eyeTracking, processChaseCursorOffset])

  const beginSmoothWalkStop = useCallback((reason = 'stop') => {
    activeCallIdRef.current = null
    window.api?.notifyCallWalkState?.(null)
    if (callWalkTimeoutRef.current) {
      if (typeof callWalkTimeoutRef.current === 'function') {
        callWalkTimeoutRef.current()
      } else {
        clearTimeout(callWalkTimeoutRef.current)
      }
      callWalkTimeoutRef.current = null
    }
    const tween = walkTweenRef.current
    if (tween && !tween.arrivedPendingPose && !tween.cancelling) {
      const stopNow = performance.now()
      const elapsed = Math.max(0, stopNow - tween.startTime)
      const { fraction, speedPxPerSec } = evalTrapezoidTween(elapsed, tween.duration, tween.dist)
      const curX = tween.startX + (tween.targetX - tween.startX) * fraction
      const remMs = Math.max(0, tween.duration - elapsed)
      const easeMs = reason === 'call_cancel' ? CALL_STOP_EASE_MS : WALK_END_EASE_MS
      const stopDur = Math.min(easeMs, Math.max(60, Math.round(remMs)))
      const slideDist = 0.5 * speedPxPerSec * (stopDur / 1000)
      const remDist = Math.abs(tween.targetX - curX)
      const clampedSlide = Math.min(remDist, slideDist)
      if (reason === 'call_cancel') {
        console.log(`[call] smooth stop start ease_ms=${stopDur} slide_px=${Math.round(clampedSlide)} speed=${Math.round(speedPxPerSec)}`)
      }
      const dirSign = tween.targetX >= tween.startX ? 1 : -1
      const geom = displayGeometryRef.current
      const minX = geom ? (geom.minCatX ?? geom.minX ?? NORMAL_CAT_CX) : NORMAL_CAT_CX
      const maxX = geom ? (geom.maxCatX ?? geom.maxX ?? Math.max(minX, curX)) : Math.max(minX, curX)
      const stopTargetX = clamp(curX + dirSign * clampedSlide, minX, maxX)

      tween.cancelling = true
      tween.cancelled = true
      tween.cancelReason = reason
      tween.cancelStartNow = stopNow
      tween.cancelStartX = curX
      tween.cancelTargetX = stopTargetX
      tween.cancelDuration = stopDur
      tween.duration = Math.max(1, Math.round(elapsed + stopDur))
      return true
    }
    return false
  }, [])
  beginSmoothWalkStopRef.current = beginSmoothWalkStop

  // ── Stay Put Watcher ──────────────────────────────────────────────────────
  useEffect(() => {
    stayPutRef.current = stayPut
    if (stayPut) {
      cancelActiveZoomiesRef.current?.('stay_put')
      if (walkTweenRef.current && !walkTweenRef.current.cancelling) {
        beginSmoothWalkStop('stay_put')
      }
    } else {
      setRoamEpoch((e) => e + 1)
    }
  }, [stayPut, beginSmoothWalkStop])

  // ── Part 4: Call Cat Listener ─────────────────────────────────────────────
  useEffect(() => {
    const isMovePose = (p) => typeof p === 'string' && (p.startsWith('walk') || p.startsWith('trot') || p.startsWith('run'))
    const beginSmoothCallStop = () => beginSmoothWalkStop('call_cancel')

    const clearCallWalkTimer = () => {
      if (callWalkTimeoutRef.current) {
        if (typeof callWalkTimeoutRef.current === 'function') {
          callWalkTimeoutRef.current()
        } else {
          clearTimeout(callWalkTimeoutRef.current)
        }
        callWalkTimeoutRef.current = null
      }
    }

    const unsub = window.api?.on?.('mascot:call', (payload) => {
      if (stayPutRef.current) {
        console.log('[call] ignored: stay put')
        activeCallIdRef.current = null
        window.api?.notifyCallWalkState?.(null)
        return
      }
      const callMovePerm = evaluateMovementPermission({
        isHidden: pausedRef.current,
        isDragging: draggingRef.current || dragPointerDownRef.current,
        isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
        isStayPut: stayPutRef.current,
        isAsleep: poseRef.current === 'sleep' || wakingUpRef.current,
        chatOpen: chatStateRef.current !== 'idle',
        activeCard: activeCardTierRef.current,
        kind: 'call',
      })
      const callAnimPerm = evaluateAnimationPermission({
        isHidden: pausedRef.current,
        isDragging: draggingRef.current || dragPointerDownRef.current,
        isDropFalling: fallingRef.current || Boolean(fallRafRef.current),
        isStayPut: stayPutRef.current,
        isAsleep: poseRef.current === 'sleep' || wakingUpRef.current,
        chatOpen: chatStateRef.current !== 'idle',
        activeCard: activeCardTierRef.current,
        kind: 'reaction_call',
      })
      if (!callMovePerm.allowed || !callAnimPerm.allowed || isCareActionRef.current || wakingUpRef.current || isReactionActiveRef.current || typingActiveRef.current || poseRef.current === 'eat' || poseRef.current === 'drink') {
        if (isDebugRef.current) {
          const reason = isCareActionRef.current ? 'care_active' : wakingUpRef.current ? 'waking_up' : isReactionActiveRef.current ? 'reaction_active' : typingActiveRef.current ? 'typing_active' : (callAnimPerm.blockReason || callMovePerm.blockReason)
          console.log(`[anim] ${companionRef.current.id} blocked call reason=${reason}`)
        }
        activeCallIdRef.current = null
        window.api?.notifyCallWalkState?.(null)
        return
      }
      setIsHoveringHead(false)
      moodHandleShortcutCall()
      cancelActiveZoomiesRef.current?.('call')
      const callId = payload?.callId ?? null

      // Preempt any active movement / roam / life chains cleanly
      roamGenRef.current += 1
      if (roamTimeoutRef.current) {
        clearTimeout(roamTimeoutRef.current)
        roamTimeoutRef.current = null
      }
      cancelActiveLifeChainRef.current?.('call_cat')
      if (activeMoveHandleRef.current) {
        activeMoveHandleRef.current.cancel('call')
        activeMoveHandleRef.current = null
      }
      if (walkTweenRef.current && walkTweenRef.current.kind !== 'call') {
        walkTweenRef.current = null
      }
      clearCallWalkTimer()
      wakingUpRef.current = false
      wakeTargetPoseRef.current = null
      wakeCallbacksRef.current = []

      activeCallIdRef.current = callId

      // If sleeping, play wakeup first
      const wasSleeping = poseRef.current === 'sleep'
      if (wasSleeping) {
        lastWakeSourceRef.current = 'call'
        console.log(`[wake] source=call target=idle companion=${companionRef.current.id}`)
        cancelIdleAndOneShot()
        poseRef.current = 'idle'
        setPose('idle')
        playOneShot('wakeup', () => {
          if (activeCallIdRef.current !== callId) return
          proceedCallWalk(payload?.cursorX ?? payload?.x, callId)
        })
      } else {
        cancelIdleAndOneShot()
        proceedCallWalk(payload?.cursorX ?? payload?.x, callId)
      }
    })

    const unsubCancel = window.api?.on?.('mascot:call-cancel', (payload) => {
      const targetCallId = payload?.callId ?? null
      if (targetCallId != null && activeCallIdRef.current !== null && activeCallIdRef.current !== targetCallId) {
        return
      }
      const smoothlyStopping = beginSmoothCallStop()
      if (!smoothlyStopping) {
        // Call was waiting on wakeup or sprite frame before moving
        cancelIdleAndOneShot()
        setWalkMs(0)
        if (isMovePose(poseRef.current) || poseRef.current === 'wakeup') {
          poseRef.current = 'idle'
          setPose('idle')
        }
      }
    })

    const proceedCallWalk = (destX, callId) => {
      if (callId != null && activeCallIdRef.current !== callId) return
      const geom = displayGeometryRef.current
      const minX = geom ? (geom.minCatX ?? geom.minX ?? NORMAL_CAT_CX) : NORMAL_CAT_CX
      const maxX = geom ? (geom.maxCatX ?? geom.maxX ?? minX) : Math.max(minX, posRef.current.x)
      const cursorNum = typeof destX === 'number' ? destX : posRef.current.x
      const targetX = clamp(Math.round(cursorNum), minX, maxX)
      const dist = Math.abs(targetX - posRef.current.x)
      if (dist < 40) {
        activeCallIdRef.current = null
        window.api?.notifyCallWalkState?.(null)
        triggerAccentRef.current('is-squash')
        onCallMeow?.()
        return
      }

      clearCallWalkTimer()
      walkTweenRef.current = null

      const isDog = companionRef.current.id === 'dog'
      const anim = isDog ? (dist > FOLLOW_RUN_DIST_PX ? 'run' : 'trot') : 'walk'
      const dir = targetX < posRef.current.x ? 'left' : 'right'
      standingFacingRef.current = dir
      facingRef.current = dir
      const speedFactor = typeof catAnimationSpeedRef.current === 'number'
        ? catAnimationSpeedRef.current
        : (SPEED_FACTORS[catAnimationSpeedRef.current] || 1.0)
      const speedMult = getMovementSpeedMultiplier(statsRef.current?.energy ?? 100, new Date())
      const nominalSpeed = isDog
        ? (anim === 'run' ? DOG_RUN_SPEED_PX_S : DOG_TROT_SPEED_PX_S) * speedMult * speedFactor
        : computeNominalSpeed({ anim: 'walk', speedFactor, speedMult })
      const duration = computeWalkDuration({ dist, nominalSpeed, minDuration: 400 })
      const defaultStride = isDog
        ? (anim === 'run' ? DOG_RUN_PX_PER_CYCLE : DOG_TROT_PX_PER_CYCLE)
        : WALK_PX_PER_CYCLE
      const stridePxPerCycle = Math.max(1, getStrideForAnimRef.current?.(anim) ?? defaultStride)
      const baseFps = isDog ? (anim === 'run' ? 13 : 11) : 12
      const totalFrames = isDog ? 6 : 8
      const initialRate = clamp(nominalSpeed / (stridePxPerCycle * (baseFps / totalFrames)), 0.05, 4.0)

      liveWalkSpeedRef.current = initialRate
      setWalkSpeedRate(initialRate)
      poseRef.current = `${anim}-${dir}`
      setPose(poseRef.current)

      const startCallMovement = () => {
        if (callId != null && activeCallIdRef.current !== callId) return
        if (pausedRef.current || stayPutRef.current) return
        console.log(`[move] start source=call anim=${anim} from=(${Math.round(posRef.current.x)},${Math.round(posRef.current.y)}) to=(${Math.round(targetX)},${Math.round(posRef.current.y)}) dist=${Math.round(dist)}`)
        setWalkMs(duration)
        triggerAccentRef.current('is-stretch')
        walkCyclesCompletedRef.current = 0
        const startNow = performance.now()
        const tweenRef = {
          kind: 'call',
          callId,
          anim,
          dir,
          isDog,
          totalFrames,
          startX: posRef.current.x,
          lastRenderedX: posRef.current.x,
          targetX,
          dist,
          strideL: stridePxPerCycle,
          baseFps,
          startTime: startNow,
          lastTickNow: startNow,
          duration,
          rafCount: 0,
          cyclesAccum: 0,
          ipcTimeTotalMs: 0,
          ipcCount: 0,
          arrivedPendingPose: false,
          cancelling: false,
          cancelled: false,
          endNow: null,
          loggedSummary: false,
          onComplete: () => {
            if (activeCallIdRef.current === callId) {
              activeCallIdRef.current = null
              window.api?.notifyCallWalkState?.(null)
            }
            clearCallWalkTimer()
            liveWalkSpeedRef.current = 1
            setWalkMs(0)
            setWalkSpeedRate(1)
            if (isMovePose(poseRef.current)) {
              poseRef.current = 'idle'
              setPose('idle')
            }
            if (!tweenRef.cancelled) {
              triggerAccentRef.current('is-squash')
              onCallMeow?.()
            }
            window.api?.persistPosition?.(tweenRef.targetX, posRef.current.y)
          },
        }
        walkTweenRef.current = tweenRef
        dragTargetRef.current = { x: targetX, y: posRef.current.y }
      }

      if (currentDrawnAnimRef.current === anim) {
        startCallMovement()
      } else {
        const cancelShown = waitForAnimShownRef.current?.(
          anim,
          () => {
            if (currentDrawnAnimRef.current !== anim) return
            startCallMovement()
          },
          {
            timeoutMs: 600,
            onTimeout: () => {
              console.log(`[walk] ABORT reason=anim_not_shown source=call anim=${anim}`)
              if (activeCallIdRef.current === callId) {
                activeCallIdRef.current = null
                window.api?.notifyCallWalkState?.(null)
              }
              if (isMovePose(poseRef.current)) {
                poseRef.current = 'idle'
                setPose('idle')
              }
            },
          }
        )
        if (cancelShown) {
          callWalkTimeoutRef.current = cancelShown
        }
      }
    }

    return () => {
      unsub?.()
      unsubCancel?.()
      clearCallWalkTimer()
    }
  }, [isReminder, chatState, cancelIdleAndOneShot, playOneShot, onCallMeow, moodHandleShortcutCall, beginSmoothWalkStop])

  // ── Part 5: Launch Greeting ───────────────────────────────────────────────
  useEffect(() => {
    if (hasLaunchedRef.current) return
    hasLaunchedRef.current = true

    // Small delay after mount before playing launch greeting
    const timer = setTimeout(() => {
      playOneShot('wakeup', () => {
        poseRef.current = 'idle'
        setPose('idle')
      })
      onLaunchMeow?.()
      onTriggerRemark?.('launch')
    }, 400)

    return () => clearTimeout(timer)
  }, [playOneShot, onLaunchMeow, onTriggerRemark])

  // ── Part 6: Low Battery Monitoring ────────────────────────────────────────
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getBattery !== 'function') {
      return
    }

    let cancelled = false
    let batteryInstance = null
    let onBatteryChange = null

    const handleBatteryUpdate = (battery) => {
      const isLow = battery.level < 0.20 && !battery.charging
      isLowBatteryRef.current = isLow

      if (isLow) {
        const now = Date.now()
        // Remark once per 30 minutes
        if (now - lastLowBatteryRemarkRef.current > 30 * 60 * 1000) {
          lastLowBatteryRemarkRef.current = now
          onTriggerRemark?.('lowBattery')
        }
      }
    }

    navigator.getBattery().then((battery) => {
      if (cancelled) return
      batteryInstance = battery
      handleBatteryUpdate(battery)

      onBatteryChange = () => handleBatteryUpdate(battery)
      battery.addEventListener('levelchange', onBatteryChange)
      battery.addEventListener('chargingchange', onBatteryChange)
    }).catch((err) => {
      console.warn('[Mascot] navigator.getBattery failed:', err)
    })

    return () => {
      cancelled = true
      if (batteryInstance && onBatteryChange) {
        batteryInstance.removeEventListener('levelchange', onBatteryChange)
        batteryInstance.removeEventListener('chargingchange', onBatteryChange)
      }
    }
  }, [onTriggerRemark])

  // ── Keep the cat on-screen if the overlay is resized ──────────────────────
  useEffect(() => {
    const onResize = () => {
      const next = clampToViewport(posRef.current.x, posRef.current.y)
      setX(next.x)
      setY(next.y)
      dragTargetRef.current = next
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [clampToViewport])


  // ── Drag & Click Handling ─────────────────────────────────────────────────
  // We attach pointermove/pointerup to `document` during drag so that events
  // keep flowing even when the 350×350 Electron window physically moves away
  // from under the cursor via Hyprland IPC.

  const recaptureDragPointer = () => {
    const el = containerRef.current
    const pointerId = dragPointerIdRef.current
    if (!el || pointerId == null) return
    try {
      if (el.hasPointerCapture?.(pointerId)) return
      el.setPointerCapture(pointerId)
    } catch (_) {
      // Wayland may reject capture while the native window is mid-resize.
    }
  }

  const unbindDragPointerListeners = () => {
    document.removeEventListener('pointermove', onDocPointerMove, true)
    document.removeEventListener('pointerup', onDocPointerUp, true)
    document.removeEventListener('pointercancel', onPointerCancel, true)
    document.removeEventListener('lostpointercapture', onLostPointerCapture, true)
    window.removeEventListener('blur', onWindowBlur, true)
  }
  unbindDragPointerListenersRef.current = unbindDragPointerListeners

  const bindGlobalPointerListeners = () => {
    document.addEventListener('pointermove', onDocPointerMove, true)
    document.addEventListener('pointerup', onDocPointerUp, true)
    document.addEventListener('pointercancel', onPointerCancel, true)
    document.addEventListener('lostpointercapture', onLostPointerCapture, true)
    window.addEventListener('blur', onWindowBlur, true)
  }

  const dragCoalesceRafRef = useRef(null)
  const dragPendingPosRef = useRef(null)

  const flushCoalescedDragMove = useCallback((src = 'pointer') => {
    dragCoalesceRafRef.current = null
    const next = dragPendingPosRef.current
    if (!next || !draggingRef.current || dragEndingRef.current) return
    dragPendingPosRef.current = null
    posRef.current = next
    setX(next.x)
    setY(next.y)
    if (isDebugRef.current) {
      console.log(`[drag] move src=${src} pos=(${Math.round(next.x)},${Math.round(next.y)})`)
    }
  }, [])

  const applyDragPointer = (event) => {
    if (dragEndingRef.current || !draggingRef.current) return
    let targetX
    let targetY

    if (dragExpandingRef.current) {
      // Window is still 160x128. clientX is local to the small window.
      // Global mouse = window cat center (posRef) + local offset from cat center.
      const globalMouseX = posRef.current.x + (event.clientX - (window.innerWidth / 2))
      const globalMouseY = posRef.current.y + (event.clientY - NORMAL_CAT_CY)
      targetX = globalMouseX - dragOffsetRef.current.x
      targetY = globalMouseY - dragOffsetRef.current.y
    } else {
      // Window is expanded to drag workArea at dragOriginRef.current.
      targetX = dragOriginRef.current.x + event.clientX - dragOffsetRef.current.x
      targetY = dragOriginRef.current.y + event.clientY - dragOffsetRef.current.y
    }

    const next = clampToViewport(targetX, targetY)
    dragTargetRef.current = next
    lastDragPointerRef.current = { clientX: event.clientX, clientY: event.clientY }

    if (!draggingRef.current) return
    dragPendingPosRef.current = next
    if (!dragCoalesceRafRef.current) {
      dragCoalesceRafRef.current = requestAnimationFrame(() => flushCoalescedDragMove('pointer'))
    }
  }

  const sendWindowMove = useCallback((rx, ry, moveKind = 'window_sync') => {
    if (!window.api?.moveWindow) return false
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) return false
    const movePerm = evaluateMovementPermission({
      isHidden: pausedRef.current,
      isDragging: draggingRef.current,
      isDropFalling: fallingRef.current || Boolean(fallRafRef.current) || moveKind === 'drop_fall',
      isStayPut: stayPutRef.current,
      isAsleep: poseRef.current === 'sleep',
      chatOpen: chatStateRef.current !== 'idle',
      activeCard: activeCardTierRef.current,
      kind: moveKind,
    })
    if (!movePerm.allowed) return false
    if (lastSentMoveRef.current.x === rx && lastSentMoveRef.current.y === ry) return false
    lastSentMoveRef.current = { x: rx, y: ry }
    if (DEBUG_MOVE_WINDOW) {
      console.log(`[Renderer] calling moveWindow(${rx}, ${ry}) draggingRef=${draggingRef.current} walkTween=${!!walkTweenRef.current}`)
    }
    const ipcStart = performance.now()
    window.api.moveWindow(rx, ry, moveKind, movementEpochRef.current)
    const ipcElapsed = performance.now() - ipcStart
    if (walkTweenRef.current) {
      walkTweenRef.current.ipcTimeTotalMs = (walkTweenRef.current.ipcTimeTotalMs || 0) + ipcElapsed
      walkTweenRef.current.ipcCount = (walkTweenRef.current.ipcCount || 0) + 1
    }
    return true
  }, [])
  const sendWindowMoveRef = useRef(sendWindowMove)
  sendWindowMoveRef.current = sendWindowMove

  const requestMascotWindowMode = async (px, py) => {
    if (isBigTreatmentRef.current) {
      console.log('[Renderer] setWindowMode(mascot) suppressed: big treatment active')
      return { applied: false, suppressedByTreatment: true }
    }
    if (!window.api?.setWindowMode) return { applied: true }
    return await window.api.setWindowMode('mascot', px, py)
  }

  const beginGravityFallOrIdle = (dropX, dropY, mascotResizeApplied = true) => {
    const { y: floorY } = clampToViewport(dropX, 999999)
    const isFalling = dropY < floorY - 5

    if (isFalling) {
      console.log(`[move] start source=gravity_fall from=(${Math.round(dropX)},${Math.round(dropY)}) to=(${Math.round(dropX)},${Math.round(floorY)})`)
      setFalling(true)
      poseRef.current = 'fall'
      setPose('fall')
      fallVelocityRef.current = 0
      justDroppedRef.current = true
      fallRafRef.current = true
      fallHandleRef.current = runGravityDropFall({
        startX: dropX,
        startY: dropY,
        getFloorY: (cx) => clampToViewport(cx, 999999).y,
        shouldAbort: () => draggingRef.current || dragPointerDownRef.current || isBigTreatmentRef.current || pausedRef.current,
        onFrame: (cx, ny) => {
          posRef.current = { x: cx, y: ny }
          setY(ny)
          dragTargetRef.current = { ...posRef.current }
        },
        onLand: (cx, ny) => {
          posRef.current = { x: cx, y: ny }
          setY(ny)
          dragTargetRef.current = { ...posRef.current }
          setFalling(false)
          triggerAccentRef.current('is-squash')
          setRoamEpoch((n) => n + 1)
          fallRafRef.current = null
          fallHandleRef.current = null
          const landAnim = companionRef.current.landAnim
          if (landAnim && playOnceAnimationRef.current) {
            playOnceAnimationRef.current(null, landAnim, () => {
              poseRef.current = 'idle'
              setPose('idle')
            })
          } else {
            poseRef.current = 'idle'
            setPose('idle')
          }
        },
        onAbort: () => {
          setFalling(false)
          fallRafRef.current = null
          fallHandleRef.current = null
        },
        sendMove: (rx, ry, kind) => sendWindowMoveRef.current?.(rx, ry, kind),
        setDropFallState: (active, opts) => window.api?.setDropFallState?.(active, opts),
        persistPosition: (px, py) => window.api?.persistPosition?.(px, py),
      })
    } else {
      poseRef.current = 'idle'
      setPose('idle')
      triggerAccent('is-squash')
      if (!isReminderRef.current) {
        justDroppedRef.current = true
        console.log(`[Renderer] onDragEnd scheduling roam resume via setRoamEpoch (after await + draggingRef=false mascotApplied=${mascotResizeApplied})`)
        setRoamEpoch((n) => n + 1)
      }
    }
  }

  const dumpDragDomElements = useCallback((phase) => {
    if (!isDebugRef.current) return
    try {
      const root = document.getElementById('root') || document.body
      const nodes = root ? Array.from(root.querySelectorAll('*')) : []
      const visible = []
      for (const el of nodes) {
        const cs = window.getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) continue
        visible.push({
          tag: el.tagName.toLowerCase(),
          cls: typeof el.className === 'string' ? el.className.trim() : '',
          rect: `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`,
          opacity: cs.opacity,
          bg: cs.backgroundColor,
          shadow: cs.boxShadow,
          filter: cs.filter,
          backdrop: cs.backdropFilter,
        })
      }
      console.log(`[drag-dom] phase=${phase} win=${window.innerWidth}x${window.innerHeight} elements=${JSON.stringify(visible)}`)
    } catch (_) {
      /* ignore */
    }
  }, [])

  const startDrag = async (event) => {
    if (pausedRef.current || isBigTreatmentRef.current) return
    const wasTweenInFlight = Boolean(walkTweenRef.current || activeMoveHandleRef.current)
    const wasCallInFlight = Boolean(activeCallIdRef.current != null || walkTweenRef.current?.kind === 'call')
    cancelActiveZoomiesRef.current?.('drag')
    movementEpochRef.current += 1
    window.api?.bumpMovementEpoch?.(movementEpochRef.current)
    if (wasCallInFlight) {
      console.log(`[call] cancelled companion=${companionRef.current.id} reason=drag`)
    }
    console.log(
      `[drag] pickup pos=(${Math.round(posRef.current.x)},${Math.round(posRef.current.y)}) pose=${poseRef.current} ` +
      `inFlight=${JSON.stringify({ tween: wasTweenInFlight, pendingMoves: wasCallInFlight, follow: false })}`
    )
    setTimeout(() => dumpDragDomElements('pickup+100ms'), 100)
    console.log(`[move] start source=drag from=(${Math.round(posRef.current.x)},${Math.round(posRef.current.y)})`)
    isStartingDragRef.current = true
    dragStartedRef.current = true
    dragPointerIdRef.current = event.pointerId
    try { containerRef.current?.setPointerCapture(event.pointerId) } catch (err) { void err }

    if (activeCallIdRef.current != null || walkTweenRef.current?.kind === 'call') {
      activeCallIdRef.current = null
      window.api?.notifyCallWalkState?.(null)
    }
    if (callWalkTimeoutRef.current) {
      if (typeof callWalkTimeoutRef.current === 'function') {
        callWalkTimeoutRef.current()
      } else {
        clearTimeout(callWalkTimeoutRef.current)
      }
      callWalkTimeoutRef.current = null
    }
    if (activeMoveHandleRef.current) {
      activeMoveHandleRef.current.cancel('drag')
      activeMoveHandleRef.current = null
    }
    clearWalkTweenRef.current?.({ reason: 'drag', resetPose: false })
    walkTweenRef.current = null
    cancelIdleAndOneShot({ forceCancelWake: true })
    clearTimeout(typingRevertTimeoutRef.current)
    typingRevertTimeoutRef.current = null
    typingActiveRef.current = false
    dragEndingRef.current = false
    pendingDragReleaseRef.current = null
    dragPointerDownRef.current = true
    draggingRef.current = true
    dragExpandingRef.current = true

    clearTimeout(roamTimeoutRef.current)
    roamTimeoutRef.current = null
    clearTimeout(accentTimerRef.current)
    accentTimerRef.current = null
    clearTimeout(idleBehaviorTimeoutRef.current)
    idleBehaviorTimeoutRef.current = null
    clearTimeout(eatTimeoutRef.current)
    eatTimeoutRef.current = null
    if (standSafetyTimeoutRef.current) {
      clearTimeout(standSafetyTimeoutRef.current)
      standSafetyTimeoutRef.current = null
    }
    if (standSitdownTimeoutRef.current) {
      clearTimeout(standSitdownTimeoutRef.current)
      standSitdownTimeoutRef.current = null
    }
    if (pendingDrinkTimerRef.current) {
      clearTimeout(pendingDrinkTimerRef.current)
      pendingDrinkTimerRef.current = null
    }
    pendingDrinkRef.current = false
    clearTimeout(petLeaveTimeoutRef.current)
    petLeaveTimeoutRef.current = null
    clearTimeout(petLeaveRoamTimeoutRef.current)
    petLeaveRoamTimeoutRef.current = null
    if (hungerLaterTimeoutRef.current) {
      clearTimeout(hungerLaterTimeoutRef.current)
      hungerLaterTimeoutRef.current = null
    }
    if (knockoffDelayTimeoutRef.current) {
      clearTimeout(knockoffDelayTimeoutRef.current)
      knockoffDelayTimeoutRef.current = null
    }
    if (justDroppedTimeoutRef.current) {
      clearTimeout(justDroppedTimeoutRef.current)
      justDroppedTimeoutRef.current = null
    }
    window.api?.setDropFallState?.(false, { abort: true })

    roamGenRef.current += 1
    setWalkMs(0)
    poseRef.current = 'drag'
    setPose('drag')
    snapVisualPosition()
    markInteraction()

    dragTargetRef.current = { x: posRef.current.x, y: posRef.current.y }

    const waitTwoRafs = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    setDragContainerHidden(true)
    await waitTwoRafs()
    let dragResizeApplied = true
    dragOriginRef.current = { x: 0, y: 0 }
    if (window.api?.setWindowMode && !isBigTreatmentRef.current) {
      const result = await window.api.setWindowMode('drag')
      dragResizeApplied = result?.applied === true
      if (Number.isFinite(result?.x) && Number.isFinite(result?.y)) {
        dragOriginRef.current = { x: result.x, y: result.y }
      }
      if (!dragResizeApplied) {
        console.error('[Renderer] startDrag NOT switching to screen-space CSS: hyprctl did not confirm fullscreen size')
      }
    }

    dragExpandingRef.current = false
    isStartingDragRef.current = false

    const pendingRelease = pendingDragReleaseRef.current
    pendingDragReleaseRef.current = null

    if (!dragPointerDownRef.current || pendingRelease || dragEndingRef.current) {
      if (dragEndingRef.current) return
      console.log('[Renderer] startDrag aborted: pointer released before fullscreen confirmed')
      unbindDragPointerListeners()
      dragPointerIdRef.current = null
      let mascotApplied = true
      if (dragResizeApplied && window.api?.setWindowMode && !isBigTreatmentRef.current) {
        const res = await requestMascotWindowMode(posRef.current.x, posRef.current.y)
        mascotApplied = res?.applied === true
      }
      draggingRef.current = false
      setDragging(false)
      await waitTwoRafs()
      setDragContainerHidden(false)
      beginGravityFallOrIdle(posRef.current.x, posRef.current.y, mascotApplied)
      return
    }

    if (!dragResizeApplied) {
      unbindDragPointerListeners()
      draggingRef.current = false
      setDragging(false)
      poseRef.current = 'idle'
      setPose('idle')
      await waitTwoRafs()
      setDragContainerHidden(false)
      return
    }

    const latestPointer = lastDragPointerRef.current
    const targetX = dragOriginRef.current.x + latestPointer.clientX - dragOffsetRef.current.x
    const targetY = dragOriginRef.current.y + latestPointer.clientY - dragOffsetRef.current.y
    const next = clampToViewport(targetX, targetY)
    dragTargetRef.current = next
    posRef.current = next
    setX(next.x)
    setY(next.y)

    recaptureDragPointer()
    setDragging(true)
    await waitTwoRafs()
    setDragContainerHidden(false)
  }

  const onLostPointerCapture = (event) => {
    if (!dragPointerDownRef.current && !draggingRef.current) {
      if (dragPointerIdRef.current != null && event.pointerId === dragPointerIdRef.current) {
        dragPointerIdRef.current = null
      }
      return
    }
    if (dragEndingRef.current) return
    if (dragPointerIdRef.current != null && event.pointerId !== dragPointerIdRef.current) return
    console.log('[Renderer] lostpointercapture during drag; recapturing')
    recaptureDragPointer()
  }

  const onPointerCancel = (event) => {
    if (dragStartedRef.current || draggingRef.current) {
      lastDragPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
      console.log(`[Renderer] pointercancel ignored (resize/capture loss); expanding=${dragExpandingRef.current} buttons=${event.buttons}`)
      recaptureDragPointer()
    } else {
      if (dragPointerIdRef.current != null) {
        try {
          containerRef.current?.releasePointerCapture(dragPointerIdRef.current)
        } catch (_) {
          // ignore
        }
        dragPointerIdRef.current = null
      }
      buttonPointersRef.current = { 0: null, 1: null, 2: null }
      clearTimeout(leftClickTimerRef.current)
      clearTimeout(rightClickTimerRef.current)
      leftClickTimerRef.current = null
      rightClickTimerRef.current = null
      unbindDragPointerListeners()
    }
  }

  const onDragEnd = async (event) => {
    if (dragEndingRef.current) return
    if (!dragPointerDownRef.current && !draggingRef.current) return

    if (event?.type === 'pointercancel') {
      onPointerCancel(event)
      return
    }
    if (dragExpandingRef.current) {
      console.log(`[Renderer] deferring ${event?.type || 'blur'} during drag-start expand`)
      pendingDragReleaseRef.current = event || { type: 'pointerrelease' }
      dragPointerDownRef.current = false
      return
    }

    dragEndingRef.current = true
    dragExpandingRef.current = false
    dragPointerDownRef.current = false

    lastInteractRef.current = Date.now()

    unbindDragPointerListeners()
    dragPointerIdRef.current = null

    if (dragCoalesceRafRef.current) {
      cancelAnimationFrame(dragCoalesceRafRef.current)
      dragCoalesceRafRef.current = null
    }
    dragPendingPosRef.current = null

    const finalPos = dragTargetRef.current
    posRef.current = finalPos
    setX(finalPos.x)
    setY(finalPos.y)
    console.log(`[drag] release pos=(${Math.round(finalPos.x)},${Math.round(finalPos.y)})`)

    const logCatBoundsVsWindow = (tag) => {
      const el = containerRef.current
      const cs = el ? window.getComputedStyle(el) : null
      const innerW = window.innerWidth
      const innerH = window.innerHeight
      const catW = el?.offsetWidth || FALLBACK_WIDTH
      const catH = el?.offsetHeight || FALLBACK_HEIGHT
      const dragCssInside160x128 = finalPos.x >= 0 && finalPos.x <= 160 && finalPos.y >= 0 && finalPos.y <= 128
      const dragCssInsideInner = finalPos.x >= 0 && finalPos.x <= innerW && finalPos.y >= 0 && finalPos.y <= innerH
      const centeredCssInsideInner = innerW >= catW && innerH >= catH
      console.log(
        `[Renderer] ${tag} inner=${innerW}x${innerH} catBox=${catW}x${catH} css left=${cs?.left} top=${cs?.top} transform=${cs?.transform} draggingRef=${draggingRef.current} walkTween=${!!walkTweenRef.current} finalPos=(${finalPos.x}, ${finalPos.y}) dragCssInside160x128=${dragCssInside160x128} dragCssInsideInner=${dragCssInsideInner} centeredCssFitsInner=${centeredCssInsideInner}`
      )
    }

    // Shrink window back to 160x128 and reposition at the cat's final center.
    // AWAIT this transition so the window fully moves to the right spot
    // before we turn off drag mode (which switches CSS back to centered)
    // and before we resume the roaming loop.
    console.log(`[Renderer] onDragEnd type=${event?.type} BEFORE setWindowMode mascot finalPos=(${finalPos.x}, ${finalPos.y}) draggingRef=${draggingRef.current} walkTween=${!!walkTweenRef.current}`)
    logCatBoundsVsWindow('onDragEnd before await mascot')
    let mascotResizeApplied = true
    if (isBigTreatmentRef.current) {
      savedPosRef.current = { x: finalPos.x, y: finalPos.y }
    } else {
      savedPosRef.current = null
    }
    const waitTwoRafs = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    if (window.api?.setWindowMode && !isBigTreatmentRef.current) {
      setDragContainerHidden(true)
      await waitTwoRafs()
      lastSentMoveRef.current = { x: Math.round(finalPos.x), y: Math.round(finalPos.y) }
      const mascotResult = await requestMascotWindowMode(finalPos.x, finalPos.y)
      mascotResizeApplied = mascotResult?.applied === true
      console.log(`[Renderer] onDragEnd setWindowMode(mascot) resolved ${JSON.stringify(mascotResult)}`)
      if (!mascotResizeApplied && !mascotResult?.suppressedByTreatment) {
        console.error('[Renderer] onDragEnd hyprctl did not confirm 160x128 before roam resume')
      }
    }
    console.log('[Renderer] onDragEnd AFTER await setWindowMode mascot — about to set draggingRef=false and resume roam')
    logCatBoundsVsWindow('onDragEnd after await mascot, still draggingRef=true')

    draggingRef.current = false
    setDragging(false)
    dragEndingRef.current = false
    await waitTwoRafs()
    setDragContainerHidden(false)
    setTimeout(() => dumpDragDomElements('release+100ms'), 100)
    setTimeout(() => dumpDragDomElements('release+300ms'), 300)
    logCatBoundsVsWindow('onDragEnd after draggingRef=false (React dragging state still true until next paint)')

    justDroppedRef.current = true
    if (justDroppedTimeoutRef.current) {
      clearTimeout(justDroppedTimeoutRef.current)
    }
    justDroppedTimeoutRef.current = setTimeout(() => {
      justDroppedTimeoutRef.current = null
      justDroppedRef.current = false
    }, 400)

    beginGravityFallOrIdle(finalPos.x, finalPos.y, mascotResizeApplied)
  }

  const handleButtonRelease = (b, event) => {
    const downInfo = buttonPointersRef.current[b]
    buttonPointersRef.current[b] = null

    if (b === targetDragButton) {
      if (dragStartedRef.current || draggingRef.current) {
        onDragEnd(event)
        dragStartedRef.current = false
        return
      }
      if (isStartingDragRef.current) {
        dragPointerDownRef.current = false
        dragEndingRef.current = true
        return
      }
      if (isDebugRef.current) {
        console.log('[drag] released before threshold (click)')
      }
      if (dragPointerIdRef.current != null) {
        try {
          containerRef.current?.releasePointerCapture(dragPointerIdRef.current)
        } catch (_) {
          // ignore
        }
        dragPointerIdRef.current = null
      }
    }

    if (
      !buttonPointersRef.current[0] &&
      !buttonPointersRef.current[1] &&
      !buttonPointersRef.current[2] &&
      !draggingRef.current &&
      !dragExpandingRef.current &&
      !isStartingDragRef.current
    ) {
      unbindDragPointerListeners()
    }

    if (draggingRef.current || dragStartedRef.current || justDroppedRef.current) {
      return
    }
    if (!downInfo) return
    if (clickToInteract === false) return

    const eventX = event?.screenX ?? downInfo.screenX
    const eventY = event?.screenY ?? downInfo.screenY
    const dx = Math.abs(eventX - downInfo.screenX)
    const dy = Math.abs(eventY - downInfo.screenY)
    if (Math.hypot(dx, dy) >= CLICK_MAX_DISTANCE) return
    if (Date.now() - downInfo.time > 800) return

    moodHandleBodyClick()

    if (b === 0) {
      const now = Date.now()
      const prev = lastLeftClickRef.current
      const isDoubleClick = (now - prev.time <= CLICK_MAX_DURATION) &&
        Math.hypot(eventX - prev.x, eventY - prev.y) <= CLICK_MAX_DISTANCE

      if (isDoubleClick) {
        clearTimeout(leftClickTimerRef.current)
        leftClickTimerRef.current = null
        lastLeftClickRef.current = { time: 0, x: 0, y: 0 }
        if (companionRef.current.capabilities?.playBow && evaluateDogReactionCooldown({ lastReactionAt: lastDogPlayBowRef.current, nowMs: now })) {
          lastDogPlayBowRef.current = now
          playOneShotRef.current?.('playbow')
        }
        if (doubleClickAction !== 'none') {
          executeDoubleClickAction(doubleClickAction)
        }
      } else {
        lastLeftClickRef.current = { time: now, x: eventX, y: eventY }
        if (doubleClickAction !== 'none') {
          clearTimeout(leftClickTimerRef.current)
          leftClickTimerRef.current = setTimeout(() => {
            leftClickTimerRef.current = null
            handleBuiltInLeftClick()
          }, CLICK_MAX_DURATION)
        } else {
          clearTimeout(leftClickTimerRef.current)
          leftClickTimerRef.current = null
          handleBuiltInLeftClick()
        }
      }
    } else if (b === 2) {
      const now = Date.now()
      const prev = lastRightClickRef.current
      const isDoubleClick = (now - prev.time <= CLICK_MAX_DURATION) &&
        Math.hypot(eventX - prev.x, eventY - prev.y) <= CLICK_MAX_DISTANCE

      if (isDoubleClick) {
        clearTimeout(rightClickTimerRef.current)
        rightClickTimerRef.current = null
        lastRightClickRef.current = { time: 0, x: 0, y: 0 }
        if (rightDoubleClickAction !== 'none') {
          executeDoubleClickAction(rightDoubleClickAction)
        }
      } else {
        lastRightClickRef.current = { time: now, x: eventX, y: eventY }
        clearTimeout(rightClickTimerRef.current)
        rightClickTimerRef.current = null
        // Plain single right click intentionally does nothing (drag button only)
      }
    }
  }

  const onDocPointerMove = (event) => {
    if (!dragExpandingRef.current) {
      for (const b of [0, 1, 2]) {
        if (buttonPointersRef.current[b] && (event.buttons & BUTTON_MASK[b]) === 0) {
          handleButtonRelease(b, event)
        }
      }
    }

    lastDragPointerRef.current = { clientX: event.clientX, clientY: event.clientY }

    if (draggingRef.current || dragExpandingRef.current) {
      applyDragPointer(event)
      return
    }

    if (isStartingDragRef.current) return

    const dragDown = buttonPointersRef.current[targetDragButton]
    if (dragDown && dragBehavior !== false && !isBigTreatmentRef.current) {
      const dx = event.screenX - dragDown.screenX
      const dy = event.screenY - dragDown.screenY
      const dist = Math.hypot(dx, dy)
      if (dist > DRAG_START_THRESHOLD_PX) {
        if (isDebugRef.current) {
          console.log('[drag] threshold crossed -> start')
        }
        clearTimeout(leftClickTimerRef.current)
        clearTimeout(rightClickTimerRef.current)
        leftClickTimerRef.current = null
        rightClickTimerRef.current = null
        dragOffsetRef.current = {
          x: event.clientX - (window.innerWidth / 2),
          y: event.clientY - NORMAL_CAT_CY,
        }
        lastDragPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
        startDrag(event)
      }
    }
  }

  const onDocPointerUp = (event) => {
    handleButtonRelease(event.button, event)
  }

  const onWindowBlur = () => {
    if (dragExpandingRef.current) {
      console.log('[Renderer] ignoring transient blur during drag-start expand')
      return
    }
    if (dragStartedRef.current || draggingRef.current) {
      onDragEnd(null)
      dragStartedRef.current = false
    }
    if (dragPointerIdRef.current != null) {
      try {
        containerRef.current?.releasePointerCapture(dragPointerIdRef.current)
      } catch (_) {
        // ignore
      }
      dragPointerIdRef.current = null
    }
    buttonPointersRef.current = { 0: null, 1: null, 2: null }
    clearTimeout(leftClickTimerRef.current)
    clearTimeout(rightClickTimerRef.current)
    leftClickTimerRef.current = null
    rightClickTimerRef.current = null
    unbindDragPointerListeners()
  }

  const handlePointerDown = (event) => {
    if (pausedRef.current) return
    lastActivityRef.current = Date.now()
    pendingWakeReasonRef.current = 'click'
    window.api?.reportActivity?.()
    if (event.target.closest?.('.mascot-reminder-card')) return
    if (isBigTreatment || isBigTreatmentRef.current) return
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return

    cancelActiveLifeChainRef.current?.('pointerdown')

    if (event.button === 1) {
      event.preventDefault()
    }

    if (fallHandleRef.current || fallRafRef.current) {
      if (fallHandleRef.current) {
        fallHandleRef.current.cancel({ notifyGate: true })
        fallHandleRef.current = null
      } else {
        cancelAnimationFrame(fallRafRef.current)
        window.api?.setDropFallState?.(false, { abort: true })
      }
      fallRafRef.current = null
      setFalling(false)
    }

    buttonPointersRef.current[event.button] = {
      screenX: event.screenX,
      screenY: event.screenY,
      clientX: event.clientX,
      clientY: event.clientY,
      time: Date.now(),
    }

    if (event.button === targetDragButton) {
      if (isDebugRef.current) {
        console.log('[drag] press')
      }
      isStartingDragRef.current = false
      dragStartedRef.current = false
      dragPointerIdRef.current = event.pointerId
      try {
        containerRef.current?.setPointerCapture(event.pointerId)
      } catch (_) {
        // ignore
      }
      dragOffsetRef.current = {
        x: event.clientX - (window.innerWidth / 2),
        y: event.clientY - NORMAL_CAT_CY,
      }
      lastDragPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    }

    bindGlobalPointerListeners()
  }

  // Keep original handler names for the JSX props; pointerMove/Up on the
  // element are no-ops now — the document listeners do the real work.
  const handlePointerMove = () => {}
  const handlePointerUp = () => {}

  // ── Hitbox Hover (Pet) ────────────────────────────────────────────────────
  const handleHeadPointerEnter = () => {
    isPointerInHeadRef.current = true
    clearTimeout(petLeaveTimeoutRef.current)
    petLeaveTimeoutRef.current = null
    clearTimeout(petLeaveRoamTimeoutRef.current)
    petLeaveRoamTimeoutRef.current = null
    if (!isHoveringHead) {
      strokeTrackingRef.current = { currentDir: 0, apexX: 0, reversals: [] }
    }
  }

  const handleHeadPointerMove = (event) => {
    if (
      poseRef.current === 'sleep' ||
      draggingRef.current ||
      dragPointerDownRef.current ||
      isReminder ||
      pomodoroCelebrating ||
      isCareActionRef.current ||
      poseRef.current === 'eat' ||
      poseRef.current === 'drink' ||
      pose === 'eat' ||
      pose === 'drink' ||
      falling ||
      Boolean(fallRafRef.current) ||
      poseRef.current === 'fall' ||
      chatState === 'waiting' ||
      chatState === 'reply' ||
      chatAnimPhase === 'sending' ||
      chatAnimPhase === 'thinking' ||
      chatAnimPhase === 'replying' ||
      poseRef.current === 'talk' ||
      poseRef.current === 'curious'
    ) {
      return
    }
    isPointerInHeadRef.current = true
    clearTimeout(petLeaveTimeoutRef.current)
    petLeaveTimeoutRef.current = null
    if (isHoveringHead) return
    if (walkTweenRef.current?.cancelling && walkTweenRef.current?.cancelReason === 'pet') return

    const tracking = strokeTrackingRef.current
    const currentX = event.clientX
    const now = Date.now()

    if (tracking.currentDir === 0) {
      tracking.apexX = currentX
      tracking.currentDir = 1
    } else if (tracking.currentDir === 1) {
      if (currentX > tracking.apexX) {
        tracking.apexX = currentX
      } else if (tracking.apexX - currentX >= 6) {
        tracking.currentDir = -1
        tracking.apexX = currentX
        tracking.reversals.push(now)
      }
    } else if (tracking.currentDir === -1) {
      if (currentX < tracking.apexX) {
        tracking.apexX = currentX
      } else if (currentX - tracking.apexX >= 6) {
        tracking.currentDir = 1
        tracking.apexX = currentX
        tracking.reversals.push(now)
      }
    }

    tracking.reversals = tracking.reversals.filter((t) => now - t <= 800)

    if (tracking.reversals.length >= 2) {
      tracking.reversals = []

      const clearCallState = () => {
        activeCallIdRef.current = null
        window.api?.notifyCallWalkState?.(null)
        if (callWalkTimeoutRef.current) {
          if (typeof callWalkTimeoutRef.current === 'function') {
            callWalkTimeoutRef.current()
          } else {
            clearTimeout(callWalkTimeoutRef.current)
          }
          callWalkTimeoutRef.current = null
        }
      }

      const activatePetPose = () => {
        clearCallState()
        clearTimeout(roamTimeoutRef.current)
        roamTimeoutRef.current = null
        clearTimeout(idleBehaviorTimeoutRef.current)
        idleBehaviorTimeoutRef.current = null
        if (standSafetyTimeoutRef.current) {
          clearTimeout(standSafetyTimeoutRef.current)
          standSafetyTimeoutRef.current = null
        }
        cancelIdleAndOneShot()
        postureRef.current = 'sit'
        lastSeatedTimeRef.current = Date.now()
        poseRef.current = 'idle'
        setPose('idle')
        setIsHoveringHead(true)
        lastInteractRef.current = Date.now()
        onPetStart?.()
        if (companionRef.current.capabilities?.playBow && evaluateDogReactionCooldown({ lastReactionAt: lastDogPlayBowRef.current, nowMs: Date.now() })) {
          lastDogPlayBowRef.current = Date.now()
          playOneShotRef.current?.('playbow')
        }
        if (Math.random() < 0.40) {
          playMeowRef.current?.('pet')
        }
        moodHandlePetStart()
        moodHandlePetStateChange(true)
      }

      const tween = walkTweenRef.current
      if (tween && !tween.arrivedPendingPose) {
        clearTimeout(roamTimeoutRef.current)
        roamTimeoutRef.current = null
        clearTimeout(idleBehaviorTimeoutRef.current)
        idleBehaviorTimeoutRef.current = null
        if (!tween.cancelling) {
          beginSmoothWalkStop('pet')
        } else {
          clearCallState()
        }
        if (isChainActiveRef.current) {
          cancelActiveLifeChainRef.current?.('cancelIdleAndOneShot')
        }
        tween.onComplete = () => {
          walkTweenRef.current = null
          clearCallState()
          liveWalkSpeedRef.current = 1
          setWalkMs(0)
          setWalkSpeedRate(1)
          const stillBlocked =
            draggingRef.current ||
            dragPointerDownRef.current ||
            isReminderRef.current ||
            pomodoroCelebratingRef.current ||
            isCareActionRef.current ||
            Boolean(fallRafRef.current) ||
            poseRef.current === 'sleep' ||
            poseRef.current === 'eat' ||
            poseRef.current === 'drink' ||
            poseRef.current === 'fall' ||
            chatStateRef.current === 'waiting' ||
            chatStateRef.current === 'reply' ||
            poseRef.current === 'talk' ||
            poseRef.current === 'curious'
          if (stillBlocked) return
          if (isPointerInHeadRef.current) {
            activatePetPose()
          } else {
            postureRef.current = 'sit'
            lastSeatedTimeRef.current = Date.now()
            poseRef.current = 'idle'
            setPose('idle')
          }
        }
        return
      }

      activatePetPose()
    }
  }

  const handleHeadPointerLeave = () => {
    isPointerInHeadRef.current = false
    if (poseRef.current === 'sleep') return
    clearTimeout(petLeaveTimeoutRef.current)
    petLeaveTimeoutRef.current = null
    if (isHoveringHead) {
      petLeaveTimeoutRef.current = setTimeout(() => {
        petLeaveTimeoutRef.current = null
        setIsHoveringHead(false)
        moodHandlePetStateChange(false)
        calmUntilRef.current = Date.now() + 2000
        if (petLeaveRoamTimeoutRef.current) {
          clearTimeout(petLeaveRoamTimeoutRef.current)
        }
        petLeaveRoamTimeoutRef.current = setTimeout(() => {
          petLeaveRoamTimeoutRef.current = null
          setRoamEpoch((n) => n + 1)
        }, 2000)
      }, 400)
    }
    strokeTrackingRef.current = { currentDir: 0, apexX: 0, reversals: [] }
  }

  const handleMouseEnter = () => {
    setIsHoveringCat(true)
    handlePointerNearForChase?.()
  }
  const handleMouseLeave = () => {
    setIsHoveringCat(false)
  }

  useEffect(() => {
    const chainListeners = chainAnimEndListenersRef.current
    const animEndListeners = onceAnimEndListenersRef.current
    const shownListeners = shownListenersRef.current
    return () => {
      // Clean up document-level listeners, active timers, and animation frames on unmount
      cancelActiveLifeChainRef.current?.('unmount')
      unbindDragPointerListeners()
      clearTimeout(leftClickTimerRef.current)
      leftClickTimerRef.current = null
      clearTimeout(rightClickTimerRef.current)
      rightClickTimerRef.current = null
      clearTimeout(petLeaveTimeoutRef.current)
      petLeaveTimeoutRef.current = null
      clearTimeout(petLeaveRoamTimeoutRef.current)
      petLeaveRoamTimeoutRef.current = null
      clearTimeout(eatTimeoutRef.current)
      eatTimeoutRef.current = null
      isCareActionRef.current = false
      if (standSafetyTimeoutRef.current) {
        clearTimeout(standSafetyTimeoutRef.current)
        standSafetyTimeoutRef.current = null
      }
      if (standSitdownTimeoutRef.current) {
        clearTimeout(standSitdownTimeoutRef.current)
        standSitdownTimeoutRef.current = null
      }
      if (oneShotTimeoutRef.current) {
        clearTimeout(oneShotTimeoutRef.current)
        oneShotTimeoutRef.current = null
      }
      oneShotPoseRef.current = null
      oneShotCallbackRef.current = null
      if (callWalkTimeoutRef.current) {
        if (typeof callWalkTimeoutRef.current === 'function') {
          callWalkTimeoutRef.current()
        } else {
          clearTimeout(callWalkTimeoutRef.current)
        }
        callWalkTimeoutRef.current = null
      }
      activeCallIdRef.current = null
      if (chaseStartTimeoutRef.current) {
        clearTimeout(chaseStartTimeoutRef.current)
        chaseStartTimeoutRef.current = null
      }
      if (chaseRafRef.current) {
        cancelAnimationFrame(chaseRafRef.current)
        chaseRafRef.current = null
      }
      if (fallHandleRef.current || fallRafRef.current) {
        if (fallHandleRef.current) {
          fallHandleRef.current.cancel({ notifyGate: true })
          fallHandleRef.current = null
        } else {
          cancelAnimationFrame(fallRafRef.current)
          window.api?.setDropFallState?.(false, { abort: true })
        }
        fallRafRef.current = null
      }
      if (chatDoneTimerRef.current) {
        clearTimeout(chatDoneTimerRef.current)
        chatDoneTimerRef.current = null
      }
      if (reactionTimeoutRef.current) {
        clearTimeout(reactionTimeoutRef.current)
        reactionTimeoutRef.current = null
      }
      isReactionActiveRef.current = false
      if (pendingDrinkTimerRef.current) {
        clearTimeout(pendingDrinkTimerRef.current)
        pendingDrinkTimerRef.current = null
      }
      pendingDrinkRef.current = false
      if (idleBehaviorTimeoutRef.current) {
        clearTimeout(idleBehaviorTimeoutRef.current)
        idleBehaviorTimeoutRef.current = null
      }
      if (typingRevertTimeoutRef.current) {
        clearTimeout(typingRevertTimeoutRef.current)
        typingRevertTimeoutRef.current = null
      }
      if (roamTimeoutRef.current) {
        clearTimeout(roamTimeoutRef.current)
        roamTimeoutRef.current = null
      }
      if (accentTimerRef.current) {
        clearTimeout(accentTimerRef.current)
        accentTimerRef.current = null
      }
      if (hungerLaterTimeoutRef.current) {
        clearTimeout(hungerLaterTimeoutRef.current)
        hungerLaterTimeoutRef.current = null
      }
      if (knockoffDelayTimeoutRef.current) {
        clearTimeout(knockoffDelayTimeoutRef.current)
        knockoffDelayTimeoutRef.current = null
      }
      if (justDroppedTimeoutRef.current) {
        clearTimeout(justDroppedTimeoutRef.current)
        justDroppedTimeoutRef.current = null
      }
      wakingUpRef.current = false
      wakeTargetPoseRef.current = null
      wakeCallbacksRef.current = []
      walkTweenRef.current = null
      chainListeners.clear()
      animEndListeners.clear()
      shownListeners.clear()
    }
  }, [])

  useEffect(() => {
    if (!isDebug) {
      if (typeof window !== 'undefined' && window.__sbLife) {
        delete window.__sbLife
      }
      return undefined
    }

    window.__sbLife = {
      list: () => LIFE_CHAINS.map((c) => c.id),
      run: (id, opts = {}) => {
        if (!startLifeChainRef.current) return Promise.resolve(false)

        if (poseRef.current === 'sleep' || wakingUpRef.current) {
          if (isDebugRef.current) {
            console.log(`[life] debug run: cat is sleeping, waking up first for chain ${id}`)
          }
          suppressWakeStretchRef.current = true
          return new Promise((resolve) => {
            wakeToRef.current?.('idle', () => {
              setTimeout(() => {
                suppressWakeStretchRef.current = false
                if (startLifeChainRef.current) {
                  const started = startLifeChainRef.current(id, true)
                  resolve(!!started)
                } else {
                  resolve(false)
                }
              }, 600)
            })
          })
        }

        const isTyping = poseRef.current === 'typing' || poseRef.current === 'typingfast'
        if (opts.force) {
          if (isTyping || postureRef.current !== 'sit' || poseRef.current !== 'idle') {
            poseRef.current = 'idle'
            setPose('idle')
            postureRef.current = 'sit'
          }
          const started = startLifeChainRef.current(id, true)
          return Promise.resolve(!!started)
        }

        const isSeatedIdle =
          poseRef.current === 'idle' &&
          postureRef.current === 'sit' &&
          !isChainActiveRef.current &&
          !draggingRef.current &&
          !oneShotPoseRef.current

        if (isSeatedIdle) {
          const started = startLifeChainRef.current(id, true)
          return Promise.resolve(!!started)
        }

        console.log(`[life] debug run queued: pose=${poseRef.current}`)
        return new Promise((resolve) => {
          const startTime = Date.now()
          const pollInterval = setInterval(() => {
            if (Date.now() - startTime > 25000) {
              clearInterval(pollInterval)
              if (isDebugRef.current) {
                console.log(`[life] debug run queued timeout after 25s for chain ${id}`)
              }
              resolve(false)
              return
            }
            const ready =
              poseRef.current === 'idle' &&
              postureRef.current === 'sit' &&
              !isChainActiveRef.current &&
              !draggingRef.current &&
              !oneShotPoseRef.current &&
              !(mediaPlayingRef.current && (id === 'nap_elsewhere' || id === 'sleep'))
            if (ready) {
              clearInterval(pollInterval)
              const started = startLifeChainRef.current?.(id, true)
              resolve(!!started)
            }
          }, 250)
        })
      },
      stride: () => {
        const currentStrides = {
          walk: {
            defaultPx: WALK_PX_PER_CYCLE,
            effectivePx: getStrideForAnimRef.current?.('walk'),
            overridePx: strideOverridesRef.current.walk
          },
          run: {
            defaultPx: RUN_PX_PER_CYCLE,
            effectivePx: getStrideForAnimRef.current?.('run'),
            overridePx: strideOverridesRef.current.run
          }
        }
        console.log('[life] current stride configuration:', currentStrides)
        if (moveHistoryRef.current.length === 0) {
          console.log('[life] no moves recorded yet')
        } else {
          console.log('[life] last moves (up to 5):')
          console.table(moveHistoryRef.current)
        }
        return {
          strides: currentStrides,
          history: [...moveHistoryRef.current]
        }
      },
      setStride: (name, px) => {
        if (!['walk', 'run'].includes(name)) {
          console.warn(`[life] setStride: invalid anim '${name}'. Expected walk|run`)
          return false
        }
        const val = typeof px === 'number' && px > 0 ? px : null
        strideOverridesRef.current[name] = val
        console.log(`[life] stride override: ${name}=${val ?? 'default'}`)
        return true
      },
      moveTest: (name = 'walk', px = 150) => {
        if (isChainActiveRef.current || draggingRef.current) {
          console.warn('[life] moveTest abort: chain active or dragging')
          return false
        }
        const anim = ['walk', 'run'].includes(name) ? name : 'walk'
        const dist = typeof px === 'number' ? px : 150
        console.log(`[life] moveTest starting: anim=${anim}, px=${dist}`)
        ensureStandingRef.current?.(null, () => {
          poseRef.current = 'standidle'
          setPose('standidle')
          performMovementRef.current?.({
            anim,
            distanceOrTarget: dist,
            onArrive: () => {
              poseRef.current = 'standidle'
              setPose('standidle')
              setTimeout(() => {
                ensureSittingRef.current?.(null, () => {
                  poseRef.current = 'idle'
                  setPose('idle')
                  console.log(`[life] moveTest complete: anim=${anim}`)
                })
              }, 800)
            },
            onAbort: (reason) => {
              console.warn(`[life] moveTest aborted: ${reason}`)
              ensureSittingRef.current?.(null, () => {
                poseRef.current = 'idle'
                setPose('idle')
              })
            }
          })
        })
        return true
      },
      care: (action) => {
        if (!['eat', 'drink'].includes(action)) {
          console.warn(`[life] care: unknown action '${action}'. Expected eat|drink`)
          return false
        }
        performCareActionRef.current?.(action, true)
        return true
      },
      meow: () => {
        playMeowRef.current?.('debug', true)
        return true
      },
      react: (reaction) => {
        if (!['sad', 'annoyed'].includes(reaction)) {
          console.warn(`[life] react: unknown reaction '${reaction}'. Expected sad|annoyed`)
          return false
        }
        return performReactionRef.current?.(reaction, 'debug', true) ?? false
      },
      idlePause: (val) => {
        setDebugIdlePauseOverride(Boolean(val))
        return Boolean(val)
      },
      chatState: (state) => {
        if (!['sending', 'thinking', 'replying', 'done'].includes(state)) {
          console.warn(`[life] chatState: unknown state '${state}'. Expected sending|thinking|replying|done`)
          return false
        }
        triggerChatAnimPhaseRef.current?.(state)
        return true
      },
      perf: (enable) => {
        if (!enable) {
          if (perfIntervalRef.current) {
            clearInterval(perfIntervalRef.current)
            perfIntervalRef.current = null
            console.log('[perf] Profiling stopped')
          }
          return false
        }
        if (perfIntervalRef.current) {
          clearInterval(perfIntervalRef.current)
        }
        console.log('[perf] Profiling started (reporting every 10s)')
        let lastReportTime = Date.now()
        let lastRenders = window.__sbPerfCounters?.mascotRenders || 0
        let lastRafs = window.__sbPerfCounters?.rafTicks || 0
        let lastDraws = window.__sbPerfCounters?.canvasDraws || 0
        let lastTimers = window.__sbPerfCounters?.timerTicks || 0
        let lastHyprctl = 0
        let lastIpcReceived = {}
        let lastIpcSent = {}

        const report = async () => {
          const now = Date.now()
          const elapsedSec = (now - lastReportTime) / 1000 || 10
          lastReportTime = now

          const curRenders = window.__sbPerfCounters?.mascotRenders || 0
          const curRafs = window.__sbPerfCounters?.rafTicks || 0
          const curDraws = window.__sbPerfCounters?.canvasDraws || 0
          const curTimers = window.__sbPerfCounters?.timerTicks || 0

          const diffRenders = ((curRenders - lastRenders) / elapsedSec).toFixed(1)
          const diffRafs = ((curRafs - lastRafs) / elapsedSec).toFixed(1)
          const diffDraws = ((curDraws - lastDraws) / elapsedSec).toFixed(1)
          const diffTimers = ((curTimers - lastTimers) / elapsedSec).toFixed(1)

          lastRenders = curRenders
          lastRafs = curRafs
          lastDraws = curDraws
          lastTimers = curTimers

          let diffHyprctl = '0.0'
          if (window.api?.getMainPerfStats) {
            try {
              const mainStats = await window.api.getMainPerfStats()
              if (mainStats) {
                const curHypr = mainStats.hyprctlSpawns || 0
                diffHyprctl = ((curHypr - lastHyprctl) / elapsedSec).toFixed(1)
                lastHyprctl = curHypr
              }
            } catch (err) {
              void err
            }
          }

          let topRxStr = 'none'
          let topTxStr = 'none'
          if (window.api?.getIpcStats) {
            try {
              const ipcStats = window.api.getIpcStats()
              const rxDiffs = []
              for (const [ch, cnt] of Object.entries(ipcStats.received || {})) {
                const delta = cnt - (lastIpcReceived[ch] || 0)
                if (delta > 0) rxDiffs.push({ ch, rate: (delta / elapsedSec).toFixed(1) })
              }
              rxDiffs.sort((a, b) => b.rate - a.rate)
              topRxStr = rxDiffs.slice(0, 5).map((x) => `${x.ch}: ${x.rate}/s`).join(', ') || 'none'
              lastIpcReceived = { ...ipcStats.received }

              const txDiffs = []
              for (const [ch, cnt] of Object.entries(ipcStats.sent || {})) {
                const delta = cnt - (lastIpcSent[ch] || 0)
                if (delta > 0) txDiffs.push({ ch, rate: (delta / elapsedSec).toFixed(1) })
              }
              txDiffs.sort((a, b) => b.rate - a.rate)
              topTxStr = txDiffs.slice(0, 5).map((x) => `${x.ch}: ${x.rate}/s`).join(', ') || 'none'
              lastIpcSent = { ...ipcStats.sent }
            } catch (err) {
              void err
            }
          }

          console.log(`[perf] Mascot renders/s: ${diffRenders} | rAF/s: ${diffRafs} | Draws/s: ${diffDraws} | hyprctl/s: ${diffHyprctl} | Timers/s: ${diffTimers}`)
          console.log(`[perf] Top IPC Rx: [${topRxStr}] | Tx: [${topTxStr}]`)
        }

        perfIntervalRef.current = setInterval(report, 10000)
        return true
      },
      headphones: (val) => {
        if (val === undefined) {
          const currentVal = headphonesOverrideRef.current ?? 'auto'
          console.log(`[headphones] override: current=${currentVal}`)
          return currentVal
        }
        if (val === 'auto') {
          headphonesOverrideRef.current = null
          setHeadphonesOverride(null)
          console.log('[headphones] override: auto (following mediaPlaying)')
          return 'auto'
        }
        const b = Boolean(val)
        headphonesOverrideRef.current = b
        setHeadphonesOverride(b)
        console.log(`[headphones] override: ${b}`)
        return b
      },
      anim: (name) => {
        if (!companionRef.current.animsManifest?.animations?.[name] && !companionRef.current.animAliases?.[name]) {
          console.warn(`[life] anim: unknown animation '${name}'`)
          return false
        }
        console.log(`[life] anim ${name} start`)
        cancelActiveLifeChainRef.current?.('debug_anim')
        cancelIdleAndOneShotRef.current?.()
        if (poseRef.current === 'typing' || poseRef.current === 'typingfast' || postureRef.current !== 'sit' || poseRef.current === 'sleep') {
          poseRef.current = 'idle'
          setPose('idle')
          postureRef.current = 'sit'
        }
        playOnceAnimationRef.current?.(null, name, () => {
          poseRef.current = 'idle'
          setPose('idle')
          postureRef.current = 'sit'
          console.log(`[life] anim ${name} end`)
        })
        return true
      },
      mem: () => {
        const perfMem = window.performance?.memory
        const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2) + ' MB'
        const result = {
          performanceMemory: perfMem
            ? {
                jsHeapSizeLimit: mb(perfMem.jsHeapSizeLimit),
                totalJSHeapSize: mb(perfMem.totalJSHeapSize),
                usedJSHeapSize: mb(perfMem.usedJSHeapSize),
              }
            : 'not available',
          elements: {},
        }

        const images = Array.from(document.querySelectorAll('img'))
        const canvases = Array.from(document.querySelectorAll('canvas'))
        const domAudios = Array.from(document.querySelectorAll('audio'))

        let imgBytes = 0
        images.forEach((img) => {
          const w = img.naturalWidth || img.width || 0
          const h = img.naturalHeight || img.height || 0
          imgBytes += w * h * 4
        })

        let canvasBytes = 0
        canvases.forEach((c) => {
          canvasBytes += (c.width || 0) * (c.height || 0) * 4
        })

        let spriteCacheBytes = 0
        let spriteImgCount = 0
        let eyeShiftCanvases = 0
        let eyeShiftBytes = 0
        if (typeof window !== 'undefined' && window.__sbGetSpriteCacheStats) {
          const stats = window.__sbGetSpriteCacheStats()
          spriteCacheBytes = stats.totalBytes || 0
          spriteImgCount = stats.imageCount || 0
          eyeShiftCanvases = stats.eyeShiftCanvases || 0
          eyeShiftBytes = stats.eyeShiftCanvasBytes || 0
        }

        const audioCount = domAudios.length

        const totalDecodedBytes = imgBytes + canvasBytes + spriteCacheBytes

        result.elements = {
          htmlImages: { count: images.length, approxDecoded: mb(imgBytes) },
          cachedSpriteImages: { count: spriteImgCount, approxDecoded: mb(spriteCacheBytes - eyeShiftBytes) },
          canvases: { count: canvases.length + eyeShiftCanvases, approxDecoded: mb(canvasBytes + eyeShiftBytes) },
          audioElements: { count: audioCount },
          totalDecodedSize: mb(totalDecodedBytes),
        }

        console.log('[life] memory report:', result)
        return result
      },
    }

    window.__sbGetPos = () => ({
      x: posRef.current.x,
      y: posRef.current.y,
      pose: poseRef.current,
      tween: walkTweenRef.current ? { ...walkTweenRef.current } : null,
    })

    window.__sbSetPos = (newX, newY) => {
      posRef.current = { x: newX, y: typeof newY === 'number' ? newY : posRef.current.y }
      setX(newX)
      if (typeof newY === 'number') setY(newY)
    }

    return () => {
      if (perfIntervalRef.current) {
        clearInterval(perfIntervalRef.current)
        perfIntervalRef.current = null
      }
      if (typeof window !== 'undefined' && window.__sbLife) {
        delete window.__sbLife
      }
      if (typeof window !== 'undefined' && window.__sbGetPos) {
        delete window.__sbGetPos
      }
      if (typeof window !== 'undefined' && window.__sbSetPos) {
        delete window.__sbSetPos
      }
    }
  }, [isDebug])

  let currentPose = oneShotPose || pose
  if (currentPose === 'drag' && !dragging && !draggingRef.current) {
    currentPose = 'idle'
    if (pose === 'drag') {
      poseRef.current = 'idle'
      setPose('idle')
    }
  }
  if (currentPose === 'fall' && !falling && !fallRafRef.current) {
    currentPose = 'idle'
    if (pose === 'fall') {
      poseRef.current = 'idle'
      setPose('idle')
    }
  }
  const isCareAction = currentPose === 'eat' || currentPose === 'drink' || isCareActionRef.current
  const isReactionAction = currentPose === 'sad' || currentPose === 'annoyed' || isReactionActiveRef.current
  if (
    isHoveringHead &&
    !dragging &&
    !isReminder &&
    !pomodoroCelebrating &&
    pose !== 'sleep' &&
    !pose.startsWith('walk') &&
    !pose.startsWith('run') &&
    !walkTweenRef.current &&
    !isCareAction &&
    !isReactionAction
  ) {
    currentPose = 'purr'
  }

  const displayPose = (isCareAction || isReactionAction)
    ? currentPose
    : (isReminder && reminderCatAnimation !== false)
      ? 'alert'
      : pomodoroCelebrating
        ? 'jump'
        : currentPose
  const moving = walkMs > 0 && !dragging && (displayPose.startsWith('walk') || displayPose.startsWith('run'))

  // ── Run Burst Pose Tracking Debug Check ──────────────────────────────────
  useEffect(() => {
    if (isDebugRef.current && runBurstDebugTrackingRef.current) {
      if (pose === 'standidle') {
        runBurstDebugTrackingRef.current = false
      } else {
        console.log(`[life] run_burst pose change: ${pose}`)
      }
    }
  }, [pose])

  // ── Idle Variant Alternating (old 2-frame vs new 6-frame) ──────────────────
  useEffect(() => {
    let timer = null

    const scheduleNextVariant = (current) => {
      if (timer) clearTimeout(timer)
      const isOld = current === 'old'
      const delay = isOld
        ? randBetween(8000, 20000)
        : (Math.random() < 0.5 ? 2400 : 4800)

      timer = setTimeout(() => {
        if (isChainActiveRef.current) {
          scheduleNextVariant(current)
          return
        }
        const next = isOld ? 'new' : 'old'
        if (isDebugRef.current) {
          console.log(`[Mascot] idleVariant -> ${next}`)
        }
        setIdleVariant(next)
        scheduleNextVariant(next)
      }, delay)
    }

    restartIdleVariantTimerRef.current = (forcedVariant = 'new') => {
      if (timer) clearTimeout(timer)
      setIdleVariant(forcedVariant)
      scheduleNextVariant(forcedVariant)
    }

    scheduleNextVariant('old')

    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [])

  const animPermForMedia = evaluateAnimationPermission({
    isHidden: paused,
    isDragging: dragging,
    isDropFalling: falling,
    isStayPut: stayPut,
    isAsleep: displayPose === 'sleep',
    chatOpen: chatState !== 'idle',
    activeCard: activeCardTier,
    kind: 'reaction_media',
  })
  const listeningGate = evaluateMediaListeningGate({
    mediaPlaying,
    mediaReaction: true,
    companionHasHeadphones: Boolean(companion.capabilities?.headphones),
    pomodoroCelebrating,
    paused,
    dragging,
    falling,
    stayPut,
    displayPose,
    chatState,
    activeCardTier,
    oneShotPose,
    animPermissionAllowed: animPermForMedia.allowed,
  })
  const mediaListeningAllowed = listeningGate.allowed
  const effectiveHeadphones = shouldWearHeadphones({
    hasCapability: Boolean(companion.capabilities?.headphones),
    headphonesOverride,
    mediaPlaying,
    paused,
    dragging,
    falling,
    isAsleep: displayPose === 'sleep',
    pomodoroCelebrating,
  })

  const lastListeningGateRef = useRef({ allowed: null, reason: null })
  useEffect(() => {
    if (
      lastListeningGateRef.current.allowed !== listeningGate.allowed ||
      lastListeningGateRef.current.reason !== listeningGate.reason
    ) {
      lastListeningGateRef.current = { allowed: listeningGate.allowed, reason: listeningGate.reason }
      console.log(`[media] listening gate: allowed=${listeningGate.allowed} reason=${listeningGate.reason}`)
    }
  }, [listeningGate.allowed, listeningGate.reason])

  let stateClass = 'is-idle'
  if (moving) stateClass = 'is-walking'
  if (displayPose === 'sleep') stateClass = 'is-sleep'
  if (mediaListeningAllowed) stateClass = 'is-listening'

  // Map state machine to sprite animations
  let animationName = 'idle'
  let flipped = false

  if (falling) {
    animationName = 'fall'
    flipped = false
  } else if (pomodoroCelebrating) {
    animationName = 'jump'
    flipped = false
  } else if (dragging) {
    animationName = 'drag'
    flipped = false
  } else if (isReminder && reminderCatAnimation !== false) {
    animationName = isBigTreatment ? 'stretch' : 'talk'
    flipped = false
  } else if (displayPose === 'walk-left') {
    animationName = 'walk'
    flipped = true
  } else if (displayPose === 'walk-right') {
    animationName = 'walk'
    flipped = false
  } else if (displayPose === 'trot-left') {
    animationName = 'trot'
    flipped = true
  } else if (displayPose === 'trot-right') {
    animationName = 'trot'
    flipped = false
  } else if (displayPose === 'trot') {
    animationName = 'trot'
    flipped = standingFacingRef.current === 'left'
  } else if (displayPose === 'run-left') {
    animationName = 'run'
    flipped = true
  } else if (displayPose === 'run-right') {
    animationName = 'run'
    flipped = false
  } else if (displayPose === 'standidle') {
    animationName = 'standidle'
    flipped = standingFacingRef.current === 'left'
  } else if (displayPose === 'stretch') {
    animationName = 'stretch'
    flipped = standingFacingRef.current === 'left'
  } else if (displayPose === 'standup') {
    animationName = 'standup'
    flipped = false
  } else if (displayPose === 'sitdown') {
    animationName = 'sitdown'
    flipped = false
  } else if (displayPose === 'run') {
    animationName = 'run'
    flipped = standingFacingRef.current === 'left'
  } else if (displayPose === 'lookaround') {
    animationName = 'lookaround'
    flipped = false
  } else if (displayPose === 'tailflick') {
    animationName = 'tailflick'
    flipped = false
  } else if (displayPose === 'sleep') {
    animationName = 'sleep'
    flipped = false
  } else if (displayPose === 'eat') {
    animationName = 'eat'
    flipped = false
  } else if (displayPose === 'drink') {
    animationName = 'drink'
    flipped = false
  } else if (displayPose === 'pet' || displayPose === 'purr') {
    animationName = 'purr'
    flipped = false
  } else if (displayPose === 'typing') {
    animationName = 'typing'
    flipped = false
  } else if (displayPose === 'typingfast') {
    animationName = 'typingfast'
    flipped = false
  } else if (displayPose === 'play') {
    animationName = 'play'
    flipped = false
  } else if (chatState === 'reply') {
    animationName = 'talk'
    flipped = false
  } else if (displayPose === 'crouch' || displayPose === 'pounce' || displayPose === 'crouchpounce') {
    animationName = 'crouchpounce'
    flipped = chaseFlippedRef.current ?? (facingRef.current === 'left')
  } else if (displayPose === 'knockoff') {
    animationName = 'knockoff'
    flipped = false
  } else if (displayPose === 'idle') {
    if (companion.id === 'dog') {
      if (activeNeedCard === 'hunger') {
        animationName = 'hungry'
      } else if (activeNeedCard === 'thirst') {
        animationName = 'thirsty'
      } else if (mediaListeningAllowed) {
        animationName = companion.musicAnim || 'sitwag'
      } else {
        animationName = 'idle'
      }
    } else {
      animationName = idleVariant === 'new' ? 'idle' : 'idle-old'
    }
    flipped = false
  } else if (companion.animsManifest?.animations && displayPose in companion.animsManifest.animations) {
    animationName = displayPose
    flipped = false
  } else if (['groom', 'yawn', 'proud', 'wakeup'].includes(displayPose)) {
    animationName = displayPose
    flipped = false
  } else {
    animationName = (companion.id === 'cat' && idleVariant !== 'new') ? 'idle-old' : 'idle'
    flipped = false
  }

  // Debug warnings with stack trace if pose/animation ever becomes drag or fall unexpectedly
  if ((pose === 'drag' || poseRef.current === 'drag') && !dragging && !draggingRef.current) {
    console.warn('[Mascot] Spurious drag pose detected while not dragging!', new Error().stack)
  }
  if ((pose === 'fall' || poseRef.current === 'fall') && !falling && !fallRafRef.current) {
    console.warn('[Mascot] Spurious fall pose detected while not falling!', new Error().stack)
  }
  if (animationName === 'drag' && !dragging && !draggingRef.current) {
    console.warn('[Mascot] Spurious drag animationName detected while not dragging!', new Error().stack)
    animationName = idleVariant === 'new' ? 'idle' : 'idle-old'
  }
  if (animationName === 'fall' && !falling && !fallRafRef.current) {
    console.warn('[Mascot] Spurious fall animationName detected while not falling!', new Error().stack)
    animationName = idleVariant === 'new' ? 'idle' : 'idle-old'
  }
  if (animTestOverride?.anim) {
    animationName = animTestOverride.anim
  }

  const isEyeTrackingEligible = Boolean(
    !reduceResourceUsage &&
    eyeTracking &&
    (animationName === 'idle' || animationName === 'idle-old') &&
    !pomodoroCelebrating &&
    !isChainActiveRef.current &&
    !(isReminder && reminderCatAnimation !== false) &&
    evaluateAnimationPermission({
      isHidden: paused,
      isDragging: dragging,
      isDropFalling: falling,
      isStayPut: stayPut,
      isAsleep: displayPose === 'sleep',
      chatOpen: chatState !== 'idle',
      activeCard: activeCardTier,
      kind: 'reaction_eye',
    }).allowed
  )

  const isCursorPollingActive = isEyeTrackingEligible

  // Companion switch: reset animation to idle, cancel old companion timers, keep position & needs
  useEffect(() => {
    if (prevCompanionIdRef.current === companion.id) return
    prevCompanionIdRef.current = companion.id

    clearTimeout(knockoffDelayTimeoutRef.current)
    knockoffDelayTimeoutRef.current = null
    cancelActiveZoomiesRef.current?.('companion_switch')
    dogSmRef.current = null

    cancelIdleAndOneShotRef.current?.()
    if (walkTweenRef.current || activeMoveHandleRef.current) {
      clearWalkTweenRef.current?.({ reason: 'companion_switch', resetPose: true })
    }
    if (!draggingRef.current && !fallingRef.current && poseRef.current !== 'sleep') {
      poseRef.current = 'idle'
      setPose('idle')
    }
    setHeadphonesOverride(null)
    setRoamEpoch((n) => n + 1)
  }, [companion.id])

  // Dog reaction: headtilt once when a notification or reminder bubble appears
  const prevBubbleVisibleRef = useRef(false)
  useEffect(() => {
    const bubbleNow = Boolean(isReminder || notificationVisible)
    const wasVisible = prevBubbleVisibleRef.current
    prevBubbleVisibleRef.current = bubbleNow
    if (!bubbleNow || wasVisible) return
    if (!companionRef.current.capabilities?.headTilt) return
    if (pausedRef.current || draggingRef.current || fallingRef.current || poseRef.current === 'sleep') return
    const now = Date.now()
    if (!evaluateDogReactionCooldown({ lastReactionAt: lastDogHeadTiltRef.current, nowMs: now })) return
    lastDogHeadTiltRef.current = now
    playOneShotRef.current?.('headtilt')
  }, [isReminder, notificationVisible])

  // Log dog zoomies mode once at startup / switch to dog
  useEffect(() => {
    if (companion.id !== 'dog') return
    console.log(
      `[dog] zoomies mode=${isDebug ? 'developer (10x faster)' : 'normal'}`
    )
  }, [companion.id, isDebug])

  // Handle ignored hunger/thirst give-up event: lower mood + play sad (1st) or annoyed (2nd+)
  const prevNeedIgnoredSeqRef = useRef(null)
  useEffect(() => {
    if (!needIgnoredEvent || needIgnoredEvent.seq === prevNeedIgnoredSeqRef.current) return
    prevNeedIgnoredSeqRef.current = needIgnoredEvent.seq
    const reaction = needIgnoredEvent.reaction === 'annoyed' ? 'annoyed' : 'sad'
    moodHandleNeedIgnored?.(reaction)
    if (poseRef.current !== 'sleep' && !draggingRef.current && !isCareActionRef.current) {
      performReactionRef.current?.(reaction, 'need_ignored', true)
    }
  }, [needIgnoredEvent, moodHandleNeedIgnored])

  // Immediately hold hungry/thirsty (dog) or calm idle (cat) when a need card appears
  useEffect(() => {
    if (!activeNeedCard) return
    cancelActiveZoomiesRef.current?.('card')
    if (
      !isCareActionRef.current &&
      !isReactionActiveRef.current &&
      !wakingUpRef.current &&
      !draggingRef.current &&
      !dragPointerDownRef.current &&
      !fallingRef.current &&
      poseRef.current !== 'sleep'
    ) {
      cancelIdleAndOneShotRef.current?.()
      if (walkTweenRef.current && walkTweenRef.current.kind !== 'escalation') {
        clearWalkTweenRef.current?.({ reason: 'need_card', resetPose: true })
      }
      if (poseRef.current !== 'idle') {
        lastAnimSourceRef.current = `need_card:${activeNeedCard}`
        poseRef.current = 'idle'
        setPose('idle')
      }
    }
  }, [activeNeedCard])

  // Task G: single dev-mode log line per animation change
  const effectiveLoggedAnim = (
    companion.id === 'dog' &&
    !oneShotPose &&
    pose === 'idle' &&
    (activeNeedCard === 'hunger' || activeNeedCard === 'thirst')
  )
    ? (activeNeedCard === 'hunger' ? 'hungry' : 'thirsty')
    : (oneShotPose || pose)
  useEffect(() => {
    if (!isDebug) return
    const prev = prevLoggedAnimRef.current
    if (prev !== effectiveLoggedAnim) {
      prevLoggedAnimRef.current = effectiveLoggedAnim
      console.log(`[anim] ${companion.id} ${prev} -> ${effectiveLoggedAnim} source=${lastAnimSourceRef.current}`)
    }
  }, [isDebug, companion.id, effectiveLoggedAnim])

  // Single cancellation helper for zoomies run/pant (reused by all blockers)
  const cancelActiveZoomies = useCallback((reason = 'cancelled') => {
    const active = activeZoomiesRef.current
    if (!active) return false
    activeZoomiesRef.current = null
    if (roamTimeoutRef.current) {
      clearTimeout(roamTimeoutRef.current)
      roamTimeoutRef.current = null
    }
    if (active.phase === 'run' && walkTweenRef.current) {
      clearWalkTweenRef.current?.({ reason: `zoomies_${reason}`, resetPose: true })
    }
    if (active.phase === 'pant' && poseRef.current === 'sitwag') {
      poseRef.current = 'idle'
      setPose('idle')
    }
    dogSmRef.current?.cancelZoomies({ now: Date.now() })
    console.log(`[zoomies] cancel reason=${reason}`)
    if (reason !== 'companion_switch' && reason !== 'call' && reason !== 'drag' && reason !== 'sleep' && reason !== 'stay_put' && reason !== 'chat' && reason !== 'card') {
      setRoamEpoch((n) => n + 1)
    }
    return true
  }, [])
  cancelActiveZoomiesRef.current = cancelActiveZoomies

  // Keep dog state machine dev mode in sync and cancel immediately on toggle-off / blockers
  useEffect(() => {
    dogSmRef.current?.setDeveloperMode(isDebug, { now: Date.now() })
  }, [isDebug])

  useEffect(() => {
    if (companion.id !== 'dog') return
    if (settings?.dogZoomies === false) {
      const hadActive = cancelActiveZoomies('toggle_off')
      if (!hadActive) {
        dogSmRef.current?.cancelZoomies({ now: Date.now() })
        console.log('[zoomies] cancel reason=toggle_off')
      }
    }
  }, [companion.id, settings?.dogZoomies, cancelActiveZoomies])

  useEffect(() => {
    if (mediaPlaying) cancelActiveZoomies('music')
  }, [mediaPlaying, cancelActiveZoomies])

  useEffect(() => {
    if (chatState !== 'idle') cancelActiveZoomies('chat')
  }, [chatState, cancelActiveZoomies])

  useEffect(() => {
    if (isReminder || notificationVisible) cancelActiveZoomies('card')
  }, [isReminder, notificationVisible, cancelActiveZoomies])

  useEffect(() => {
    if (pose === 'sleep') cancelActiveZoomies('sleep')
  }, [pose, cancelActiveZoomies])

  useEffect(() => {
    if (window.api?.setEyeTrackingActive) {
      window.api.setEyeTrackingActive(isCursorPollingActive)
    }
    return () => {
      if (window.api?.setEyeTrackingActive) {
        window.api.setEyeTrackingActive(false)
      }
    }
  }, [isCursorPollingActive])

  useEffect(() => {
    if (!isCursorPollingActive) {
      setCursorOffset(null)
      return undefined
    }

    const unsub = window.api?.on?.('mascot:cursor-offset', (offset) => {
      if (isEyeTrackingEligible) {
        setCursorOffset(offset)
      }
    })

    return () => {
      unsub?.()
    }
  }, [isCursorPollingActive, isEyeTrackingEligible])

  // ── Coordinates and Transitions for Center-Screen MovementBreak ───────────
  const screenW = displayGeometry?.workArea?.width ?? window.innerWidth
  const screenH = displayGeometry?.workArea?.height ?? window.innerHeight
  const waX = displayGeometry?.workArea?.x ?? 0
  const waY = displayGeometry?.workArea?.y ?? 0
  const centerX = Math.round(waX + screenW / 2)
  const centerY = Math.round(waY + screenH / 2)

  let targetX = x
  let targetY = y

  if (effectiveIsBigTreatment) {
    if (reminderState === REMINDER_STATE.ENTRANCE || reminderState === REMINDER_STATE.ACTIVE) {
      targetX = centerX
      targetY = centerY
    } else if (reminderState === REMINDER_STATE.EXIT) {
      targetX = savedPosRef.current ? savedPosRef.current.x : x
      targetY = savedPosRef.current ? savedPosRef.current.y : y
    }
  }

  const isScaleBig =
    effectiveIsBigTreatment && treatmentWindowReady &&
    (reminderState === REMINDER_STATE.ENTRANCE || reminderState === REMINDER_STATE.ACTIVE)
  const isNormalJump = !effectiveIsBigTreatment && displayPose === 'jump'
  const spriteScale = isScaleBig ? 2 : isNormalJump ? 0.75 : 1

  let spriteTransition = 'none'
  if (effectiveIsBigTreatment) {
    if (reminderState === REMINDER_STATE.ENTRANCE) {
      spriteTransition = 'transform 0.8s cubic-bezier(0.34, 1.2, 0.64, 1)'
    } else if (reminderState === REMINDER_STATE.EXIT) {
      spriteTransition = 'transform 0.75s ease-in-out'
    } else if (reminderState === REMINDER_STATE.ACTIVE) {
      spriteTransition = 'transform 0.15s ease-out'
    }
  }

  // Only flip the stack order if dragging (full-screen window), as mascot window
  // has a fixed 162px of empty space above the sprite that bubbles must stack into.
  const isNearTop = targetY < 120 && dragging

  // ── Sync physical window position with logical coordinates ──────────────
  // During drag the window is fullscreen and the cat is positioned via CSS
  // transform, so we skip Hyprland window movement.
  useEffect(() => {
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return
    const rx = Math.round(targetX)
    const ry = Math.round(targetY)
    const moveKind = (fallingRef.current || fallRafRef.current) ? 'drop_fall' : 'window_sync'
    sendWindowMove(rx, ry, moveKind)
  }, [targetX, targetY, sendWindowMove])

  const isOverlayShowing = Boolean(
    chatState !== 'idle' ||
    notificationVisible ||
    (isReminder && reminderCatAnimation !== false) ||
    activeNeedCard != null ||
    displayPose === 'typing' ||
    displayPose === 'typingfast'
  )

  const isCursorNear = Boolean(
    (cursorOffset && Math.hypot(cursorOffset.x, cursorOffset.y) <= 120) ||
    isHoveringHead ||
    isHoveringCat
  )

  const isIndicatorVisible = Boolean(
    moodEnabled &&
    mood &&
    !isOverlayShowing &&
    (moodIndicator === 'always' || (moodIndicator === 'hover' && (isCursorNear || recentMoodChange)))
  )

  const indicatorRef = useRef(null)
  const lastIndicatorDecisionRef = useRef('')

  useEffect(() => {
    let logMsg = ''
    if (!moodEnabled) {
      logMsg = '[mood-indicator] hide reason=disabled'
    } else if (!mood) {
      logMsg = '[mood-indicator] hide reason=no_mood'
    } else if (isOverlayShowing) {
      logMsg = '[mood-indicator] hide reason=overlay_showing'
    } else if (!isIndicatorVisible) {
      logMsg = `[mood-indicator] hide reason=condition_not_met indicator=${moodIndicator} isCursorNear=${isCursorNear} recentChange=${recentMoodChange}`
    } else {
      const el = indicatorRef.current
      const rect = el ? el.getBoundingClientRect() : null
      const bounds = rect ? {
        top: Math.round(rect.top),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      } : null
      const win = { w: window.innerWidth, h: window.innerHeight }
      logMsg = `[mood-indicator] show emoji=${MOOD_EMOJIS[mood]} bounds=${JSON.stringify(bounds)} win=${JSON.stringify(win)}`
    }
    if (logMsg && logMsg !== lastIndicatorDecisionRef.current) {
      lastIndicatorDecisionRef.current = logMsg
      console.log(logMsg)
    }
  }, [moodEnabled, mood, isOverlayShowing, isIndicatorVisible, moodIndicator, isCursorNear, recentMoodChange])

  const emojiSize = Math.max(16, Math.min(26, Math.round(22 * ((catSize || 100) / 100))))

  return (
    <div
      ref={containerRef}
      className={`mascot-container ${stateClass} ${dragging ? 'is-dragging' : ''} ${isNearTop ? 'is-near-top' : ''}`}
      style={dragging ? {
        // During drag the window is fullscreen at (0,0). Position the cat
        // at its screen coordinates via CSS transform.
        left: 0,
        top: 0,
        bottom: 'auto',
        transform: `translate3d(${Math.round((Number.isFinite(targetX) ? targetX : posRef.current.x) - (Number.isFinite(dragOriginRef.current.x) ? dragOriginRef.current.x : 0))}px, ${Math.round((Number.isFinite(targetY) ? targetY : posRef.current.y) - (Number.isFinite(dragOriginRef.current.y) ? dragOriginRef.current.y : 0))}px, 0) translate(-50%, calc(-100% + ${SPRITE_HEIGHT / 2}px))`,
        transition: 'none',
        visibility: dragContainerHidden ? 'hidden' : 'visible',
      } : {
        // Normal mode: cat is centered in the 160x128 window via Mascot.css.
        visibility: dragContainerHidden ? 'hidden' : 'visible',
      }}
      onContextMenu={(e) => e.preventDefault()}
      onAuxClick={(e) => e.preventDefault()}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="img"
      aria-label={`screen-buddy, ${displayPose}`}
    >
      <div
        ref={spriteWrapRef}
        className={[
          'mascot-sprite-wrap',
          isReminder && !effectiveIsBigTreatment ? 'is-alert' : '',
          spriteAccent || '',
        ].filter(Boolean).join(' ')}
        style={{
          transform: `scale(${spriteScale})`,
          transition: spriteTransition,
          position: 'relative', // Added to position the hitbox correctly
          ...(effectiveIsBigTreatment || isNormalJump ? { transformOrigin: 'center bottom' } : {})
        }}
      >
        {/* Hover hit-box over the companion's head for petting */}
        <div
          className="mascot-head-hitbox"
          style={{
            position: 'absolute',
            top: companion.geometry?.headHitbox?.top || '45.4%',
            left: companion.geometry?.headHitbox?.left || '27.3%',
            width: companion.geometry?.headHitbox?.width || '66%',
            height: companion.geometry?.headHitbox?.height || '37%',
            zIndex: 10,
          }}
          onPointerEnter={handleHeadPointerEnter}
          onPointerMove={handleHeadPointerMove}
          onPointerLeave={handleHeadPointerLeave}
          title={companion.uiStrings?.petTitle || 'Pet me!'}
        />
        <div
          className="mascot-opacity-wrap"
          style={{ opacity: effectiveOpacity }}
        >
          <SpriteAnimator
            animation={animationName}
            companionId={companion.id}
            flipped={flipped}
            loop={(() => {
              if (effectiveIsBigTreatment) return true
              const resolvedAlias = resolveCompanionAnim(companion.id, animationName)
              if (resolvedAlias.mode === 'loop') return true
              if (resolvedAlias.mode === 'once') return false
              return !ONE_SHOT_ANIMATIONS.has(animationName) && companion.animsManifest?.animations?.[animationName]?.mode !== 'once'
            })()}
            useHeadphones={effectiveHeadphones}
            isDebug={isDebug}
            onAnimationEnd={handleAnimationEnd}
            onShown={handleSpriteShown}
            holdExempt={Boolean(
              animTestOverride ||
              isCareActive ||
              effectiveIsBigTreatment ||
              paused ||
              effectiveIdlePaused ||
              pose === 'eat' ||
              pose === 'drink' ||
              pose === 'sleep' ||
              dragging ||
              falling
            )}
            onFrameDrawn={handleFrameDrawn}
            onHoldTimeout={() => {
              oneShotPoseRef.current = null
              setOneShotPose(null)
              if (!draggingRef.current && !fallRafRef.current && poseRef.current !== 'idle') {
                poseRef.current = 'idle'
                setPose('idle')
              }
            }}
            catAnimationSpeed={displayPose.startsWith('walk') || displayPose.startsWith('trot') || displayPose.startsWith('run') ? walkSpeedRate : catAnimationSpeed}
            speedRef={displayPose.startsWith('walk') || displayPose.startsWith('trot') || displayPose.startsWith('run') ? liveWalkSpeedRef : null}
            onCycleFrame={displayPose.startsWith('walk') || displayPose.startsWith('trot') || displayPose.startsWith('run') ? handleWalkCycleFrame : null}
            eyeTracking={isEyeTrackingEligible}
            cursorOffset={cursorOffset}
            fpsCap={limitBackgroundCpu && (displayPose === 'sleep' || pose === 'sleep') ? Math.round(effectiveFps / 2) : effectiveFps}
            idlePaused={effectiveIdlePaused}
          />
        </div>
      </div>

      {/* Mood indicator emoji - hidden while dragging */}
      {!dragging && moodEnabled && mood && MOOD_EMOJIS[mood] && (
        <div
          ref={indicatorRef}
          className="mascot-mood-indicator"
          style={{
            position: 'absolute',
            top: '66px',
            right: '-9px',
            width: `${emojiSize}px`,
            height: `${emojiSize}px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: `${emojiSize}px`,
            lineHeight: 1,
            pointerEvents: 'none',
            userSelect: 'none',
            zIndex: 12,
            transition: 'opacity 0.25s ease-in-out',
            opacity: isIndicatorVisible ? 1 : 0,
            filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.4))',
          }}
          aria-hidden="true"
        >
          {MOOD_EMOJIS[mood]}
        </div>
      )}

    </div>
  )
}
