import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Droplet, Eye, Footprints, Timer, Briefcase, Utensils, Music, AlertCircle, Bell, Clock, Sparkles, Copy, Check, Camera, FileText, X } from 'lucide-react'
import NotificationBubble from './components/NotificationBubble'
import './styles/theme.css'

const ChatMarkdown = React.lazy(() => import('./components/ChatMarkdown'))
import './components/NotificationBubble.css'
import './components/BubbleCards.css'

const REMINDER_MESSAGES = {
  water: { title: 'Water Break', text: 'Time to hydrate!', icon: '💧' },
  eyeRest: { title: 'Eye Rest', text: 'Rest your eyes — look at something 20ft away', icon: '👀' },
  movementBreak: { title: 'Movement Break', text: 'Time to get up and move!!', icon: '🤸' },
  pomodoroWorkEnd: { title: 'Pomodoro Done!', text: 'Pomodoro complete — take a 5 min break!', icon: '🍅' },
  pomodoroBreakEnd: { title: "Break's Over", text: "Break's over — back to work!", icon: '💼' },
}

function getReminderIcon(typeOrIcon, fallback) {
  switch (typeOrIcon) {
    case 'Droplet':
    case 'water':
      return <Droplet size={18} />
    case 'Eye':
    case 'eyeRest':
      return <Eye size={18} />
    case 'Footprints':
    case 'movementBreak':
      return <Footprints size={18} />
    case 'Bell':
      return <Bell size={18} />
    case 'Clock':
      return <Clock size={18} />
    case 'Sparkles':
      return <Sparkles size={18} />
    case 'Timer':
    case 'pomodoroWorkEnd':
      return <Timer size={18} />
    case 'pomodoroBreakEnd':
      return <Briefcase size={18} />
    default:
      return fallback || <Bell size={18} />
  }
}

