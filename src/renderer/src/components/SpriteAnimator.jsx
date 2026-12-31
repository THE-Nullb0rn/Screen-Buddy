import React, { useEffect, useRef, useState, useCallback } from 'react'
import { COMPANION_LIST, getCompanion, resolveCompanionAnim } from '../companions/index.js'
import { buildCareFramePlan } from '../movementInvariants.js'
import './SpriteAnimator.css'

const defaultCat = getCompanion('cat')

// Log fallback animations (no headphone strip) once at startup in dev
if (typeof window !== 'undefined' && defaultCat.animsManifest?.animations) {
  const normalKeys = Object.keys(defaultCat.animsManifest.animations)
  const hpKeys = new Set(Object.keys(defaultCat.animsManifest.headphones || {}))
  const fallbackIds = normalKeys.filter((k) => !hpKeys.has(k)).sort()
  console.log('[headphones] Fallback animations (no headphone strip):', fallbackIds.join(', '))
}

// ── LRU strip image cache (pinned core anims never evicted, inactive unpinned evicted) ──
const stripCache = new Map() // url -> Image
const stripUrlCache = new Map() // `${companionId}:${animName}` -> Promise<string>
const pinnedUrls = new Set()
const activeUrls = new Set()

const preloadedCompanions = new Set()
export function preloadCommonAnimations(companionId = 'cat') {
  const cId = getCompanion(companionId).id
  if (preloadedCompanions.has(cId)) return
  preloadedCompanions.add(cId)
  ;['idle', 'walk'].forEach((name) => {
    try {
      loadStripUrl(name, false, cId)
        .then((url) => {
          if (url) {
            pinnedUrls.add(url)
            loadStripImage(url).catch(() => {})
          }
        })
        .catch(() => {})
    } catch (_) {
      // ignore
    }
  })
}

const hpPreloadedCompanions = new Set()
export function preloadHeadphoneAnimations(companionId = 'cat') {
  const companion = getCompanion(companionId)
  if (!companion.capabilities?.headphones) return
  if (hpPreloadedCompanions.has(companion.id)) return
  hpPreloadedCompanions.add(companion.id)
  ;['idle', 'walk'].forEach((name) => {
    try {
      loadStripUrl(name, true, companion.id)
        .then((url) => {
          if (url) {
            loadStripImage(url).catch(() => {})
          }
        })
        .catch(() => {})
    } catch (_) {
      // ignore
    }
  })
}

export function loadStripUrl(animName, useHeadphones = false, companionId = 'cat') {
  const companion = getCompanion(companionId)
  const isHp = Boolean(useHeadphones && companion.capabilities?.headphones && companion.animsManifest?.headphones?.[animName])
  const cacheKey = isHp ? `${companion.id}:hp:${animName}` : `${companion.id}:${animName}`
  if (stripUrlCache.has(cacheKey)) return stripUrlCache.get(cacheKey)
  const loader = isHp ? companion.hpStripLoaders?.[animName] : companion.stripLoaders?.[animName]
  if (!loader) return Promise.resolve(null)
  const p = loader().then((mod) => (typeof mod === 'string' ? mod : mod?.default || mod))
  stripUrlCache.set(cacheKey, p)
  return p
}

export function loadStripImage(url) {
  if (!url) return Promise.resolve(null)
  if (stripCache.has(url)) {
    const img = stripCache.get(url)
    stripCache.delete(url)
    stripCache.set(url, img)
    if (img.complete && img.naturalWidth > 0) return Promise.resolve(img)
  }
  return new Promise((resolve) => {
    let img = stripCache.get(url)
    if (!img) {
      img = new Image()
      stripCache.set(url, img)
      // Evict oldest unpinned, inactive if cache exceeds limit
      const MAX_CACHE_SIZE = 16
      if (stripCache.size > MAX_CACHE_SIZE) {
        for (const [key, cachedImg] of stripCache.entries()) {
          if (stripCache.size <= MAX_CACHE_SIZE) break
          if (key === url || pinnedUrls.has(key) || activeUrls.has(key)) continue
          if (cachedImg && cachedImg !== img) {
            cachedImg.src = ''
          }
          stripCache.delete(key)
        }
      }
      img.src = url
    }
    if (img.complete && img.naturalWidth > 0) {
      if (img.decode) {
        img.decode().then(() => resolve(img)).catch(() => resolve(img))
      } else {
        resolve(img)
      }
    } else {
      img.onload = () => {
        if (img.decode) {
          img.decode().then(() => resolve(img)).catch(() => resolve(img))
        } else {
          resolve(img)
        }
      }
      img.onerror = () => resolve(null)
    }
  })
}

const missingStripLogged = new Set()

export function getFallbackStripCandidates(companionId, failedAnimName) {
  const companion = getCompanion(companionId)
  const anims = companion.animsManifest?.animations || {}
  const loaders = companion.stripLoaders || {}
  const preferred = ['idle', 'sitwag', 'pet', 'bark', 'walk', ...Object.keys(loaders)]
  const seen = new Set()
  const candidates = []
  for (const name of preferred) {
    if (!name || name === failedAnimName || seen.has(name)) continue
    seen.add(name)
    if (loaders[name] && anims[name]) {
      candidates.push(name)
    }
  }
  return candidates
}

export async function loadStripWithFallback(
  animName,
  useHeadphones = false,
  companionId = 'cat',
  { urlLoader = loadStripUrl, imageLoader = loadStripImage, logOnce = true } = {}
) {
  const companion = getCompanion(companionId)
  const anims = companion.animsManifest?.animations || {}
  const hpAnims = companion.animsManifest?.headphones || {}

  const tryLoad = async (targetAnim, targetHp) => {
    const url = await urlLoader(targetAnim, targetHp, companion.id)
    if (!url) return null
    const img = await imageLoader(url)
    if (!img) return null
    const config = targetHp ? hpAnims[targetAnim] : anims[targetAnim]
    return {
      type: 'strip',
      animName: targetAnim,
      isHeadphones: Boolean(targetHp),
      config: config || anims[targetAnim] || null,
      url,
      img,
      isFallback: false,
    }
  }

  const primary = await tryLoad(animName, useHeadphones)
  if (primary) return primary

  if (useHeadphones) {
    const nonHp = await tryLoad(animName, false)
    if (nonHp) return { ...nonHp, isFallback: true }
  }

  const logMissing = (fallbackName) => {
    const key = `${companion.id}:${animName}`
    if (!logOnce || !missingStripLogged.has(key)) {
      if (logOnce) missingStripLogged.add(key)
      console.warn(`[sprite] MISSING strip companion=${companion.id} name=${animName} fallback=${fallbackName}`)
    }
  }

  const candidates = getFallbackStripCandidates(companion.id, animName)
  for (const cand of candidates) {
    const res = await tryLoad(cand, false)
    if (res) {
      logMissing(cand)
      return { ...res, isFallback: true }
    }
  }

  if (companion.defaultSheetSrc) {
    logMissing('legacy-sheet')
    return {
      type: 'sheet',
      animName,
      isHeadphones: false,
      sheetSrc: companion.defaultSheetSrc,
      isFallback: true,
    }
  }

  logMissing('none')
  return null
}

