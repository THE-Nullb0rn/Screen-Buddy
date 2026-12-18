/**
 * Pure movement <-> animation coordination invariants (I1-I6) and fuzz-testable state model.
 * Shared by both cat and dog companions.
 */

export const MOVEMENT_ANIMS = new Set(['walk', 'trot', 'run'])

export const NON_INTERRUPTIBLE_ONCE_ANIMS = new Set([
  'wakeup',
  'land',
  'eat',
  'drink',
  'playbow',
  'stretch',
  'crouchpounce',
  'jump',
])

export const CANCEL_BEFORE_ANIM_SOURCES = new Set([
  'drag',
  'fall',
  'land',
  'sleep',
  'reminder',
  'chat',
  'paused',
  'stay_put',
  'care',
  'companion_switch',
  'pet',
  'playbow_click',
  'call_stop',
  'follow_stop',
  'user_action',
])

export const DEFER_WHILE_MOVING_SOURCES = new Set([
  'stand_safety_net',
  'idle_life',
  'roam_idle',
  'headtilt_bubble',
  'media_idle',
  'typing',
])

export const I2_WALK_IN_PLACE_GRACE_MS = 250
export const I5_HYPR_DRIFT_MAX_PX = 40
export const I5_HYPR_DRIFT_MAX_MS = 400

/**
 * Invariant I6: single central gate when a non-movement animation is requested
 * while a walk/trot/run tween is actively translating.
 *
 * @returns {{ decision: 'allow' | 'cancel_tween_first' | 'defer', reason: string }}
 */
export function resolveAnimationRequestGate({
  isTranslating = false,
  requestedAnim = 'idle',
  source = 'unknown',
} = {}) {
  if (!isTranslating || MOVEMENT_ANIMS.has(requestedAnim)) {
    return { decision: 'allow', reason: 'not_translating_or_movement_anim' }
  }
  if (DEFER_WHILE_MOVING_SOURCES.has(source)) {
    return { decision: 'defer', reason: `deferred_${source}` }
  }
  return { decision: 'cancel_tween_first', reason: `cancel_for_${source}` }
}

/**
 * Check invariants I1, I2, I3, I4, I5 on a live or simulated mascot state snapshot.
 * Returns null if all invariants hold, or { invariant, detail } on the first violation.
 */
export function checkMovementInvariants(state, nowMs = 0) {
  const {
    isTranslating = false,
    tween = null,
    drawnAnim = 'idle',
    dragging = false,
    falling = false,
    lastTweenEndedAtMs = 0,
    walkDrawnSinceMs = null,
    pendingUnloggedEnd = false,
    hyprReportedX = null,
    lastRenderedX = null,
    hyprDriftSinceMs = null,
  } = state || {}

  // I1: tween translating => drawn animation is walk, trot or run (unless drag/fall owns it)
  if (isTranslating && !dragging && !falling && !MOVEMENT_ANIMS.has(drawnAnim)) {
    return {
      invariant: 'I1',
      detail: `translating=true drawn=${drawnAnim}`,
    }
  }

  // I2: drawn animation is walk/trot/run => tween is translating or ended <= 250ms ago
  if (MOVEMENT_ANIMS.has(drawnAnim) && !isTranslating && !dragging && !falling) {
    const sinceEnd = nowMs - (lastTweenEndedAtMs || 0)
    const sinceWalk = walkDrawnSinceMs !== null ? nowMs - walkDrawnSinceMs : sinceEnd
    if (sinceEnd > I2_WALK_IN_PLACE_GRACE_MS && sinceWalk > I2_WALK_IN_PLACE_GRACE_MS) {
      return {
        invariant: 'I2',
        detail: `drawn=${drawnAnim} translating=false for ${Math.round(Math.max(sinceEnd, sinceWalk))}ms`,
      }
    }
  }

  // I3: a tween ended/cancelled must always emit segment/walk end and clear walk pose
  if (pendingUnloggedEnd) {
    return {
      invariant: 'I3',
      detail: `unlogged_tween_end tween=${tween?.kind || 'unknown'}`,
    }
  }

  // I5: real Hyprland window position follows tween within 40px / 400ms
  if (
    isTranslating &&
    Number.isFinite(hyprReportedX) &&
    Number.isFinite(lastRenderedX) &&
    hyprDriftSinceMs !== null &&
    Math.abs(hyprReportedX - lastRenderedX) > I5_HYPR_DRIFT_MAX_PX &&
    nowMs - hyprDriftSinceMs > I5_HYPR_DRIFT_MAX_MS
  ) {
    return {
      invariant: 'I5',
      detail: `hyprX=${Math.round(hyprReportedX)} renderedX=${Math.round(lastRenderedX)} drift_ms=${Math.round(nowMs - hyprDriftSinceMs)}`,
    }
  }

  return null
}

