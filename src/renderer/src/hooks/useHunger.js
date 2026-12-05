// Needs hook: shared timer, snooze, due-order exclusivity, and ignored-escalation clock
// for Hunger and Thirst.

import { useState, useEffect, useRef, useCallback } from 'react'
import {
  getNeedDurationRangeSec,
  selectActiveNeedCard,
  evaluateNeedEscalation,
} from '../needEscalation'

function getRandomNeedDuration(rate = 'normal', fastTimings = false) {
  const { minSec, maxSec } = getNeedDurationRangeSec(rate, fastTimings)
  return Math.floor(minSec + Math.random() * (maxSec - minSec))
}

/**
 * Shared state machine hook for a single physiological cat need (hunger or thirst).
 */
export function useCatNeed({
  enabled = false,
  rate = 'normal',
  pauseSleeping = true,
  paused = false,
  isAsleep = false,
  fastTimings = false,
}) {
  const [state, setState] = useState('IDLE')
  const [totalDuration, setTotalDuration] = useState(() => getRandomNeedDuration(rate, fastTimings))
  const [remainingSeconds, setRemainingSeconds] = useState(totalDuration)
  const [actionSignal, setActionSignal] = useState(0)

  const stateRef = useRef(state)
  stateRef.current = state

  const isAsleepRef = useRef(isAsleep)
  useEffect(() => {
    isAsleepRef.current = isAsleep
  }, [isAsleep])

  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const enabledRef = useRef(enabled)
  const rateRef = useRef(rate)
  const prevRateRef = useRef(rate)
  rateRef.current = rate

  const fastTimingsRef = useRef(fastTimings)
  const prevFastTimingsRef = useRef(fastTimings)
  fastTimingsRef.current = fastTimings

  useEffect(() => {
    if (prevRateRef.current === rate && prevFastTimingsRef.current === fastTimings) return
    prevRateRef.current = rate
    prevFastTimingsRef.current = fastTimings
    if (enabledRef.current && stateRef.current === 'IDLE') {
      const nextDuration = getRandomNeedDuration(rate, fastTimings)
      setTotalDuration(nextDuration)
      setRemainingSeconds(nextDuration)
    }
  }, [rate, fastTimings])

  const pauseSleepingRef = useRef(pauseSleeping)
  pauseSleepingRef.current = pauseSleeping

  const handleSleepChange = useCallback((asleep) => {
    isAsleepRef.current = asleep
    if (!asleep && enabledRef.current && stateRef.current === 'IDLE') {
      setRemainingSeconds((prev) => {
        if (prev <= 0) {
          stateRef.current = 'ACTIVE'
          setState('ACTIVE')
          return 0
        }
        return prev
      })
    }
  }, [])

  const handleResolve = useCallback(() => {
    stateRef.current = 'IDLE'
    setState('IDLE')
    const nextDuration = getRandomNeedDuration(rateRef.current, fastTimingsRef.current)
    setTotalDuration(nextDuration)
    setRemainingSeconds(nextDuration)
    setActionSignal((s) => s + 1)
  }, [])

  const handleSnooze = useCallback(() => {
    stateRef.current = 'IDLE'
    setState('IDLE')
    const { snoozeSec } = getNeedDurationRangeSec(rateRef.current, fastTimingsRef.current)
    setTotalDuration(snoozeSec)
    setRemainingSeconds(snoozeSec)
  }, [])

  useEffect(() => {
    const wasEnabled = enabledRef.current
    enabledRef.current = enabled

    if (!enabled) {
      stateRef.current = 'IDLE'
      setState('IDLE')
      setRemainingSeconds(0)
    } else if (!wasEnabled) {
      stateRef.current = 'IDLE'
      setState('IDLE')
      const nextDuration = getRandomNeedDuration(rateRef.current, fastTimingsRef.current)
      setTotalDuration(nextDuration)
      setRemainingSeconds(nextDuration)
    }
  }, [enabled])

  useEffect(() => {
    const tick = setInterval(() => {
      if (pausedRef.current || !enabledRef.current) return
      if (stateRef.current !== 'IDLE') return
      if (isAsleepRef.current && pauseSleepingRef.current) return

      setRemainingSeconds((prev) => {
        const next = Math.max(0, prev - 1)
        if (next === 0) {
          if (!isAsleepRef.current || !pauseSleepingRef.current) {
            stateRef.current = 'ACTIVE'
            setState('ACTIVE')
          }
          return 0
        }
        return next
      })
    }, 1000)

    return () => clearInterval(tick)
  }, [])

  let level = 0
  if (enabled) {
    if (state === 'ACTIVE') {
      level = 1
    } else if (totalDuration > 0) {
      const elapsed = Math.max(0, totalDuration - remainingSeconds)
      level = Math.min(1, Math.max(0, elapsed / totalDuration))
    }
  }

  return {
    state,
    level,
    actionSignal,
    handleResolve,
    handleSnooze,
    handleSleepChange,
  }
}

/**
 * Combined Hunger & Thirst controller with due-order exclusivity,
 * lock-safe visibility restoration, and per-need ignored escalation timing.
 */
