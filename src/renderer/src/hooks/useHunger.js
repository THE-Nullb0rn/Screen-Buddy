// Needs hook: shared timer, snooze, due-order exclusivity, and ignored-escalation clock
// for Hunger and Thirst.

import { useState, useEffect, useRef, useCallback } from 'react'
import {
  getNeedDurationRangeSec,
  getNeedEscalationThresholds,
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

  const handleGiveUp = useCallback((returnSec) => {
    stateRef.current = 'IDLE'
    setState('IDLE')
    const fallbackSec = Math.max(1, Math.round(getNeedEscalationThresholds(fastTimingsRef.current).returnMs / 1000))
    const nextSec = Number.isFinite(returnSec) && returnSec > 0 ? Math.round(returnSec) : fallbackSec
    setTotalDuration(nextSec)
    setRemainingSeconds(nextSec)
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
    handleGiveUp,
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
  onNeedIgnored = null,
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

  const [inCardGap, setInCardGap] = useState(false)
  const cardGapTimerRef = useRef(null)
  const prevActiveNeedCardRef = useRef(null)

  const cardsEnabled = settings?.notificationsEnabled !== false
  const hungerReady = Boolean(cardsEnabled && hungerEnabled && hungerNotify && hunger.state === 'ACTIVE')
  const thirstReady = Boolean(cardsEnabled && thirstEnabled && thirstNotify && thirst.state === 'ACTIVE')

  const activeNeedCard = selectActiveNeedCard({
    isReminderActive,
    paused,
    inCardGap,
    hungerReady,
    thirstReady,
    dueOrder,
  })

  const showHunger = activeNeedCard === 'hunger'
  const showThirst = activeNeedCard === 'thirst'

  const [escalationElapsed, setEscalationElapsed] = useState({ hunger: 0, thirst: 0 })
  const escalationElapsedRef = useRef({ hunger: 0, thirst: 0 })
  const givenUpCardRef = useRef({ hunger: false, thirst: false })
  const ignoredCountRef = useRef({ hunger: 0, thirst: 0 })

  const activeNeedCardRef = useRef(activeNeedCard)
  activeNeedCardRef.current = activeNeedCard
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const isAsleepRef = useRef(isAsleep)
  isAsleepRef.current = isAsleep
  const chatStateRef = useRef(chatState)
  chatStateRef.current = chatState
  const isReminderActiveRef = useRef(isReminderActive)
  isReminderActiveRef.current = isReminderActive
  const fastTimingsRef = useRef(fastTimings)
  fastTimingsRef.current = fastTimings
  const onNeedIgnoredRef = useRef(onNeedIgnored)
  onNeedIgnoredRef.current = onNeedIgnored
  const hungerGiveUpRef = useRef(hunger.handleGiveUp)
  hungerGiveUpRef.current = hunger.handleGiveUp
  const thirstGiveUpRef = useRef(thirst.handleGiveUp)
  thirstGiveUpRef.current = thirst.handleGiveUp

  const startNextCardGap = useCallback((kind, reason) => {
    const gapMs = getNeedEscalationThresholds(fastTimingsRef.current).nextCardGapMs
    const gapSec = Math.max(1, Math.round(gapMs / 1000))
    if (cardGapTimerRef.current) {
      clearTimeout(cardGapTimerRef.current)
      cardGapTimerRef.current = null
    }
    setInCardGap(true)
    console.log(`[needs] card_closed kind=${kind} reason=${reason} next_card_gap_s=${gapSec}`)
    cardGapTimerRef.current = setTimeout(() => {
      cardGapTimerRef.current = null
      setInCardGap(false)
      console.log(`[needs] card_gap_end after_s=${gapSec}`)
    }, gapMs)
  }, [])

  useEffect(() => {
    return () => {
      if (cardGapTimerRef.current) {
        clearTimeout(cardGapTimerRef.current)
        cardGapTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const prev = prevActiveNeedCardRef.current
    if (prev !== activeNeedCard) {
      prevActiveNeedCardRef.current = activeNeedCard
      if (activeNeedCard) {
        console.log(`[needs] card_shown kind=${activeNeedCard}`)
      }
    }
  }, [activeNeedCard])

  // Reset per-need escalation elapsed time whenever a need returns to IDLE
  useEffect(() => {
    if (hunger.state !== 'ACTIVE') {
      escalationElapsedRef.current.hunger = 0
      givenUpCardRef.current.hunger = false
      setEscalationElapsed((prev) => (prev.hunger === 0 ? prev : { ...prev, hunger: 0 }))
    }
  }, [hunger.state])

  useEffect(() => {
    if (thirst.state !== 'ACTIVE') {
      escalationElapsedRef.current.thirst = 0
      givenUpCardRef.current.thirst = false
      setEscalationElapsed((prev) => (prev.thirst === 0 ? prev : { ...prev, thirst: 0 }))
    }
  }, [thirst.state])

  // Increment ignored time only while that card is visibly displayed and unblocked (not paused, locked, fullscreen hidden, or asleep)
  useEffect(() => {
    const tick = setInterval(() => {
      const visibleNeed = activeNeedCardRef.current
      if (!visibleNeed || givenUpCardRef.current[visibleNeed]) return
      const decision = evaluateNeedEscalation({
        activeNeed: visibleNeed,
        cardVisible: true,
        isHidden: pausedRef.current,
        isAsleep: isAsleepRef.current,
        chatOpen: chatStateRef.current !== 'idle',
        higherCardBlocking: isReminderActiveRef.current,
        fastTimings: fastTimingsRef.current,
      })
      if (!decision.canCount || isAsleepRef.current) return
      const thresholds = getNeedEscalationThresholds(fastTimingsRef.current)
      const nextMs = (escalationElapsedRef.current[visibleNeed] || 0) + 1000
      if (nextMs >= thresholds.giveUpMs) {
        // Keep state updaters pure (StrictMode double-invokes them); guard give-up once per shown card.
        givenUpCardRef.current[visibleNeed] = true
        escalationElapsedRef.current[visibleNeed] = 0
        const nextCount = (ignoredCountRef.current[visibleNeed] || 0) + 1
        ignoredCountRef.current[visibleNeed] = nextCount
        const reaction = nextCount >= 2 ? 'annoyed' : 'sad'
        const returnSec = Math.max(1, Math.round(thresholds.returnMs / 1000))
        setEscalationElapsed((prev) => (prev[visibleNeed] === 0 ? prev : { ...prev, [visibleNeed]: 0 }))
        startNextCardGap(visibleNeed, 'given_up')
        if (visibleNeed === 'hunger') {
          hungerGiveUpRef.current?.(returnSec)
        } else {
          thirstGiveUpRef.current?.(returnSec)
        }
        console.log(`[needs] given_up kind=${visibleNeed} ignore_count=${nextCount} reaction=${reaction} return_in_s=${returnSec}`)
        onNeedIgnoredRef.current?.({ kind: visibleNeed, count: nextCount, reaction, returnSec })
        return
      }
      escalationElapsedRef.current[visibleNeed] = nextMs
      setEscalationElapsed((prev) => ({ ...prev, [visibleNeed]: nextMs }))
    }, 1000)

    return () => clearInterval(tick)
  }, [startNextCardGap])

  const handleFeed = useCallback(() => {
    ignoredCountRef.current.hunger = 0
    escalationElapsedRef.current.hunger = 0
    givenUpCardRef.current.hunger = false
    setEscalationElapsed((prev) => ({ ...prev, hunger: 0 }))
    startNextCardGap('hunger', 'fed')
    hunger.handleResolve()
  }, [hunger, startNextCardGap])

  const handleHungerSnooze = useCallback(() => {
    escalationElapsedRef.current.hunger = 0
    givenUpCardRef.current.hunger = false
    setEscalationElapsed((prev) => ({ ...prev, hunger: 0 }))
    startNextCardGap('hunger', 'snooze')
    hunger.handleSnooze()
  }, [hunger, startNextCardGap])

  const handleWater = useCallback(() => {
    ignoredCountRef.current.thirst = 0
    escalationElapsedRef.current.thirst = 0
    givenUpCardRef.current.thirst = false
    setEscalationElapsed((prev) => ({ ...prev, thirst: 0 }))
    startNextCardGap('thirst', 'watered')
    thirst.handleResolve()
  }, [thirst, startNextCardGap])

  const handleThirstSnooze = useCallback(() => {
    escalationElapsedRef.current.thirst = 0
    givenUpCardRef.current.thirst = false
    setEscalationElapsed((prev) => ({ ...prev, thirst: 0 }))
    startNextCardGap('thirst', 'snooze')
    thirst.handleSnooze()
  }, [thirst, startNextCardGap])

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
    ignoredCounts: ignoredCountRef.current,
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