export function formatInvariantViolationLog(violation, state = {}) {
  const compact = {
    tween: state.tween
      ? {
          kind: state.tween.kind,
          start: Math.round(state.tween.startX ?? 0),
          target: Math.round(state.tween.targetX ?? 0),
          lastRendered: Math.round(state.tween.lastRenderedX ?? 0),
          speed: Number((state.tween.speed ?? 0).toFixed(1)),
        }
      : null,
    pose: state.pose || 'idle',
    oneShot: state.oneShotPose || null,
    variant: state.useHeadphones ? 'hp' : 'normal',
    idlePaused: Boolean(state.idlePaused),
    sleeping: state.pose === 'sleep',
    dragging: Boolean(state.dragging),
    reminder: Boolean(state.isReminder),
    media: Boolean(state.mediaPlaying),
  }
  return `[invariant] ${violation.invariant} violated: ${violation.detail} action=${violation.action || 'heal'} state=${JSON.stringify(compact)}`
}

/**
 * Pure simulation model of Mascot's movement + animation coordination for fuzz testing.
 * When legacyMode=true, reproduces the pre-fix bugs (stand_safety_net sitdown mid-walk,
 * silent walkTweenRef=null clears without resetting pose or logging end, dropped hyprctl
 * dispatch drift, and non-movement requests sliding).
 * When legacyMode=false, enforces I1-I6.
 */