let spriteSelfCheckStarted = false
export async function runSpriteSelfCheck() {
  const checkSet = async (companion, anims, useHeadphones) => {
    const defaultCellWidth = companion.animsManifest?.cellWidth || 0
    let ok = 0
    const missing = []
    const badWidth = []

    for (const [name, cfg] of Object.entries(anims)) {
      const url = await loadStripUrl(name, useHeadphones, companion.id)
      if (!url) {
        missing.push(name)
        continue
      }
      const img = await loadStripImage(url)
      if (!img || !img.naturalWidth) {
        missing.push(name)
        continue
      }
      const expectedWidth = (cfg.frames || 1) * (cfg.cellWidth || defaultCellWidth)
      if (expectedWidth > 0 && img.naturalWidth !== expectedWidth) {
        badWidth.push(`${name}(${img.naturalWidth}!=${expectedWidth})`)
        continue
      }
      ok += 1
    }

    return { ok, missing, badWidth }
  }

  const results = []
  for (const companion of COMPANION_LIST) {
    const anims = companion.animsManifest?.animations || {}
    const normalRes = await checkSet(companion, anims, false)
    console.log(
      `[sprite-check] companion=${companion.id} ok=${normalRes.ok} missing=[${normalRes.missing.join(',')}] badWidth=[${normalRes.badWidth.join(',')}]`
    )

    const hpAnims = companion.animsManifest?.headphones || {}
    let hpRes = null
    if (Object.keys(hpAnims).length > 0) {
      hpRes = await checkSet(companion, hpAnims, true)
      console.log(
        `[sprite-check] companion=${companion.id} headphones ok=${hpRes.ok} missing=[${hpRes.missing.join(',')}] badWidth=[${hpRes.badWidth.join(',')}]`
      )
    }

    results.push({ companionId: companion.id, ...normalRes, headphones: hpRes })
  }
  return results
}

if (typeof window !== 'undefined' && !spriteSelfCheckStarted) {
  spriteSelfCheckStarted = true
  setTimeout(() => {
    runSpriteSelfCheck().catch(() => {})
  }, 500)
}

// Shared image cache for old sheets
const sheetCache = new Map()
function getOldSheetImage(src, onLoaded) {
  let img = sheetCache.get(src)
  if (img && img.complete && img.naturalWidth > 0) {
    onLoaded(img)
    return () => {}
  }
  if (!img) {
    img = new Image()
    sheetCache.set(src, img)
    img.src = src
  }
  const listener = () => onLoaded(img)
  if (img.complete && img.naturalWidth > 0) {
    listener()
    return () => {}
  }
  img.addEventListener('load', listener, { once: true })
  return () => {
    img.removeEventListener('load', listener)
  }
}

export const SPEED_FACTORS = {
  slow: 0.75,
  normal: 1,
  fast: 2,
}

// Draw-time / display vertical offsets for animations that need headroom adjustment
export const DISPLAY_OFFSET_Y = {
  fall: 34,
}

// Draw-time / display horizontal offsets for animations that need edge alignment (px at cell scale)
export const DISPLAY_OFFSET_X = {
  knockoff: 42,
}

// 40-entry ring buffer tracer for sprite draw calls
export const drawTracer = []
const MAX_TRACER_SIZE = 40

export function resolveAnimation(name, useHeadphones = false, companionId = 'cat') {
  const companion = getCompanion(companionId)
  const manifest = companion.animsManifest
  const legacyManifest = companion.defaultManifest

  if (!name) {
    return {
      type: 'strip',
      name: 'idle',
      isHeadphones: false,
      config: manifest?.animations?.idle,
      fpsMultiplier: 1,
      companionId: companion.id,
    }
  }

  const { anim: animName, fpsMultiplier, mode: aliasMode } = resolveCompanionAnim(companion.id, name)

  // Headphone strip lookup with clean fallback (cat only)
  if (useHeadphones && companion.capabilities?.headphones && manifest?.headphones?.[animName]) {
    const hpStrip = manifest.headphones[animName]
    return {
      type: 'strip',
      name: animName,
      isHeadphones: true,
      config: aliasMode ? { ...hpStrip, mode: aliasMode } : hpStrip,
      fpsMultiplier,
      companionId: companion.id,
    }
  }

  if (animName === 'idle-old' && legacyManifest) {
    return { type: 'sheet', name: 'idle-old', fpsMultiplier, companionId: companion.id }
  }

  // Check per-animation strip
  const strip = manifest?.animations?.[animName]
  if (strip) {
    return {
      type: 'strip',
      name: animName,
      isHeadphones: false,
      config: aliasMode ? { ...strip, mode: aliasMode } : strip,
      fpsMultiplier,
      companionId: companion.id,
    }
  }

  // Fall back to old sheet (cat only)
  if (legacyManifest?.animations?.[name]) {
    return { type: 'sheet', name, fpsMultiplier: 1, companionId: companion.id }
  }
  if (legacyManifest?.animations?.[animName]) {
    return { type: 'sheet', name: animName, fpsMultiplier, companionId: companion.id }
  }

  return {
    type: 'strip',
    name: 'idle',
    isHeadphones: false,
    config: manifest?.animations?.idle,
    fpsMultiplier: 1,
    companionId: companion.id,
  }
}

export function getAssetKey(resolved, customSheet = null) {
  if (!resolved) return 'strip:cat:idle'
  const cId = resolved.companionId || 'cat'
  const fpsSuffix = resolved.fpsMultiplier && resolved.fpsMultiplier !== 1 ? `@${resolved.fpsMultiplier}` : ''
  if (resolved.type === 'strip') {
    return resolved.isHeadphones
      ? `strip:${cId}:hp:${resolved.name}${fpsSuffix}`
      : `strip:${cId}:${resolved.name}${fpsSuffix}`
  }
  const sheetName = customSheet ? 'custom' : (resolved.name || 'default')
  return `sheet:${cId}:${sheetName}${fpsSuffix}`
}

