import { useMemo } from 'react'
import companionsMeta from '../../../main/companionsMeta.json'
import cat from './cat.js'
import dog from './dog.js'

const settingsImages = import.meta.glob('../assets/settings/*.webp', { eager: true, import: 'default' })

function findSettingsImage(filename, fallbackFilename) {
  for (const [path, url] of Object.entries(settingsImages)) {
    if (path.endsWith(`/${filename}`)) return url
  }
  if (fallbackFilename) {
    for (const [path, url] of Object.entries(settingsImages)) {
      if (path.endsWith(`/${fallbackFilename}`)) return url
    }
  }
  return null
}

export const COMPANIONS = {
  cat,
  dog,
}

export const COMPANION_LIST = [cat, dog]
export const COMPANION_IDS = companionsMeta.COMPANION_IDS
export const DEFAULT_COMPANION_ID = companionsMeta.DEFAULT_COMPANION_ID

export function normalizeCompanionId(id) {
  return COMPANION_IDS.includes(id) ? id : DEFAULT_COMPANION_ID
}

export function getCompanion(id) {
  return COMPANIONS[normalizeCompanionId(id)] || cat
}

export function sp(text, companionId = DEFAULT_COMPANION_ID) {
  if (typeof text !== 'string') return ''
  const c = getCompanion(companionId)
  const out = text
    .replace(/\{Species\}/g, c.speciesLabel)
    .replace(/\{species\}/g, c.species)
    .replace(/\{Voice\}/g, c.voiceNoun.charAt(0).toUpperCase() + c.voiceNoun.slice(1))
    .replace(/\{voice\}/g, c.voiceNoun)
    .replace(/\{voices\}/g, c.voicePlural)
    .replace(/\{Verb\}/g, c.voiceVerb.charAt(0).toUpperCase() + c.voiceVerb.slice(1))
    .replace(/\{verb\}/g, c.voiceVerb)

  if (c.id === 'cat') return out

  return out
    .replace(/\bCats\b/g, 'Dogs')
    .replace(/\bcats\b/g, 'dogs')
    .replace(/\bCat\b/g, 'Dog')
    .replace(/\bcat\b/g, 'dog')
    .replace(/\bMeows\b/g, 'Barks')
    .replace(/\bmeows\b/g, 'barks')
    .replace(/\bMeowing\b/g, 'Barking')
    .replace(/\bmeowing\b/g, 'barking')
    .replace(/\bMeow\b/g, 'Bark')
    .replace(/\bmeow\b/g, 'bark')
    .replace(/\bPurring\b/g, 'Wagging')
    .replace(/\bpurring\b/g, 'wagging')
    .replace(/\bPurrs\b/g, 'Wags')
    .replace(/\bpurrs\b/g, 'wags')
    .replace(/\bPurr\b/g, 'Wag')
    .replace(/\bpurr\b/g, 'wag')
}

export function resolveSettingsImages(id) {
  const c = getCompanion(id)
  return {
    bannerSrc: findSettingsImage(c.bannerFile, cat.bannerFile),
    sidebarSrc: findSettingsImage(c.sidebarFile, cat.sidebarFile),
  }
}

/**
 * Resolve an animation name through a companion's alias table.
 * Returns { anim, fpsMultiplier, mapped }.
 * Logs a dev-only console.warn when an animation has no mapping and falls back to 'idle'.
 */
export function resolveCompanionAnim(companionId, requestedName) {
  const c = getCompanion(companionId)
  if (!requestedName) {
    return { anim: 'idle', fpsMultiplier: 1, mode: null, mapped: true }
  }

  const alias = c.animAliases?.[requestedName]
  if (alias) {
    return {
      anim: alias.anim,
      fpsMultiplier: alias.fpsMultiplier || 1,
      mode: alias.mode || null,
      mapped: true,
    }
  }

  if (c.animsManifest?.animations?.[requestedName] || c.defaultManifest?.animations?.[requestedName]) {
    return { anim: requestedName, fpsMultiplier: 1, mode: null, mapped: true }
  }

  if (
    typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'development' || process.env?.SCREEN_BUDDY_DEBUG === '1')
  ) {
    console.warn(`[companion:${c.id}] Unmapped animation "${requestedName}", falling back to idle`)
  }
  return { anim: 'idle', fpsMultiplier: 1, mode: null, mapped: false }
}

export function useCompanion(companionId) {
  const normalized = normalizeCompanionId(companionId)
  return useMemo(() => {
    const companion = getCompanion(normalized)
    return {
      ...companion,
      sp: (text) => sp(text, companion.id),
      ...resolveSettingsImages(companion.id),
    }
  }, [normalized])
}

/**
 * Defined next-state successors for every one-shot animation in cat & dog manifests.
 * Ensures no mode='once' animation freezes indefinitely without a defined exit.
 */
export const ANIMATION_SUCCESSORS = {
  eat: 'idle',
  drink: 'idle',
  wakeup: 'idle',
  headtilt: 'idle',
  playbow: 'idle',
  stretch: 'idle',
  land: 'idle',
  annoyed: 'idle',
  crouchpounce: 'idle',
  curious: 'idle',
  gift: 'idle',
  groom: 'idle',
  jump: 'idle',
  knockoff: 'idle',
  lookaround: 'idle',
  proud: 'idle',
  sad: 'idle',
  sitdown: 'idle',
  standup: 'standidle',
  standidle: 'sitdown',
  tailflick: 'idle',
  toyplay: 'idle',
  yawn: 'idle',
}

export function getAnimationSuccessor(companionId, animName) {
  const c = getCompanion(companionId)
  const cfg = c.animsManifest?.animations?.[animName]
  if (!cfg || cfg.mode !== 'once') return animName || 'idle'
  return ANIMATION_SUCCESSORS[animName] || 'idle'
}

/**
 * Single source of truth for whether the companion wears headphones across all
 * window modes (mascot and treatment) and card states (reminders/needs).
 */
export function shouldWearHeadphones({
  hasCapability = false,
  headphonesOverride = null,
  mediaPlaying = false,
  paused = false,
  dragging = false,
  falling = false,
  isAsleep = false,
  pomodoroCelebrating = false,
} = {}) {
  if (!hasCapability) return false
  if (headphonesOverride !== null && headphonesOverride !== undefined) {
    return Boolean(headphonesOverride)
  }
  return Boolean(
    mediaPlaying &&
    !paused &&
    !dragging &&
    !falling &&
    !isAsleep &&
    !pomodoroCelebrating
  )
}
