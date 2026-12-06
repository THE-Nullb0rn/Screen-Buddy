import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'

function computeColumnCount(containerWidth, winWidth, itemCount, maxColumns) {
  const safeMax = Math.min(maxColumns, Math.max(1, itemCount || 1))
  const fitCols = Math.max(1, Math.floor((containerWidth + 16) / (340 + 16)))
  // Keep 1280x720 at up to 2 comfortable columns and >= 1500px wide up to 3 columns
  const widthCap = winWidth >= 1480 ? 3 : 2
  return Math.max(1, Math.min(safeMax, widthCap, fitCols))
}

function distributeItems(items, cols, getHeight) {
  const colHeights = new Array(cols).fill(0)
  const itemCols = []
  const buckets = Array.from({ length: cols }, () => [])

  items.forEach((child, idx) => {
    const k = String(child.key ?? idx)
    let shortest = 0
    for (let c = 1; c < cols; c++) {
      if (colHeights[c] < colHeights[shortest]) shortest = c
    }
    itemCols[idx] = shortest
    buckets[shortest].push({ child, key: k, idx })
    colHeights[shortest] += getHeight(k) + 16
  })

  return { buckets, itemCols }
}

export function MasonryGrid({ children, maxColumns = 3 }) {
  const containerRef = useRef(null)
  const itemRefs = useRef({})
  const committedRef = useRef({ cols: 0, count: 0, itemCols: null })
  const [measureCols, setMeasureCols] = useState(1)
  const [layout, setLayout] = useState({ ready: false, cols: 1, itemCols: null })

  const items = React.Children.toArray(children).filter(Boolean)

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return

    const resolveTargetCols = () => {
      const w = el.clientWidth || el.getBoundingClientRect().width || 0
      const winW = typeof window !== 'undefined' ? window.innerWidth : w
      const next = computeColumnCount(w, winW, items.length, maxColumns)
      // Stability guard: avoid bouncing column count near boundary (+/- 12px hysteresis)
      const prevCols = committedRef.current.cols
      if (prevCols > 0 && next !== prevCols) {
        const threshold = prevCols * (340 + 16) - 16
        if (next > prevCols && w < threshold + 340 + 12) {
          // Only promote when safely above threshold + hysteresis
          if (prevCols === 1 && w < 340 + 16 + 340 + 12) return prevCols
          if (prevCols === 2 && w < 340 * 3 + 32 + 12) return prevCols
        }
        if (next < prevCols && prevCols === 2 && w >= 696 - 12 && winW >= 901) {
          return prevCols
        }
        if (next < prevCols && prevCols === 3 && w >= 1052 - 12 && winW >= 1480) {
          return prevCols
        }
      }
      return next
    }

    const syncMeasureAndLock = () => {
      const targetCols = resolveTargetCols()
      if (targetCols !== measureCols) {
        setMeasureCols(targetCols)
        setLayout((prev) => (prev.ready ? { ready: false, cols: targetCols, itemCols: null } : prev))
        return
      }

      const prevCommitted = committedRef.current
      if (
        prevCommitted.cols === targetCols &&
        prevCommitted.count === items.length &&
        Array.isArray(prevCommitted.itemCols) &&
        prevCommitted.itemCols.length === items.length
      ) {
        if (!layout.ready || layout.cols !== targetCols) {
          setLayout({ ready: true, cols: targetCols, itemCols: prevCommitted.itemCols })
        }
        return
      }

      const measuredHeights = {}
      for (let idx = 0; idx < items.length; idx++) {
        const k = String(items[idx].key ?? idx)
        const node = itemRefs.current[k]
        measuredHeights[k] = node ? Math.round(node.getBoundingClientRect().height) : 220
      }

      const { itemCols } = distributeItems(
        items,
        targetCols,
        (k) => measuredHeights[k] || 220
      )
      committedRef.current = { cols: targetCols, count: items.length, itemCols }
      setLayout({ ready: true, cols: targetCols, itemCols })
    }

    syncMeasureAndLock()

    // Re-evaluate column count ONLY on container width / window resize (never card height resize)
    let lastWidth = el.clientWidth
    const onResize = () => {
      const nextW = el.clientWidth
      if (Math.abs(nextW - lastWidth) < 2) return
      lastWidth = nextW
      const nextCols = resolveTargetCols()
      if (nextCols !== committedRef.current.cols) {
        setMeasureCols(nextCols)
        setLayout({ ready: false, cols: nextCols, itemCols: null })
      }
    }

    const ro = new ResizeObserver(onResize)
    ro.observe(el)
    window.addEventListener('resize', onResize)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [items.length, maxColumns, measureCols, layout.ready, layout.cols]) // eslint-disable-line react-hooks/exhaustive-deps

  const activeCols = Math.max(1, Math.min(measureCols, items.length || 1))
  const buckets = Array.from({ length: activeCols }, () => [])

  if (layout.ready && Array.isArray(layout.itemCols) && layout.itemCols.length === items.length) {
    items.forEach((child, idx) => {
      const k = String(child.key ?? idx)
      const col = Math.min(activeCols - 1, Math.max(0, layout.itemCols[idx] || 0))
      buckets[col].push({ child, key: k })
    })
  } else {
    // Hidden pre-paint measurement pass at the exact target column count
    items.forEach((child, idx) => {
      const k = String(child.key ?? idx)
      buckets[idx % activeCols].push({ child, key: k })
    })
  }

  return (
    <div
      ref={containerRef}
      className={`sb-masonry ${items.length <= 1 ? 'sb-masonry--single' : ''}`}
      data-cols={activeCols}
      style={layout.ready ? undefined : { visibility: 'hidden' }}
    >
      {buckets.map((bucket, colIdx) => (
        <div key={colIdx} className="sb-masonry__col">
          {bucket.map(({ child, key }) => (
            <div
              key={key}
              className="sb-masonry__item"
              ref={(node) => {
                if (node) itemRefs.current[key] = node
                else delete itemRefs.current[key]
              }}
            >
              {child}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function IconTile({ icon: Icon, size = 18, className = '' }) {
  if (!Icon) return null
  return (
    <div className={`sb-icon-tile ${className}`} aria-hidden="true">
      <Icon size={size} className="sb-icon-tile__svg" />
    </div>
  )
}

export function Card({ title, subtitle, icon: Icon, children, className = '', headerRight = null }) {
  return (
    <section className={`sb-card ${className}`}>
      {(title || Icon || headerRight) && (
        <header className="sb-card__header">
          <div className="sb-card__title-group">
            {Icon && (
              <div className="sb-card__icon-badge" aria-hidden="true">
                <Icon size={18} className="sb-card__icon" />
              </div>
            )}
            <div className="sb-card__title-wrap">
              {title && <h3 className="sb-card__title">{title}</h3>}
              {subtitle && <p className="sb-card__subtitle">{subtitle}</p>}
            </div>
          </div>
          {headerRight && <div className="sb-card__header-right">{headerRight}</div>}
        </header>
      )}
      <div className="sb-card__content">{children}</div>
    </section>
  )
}

export function Row({ icon: Icon, label, hint, soon = false, children, className = '' }) {
  return (
    <div className={`sb-row ${soon ? 'sb-row--soon' : ''} ${className}`}>
      <div className="sb-row__info">
        {Icon && <IconTile icon={Icon} />}
        <div className="sb-row__text">
          <div className="sb-row__label-group">
            <span className="sb-row__label">{label}</span>
            {soon && <span className="sb-soon-pill">{typeof soon === 'string' ? soon : 'Soon'}</span>}
          </div>
          {hint && <span className="sb-row__hint">{hint}</span>}
        </div>
      </div>
      {children && <div className="sb-row__control">{children}</div>}
    </div>
  )
}

export function Select({ value, onChange, options = [], disabled = false, className = '', id, ariaLabel }) {
  return (
    <div className={`sb-select-wrap ${className}`}>
      <select
        id={id}
        className="sb-select"
        value={value}
        onChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown size={14} className="sb-select__chevron" aria-hidden="true" />
    </div>
  )
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  unit = '',
  disabled = false,
  ariaLabel,
}) {
  const [draftValue, setDraftValue] = useState(value ?? min ?? 0)
  const isDraggingRef = useRef(false)
  const prevValueRef = useRef(value)

  useEffect(() => {
    if (prevValueRef.current !== value) {
      prevValueRef.current = value
      setDraftValue(value ?? min ?? 0)
    }
  }, [value, min])

  const handleInput = (e) => {
    isDraggingRef.current = true
    setDraftValue(Number(e.target.value))
  }

  const commitValue = () => {
    if (!isDraggingRef.current && draftValue === value) return
    isDraggingRef.current = false
    if (onChange && draftValue !== value) {
      onChange({ target: { value: draftValue } })
    }
  }

  return (
    <div className="sb-slider-group">
      <input
        type="range"
        className="sb-slider"
        min={min}
        max={max}
        step={step}
        value={draftValue}
        onChange={handleInput}
        onPointerUp={commitValue}
        onKeyUp={commitValue}
        onBlur={commitValue}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <span className="sb-slider-value">
        {draftValue}
        {unit}
      </span>
    </div>
  )
}

export function Toggle({ checked, onChange, disabled = false, ariaLabel }) {
  return (
    <label className={`sb-toggle ${disabled ? 'sb-toggle--disabled' : ''}`}>
      <input
        type="checkbox"
        className="sb-toggle__input"
        checked={Boolean(checked)}
        onChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <span className="sb-toggle__track" aria-hidden="true">
        <span className="sb-toggle__thumb" />
      </span>
    </label>
  )
}

export function Button({
  variant = 'secondary',
  size = 'normal',
  children,
  onClick,
  disabled = false,
  className = '',
  type = 'button',
  ...props
}) {
  return (
    <button
      type={type}
      className={`sb-btn sb-btn--${variant} sb-btn--${size} ${className}`}
      onClick={onClick}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  )
}

export function TextInput({
  value,
  onChange,
  onBlur,
  onKeyDown,
  placeholder,
  type = 'text',
  disabled = false,
  maxLength,
  className = '',
  ...props
}) {
  return (
    <input
      type={type}
      className={`sb-input ${className}`}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      {...props}
    />
  )
}

export function NumberInput({
  value,
  onChange,
  onBlur,
  onKeyDown,
  min,
  max,
  disabled = false,
  className = '',
  ...props
}) {
  return (
    <input
      type="number"
      className={`sb-input sb-input--number ${className}`}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      min={min}
      max={max}
      disabled={disabled}
      {...props}
    />
  )
}

export function Kbd({ children, className = '' }) {
  return <kbd className={`sb-kbd ${className}`}>{children}</kbd>
}

export function StatusLine({ status = 'ok', message, children, className = '' }) {
  return (
    <div className={`sb-status-line sb-status-line--${status} ${className}`}>
      <span className="sb-status-line__dot" aria-hidden="true" />
      <span className="sb-status-line__text">{message || children}</span>
    </div>
  )
}
