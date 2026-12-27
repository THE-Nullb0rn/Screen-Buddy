import React, { useEffect, useRef, useState } from 'react'
import { Card, MasonryGrid, Row, Slider } from '../ui'
import { Cat, Check, Dog, Maximize2, Eye, Gauge } from 'lucide-react'
import { COMPANION_LIST, useCompanion } from '../../../companions/index.js'
import { computeFrameCropBox } from '../../../companions/spritePreview.js'

function CompanionIdlePhoto({ companion }) {
  const [preview, setPreview] = useState({ url: null, width: 168, height: 152, ready: false })
  const imgRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    const compId = companion?.id || 'unknown'
    const loader = companion?.stripLoaders?.idle
    console.log(`[preview] start companion=${compId} hasLoader=${typeof loader === 'function'}`)
    if (typeof loader !== 'function') return undefined

    const animCfg = companion?.animsManifest?.animations?.idle || {}
    const cellW = animCfg.cellWidth || companion?.animsManifest?.cellWidth || 210
    const cellH = animCfg.cellHeight || companion?.animsManifest?.cellHeight || 300

    Promise.resolve(loader())
      .then((url) => {
        console.log(`[preview] loader resolved companion=${compId} cancelled=${cancelled} url=${url ? String(url).slice(0, 80) : 'null'}`)
        if (cancelled || !url) return
        const img = new Image()
        img.onerror = (err) => {
          console.warn(`[preview] image load ERROR companion=${compId} err=${err?.type || err}`)
        }
        img.onload = () => {
          console.log(`[preview] image loaded companion=${compId} natural=${img.naturalWidth}x${img.naturalHeight} cell=${cellW}x${cellH} cancelled=${cancelled}`)
          if (cancelled) return
          try {
            const off = document.createElement('canvas')
            off.width = cellW
            off.height = cellH
            const offCtx = off.getContext('2d')
            if (!offCtx) {
              console.warn(`[preview] no offscreen 2d context companion=${compId}`)
              return
            }
            offCtx.imageSmoothingEnabled = false
            offCtx.drawImage(img, 0, 0, cellW, cellH, 0, 0, cellW, cellH)
            const imageData = offCtx.getImageData(0, 0, cellW, cellH)
            const crop = computeFrameCropBox(imageData.data, cellW, cellH, {
              alphaThreshold: 20,
              padding: 4,
              targetHeightPx: 136,
            })
            console.log(`[preview] crop companion=${compId} ${JSON.stringify(crop)}`)

            const out = document.createElement('canvas')
            out.width = crop.drawW
            out.height = crop.drawH
            const outCtx = out.getContext('2d')
            if (!outCtx) return
            outCtx.imageSmoothingEnabled = false
            outCtx.drawImage(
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
            const dataUrl = out.toDataURL('image/png')
            console.log(`[preview] dataUrl companion=${compId} len=${dataUrl?.length || 0} cancelled=${cancelled}`)
            if (!cancelled) {
              setPreview({ url: dataUrl, width: crop.drawW, height: crop.drawH, ready: true })
            }
          } catch (err) {
            console.warn(`[preview] draw/toDataURL ERROR companion=${compId} err=${err?.message || err}`)
          }
        }
        img.src = url
      })
      .catch((err) => {
        console.warn(`[preview] loader REJECTED companion=${compId} err=${err?.message || err}`)
      })

    return () => {
      cancelled = true
    }
  }, [companion])

  useEffect(() => {
    if (!preview.url || !imgRef.current) return
    const compId = companion?.id || 'unknown'
    requestAnimationFrame(() => {
      const el = imgRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const cs = window.getComputedStyle(el)
      console.log(`[preview] dom companion=${compId} rect=${Math.round(rect.width)}x${Math.round(rect.height)} natural=${el.naturalWidth}x${el.naturalHeight} complete=${el.complete} opacity=${cs.opacity} visibility=${cs.visibility} display=${cs.display}`)
    })
  }, [preview, companion])

  return (
    <div className="sb-companion-photo" aria-hidden="true">
      {preview.url ? (
        <img
          ref={imgRef}
          src={preview.url}
          width={preview.width}
          height={preview.height}
          alt=""
          className={`sb-companion-canvas ${preview.ready ? 'sb-companion-canvas--ready' : ''}`}
        />
      ) : (
        <div style={{ width: preview.width, height: preview.height }} />
      )}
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