export const HOLD_MS = 2500
export const HOLD_EXEMPT_ANIMS = new Set(['sleep', 'drag', 'fall'])

export function createHoldWatchdog({
  holdMs = HOLD_MS,
  exemptAnims = HOLD_EXEMPT_ANIMS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onFire = null,
  onExempt = null,
  logger = console,
} = {}) {
  let timerId = null
  let lastExemptKey = null

  function cancel() {
    if (timerId !== null) {
      clearTimer(timerId)
      timerId = null
    }
    lastExemptKey = null
  }

  function notifyOnceEnded({ companionId = 'cat', animName = 'idle', isExempt = false } = {}) {
    if (timerId !== null) {
      clearTimer(timerId)
      timerId = null
    }

    if (isExempt || exemptAnims.has(animName)) {
      const key = `${companionId}:${animName}`
      if (lastExemptKey !== key) {
        lastExemptKey = key
        logger?.log?.(`[sprite-hold] companion=${companionId} anim=${animName} exempt`)
        onExempt?.({ companionId, animName })
      }
      return 'exempt'
    }

    lastExemptKey = null
    timerId = setTimer(() => {
      timerId = null
      logger?.log?.(`[sprite-hold] companion=${companionId} anim=${animName} held_ms=${holdMs} -> idle`)
      onFire?.({ companionId, animName, heldMs: holdMs })
    }, holdMs)
    return 'scheduled'
  }

  return {
    notifyOnceEnded,
    cancel,
    isScheduled: () => timerId !== null,
  }
}

/**
 * Pure frame-advance step for unit testing and frame-loop consistency.
 */
export function advanceFrameIndex(currentIdx, totalFrames, isLoop) {
  const tf = Math.max(1, totalFrames || 1)
  const next = currentIdx + 1
  if (next >= tf) {
    return isLoop ? { nextIdx: 0, ended: false, looped: true } : { nextIdx: tf - 1, ended: true, looped: false }
  }
  return { nextIdx: next, ended: false, looped: false }
}

/**
 * Custom hook to drive frame stepping based on manifest or strip config
 */
