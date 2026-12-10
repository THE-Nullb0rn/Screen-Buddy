import React from 'react'
import { Card, MasonryGrid, Row, Slider } from '../ui'
import { Cat, Dog, Maximize2, Eye, Gauge } from 'lucide-react'
import { COMPANION_LIST, useCompanion } from '../../../companions/index.js'

export default function AppearanceTab({ settings, saveSettingsPatch }) {
  const isLinux = window.api?.platform === 'linux'
  const companion = useCompanion(settings.companion)
  const CompanionIcon = companion.id === 'dog' ? Dog : Cat
  const currentSize = settings.catSize ?? 100
  const currentOpacity = settings.catOpacity ?? 100
  const currentSpeed = settings.catAnimationSpeed || 'normal'

  const sizeOptions = [50, 75, 100, 125, 150]
  const speedOptions = [
    { value: 'slow', label: 'Slow' },
    { value: 'normal', label: 'Normal' },
    { value: 'fast', label: 'Fast' },
  ]

  const handleSelectCompanion = (nextId) => {
    if (nextId === companion.id) return
    const nextComp = COMPANION_LIST.find((c) => c.id === nextId)
    const defaultStyle = nextComp?.styles?.[0]?.id
    saveSettingsPatch({
      companion: nextId,
      ...(defaultStyle ? { catStyle: defaultStyle } : {}),
    })
  }

  return (
    <MasonryGrid>
      <Card title={companion.sp('Cat Style')} subtitle="Choose your buddy's look." icon={CompanionIcon}>
        <Row
          icon={CompanionIcon}
          label="Companion"
          hint="Choose your active desktop companion"
        >
          <div className="sb-char-selector">
            {COMPANION_LIST.map((item) => {
              const Icon = item.id === 'dog' ? Dog : Cat
              const isSelected = companion.id === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sb-char-card ${isSelected ? 'sb-char-card--selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectCompanion(item.id)}
                >
                  <div className="sb-char-avatar">
                    <Icon size={22} />
                  </div>
                  <div className="sb-char-info">
                    <span className="sb-char-name">{item.displayName}</span>
                    <span className="sb-char-desc">{item.description}</span>
                  </div>
                </button>
              )
            })}
          </div>
        </Row>
      </Card>

      <Card title="Size & Opacity" icon={Maximize2}>
        <Row
          icon={Maximize2}
          label="Size"
          hint="Scale factor for the mascot overlay window"
          soon={isLinux ? 'Windows only' : true}
        >
          <div className="sb-segmented-group">
            {sizeOptions.map((sz) => (
              <button
                key={sz}
                type="button"
                className={`sb-segmented-btn ${currentSize === sz ? 'sb-segmented-btn--active' : ''}`}
                disabled={true}
                onClick={() => saveSettingsPatch({ catSize: sz })}
              >
                {sz}%
              </button>
            ))}
          </div>
        </Row>

        <Row
          icon={Eye}
          label="Opacity"
          hint={companion.sp('Adjust how transparent the cat appears on screen')}
        >
          <Slider
            value={currentOpacity}
            min={20}
            max={100}
            step={5}
            unit="%"
            onChange={(e) => saveSettingsPatch({ catOpacity: Number(e.target.value) })}
            ariaLabel={companion.sp('Cat Opacity')}
          />
        </Row>
      </Card>

      <Card title="Animation Speed" subtitle="Control how fast the animations play." icon={Gauge}>
        <Row
          icon={Gauge}
          label="Animation speed"
          hint="Control how fast sprite animations and transitions play"
        >
          <div className="sb-segmented-group">
            {speedOptions.map((spOption) => (
              <button
                key={spOption.value}
                type="button"
                className={`sb-segmented-btn ${currentSpeed === spOption.value ? 'sb-segmented-btn--active' : ''}`}
                onClick={() => saveSettingsPatch({ catAnimationSpeed: spOption.value })}
              >
                {spOption.label}
              </button>
            ))}
          </div>
        </Row>
      </Card>
    </MasonryGrid>
  )
}
