/**
 * screen-buddy — root App component
 *
 * Owns:
 *  - The top-level reminder state machine (IDLE_COUNTING → ENTRANCE → ACTIVE → EXIT)
 *  - Reminder types (water, eyeRest, movementBreak) and rotation
 *  - Pomodoro timer (25m work / 5m break) & Stopwatch
 *  - Interval timer that drives the state machine
 *  - IPC subscriptions for tray events and power monitor events
 *  - Settings state (fetched from main process, shared down via props)
 *  - Settings modal open/close state
 */

import React, { useState, useEffect, useRef, useCallback } from 'react'
import Mascot, { NORMAL_CAT_CX, NORMAL_CAT_CY } from './components/Mascot'
import { getCompanion } from './companions/index.js'
import { useNeeds } from './hooks/useHunger'
import { useReminders, REMINDER_STATE } from './hooks/useReminders'
import { playSound, stopActiveSounds } from './soundManager'
import { computeEffectivePauseState } from './pauseState'
import { evaluateCardVisibility } from './priorityRules'
import { createMediaSubscriber } from './mediaState'
import {
  canShowStayPutCheckIn,
  formatStayPutCheckInMessage,
  getStayPutCheckInDelayMs,
} from './needEscalation'

const POMODORO_WORK_SEC = 25 * 60
const POMODORO_BREAK_SEC = 5 * 60
const POMODORO_CELEBRATION_MS = 1200