export default function BubbleApp() {
  const [activeNotification, setActiveNotification] = useState(null)
  const [cardState, setCardState] = useState(null)
  const [settings, setSettings] = useState(null)

  useEffect(() => {
    window.api.getSettings?.().then((s) => setSettings(s))
    window.api.bubble?.getInitialState?.().then((init) => {
      if (init?.cardState) {
        setCardState(init.cardState)
      }
      if (init?.notification) {
        lastReportedSize.current = { w: 0, h: 0 }
        setActiveNotification(init.notification)
      }
    }).catch(() => {})
    const offSettings = window.api.on?.('settings:updated', (s) => setSettings(s))
    const offNotifShow = window.api.on('notification:show', (notif) => {
      lastReportedSize.current = { w: 0, h: 0 }
      setActiveNotification(notif)
    })
    const offNotifClose = window.api.on('notification:close', (id) => {
      setActiveNotification((prev) => (prev && prev.id === id ? null : prev))
    })
    const offCardState = window.api.on('bubble:card-state', (state) => {
      setCardState(state)
    })
    const offFocusInput = window.api.on('chat:focus-input', () => {
      const el = chatInputRef.current
      if (el) {
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      }
    })
    return () => {
      offSettings?.()
      offNotifShow()
      offNotifClose()
      offCardState()
      offFocusInput()
    }
  }, [])

  const handleNotificationDismiss = useCallback((id, reason) => {
    setActiveNotification(prev => {
      if (prev && prev.id === id) {
        window.api.notifications.dismiss(id, reason)
        return null
      }
      return prev
    })
  }, [])

  const handleNotificationAction = useCallback((id, actionKey) => {
    window.api.notifications.action(id, actionKey)
    handleNotificationDismiss(id, 2)
  }, [handleNotificationDismiss])

  const handleReminderDismiss = useCallback(() => {
    window.api.bubble.action('reminder:dismiss')
  }, [])

  const handleReminderSnooze = useCallback(() => {
    window.api.bubble.action('reminder:snooze')
  }, [])

  const handleNowPlayingDismiss = useCallback(() => {
    window.api.bubble.action('now-playing:dismiss')
  }, [])

  
  const [inputText, setInputText] = useState('')
  const [followUpText, setFollowUpText] = useState('')
  const [isFollowUpFocused, setIsFollowUpFocused] = useState(false)
  const [attachmentPreview, setAttachmentPreview] = useState(null)
  const attachmentPreviewRef = useRef(null)
  attachmentPreviewRef.current = attachmentPreview
  const [isCapturingAttachment, setIsCapturingAttachment] = useState(false)
  const [captureError, setCaptureError] = useState(null)
  const [copyStatus, setCopyStatus] = useState(null)
  const copyStatusTimerRef = useRef(null)
  const chatInputRef = useRef(null)
  const followUpInputRef = useRef(null)
  const lastActivityReportRef = useRef(0)

  const adjustTextareaHeight = useCallback(() => {
    const el = chatInputRef.current
    if (!el) return
    el.style.height = 'auto'
    const borderOffset = el.offsetHeight - el.clientHeight
    el.style.height = `${el.scrollHeight + borderOffset}px`
  }, [])

  const adjustFollowUpHeight = useCallback(() => {
    const el = followUpInputRef.current
    if (!el) return
    el.style.height = 'auto'
    const borderOffset = el.offsetHeight - el.clientHeight
    el.style.height = `${el.scrollHeight + borderOffset}px`
  }, [])

  useEffect(() => {
    if (cardState?.chatState === 'input') {
      // Preload ChatMarkdown chunk while user is typing so reply renders instantly without layout jump
      import('./components/ChatMarkdown')
      if (chatInputRef.current) {
        chatInputRef.current.focus()
        adjustTextareaHeight()
        window.api.bubble.action('chat:ready')
      }
    } else {
      setInputText('')
      if (cardState?.chatState === 'idle' || !cardState?.chatState) {
        setAttachmentPreview(null)
        setIsCapturingAttachment(false)
        setCaptureError(null)
      }
    }
  }, [cardState?.chatState, adjustTextareaHeight])

  useEffect(() => {
    if (cardState?.chatState === 'input') {
      adjustTextareaHeight()
    }
  }, [inputText, cardState?.chatState, adjustTextareaHeight])

  const handleChatSend = useCallback((text) => {
    window.api.bubble.action('chat:send', text)
  }, [])

  const handleChatDismiss = useCallback(() => {
    setAttachmentPreview(null)
    setCaptureError(null)
    setIsCapturingAttachment(false)
    window.api.bubble.action('chat:dismiss')
  }, [])

  const handleCaptureText = useCallback(async () => {
    if (isCapturingAttachment || !window.api?.chat?.captureText) return
    setIsCapturingAttachment(true)
    setCaptureError(null)
    window.api.bubble.action('chat:attachment-state', {
      capturing: true,
      hasAttachment: Boolean(attachmentPreviewRef.current),
    })
    try {
      const res = await window.api.chat.captureText()
      if (res?.ok && res.preview) {
        setAttachmentPreview(res.preview)
        window.api.bubble.action('chat:attachment-state', {
          capturing: false,
          hasAttachment: true,
        })
      } else {
        if (res?.error) setCaptureError(res.error)
        window.api.bubble.action('chat:attachment-state', {
          capturing: false,
          hasAttachment: Boolean(attachmentPreviewRef.current),
        })
      }
    } catch (_) {
      setCaptureError("This isn't possible here")
      window.api.bubble.action('chat:attachment-state', {
        capturing: false,
        hasAttachment: Boolean(attachmentPreviewRef.current),
      })
    } finally {
      setIsCapturingAttachment(false)
      chatInputRef.current?.focus()
    }
  }, [isCapturingAttachment])

  const handleCaptureScreen = useCallback(async () => {
    if (isCapturingAttachment || !window.api?.chat?.captureScreen) return
    setIsCapturingAttachment(true)
    setCaptureError(null)
    window.api.bubble.action('chat:attachment-state', {
      capturing: true,
      hasAttachment: Boolean(attachmentPreviewRef.current),
    })
    try {
      const res = await window.api.chat.captureScreen()
      if (res?.ok && res.preview) {
        setAttachmentPreview(res.preview)
        window.api.bubble.action('chat:attachment-state', {
          capturing: false,
          hasAttachment: true,
        })
      } else {
        if (!res?.cancelled && res?.error) {
          setCaptureError(res.error)
        }
        window.api.bubble.action('chat:attachment-state', {
          capturing: false,
          hasAttachment: Boolean(attachmentPreviewRef.current),
        })
      }
    } catch (_) {
      setCaptureError("This isn't possible here")
      window.api.bubble.action('chat:attachment-state', {
        capturing: false,
        hasAttachment: Boolean(attachmentPreviewRef.current),
      })
    } finally {
      setIsCapturingAttachment(false)
      chatInputRef.current?.focus()
    }
  }, [isCapturingAttachment])

  const handleRemoveAttachment = useCallback(() => {
    setAttachmentPreview(null)
    setCaptureError(null)
    window.api.chat?.clearAttachment?.()
    window.api.bubble.action('chat:attachment-state', {
      capturing: false,
      hasAttachment: false,
    })
    chatInputRef.current?.focus()
  }, [])

  const handleChatActivity = useCallback((hasText, force = false) => {
    const now = Date.now()
    if (force || now - lastActivityReportRef.current > 300) {
      lastActivityReportRef.current = now
      window.api.bubble.action('chat:activity', { hasText: Boolean(hasText) })
    }
  }, [])

  useEffect(() => {
    if (cardState?.chatState === 'reply') {
      const isError = Boolean(cardState?.chatReply && (!cardState.chatReply.ok || cardState.chatReply.error))
      if (!isError) {
        setAttachmentPreview(null)
        setCaptureError(null)
        const timer = setTimeout(() => {
          if (followUpInputRef.current) {
            followUpInputRef.current.focus()
            adjustFollowUpHeight()
          }
          window.api.bubble.action('chat:ready')
          window.api.bubble.action('chat:reply-pause')
          handleChatActivity(false, true)
        }, 50)
        return () => clearTimeout(timer)
      }
    } else {
      setFollowUpText('')
      setIsFollowUpFocused(false)
    }
  }, [cardState?.chatState, cardState?.chatReply, adjustFollowUpHeight, handleChatActivity])

  useEffect(() => {
    if (cardState?.chatState === 'reply') {
      adjustFollowUpHeight()
    }
  }, [followUpText, cardState?.chatState, adjustFollowUpHeight])

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (cardState?.chatState === 'input' || cardState?.chatState === 'reply') {
          e.preventDefault()
          handleChatDismiss()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cardState?.chatState, handleChatDismiss])

  const handleRetry = useCallback(() => {
    window.api.bubble.action('chat:retry')
  }, [])

  const handleReplyMouseEnter = useCallback(() => {
    window.api.bubble.action('chat:reply-pause')
  }, [])

  const handleReplyMouseLeave = useCallback(() => {
    if (isFollowUpFocused || Boolean(followUpText.trim())) {
      return
    }
    window.api.bubble.action('chat:reply-resume')
  }, [isFollowUpFocused, followUpText])

  const handleCopy = useCallback(async (text) => {
    let success = false
    try {
      if (window.api && typeof window.api.copyText === 'function') {
        const res = await window.api.copyText(text)
        success = Boolean(res && res.ok)
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
        success = true
      } else {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        success = document.execCommand('copy')
        document.body.removeChild(textarea)
      }
    } catch (_err) {
      success = false
    }

    if (copyStatusTimerRef.current) clearTimeout(copyStatusTimerRef.current)
    if (success) {
      setCopyStatus('copied')
      copyStatusTimerRef.current = setTimeout(() => setCopyStatus(null), 1200)
    } else {
      setCopyStatus('failed')
      copyStatusTimerRef.current = setTimeout(() => setCopyStatus(null), 1500)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (copyStatusTimerRef.current) clearTimeout(copyStatusTimerRef.current)
    }
  }, [])


  const handleFeed = useCallback(() => {
    window.api.bubble.action('hunger:feed')
  }, [])

  const handleHungerLater = useCallback(() => {
    window.api.bubble.action('hunger:later')
  }, [])

  const handleRemarkDismiss = useCallback(() => {
    window.api.bubble.action('remark:dismiss')
  }, [])

  const isAnimationsDisabled = (cardState?.notificationAnimations === false) || (settings?.notificationAnimations === false)

  const isAnyExiting = !isAnimationsDisabled && Boolean(
    (cardState?.reminderState === 'EXIT') ||
    cardState?.hungerExiting ||
    cardState?.nowPlayingExiting ||
    cardState?.chatExiting ||
    cardState?.remarkExiting
  )
  const isAnyExitingRef = useRef(isAnyExiting)
  useEffect(() => {
    isAnyExitingRef.current = isAnyExiting
  }, [isAnyExiting])

  // ── Dynamic resize: observe the root content div and report dimensions ──
  const contentRef = useRef(null)
  const lastReportedSize = useRef({ w: 0, h: 0 })

  useEffect(() => {
    const el = contentRef.current
    if (!el) {
      console.log('[bubble-resize] contentRef is null, skipping ResizeObserver setup')
      return
    }
    console.log('[bubble-resize] ResizeObserver attached to content element')

    let rafId = null
    const MIN_W = 160
    const MIN_H = 40

    const report = () => {
      if (isAnyExitingRef.current) {
        return
      }
      const rect = el.getBoundingClientRect()
      const w = Math.max(MIN_W, Math.ceil(rect.width))
      const h = Math.max(MIN_H, Math.ceil(rect.height))
      console.log(`[bubble-resize] Measured content: ${rect.width}x${rect.height} (sending ${w}x${h})`)
      if (w !== lastReportedSize.current.w || h !== lastReportedSize.current.h) {
        lastReportedSize.current = { w, h }
        window.api.bubble.reportSize(w, h)
      } else {
        console.log('[bubble-resize] Dimensions unchanged, skipping IPC send')
      }
    }

    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(report)
    })
    ro.observe(el)

    // Report initial size after first paint
    rafId = requestAnimationFrame(report)

    return () => {
      ro.disconnect()
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [activeNotification, cardState?.hasContent])


  if (!activeNotification && (!cardState || !cardState.hasContent)) {
    return <div style={{ width: '100%', height: '100%' }} />
  }

  const {
    isReminderActive,
    reminderState,
    reminderType,
    showReminderCard,
    reminderData,
    canSnooze,
    showHunger,
    hungerExiting,
    showTimer,
    timerMode,
    timerFormatted,
    showNowPlaying,
    nowPlayingExiting,
    mediaTitle,
    mediaArtist,
    chatState,
    chatExiting,
    chatThinkingIndicator,
    chatReply,
    chatWindowTransparency,
    chatBlurBackground,
    showRemark,
    remarkExiting,
    remarkText,
    showUpdateCard,
    updateVersion,
  } = cardState || {}
  const isBigTreatment = isReminderActive && reminderType === 'movementBreak'
  const reminderInfo = reminderData || REMINDER_MESSAGES[reminderType] || REMINDER_MESSAGES.water

  const chatAlpha = Math.max(40, Math.min(100, chatWindowTransparency ?? settings?.chatWindowTransparency ?? 85)) / 100
  const chatBlur = (chatBlurBackground ?? settings?.chatBlurBackground) !== false
  const chatBg = `rgba(26, 22, 37, ${chatAlpha})`
  const chatCardStyle = {
    '--sb-bubble-bg': chatBg,
    backgroundColor: chatBg,
    backdropFilter: chatBlur ? 'blur(12px)' : 'none',
    WebkitBackdropFilter: chatBlur ? 'blur(12px)' : 'none',
  }

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
      <div
        ref={contentRef}
        className={`sb-bubble-content-wrapper ${isAnimationsDisabled ? 'sb-no-animations' : ''}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
          padding: '4px 8px 8px 8px',
          width: 'max-content',
          height: 'max-content',
        }}
      >

      {/* Desktop Notification */}
      {activeNotification && (
        <NotificationBubble
          notification={activeNotification}
          onDismiss={handleNotificationDismiss}
          onAction={handleNotificationAction}
        />
      )}

      {/* Timer badge */}
      {showTimer && (
        <div className="mascot-timer-badge">
          <span className="mascot-timer-badge__icon">
            {timerMode && timerMode.startsWith('pomodoro') ? '🍅' : '⏱️'}
          </span>
          <span className="mascot-timer-badge__time">{timerFormatted}</span>
        </div>
      )}

      {/* Now Playing card */}
      {(showNowPlaying || nowPlayingExiting) && (mediaTitle || mediaArtist) && (
        <div className={`mascot-now-playing ${nowPlayingExiting ? 'sb-card-exit' : ''}`}>
          <span className="mascot-now-playing__icon">
            <Music size={18} />
          </span>
          <div className="mascot-now-playing__text">
            {mediaTitle && <div className="mascot-now-playing__title">{mediaTitle}</div>}
            {mediaArtist && <div className="mascot-now-playing__artist">{mediaArtist}</div>}
          </div>
          <div className="mascot-now-playing__bars" aria-hidden="true">
            <span /><span /><span /><span />
          </div>
          <button
            className="mascot-dismiss"
            onClick={(e) => {
              e.stopPropagation()
              handleNowPlayingDismiss()
            }}
            aria-label="Dismiss now playing"
            title="Dismiss"
          >
            ✕
          </button>
        </div>
      )}

      {/* Update available card */}
      {showUpdateCard && updateVersion && (
        <div
          className="mascot-reminder-card mascot-update-card"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mascot-reminder-card__content">
            <span className="mascot-reminder-card__icon">
              <Sparkles size={18} />
            </span>
            <div className="mascot-reminder-card__text-wrap">
              <div className="mascot-reminder-card__title">Update available</div>
              <div className="mascot-reminder-card__message">Update v{updateVersion} available</div>
              <button
                className="mascot-hunger-feed-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  window.api.bubble.action('update:open-settings')
                }}
              >
                View update
              </button>
            </div>
          </div>
          <button
            className="mascot-dismiss"
            onClick={(e) => {
              e.stopPropagation()
              window.api.bubble.action('update:dismiss')
            }}
            aria-label="Dismiss update notice"
            title="Dismiss"
          >
            ✕
          </button>
        </div>
      )}

      {/* Hunger card */}
      {(showHunger || hungerExiting) && (
        <div className={`mascot-reminder-card mascot-hunger-card ${hungerExiting ? 'sb-card-exit' : ''}`}>
          <div className="mascot-reminder-card__content">
            <span className="mascot-reminder-card__icon">
              <Utensils size={18} />
            </span>
            <div className="mascot-reminder-card__text-wrap">
              <div className="mascot-reminder-card__title">Hungry!</div>
              <div className="mascot-reminder-card__message">Time to eat.</div>
              <button
                className="mascot-hunger-feed-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  handleFeed()
                }}
              >
                Feed
              </button>
            </div>
          </div>
          <button
            className="mascot-dismiss"
            onClick={(e) => {
              e.stopPropagation()
              handleHungerLater()
            }}
            aria-label="Remind me later"
            title="Later"
          >
            ✕
          </button>
        </div>
      )}

      {/* Remark card */}
      {(showRemark || remarkExiting) && remarkText && (
        <div
          className={`mascot-reminder-card mascot-remark-card ${remarkExiting ? 'sb-card-exit' : ''}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mascot-reminder-card__content">
            <div className="mascot-reminder-card__text-wrap">
              <div className="mascot-remark-card__text">{remarkText}</div>
            </div>
          </div>
          <button
            className="mascot-dismiss"
            onClick={(e) => {
              e.stopPropagation()
              handleRemarkDismiss()
            }}
            aria-label="Dismiss remark"
            title="Dismiss"
          >
            ✕
          </button>
        </div>
      )}

      {/* Reminder card */}
      {isReminderActive && (reminderState === 'ACTIVE' || (!isAnimationsDisabled && reminderState === 'EXIT')) && showReminderCard !== false && (
        <div
          className={`mascot-reminder-card ${isBigTreatment ? 'is-big' : 'is-small'} ${reminderState === 'EXIT' ? 'sb-card-exit' : ''}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mascot-reminder-card__content">
            <span className="mascot-reminder-card__icon">
              {getReminderIcon(reminderInfo.icon || reminderType, reminderInfo.icon)}
            </span>
            <div className="mascot-reminder-card__text-wrap">
              <div className="mascot-reminder-card__title">{reminderInfo.title}</div>
              <div className="mascot-reminder-card__message">{reminderInfo.text || reminderInfo.message}</div>
              {reminderType === 'water' && (
                <button
                  className="mascot-hunger-feed-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    window.api.bubble.action('reminder:drink')
                  }}
                >
                  Drink together
                </button>
              )}
            </div>
          </div>
          <div className="mascot-reminder-card__actions">
            {canSnooze !== false && (
              <button
                className="mascot-snooze-btn"
                onClick={handleReminderSnooze}
                aria-label="Snooze reminder"
                title="Snooze"
              >
                Snooze
              </button>
            )}
            <button
              className="mascot-dismiss"
              onClick={handleReminderDismiss}
              aria-label="Dismiss reminder"
            >
              ✕
            </button>
          </div>
        </div>
      )}


      {/* Chat Input */}
      {chatState === 'input' && (
        <div
          className="mascot-chat-input-wrap"
          style={chatCardStyle}
          onClick={(e) => {
            e.stopPropagation()
            handleChatActivity(Boolean(inputText.trim()), true)
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseMove={() => handleChatActivity(Boolean(inputText.trim()), false)}
        >
          {attachmentPreview && (
            <div className="mascot-chat-attachment-preview">
              {attachmentPreview.kind === 'image' ? (
                <div className="mascot-chat-attachment-preview__image-wrap">
                  <img
                    src={attachmentPreview.thumbnailDataUrl}
                    alt="Screen capture preview"
                    className="mascot-chat-attachment-preview__thumb"
                  />
                  <span className="mascot-chat-attachment-preview__meta">
                    {attachmentPreview.width}×{attachmentPreview.height}
                  </span>
                </div>
              ) : (
                <div className="mascot-chat-attachment-preview__text-wrap">
                  <div className="mascot-chat-attachment-preview__text">
                    {attachmentPreview.previewText}
                  </div>
                  {attachmentPreview.truncated && (
                    <div className="mascot-chat-attachment-preview__meta">
                      Cut to 8,000 characters
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                className="mascot-chat-attachment-preview__remove"
                onClick={(e) => {
                  e.stopPropagation()
                  handleRemoveAttachment()
                }}
                aria-label="Remove attachment"
                title="Remove attachment"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {captureError && (
            <div className="mascot-chat-capture-error">
              <AlertCircle size={12} aria-hidden="true" />
              <span>{captureError}</span>
            </div>
          )}

          <textarea
            ref={chatInputRef}
            className="mascot-chat-input"
            rows={1}
            placeholder="Talk to me..."
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value)
              handleChatActivity(Boolean(e.target.value.trim()), true)
            }}
            onKeyDown={(e) => {
              handleChatActivity(Boolean(inputText.trim()), true)
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                const trimmed = inputText.trim()
                if (trimmed || attachmentPreview) {
                  handleChatSend(trimmed)
                  setInputText('')
                  setCaptureError(null)
                }
              } else if (e.key === 'Escape') {
                e.preventDefault()
                handleChatDismiss()
              }
            }}
            onFocus={() => handleChatActivity(Boolean(inputText.trim()), true)}
          />

          <div className="mascot-chat-input-actions">
            <button
              type="button"
              className="mascot-chat-attach-btn"
              disabled={isCapturingAttachment}
              onClick={(e) => {
                e.stopPropagation()
                handleCaptureText()
              }}
            >
              <FileText size={12} aria-hidden="true" />
              <span>{window.api?.platform === 'win32' ? 'Clipboard' : 'Selection'}</span>
            </button>
            <button
              type="button"
              className="mascot-chat-attach-btn"
              disabled={isCapturingAttachment}
              onClick={(e) => {
                e.stopPropagation()
                handleCaptureScreen()
              }}
            >
              <Camera size={12} aria-hidden="true" />
              <span>Screen</span>
            </button>
          </div>
        </div>
      )}

      {/* Chat Waiting Bubble */}
      {chatState === 'waiting' && chatThinkingIndicator !== false && (
        <div className="mascot-chat-bubble mascot-chat-bubble--waiting" style={chatCardStyle}>
          <div className="mascot-chat-bubble__dots" aria-label="Thinking...">
            <span />
            <span />
            <span />
          </div>
        </div>
      )}

      {/* Chat Reply Bubble */}
      {(chatState === 'reply' || chatExiting) && (() => {
        const isError = Boolean(chatReply && (!chatReply.ok || chatReply.error))
        const replyText = typeof chatReply === 'string' ? chatReply : (chatReply?.text || '')
        const errorMessage = chatReply?.error || (typeof chatReply === 'string' && !chatReply.ok ? chatReply : 'Something went wrong.')

        return (
          <div
            className={`mascot-reminder-card mascot-chat-bubble--reply ${isError ? 'mascot-chat-bubble--error' : ''} ${chatExiting ? 'sb-card-exit' : ''}`}
            style={chatCardStyle}
            onMouseEnter={handleReplyMouseEnter}
            onMouseLeave={handleReplyMouseLeave}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="mascot-chat-bubble__actions">
              {!isError && (
                <button
                  className="mascot-chat-copy-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCopy(replyText)
                  }}
                  title={copyStatus === 'copied' ? 'Copied' : 'Copy reply'}
                  aria-label={copyStatus === 'copied' ? 'Copied' : 'Copy reply'}
                >
                  {copyStatus === 'copied' ? (
                    <>
                      <Check size={12} style={{ marginRight: '3px' }} />
                      <span>Copied</span>
                    </>
                  ) : copyStatus === 'failed' ? (
                    'Copy failed'
                  ) : (
                    <Copy size={13} />
                  )}
                </button>
              )}
              <button
                className="mascot-dismiss"
                onClick={(e) => {
                  e.stopPropagation()
                  handleChatDismiss()
                }}
                aria-label="Dismiss chat"
                title="Dismiss"
              >
                ✕
              </button>
            </div>
            <div className="mascot-chat-bubble__body">
              <div className="mascot-chat-bubble__scroll-area">
                <div
                  className={`mascot-chat-bubble__top-spacer ${isError ? 'is-error' : ''}`}
                  aria-hidden="true"
                />
                {isError ? (
                  <div className="mascot-chat-error-text">
                    <AlertCircle size={15} className="mascot-chat-error-icon" aria-hidden="true" />
                    <span>{errorMessage}</span>
                  </div>
                ) : (
                  <React.Suspense fallback={<div className="mascot-chat-markdown">{replyText}</div>}>
                    <ChatMarkdown text={replyText} />
                  </React.Suspense>
                )}
              </div>
              {isError && (
                <div className="mascot-chat-error-actions">
                  {(chatReply?.code === 'NO_API_KEY' || String(errorMessage).includes('Settings -> Chat & AI')) && (
                    <button
                      className="mascot-chat-settings-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        window.api.bubble.action('chat:open-settings')
                      }}
                    >
                      Open settings
                    </button>
                  )}
                  <button
                    className="mascot-chat-retry-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleRetry()
                    }}
                  >
                    ↻ Retry
                  </button>
                </div>
              )}
              {!isError && !chatExiting && (
                <div
                  className="mascot-chat-followup-wrap"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleChatActivity(Boolean(followUpText.trim()), true)
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <textarea
                    ref={followUpInputRef}
                    className="mascot-chat-followup-input"
                    rows={1}
                    placeholder="Ask a follow-up..."
                    value={followUpText}
                    onChange={(e) => {
                      setFollowUpText(e.target.value)
                      handleChatActivity(Boolean(e.target.value.trim()), true)
                    }}
                    onKeyDown={(e) => {
                      handleChatActivity(Boolean(followUpText.trim()), true)
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        const trimmed = followUpText.trim()
                        if (trimmed) {
                          handleChatSend(trimmed)
                          setFollowUpText('')
                        }
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        handleChatDismiss()
                      }
                    }}
                    onFocus={() => {
                      setIsFollowUpFocused(true)
                      window.api.bubble.action('chat:reply-pause')
                      handleChatActivity(Boolean(followUpText.trim()), true)
                    }}
                    onBlur={() => {
                      setIsFollowUpFocused(false)
                      if (!followUpText.trim()) {
                        window.api.bubble.action('chat:reply-resume')
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )
      })()}

      </div>
    </div>
  )
}