export function useSpriteAnimation({
  animation = 'idle',
  companionId = 'cat',
  assetKey,
  manifest = defaultCat.defaultManifest,
  stripConfig = null,
  fpsMultiplier = 1,
  loop: propLoop,
  onAnimationEnd,
  onBoundary,
  speed = 'normal',
  speedRef = null,
  onCycleFrame = null,
  fpsCap = 60,
  idlePaused = false,
}) {
  const isStrip = Boolean(stripConfig)
  const carePlan = (isStrip && (animation === 'eat' || animation === 'drink'))
    ? buildCareFramePlan(companionId, animation, stripConfig?.fps || 3)
    : null
  let totalFrames = 1
  let fps = 1
  let loop = true
  let frameDurations = null

  if (carePlan) {
    totalFrames = carePlan.frames.length
    fps = 1000 / Math.max(1, carePlan.frameDurationMs)
    loop = false
  } else if (isStrip) {
    totalFrames = stripConfig.frames || 1
    fps = (stripConfig.fps || 1) * (fpsMultiplier || 1)
    loop = propLoop !== undefined ? propLoop : (stripConfig.mode === 'loop')
  } else if (manifest?.animations) {
    const sheetAnimName = animation === 'idle-old' ? 'idle' : animation
    const baseConfig = manifest.animations[sheetAnimName] || manifest.animations.idle || { frames: [0], fps: 1, loop: true }
    totalFrames = baseConfig.frames.length
    fps = (baseConfig.fps || 1) * (fpsMultiplier || 1)
    loop = propLoop !== undefined ? propLoop : baseConfig.loop
    frameDurations = baseConfig.frameDurations || null
  }

  const [frameIndex, setFrameIndex] = useState(0)

  const animRef = useRef({ totalFrames, fps, loop, frameDurations, isStrip })
  animRef.current = { totalFrames, fps, loop, frameDurations, isStrip }

  const switchKey = assetKey || animation
  const currentKeyRef = useRef(switchKey)
  const currentAnimationRef = useRef(animation)
  currentAnimationRef.current = animation
  const isAnimSwitch = currentKeyRef.current !== switchKey
  const activeFrameIndex = isAnimSwitch ? 0 : frameIndex
  const onEndRef = useRef(onAnimationEnd)
  const onBoundaryRef = useRef(onBoundary)
  const onCycleFrameRef = useRef(onCycleFrame)
  const extSpeedRefRef = useRef(speedRef)
  const frameIndexRef = useRef(0)
  const speedFactorRef = useRef(1)
  const fpsCapRef = useRef(fpsCap)
  const idleBlinkStateRef = useRef({
    openDuration: 3000 + Math.random() * 3000,
    blinkDuration: 120 + Math.random() * 60,
    doubleBlinkPending: false,
    isSecondBlinkOpen: false,
  })

  onEndRef.current = onAnimationEnd
  onBoundaryRef.current = onBoundary
  onCycleFrameRef.current = onCycleFrame
  extSpeedRefRef.current = speedRef
  speedFactorRef.current = typeof speed === 'number' ? speed : (SPEED_FACTORS[speed] || 1)
  fpsCapRef.current = fpsCap
  const isNumericSpeed = typeof speed === 'number' || Boolean(speedRef)

  useEffect(() => {
    if (currentKeyRef.current !== switchKey) {
      currentKeyRef.current = switchKey
      frameIndexRef.current = 0
      setFrameIndex(0)
      if (animation === 'idle' || animation === 'idle-old') {
        idleBlinkStateRef.current = {
          openDuration: 3000 + Math.random() * 3000,
          blinkDuration: 120 + Math.random() * 60,
          doubleBlinkPending: false,
          isSecondBlinkOpen: false,
        }
      }
    }
  }, [switchKey, animation])

  useEffect(() => {
    if (idlePaused) return undefined

    let timerId = null
    let rafId = null
    let isCancelled = false
    let expectedNextTime = performance.now()

    const getFrameDuration = (idx, overrideFactor = null) => {
      const { totalFrames: tf, fps: fRate, frameDurations: fDurs, isStrip: sMode } = animRef.current
      const rawFactor = overrideFactor !== null ? overrideFactor : speedFactorRef.current
      const speedFactor = rawFactor > 0 ? rawFactor : 0
      if (speedFactor <= 0) return Infinity
      let rawDuration
      const isTwoFrameIdle = !sMode && (currentAnimationRef.current === 'idle' || currentAnimationRef.current === 'idle-old') && tf === 2
      if (isTwoFrameIdle) {
        if (idx === 0) {
          rawDuration = idleBlinkStateRef.current.isSecondBlinkOpen
            ? 120 + Math.random() * 50
            : idleBlinkStateRef.current.openDuration
        } else {
          rawDuration = idleBlinkStateRef.current.blinkDuration
        }
      } else {
        rawDuration = fDurs
          ? (fDurs[idx] ?? (1000 / (fRate || 1)))
          : (1000 / (fRate || 1))
      }
      let duration = rawDuration / speedFactor
      const cap = fpsCapRef.current || 60
      const minInterval = 1000 / cap
      if (duration < minInterval) {
        duration = minInterval
      }
      return Math.max(1, duration)
    }

    if (isNumericSpeed && animRef.current.loop) {
      let lastNow = performance.now()
      let framePhase = 0
      const stepPhase = (now) => {
        rafId = null
        if (isCancelled) return
        if (typeof window !== 'undefined' && window.__sbPerfCounters) {
          window.__sbPerfCounters.rafTicks++
        }
        const dt = Math.max(0, Math.min(100, now - lastNow))
        lastNow = now

        const extRef = extSpeedRefRef.current
        const factor = extRef ? (extRef.current ?? 0) : (speedFactorRef.current ?? 0)
        if (factor > 0) {
          const { totalFrames: tf } = animRef.current
          const frameMs = getFrameDuration(frameIndexRef.current, factor)
          if (Number.isFinite(frameMs) && frameMs > 0) {
            framePhase += dt / frameMs
            if (framePhase >= 1) {
              const steps = Math.floor(framePhase)
              framePhase -= steps
              let idx = frameIndexRef.current
              for (let s = 0; s < steps; s++) {
                idx += 1
                if (idx >= tf) {
                  idx = 0
                  onBoundaryRef.current?.('loop')
                }
                onCycleFrameRef.current?.(1 / tf)
              }
              if (idx !== frameIndexRef.current) {
                frameIndexRef.current = idx
                setFrameIndex(idx)
              }
            }
          }
        }
        rafId = requestAnimationFrame(stepPhase)
      }
      rafId = requestAnimationFrame(stepPhase)
      return () => {
        isCancelled = true
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
      }
    }

    const scheduleWake = (delay) => {
      if (isCancelled) return
      if (timerId !== null) {
        clearTimeout(timerId)
        timerId = null
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }

      const clampedDelay = Math.max(0, delay)
      if (clampedDelay > 4) {
        timerId = setTimeout(() => {
          timerId = null
          if (isCancelled) return
          rafId = requestAnimationFrame(step)
        }, clampedDelay - 4)
      } else {
        rafId = requestAnimationFrame(step)
      }
    }

    const step = (now) => {
      rafId = null
      if (isCancelled) return

      if (typeof window !== 'undefined' && window.__sbPerfCounters) {
        window.__sbPerfCounters.rafTicks++
      }

      const { totalFrames: tf, loop: isLoop, isStrip: sMode } = animRef.current
      let idx = Math.min(frameIndexRef.current, Math.max(0, tf - 1))
      const isTwoFrameIdle = !sMode && (currentAnimationRef.current === 'idle' || currentAnimationRef.current === 'idle-old') && tf === 2

      const next = idx + 1
      if (next >= tf) {
        if (isLoop) {
          idx = 0
          if (isTwoFrameIdle) {
            if (idleBlinkStateRef.current.doubleBlinkPending) {
              idleBlinkStateRef.current.isSecondBlinkOpen = true
              idleBlinkStateRef.current.doubleBlinkPending = false
              idleBlinkStateRef.current.blinkDuration = 120 + Math.random() * 60
            } else {
              idleBlinkStateRef.current.isSecondBlinkOpen = false
              idleBlinkStateRef.current.openDuration = 3000 + Math.random() * 3000
              idleBlinkStateRef.current.blinkDuration = 120 + Math.random() * 60
              idleBlinkStateRef.current.doubleBlinkPending = Math.random() < 0.2
            }
          }
          onBoundaryRef.current?.('loop')
        } else {
          // Mode "once": hold the last frame and notify end
          idx = tf - 1
          if (idx !== frameIndexRef.current) {
            frameIndexRef.current = idx
            setFrameIndex(idx)
          }
          onEndRef.current?.(currentAnimationRef.current)
          onBoundaryRef.current?.('end')
          return
        }
      } else {
        idx = next
      }

      if (idx !== frameIndexRef.current) {
        frameIndexRef.current = idx
        setFrameIndex(idx)
      }

      const duration = getFrameDuration(idx)
      if (Math.abs(now - expectedNextTime) > duration * 2) {
        expectedNextTime = now + duration
      } else {
        expectedNextTime += duration
      }
      const delay = expectedNextTime - performance.now()
      scheduleWake(delay)
    }

    // Schedule the wake for when the current frame duration expires
    const initialDuration = getFrameDuration(frameIndexRef.current)
    expectedNextTime = performance.now() + initialDuration
    scheduleWake(initialDuration)

    return () => {
      isCancelled = true
      if (timerId !== null) {
        clearTimeout(timerId)
        timerId = null
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
    }
  }, [switchKey, idlePaused, fpsCap, isNumericSpeed])

  let currentFrame = activeFrameIndex
  if (carePlan) {
    const safeIdx = Math.min(activeFrameIndex, carePlan.frames.length - 1)
    currentFrame = carePlan.frames[Math.max(0, safeIdx)] ?? 0
  } else if (!isStrip) {
    const sheetAnimName = animation === 'idle-old' ? 'idle' : animation
    const baseConfig = manifest.animations[sheetAnimName] || manifest.animations.idle || { frames: [0] }
    const safeIdx = Math.min(activeFrameIndex, baseConfig.frames.length - 1)
    currentFrame = baseConfig.frames[Math.max(0, safeIdx)] ?? baseConfig.frames[0] ?? 0
  } else {
    const safeIdx = Math.min(activeFrameIndex, totalFrames - 1)
    currentFrame = Math.max(0, safeIdx)
  }

  return {
    currentFrame,
    frameIndex,
    cellWidth: isStrip ? (stripConfig?.cellWidth || 210) : manifest.cellWidth,
    cellHeight: isStrip ? (stripConfig?.cellHeight || 300) : manifest.cellHeight,
    columns: isStrip ? (stripConfig?.frames || totalFrames) : manifest.columns,
    scale: manifest.scale || 0.6,
  }
}

const eyeShiftCache = new Map()
const MAX_EYE_SHIFT_CACHE = 24

function setEyeShiftCache(key, val) {
  if (eyeShiftCache.size >= MAX_EYE_SHIFT_CACHE) {
    const oldestKey = eyeShiftCache.keys().next().value
    eyeShiftCache.delete(oldestKey)
  }
  eyeShiftCache.set(key, val)
}

function getEyeShiftedCanvas(imageSrc, img, cellW, cellH, col, row, dx, dy, isStrip = false) {
  if (dx === 0 && dy === 0) return null
  const cacheKey = `${imageSrc}:${col},${row}:${dx},${dy}`
  if (eyeShiftCache.has(cacheKey)) {
    return eyeShiftCache.get(cacheKey)
  }

  const offscreen = document.createElement('canvas')
  offscreen.width = cellW
  offscreen.height = cellH
  const ctx = offscreen.getContext('2d')
  if (!ctx) return null

  ctx.imageSmoothingEnabled = false
  const sx = col * cellW
  const sy = row * cellH
  ctx.drawImage(img, sx, sy, cellW, cellH, 0, 0, cellW, cellH)

  const imgData = ctx.getImageData(0, 0, cellW, cellH)
  const data = imgData.data

  const furR = 0x28
  const furG = 0x2c
  const furB = 0x38

  const eyePixels = []

  if (isStrip) {
    // Clamp displacement to at most 1 source pixel horizontally and 1 vertically
    const shiftX = Math.max(-1, Math.min(1, dx))
    const shiftY = Math.max(-1, Math.min(1, dy))
    if (shiftX === 0 && shiftY === 0) {
      setEyeShiftCache(cacheKey, null)
      return null
    }

    // Collect green iris pixels to find iris region and iris color
    const greens = []
    let totalR = 0
    let totalG = 0
    let totalB = 0
    const maxY = Math.min(cellH - 1, 225)

    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x < cellW; x++) {
        const off = (y * cellW + x) * 4
        const a = data[off + 3]
        if (a < 100) continue
        const r = data[off]
        const g = data[off + 1]
        const b = data[off + 2]
        if (g > 60 && g > r * 1.15 && g > b * 1.15) {
          greens.push({ x, y })
          totalR += r
          totalG += g
          totalB += b
        }
      }
    }

    // Skip frames with fewer than 6 green pixels (closed eyes)
    if (greens.length < 6) {
      setEyeShiftCache(cacheKey, null)
      return null
    }

    const irisR = Math.round(totalR / greens.length)
    const irisG = Math.round(totalG / greens.length)
    const irisB = Math.round(totalB / greens.length)

    let minGx = cellW
    let maxGx = 0
    let minGy = cellH
    let maxGy = 0
    for (const gp of greens) {
      if (gp.x < minGx) minGx = gp.x
      if (gp.x > maxGx) maxGx = gp.x
      if (gp.y < minGy) minGy = gp.y
      if (gp.y > maxGy) maxGy = gp.y
    }

    // Find pupil pixels: dark pixels strictly within the iris bounding box (with 2px margin)
    const pupilPixels = []
    const boxMinX = Math.max(0, minGx - 2)
    const boxMaxX = Math.min(cellW - 1, maxGx + 2)
    const boxMinY = Math.max(0, minGy - 2)
    const boxMaxY = Math.min(maxY, maxGy + 2)

    for (let y = boxMinY; y <= boxMaxY; y++) {
      for (let x = boxMinX; x <= boxMaxX; x++) {
        const off = (y * cellW + x) * 4
        const a = data[off + 3]
        if (a < 100) continue
        const r = data[off]
        const g = data[off + 1]
        const b = data[off + 2]
        const isPupil = r < 30 && g < 35 && b < 55
        if (isPupil) {
          pupilPixels.push({ x, y, r, g, b, a })
        }
      }
    }

    if (pupilPixels.length === 0) {
      setEyeShiftCache(cacheKey, null)
      return null
    }

    // 1. Fill original pupil pixel positions with iris green color
    for (const pp of pupilPixels) {
      const off = (pp.y * cellW + pp.x) * 4
      data[off] = irisR
      data[off + 1] = irisG
      data[off + 2] = irisB
      data[off + 3] = 255
    }

    // 2. Draw pupil pixels shifted by (shiftX, shiftY)
    for (const pp of pupilPixels) {
      const nx = pp.x + shiftX
      const ny = pp.y + shiftY
      if (nx >= 0 && nx < cellW && ny >= 0 && ny < cellH) {
        const off = (ny * cellW + nx) * 4
        data[off] = pp.r
        data[off + 1] = pp.g
        data[off + 2] = pp.b
        data[off + 3] = pp.a
      }
    }

    ctx.putImageData(imgData, 0, 0)
    setEyeShiftCache(cacheKey, offscreen)
    return offscreen
  } else {
    // Old logic for old spritesheet
    const eyeBoxes = [
      { minX: 104, maxX: 145, minY: 191, maxY: 219 },
      { minX: 147, maxX: 172, minY: 193, maxY: 219 },
    ]

    for (const box of eyeBoxes) {
      for (let y = box.minY; y <= box.maxY; y++) {
        for (let x = box.minX; x <= box.maxX; x++) {
          const off = (y * cellW + x) * 4
          const a = data[off + 3]
          if (a < 100) continue
          const r = data[off]
          const g = data[off + 1]
          const b = data[off + 2]
          const isGreen = g > 60 && g > r * 1.15 && g > b * 1.15
          const isGleam = r > 150 && g > 150 && b < 120
          const isPupil = r < 30 && g < 35 && b < 55
          if (isGreen || isGleam || isPupil) {
            eyePixels.push({ x, y, r, g, b, a })
          }
        }
      }
    }
  }

  if (eyePixels.length === 0) {
    setEyeShiftCache(cacheKey, null)
    return null
  }

  for (const ep of eyePixels) {
    const off = (ep.y * cellW + ep.x) * 4
    data[off] = furR
    data[off + 1] = furG
    data[off + 2] = furB
    data[off + 3] = 255
  }

  for (const ep of eyePixels) {
    const nx = ep.x + dx
    const ny = ep.y + dy
    if (nx >= 0 && nx < cellW && ny >= 0 && ny < cellH) {
      const off = (ny * cellW + nx) * 4
      data[off] = ep.r
      data[off + 1] = ep.g
      data[off + 2] = ep.b
      data[off + 3] = ep.a
    }
  }

  ctx.putImageData(imgData, 0, 0)
  setEyeShiftCache(cacheKey, offscreen)
  return offscreen
}