export function useNeeds({
  settings,
  paused = false,
  isReminderActive = false,
  isAsleep = false,
  chatState = 'idle',
  fastTimings = false,
}) {
  const hungerEnabled = Boolean(settings?.hungerEnabled)
  const hungerNotify = settings?.hungerNotify !== false
  const hunger = useCatNeed({
    enabled: hungerEnabled,
    rate: settings?.hungerRate || 'normal',
    pauseSleeping: settings?.hungerPauseSleeping !== false,
    paused,
    isAsleep,
    fastTimings,
  })

  const thirstEnabled = Boolean(settings?.thirstEnabled)
  const thirstNotify = settings?.thirstNotify !== false
  const thirst = useCatNeed({
    enabled: thirstEnabled,
    rate: settings?.thirstRate || 'normal',
    pauseSleeping: settings?.thirstPauseSleeping !== false,
    paused,
    isAsleep,
    fastTimings,
  })

  const [dueOrder, setDueOrder] = useState([])
  useEffect(() => {
    setDueOrder((prev) => {
      let next = prev.filter((k) => (
        (k === 'hunger' && hungerEnabled && hunger.state === 'ACTIVE') ||
        (k === 'thirst' && thirstEnabled && thirst.state === 'ACTIVE')
      ))
      if (hungerEnabled && hunger.state === 'ACTIVE' && !next.includes('hunger')) {
        next = [...next, 'hunger']
      }
      if (thirstEnabled && thirst.state === 'ACTIVE' && !next.includes('thirst')) {
        next = [...next, 'thirst']
      }
      if (next.length === prev.length && next.every((v, idx) => v === prev[idx])) {
        return prev
      }
      return next
    })
  }, [hungerEnabled, hunger.state, thirstEnabled, thirst.state])

  const cardsEnabled = settings?.notificationsEnabled !== false
  const hungerReady = Boolean(cardsEnabled && hungerEnabled && hungerNotify && hunger.state === 'ACTIVE')
  const thirstReady = Boolean(cardsEnabled && thirstEnabled && thirstNotify && thirst.state === 'ACTIVE')

  const activeNeedCard = selectActiveNeedCard({
    isReminderActive,
    paused,
    hungerReady,
    thirstReady,
    dueOrder,
  })

  const showHunger = activeNeedCard === 'hunger'
  const showThirst = activeNeedCard === 'thirst'

  const [escalationElapsed, setEscalationElapsed] = useState({ hunger: 0, thirst: 0 })

  const activeNeedCardRef = useRef(activeNeedCard)
  activeNeedCardRef.current = activeNeedCard
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const chatStateRef = useRef(chatState)
  chatStateRef.current = chatState
  const isReminderActiveRef = useRef(isReminderActive)
  isReminderActiveRef.current = isReminderActive

  // Reset per-need escalation elapsed time whenever a need returns to IDLE
  useEffect(() => {
    if (hunger.state !== 'ACTIVE') {
      setEscalationElapsed((prev) => (prev.hunger === 0 ? prev : { ...prev, hunger: 0 }))
    }
  }, [hunger.state])

  useEffect(() => {
    if (thirst.state !== 'ACTIVE') {
      setEscalationElapsed((prev) => (prev.thirst === 0 ? prev : { ...prev, thirst: 0 }))
    }
  }, [thirst.state])

  // Increment ignored time only while that card is visibly displayed and unblocked
  useEffect(() => {
    const tick = setInterval(() => {
      const visibleNeed = activeNeedCardRef.current
      if (!visibleNeed) return
      const decision = evaluateNeedEscalation({
        activeNeed: visibleNeed,
        cardVisible: true,
        isHidden: pausedRef.current,
        chatOpen: chatStateRef.current !== 'idle',
        higherCardBlocking: isReminderActiveRef.current,
      })
      if (!decision.canCount) return
      setEscalationElapsed((prev) => ({
        ...prev,
        [visibleNeed]: (prev[visibleNeed] || 0) + 1000,
      }))
    }, 1000)

    return () => clearInterval(tick)
  }, [])

  const handleFeed = useCallback(() => {
    setEscalationElapsed((prev) => ({ ...prev, hunger: 0 }))
    hunger.handleResolve()
  }, [hunger])

  const handleHungerSnooze = useCallback(() => {
    setEscalationElapsed((prev) => ({ ...prev, hunger: 0 }))
    hunger.handleSnooze()
  }, [hunger])

  const handleWater = useCallback(() => {
    setEscalationElapsed((prev) => ({ ...prev, thirst: 0 }))
    thirst.handleResolve()
  }, [thirst])

  const handleThirstSnooze = useCallback(() => {
    setEscalationElapsed((prev) => ({ ...prev, thirst: 0 }))
    thirst.handleSnooze()
  }, [thirst])

  const handleSleepChange = useCallback((asleep) => {
    hunger.handleSleepChange(asleep)
    thirst.handleSleepChange(asleep)
  }, [hunger, thirst])

  const activeEscalationElapsedMs = activeNeedCard ? (escalationElapsed[activeNeedCard] || 0) : 0

  return {
    hungerState: hunger.state,
    hungerLevel: hunger.level,
    showHunger,
    feedSignal: hunger.actionSignal,
    thirstState: thirst.state,
    thirstLevel: thirst.level,
    showThirst,
    waterSignal: thirst.actionSignal,
    activeNeedCard,
    activeEscalationElapsedMs,
    isAsleep,
    handleFeed,
    handleSnooze: handleHungerSnooze,
    handleWater,
    handleThirstSnooze,
    handleSleepChange,
  }
}

export function useHunger({
  settings,
  paused = false,
  isReminderActive = false,
  isAsleep = false,
}) {
  const needs = useNeeds({ settings, paused, isReminderActive, isAsleep })
  return {
    hungerState: needs.hungerState,
    hungerLevel: needs.hungerLevel,
    showHunger: needs.showHunger,
    feedSignal: needs.feedSignal,
    isAsleep: needs.isAsleep,
    handleFeed: needs.handleFeed,
    handleSnooze: needs.handleSnooze,
    handleSleepChange: needs.handleSleepChange,
  }
}
