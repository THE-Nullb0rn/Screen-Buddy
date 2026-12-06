/**
 * Reminders hook: manages individual reminder timers, snooze timers, queueing,
 * auto-dismiss, and card state synchronization.
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import { playSound } from '../soundManager'
import {
  getReminderSnoozeCount,
  deleteReminderSnoozeCounts,
  applySnoozeCount,
  enqueueDueReminders,
  captureInterruptedReminder,
  takeRestorableReminder,
} from '../reminderHelpers'

export const REMINDER_STATE = {
  IDLE_COUNTING: 'IDLE_COUNTING',
  ENTRANCE: 'ENTRANCE',
  ACTIVE: 'ACTIVE',
  EXIT: 'EXIT',
}

const ENTRANCE_DURATION_MS = 1000
const EXIT_DURATION_MS = 800

const DEFAULT_BUILTIN_MESSAGES = {
  water: {
    title: 'Water Break',
    text: 'Time to hydrate!',
    icon: 'Droplet',
  },
  eyeRest: {
    title: 'Eye Rest',
    text: 'Rest your eyes — look at something 20ft away',
    icon: 'Eye',
  },
  movementBreak: {
    title: 'Movement Break',
    text: 'Time to get up and move!!',
    icon: 'Footprints',
  },
  pomodoroWorkEnd: {
    title: 'Pomodoro Done!',
    text: 'Pomodoro complete — take a 5 min break!',
    icon: 'Timer',
  },
  pomodoroBreakEnd: {
    title: "Break's Over",
    text: "Break's over — back to work!",
    icon: 'Timer',
  },
}

export function useReminders({
  settings,
  paused,
  chatState,
  notificationVisible,
  isAsleep,
}) {
  const [reminderState, setReminderState] = useState(REMINDER_STATE.IDLE_COUNTING)
  const [currentReminder, setCurrentReminder] = useState(null)
  const [reminderType, setReminderType] = useState('water')
  const [reminderData, setReminderData] = useState(DEFAULT_BUILTIN_MESSAGES.water)
  const [countdown, setCountdown] = useState(0)

  const isReminderActive =
    reminderState === REMINDER_STATE.ENTRANCE ||
    reminderState === REMINDER_STATE.ACTIVE ||
    reminderState === REMINDER_STATE.EXIT

  const settingsRef = useRef(settings)
  const pausedRef = useRef(paused)
  const chatStateRef = useRef(chatState)
  const notificationVisibleRef = useRef(notificationVisible)
  const isAsleepRef = useRef(isAsleep)
  const reminderStateRef = useRef(reminderState)
  const currentReminderRef = useRef(currentReminder)

  const queueRef = useRef([])
  const remainingTimesRef = useRef(new Map())
  const snoozeTimesRef = useRef(new Map())
  const snoozeCountsRef = useRef(new Map())
  const missedCountRef = useRef(0)
  const interruptedReminderRef = useRef(null)

  const entranceTimerRef = useRef(null)
  const exitTimerRef = useRef(null)
  const autoDismissTimerRef = useRef(null)

  useEffect(() => { settingsRef.current = settings }, [settings])
  useEffect(() => { pausedRef.current = paused }, [paused])
  useEffect(() => { chatStateRef.current = chatState }, [chatState])
  useEffect(() => { notificationVisibleRef.current = notificationVisible }, [notificationVisible])
  useEffect(() => { isAsleepRef.current = isAsleep }, [isAsleep])
  useEffect(() => { reminderStateRef.current = reminderState }, [reminderState])
  useEffect(() => { currentReminderRef.current = currentReminder }, [currentReminder])

  const startReminderRef = useRef(null)

  const finishDismiss = useCallback((keepSnoozeCount = false) => {
    if (autoDismissTimerRef.current) {
      clearTimeout(autoDismissTimerRef.current)
      autoDismissTimerRef.current = null
    }
    if (entranceTimerRef.current) {
      clearTimeout(entranceTimerRef.current)
      entranceTimerRef.current = null
    }

    if (!keepSnoozeCount && currentReminderRef.current) {
      deleteReminderSnoozeCounts(snoozeCountsRef.current, currentReminderRef.current)
    }

    reminderStateRef.current = REMINDER_STATE.EXIT
    setReminderState(REMINDER_STATE.EXIT)

    const isBig = currentReminderRef.current?.id === 'movementBreak'
    const animEnabled = settingsRef.current?.notificationAnimations !== false
    const exitDuration = isBig ? EXIT_DURATION_MS : (animEnabled ? 240 : 0)

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    exitTimerRef.current = setTimeout(() => {
      reminderStateRef.current = REMINDER_STATE.IDLE_COUNTING
      setReminderState(REMINDER_STATE.IDLE_COUNTING)
      setCurrentReminder(null)
      currentReminderRef.current = null

      // Check if there are queued reminders ready to display
      if (
        queueRef.current.length > 0 &&
        settingsRef.current?.remindersEnabled !== false &&
        !pausedRef.current &&
        chatStateRef.current === 'idle' &&
        !notificationVisibleRef.current &&
        !isAsleepRef.current
      ) {
        const next = queueRef.current.shift()
        startReminderRef.current?.(next)
      }
    }, exitDuration)
  }, [])

  const dismissReminder = useCallback(() => {
    finishDismiss(false)
  }, [finishDismiss])

  const startReminder = useCallback((item) => {
    if (!item) return
    currentReminderRef.current = item
    setCurrentReminder(item)
    setReminderType(item.id)

    if (!item._fromSnooze) {
      snoozeCountsRef.current.delete(item.id)
    }

    let data
    if (DEFAULT_BUILTIN_MESSAGES[item.id]) {
      data = DEFAULT_BUILTIN_MESSAGES[item.id]
    } else {
      data = {
        title: item.name || 'Reminder',
        text: item.message || '',
        icon: item.icon || 'Bell',
      }
    }
    setReminderData(data)

    reminderStateRef.current = REMINDER_STATE.ENTRANCE
    setReminderState(REMINDER_STATE.ENTRANCE)

    const showCard =
      settingsRef.current?.notificationsEnabled !== false &&
      settingsRef.current?.reminderNotifications !== false
    const isDebug = Boolean(settingsRef.current?.developerMode) || (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))
    if (isDebug) {
      console.log(`[reminder] creating card id=${item?.id} text="${item?.text}" showCard=${showCard}`)
    }
    if (showCard) {
      playSound('reminder', {
        settings: settingsRef.current,
        paused: pausedRef.current,
        isAsleep: isAsleepRef.current,
        chatOpen: chatStateRef.current !== 'idle',
        reason: 'reminder',
      })
    }

    if (entranceTimerRef.current) clearTimeout(entranceTimerRef.current)
    entranceTimerRef.current = setTimeout(() => {
      setReminderState(REMINDER_STATE.ACTIVE)

      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current)
        autoDismissTimerRef.current = null
      }

      if (item.id === 'movementBreak') {
        autoDismissTimerRef.current = setTimeout(() => {
          dismissReminder()
        }, 6500)
      } else if (settingsRef.current?.notificationAutoHide !== false) {
        const timeoutMs = (settingsRef.current?.notificationDuration ?? 5) * 1000
        autoDismissTimerRef.current = setTimeout(() => {
          dismissReminder()
        }, timeoutMs)
      }
    }, ENTRANCE_DURATION_MS)
  }, [dismissReminder])

  // Re-sync reminder auto-dismiss timer on duration or autoHide change
  useEffect(() => {
    if (reminderState === REMINDER_STATE.ACTIVE && currentReminderRef.current?.id !== 'movementBreak') {
      if (autoDismissTimerRef.current) {
        clearTimeout(autoDismissTimerRef.current)
        autoDismissTimerRef.current = null
      }
      if (settings?.notificationAutoHide !== false) {
        const dur = (settings?.notificationDuration ?? 5) * 1000
        autoDismissTimerRef.current = setTimeout(() => {
          dismissReminder()
        }, dur)
      }
    }
  }, [settings?.notificationAutoHide, settings?.notificationDuration, reminderState, dismissReminder])

  useEffect(() => {
    startReminderRef.current = startReminder
  }, [startReminder])

  const snoozeReminder = useCallback(() => {
    const item = currentReminderRef.current
    if (!item) return

    const maxLimit = settingsRef.current?.reminderAutoSnoozeLimit ?? 3
    const { allowed } = applySnoozeCount(snoozeCountsRef.current, item, maxLimit)
    if (!allowed) {
      finishDismiss(false)
      return
    }

    const snoozeMinutes = settingsRef.current?.reminderSnoozeDuration || 5
    const snoozeSec = snoozeMinutes * 60
    snoozeTimesRef.current.set(item.id, {
      reminder: { ...item, _fromSnooze: true },
      remaining: snoozeSec,
    })

    finishDismiss(true)
  }, [finishDismiss])

  const triggerReminder = useCallback((typeOrId) => {
    if (settingsRef.current?.remindersEnabled === false) return

    let item = null
    const list = settingsRef.current?.remindersList || []
    if (typeOrId) {
      item = list.find((r) => r.id === typeOrId && r.enabled !== false)
      if (!item) {
        const def = DEFAULT_BUILTIN_MESSAGES[typeOrId]
        if (def) {
          item = {
            id: typeOrId,
            type: 'builtin',
            name: def.title,
            message: def.text,
            icon: def.icon,
            enabled: true,
          }
        } else {
          const enabledList = list.filter((r) => r.enabled !== false)
          item = enabledList[0] || null
        }
      }
    } else {
      const enabledList = list.filter((r) => r.enabled !== false)
      if (enabledList.length > 0) {
        item = enabledList[0]
      }
    }

    if (!item) return

    const canStart =
      reminderStateRef.current === REMINDER_STATE.IDLE_COUNTING &&
      !pausedRef.current &&
      chatStateRef.current === 'idle' &&
      !notificationVisibleRef.current &&
      !isAsleepRef.current

    const isDebug = Boolean(settingsRef.current?.developerMode) || (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))
    if (isDebug) {
      console.log(`[reminder] check startReminder id=${item?.id} canStart=${canStart} paused=${pausedRef.current} state=${reminderStateRef.current}`)
    }

    if (canStart) {
      startReminder(item)
    } else {
      const isDuplicate =
        currentReminderRef.current?.id === item.id ||
        queueRef.current.some((q) => q.id === item.id)
      if (!isDuplicate) {
        queueRef.current.push(item)
      }
    }
  }, [startReminder])

  // Reset/sync reminders when master toggle is disabled
  const remindersEnabled = settings?.remindersEnabled !== false
  useEffect(() => {
    if (!remindersEnabled) {
      queueRef.current = []
      interruptedReminderRef.current = null
      snoozeTimesRef.current.clear()
      remainingTimesRef.current.clear()
      snoozeCountsRef.current.clear()
      missedCountRef.current = 0
      if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current)
      if (entranceTimerRef.current) clearTimeout(entranceTimerRef.current)
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
      reminderStateRef.current = REMINDER_STATE.IDLE_COUNTING
      setReminderState(REMINDER_STATE.IDLE_COUNTING)
      setCurrentReminder(null)
      currentReminderRef.current = null
      setCountdown(0)
    }
  }, [remindersEnabled])

  // Suspend an open reminder card when hidden/locked and restore it on resume/unlock
  const prevPausedForSuspendRef = useRef(paused)
  useEffect(() => {
    const wasPaused = prevPausedForSuspendRef.current
    prevPausedForSuspendRef.current = paused

    if (paused && !wasPaused) {
      const suspended = captureInterruptedReminder(
        reminderStateRef.current,
        currentReminderRef.current,
        interruptedReminderRef.current
      )
      if (suspended) {
        interruptedReminderRef.current = suspended
        if (autoDismissTimerRef.current) {
          clearTimeout(autoDismissTimerRef.current)
          autoDismissTimerRef.current = null
        }
        if (entranceTimerRef.current) {
          clearTimeout(entranceTimerRef.current)
          entranceTimerRef.current = null
        }
        if (exitTimerRef.current) {
          clearTimeout(exitTimerRef.current)
          exitTimerRef.current = null
        }
        reminderStateRef.current = REMINDER_STATE.IDLE_COUNTING
        setReminderState(REMINDER_STATE.IDLE_COUNTING)
        currentReminderRef.current = null
        setCurrentReminder(null)
      }
    } else if (!paused) {
      const restorable = takeRestorableReminder({
        interrupted: interruptedReminderRef.current,
        remindersEnabled: settingsRef.current?.remindersEnabled !== false,
        paused,
        chatState,
        notificationVisible,
        isAsleep,
        reminderState: reminderStateRef.current,
      })
      if (restorable) {
        interruptedReminderRef.current = null
        startReminder(restorable)
      }
    }
  }, [paused, chatState, notificationVisible, isAsleep, startReminder])

  // Tick interval: 1 second
  useEffect(() => {
    if (!settings || settings.remindersEnabled === false) return

    const tick = setInterval(() => {
      const s = settingsRef.current
      if (!s || s.remindersEnabled === false) {
        return
      }

      const isPaused = Boolean(pausedRef.current)
      const isDebug = Boolean(settingsRef.current?.developerMode) || (typeof process !== 'undefined' && (process.env?.SCREEN_BUDDY_DEBUG === '1' || process.env?.NODE_ENV === 'development'))
      if (isDebug && isPaused) {
        console.log(`[reminder] tick isPaused=${isPaused}`)
      }
      const isAway = Boolean(isAsleepRef.current)
      const list = s.remindersList || []
      const enabledItems = list.filter((r) => r.enabled !== false)
      const globalIntervalSec = (s.intervalMinutes || 20) * 60

      let minRemaining = Infinity

      if (isPaused) {
        for (const item of enabledItems) {
          const effectiveSec =
            typeof item.intervalMinutes === 'number' && item.intervalMinutes > 0
              ? item.intervalMinutes * 60
              : globalIntervalSec
          let curRemaining = remainingTimesRef.current.get(item.id)
          if (curRemaining === undefined || curRemaining > effectiveSec) {
            curRemaining = effectiveSec
            remainingTimesRef.current.set(item.id, effectiveSec)
          }
          if (curRemaining < minRemaining) {
            minRemaining = curRemaining
          }
        }
        for (const entry of snoozeTimesRef.current.values()) {
          if (entry.remaining < minRemaining) {
            minRemaining = entry.remaining
          }
        }
        setCountdown(Number.isFinite(minRemaining) && minRemaining !== Infinity ? minRemaining : 0)
        return
      }

      const dueItemsNow = []

      // 1. Process active reminder timers
      for (const item of enabledItems) {
        const effectiveSec =
          typeof item.intervalMinutes === 'number' && item.intervalMinutes > 0
            ? item.intervalMinutes * 60
            : globalIntervalSec

        let curRemaining = remainingTimesRef.current.get(item.id)
        if (curRemaining === undefined || curRemaining > effectiveSec) {
          curRemaining = effectiveSec
        }

        curRemaining -= 1

        if (curRemaining <= 0) {
          curRemaining = effectiveSec
          remainingTimesRef.current.set(item.id, effectiveSec)

          if (isAway) {
            if (s.reminderShowMissed !== false) {
              missedCountRef.current += 1
            }
          } else {
            dueItemsNow.push(item)
          }
        } else {
          remainingTimesRef.current.set(item.id, curRemaining)
        }

        if (curRemaining < minRemaining) {
          minRemaining = curRemaining
        }
      }

      // Enqueue all due items sequentially (none dropped)
      if (dueItemsNow.length > 0) {
        enqueueDueReminders(queueRef.current, currentReminderRef.current, dueItemsNow)
      }

      // 2. Process snooze timers
      for (const [id, entry] of snoozeTimesRef.current.entries()) {
        entry.remaining -= 1
        if (entry.remaining <= 0) {
          snoozeTimesRef.current.delete(id)
          if (isAway) {
            if (s.reminderShowMissed !== false) {
              missedCountRef.current += 1
            }
          } else {
            const isDuplicate =
              currentReminderRef.current?.id === id ||
              queueRef.current.some((q) => q.id === id)
            if (!isDuplicate) {
              queueRef.current.push(entry.reminder)
            }
          }
        } else if (entry.remaining < minRemaining) {
          minRemaining = entry.remaining
        }
      }

      setCountdown(Number.isFinite(minRemaining) && minRemaining !== Infinity ? minRemaining : 0)

      // 3. Process queue if idle and guards pass
      const canStart =
        reminderStateRef.current === REMINDER_STATE.IDLE_COUNTING &&
        !pausedRef.current &&
        chatStateRef.current === 'idle' &&
        !notificationVisibleRef.current &&
        !isAsleepRef.current

      if (canStart) {
        const restorable = takeRestorableReminder({
          interrupted: interruptedReminderRef.current,
          remindersEnabled: s.remindersEnabled !== false,
          paused: pausedRef.current,
          chatState: chatStateRef.current,
          notificationVisible: notificationVisibleRef.current,
          isAsleep: isAsleepRef.current,
          reminderState: reminderStateRef.current,
        })
        if (restorable) {
          interruptedReminderRef.current = null
          startReminder(restorable)
        } else if (missedCountRef.current > 0) {
          const count = missedCountRef.current
          missedCountRef.current = 0
          queueRef.current = [] // Show ONE card instead of firing all of them
          startReminder({
            id: 'missed_notice',
            type: 'builtin',
            name: 'Reminders',
            message: `${count} reminder${count > 1 ? 's' : ''} while you were away`,
            icon: 'Bell',
          })
        } else if (queueRef.current.length > 0) {
          const next = queueRef.current.shift()
          startReminder(next)
        }
      }
    }, 1000)

    return () => clearInterval(tick)
  }, [settings, startReminder])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current)
      if (entranceTimerRef.current) clearTimeout(entranceTimerRef.current)
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    }
  }, [])

  const canSnooze = currentReminder
    ? getReminderSnoozeCount(snoozeCountsRef.current, currentReminder) <
      (settingsRef.current?.reminderAutoSnoozeLimit ?? 3)
    : true

  return {
    reminderState,
    reminderType,
    currentReminder,
    reminderData,
    isReminderActive,
    canSnooze,
    triggerReminder,
    dismissReminder,
    snoozeReminder,
    countdown,
  }
}
