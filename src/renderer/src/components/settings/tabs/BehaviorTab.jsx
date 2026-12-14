import React, { useState, useEffect, useCallback } from 'react'
import { Card, MasonryGrid, Row, Toggle, Select, Button } from '../ui'
import { useCompanion } from '../../../companions/index.js'
import {
  Keyboard,
  MousePointer,
  AppWindow,
  Music,
  Hand,
  Move,
  Mouse,
  Utensils,
  Droplet,
  Volume2,
  Bell,
  Smile,
  Moon,
  AlertCircle,
  RefreshCw,
  Zap,
  MessageSquare,
  Eye,
  Sparkles,
} from 'lucide-react'

export default function BehaviorTab({ settings, saveSettingsPatch, capabilities }) {
  const companion = useCompanion(settings.companion)
  const [typingPerm, setTypingPerm] = useState(null)
  const isLinux = window.api?.platform === 'linux'
  const isWin32 = window.api?.platform === 'win32'
  const typingDisabled = capabilities?.typing?.available === false
  const typingHint = typingDisabled && capabilities?.typing?.reason
    ? capabilities.typing.reason
    : isWin32
      ? 'Detect keystrokes across apps to animate and delay sleep while typing (no extra permissions needed on Windows)'
      : 'Detect keystrokes across apps to delay reminders while actively working'
  const mediaDisabled = capabilities?.media?.available === false
  const mediaHint = mediaDisabled && capabilities?.media?.reason
    ? capabilities.media.reason
    : 'React to background music or video playback'
  const appFocusDisabled = capabilities?.appFocus?.available === false
  const appFocusHint = appFocusDisabled && capabilities?.appFocus?.reason
    ? capabilities.appFocus.reason
    : 'React when you switch or focus an application window'

  const checkTypingPerm = useCallback(async () => {
    if (window.api?.checkTypingPermission) {
      try {
        const perm = await window.api.checkTypingPermission()
        setTypingPerm(perm)
      } catch (_) {
        setTypingPerm(null)
      }
    }
  }, [])

  useEffect(() => {
    if ((isLinux || isWin32) && settings.systemTypingDetection) {
      checkTypingPerm()
    } else {
      setTypingPerm(null)
    }
  }, [isLinux, isWin32, settings.systemTypingDetection, settings.developerMode, checkTypingPerm])

  const dragButtonOptions = [
    { value: 'left', label: 'Left button' },
    { value: 'right', label: 'Right button' },
    { value: 'middle', label: 'Middle button' },
  ]

  const actionOptions = [
    { value: 'none', label: 'Do nothing' },
    { value: 'chat', label: 'Open chat' },
    { value: 'settings', label: 'Open settings' },
  ]

  const hungerRateOptions = [
    { value: 'slow', label: 'Slow' },
    { value: 'normal', label: 'Normal' },
    { value: 'fast', label: 'Fast' },
  ]

  const hungerBehaviorOptions = [
    { value: 'search-food', label: 'Look for food' },
    { value: 'sit', label: 'Sit and wait' },
  ]

  const thirstBehaviorOptions = [
    { value: 'search-water', label: 'Look for water' },
    { value: 'sit', label: 'Sit and wait' },
  ]

  const moodIndicatorOptions = [
    { value: 'always', label: 'Always' },
    { value: 'hover', label: 'On hover' },
    { value: 'off', label: 'Off' },
  ]

  return (
    <MasonryGrid>
      <Card
        title="Activity Reactions"
        subtitle="Choose what wakes up Screen Buddy and how it reacts."
        icon={Zap}
      >
        {(isLinux || isWin32) && (
          <>
            <Row
              icon={Keyboard}
              label="React to typing system-wide"
              hint={typingHint}
              className={typingDisabled ? 'sb-row--disabled' : ''}
            >
              <Toggle
                checked={Boolean(settings.systemTypingDetection)}
                onChange={(e) => saveSettingsPatch({ systemTypingDetection: e.target.checked })}
                disabled={typingDisabled}
                ariaLabel="React to typing system-wide"
              />
            </Row>

            {(isLinux || (isWin32 && !typingDisabled)) && settings.systemTypingDetection && typingPerm && !typingPerm.permitted && (
              <div className="sb-permission-box">
                <div className="sb-permission-box__content">
                  <AlertCircle size={18} className="sb-permission-box__icon" />
                  <div className="sb-permission-box__info">
                    <span className="sb-permission-box__title">Permission required</span>
                    <p className="sb-permission-box__text">{typingPerm.instructions}</p>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="small"
                  onClick={checkTypingPerm}
                  className="sb-permission-box__btn"
                >
                  <RefreshCw size={12} />
                  <span>Check again</span>
                </Button>
              </div>
            )}
          </>
        )}

        {companion.capabilities?.pounceAtCursor && (
          <Row
            icon={MousePointer}
            label="Mouse movement"
            hint={companion.sp('React when mouse moves quickly near the cat')}
          >
            <Toggle
              checked={Boolean(settings.mouseReaction)}
              onChange={(e) => saveSettingsPatch({ mouseReaction: e.target.checked })}
              ariaLabel="Mouse movement reaction"
            />
          </Row>
        )}

        {companion.capabilities?.eyeShift && (
          <Row
            icon={Eye}
            label="Eyes follow cursor"
            hint={companion.sp('{His} pupils follow your mouse. Uses a little extra CPU.')}
          >
            <Toggle
              checked={Boolean(settings.eyeTracking)}
              onChange={(e) => saveSettingsPatch({ eyeTracking: e.target.checked })}
              ariaLabel="Eyes follow cursor"
            />
          </Row>
        )}

        {companion.capabilities?.heelFollow && (
          <>
            <Row
              icon={MousePointer}
              label="Follow my cursor"
              hint="Occasionally walks over to visit your cursor along the floor"
            >
              <Toggle
                checked={settings.dogFollowCursor !== false}
                onChange={(e) => saveSettingsPatch({ dogFollowCursor: e.target.checked })}
                ariaLabel="Follow my cursor"
              />
            </Row>

            <Row
              icon={RefreshCw}
              label="Follow frequency"
              hint={companion.sp('How often {she} comes to visit your cursor')}
            >
              <Select
                value={settings.dogFollowFrequency || 'sometimes'}
                onChange={(e) => saveSettingsPatch({ dogFollowFrequency: e.target.value })}
                options={[
                  { value: 'often', label: 'Often (45-90s)' },
                  { value: 'sometimes', label: 'Sometimes (3-6m)' },
                  { value: 'rarely', label: 'Rarely (10-15m)' },
                ]}
                ariaLabel="Follow frequency"
              />
            </Row>
          </>
        )}

        {companion.capabilities?.zoomies && (
          <Row
            icon={Sparkles}
            label="Zoomies"
            hint="Occasional playful sprints across the floor when idle"
          >
            <Toggle
              checked={settings.dogZoomies !== false}
              onChange={(e) => saveSettingsPatch({ dogZoomies: e.target.checked })}
              ariaLabel="Zoomies"
            />
          </Row>
        )}

        <Row
          icon={AppWindow}
          label="Application focus"
          hint={appFocusHint}
          className={appFocusDisabled ? 'sb-row--disabled' : ''}
        >
          <Toggle
            checked={Boolean(settings.appFocusReaction)}
            onChange={(e) => saveSettingsPatch({ appFocusReaction: e.target.checked })}
            disabled={appFocusDisabled}
            ariaLabel="Application focus reaction"
          />
        </Row>

        <Row
          icon={Music}
          label="Media playback"
          hint={mediaHint}
          className={mediaDisabled ? 'sb-row--disabled' : ''}
        >
          <Toggle
            checked={Boolean(settings.mediaReaction)}
            onChange={(e) => saveSettingsPatch({ mediaReaction: e.target.checked })}
            disabled={mediaDisabled}
            ariaLabel="Media playback reaction"
          />
        </Row>

        <Row
          icon={MessageSquare}
          label={companion.sp('Cat remarks')}
          hint={companion.sp('Show occasional speech bubble remarks from the cat')}
        >
          <Toggle
            checked={settings.catRemarks !== false}
            onChange={(e) => saveSettingsPatch({ catRemarks: e.target.checked })}
            ariaLabel={companion.sp('Cat remarks')}
          />
        </Row>
      </Card>

      <Card
        title="Interaction Behavior"
        subtitle="How Screen Buddy responds to your interactions."
        icon={Hand}
      >
        <Row
          icon={Hand}
          label="Click to interact"
          hint={companion.sp('Left click gives {her} a small reaction and feeds {her} when hungry')}
        >
          <Toggle
            checked={settings.clickToInteract !== false}
            onChange={(e) => saveSettingsPatch({ clickToInteract: e.target.checked })}
            ariaLabel="Click to interact"
          />
        </Row>

        <Row
          icon={Move}
          label="Drag behavior"
          hint={companion.sp('Hold the right mouse button on the cat to move {her}')}
        >
          <Toggle
            checked={settings.dragBehavior !== false}
            onChange={(e) => saveSettingsPatch({ dragBehavior: e.target.checked })}
            ariaLabel="Drag behavior"
          />
        </Row>

        <Row
          icon={Mouse}
          label="Drag button"
          hint={companion.sp('Mouse button that picks {her} up')}
        >
          <Select
            value={settings.dragButton || 'right'}
            onChange={(e) => saveSettingsPatch({ dragButton: e.target.value })}
            options={dragButtonOptions}
            ariaLabel="Drag button"
          />
        </Row>

        <Row
          icon={Mouse}
          label="Left double click"
          hint="When you double-click the left button"
        >
          <Select
            value={settings.doubleClickAction || 'chat'}
            onChange={(e) => saveSettingsPatch({ doubleClickAction: e.target.value })}
            options={actionOptions}
            ariaLabel="Left double click action"
          />
        </Row>

        <Row
          icon={Mouse}
          label="Right double click"
          hint="When you double-click the right button"
        >
          <Select
            value={settings.rightDoubleClickAction || 'settings'}
            onChange={(e) => saveSettingsPatch({ rightDoubleClickAction: e.target.value })}
            options={actionOptions}
            ariaLabel="Right double click action"
          />
        </Row>
      </Card>

      <Card
        title="Hunger"
        subtitle="Optional meal nudges (off by default)."
        icon={Utensils}
      >
        <Row
          icon={Utensils}
          label="Enable hunger system"
          hint="Your buddy gets hungry over time and needs feeding"
        >
          <Toggle
            checked={Boolean(settings.hungerEnabled)}
            onChange={(e) => saveSettingsPatch({ hungerEnabled: e.target.checked })}
            ariaLabel="Enable hunger system"
          />
        </Row>

        <Row
          icon={Utensils}
          label="Hunger rate"
          hint="How fast hunger levels increase"
        >
          <Select
            value={settings.hungerRate || 'normal'}
            onChange={(e) => saveSettingsPatch({ hungerRate: e.target.value })}
            options={hungerRateOptions}
            ariaLabel="Hunger rate"
          />
        </Row>

        <Row
          icon={Bell}
          label="Notify when hungry"
          hint="Show a gentle hunger alert bubble"
        >
          <Toggle
            checked={settings.hungerNotify !== false}
            onChange={(e) => saveSettingsPatch({ hungerNotify: e.target.checked })}
            ariaLabel="Notify when hungry"
          />
        </Row>

        <Row
          icon={Utensils}
          label="Behavior when hungry"
          hint="How your buddy acts when hungry"
        >
          <Select
            value={settings.hungerBehavior || 'search-food'}
            onChange={(e) => saveSettingsPatch({ hungerBehavior: e.target.value })}
            options={hungerBehaviorOptions}
            ariaLabel="Behavior when hungry"
          />
        </Row>

        <Row
          icon={Moon}
          label="Pause hunger while sleeping"
          hint={companion.sp('Do not increase hunger when the cat is sleeping')}
        >
          <Toggle
            checked={settings.hungerPauseSleeping !== false}
            onChange={(e) => saveSettingsPatch({ hungerPauseSleeping: e.target.checked })}
            ariaLabel="Pause hunger while sleeping"
          />
        </Row>
      </Card>

      <Card
        title="Thirst"
        subtitle="Optional water nudges (off by default)."
        icon={Droplet}
      >
        <Row
          icon={Droplet}
          label="Enable thirst system"
          hint="Your buddy gets thirsty over time and needs water"
        >
          <Toggle
            checked={Boolean(settings.thirstEnabled)}
            onChange={(e) => saveSettingsPatch({ thirstEnabled: e.target.checked })}
            ariaLabel="Enable thirst system"
          />
        </Row>

        <Row
          icon={Droplet}
          label="Thirst rate"
          hint="How fast thirst levels increase"
        >
          <Select
            value={settings.thirstRate || 'normal'}
            onChange={(e) => saveSettingsPatch({ thirstRate: e.target.value })}
            options={hungerRateOptions}
            ariaLabel="Thirst rate"
          />
        </Row>

        <Row
          icon={Bell}
          label="Notify when thirsty"
          hint="Show a gentle thirst alert bubble"
        >
          <Toggle
            checked={settings.thirstNotify !== false}
            onChange={(e) => saveSettingsPatch({ thirstNotify: e.target.checked })}
            ariaLabel="Notify when thirsty"
          />
        </Row>

        <Row
          icon={Droplet}
          label="Behavior when thirsty"
          hint="How your buddy acts when thirsty"
        >
          <Select
            value={settings.thirstBehavior || 'search-water'}
            onChange={(e) => saveSettingsPatch({ thirstBehavior: e.target.value })}
            options={thirstBehaviorOptions}
            ariaLabel="Behavior when thirsty"
          />
        </Row>

        <Row
          icon={Moon}
          label="Pause thirst while sleeping"
          hint={companion.sp('Do not increase thirst when the cat is sleeping')}
        >
          <Toggle
            checked={settings.thirstPauseSleeping !== false}
            onChange={(e) => saveSettingsPatch({ thirstPauseSleeping: e.target.checked })}
            ariaLabel="Pause thirst while sleeping"
          />
        </Row>
      </Card>

      <Card
        title={companion.sp("When {she's} ignored")}
        subtitle="Shared alerts when a hunger or thirst card is unanswered."
        icon={Bell}
      >
        <Row
          icon={Volume2}
          label={companion.sp('Meow when ignored')}
          hint={companion.sp('Meow if a hunger or thirst card is ignored (requires Cat voice enabled)')}
        >
          <Toggle
            checked={settings.needsMeowWhenIgnored !== false}
            onChange={(e) => saveSettingsPatch({ needsMeowWhenIgnored: e.target.checked })}
            ariaLabel={companion.sp('Meow when ignored')}
          />
        </Row>

        {companion.capabilities?.pounceAtCursor && (
          <Row
            icon={Hand}
            label="Swat at cursor when ignored"
            hint="Play a swat animation near the cursor when hunger or thirst is ignored"
          >
            <Toggle
              checked={Boolean(settings.needsSwatWhenIgnored)}
              onChange={(e) => saveSettingsPatch({ needsSwatWhenIgnored: e.target.checked })}
              ariaLabel="Swat at cursor when ignored"
            />
          </Row>
        )}
      </Card>

      <Card
        title="Mood System"
        subtitle="Your buddy's mood changes based on your activity and interactions."
        icon={Smile}
      >
        <Row
          icon={Smile}
          label="Enable mood system"
          hint="Let your buddy have dynamic moods based on activity"
        >
          <Toggle
            checked={settings.moodEnabled !== false}
            onChange={(e) => saveSettingsPatch({ moodEnabled: e.target.checked })}
            ariaLabel="Enable mood system"
          />
        </Row>

        <Row
          icon={Smile}
          label="Mood indicator"
          hint={companion.sp('Display mood icon near the cat')}
        >
          <Select
            value={settings.moodIndicator || 'hover'}
            onChange={(e) => saveSettingsPatch({ moodIndicator: e.target.value })}
            options={moodIndicatorOptions}
            disabled={settings.moodEnabled === false}
            ariaLabel="Mood indicator"
          />
        </Row>
      </Card>
    </MasonryGrid>
  )
}
