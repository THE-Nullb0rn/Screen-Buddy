import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  Settings,
  Palette,
  Cat,
  Dog,
  Bell,
  MessageCircle,
  Sparkles,
  Keyboard,
  SlidersHorizontal,
  Info,
  X,
  Check,
} from 'lucide-react'

import { useCompanion } from '../../companions/index.js'

import GeneralTab from './tabs/GeneralTab'
import AppearanceTab from './tabs/AppearanceTab'
import BehaviorTab from './tabs/BehaviorTab'
import RemindersTab from './tabs/RemindersTab'
import NotificationsTab from './tabs/NotificationsTab'
import ChatTab from './tabs/ChatTab'
import ShortcutsTab from './tabs/ShortcutsTab'
import AdvancedTab from './tabs/AdvancedTab'
import AboutTab from './tabs/AboutTab'
import './SettingsModal.css'

export const SETTINGS_TABS = [
  {
    id: 'general',
    label: 'General',
    icon: Settings,
    tagline: 'Stay productive together!',
    subtitle: 'Basic settings for Screen Buddy.',
    bannerPosition: 'right center',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: Palette,
    tagline: 'Make Screen Buddy your own!',
    subtitle: 'Customize themes and visual appearance.',
    bannerPosition: 'right center',
  },
  {
    id: 'behavior',
    label: 'Behavior',
    icon: Cat,
    tagline: 'Playful, calm, or focused!',
    subtitle: 'Tune companion habits and personality.',
    bannerPosition: 'right center',
  },
  {
    id: 'reminders',
    label: 'Reminders',
    icon: Bell,
    tagline: 'Little reminders for a better you!',
    subtitle: 'Set up reminders and let Screen Buddy help you stay on track.',
    bannerPosition: 'right center',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: MessageCircle,
    tagline: 'Stay informed, stay cozy!',
    subtitle: 'Configure desktop notifications.',
    bannerPosition: 'right center',
  },
  {
    id: 'chat',
    label: 'Chat & AI',
    icon: Sparkles,
    tagline: "Chat, learn, ask anything — I'm here!",
    subtitle: 'Configure how Screen Buddy chats and uses AI.',
    bannerPosition: 'right center',
  },
  {
    id: 'shortcuts',
    label: 'Shortcuts',
    icon: Keyboard,
    tagline: 'Hotkeys for a faster, cuter workflow!',
    subtitle: 'Keyboard shortcuts to control Screen Buddy.',
    bannerPosition: 'right center',
  },
  {
    id: 'advanced',
    label: 'Advanced',
    icon: SlidersHorizontal,
    tagline: 'Advanced settings for more control!',
    subtitle: 'Fine-tune Screen Buddy with advanced settings.',
    bannerPosition: 'right center',
  },
  {
    id: 'about',
    label: 'About',
    icon: Info,
    tagline: 'Thanks for having me around!',
    subtitle: 'Learn more about Screen Buddy, check for updates and see the credits.',
    bannerPosition: 'right center',
  },
]

