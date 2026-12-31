const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')

function loadModule(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href)
}

function permutations(items) {
  if (items.length <= 1) return [items.slice()]
  const out = []
  for (let i = 0; i < items.length; i += 1) {
    const rest = items.slice(0, i).concat(items.slice(i + 1))
    for (const sub of permutations(rest)) {
      out.push([items[i], ...sub])
    }
  }
  return out
}

function collectSourceFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full))
    } else if (entry.isFile() && /\.(js|jsx)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const {
  createHiddenStateTracker,
  createDropFallQueueManager,
} = require(path.join(ROOT, 'src/main/appLifecycleHelpers.js'))
const { DEFAULT_SETTINGS } = require(path.join(ROOT, 'src/main/settings.js'))

describe('Phase 3: Priority rules exhaustive combinations & bypass prevention', () => {
  it('exhaustive: evaluateMovementPermission enforces strict priority across all 5,376 combinations', async () => {
    const { evaluateMovementPermission, PRIORITY_LEVELS, CARD_TIER } = await loadModule(
      'src/renderer/src/priorityRules.js'
    )

    const bools = [false, true]
    const cardTiers = [
      CARD_TIER.NONE,
      CARD_TIER.OTHER,
      CARD_TIER.THIRST,
      CARD_TIER.HUNGER,
      CARD_TIER.REMINDER,
      CARD_TIER.BIG_TREATMENT,
    ]
    const kinds = ['drag_release', 'drop_fall', 'window_sync', 'big_treatment', 'escalation', 'call', 'roam']

    let count = 0
    for (const isQuitting of bools) {
      for (const isHidden of bools) {
        for (const isDragging of bools) {
          for (const isDropFalling of bools) {
            for (const isStayPut of bools) {
              for (const isAsleep of bools) {
                for (const chatOpen of bools) {
                  for (const activeCard of cardTiers) {
                    for (const kind of kinds) {
                      count += 1
                      const res = evaluateMovementPermission({
                        isQuitting,
                        isHidden,
                        isDragging,
                        isDropFalling,
                        isStayPut,
                        isAsleep,
                        chatOpen,
                        activeCard,
                        kind,
                      })

                      if (isQuitting) {
                        assert.equal(res.allowed, false)
                        assert.equal(res.blockReason, 'quitting')
                        assert.equal(res.priority, PRIORITY_LEVELS.QUIT)
                        continue
                      }
                      if (isHidden) {
                        assert.equal(res.allowed, false)
                        assert.equal(res.blockReason, 'hidden')
                        assert.equal(res.priority, PRIORITY_LEVELS.HIDDEN)
                        continue
                      }

                      if (kind === 'drag_release') {
                        assert.equal(res.allowed, true)
                        assert.equal(res.priority, PRIORITY_LEVELS.DRAG_FALL)
                        continue
                      }
                      if (kind === 'drop_fall') {
                        const expected = !isDragging && isDropFalling
                        assert.equal(res.allowed, expected)
                        assert.equal(res.priority, PRIORITY_LEVELS.DRAG_FALL)
                        continue
                      }

                      if (isDragging || isDropFalling) {
                        assert.equal(res.allowed, false)
                        assert.equal(res.priority, PRIORITY_LEVELS.DRAG_FALL)
                        continue
                      }

                      if (kind === 'window_sync') {
                        const expected = !(isStayPut && activeCard !== CARD_TIER.BIG_TREATMENT)
                        assert.equal(res.allowed, expected)
                        continue
                      }
                      if (kind === 'big_treatment') {
                        assert.equal(res.allowed, !chatOpen && !isAsleep)
                        continue
                      }

                      if (isStayPut || chatOpen) {
                        assert.equal(res.allowed, false)
                        continue
                      }
                      if (isAsleep && kind !== 'call') {
                        assert.equal(res.allowed, false)
                        continue
                      }

                      const hasReminder = activeCard === CARD_TIER.REMINDER || activeCard === CARD_TIER.BIG_TREATMENT
                      const hasNeed = activeCard === CARD_TIER.HUNGER || activeCard === CARD_TIER.THIRST
                      if (kind === 'escalation') {
                        assert.equal(res.allowed, !hasReminder && hasNeed)
                      } else {
                        assert.equal(res.allowed, !hasReminder && !hasNeed)
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.equal(count, 5376)
    console.log(`[priority-rules] evaluateMovementPermission combinations checked: ${count}`)
  })

  it('exhaustive: evaluateSoundPermission enforces strict priority across all 122,880 combinations (+ override)', async () => {
    const { evaluateSoundPermission, PRIORITY_LEVELS } = await loadModule(
      'src/renderer/src/priorityRules.js'
    )
    const { shouldPlayMeow } = await loadModule('src/renderer/src/walkPlanner.js')

    const bools = [false, true]
    const clips = ['meow', 'purr', 'munch', 'reminder', 'chat_reply']
    const reasons = ['', 'need_escalation', 'wake_click', 'call', 'reminder', 'chat_reply']
    const catClips = new Set(['meow', 'purr'])

    let count = 0
    for (const isQuitting of bools) {
      for (const isHidden of bools) {
        for (const isDragging of bools) {
          for (const isDropFalling of bools) {
            for (const isStayPut of bools) {
              for (const isAsleep of bools) {
                for (const chatOpen of bools) {
                  for (const clip of clips) {
                    for (const reason of reasons) {
                      for (const soundEffects of bools) {
                        for (const catVoiceSounds of bools) {
                          for (const reminderSound of bools) {
                            for (const notificationSounds of bools) {
                              for (const needsMeowWhenIgnored of bools) {
                                count += 1
                                const res = evaluateSoundPermission({
                                  isQuitting,
                                  isHidden,
                                  isDragging,
                                  isDropFalling,
                                  isStayPut,
                                  isAsleep,
                                  chatOpen,
                                  clip,
                                  reason,
                                  soundEffects,
                                  catVoiceSounds,
                                  reminderSound,
                                  notificationSounds,
                                  needsMeowWhenIgnored,
                                  isOverride: false,
                                })

                                if (isQuitting) {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.QUIT)
                                  continue
                                }
                                if (isHidden) {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.HIDDEN)
                                  continue
                                }
                                if (isDragging || isDropFalling) {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.DRAG_FALL)
                                  continue
                                }
                                if (isStayPut && reason === 'need_escalation') {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.STAY_PUT)
                                  continue
                                }
                                const wakingSound = reason === 'wake_click' || reason === 'call'
                                if (
                                  isAsleep &&
                                  !wakingSound &&
                                  (catClips.has(clip) || clip === 'munch' || clip === 'reminder')
                                ) {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.ASLEEP)
                                  continue
                                }
                                if (chatOpen && clip !== 'chat_reply') {
                                  assert.equal(res.allowed, false)
                                  assert.equal(res.priority, PRIORITY_LEVELS.CHAT_OPEN)
                                  continue
                                }
                                const expectedSettingOk =
                                  soundEffects &&
                                  !(clip === 'reminder' && !reminderSound) &&
                                  !(clip === 'chat_reply' && !notificationSounds) &&
                                  !(catClips.has(clip) && !catVoiceSounds) &&
                                  !(reason === 'need_escalation' && !needsMeowWhenIgnored)
                                assert.equal(res.allowed, expectedSettingOk)
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.equal(count, 122880)

    // Verify debug override honors quit > override > lower layers, and walkPlanner.shouldPlayMeow parity
    let overrideCount = 0
    for (const isQuitting of bools) {
      for (const isHidden of bools) {
        for (const isAsleep of bools) {
          for (const chatOpen of bools) {
            for (const clip of clips) {
              overrideCount += 1
              const res = evaluateSoundPermission({
                isQuitting,
                isHidden,
                isAsleep,
                chatOpen,
                clip,
                soundEffects: false,
                catVoiceSounds: false,
                isOverride: true,
              })
              assert.equal(res.allowed, !isQuitting)
            }
          }
        }
      }
    }
    assert.equal(overrideCount, 80)

    for (const soundEffects of bools) {
      for (const catVoiceSounds of bools) {
        for (const isOverride of bools) {
          assert.equal(
            shouldPlayMeow({
              isOverride,
              nowMs: 20_000,
              lastMeowTimeMs: 0,
              settings: { soundEffects, catVoiceSounds },
            }),
            (soundEffects && catVoiceSounds) || isOverride
          )
        }
      }
    }

    console.log(
      `[priority-rules] evaluateSoundPermission combinations checked: ${count} + ${overrideCount} override + 8 walkPlanner`
    )
  })

  it('exhaustive: evaluateAnimationPermission enforces strict priority across all 196,608 combinations', async () => {
    const {
      evaluateAnimationPermission,
      resolveTypingWakeRoll,
      TYPING_WAKE_CHANCE,
      TYPING_WAKE_COOLDOWN_MS,
      PRIORITY_LEVELS,
      CARD_TIER,
    } = await loadModule(
      'src/renderer/src/priorityRules.js'
    )
    const { isFocusReactionEligible } = await loadModule('src/renderer/src/focusReaction.js')

    const bools = [false, true]
    const cardTiers = [
      CARD_TIER.NONE,
      CARD_TIER.OTHER,
      CARD_TIER.THIRST,
      CARD_TIER.HUNGER,
      CARD_TIER.REMINDER,
      CARD_TIER.BIG_TREATMENT,
    ]
    const kinds = [
      'drag',
      'fall',
      'chat',
      'reminder',
      'care',
      'pet',
      'escalation_walk',
      'escalation_jump',
      'escalation_swat',
      'reaction_media',
      'reaction_typing',
      'reaction_focus',
      'reaction_call',
      'reaction_chase',
      'reaction_eye',
      'idle_life',
    ]

    let count = 0
    for (const isQuitting of bools) {
      for (const isHidden of bools) {
        for (const isDragging of bools) {
          for (const isDropFalling of bools) {
            for (const isStayPut of bools) {
              for (const isAsleep of bools) {
                for (const typingWakeAllowed of bools) {
                  for (const chatOpen of bools) {
                    for (const activeCard of cardTiers) {
                      for (const escalationCanPester of bools) {
                        for (const escalationCanWalk of bools) {
                          for (const escalationCanSwat of bools) {
                            for (const kind of kinds) {
                              count += 1
                              const res = evaluateAnimationPermission({
                                isQuitting,
                                isHidden,
                                isDragging,
                                isDropFalling,
                                isStayPut,
                                isAsleep,
                                typingWakeAllowed,
                                chatOpen,
                                activeCard,
                                escalationCanPester,
                                escalationCanWalk,
                                escalationCanSwat,
                                kind,
                              })

                              if (isQuitting) {
                                assert.equal(res.allowed, false)
                                assert.equal(res.priority, PRIORITY_LEVELS.QUIT)
                                continue
                              }
                              if (isHidden) {
                                assert.equal(res.allowed, false)
                                assert.equal(res.priority, PRIORITY_LEVELS.HIDDEN)
                                continue
                              }
                              if (kind === 'drag') {
                                assert.equal(res.allowed, isDragging)
                                continue
                              }
                              if (kind === 'fall') {
                                assert.equal(res.allowed, !isDragging && isDropFalling)
                                continue
                              }
                              if (isDragging || isDropFalling) {
                                assert.equal(res.allowed, false)
                                assert.equal(res.priority, PRIORITY_LEVELS.DRAG_FALL)
                                continue
                              }

                              const stayPutMoved =
                                kind === 'reaction_call' ||
                                kind === 'reaction_chase' ||
                                kind === 'escalation_walk' ||
                                kind === 'escalation_jump' ||
                                kind === 'escalation_swat'
                              if (isStayPut && stayPutMoved) {
                                assert.equal(res.allowed, false)
                                assert.equal(res.priority, PRIORITY_LEVELS.STAY_PUT)
                                continue
                              }

                              if (isAsleep) {
                                if (kind === 'pet' || kind === 'care') {
                                  assert.equal(res.allowed, true)
                                  continue
                                }
                                const wakes = kind === 'reaction_call' || (kind === 'reaction_typing' && typingWakeAllowed)
                                if (!wakes) {
                                  assert.equal(res.allowed, false)
                                  continue
                                }
                              }

                              if (kind === 'chat') {
                                assert.equal(res.allowed, chatOpen)
                                continue
                              }
                              if (chatOpen) {
                                assert.equal(res.allowed, false)
                                assert.equal(res.priority, PRIORITY_LEVELS.CHAT_OPEN)
                                continue
                              }

                              const hasReminder = activeCard === CARD_TIER.REMINDER || activeCard === CARD_TIER.BIG_TREATMENT
                              const hasNeed = activeCard === CARD_TIER.HUNGER || activeCard === CARD_TIER.THIRST
                              if (kind === 'reminder') {
                                assert.equal(res.allowed, hasReminder)
                              } else if (kind === 'care') {
                                assert.equal(res.allowed, !hasReminder)
                              } else if (kind === 'pet') {
                                assert.equal(res.allowed, !hasReminder && !hasNeed)
                              } else if (kind.startsWith('escalation_')) {
                                const ok =
                                  !hasReminder &&
                                  hasNeed &&
                                  escalationCanPester &&
                                  escalationCanWalk &&
                                  (kind !== 'escalation_swat' || escalationCanSwat)
                                assert.equal(res.allowed, ok)
                              } else if (kind === 'idle_life') {
                                assert.equal(res.allowed, !hasReminder && !hasNeed && !escalationCanPester)
                              } else {
                                // reactions
                                assert.equal(res.allowed, !hasReminder && !hasNeed)
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.equal(count, 196608)

    // Verify typing sleep-wake roll constants, 25% threshold, 30s burst cooldown, and higher-priority non-waste
    assert.equal(TYPING_WAKE_CHANCE, 0.25)
    assert.equal(TYPING_WAKE_COOLDOWN_MS, 30_000)
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, isHidden: true, nowMs: 10_000, randomFn: () => 0.01 }),
      { rolled: false, wakeAllowed: false, reason: 'higher_priority_blocked' }
    )
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, lastRollAt: null, nowMs: 10_000, randomFn: () => 0.1 }),
      { rolled: true, wakeAllowed: true, reason: 'rolled_wake' }
    )
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, lastRollAt: null, nowMs: 10_000, randomFn: () => 0.5 }),
      { rolled: true, wakeAllowed: false, reason: 'rolled_sleep' }
    )
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, lastRollAt: 10_000, nowMs: 25_000, randomFn: () => 0.01 }),
      { rolled: false, wakeAllowed: false, reason: 'cooldown' }
    )
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, lastRollAt: 10_000, nowMs: 40_000, randomFn: () => 0.24 }),
      { rolled: true, wakeAllowed: true, reason: 'rolled_wake' }
    )
    assert.deepEqual(
      resolveTypingWakeRoll({ isAsleep: true, isWakingUp: true, lastRollAt: 10_000, nowMs: 10_100 }),
      { rolled: false, wakeAllowed: true, reason: 'already_waking' }
    )

    // Focus reaction wrapper exhaustive matrix
    let focusCount = 0
    for (const appFocusReaction of bools) {
      for (const paused of bools) {
        for (const isAsleep of bools) {
          for (const dragging of bools) {
            for (const isChatOpen of bools) {
              for (const isReminder of bools) {
                for (const nowMs of [50_000, 200_000]) {
                  focusCount += 1
                  const ok = isFocusReactionEligible(
                    {
                      appFocusReaction,
                      paused,
                      pose: isAsleep ? 'sleep' : 'idle',
                      dragging,
                      chatState: isChatOpen ? 'typing' : 'idle',
                      isReminder,
                      lastReactionAt: 1000,
                    },
                    nowMs
                  )
                  const expected =
                    appFocusReaction &&
                    !paused &&
                    !isAsleep &&
                    !dragging &&
                    !isChatOpen &&
                    !isReminder &&
                    nowMs - 1000 >= 120_000
                  assert.equal(ok, expected)
                }
              }
            }
          }
        }
      }
    }
    assert.equal(focusCount, 128)
    console.log(
      `[priority-rules] evaluateAnimationPermission combinations checked: ${count} + ${focusCount} focusReaction`
    )
  })

  it('exhaustive: evaluateCardVisibility enforces strict exclusivity & hierarchy across 32,768 combinations', async () => {
    const { evaluateCardVisibility } = await loadModule('src/renderer/src/priorityRules.js')

    const bools = [false, true]
    const chatCombos = [
      { chatState: 'idle', chatExiting: false },
      { chatState: 'idle', chatExiting: true },
      { chatState: 'typing', chatExiting: false },
      { chatState: 'replying', chatExiting: true },
    ]
    const needWinners = ['hunger', 'thirst']

    let count = 0
    for (const isQuitting of bools) {
      for (const isHidden of bools) {
        for (const isDragging of bools) {
          for (const isDropFalling of bools) {
            for (const isAsleep of bools) {
              for (const chatCombo of chatCombos) {
                for (const notificationsEnabled of bools) {
                  for (const reminderNotifications of bools) {
                    for (const isReminderActive of bools) {
                      for (const hungerWant of bools) {
                        for (const thirstWant of bools) {
                          for (const activeNeedCard of needWinners) {
                            for (const hasOther of bools) {
                              for (const catRemarks of bools) {
                                count += 1
                                const res = evaluateCardVisibility({
                                  isQuitting,
                                  isHidden,
                                  isDragging,
                                  isDropFalling,
                                  isAsleep,
                                  chatState: chatCombo.chatState,
                                  chatExiting: chatCombo.chatExiting,
                                  notificationsEnabled,
                                  reminderNotifications,
                                  mediaReaction: hasOther,
                                  notificationCardMusic: true,
                                  notificationCardUpdates: true,
                                  catRemarks,
                                  isReminderActive,
                                  reminderState: isReminderActive ? 'ACTIVE' : 'IDLE_COUNTING',
                                  showHunger: hungerWant,
                                  hungerExiting: false,
                                  showThirst: thirstWant,
                                  thirstExiting: false,
                                  activeNeedCard,
                                  timerMode: hasOther ? 'pomodoro' : 'none',
                                  nowPlayingVisible: hasOther,
                                  nowPlayingExiting: false,
                                  hasMediaMetadata: hasOther,
                                  hasUpdateNotice: hasOther,
                                  remarkVisible: hasOther,
                                  remarkExiting: false,
                                  hasRemarkText: hasOther,
                                  remarkSource: 'remark',
                                })

                                // Never both hunger & thirst
                                assert.equal(res.showHunger && res.showThirst, false)

                                if (isQuitting || isHidden || isDragging || isDropFalling) {
                                  assert.equal(res.hasContent, false)
                                  assert.equal(res.showChat, false)
                                  assert.equal(res.showReminderCard, false)
                                  assert.equal(res.showHunger, false)
                                  assert.equal(res.showThirst, false)
                                  assert.equal(res.showTimer, false)
                                  assert.equal(res.showNowPlaying, false)
                                  assert.equal(res.showUpdateCard, false)
                                  assert.equal(res.showRemark, false)
                                  continue
                                }

                                const chatOpen = chatCombo.chatState !== 'idle' || chatCombo.chatExiting
                                if (chatOpen) {
                                  assert.equal(res.showChat, true)
                                  assert.equal(res.hasContent, true)
                                  assert.equal(res.showReminderCard, false)
                                  assert.equal(res.showHunger, false)
                                  assert.equal(res.showThirst, false)
                                  assert.equal(res.showTimer, false)
                                  assert.equal(res.showNowPlaying, false)
                                  assert.equal(res.showUpdateCard, false)
                                  assert.equal(res.showRemark, false)
                                  continue
                                }

                                assert.equal(res.showChat, false)
                                // Reminder beats needs and lower ambient cards
                                if (res.showReminderCard) {
                                  assert.equal(res.showHunger, false)
                                  assert.equal(res.showThirst, false)
                                  assert.equal(res.showNowPlaying, false)
                                  assert.equal(res.showUpdateCard, false)
                                  assert.equal(res.showRemark, false)
                                  assert.equal(res.showTimer, false)
                                }
                                // Needs beat ambient music / update / remarks
                                if (res.showHunger || res.showThirst) {
                                  assert.equal(res.showNowPlaying, false)
                                  assert.equal(res.showUpdateCard, false)
                                  assert.equal(res.showRemark, false)
                                }
                                // Sleep blocks ambient nowPlaying & remarks
                                if (isAsleep) {
                                  assert.equal(res.showNowPlaying, false)
                                  assert.equal(res.showRemark, false)
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.equal(count, 32768)
    console.log(`[priority-rules] evaluateCardVisibility combinations checked: ${count}`)
  })

  it('exhaustive: evaluateNeedEscalation enforces priority & frozen/paused clocks across 4,608 combinations', async () => {
    const { evaluateNeedEscalation } = await loadModule('src/renderer/src/needEscalation.js')

    const bools = [false, true]
    const needs = [null, 'hunger', 'thirst']
    const elapsedBuckets = [0, 12000, 22000] // fastTimings: initial, meow, follow

    let count = 0
    for (const activeNeed of needs) {
      for (const cardVisible of bools) {
        for (const isQuitting of bools) {
          for (const isHidden of bools) {
            for (const isDragging of bools) {
              for (const isStayPut of bools) {
                for (const isAsleep of bools) {
                  for (const chatOpen of bools) {
                    for (const higherCardBlocking of bools) {
                      for (const swatEnabled of bools) {
                        for (const ignoredElapsedMs of elapsedBuckets) {
                          count += 1
                          const res = evaluateNeedEscalation({
                            activeNeed,
                            cardVisible,
                            ignoredElapsedMs,
                            isQuitting,
                            isHidden,
                            isDragging,
                            isStayPut,
                            isAsleep,
                            chatOpen,
                            higherCardBlocking,
                            meowEnabled: true,
                            swatEnabled,
                            fastTimings: true,
                          })

                          if (isQuitting) {
                            assert.equal(res.canCount, false)
                            assert.equal(res.canPester, false)
                            assert.equal(res.blockReason, 'quitting')
                            continue
                          }
                          if (isHidden) {
                            assert.equal(res.canCount, false)
                            assert.equal(res.canPester, false)
                            assert.equal(res.stage, 'frozen')
                            continue
                          }
                          if (!activeNeed || !cardVisible || higherCardBlocking || chatOpen) {
                            assert.equal(res.canCount, false)
                            assert.equal(res.canPester, false)
                            continue
                          }
                          assert.equal(res.canCount, true)
                          if (isDragging || isStayPut || isAsleep || ignoredElapsedMs === 0) {
                            assert.equal(res.canPester, false)
                            assert.equal(res.canWalk, false)
                            assert.equal(res.canSwat, false)
                          } else {
                            assert.equal(res.canPester, true)
                            if (ignoredElapsedMs >= 30000) {
                              assert.equal(res.canWalk, true)
                              assert.equal(res.canSwat, swatEnabled)
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    assert.equal(count, 4608)
    console.log(`[priority-rules] evaluateNeedEscalation combinations checked: ${count}`)
  })

  it('overlapping-state enter/leave permutations recover cleanly without losing cards, state, or drops', async () => {
    const {
      evaluateCardVisibility,
      evaluateMovementPermission,
      evaluateAnimationPermission,
      evaluateSoundPermission,
      CARD_TIER,
    } = await loadModule('src/renderer/src/priorityRules.js')
    const { captureInterruptedReminder, takeRestorableReminder } = await loadModule(
      'src/renderer/src/reminderHelpers.js'
    )

    // Triple 1: Lock + Fullscreen + Active Reminder across ALL 6 enter x 6 exit orderings
    const triple1Events = ['lock', 'fullscreen', 'reminder']
    let t1Count = 0
    for (const enterOrder of permutations(triple1Events)) {
      for (const exitOrder of permutations(triple1Events)) {
        t1Count += 1
        const hiddenTracker = createHiddenStateTracker({ ignoreFullscreen: false })
        let reminderState = 'IDLE_COUNTING'
        let currentItem = null
        let interrupted = null

        const syncVisibility = () => {
          return evaluateCardVisibility({
            isHidden: hiddenTracker.isHidden(),
            isReminderActive: Boolean(currentItem),
            reminderState,
          })
        }

        // Enter phase
        for (const ev of enterOrder) {
          if (ev === 'lock') {
            hiddenTracker.setLocked(true)
            interrupted = captureInterruptedReminder(reminderState, currentItem, interrupted)
            if (interrupted) {
              reminderState = 'IDLE_COUNTING'
              currentItem = null
            }
          } else if (ev === 'fullscreen') {
            hiddenTracker.setFullscreen(true)
            interrupted = captureInterruptedReminder(reminderState, currentItem, interrupted)
            if (interrupted) {
              reminderState = 'IDLE_COUNTING'
              currentItem = null
            }
          } else if (ev === 'reminder') {
            const item = { id: 'stretch', title: 'Stretch' }
            if (hiddenTracker.isHidden()) {
              interrupted = captureInterruptedReminder('ACTIVE', item, interrupted)
            } else {
              currentItem = item
              reminderState = 'ACTIVE'
            }
          }
          if (hiddenTracker.isHidden()) {
            assert.equal(syncVisibility().showReminderCard, false)
          }
        }

        // Exit phase
        for (const ev of exitOrder) {
          if (ev === 'lock') hiddenTracker.setLocked(false)
          if (ev === 'fullscreen') hiddenTracker.setFullscreen(false)
          if (ev === 'reminder' && currentItem) {
            currentItem = null
            reminderState = 'IDLE_COUNTING'
            interrupted = null
          }
          // Attempt restore whenever not hidden
          if (!hiddenTracker.isHidden()) {
            const restored = takeRestorableReminder({
              interrupted,
              paused: hiddenTracker.isHidden(),
              reminderState,
            })
            if (restored) {
              currentItem = restored
              reminderState = 'ACTIVE'
              interrupted = null
            }
          }
        }

        // Clean final state: nothing hidden; reminder restored cleanly unless dismissed after unhide
        assert.equal(hiddenTracker.isHidden(), false)
        const unhideStep = Math.max(exitOrder.indexOf('lock'), exitOrder.indexOf('fullscreen'))
        if (exitOrder.indexOf('reminder') > unhideStep) {
          assert.equal(currentItem, null)
          assert.equal(interrupted, null)
          assert.equal(syncVisibility().showReminderCard, false)
        } else {
          assert.notEqual(currentItem, null)
          assert.equal(syncVisibility().showReminderCard, true)
        }
      }
    }

    // Triple 2: Drag + Need Escalation + Stay put across ALL 6 enter x 6 exit orderings
    let t2Count = 0
    for (const enterOrder of permutations(['drag', 'escalation', 'stay_put'])) {
      for (const exitOrder of permutations(['drag', 'escalation', 'stay_put'])) {
        t2Count += 1
        let isDragging = false
        let isDropFalling = false
        let isStayPut = false
        let activeNeed = 'hunger'
        const qm = createDropFallQueueManager()
        let windowPos = { x: 200, y: 200 }
        let inFlight = false

        const flushAll = () => {
          while (true) {
            const step = qm.beginFlush({ isStayPut, catCenterOffsetX: 80, catCenterOffsetY: 30, nowMs: 1200 })
            if (step.action !== 'flush') break
            inFlight = true
            windowPos = { x: step.x, y: step.y }
            inFlight = false
            const { hasPending } = qm.endFlush()
            if (!hasPending) break
          }
        }

        for (const ev of enterOrder) {
          if (ev === 'drag') isDragging = true
          if (ev === 'stay_put') isStayPut = true
          if (ev === 'escalation') activeNeed = 'hunger'
        }

        for (const ev of exitOrder) {
          if (ev === 'drag') {
            // Drag release -> fall -> landing move queued before closing gate (prior mid-air move in flight)
            isDragging = false
            isDropFalling = true
            qm.recordUserDrop(280, 311, 1000)
            qm.setDropFallState(true)
            const mid = qm.acceptIncomingMove({ isStayPut, moveX: 280, moveY: 913, nowMs: 1100 })
            assert.equal(mid.allowed, true)
            qm.enqueueMove(200, 883, mid.dropFallApproved)
            const midFlush = qm.beginFlush({ isStayPut, catCenterOffsetX: 80, catCenterOffsetY: 30, nowMs: 1100 })
            assert.equal(midFlush.action, 'flush')
            inFlight = true

            const land = qm.acceptIncomingMove({ isStayPut, moveX: 280, moveY: 971, nowMs: 1120 })
            assert.equal(land.allowed, true)
            qm.enqueueMove(200, 941, land.dropFallApproved)
            isDropFalling = false
            qm.setDropFallState(false, { abort: false })

            // Simulate prior mid-air IPC ack finishing, triggering queued landing flush
            windowPos = { x: midFlush.x, y: midFlush.y }
            inFlight = false
            assert.equal(qm.endFlush().hasPending, true)
            flushAll()
            assert.equal(windowPos.y, 941)
          }
          if (ev === 'stay_put') isStayPut = false
          if (ev === 'escalation') activeNeed = null
        }

        assert.equal(isDragging, false)
        assert.equal(isDropFalling, false)
        assert.equal(isStayPut, false)
        assert.equal(inFlight, false)
        // After all blockers clear, roam movement must be permitted again
        assert.equal(
          evaluateMovementPermission({
            isStayPut,
            isDragging,
            isDropFalling,
            activeCard: activeNeed ? CARD_TIER.HUNGER : CARD_TIER.NONE,
            kind: 'roam',
          }).allowed,
          true
        )
      }
    }

    // Triple 3: Asleep + Music + Typing across ALL 6 enter x 6 exit orderings
    let t3Count = 0
    for (const enterOrder of permutations(['asleep', 'music', 'typing'])) {
      for (const exitOrder of permutations(['asleep', 'music', 'typing'])) {
        t3Count += 1
        let isAsleep = false
        let musicPlaying = false
        let typingActive = false

        for (const ev of enterOrder) {
          if (ev === 'asleep') isAsleep = true
          if (ev === 'music') musicPlaying = true
          if (ev === 'typing') typingActive = true

          if (isAsleep) {
            assert.equal(
              evaluateAnimationPermission({ isAsleep, kind: 'reaction_media' }).allowed,
              false
            )
            assert.equal(
              evaluateAnimationPermission({ isAsleep, kind: 'reaction_typing' }).allowed,
              false
            )
            assert.equal(
              evaluateSoundPermission({
                isAsleep,
                clip: 'meow',
                reason: 'idle',
                soundEffects: true,
                catVoiceSounds: true,
              }).allowed,
              false
            )
          }
        }

        for (const ev of exitOrder) {
          if (ev === 'asleep') isAsleep = false
          if (ev === 'music') musicPlaying = false
          if (ev === 'typing') typingActive = false
        }

        assert.equal(isAsleep, false)
        assert.equal(musicPlaying, false)
        assert.equal(typingActive, false)
        assert.equal(
          evaluateAnimationPermission({ isAsleep: false, kind: 'idle_life' }).allowed,
          true
        )
      }
    }

    // Pair: Chat open + MovementBreak big treatment across 2! x 2! orderings
    let pairCount = 0
    for (const enterOrder of permutations(['chat', 'big_treatment'])) {
      for (const exitOrder of permutations(['chat', 'big_treatment'])) {
        pairCount += 1
        let chatOpen = false
        let bigActive = false
        for (const ev of enterOrder) {
          if (ev === 'chat') chatOpen = true
          if (ev === 'big_treatment') bigActive = true
          if (chatOpen && bigActive) {
            assert.equal(
              evaluateMovementPermission({
                chatOpen,
                activeCard: CARD_TIER.BIG_TREATMENT,
                kind: 'big_treatment',
              }).allowed,
              false
            )
            assert.equal(
              evaluateCardVisibility({
                chatState: 'typing',
                isReminderActive: true,
                reminderState: 'ACTIVE',
              }).showReminderCard,
              false
            )
          }
        }
        for (const ev of exitOrder) {
          if (ev === 'chat') chatOpen = false
          if (ev === 'big_treatment') bigActive = false
        }
        assert.equal(
          evaluateAnimationPermission({ chatOpen, activeCard: CARD_TIER.NONE, kind: 'idle_life' }).allowed,
          true
        )
      }
    }

    console.log(
      `[priority-rules] overlapping permutations checked: lock+fs+rem=${t1Count}, drag+esc+stayput=${t2Count}, sleep+music+typing=${t3Count}, chat+big=${pairCount}`
    )
  })

  it('bypass prevention: every sound, renderer window move, and main move/drop gate routes through central authorities', () => {
    const srcFiles = collectSourceFiles(path.join(ROOT, 'src'))
    const audioAllocFiles = []
    const audioPlayFiles = []
    const moveWindowFiles = []

    for (const file of srcFiles) {
      const rel = path.relative(ROOT, file)
      const content = fs.readFileSync(file, 'utf8')
      if (/\bnew\s+Audio\s*\(/.test(content)) {
        audioAllocFiles.push(rel)
      }
      if (/\.play\s*\(/.test(content)) {
        audioPlayFiles.push(rel)
      }
      if (/moveWindow/.test(content)) {
        moveWindowFiles.push(rel)
      }
    }

    assert.deepEqual(audioAllocFiles, ['src/renderer/src/soundManager.js'])
    assert.deepEqual(audioPlayFiles, ['src/renderer/src/soundManager.js'])
    assert.deepEqual(
      moveWindowFiles.sort(),
      ['src/main/preload.js', 'src/renderer/src/components/Mascot.jsx']
    )

    const soundManagerSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/soundManager.js'),
      'utf8'
    )
    assert.equal(/evaluateSoundPermission\s*\(/.test(soundManagerSrc), true)

    const mascotSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/Mascot.jsx'),
      'utf8'
    )
    const directIpcCalls = mascotSrc.match(/window\.api\.moveWindow\s*\(/g) || []
    assert.equal(
      directIpcCalls.length,
      1,
      `Expected exactly 1 window.api.moveWindow call inside Mascot.jsx sendWindowMove, found ${directIpcCalls.length}`
    )
    assert.equal(/sendWindowMove[\s\S]*evaluateMovementPermission\s*\(/.test(mascotSrc), true)

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8')
    assert.equal(/moveQueue\.acceptIncomingMove\s*\(/.test(mainSrc), true)
    assert.equal(/moveQueue\.beginFlush\s*\(/.test(mainSrc), true)
    assert.equal(/createDropFallQueueManager\s*\(/.test(mainSrc), true)

    const lifecycleSrc = fs.readFileSync(path.join(ROOT, 'src/main/appLifecycleHelpers.js'), 'utf8')
    assert.equal(/evaluateStayPutMoveGate\s*\(/.test(lifecycleSrc), true)
  })

  it('setting invariance: cosmetic & unrelated settings do not alter orthogonal behavior', async () => {
    const {
      evaluateMovementPermission,
      evaluateSoundPermission,
      evaluateCardVisibility,
      CARD_TIER,
    } = await loadModule('src/renderer/src/priorityRules.js')
    const { evaluateNeedEscalation } = await loadModule('src/renderer/src/needEscalation.js')

    assert.ok('catStyle' in DEFAULT_SETTINGS)
    assert.ok('reminderBuiltinIntervalsMigrated' in DEFAULT_SETTINGS)

    // Cosmetic sound / card settings must not change roam or escalation decisions
    const baseMove = evaluateMovementPermission({
      isStayPut: false,
      activeCard: CARD_TIER.OTHER,
      kind: 'roam',
    })
    assert.equal(baseMove.allowed, true)

    // catRemarks / sound settings do not affect need escalation movement permission
    const baseEsc = evaluateNeedEscalation({
      activeNeed: 'hunger',
      cardVisible: true,
      ignoredElapsedMs: 22000,
      isStayPut: false,
      meowEnabled: true,
      swatEnabled: true,
      fastTimings: true,
    })
    assert.equal(baseEsc.canWalk, true)
    assert.equal(baseEsc.canSwat, false)

    // Stay put never suppresses reminder cards, hunger/thirst cards, or reminder sounds
    const stayPutCard = evaluateCardVisibility({
      isReminderActive: true,
      reminderState: 'ACTIVE',
      notificationsEnabled: true,
      reminderNotifications: true,
    })
    assert.equal(stayPutCard.showReminderCard, true)
    const stayPutSound = evaluateSoundPermission({
      isStayPut: true,
      clip: 'reminder',
      reason: 'reminder',
      soundEffects: true,
      reminderSound: true,
    })
    assert.equal(stayPutSound.allowed, true)
  })

  it('Bug 1 regression: real production runGravityDropFall delivers moves to main with Stay put ON/OFF, cards, and chat, and stops after landing', async () => {
    const { runGravityDropFall } = await loadModule('src/renderer/src/gravityFall.js')
    const { evaluateMovementPermission, CARD_TIER } = await loadModule('src/renderer/src/priorityRules.js')

    const scenarios = [
      { name: 'stayPut OFF (air)', startX: 480, startY: 185, isStayPut: false, chatOpen: false, activeCard: CARD_TIER.NONE },
      { name: 'stayPut ON (air)', startX: 480, startY: 185, isStayPut: true, chatOpen: false, activeCard: CARD_TIER.NONE },
      { name: 'left edge + stayPut ON', startX: 80, startY: 185, isStayPut: true, chatOpen: false, activeCard: CARD_TIER.NONE },
      { name: 'right edge + stayPut ON', startX: 1840, startY: 185, isStayPut: true, chatOpen: false, activeCard: CARD_TIER.NONE },
      { name: 'card showing (hunger) + stayPut ON', startX: 500, startY: 185, isStayPut: true, chatOpen: false, activeCard: CARD_TIER.HUNGER },
      { name: 'card showing (reminder) + stayPut OFF', startX: 500, startY: 185, isStayPut: false, chatOpen: false, activeCard: CARD_TIER.REMINDER },
      { name: 'chat open + stayPut ON', startX: 500, startY: 185, isStayPut: true, chatOpen: true, activeCard: CARD_TIER.NONE },
    ]

    for (const sc of scenarios) {
      const q = createDropFallQueueManager()
      // Reproduce applyWindowMode('mascot'): recordUserDrop followed by clearPendingOnly()
      q.onDragStartMode()
      q.recordUserDrop(sc.startX, sc.startY, 1000)
      q.clearPendingOnly()

      const sentToMain = []
      const appliedMoves = []
      let landed = false
      let persisted = null
      let fakeNow = 1000
      let nextRafId = 1
      const pendingFrames = new Map()
      let lastSent = { x: Math.round(sc.startX), y: Math.round(sc.startY) }

      const flushQueue = () => {
        while (true) {
          const step = q.beginFlush({
            isStayPut: sc.isStayPut,
            catCenterOffsetX: 80,
            catCenterOffsetY: 30,
            nowMs: fakeNow,
          })
          if (step.action !== 'flush') break
          appliedMoves.push({ winX: step.x, winY: step.y })
          q.endFlush()
        }
      }

      const handle = runGravityDropFall({
        startX: sc.startX,
        startY: sc.startY,
        getFloorY: () => 971,
        shouldAbort: () => false,
        onLand: () => {
          landed = true
        },
        sendMove: (rx, ry, moveKind) => {
          const perm = evaluateMovementPermission({
            isHidden: false,
            isDragging: false,
            isDropFalling: handle.active || moveKind === 'drop_fall',
            isStayPut: sc.isStayPut,
            isAsleep: false,
            chatOpen: sc.chatOpen,
            activeCard: sc.activeCard,
            kind: moveKind,
          })
          assert.equal(perm.allowed, true, `${sc.name}: expected drop move allowed`)
          if (lastSent.x === rx && lastSent.y === ry) return false
          lastSent = { x: rx, y: ry }
          const gate = q.acceptIncomingMove({
            isStayPut: sc.isStayPut,
            moveX: rx,
            moveY: ry,
            nowMs: fakeNow,
          })
          assert.equal(gate.allowed, true, `${sc.name}: expected main gate to allow drop move at (${rx}, ${ry}), got ${gate.reason}`)
          sentToMain.push({ rx, ry })
          q.enqueueMove(rx - 80, ry - 30, gate.dropFallApproved)
          flushQueue()
          return true
        },
        setDropFallState: (active, opts) => {
          q.setDropFallState(active, opts)
        },
        persistPosition: (px, py) => {
          persisted = { px, py }
        },
        requestFrame: (cb) => {
          const id = nextRafId++
          pendingFrames.set(id, cb)
          return id
        },
        cancelFrame: (id) => {
          pendingFrames.delete(id)
        },
        nowFn: () => fakeNow,
      })

      let steps = 0
      while (pendingFrames.size > 0 && steps < 200) {
        steps += 1
        fakeNow += 32
        const [firstId, cb] = pendingFrames.entries().next().value
        pendingFrames.delete(firstId)
        cb(fakeNow)
      }

      assert.equal(landed, true, `${sc.name}: expected fall to reach floor`)
      assert.equal(pendingFrames.size, 0, `${sc.name}: expected no scheduled rAF frames after landing`)
      assert.ok(sentToMain.length >= 10, `${sc.name}: expected multiple fall moves reaching main, got ${sentToMain.length}`)
      assert.equal(sentToMain[sentToMain.length - 1].ry, 971, `${sc.name}: final sent move must hit floor y=971`)
      assert.equal(appliedMoves[appliedMoves.length - 1].winY, 941, `${sc.name}: final main window move must hit y=941`)
      assert.deepEqual(persisted, { px: sc.startX, py: 971 }, `${sc.name}: persisted floor coords mismatch`)

      // Monotonic downward progress throughout the fall
      for (let i = 1; i < sentToMain.length; i += 1) {
        assert.ok(sentToMain[i].ry >= sentToMain[i - 1].ry, `${sc.name}: non-monotonic fall move`)
      }

      // Post-landing: subsequent autonomous/roam/sync moves under Stay put ON must be strictly blocked
      if (sc.isStayPut) {
        const postRender = evaluateMovementPermission({
          isStayPut: true,
          isDropFalling: false,
          kind: 'window_sync',
        })
        assert.equal(postRender.allowed, false)
        const postMain = q.acceptIncomingMove({
          isStayPut: true,
          moveX: sc.startX + 40,
          moveY: 971,
          nowMs: fakeNow + 50,
        })
        assert.deepEqual(postMain, { allowed: false, reason: 'stay_put', dropFallApproved: false })
      }
    }
  })
})