function formatTime(sec) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m >= 60) {
    const h = Math.floor(m / 60)
    const remM = m % 60
    return `${h}:${String(remM).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const REMARKS = {
  cat: {
    launch: ["Meow! I'm here."],
    idle: ["Mrow.", "*stretches*", "Nice day for a nap.", "Keep going, you're doing great."],
    lowBattery: ["I'm getting sleepy... plug me in?"],
    pounce: ["Gotcha!"],
  },
  dog: {
    launch: ["Woof! I'm here."],
    idle: ["Woof!", "*wags tail*", "Nice day for a walk.", "Keep going, you're doing great."],
    lowBattery: ["I'm getting sleepy... plug me in?"],
    pounce: ["Play time!"],
  },
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function App() {
  // ── Settings ───────────────────────────────────────────────────────────────
  const [settings, setSettingsState] = useState(null)
  const [fastTimings, setFastTimings] = useState(() => (
    typeof process !== 'undefined' && process.env?.SCREEN_BUDDY_FAST_TIMINGS === '1'
  ))

  // Fullscreen auto-pause (transient, from main process 'fullscreen:pause-state')
  const [fullscreenAutoPause, setFullscreenAutoPause] = useState(false)
  // Power suspended or screen locked (tracked separately so resume never clears lock)
  const [systemSuspended, setSystemSuspended] = useState(false)
  const [screenLocked, setScreenLocked] = useState(false)
  const powerSuspended = Boolean(systemSuspended || screenLocked)
  // Startup delay (--autostart with delayStartup enabled) holds off cat activity until shown
  const [startupDelayed, setStartupDelayed] = useState(false)
  // Stay put mode (runtime-only, stops autonomous walking)
  const [stayPut, setStayPut] = useState(false)

  const { autoPaused, stayPut: effectiveStayPut } = computeEffectivePauseState({
    fullscreenAutoPause,
    powerSuspended,
    startupDelayed,
    isStayPut: stayPut,
  })

  // ── Chat state ─────────────────────────────────────────────────────────────
  const [chatState, setChatState] = useState('idle') // 'idle' | 'input' | 'waiting' | 'reply'
  const chatStateRef = useRef(chatState)
  chatStateRef.current = chatState
  const [chatReply, setChatReply] = useState('')
  const [chatAnimPhase, setChatAnimPhase] = useState('done')
  const [isSystemIdle, setIsSystemIdle] = useState(false)
  const [notificationVisible, setNotificationVisible] = useState(false)

  // Cat sleep & drag/fall state mirrored from Mascot
  const [isAsleep, setIsAsleep] = useState(false)
  const [dragFallState, setDragFallState] = useState({ isDragging: false, isDropFalling: false })
  const dragFallStateRef = useRef(dragFallState)
  dragFallStateRef.current = dragFallState
  const handleDragFallChange = useCallback((next) => {
    setDragFallState((prev) => {
      const nextDragging = Boolean(next?.isDragging)
      const nextFalling = Boolean(next?.isDropFalling)
      if (prev.isDragging === nextDragging && prev.isDropFalling === nextFalling) return prev
      return { isDragging: nextDragging, isDropFalling: nextFalling }
    })
  }, [])

  // ── Reminders hook ─────────────────────────────────────────────────────────
  const {
    reminderState,
    reminderType,
    reminderData,
    isReminderActive,
    canSnooze,
    triggerReminder,
    dismissReminder,
    snoozeReminder,
  } = useReminders({
    settings,
    paused: autoPaused,
    chatState,
    notificationVisible,
    isAsleep,
  })

  // ── Pomodoro & Stopwatch state ─────────────────────────────────────────────
  const [timerMode, setTimerMode] = useState('none') // 'none' | 'pomodoro-work' | 'pomodoro-break' | 'stopwatch'
  const [timerSeconds, setTimerSeconds] = useState(0)
  const [timerRunning, setTimerRunning] = useState(false)
  const [pomodoroCelebrating, setPomodoroCelebrating] = useState(false)

  // ── Media playback state ───────────────────────────────────────────────────
  const [mediaStatus, setMediaStatus] = useState({ playing: false, artist: '', title: '' })
  const [nowPlayingVisible, setNowPlayingVisible] = useState(false)

  // ── Hunger & Thirst needs state ────────────────────────────────────────────
  const [needIgnoredEvent, setNeedIgnoredEvent] = useState(null)
  const triggerNeedExitRef = useRef(null)
  const handleNeedIgnoredApp = useCallback((evt) => {
    setNeedIgnoredEvent({ ...evt, seq: Date.now() })
    if (evt?.kind === 'thirst') {
      triggerNeedExitRef.current?.('thirst')
    } else if (evt?.kind === 'hunger') {
      triggerNeedExitRef.current?.('hunger')
    }
  }, [])
  const {
    hungerState,
    showHunger,
    feedSignal,
    thirstState,
    showThirst,
    waterSignal,
    activeNeedCard,
    activeEscalationElapsedMs,
    handleFeed,
    handleSnooze,
    handleWater,
    handleThirstSnooze,
    handleSleepChange,
  } = useNeeds({
    settings,
    paused: autoPaused,
    isReminderActive,
    isAsleep,
    chatState,
    fastTimings,
    onNeedIgnored: handleNeedIgnoredApp,
  })
  const [drinkSignal, setDrinkSignal] = useState(0)
  const [hungerLaterSignal, setHungerLaterSignal] = useState(0)
  const [thirstLaterSignal, setThirstLaterSignal] = useState(0)

  const isDebug = Boolean(settings?.developerMode) || (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))
  const prevIsAsleepLogRef = useRef(false)
  useEffect(() => {
    if (prevIsAsleepLogRef.current !== isAsleep) {
      if (isAsleep) {
        if (isDebug) console.log('[life] sleep pause: timers paused')
      } else {
        if (isDebug) console.log('[life] wake: timers resumed')
      }
      prevIsAsleepLogRef.current = isAsleep
    }
  }, [isAsleep, isDebug])

  const settingsRef = useRef(settings)
  const autoPausedRef = useRef(autoPaused)
  const isAsleepRef = useRef(isAsleep)
  const stayPutRef = useRef(stayPut)
  const isReminderActiveRef = useRef(isReminderActive)
  const showHungerRef = useRef(showHunger)
  const showThirstRef = useRef(showThirst)

  useEffect(() => { settingsRef.current = settings }, [settings])
  useEffect(() => { autoPausedRef.current = autoPaused }, [autoPaused])
  useEffect(() => { isAsleepRef.current = isAsleep }, [isAsleep])
  stayPutRef.current = stayPut
  isReminderActiveRef.current = isReminderActive
  showHungerRef.current = showHunger
  showThirstRef.current = showThirst
  useEffect(() => { window.api.sendReminderState?.(reminderState) }, [reminderState])

  const playAppSound = useCallback((clipName, overrides = {}) => {
    return playSound(clipName, {
      settings: settingsRef.current,
      paused: autoPausedRef.current,
      isAsleep: isAsleepRef.current,
      isDragging: dragFallStateRef.current.isDragging,
      isDropFalling: dragFallStateRef.current.isDropFalling,
      isStayPut: stayPutRef.current,
      chatOpen: chatStateRef.current !== 'idle',
      ...overrides,
    })
  }, [])

  const playedInitialHungerMeowRef = useRef(false)
  useEffect(() => {
    if (hungerState !== 'ACTIVE') {
      playedInitialHungerMeowRef.current = false
      return
    }
    if (showHunger && !playedInitialHungerMeowRef.current) {
      playedInitialHungerMeowRef.current = true
      if (settings?.notificationsEnabled !== false) {
        playAppSound('meow_hungry', { reason: 'hunger' })
      }
    }
  }, [hungerState, showHunger, settings, playAppSound])

  const playedInitialThirstMeowRef = useRef(false)
  useEffect(() => {
    if (thirstState !== 'ACTIVE') {
      playedInitialThirstMeowRef.current = false
      return
    }
    if (showThirst && !playedInitialThirstMeowRef.current) {
      playedInitialThirstMeowRef.current = true
      if (settings?.notificationsEnabled !== false) {
        playAppSound('meow_hungry', { reason: 'hunger' })
      }
    }
  }, [thirstState, showThirst, settings, playAppSound])

  const handleSleepChangeCombined = useCallback((sleeping) => {
    setIsAsleep(sleeping)
    handleSleepChange(sleeping)
  }, [handleSleepChange])

  const [hungerExiting, setHungerExiting] = useState(false)
  const [thirstExiting, setThirstExiting] = useState(false)
  const needExitTimersRef = useRef({ hunger: null, thirst: null })

  const triggerNeedExit = useCallback((kind) => {
    const setExiting = kind === 'thirst' ? setThirstExiting : setHungerExiting
    const key = kind === 'thirst' ? 'thirst' : 'hunger'
    if (settingsRef.current?.notificationAnimations === false) {
      setExiting(false)
      return
    }
    setExiting(true)
    if (needExitTimersRef.current[key]) clearTimeout(needExitTimersRef.current[key])
    needExitTimersRef.current[key] = setTimeout(() => {
      setExiting(false)
      needExitTimersRef.current[key] = null
    }, 240)
  }, [])
  triggerNeedExitRef.current = triggerNeedExit

  const handleFeedWithAnimation = useCallback(() => {
    triggerNeedExit('hunger')
    handleFeed()
  }, [triggerNeedExit, handleFeed])

  const handleSnoozeWithAnimation = useCallback(() => {
    triggerNeedExit('hunger')
    handleSnooze()
    setHungerLaterSignal((s) => s + 1)
  }, [triggerNeedExit, handleSnooze])

  const handleWaterWithAnimation = useCallback(() => {
    triggerNeedExit('thirst')
    handleWater()
  }, [triggerNeedExit, handleWater])

  const handleThirstSnoozeWithAnimation = useCallback(() => {
    triggerNeedExit('thirst')
    handleThirstSnooze()
    setThirstLaterSignal((s) => s + 1)
  }, [triggerNeedExit, handleThirstSnooze])

  const [nowPlayingExiting, setNowPlayingExiting] = useState(false)
  const nowPlayingExitTimerRef = useRef(null)
  const [activeUpdateNotice, setActiveUpdateNotice] = useState(null)
  const shownUpdateVersionsRef = useRef(new Set())

  const dismissNowPlaying = useCallback(() => {
    if (nowPlayingTimerRef.current) {
      clearTimeout(nowPlayingTimerRef.current)
      nowPlayingTimerRef.current = null
    }
    if (settingsRef.current?.notificationAnimations === false) {
      setNowPlayingVisible(false)
      setNowPlayingExiting(false)
      return
    }
    setNowPlayingVisible((prev) => {
      if (prev) {
        setNowPlayingExiting(true)
        if (nowPlayingExitTimerRef.current) clearTimeout(nowPlayingExitTimerRef.current)
        nowPlayingExitTimerRef.current = setTimeout(() => {
          setNowPlayingExiting(false)
          nowPlayingExitTimerRef.current = null
        }, 240)
      }
      return false
    })
  }, [])

  const [chatExiting, setChatExiting] = useState(false)
  const chatExitTimerRef = useRef(null)

  const dismissChatReply = useCallback(() => {
    setChatAnimPhase('done')
    if (replyDismissTimerRef.current) {
      clearTimeout(replyDismissTimerRef.current)
      replyDismissTimerRef.current = null
    }
    if (settingsRef.current?.notificationAnimations === false) {
      setChatState('idle')
      setChatExiting(false)
      return
    }
    setChatExiting(true)
    if (chatExitTimerRef.current) clearTimeout(chatExitTimerRef.current)
    chatExitTimerRef.current = setTimeout(() => {
      setChatState('idle')
      setChatExiting(false)
      chatExitTimerRef.current = null
    }, 240)
  }, [])

  const handleChatDismiss = useCallback(() => {
    setChatAnimPhase('done')
    setChatState((prev) => {
      if (prev === 'reply') {
        dismissChatReply()
        return prev
      }
      setChatExiting(false)
      return 'idle'
    })
  }, [dismissChatReply])

  const [remarkText, setRemarkText] = useState('')
  const [remarkSource, setRemarkSource] = useState('remark') // 'remark' | 'indicator' | 'stay_put_checkin'
  const [remarkVisible, setRemarkVisible] = useState(false)
  const [remarkExiting, setRemarkExiting] = useState(false)
  const remarkDismissTimerRef = useRef(null)
  const remarkExitTimerRef = useRef(null)

  const dismissRemark = useCallback((immediate = false) => {
    if (remarkDismissTimerRef.current) {
      clearTimeout(remarkDismissTimerRef.current)
      remarkDismissTimerRef.current = null
    }
    if (remarkExitTimerRef.current) {
      clearTimeout(remarkExitTimerRef.current)
      remarkExitTimerRef.current = null
    }

    if (immediate || settingsRef.current?.notificationAnimations === false) {
      setRemarkVisible(false)
      setRemarkExiting(false)
      setRemarkText('')
      setRemarkSource('remark')
      return
    }

    setRemarkExiting(true)
    remarkExitTimerRef.current = setTimeout(() => {
      setRemarkVisible(false)
      setRemarkExiting(false)
      setRemarkText('')
      setRemarkSource('remark')
    }, 240)
  }, [])

  const triggerRemark = useCallback((typeOrText) => {
    if (settingsRef.current?.notificationsEnabled === false) return
    if (settingsRef.current?.catRemarks === false) return
    const isCareBubble = typeOrText === 'Yum!' || typeOrText === 'Cheers!'
    if (
      autoPausedRef.current ||
      dragFallStateRef.current.isDragging ||
      dragFallStateRef.current.isDropFalling ||
      isAsleepRef.current ||
      chatStateRef.current !== 'idle' ||
      isReminderActiveRef.current ||
      (!isCareBubble && (showHungerRef.current || showThirstRef.current))
    ) {
      return
    }

    let text = ''
    const companionRemarks = REMARKS[getCompanion(settingsRef.current?.companion).id] || REMARKS.cat
    if (companionRemarks[typeOrText]) {
      const list = companionRemarks[typeOrText]
      text = list[Math.floor(Math.random() * list.length)]
    } else if (typeof typeOrText === 'string') {
      text = typeOrText
    }
    if (!text) return

    if (remarkDismissTimerRef.current) clearTimeout(remarkDismissTimerRef.current)
    if (remarkExitTimerRef.current) clearTimeout(remarkExitTimerRef.current)

    setRemarkSource('remark')
    setRemarkText(text)
    setRemarkVisible(true)
    setRemarkExiting(false)

    // Care bubbles ("Yum!"/"Cheers!") are cleared immediately when care ends (safety cap 10 s); normal remarks ~4 s.
    remarkDismissTimerRef.current = setTimeout(() => {
      dismissRemark()
    }, isCareBubble ? 10000 : 4000)
  }, [dismissRemark])

  const triggerIndicatorRemark = useCallback((text) => {
    if (!text) return
    if (remarkDismissTimerRef.current) clearTimeout(remarkDismissTimerRef.current)
    if (remarkExitTimerRef.current) clearTimeout(remarkExitTimerRef.current)

    setRemarkSource('indicator')
    setRemarkText(text)
    setRemarkVisible(true)
    setRemarkExiting(false)

    // Stay put indicator auto-hides after ~3 seconds
    remarkDismissTimerRef.current = setTimeout(() => {
      dismissRemark()
    }, 3000)
  }, [dismissRemark])

  const triggerCheckInRemark = useCallback((text) => {
    if (!text) return
    if (autoPausedRef.current || dragFallStateRef.current.isDragging || dragFallStateRef.current.isDropFalling) return
    if (remarkDismissTimerRef.current) clearTimeout(remarkDismissTimerRef.current)
    if (remarkExitTimerRef.current) clearTimeout(remarkExitTimerRef.current)

    setRemarkSource('stay_put_checkin')
    setRemarkText(text)
    setRemarkVisible(true)
    setRemarkExiting(false)

    // Stay put check-in auto-dismisses after ~6 seconds with no sound
    remarkDismissTimerRef.current = setTimeout(() => {
      dismissRemark()
    }, 6000)
  }, [dismissRemark])

  useEffect(() => {
    const needTimers = needExitTimersRef.current
    const nowPlayingTimer = nowPlayingExitTimerRef
    const chatTimer = chatExitTimerRef
    const remarkDismissTimer = remarkDismissTimerRef
    const remarkExitTimer = remarkExitTimerRef
    return () => {
      if (needTimers.hunger) clearTimeout(needTimers.hunger)
      if (needTimers.thirst) clearTimeout(needTimers.thirst)
      if (nowPlayingTimer.current) clearTimeout(nowPlayingTimer.current)
      if (chatTimer.current) clearTimeout(chatTimer.current)
      if (remarkDismissTimer.current) clearTimeout(remarkDismissTimer.current)
      if (remarkExitTimer.current) clearTimeout(remarkExitTimer.current)
    }
  }, [])

  // ── Load settings from main process on mount ──────────────────────────────
  useEffect(() => {
    let active = true
    Promise.all([
      window.api.getSettings(),
      window.api?.getStartupDelayState?.().catch(() => null),
    ]).then(([s, delayState]) => {
      if (!active) return
      if (delayState && typeof delayState === 'object') {
        setStartupDelayed(Boolean(delayState.delayed))
        if (
          delayState.mascotPosition &&
          Number.isFinite(delayState.mascotPosition.x) &&
          Number.isFinite(delayState.mascotPosition.y)
        ) {
          s = { ...s, mascotPosition: delayState.mascotPosition }
        }
      }
      setSettingsState(s)
    })
    window.api?.getFastTimings?.().then((val) => {
      if (val) setFastTimings(true)
    }).catch(() => {})
    const offSettings = window.api.on('settings:updated', (s) => {
      setSettingsState(s)
    })
    const offStartupDelay = window.api?.on?.('startup:delay-state', (payload) => {
      if (!payload || typeof payload !== 'object') return
      if (
        payload.mascotPosition &&
        Number.isFinite(payload.mascotPosition.x) &&
        Number.isFinite(payload.mascotPosition.y)
      ) {
        setSettingsState((prev) => (prev ? { ...prev, mascotPosition: payload.mascotPosition } : prev))
      }
      setStartupDelayed(Boolean(payload.delayed))
    })
    return () => {
      active = false
      offSettings?.()
      offStartupDelay?.()
    }
  }, [])

  // ── Pomodoro / Stopwatch Controls ─────────────────────────────────────────
  const startPomodoro = useCallback((workSec = POMODORO_WORK_SEC) => {
    setPomodoroCelebrating(false)
    setTimerMode('pomodoro-work')
    setTimerSeconds(workSec)
    setTimerRunning(true)
    window.api.updateTimerStatus({
      mode: 'pomodoro-work',
      formattedTime: formatTime(workSec),
      running: true,
    })
  }, [])

  const startStopwatch = useCallback(() => {
    setPomodoroCelebrating(false)
    setTimerMode('stopwatch')
    setTimerSeconds(0)
    setTimerRunning(true)
    window.api.updateTimerStatus({
      mode: 'stopwatch',
      formattedTime: '00:00',
      running: true,
    })
  }, [])

  const stopTimer = useCallback(() => {
    setPomodoroCelebrating(false)
    setTimerMode('none')
    setTimerSeconds(0)
    setTimerRunning(false)
    window.api.updateTimerStatus({
      mode: 'none',
      formattedTime: '',
      running: false,
    })
  }, [])

  // A completed work session gets a small, local celebration before its normal
  // reminder card appears. Keeping this separate from the reminder state means
  // it never inherits the large movement-break treatment.
  const finishPomodoroWork = useCallback(() => {
    if (process.env.NODE_ENV === 'development') {
      console.log('[pomodoro] Work session complete — starting jump celebration')
    }
    setPomodoroCelebrating(true)
    setTimerMode('pomodoro-break')
    window.api.updateTimerStatus({
      mode: 'pomodoro-break',
      formattedTime: formatTime(POMODORO_BREAK_SEC),
      running: true,
    })
  }, [])

  // Hold the jump loop long enough for two clear jumps before showing
  // the normal completion card. The cleanup lets Stop / Reset cancel it.
  useEffect(() => {
    if (!pomodoroCelebrating) return
    if (autoPaused) {
      setPomodoroCelebrating(false)
      triggerReminder('pomodoroWorkEnd')
      return undefined
    }

    const celebrationTimer = setTimeout(() => {
      if (process.env.NODE_ENV === 'development') {
        console.log('[pomodoro] Jump celebration complete — showing reminder')
      }
      setPomodoroCelebrating(false)
      triggerReminder('pomodoroWorkEnd')
    }, POMODORO_CELEBRATION_MS)

    return () => clearTimeout(celebrationTimer)
  }, [pomodoroCelebrating, autoPaused, triggerReminder])

  // ── Pomodoro & Stopwatch Tick ─────────────────────────────────────────────
  useEffect(() => {
    if (!timerRunning || timerMode === 'none') return

    const interval = setInterval(() => {
      if (autoPausedRef.current) return // Respect auto-pause!

      if (timerMode === 'stopwatch') {
        setTimerSeconds((prev) => {
          const next = prev + 1
          window.api.updateTimerStatus({
            mode: 'stopwatch',
            formattedTime: formatTime(next),
            running: true,
          })
          return next
        })
      } else if (timerMode === 'pomodoro-work') {
        setTimerSeconds((prev) => {
          if (prev <= 1) {
            finishPomodoroWork()
            return POMODORO_BREAK_SEC
          }
          const next = prev - 1
          window.api.updateTimerStatus({
            mode: 'pomodoro-work',
            formattedTime: formatTime(next),
            running: true,
          })
          return next
        })
      } else if (timerMode === 'pomodoro-break') {
        setTimerSeconds((prev) => {
          if (prev <= 1) {
            triggerReminder('pomodoroBreakEnd')
            setTimerMode('pomodoro-work')
            window.api.updateTimerStatus({
              mode: 'pomodoro-work',
              formattedTime: formatTime(POMODORO_WORK_SEC),
              running: true,
            })
            return POMODORO_WORK_SEC
          }
          const next = prev - 1
          window.api.updateTimerStatus({
            mode: 'pomodoro-break',
            formattedTime: formatTime(next),
            running: true,
          })
          return next
        })
      }
    }, 1000)

    return () => clearInterval(interval)
  }, [timerRunning, timerMode, finishPomodoroWork, triggerReminder])

  // ── IPC: tray push events ─────────────────────────────────────────────────
  useEffect(() => {
    const offTest = window.api.on('tray:test-reminder', (data) => {
      triggerReminder(data?.type)
    })

    const offTrigger = window.api.on('reminder:trigger', (data) => {
      triggerReminder(data?.type)
    })

    const offStartPomodoro = window.api.on('timer:start-pomodoro', () => {
      startPomodoro()
    })

    const offStartStopwatch = window.api.on('timer:start-stopwatch', () => {
      startStopwatch()
    })

    const offStopTimer = window.api.on('timer:stop', () => {
      stopTimer()
    })

    const offTestPomodoro = window.api.on('timer:test-pomodoro-work-end', () => {
      startPomodoro(5) // Fast 5s pomodoro for instant verification
    })

    const offFullscreen = window.api.on('fullscreen:pause-state', (isFs) => {
      setFullscreenAutoPause(Boolean(isFs))
    })

    const offStayPut = window.api.on('stay-put:changed', (isSp) => {
      setStayPut(Boolean(isSp))
    })

    window.api.getStayPut?.().then((isSp) => {
      setStayPut(Boolean(isSp))
    }).catch(() => {})

    const offStayPutBubble = window.api.on('stay-put:bubble', (msg) => {
      triggerIndicatorRemark(msg)
    })

    return () => {
      offTest()
      offTrigger()
      offStartPomodoro()
      offStartStopwatch()
      offStopTimer()
      offTestPomodoro()
      offFullscreen?.()
      offStayPut?.()
      offStayPutBubble?.()
    }
  }, [triggerReminder, startPomodoro, startStopwatch, stopTimer, triggerIndicatorRemark])

  // ── IPC: power monitor events ─────────────────────────────────────────────
  useEffect(() => {
    const offSuspend = window.api.on('power:suspend', () => setSystemSuspended(true))
    const offLock = window.api.on('power:lock-screen', () => setScreenLocked(true))

    const offResume = window.api.on('power:resume', () => setSystemSuspended(false))
    const offUnlock = window.api.on('power:unlock-screen', () => setScreenLocked(false))
    const offIdle = window.api.on('power:idle', (idle, reason) => {
      console.log(`[power] Idle transition: idle=${idle} source=${reason || 'unknown'}`)
      setIsSystemIdle(Boolean(idle))
    })

    return () => {
      offSuspend()
      offLock()
      offResume()
      offUnlock()
      offIdle()
    }
  }, [])

  // Stop all active sounds immediately when hidden/paused; when screen locks, stop active cards too.
  const prevAutoPausedEffectRef = useRef(false)
  const prevScreenLockedEffectRef = useRef(false)
  useEffect(() => {
    if (autoPaused && !prevAutoPausedEffectRef.current) {
      stopActiveSounds()
    }
    prevAutoPausedEffectRef.current = autoPaused
  }, [autoPaused])

  useEffect(() => {
    if (screenLocked && !prevScreenLockedEffectRef.current) {
      stopActiveSounds()
      dismissNowPlaying()
      dismissRemark()
      if (chatStateRef.current !== 'idle') {
        setChatExiting(false)
        setChatState('idle')
        window.api?.chat?.clearAttachment?.().catch?.(() => {})
      }
    }
    prevScreenLockedEffectRef.current = screenLocked
  }, [screenLocked, dismissNowPlaying, dismissRemark])

  // ── Stay put periodic check-ins (every 15-20 min; resets when Stay put turns off) ──
  const stayPutStartedAtRef = useRef(null)
  const stayPutCheckInGuardsRef = useRef({})
  stayPutCheckInGuardsRef.current = {
    stayPut,
    hidden: autoPaused,
    isAsleep,
    chatState: (chatState !== 'idle' || chatExiting) ? chatState : 'idle',
    hasActiveCard: Boolean(
      isReminderActive ||
      showHunger ||
      hungerExiting ||
      showThirst ||
      thirstExiting ||
      nowPlayingVisible ||
      nowPlayingExiting ||
      timerMode !== 'none' ||
      activeUpdateNotice?.version ||
      remarkVisible ||
      remarkExiting
    ),
    cardsEnabled: settings?.notificationsEnabled !== false,
  }

  useEffect(() => {
    if (!stayPut) {
      stayPutStartedAtRef.current = null
      return
    }
    stayPutStartedAtRef.current = Date.now()
    let cancelled = false
    let timerId = null

    const scheduleNext = () => {
      if (cancelled) return
      const delayMs = getStayPutCheckInDelayMs(fastTimings)
      timerId = setTimeout(() => {
        if (cancelled) return
        const g = stayPutCheckInGuardsRef.current
        if (canShowStayPutCheckIn(g) && stayPutStartedAtRef.current != null) {
          const elapsedMs = Date.now() - stayPutStartedAtRef.current
          triggerCheckInRemark(formatStayPutCheckInMessage(elapsedMs))
        }
        scheduleNext()
      }, delayMs)
    }

    scheduleNext()
    return () => {
      cancelled = true
      if (timerId) clearTimeout(timerId)
    }
  }, [stayPut, fastTimings, triggerCheckInRemark])

  useEffect(() => {
    if (isDebug) {
      window.__sbTestSounds = () => {
        playAppSound('purr')
        playAppSound('meow_happy', { isAsleep: false })
        playAppSound('reminder')
        playAppSound('chat_reply')
      }
      window.__sbDismissReminder = () => {
        dismissReminder()
      }
      return () => {
        delete window.__sbTestSounds
        delete window.__sbDismissReminder
      }
    }
  }, [isDebug, dismissReminder, playAppSound])

  // ── IPC: desktop notifications & app updates ──────────────────────────────
  useEffect(() => {
    const offNotifVisible = window.api.on('notification:visible', (visible) => {
      setNotificationVisible(visible)
    })

    const handleUpdaterState = (state) => {
      if (!state) return
      if (state.status === 'available' && state.version) {
        if (
          !state.alreadyNotified &&
          settingsRef.current?.notificationsEnabled !== false &&
          settingsRef.current?.notificationCardUpdates !== false &&
          !shownUpdateVersionsRef.current.has(state.version)
        ) {
          shownUpdateVersionsRef.current.add(state.version)
          setActiveUpdateNotice({ version: state.version })
          window.api?.updates?.markNotified?.(state.version)
        }
      } else if (
        state.status === 'downloading' ||
        state.status === 'ready' ||
        state.status === 'up-to-date'
      ) {
        setActiveUpdateNotice(null)
      }
    }

    const handleNetworkOnline = () => {
      window.api?.updates?.notifyNetworkOnline?.()
    }

    window.api?.updates?.getState?.().then(handleUpdaterState).catch(() => {})
    const offUpdates = window.api.on('updates:state', handleUpdaterState)
    window.addEventListener('online', handleNetworkOnline)

    return () => {
      offNotifVisible()
      offUpdates()
      window.removeEventListener('online', handleNetworkOnline)
    }
  }, [])

  // ── Push card-state snapshot to bubble window ─────────────────────────────
  // Computed via unified evaluateCardVisibility in priorityRules.js.
  const cardVisibility = evaluateCardVisibility({
    isHidden: autoPaused,
    isDragging: dragFallState.isDragging,
    isDropFalling: dragFallState.isDropFalling,
    isAsleep,
    chatState,
    chatExiting,
    notificationsEnabled: settings?.notificationsEnabled !== false,
    reminderNotifications: settings?.reminderNotifications !== false,
    mediaReaction: Boolean(settings?.mediaReaction),
    notificationCardMusic: settings?.notificationCardMusic !== false,
    notificationCardUpdates: settings?.notificationCardUpdates !== false,
    catRemarks: settings?.catRemarks !== false,
    isReminderActive,
    reminderState,
    showHunger,
    hungerExiting,
    showThirst,
    thirstExiting,
    activeNeedCard,
    timerMode,
    nowPlayingVisible,
    nowPlayingExiting,
    hasMediaMetadata: Boolean(mediaStatus.title || mediaStatus.artist),
    hasUpdateNotice: Boolean(activeUpdateNotice?.version),
    remarkVisible,
    remarkExiting,
    hasRemarkText: Boolean(remarkText),
    remarkSource,
  })
  const cardVisibilityRef = useRef(cardVisibility)
  cardVisibilityRef.current = cardVisibility

  useEffect(() => {
    window.api.bubble?.sendCardState({
      hasContent: cardVisibility.hasContent,
      notificationAnimations: settings?.notificationAnimations !== false,
      chatState: cardVisibility.showChat ? chatState : 'idle',
      chatExiting: cardVisibility.showChat ? chatExiting : false,
      chatThinkingIndicator: settings?.chatThinkingIndicator !== false,
      chatReply,
      chatWindowTransparency: settings?.chatWindowTransparency ?? 85,
      chatBlurBackground: settings?.chatBlurBackground !== false,
      // Reminder
      reminderState,
      reminderType,
      isReminderActive: Boolean(isReminderActive && !autoPaused && !dragFallState.isDragging && !dragFallState.isDropFalling && !cardVisibility.showChat),
      showReminderCard: cardVisibility.showReminderCard,
      reminderData,
      canSnooze: canSnooze !== false,
      // Hunger & Thirst
      showHunger: cardVisibility.showHunger,
      hungerExiting: cardVisibility.showHunger ? hungerExiting : false,
      showThirst: cardVisibility.showThirst,
      thirstExiting: cardVisibility.showThirst ? thirstExiting : false,
      // Remark
      showRemark: cardVisibility.showRemark,
      remarkExiting: cardVisibility.showRemark ? remarkExiting : false,
      remarkText,
      // Update alert
      showUpdateCard: cardVisibility.showUpdateCard,
      updateVersion: activeUpdateNotice?.version || null,
      // Timer
      showTimer: cardVisibility.showTimer,
      timerMode,
      timerFormatted: formatTime(timerSeconds),
      // Now Playing
      showNowPlaying: cardVisibility.showNowPlaying,
      nowPlayingExiting: cardVisibility.showNowPlaying ? nowPlayingExiting : false,
      mediaTitle: mediaStatus.title,
      mediaArtist: mediaStatus.artist,
    })
  }, [
    cardVisibility,
    autoPaused,
    dragFallState.isDragging,
    dragFallState.isDropFalling,
    isReminderActive,
    reminderState,
    reminderType,
    reminderData,
    canSnooze,
    settings?.notificationAnimations,
    settings?.chatThinkingIndicator,
    settings?.chatWindowTransparency,
    settings?.chatBlurBackground,
    hungerExiting,
    thirstExiting,
    remarkExiting,
    remarkText,
    activeUpdateNotice,
    timerMode,
    timerSeconds,
    nowPlayingExiting,
    mediaStatus,
    chatState,
    chatExiting,
    chatReply,
  ])

  // ── Periodic Idle Remarks (every 8-20 minutes) ────────────────────────────
  useEffect(() => {
    let timeoutId = null
    const scheduleNext = () => {
      const baseDelay = (8 + Math.random() * 12) * 60 * 1000
      const delayMs = settingsRef.current?.limitBackgroundCpu ? baseDelay * 2 : baseDelay
      timeoutId = setTimeout(() => {
        const cv = cardVisibilityRef.current
        const canShow = (
          !autoPausedRef.current &&
          !dragFallStateRef.current.isDragging &&
          !dragFallStateRef.current.isDropFalling &&
          !isAsleepRef.current &&
          !cv?.hasContent
        )
        if (canShow) {
          triggerRemark('idle')
        }
        scheduleNext()
      }, delayMs)
    }

    scheduleNext()
    return () => {
      if (timeoutId) clearTimeout(timeoutId)
    }
  }, [triggerRemark])


  // ── IPC: media playback status ────────────────────────────────────────────
  const lastPlayingTrackRef = useRef({ artist: '', title: '' })
  const nowPlayingTimerRef = useRef(null)

  useEffect(() => {
    const sub = createMediaSubscriber({
      getMediaStatus: window.api.getMediaStatus,
      subscribe: (cb) => window.api.on('media:status', cb),
      onStatus: (status) => {
        console.log(`[media] renderer got playing=${status.playing} artist=${status.artist} title=${status.title}`)
        setMediaStatus(status)

        if (!status.playing || !settingsRef.current?.mediaReaction || autoPausedRef.current) {
          // Playback paused/stopped, mediaReaction disabled, or companion paused/locked — hide the popup and cancel any active timer
          dismissNowPlaying()
          return
        }

        // Only stable PLAYING events with usable metadata are considered for track changes
        const title = (status.title || '').trim()
        const artist = (status.artist || '').trim()
        const hasUsableTrack = Boolean(title || artist)

        if (!hasUsableTrack) {
          return // Ignore transient empty metadata
        }

        const last = lastPlayingTrackRef.current
        const isDifferentTrack = title !== last.title || artist !== last.artist

        if (isDifferentTrack) {
          // Track changed to a new track — update confirmed playing track
          lastPlayingTrackRef.current = { artist, title }

          // Show popup and set auto-hide timer if enabled
          setNowPlayingVisible(true)
          setNowPlayingExiting(false)
          if (nowPlayingTimerRef.current) {
            clearTimeout(nowPlayingTimerRef.current)
            nowPlayingTimerRef.current = null
          }
          if (settingsRef.current?.notificationAutoHide !== false) {
            const dur = (settingsRef.current?.notificationDuration ?? 5) * 1000
            nowPlayingTimerRef.current = setTimeout(() => {
              dismissNowPlaying()
            }, dur)
          }
        }
      },
    })

    return () => {
      sub.dispose()
      if (nowPlayingTimerRef.current) {
        clearTimeout(nowPlayingTimerRef.current)
        nowPlayingTimerRef.current = null
      }
    }
  }, [dismissNowPlaying])

  // Dismiss now-playing immediately if mediaReaction is turned off
  useEffect(() => {
    if (!settings?.mediaReaction && nowPlayingVisible) {
      dismissNowPlaying()
    }
  }, [settings?.mediaReaction, nowPlayingVisible, dismissNowPlaying])

  // Re-sync now-playing auto-dismiss timer on duration or autoHide change
  useEffect(() => {
    if (nowPlayingVisible) {
      if (nowPlayingTimerRef.current) {
        clearTimeout(nowPlayingTimerRef.current)
        nowPlayingTimerRef.current = null
      }
      if (settings?.notificationAutoHide !== false) {
        const dur = (settings?.notificationDuration ?? 5) * 1000
        nowPlayingTimerRef.current = setTimeout(() => {
          dismissNowPlaying()
        }, dur)
      }
    }
  }, [settings?.notificationAutoHide, settings?.notificationDuration, nowPlayingVisible, dismissNowPlaying])

  // ── Chat handlers and effects ─────────────────────────────────────────────
  
  // Sync state to main process for click-through and hotkey guarding
  useEffect(() => {
    window.api.chat.setState(chatState)
  }, [chatState])

  useEffect(() => {
    const offOpen = window.api.on('chat:open', (source) => {
      if (settingsRef.current?.chatEnabled === false) {
        console.log(`[chat] overlay ignored chat:open (chatEnabled=false, source=${source || 'ipc'})`)
        return
      }
      console.log(`[chat] overlay received chat:open (source=${source || 'ipc'})`)
      setChatState(prev => {
        // If it's already showing the reply bubble, hotkey dismisses it.
        if (prev === 'reply') {
          return 'input'
        }
        // If it's closed, open it.
        if (prev === 'idle') {
          return 'input'
        }
        return prev
      })
    })

    const offDismiss = window.api.on('chat:dismiss', () => {
      handleChatDismiss()
    })

    return () => {
      offOpen()
      offDismiss()
    }
  }, [handleChatDismiss])

  const lastUserMessageRef = useRef('')
  const lastSendHadAttachmentRef = useRef(false)
  const isCapturingAttachmentRef = useRef(false)
  const hasPendingAttachmentRef = useRef(false)
  const chatSendRequestIdRef = useRef(0)
  const chatWaitingTimerRef = useRef(null)

  const chatInputTimerRef = useRef(null)
  const hasUnsentTextRef = useRef(false)

  const resetChatInputTimer = useCallback((hasText) => {
    if (typeof hasText === 'boolean') {
      hasUnsentTextRef.current = hasText
    }
    if (chatInputTimerRef.current) {
      clearTimeout(chatInputTimerRef.current)
      chatInputTimerRef.current = null
    }
    if (isCapturingAttachmentRef.current || hasPendingAttachmentRef.current) return
    if (settingsRef.current?.chatAutoHide === false) return
    const rawTimeout = Number(settingsRef.current?.chatInputTimeoutSec)
    const baseSec = !isNaN(rawTimeout) ? Math.min(180, Math.max(15, rawTimeout)) : 60
    const timeoutSec = hasUnsentTextRef.current ? baseSec * 2 : baseSec
    const timeoutMs = timeoutSec * 1000
    chatInputTimerRef.current = setTimeout(() => {
      handleChatDismiss()
    }, timeoutMs)
  }, [handleChatDismiss])

  const replyDismissTimerRef = useRef(null)
  const replyDismissDurationRef = useRef(12000)

  const startReplyDismissTimer = useCallback((duration) => {
    if (replyDismissTimerRef.current) {
      clearTimeout(replyDismissTimerRef.current)
      replyDismissTimerRef.current = null
    }
    if (isCapturingAttachmentRef.current || hasPendingAttachmentRef.current) return
    replyDismissTimerRef.current = setTimeout(() => {
      dismissChatReply()
    }, duration)
  }, [dismissChatReply])

  useEffect(() => {
    if (chatState === 'input') {
      hasUnsentTextRef.current = false
      resetChatInputTimer(false)
      return () => {
        if (chatInputTimerRef.current) clearTimeout(chatInputTimerRef.current)
      }
    } else if (chatState === 'reply') {
      const text = typeof chatReply === 'string'
        ? chatReply
        : (chatReply?.text || chatReply?.error || '')
      const duration = Math.min(60000, Math.max(12000, 40 * text.length))
      replyDismissDurationRef.current = duration
      startReplyDismissTimer(duration)
      return () => {
        if (replyDismissTimerRef.current) clearTimeout(replyDismissTimerRef.current)
        if (chatInputTimerRef.current) clearTimeout(chatInputTimerRef.current)
      }
    } else if (chatState !== 'waiting') {
      isCapturingAttachmentRef.current = false
      hasPendingAttachmentRef.current = false
      lastSendHadAttachmentRef.current = false
      if (chatWaitingTimerRef.current) {
        clearTimeout(chatWaitingTimerRef.current)
        chatWaitingTimerRef.current = null
      }
    }
  }, [chatState, chatReply, resetChatInputTimer, startReplyDismissTimer])

  const handleChatSend = useCallback((message) => {
    const trimmed = typeof message === 'string' ? message.trim() : ''
    if (!trimmed && !hasPendingAttachmentRef.current && !lastSendHadAttachmentRef.current) return

    lastUserMessageRef.current = trimmed
    if (hasPendingAttachmentRef.current) {
      lastSendHadAttachmentRef.current = true
    }
    chatSendRequestIdRef.current += 1
    const currentRequestId = chatSendRequestIdRef.current

    setChatState('waiting')
    setChatAnimPhase('sending')

    if (chatWaitingTimerRef.current) {
      clearTimeout(chatWaitingTimerRef.current)
    }

    let timedOut = false
    chatWaitingTimerRef.current = setTimeout(() => {
      if (chatSendRequestIdRef.current === currentRequestId) {
        timedOut = true
        setChatReply({ ok: false, error: 'The AI did not answer in time' })
        setChatState('reply')
        setChatAnimPhase('done')
      }
    }, 30000)

    window.api.chat.send(trimmed).then((result) => {
      if (timedOut || chatSendRequestIdRef.current !== currentRequestId) {
        return
      }
      if (chatWaitingTimerRef.current) {
        clearTimeout(chatWaitingTimerRef.current)
        chatWaitingTimerRef.current = null
      }
      const replyData = result && typeof result === 'object' ? result : { ok: true, text: String(result) }
      setChatReply(replyData)
      setChatState('reply')
      setChatAnimPhase('replying')
      const isSuccess = Boolean(
        replyData &&
        replyData.ok !== false &&
        !replyData.error &&
        (replyData.text || typeof replyData === 'string')
      )
      if (isSuccess) {
        hasPendingAttachmentRef.current = false
        lastSendHadAttachmentRef.current = false
        playAppSound('chat_reply', { reason: 'chat_reply' })
      }
    }).catch((err) => {
      if (timedOut || chatSendRequestIdRef.current !== currentRequestId) {
        return
      }
      if (chatWaitingTimerRef.current) {
        clearTimeout(chatWaitingTimerRef.current)
        chatWaitingTimerRef.current = null
      }
      setChatReply({ ok: false, error: 'The AI did not answer in time' })
      setChatState('reply')
      setChatAnimPhase('done')
      console.error(err)
    })
  }, [playAppSound])

  const handleChatOpen = useCallback(() => {
    if (settingsRef.current?.chatEnabled === false) {
      console.log('[chat] handleChatOpen ignored (chatEnabled=false)')
      return
    }
    console.log('[chat] handleChatOpen -> setting chatState=input')
    setChatState((prev) => {
      if (prev === 'reply' || prev === 'idle') {
        return 'input'
      }
      return prev
    })
  }, [])

  // ── Handle actions forwarded from the bubble renderer (BubbleApp.jsx) ─────
  const bubbleActionHandlersRef = useRef({})
  bubbleActionHandlersRef.current = {
    dismissReminder,
    snoozeReminder,
    dismissNowPlaying,
    handleFeedWithAnimation,
    handleSnoozeWithAnimation,
    handleWaterWithAnimation,
    handleThirstSnoozeWithAnimation,
    dismissRemark,
    handleChatSend,
    handleChatDismiss,
    resetChatInputTimer,
    startReplyDismissTimer,
  }

  useEffect(() => {
    const offAction = window.api.on('bubble:action', (type, payload) => {
      const h = bubbleActionHandlersRef.current
      if (type === 'reminder:dismiss') {
        h.dismissReminder()
      } else if (type === 'reminder:drink') {
        console.log('[life] reminder dismissed')
        h.dismissReminder()
        setDrinkSignal((s) => s + 1)
      } else if (type === 'reminder:snooze') {
        h.snoozeReminder()
      } else if (type === 'now-playing:dismiss') {
        h.dismissNowPlaying()
      } else if (type === 'hunger:feed') {
        h.handleFeedWithAnimation()
      } else if (type === 'hunger:later') {
        h.handleSnoozeWithAnimation()
      } else if (type === 'thirst:give') {
        h.handleWaterWithAnimation()
      } else if (type === 'thirst:later') {
        h.handleThirstSnoozeWithAnimation()
      } else if (type === 'remark:dismiss') {
        h.dismissRemark()
      } else if (type === 'update:dismiss') {
        setActiveUpdateNotice(null)
      } else if (type === 'chat:send') {
        h.handleChatSend(payload)
      } else if (type === 'chat:retry') {
        const msg = (typeof payload === 'string' && payload.trim()) ? payload.trim() : lastUserMessageRef.current
        if (msg || lastSendHadAttachmentRef.current) h.handleChatSend(msg || '')
      } else if (type === 'chat:dismiss') {
        h.handleChatDismiss()
      } else if (type === 'chat:attachment-state') {
        if (typeof payload?.capturing === 'boolean') {
          isCapturingAttachmentRef.current = payload.capturing
        }
        if (typeof payload?.hasAttachment === 'boolean') {
          hasPendingAttachmentRef.current = payload.hasAttachment
        }
        if (isCapturingAttachmentRef.current || hasPendingAttachmentRef.current) {
          if (chatInputTimerRef.current) {
            clearTimeout(chatInputTimerRef.current)
            chatInputTimerRef.current = null
          }
          if (replyDismissTimerRef.current) {
            clearTimeout(replyDismissTimerRef.current)
            replyDismissTimerRef.current = null
          }
        } else if (chatStateRef.current === 'input') {
          h.resetChatInputTimer()
        }
      } else if (type === 'chat:activity') {
        const hasText = typeof payload === 'boolean'
          ? payload
          : (payload && typeof payload.hasText === 'boolean' ? payload.hasText : undefined)
        h.resetChatInputTimer(hasText)
      } else if (type === 'chat:reply-pause') {
        if (replyDismissTimerRef.current) {
          clearTimeout(replyDismissTimerRef.current)
          replyDismissTimerRef.current = null
        }
      } else if (type === 'chat:reply-resume') {
        if (chatInputTimerRef.current) {
          clearTimeout(chatInputTimerRef.current)
          chatInputTimerRef.current = null
        }
        if (!isCapturingAttachmentRef.current && !hasPendingAttachmentRef.current) {
          h.startReplyDismissTimer(replyDismissDurationRef.current)
        }
      }
    })
    return () => offAction()
  }, [])

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      {settings && !startupDelayed && <Mascot
        settings={settings}
        reminderState={reminderState}
        reminderType={reminderType}
        reminderCatAnimation={settings.reminderCatAnimation !== false}
        hungerState={hungerState}
        onFeed={handleFeedWithAnimation}
        feedSignal={feedSignal}
        drinkSignal={drinkSignal}
        hungerLaterSignal={hungerLaterSignal}
        hungerBehavior={settings.hungerBehavior || 'search-food'}
        thirstState={thirstState}
        onWater={handleWaterWithAnimation}
        waterSignal={waterSignal}
        thirstLaterSignal={thirstLaterSignal}
        thirstBehavior={settings.thirstBehavior || 'search-water'}
        activeNeedCard={activeNeedCard}
        activeEscalationElapsedMs={activeEscalationElapsedMs}
        needIgnoredEvent={needIgnoredEvent}
        fastTimings={fastTimings}
        onSleepChange={handleSleepChangeCombined}
        pomodoroCelebrating={pomodoroCelebrating}
        timerMode={timerMode}
        REMINDER_STATE={REMINDER_STATE}
        mediaPlaying={Boolean(settings.mediaReaction) && mediaStatus.playing}
        chatState={chatState}
        chatReply={chatReply}
        chatAnimPhase={chatAnimPhase}
        chatCatAnimations={settings.chatCatAnimations !== false}
        isSystemIdle={isSystemIdle}
        pauseAnimationIdle={Boolean(settings.pauseAnimationIdle)}
        limitBackgroundCpu={Boolean(settings.limitBackgroundCpu)}
        onChatSend={handleChatSend}
        onChatDismiss={handleChatDismiss}
        onChatActivity={resetChatInputTimer}
        onChatOpen={handleChatOpen}
        clickToInteract={settings.clickToInteract !== false}
        dragBehavior={settings.dragBehavior !== false}
        dragButton={settings.dragButton || 'right'}
        doubleClickAction={settings.doubleClickAction || 'chat'}
        rightDoubleClickAction={settings.rightDoubleClickAction || 'settings'}
        notificationVisible={notificationVisible}
        initialPosition={{
          x: (settings.mascotPosition?.x ?? 0) + NORMAL_CAT_CX,
          y: (settings.mascotPosition?.y ?? 0) + NORMAL_CAT_CY,
        }}
        catOpacity={settings.catOpacity}
        catAnimationSpeed={settings.catAnimationSpeed}
        mouseReaction={settings.mouseReaction}
        appFocusReaction={Boolean(settings.appFocusReaction)}
        eyeTracking={Boolean(settings.eyeTracking)}
        stayPut={effectiveStayPut}
        paused={autoPaused}
        animationFps={settings.animationFps}
        reduceResourceUsage={settings.reduceResourceUsage}
        onDragFallChange={handleDragFallChange}
        onPetStart={() => playAppSound('purr', { reason: 'pet' })}
        onEatStart={() => playAppSound('munch', { reason: 'eat' })}
        onFeedComplete={() => playAppSound('meow_happy', { reason: 'eat' })}
        onWaterComplete={() => playAppSound('meow_happy', { reason: 'eat' })}
        onLeftClickReact={() => playAppSound('meow_happy', { reason: 'click' })}
        onWakeUpClick={() => playAppSound('meow_happy', { isAsleep: false, reason: 'wake_click' })}
        onTriggerRemark={triggerRemark}
        onClearRemark={() => dismissRemark(true)}
        onCallMeow={() => playAppSound('meow_happy', { isAsleep: false, reason: 'call' })}
        onLaunchMeow={() => playAppSound('meow_happy', { paused: false, isAsleep: false, reason: 'launch' })}
        developerMode={Boolean(settings.developerMode)}
        moodEnabled={settings.moodEnabled !== false}
        moodIndicator={settings.moodIndicator || 'hover'}
        catRemarks={settings.catRemarks !== false}
        catSize={settings.catSize ?? 100}
      />}

    </>
  )
}