/**
 * Reusable SpriteAnimator component
 */
export default function SpriteAnimator({
  animation = 'idle',
  companionId = 'cat',
  flipped = false,
  loop,
  useHeadphones = false,
  isDebug = false,
  manifest: propManifest,
  spritesheet,
  scale: propScale,
  className = '',
  style = {},
  onAnimationEnd,
  onShown,
  speed,
  animationSpeed,
  catAnimationSpeed,
  speedRef = null,
  onCycleFrame = null,
  eyeTracking = false,
  cursorOffset = null,
  fpsCap = 60,
  idlePaused = false,
  holdExempt = false,
  onHoldTimeout = null,
  onFrameDrawn = null,
  ...rest
}) {
  const companion = getCompanion(companionId)
  const manifest = propManifest || companion.defaultManifest || defaultCat.defaultManifest

  const canvasRef = useRef(null)
  const onShownRef = useRef(onShown)
  onShownRef.current = onShown
  const onFrameDrawnRef = useRef(onFrameDrawn)
  onFrameDrawnRef.current = onFrameDrawn
  const lastShownAssetKeyRef = useRef(null)

  const [holdFallbackIdle, setHoldFallbackIdle] = useState(false)
  const [playGeneration, setPlayGeneration] = useState(0)
  const holdExemptRef = useRef(holdExempt)
  holdExemptRef.current = holdExempt
  const onHoldTimeoutRef = useRef(onHoldTimeout)
  onHoldTimeoutRef.current = onHoldTimeout
  const companionIdRef = useRef(companion.id)
  companionIdRef.current = companion.id
  const loopRef = useRef(loop)
  const activeAnimNameRef = useRef(animation)

  const holdWatchdogRef = useRef(null)
  if (!holdWatchdogRef.current) {
    holdWatchdogRef.current = createHoldWatchdog({
      onFire: (info) => {
        setHoldFallbackIdle(true)
        onHoldTimeoutRef.current?.(info)
      },
    })
  }

  useEffect(() => {
    setHoldFallbackIdle(false)
    setPlayGeneration((g) => g + 1)
    holdWatchdogRef.current.cancel()
  }, [animation, companion.id])

  useEffect(() => {
    return () => holdWatchdogRef.current?.cancel()
  }, [])

  const effectiveAnim = holdFallbackIdle ? 'idle' : animation
  const effectiveLoop = holdFallbackIdle ? true : loop
  loopRef.current = effectiveLoop

  const desiredHeadphones = Boolean(useHeadphones)
  const desiredHeadphonesRef = useRef(desiredHeadphones)
  desiredHeadphonesRef.current = desiredHeadphones

  const [activeHeadphones, setActiveHeadphones] = useState(desiredHeadphones)
  const activeHeadphonesRef = useRef(activeHeadphones)
  activeHeadphonesRef.current = activeHeadphones

  // Adopt desiredHeadphones on animation change OR when desiredHeadphones changes while idle / stopped
  const prevAnimRef = useRef(animation)
  const isAnimPropSwitch = prevAnimRef.current !== animation
  const effectiveHeadphones = isAnimPropSwitch ? desiredHeadphones : activeHeadphones
  useEffect(() => {
    if (prevAnimRef.current !== animation) {
      prevAnimRef.current = animation
    }
    if (activeHeadphonesRef.current !== desiredHeadphones) {
      if (isAnimPropSwitch || !effectiveLoop || animation === 'idle' || animation === 'idle-old') {
        activeHeadphonesRef.current = desiredHeadphones
        setActiveHeadphones(desiredHeadphones)
      }
    }
  }, [animation, desiredHeadphones, isAnimPropSwitch, effectiveLoop])

  const handleBoundary = useCallback(() => {
    if (activeHeadphonesRef.current !== desiredHeadphonesRef.current) {
      activeHeadphonesRef.current = desiredHeadphonesRef.current
      setActiveHeadphones(desiredHeadphonesRef.current)
    }
  }, [])

  const handleAnimationEnd = useCallback((anim) => {
    if (activeHeadphonesRef.current !== desiredHeadphonesRef.current) {
      activeHeadphonesRef.current = desiredHeadphonesRef.current
      setActiveHeadphones(desiredHeadphonesRef.current)
    }
    if (!loopRef.current && effectiveAnim !== 'idle' && effectiveAnim !== 'idle-old') {
      holdWatchdogRef.current.notifyOnceEnded({
        companionId: companionIdRef.current,
        animName: anim || activeAnimNameRef.current || effectiveAnim,
        isExempt: Boolean(holdExemptRef.current),
      })
    }
    onAnimationEnd?.(anim)
  }, [onAnimationEnd, effectiveAnim])

  const targetResolved = resolveAnimation(effectiveAnim, effectiveHeadphones, companion.id)
  const targetAssetKey = getAssetKey(targetResolved, spritesheet)

  // Image references for seamless switching (no blank flash)
  const currentImgRef = useRef(null)
  const [activeAsset, setActiveAsset] = useState(() => {
    const initialResolved = resolveAnimation(effectiveAnim, effectiveHeadphones, companion.id)
    const initialIsStrip = initialResolved.type === 'strip'
    const initialKey = getAssetKey(initialResolved, spritesheet)
    return {
      animName: initialResolved.name,
      companionId: companion.id,
      isStrip: initialIsStrip,
      stripConfig: initialIsStrip ? initialResolved.config : null,
      fpsMultiplier: initialResolved.fpsMultiplier || 1,
      isHeadphones: Boolean(initialResolved.isHeadphones),
      image: null,
      imageKey: initialKey,
      assetKey: initialKey,
    }
  })

  // Preload core animations when switching companion
  useEffect(() => {
    preloadCommonAnimations(companion.id)
  }, [companion.id])

  // Load strip or old sheet
  useEffect(() => {
    let cancelled = false
    const targetResolvedAnim = resolveAnimation(effectiveAnim, effectiveHeadphones, companion.id)
    const targetIsStrip = targetResolvedAnim.type === 'strip'
    const targetName = targetResolvedAnim.name
    const targetConfig = targetIsStrip ? targetResolvedAnim.config : null
    const targetFpsMult = targetResolvedAnim.fpsMultiplier || 1
    const targetIsHp = Boolean(targetResolvedAnim.isHeadphones)
    const targetKey = getAssetKey(targetResolvedAnim, spritesheet)
    let registeredUrl = null

    let unsubSheet = null

    if (targetIsStrip) {
      if (targetIsHp) {
        preloadHeadphoneAnimations(companion.id)
      }
      loadStripWithFallback(targetName, targetIsHp, companion.id).then((res) => {
        if (cancelled || !res) return
        if (res.type === 'sheet') {
          const sheetSrc = spritesheet || res.sheetSrc || defaultCat.defaultSheetSrc
          unsubSheet = getOldSheetImage(sheetSrc, (img) => {
            if (cancelled || !img) return
            currentImgRef.current = img
            setActiveAsset({
              animName: res.animName,
              companionId: companion.id,
              isStrip: false,
              stripConfig: null,
              fpsMultiplier: 1,
              isHeadphones: false,
              image: img,
              imageKey: sheetSrc,
              assetKey: `${companion.id}:sheet:${sheetSrc}`,
            })
          })
          return
        }
        registeredUrl = res.url
        activeUrls.add(res.url)
        currentImgRef.current = res.img
        setActiveAsset({
          animName: res.animName,
          companionId: companion.id,
          isStrip: true,
          stripConfig: res.config || targetConfig,
          fpsMultiplier: res.isFallback ? 1 : targetFpsMult,
          isHeadphones: res.isHeadphones,
          image: res.img,
          imageKey: `${companion.id}:${res.animName}${res.isHeadphones ? ':hp' : ''}`,
          assetKey: res.isFallback ? `${companion.id}:fallback:${res.animName}` : targetKey,
        })
      })
    } else {
      const sheetSrc = spritesheet || companion.defaultSheetSrc || defaultCat.defaultSheetSrc
      unsubSheet = getOldSheetImage(sheetSrc, (img) => {
        if (cancelled || !img) return
        currentImgRef.current = img
        setActiveAsset({
          animName: targetName,
          companionId: companion.id,
          isStrip: false,
          stripConfig: null,
          fpsMultiplier: targetFpsMult,
          isHeadphones: false,
          image: img,
          imageKey: sheetSrc,
          assetKey: targetKey,
        })
      })
    }

    return () => {
      cancelled = true
      if (unsubSheet) unsubSheet()
      if (registeredUrl) activeUrls.delete(registeredUrl)
    }
  }, [effectiveAnim, spritesheet, effectiveHeadphones, companion.id, companion.defaultSheetSrc])

  const lastSpriteLogKeyRef = useRef(null)
  const targetCfg = targetResolved.type === 'strip'
    ? targetResolved.config
    : manifest?.animations?.[targetResolved.name === 'idle-old' ? 'idle' : targetResolved.name]
  const targetFramesCount = targetResolved.type === 'strip' ? (targetCfg?.frames || 1) : (targetCfg?.frames?.length || 1)
  const targetFpsVal = (targetCfg?.fps || 1) * (targetResolved.fpsMultiplier || 1)
  const targetModeVal = targetResolved.type === 'strip' ? (targetCfg?.mode || 'loop') : (targetCfg?.loop ? 'loop' : 'once')
  const targetResolvedName = targetResolved.name

  useEffect(() => {
    const logKey = `${companion.id}:${effectiveAnim}:${targetAssetKey}`
    if (lastSpriteLogKeyRef.current === logKey) return
    lastSpriteLogKeyRef.current = logKey
    console.log(
      `[sprite] companion=${companion.id} requested=${effectiveAnim} resolved=${targetResolvedName} frames=${targetFramesCount} fps=${targetFpsVal} mode=${targetModeVal} url=${targetAssetKey}`
    )
  }, [companion.id, effectiveAnim, targetAssetKey, targetResolvedName, targetFramesCount, targetFpsVal, targetModeVal])

  const lastLoggedRef = useRef({ anim: null, variant: null })
  useEffect(() => {
    const isDebugMode = Boolean(isDebug || (typeof window !== 'undefined' && window.__sbLife))
    if (!isDebugMode) return
    const currentAnim = activeAsset.animName
    const currentVariant = activeAsset.isHeadphones ? 'hp' : 'normal'
    if (lastLoggedRef.current.anim !== currentAnim || lastLoggedRef.current.variant !== currentVariant) {
      lastLoggedRef.current = { anim: currentAnim, variant: currentVariant }
      let reason = 'not_requested'
      if (activeAsset.isHeadphones) {
        reason = effectiveHeadphones ? 'active' : 'fallback'
      } else if (effectiveHeadphones && companion.capabilities?.headphones && !companion.animsManifest?.headphones?.[currentAnim]) {
        reason = 'no_hp_strip'
      }
      console.log(`[headphones] anim=${currentAnim} variant=${currentVariant} reason=${reason}`)
    }
  }, [activeAsset.animName, activeAsset.isHeadphones, isDebug, effectiveHeadphones, companion])

  let eyeDx = 0
  let eyeDy = 0
  if (eyeTracking && cursorOffset && typeof cursorOffset.x === 'number' && typeof cursorOffset.y === 'number') {
    const dist = Math.hypot(cursorOffset.x, cursorOffset.y)
    if (dist >= 40 && dist <= 750) {
      const nx = cursorOffset.x / dist
      const ny = cursorOffset.y / dist
      if (Math.abs(nx) > 0.35) {
        eyeDx = (Math.abs(nx) > 0.70 || (dist > 120 && Math.abs(nx) > 0.6))
          ? Math.sign(nx) * 2
          : Math.sign(nx) * 1
      }
      if (Math.abs(ny) > 0.4) {
        eyeDy = Math.sign(ny) * 1
      }
      if (flipped) {
        eyeDx = -eyeDx
      }
    }
  }

  const effectiveSpeed = catAnimationSpeed ?? animationSpeed ?? speed ?? 'normal'
  activeAnimNameRef.current = activeAsset.animName
  // Keep frame index continuous when swapping between normal & headphones variants of the same animation,
  // while bumping playGeneration on new animation requests so completed once-animations always restart.
  const animationFrameKey = activeAsset.isStrip
    ? `${activeAsset.companionId || 'cat'}:${activeAsset.animName}:${playGeneration}`
    : `${activeAsset.assetKey}:${playGeneration}`

  const { currentFrame, cellWidth, cellHeight, columns } = useSpriteAnimation({
    animation: activeAsset.animName,
    companionId: activeAsset.companionId || 'cat',
    assetKey: animationFrameKey,
    manifest,
    stripConfig: activeAsset.isStrip ? activeAsset.stripConfig : null,
    fpsMultiplier: activeAsset.fpsMultiplier || 1,
    loop: effectiveLoop,
    onAnimationEnd: handleAnimationEnd,
    onBoundary: handleBoundary,
    speed: effectiveSpeed,
    speedRef,
    onCycleFrame,
    fpsCap,
    idlePaused,
  })

  const scale = propScale ?? manifest.scale ?? 0.6
  const displayWidth = Math.round(cellWidth * scale)
  const displayHeight = Math.round(cellHeight * scale)

  const rawOffsetX = DISPLAY_OFFSET_X[activeAsset.animName] || 0
  const offsetX = Math.round(rawOffsetX * scale)
  const offsetY = DISPLAY_OFFSET_Y[activeAsset.animName] || 0

  // Draw current frame to canvas
  useEffect(() => {
    if (idlePaused) return

    const canvas = canvasRef.current
    const img = currentImgRef.current || activeAsset.image
    if (!canvas || !img) return

    // Atomicity guard: do not clear or draw if activeAsset does not match the requested animation
    if (activeAsset.assetKey !== targetAssetKey) {
      return
    }

    if (typeof window !== 'undefined' && window.__sbPerfCounters) {
      window.__sbPerfCounters.canvasDraws++
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, displayWidth, displayHeight)
    ctx.imageSmoothingEnabled = false

    let sx = 0
    let sy = 0
    if (activeAsset.isStrip) {
      sx = currentFrame * cellWidth
      sy = 0
    } else {
      const row = Math.floor(currentFrame / columns)
      const col = currentFrame % columns
      sx = col * cellWidth
      sy = row * cellHeight
    }

    const requestedAnim = animation
    const resolvedAnim = activeAsset.animName
    const imageKey = activeAsset.imageKey
    const currentOffsetX = DISPLAY_OFFSET_X[resolvedAnim] || 0
    const currentOffsetY = DISPLAY_OFFSET_Y[resolvedAnim] || 0

    drawTracer.push({
      timestamp: Date.now(),
      requestedAnim,
      resolvedAnim,
      imageKey,
      frameIndex: currentFrame,
      sx,
      sy,
      sWidth: cellWidth,
      sHeight: cellHeight,
      dx: currentOffsetX,
      dy: currentOffsetY,
      dWidth: displayWidth,
      dHeight: displayHeight,
    })
    if (drawTracer.length > MAX_TRACER_SIZE) {
      drawTracer.shift()
    }

    const isSpuriousDrag = String(imageKey).includes('drag') && requestedAnim !== 'drag' && requestedAnim !== 'fall'

    // Only log if an unexpected mismatch slips through our guard
    if (isSpuriousDrag) {
      console.warn('[sprite-flash] Spurious draw detected!', {
        requestedAnim,
        resolvedAnim,
        imageKey,
        recentDraws: drawTracer.slice(-5),
      })
      return
    }

    const canEyeShift = Boolean(companion.capabilities?.eyeShift)
    const shiftedCanvas = (canEyeShift && eyeTracking && (eyeDx !== 0 || eyeDy !== 0) && (activeAsset.animName === 'idle' || activeAsset.animName === 'idle-old'))
      ? getEyeShiftedCanvas(
          activeAsset.isStrip ? `${activeAsset.companionId || 'cat'}:${activeAsset.isHeadphones ? `hp:${activeAsset.animName}` : activeAsset.animName}` : (spritesheet || defaultCat.defaultSheetSrc),
          img,
          cellWidth,
          cellHeight,
          activeAsset.isStrip ? currentFrame : (currentFrame % columns),
          activeAsset.isStrip ? 0 : Math.floor(currentFrame / columns),
          eyeDx,
          eyeDy,
          activeAsset.isStrip
        )
      : null

    if (shiftedCanvas) {
      ctx.drawImage(
        shiftedCanvas,
        0,
        0,
        cellWidth,
        cellHeight,
        0,
        0,
        displayWidth,
        displayHeight
      )
    } else {
      ctx.drawImage(
        img,
        sx,
        sy,
        cellWidth,
        cellHeight,
        0,
        0,
        displayWidth,
        displayHeight
      )
    }

    const totalFrames = activeAsset.isStrip ? (activeAsset.stripConfig?.frames || 1) : 1
    const fps = (activeAsset.isStrip ? (activeAsset.stripConfig?.fps || 1) : 1) * (activeAsset.fpsMultiplier || 1)
    const cycleMs = fps > 0 ? Math.round((totalFrames / fps) * 1000) : 0
    onFrameDrawnRef.current?.({ anim: activeAsset.animName, frame: currentFrame, cycleMs })

    if (lastShownAssetKeyRef.current !== targetAssetKey) {
      lastShownAssetKeyRef.current = targetAssetKey
      onShownRef.current?.(activeAsset.animName, targetAssetKey)
    }
  }, [
    animation,
    targetAssetKey,
    currentFrame,
    activeAsset,
    cellWidth,
    cellHeight,
    columns,
    displayWidth,
    displayHeight,
    eyeTracking,
    companion.capabilities?.eyeShift,
    eyeDx,
    eyeDy,
    spritesheet,
    idlePaused,
  ])

  return (
    <canvas
      ref={canvasRef}
      width={displayWidth}
      height={displayHeight}
      className={`sprite-animator ${className}`}
      style={{
        width: `${displayWidth}px`,
        height: `${displayHeight}px`,
        transform: `${flipped ? 'scaleX(-1)' : ''} ${offsetX ? `translateX(${offsetX}px)` : ''} ${offsetY ? `translateY(${offsetY}px)` : ''}`.trim() || 'none',
        transformOrigin: 'center center',
        ...style,
      }}
      aria-hidden="true"
      {...rest}
    />
  )
}

// Preload core animations safely at the end of the module
try {
  preloadCommonAnimations()
} catch (_) {
  // ignore
}

if (typeof window !== 'undefined') {
  window.__sbGetSpriteCacheStats = () => {
    let bytes = 0
    let count = 0
    for (const [, img] of stripCache.entries()) {
      count++
      const w = img?.naturalWidth || 0
      const h = img?.naturalHeight || 0
      bytes += w * h * 4
    }
    for (const [, img] of sheetCache.entries()) {
      count++
      const w = img?.naturalWidth || 0
      const h = img?.naturalHeight || 0
      bytes += w * h * 4
    }
    let eyeShiftCanvasBytes = 0
    for (const [, cvs] of eyeShiftCache.entries()) {
      if (cvs && cvs.width && cvs.height) {
        eyeShiftCanvasBytes += cvs.width * cvs.height * 4
      }
    }
    return {
      imageCount: count,
      totalBytes: bytes + eyeShiftCanvasBytes,
      eyeShiftCanvases: eyeShiftCache.size,
      eyeShiftCanvasBytes,
    }
  }
}

