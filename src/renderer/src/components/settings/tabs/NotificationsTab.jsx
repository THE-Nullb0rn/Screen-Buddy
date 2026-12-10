import React from 'react'
import { Card, MasonryGrid, Row, Toggle, Slider } from '../ui'
import { useCompanion } from '../../../companions/index.js'
import {
  Bell,
  Sparkles,
  Volume2,
  Clock,
  MessageCircle,
  Utensils,
  Music,
  RefreshCw,
} from 'lucide-react'

export default function NotificationsTab({ settings = {}, saveSettingsPatch, capabilities }) {
  const companion = useCompanion(settings.companion)
  const mediaDisabled = capabilities?.media?.available === false
  const mediaHint = mediaDisabled && capabilities?.media?.reason
    ? capabilities.media.reason
    : 'Now-playing song alerts from supported players'
  const currentDuration = settings.notificationDuration ?? 5
  const autoHide = settings.notificationAutoHide !== false

  return (
    <MasonryGrid>
      <Card
        title="Notification Settings"
        subtitle="Configure general notification behavior."
        icon={Bell}
      >
        <Row
          icon={Bell}
          label="Enable notifications"
          hint="Show Screen Buddy cards (reminders, hunger, music)"
        >
          <Toggle
            checked={settings.notificationsEnabled !== false}
            onChange={(e) => saveSettingsPatch({ notificationsEnabled: e.target.checked })}
            ariaLabel="Enable notifications"
          />
        </Row>

        <Row
          icon={Sparkles}
          label="Show notification animations"
          hint="Animate cards when they appear and disappear"
        >
          <Toggle
            checked={settings.notificationAnimations !== false}
            onChange={(e) => saveSettingsPatch({ notificationAnimations: e.target.checked })}
            ariaLabel="Show notification animations"
          />
        </Row>

        <Row
          icon={Volume2}
          label="Chat reply sound"
          hint={companion.sp('Play a sound when the cat replies in chat')}
        >
          <Toggle
            checked={Boolean(settings.notificationSounds)}
            onChange={(e) => saveSettingsPatch({ notificationSounds: e.target.checked })}
            ariaLabel="Chat reply sound"
          />
        </Row>

        <Row
          icon={Clock}
          label="Auto-hide notifications"
          hint="Automatically dismiss card after display duration"
        >
          <Toggle
            checked={autoHide}
            onChange={(e) => saveSettingsPatch({ notificationAutoHide: e.target.checked })}
            ariaLabel="Auto-hide notifications"
          />
        </Row>

        <Row
          icon={Clock}
          label="Display duration"
          hint="How long cards stay visible before fading"
          className={!autoHide ? 'sb-row--disabled' : ''}
        >
          <Slider
            value={currentDuration}
            min={2}
            max={30}
            step={1}
            unit="s"
            disabled={!autoHide}
            onChange={(e) => saveSettingsPatch({ notificationDuration: Number(e.target.value) })}
            ariaLabel="Display duration"
          />
        </Row>
      </Card>

      <Card
        title="Notification Types"
        subtitle="Choose which events should show notifications."
        icon={MessageCircle}
      >
        <Row
          icon={Bell}
          label="Reminders"
          hint="Hydration, eye rest, and movement nudges"
        >
          <Toggle
            checked={settings.reminderNotifications !== false}
            onChange={(e) => saveSettingsPatch({ reminderNotifications: e.target.checked })}
            ariaLabel="Reminder cards"
          />
        </Row>

        <Row
          icon={Utensils}
          label="Hunger & Needs"
          hint="Alerts when your buddy is hungry or needs care"
        >
          <Toggle
            checked={settings.hungerNotify !== false}
            onChange={(e) => saveSettingsPatch({ hungerNotify: e.target.checked })}
            ariaLabel="Hunger cards"
          />
        </Row>

        <Row
          icon={Music}
          label="Music Playing"
          hint={mediaHint}
          className={mediaDisabled ? 'sb-row--disabled' : ''}
        >
          <Toggle
            checked={settings.notificationCardMusic !== false}
            onChange={(e) => saveSettingsPatch({ notificationCardMusic: e.target.checked })}
            disabled={mediaDisabled}
            ariaLabel="Music cards"
          />
        </Row>

        <Row
          icon={RefreshCw}
          label="Updates"
          hint="Show a card above the mascot when a new release is available"
        >
          <Toggle
            checked={settings.notificationCardUpdates !== false}
            onChange={(e) => saveSettingsPatch({ notificationCardUpdates: e.target.checked })}
            ariaLabel="Update alerts"
          />
        </Row>
      </Card>
    </MasonryGrid>
  )
}