export default function SettingsModal({
  settings: initialSettings,
  appInfo = null,
  settingsPath = '',
  initialUpdateState = null,
  onClose,
}) {
  const [settings, setSettings] = useState(initialSettings)
  const [activeTab, setActiveTab] = useState('general')
  const companion = useCompanion(settings?.companion)
  const CompanionIcon = companion.id === 'dog' ? Dog : Cat
  const [saveStatus, setSaveStatus] = useState(null) // 'saved' | null
  const [saveError, setSaveError] = useState(null)
  const [updateState, setUpdateState] = useState(initialUpdateState)
  const [capabilities, setCapabilities] = useState(null)
  const [isCompactSidebar, setIsCompactSidebar] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 900px)').matches
      : false
  )
  const saveTimerRef = useRef(null)
  const tabButtonRefs = useRef({})
  const contentRef = useRef(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 900px)')
    const sync = () => setIsCompactSidebar(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = 0
    }
    if (document.scrollingElement) {
      document.scrollingElement.scrollTop = 0
    }
  }, [activeTab])

  const visibleTabs = SETTINGS_TABS.filter((t) => !t.hidden)
  const currentTabObj = visibleTabs.find((t) => t.id === activeTab) || visibleTabs[0]

  // Sync external settings updates from main process
  useEffect(() => {
    setSettings(initialSettings)
  }, [initialSettings])

  useEffect(() => {
    window.api?.consumeInitialSettingsTab?.().then((tabId) => {
      if (tabId && SETTINGS_TABS.some((t) => t.id === tabId)) {
        setActiveTab(tabId)
      }
    }).catch(() => {})
    window.api?.getCapabilities?.().then((caps) => {
      if (caps && typeof caps === 'object') setCapabilities(caps)
    }).catch(() => {})
    if (!window.api?.on) return
    const offSettings = window.api.on('settings:updated', (updated) => {
      setSettings(updated)
    })
    const offCaps = window.api.on('platform:capabilities-updated', (caps) => {
      if (caps && typeof caps === 'object') setCapabilities(caps)
    })
    const offSelectTab = window.api.on('settings:select-tab', (tabId) => {
      if (SETTINGS_TABS.some((t) => t.id === tabId)) {
        setActiveTab(tabId)
      }
    })
    return () => {
      offSettings?.()
      offCaps?.()
      offSelectTab?.()
    }
  }, [])

  // Instant apply settings patch
  const saveSettingsPatch = useCallback(
    async (patch) => {
      try {
        setSaveError(null)
        setSettings((prev) => {
          const { geminiApiKey: patchKey, ...safePatch } = patch || {}
          const next = {
            ...prev,
            ...safePatch,
            ...(safePatch.reminders ? { reminders: { ...prev.reminders, ...safePatch.reminders } } : {}),
          }
          delete next.geminiApiKey
          if (patch && Object.prototype.hasOwnProperty.call(patch, 'geminiApiKey')) {
            next.hasGeminiKey = Boolean(typeof patchKey === 'string' && patchKey.trim())
          }
          return next
        })

        const updated = await window.api.setSettings(patch)
        setSettings(updated)

        setSaveStatus('saved')
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(() => {
          setSaveStatus(null)
        }, 1200)
      } catch (err) {
        setSaveError(err.message || 'Failed to save setting')
        try {
          const fresh = await window.api.getSettings()
          setSettings(fresh)
        } catch (_reReadErr) {
          /* ignore re-read error */
        }
      }
    },
    []
  )

  // Auto check / sync updater state from main process
  const runUpdateCheck = useCallback(
    async (isSilent = false) => {
      if (!window.api?.updates?.check) return
      if (!isSilent) {
        setUpdateState((prev) => ({ ...(prev || {}), status: 'checking', reason: null, error: null }))
      }
      try {
        const res = await window.api.updates.check({ manual: !isSilent })
        if (res) setUpdateState(res)
      } catch (err) {
        if (!isSilent) {
          setUpdateState((prev) => ({
            ...(prev || {}),
            status: 'error',
            reason: err.message || 'Update check failed',
            error: err.message || 'Update check failed',
          }))
        }
      }
    },
    []
  )

  const handleDownloadUpdate = useCallback(async () => {
    if (!window.api?.updates?.download) return
    try {
      const res = await window.api.updates.download()
      if (res) setUpdateState(res)
    } catch (err) {
      setUpdateState((prev) => ({
        ...(prev || {}),
        status: 'error',
        reason: err.message || 'Download failed',
        error: err.message || 'Download failed',
      }))
    }
  }, [])

  const handleInstallUpdate = useCallback(() => {
    window.api?.updates?.install?.()
  }, [])

  useEffect(() => {
    let active = true
    window.api?.updates?.getState?.().then((state) => {
      if (!active || !state) return
      setUpdateState(state)
      if (state.status === 'idle' && settings?.autoCheckUpdates !== false) {
        runUpdateCheck(true)
      }
    }).catch(() => {})
    const offUpdates = window.api?.on?.('updates:state', (state) => {
      if (state) setUpdateState(state)
    })
    return () => {
      active = false
      offUpdates?.()
    }
  }, [settings?.autoCheckUpdates, runUpdateCheck])

  const handleResetSettings = useCallback(async () => {
    try {
      const fresh = await window.api.resetSettings()
      setSettings(fresh)
      setSaveStatus('saved')
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        setSaveStatus(null)
      }, 1200)
    } catch (err) {
      setSaveError(err.message || 'Failed to reset settings')
    }
  }, [])

  // Keyboard navigation: Escape to close, Arrow keys for tabs
  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
        return
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Only navigate tabs if focus is currently within the tab list
        const isTabFocused = Object.values(tabButtonRefs.current).some(
          (ref) => ref === document.activeElement
        )
        if (isTabFocused) {
          e.preventDefault()
          const currentIndex = visibleTabs.findIndex((t) => t.id === activeTab)
          let nextIndex = currentIndex
          if (e.key === 'ArrowDown') {
            nextIndex = (currentIndex + 1) % visibleTabs.length
          } else {
            nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length
          }
          const nextTab = visibleTabs[nextIndex]
          setActiveTab(nextTab.id)
          tabButtonRefs.current[nextTab.id]?.focus()
        }
      }
    },
    [activeTab, visibleTabs, onClose]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  if (!settings) return null

  const TabIcon = currentTabObj.icon
  const hasUpdateBadge = updateState?.status === 'available' || updateState?.status === 'ready'
  const platform = window.api?.platform || 'linux'
  const hasNativeTitleBarButtons = platform === 'win32' || platform === 'darwin'

  return (
    <div className="settings-window" data-platform={platform}>
      {/* ── Left Sidebar ─────────────────────────────────────────────────── */}
      <aside className="sb-sidebar">
        {/* Brand row */}
        <div className="sb-sidebar__brand">
          <div className="sb-sidebar__brand-avatar" aria-hidden="true">
            <CompanionIcon size={20} className="sb-sidebar__brand-cat" />
          </div>
          <div className="sb-sidebar__brand-text">
            <h1 className="sb-sidebar__title">Screen Buddy</h1>
            <p className="sb-sidebar__subtitle">Your desktop companion</p>
          </div>
        </div>

        {/* Tab navigation list */}
        <nav className="sb-sidebar__nav" role="tablist" aria-label="Settings navigation">
          {visibleTabs.map((tab) => {
            const IconComponent = tab.icon
            const isActive = activeTab === tab.id
            const isAboutTab = tab.id === 'about'
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabButtonRefs.current[tab.id] = el
                }}
                role="tab"
                type="button"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                className={`sb-tab-btn ${isActive ? 'sb-tab-btn--active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
                aria-label={tab.label}
                title={isCompactSidebar ? tab.label : undefined}
              >
                <IconComponent size={18} className="sb-tab-btn__icon" aria-hidden="true" />
                <span className="sb-tab-btn__label">{tab.label}</span>
                {isAboutTab && hasUpdateBadge && (
                  <span className="sb-tab-badge" title="Update available" />
                )}
              </button>
            )
          })}
        </nav>

        {/* Bottom Cat Image with Tagline */}
        <div className="sb-sidebar__footer">
          <div className="sb-sidebar__cat-img-wrapper">
            <img
              src={companion.sidebarSrc}
              alt=""
              aria-hidden="true"
              className="sb-sidebar__cat-img"
            />
            <div className="sb-sidebar__cat-gradient" />
          </div>
          <p className="sb-sidebar__tagline">
            &ldquo;{currentTabObj.tagline}&rdquo;
          </p>
        </div>
      </aside>

      {/* ── Right Content Area ───────────────────────────────────────────── */}
      <div className="sb-main">
        {/* Header Banner */}
        <header className="sb-banner">
          <img
            src={companion.bannerSrc}
            alt=""
            aria-hidden="true"
            className="sb-banner__img"
            style={{ objectPosition: currentTabObj.bannerPosition || 'right center' }}
          />
          <div className="sb-banner__gradient" />

          <div className="sb-banner__content">
            <div className="sb-banner__icon-wrap">
              <TabIcon size={36} className="sb-banner__icon" />
            </div>
            <div className="sb-banner__text">
              <h2 className="sb-banner__title">{currentTabObj.label}</h2>
              <p className="sb-banner__subtitle">{currentTabObj.subtitle}</p>
            </div>
          </div>

          <div className="sb-banner__top-actions">
            {saveStatus === 'saved' && (
              <div className="sb-saved-pill">
                <Check size={12} className="sb-saved-pill__check" />
                <span>Saved</span>
              </div>
            )}
            {saveError && (
              <div className="sb-saved-pill sb-saved-pill--error">
                <span>{saveError}</span>
              </div>
            )}
            {!hasNativeTitleBarButtons && (
              <button
                type="button"
                className="sb-close-btn"
                onClick={onClose}
                aria-label="Close settings"
              >
                <X size={18} />
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Tab Content Cards */}
        <main ref={contentRef} className="sb-content">
          <div className="sb-content__grid">
            {activeTab === 'general' && (
              <GeneralTab settings={settings} saveSettingsPatch={saveSettingsPatch} capabilities={capabilities} appInfo={appInfo} />
            )}
            {activeTab === 'appearance' && (
              <AppearanceTab settings={settings} saveSettingsPatch={saveSettingsPatch} />
            )}
            {activeTab === 'behavior' && (
              <BehaviorTab settings={settings} saveSettingsPatch={saveSettingsPatch} capabilities={capabilities} />
            )}
            {activeTab === 'reminders' && (
              <RemindersTab settings={settings} saveSettingsPatch={saveSettingsPatch} />
            )}
            {activeTab === 'notifications' && (
              <NotificationsTab settings={settings} saveSettingsPatch={saveSettingsPatch} capabilities={capabilities} />
            )}
            {activeTab === 'chat' && (
              <ChatTab settings={settings} saveSettingsPatch={saveSettingsPatch} />
            )}
            {activeTab === 'shortcuts' && <ShortcutsTab settings={settings} />}
            {activeTab === 'advanced' && (
              <AdvancedTab
                settings={settings}
                saveSettingsPatch={saveSettingsPatch}
                onResetSettings={handleResetSettings}
                updateState={updateState}
                onCheckUpdates={runUpdateCheck}
                onDownloadUpdate={handleDownloadUpdate}
                onInstallUpdate={handleInstallUpdate}
                capabilities={capabilities}
                initialSettingsPath={settingsPath}
              />
            )}
            {activeTab === 'about' && (
              <AboutTab
                settings={settings}
                initialAppInfo={appInfo}
                updateState={updateState}
                onCheckUpdates={runUpdateCheck}
                onDownloadUpdate={handleDownloadUpdate}
                onInstallUpdate={handleInstallUpdate}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
