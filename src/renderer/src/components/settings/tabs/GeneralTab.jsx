import React from 'react'
import { Card, MasonryGrid, Row, Toggle, Slider } from '../ui'
import { Power, Pause, RefreshCw, Volume2, Volume, MessageSquare } from 'lucide-react'

export default function GeneralTab({ settings, saveSettingsPatch, capabilities }) {
  const autostartDisabled = capabilities?.autostart?.available === false
  const autostartHint = autostartDisabled
    ? (capabilities?.autostart?.reason || 'Available in the installed app')
    : 'Launch automatically on desktop login'

  const handlePauseToggle = (checked) => {
    saveSettingsPatch({ paused: checked })
    if (window.api?.setPaused) {
      window.api.setPaused(checked)
    }
  }

  return (
    <MasonryGrid>
      <Card title="App" icon={Power}>
        <Row
          icon={Power}
          label="Start with system"
          hint={autostartHint}
          className={autostartDisabled ? 'sb-row--disabled' : ''}
        >
          <Toggle
            checked={autostartDisabled ? false : Boolean(settings.autostart)}
            onChange={(e) => {
              if (!autostartDisabled) saveSettingsPatch({ autostart: e.target.checked })
            }}
            disabled={autostartDisabled}
            ariaLabel="Start with system"
          />
        </Row>
        <Row
          icon={Pause}
          label="Stay put"
          hint="Keep the cat in place and prevent autonomous walking"
        >
          <Toggle
            checked={Boolean(settings.stayPut ?? settings.paused)}
            onChange={(e) => handlePauseToggle(e.target.checked)}
            ariaLabel="Stay put"
          />
        </Row>
        <Row
          icon={RefreshCw}
          label="Check for updates automatically"
          hint="Check GitHub for new releases in the background"
        >
          <Toggle
            checked={settings.autoCheckUpdates !== false}
            onChange={(e) => saveSettingsPatch({ autoCheckUpdates: e.target.checked })}
            ariaLabel="Check for updates automatically"
          />
        </Row>
      </Card>

      <Card title="Sound Effects" icon={Volume2}>
        <Row
          icon={Volume2}
          label="Sound Effects"
          hint="Play sound effects for interactions"
        >
          <Toggle
            checked={Boolean(settings.soundEffects)}
            onChange={(e) => saveSettingsPatch({ soundEffects: e.target.checked })}
            ariaLabel="Sound Effects"
          />
        </Row>
        <Row
          icon={Volume}
          label="Volume"
          hint="Volume for sound effects"
        >
          <Slider
            value={settings.soundVolume ?? 70}
            min={0}
            max={100}
            step={1}
            unit="%"
            onChange={(e) => saveSettingsPatch({ soundVolume: Number(e.target.value) })}
            ariaLabel="Volume"
          />
        </Row>
        <Row
          icon={MessageSquare}
          label="Cat voice / meows"
          hint="Play meow sounds when interacting with the cat"
        >
          <Toggle
            checked={Boolean(settings.catVoiceSounds)}
            onChange={(e) => saveSettingsPatch({ catVoiceSounds: e.target.checked })}
            ariaLabel="Cat voice / meows"
          />
        </Row>
      </Card>
    </MasonryGrid>
  )
}
