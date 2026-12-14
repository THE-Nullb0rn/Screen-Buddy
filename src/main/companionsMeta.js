import meta from './companionsMeta.json'

export const COMPANION_IDS = meta.COMPANION_IDS
export const DEFAULT_COMPANION_ID = meta.DEFAULT_COMPANION_ID
export const COMPANIONS_META = meta.COMPANIONS_META
export { INACTIVITY_SLEEP_AFTER_MS } from './inactivityConfig.js'

export function normalizeCompanionId(id) {
  if (COMPANION_IDS.includes(id)) return id
  if (typeof id === 'string') {
    const lower = id.toLowerCase()
    for (const cid of COMPANION_IDS) {
      const aliases = COMPANIONS_META[cid]?.aliases
      if (Array.isArray(aliases) && aliases.includes(lower)) return cid
    }
  }
  return DEFAULT_COMPANION_ID
}

export function getCompanionMeta(id) {
  return COMPANIONS_META[normalizeCompanionId(id)]
}

export function pronoun(companionId = DEFAULT_COMPANION_ID, form = 'subject') {
  const c = getCompanionMeta(companionId)
  return c.pronouns?.[form] || c.pronouns?.subject || 'she'
}

export function applyPronouns(text, companionId = DEFAULT_COMPANION_ID) {
  if (typeof text !== 'string') return ''
  const c = getCompanionMeta(companionId)
  const subj = c.pronouns?.subject || 'she'
  const obj = c.pronouns?.object || 'her'
  const poss = c.pronouns?.possessive || 'her'
  const possPron = c.pronouns?.possessivePronoun || 'hers'
  const refl = c.pronouns?.reflexive || 'herself'
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)
  return text
    .replace(/\{subject\}|\{she\}/g, subj)
    .replace(/\{Subject\}|\{She\}/g, cap(subj))
    .replace(/\{object\}|\{her\}/g, obj)
    .replace(/\{Object\}|\{Her\}/g, cap(obj))
    .replace(/\{possessive\}|\{his\}/g, poss)
    .replace(/\{Possessive\}|\{His\}/g, cap(poss))
    .replace(/\{hers\}/g, possPron)
    .replace(/\{Hers\}/g, cap(possPron))
    .replace(/\{herself\}/g, refl)
    .replace(/\{Herself\}/g, cap(refl))
    .replace(/\{she's\}/g, `${subj}'s`)
    .replace(/\{She's\}/g, `${cap(subj)}'s`)
}

/**
 * Resolve ordered candidate tray icon relative paths for a companion on a platform,
 * always falling back to the default (cat) tray icon if the companion's asset is missing.
 */
export function getTrayIconRelPaths(companionId, platform = 'linux') {
  const c = getCompanionMeta(companionId)
  const catMeta = COMPANIONS_META[DEFAULT_COMPANION_ID]
  const pick = (entry) => {
    const t = entry?.trayIcon
    if (!t) return 'assets/tray-icon.png'
    return t[platform] || t.default || 'assets/tray-icon.png'
  }
  const primary = pick(c)
  const fallback = pick(catMeta)
  return primary === fallback ? [primary] : [primary, fallback]
}

/**
 * Translate a cat-centric UI string into the active companion's species wording.
 */
export function sp(text, companionId = DEFAULT_COMPANION_ID) {
  if (typeof text !== 'string') return ''
  const c = getCompanionMeta(companionId)
  const out = applyPronouns(text, c.id)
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
