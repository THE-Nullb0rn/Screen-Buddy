import React, { useEffect, useRef, useState } from 'react'
import { Card, MasonryGrid, Row, Slider } from '../ui'
import { Cat, Check, Dog, Maximize2, Eye, Gauge } from 'lucide-react'
import { COMPANION_LIST, useCompanion } from '../../../companions/index.js'
import { computeFrameCropBox } from '../../../companions/spritePreview.js'

function CompanionIdlePhoto({ companion }) {
  const canvasRef = useRef(null)
  const [size, setSize] = useState({ width: 168, height: 152, ready: false })

  useEffect(() => {
    let cancelled = false
    const loader = companion?.stripLoaders?.idle
    if (typeof loader !== 'function') return undefined

    const animCfg = companion?.animsManifest?.animations?.idle || {}
    const cellW = animCfg.cellWidth || companion?.animsManifest?.cellWidth || 210
    const cellH = animCfg.cellHeight || companion?.animsManifest?.cellHeight || 300

    Promise.resolve(loader())
      .then((url) => {
        if (cancelled || !url) return
        const img = new Image()
        img.onload = () => {
          if (cancelled) return
          const off = document.createElement('canvas')
          off.width = cellW
          off.height = cellH
          const offCtx = off.getContext('2d')
          if (!offCtx) return
          offCtx.imageSmoothingEnabled = false
          offCtx.drawImage(img, 0, 0, cellW, cellH, 0, 0, cellW, cellH)
          const imageData = offCtx.getImageData(0, 0, cellW, cellH)
          const crop = computeFrameCropBox(imageData.data, cellW, cellH, {
            alphaThreshold: 20,
            padding: 4,
            targetHeightPx: 136,
          })

          setSize({ width: crop.drawW, height: crop.drawH, ready: true })
          requestAnimationFrame(() => {
            if (cancelled) return
            const canvas = canvasRef.current
            if (!canvas) return
            canvas.width = crop.drawW
            canvas.height = crop.drawH
            const ctx = canvas.getContext('2d')
            if (!ctx) return
            ctx.clearRect(0, 0, crop.drawW, crop.drawH)
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(
              off,
              crop.sx,
              crop.sy,
              crop.sw,
              crop.sh,
              0,
              0,
              crop.drawW,
              crop.drawH
            )
          })
        }
        img.src = url
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [companion])

  return (
    <div className="sb-companion-photo" aria-hidden="true">
      <canvas
        ref={canvasRef}
        width={size.width}
        height={size.height}
        className={`sb-companion-canvas ${size.ready ? 'sb-companion-canvas--ready' : ''}`}
      />
    </div>
  )
}

export default function AppearanceTab({ settings, saveSettingsPatch }) {
  const isLinux = window.api?.platform === 'linux'
  const companion = useCompanion(settings.companion)
  const CompanionIcon = companion.id === 'dog' ? Dog : Cat
  const currentSize = settings.catSize ?? 100
  const currentOpacity = settings.catOpacity ?? 100
  const currentSpeed = settings.catAnimationSpeed || 'normal'
  const optionRefs = useRef([])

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

  const handleRadioKeyDown = (e, index) => {
    let nextIdx = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (index + 1) % COMPANION_LIST.length
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (index - 1 + COMPANION_LIST.length) % COMPANION_LIST.length
    }
    if (nextIdx !== null) {
      e.preventDefault()
      const nextItem = COMPANION_LIST[nextIdx]
      if (nextItem) {
        handleSelectCompanion(nextItem.id)
        optionRefs.current[nextIdx]?.focus()
      }
    }
  }

  return (
    <MasonryGrid>
      <Card title="Companion" subtitle="Choose who lives on your screen." icon={CompanionIcon}>
        <div className="sb-companion-grid" role="radiogroup" aria-label="Companion">
          {COMPANION_LIST.map((item, idx) => {
            const isSelected = companion.id === item.id
            return (
              <button
                key={item.id}
                ref={(el) => { optionRefs.current[idx] = el }}
                type="button"
                role="radio"
                aria-checked={isSelected}
                tabIndex={isSelected ? 0 : -1}
                className={`sb-companion-card ${isSelected ? 'sb-companion-card--selected' : ''}`}
                onClick={() => handleSelectCompanion(item.id)}
                onKeyDown={(e) => handleRadioKeyDown(e, idx)}
              >
                {isSelected && (
                  <span className="sb-companion-check" aria-hidden="true">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
                <CompanionIdlePhoto companion={item} />
                <div className="sb-companion-info">
                  <span className="sb-companion-name">{item.displayName}</span>
                  <span className="sb-companion-desc">{item.description}</span>
                </div>
              </button>
            )
          })}
        </div>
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