export function createMovementInvariantModel({ legacyMode = false } = {}) {
  let nowMs = 1000
  const state = {
    isTranslating: false,
    tween: null,
    pose: 'idle',
    oneShotPose: null,
    drawnAnim: 'idle',
    dragging: false,
    falling: false,
    sleeping: false,
    isReminder: false,
    mediaPlaying: false,
    useHeadphones: false,
    idlePaused: false,
    paused: false,
    stayPut: false,
    posture: 'sit',
    standSafetyDueAtMs: null,
    lastTweenEndedAtMs: 0,
    walkDrawnSinceMs: null,
    pendingUnloggedEnd: false,
    x: 400,
    hyprReportedX: 400,
    lastRenderedX: 400,
    hyprDriftSinceMs: null,
    segmentEndCount: 0,
  }

  function syncDrawnAnim() {
    if (state.falling) state.drawnAnim = 'fall'
    else if (state.dragging) state.drawnAnim = 'drag'
    else if (state.isReminder) state.drawnAnim = 'stretch'
    else if (state.oneShotPose) state.drawnAnim = state.oneShotPose
    else if (state.pose.startsWith('walk')) state.drawnAnim = 'walk'
    else if (state.pose.startsWith('trot')) state.drawnAnim = 'trot'
    else if (state.pose.startsWith('run')) state.drawnAnim = 'run'
    else if (state.pose === 'sitdown' || state.pose === 'idle') state.drawnAnim = 'idle'
    else state.drawnAnim = state.pose

    if (MOVEMENT_ANIMS.has(state.drawnAnim)) {
      if (state.walkDrawnSinceMs === null) state.walkDrawnSinceMs = nowMs
    } else {
      state.walkDrawnSinceMs = null
    }
  }

  function endTween(reason, { silent = false, resetPose = true } = {}) {
    if (!state.tween && !state.isTranslating) return
    if (silent && legacyMode) {
      state.pendingUnloggedEnd = true
    } else {
      state.segmentEndCount += 1
      state.pendingUnloggedEnd = false
    }
    state.isTranslating = false
    state.tween = null
    state.lastTweenEndedAtMs = nowMs
    state.hyprDriftSinceMs = null
    if (resetPose && MOVEMENT_ANIMS.has(state.drawnAnim)) {
      state.pose = 'idle'
    }
    syncDrawnAnim()
  }

  function requestAnim(anim, source) {
    if (state.isTranslating) {
      if (legacyMode) {
        // Legacy bug: stand_safety_net / headtilt / reminder overwrites pose while tween stays translating
        if (source === 'stand_safety_net' || source === 'headtilt_bubble') {
          state.pose = anim
          syncDrawnAnim()
          return
        }
      } else {
        const gate = resolveAnimationRequestGate({
          isTranslating: state.isTranslating,
          requestedAnim: anim,
          source,
        })
        if (gate.decision === 'defer') return
        if (gate.decision === 'cancel_tween_first') {
          endTween(gate.reason, { silent: false, resetPose: true })
        }
      }
    }

    if (NON_INTERRUPTIBLE_ONCE_ANIMS.has(anim)) {
      state.oneShotPose = anim
    } else {
      state.oneShotPose = null
      state.pose = anim
    }
    syncDrawnAnim()
  }

  function startMove(kind, anim, targetX) {
    if (state.dragging || state.falling || state.sleeping || state.paused || state.stayPut || state.isReminder) return
    if (!legacyMode && state.oneShotPose && NON_INTERRUPTIBLE_ONCE_ANIMS.has(state.oneShotPose)) {
      return
    }
    if (state.isTranslating) {
      // Replace existing tween cleanly
      endTween(kind === 'retarget' ? 'retarget' : 'cancelled_by_new_move', {
        silent: legacyMode && kind === 'retarget',
        resetPose: false,
      })
    }
    const dir = targetX >= state.x ? 'right' : 'left'
    state.oneShotPose = null
    state.pose = `${anim}-${dir}`
    state.posture = 'stand'
    state.standSafetyDueAtMs = nowMs + 3000
    state.isTranslating = true
    state.tween = {
      kind,
      anim,
      startX: state.x,
      targetX,
      lastRenderedX: state.x,
      speed: anim === 'run' ? 130 : anim === 'trot' ? 107 : 85,
    }
    state.lastRenderedX = state.x
    syncDrawnAnim()
  }

  function applyEvent(ev) {
    const dt = ev.dtMs || 100
    nowMs += dt

    if (state.isTranslating && state.tween) {
      const dir = state.tween.targetX >= state.x ? 1 : -1
      const step = Math.min(Math.abs(state.tween.targetX - state.x), state.tween.speed * (dt / 1000))
      state.x += dir * step
      state.tween.lastRenderedX = state.x
      state.lastRenderedX = state.x
      if (!ev.hyprDropped) {
        state.hyprReportedX = state.x
        state.hyprDriftSinceMs = null
      } else if (state.hyprDriftSinceMs === null) {
        state.hyprDriftSinceMs = nowMs
      }
      if (!legacyMode && state.hyprDriftSinceMs !== null && Math.abs(state.hyprReportedX - state.lastRenderedX) > I5_HYPR_DRIFT_MAX_PX && nowMs - state.hyprDriftSinceMs > 300) {
        // I5 resync heals before 400ms limit
        state.hyprReportedX = state.lastRenderedX
        state.hyprDriftSinceMs = null
      }
      if (Math.abs(state.tween.targetX - state.x) <= 0.5) {
        endTween('arrived', { silent: false, resetPose: true })
      }
    }

    switch (ev.type) {
      case 'start_roam':
        startMove('roam', ev.anim || 'walk', ev.targetX ?? 700)
        break
      case 'retarget':
        if (state.isTranslating) startMove('retarget', ev.anim || 'run', ev.targetX ?? 900)
        break
      case 'cursor_flip_follow':
        if (state.isTranslating) startMove('retarget', 'run', ev.targetX ?? 200)
        break
      case 'cursor_flip_stop':
        if (state.isTranslating) endTween('follow_flip_stop', { silent: false, resetPose: true })
        break
      case 'stand_safety_net':
        requestAnim('sitdown', 'stand_safety_net')
        break
      case 'typing_during_move':
        if (legacyMode) {
          if (state.isTranslating) {
            state.pose = 'typing'
            syncDrawnAnim()
          }
        } else {
          requestAnim('typing', 'typing')
        }
        break
      case 'headtilt_bubble':
        requestAnim('headtilt', 'headtilt_bubble')
        break
      case 'once_complete':
        if (state.oneShotPose) {
          state.oneShotPose = null
          if (!state.isTranslating) state.pose = 'idle'
          syncDrawnAnim()
        }
        break
      case 'silent_roam_block':
        if (state.isTranslating) {
          endTween('idle_pause_only', { silent: legacyMode, resetPose: !legacyMode })
        }
        break
      case 'drag_start':
        if (state.isTranslating) endTween('drag', { silent: false, resetPose: false })
        state.dragging = true
        state.oneShotPose = null
        state.pose = 'drag'
        syncDrawnAnim()
        break
      case 'drag_end':
        if (state.dragging) {
          state.dragging = false
          state.falling = true
          state.pose = 'fall'
          syncDrawnAnim()
        }
        break
      case 'land':
        if (state.falling) {
          state.falling = false
          state.oneShotPose = 'land'
          state.pose = 'idle'
          syncDrawnAnim()
        }
        break
      case 'reminder_on':
        if (state.isTranslating) endTween('reminder', { silent: false, resetPose: true })
        state.isReminder = true
        syncDrawnAnim()
        break
      case 'reminder_off':
        state.isReminder = false
        syncDrawnAnim()
        break
      case 'music_toggle':
        state.mediaPlaying = !state.mediaPlaying
        state.useHeadphones = state.mediaPlaying && !state.dragging && !state.falling && !state.sleeping
        break
      case 'sleep':
        if (state.isTranslating) endTween('sleep', { silent: false, resetPose: true })
        state.sleeping = true
        state.oneShotPose = null
        state.pose = 'sleep'
        syncDrawnAnim()
        break
      case 'wake':
        if (state.sleeping) {
          state.sleeping = false
          state.oneShotPose = 'wakeup'
          state.pose = 'idle'
          syncDrawnAnim()
        }
        break
      case 'companion_switch':
        if (state.isTranslating) endTween('companion_switch', { silent: legacyMode, resetPose: true })
        break
      case 'hypr_drop':
        if (state.isTranslating && state.hyprDriftSinceMs === null) {
          state.hyprDriftSinceMs = nowMs
        }
        break
      case 'tick':
      default:
        break
    }

    return checkMovementInvariants(state, nowMs)
  }

  return {
    applyEvent,
    getState: () => ({ ...state, nowMs }),
  }
}
