'use strict'

const MAX_ATTACHMENT_CHARS = 8000
const MAX_ATTACHMENT_IMAGE_SIDE = 1600
const PREVIEW_TEXT_MAX_CHARS = 220
const PREVIEW_THUMBNAIL_MAX_SIDE = 240

/**
 * Clamp attached text to MAX_ATTACHMENT_CHARS.
 * @param {string} rawText
 * @param {number} [maxChars]
 * @returns {{ text: string, truncated: boolean, originalLength: number }}
 */
function limitAttachmentText(rawText, maxChars = MAX_ATTACHMENT_CHARS) {
  const str = typeof rawText === 'string' ? rawText : String(rawText || '')
  if (str.length > maxChars) {
    return {
      text: str.slice(0, maxChars),
      truncated: true,
      originalLength: str.length,
    }
  }
  return {
    text: str,
    truncated: false,
    originalLength: str.length,
  }
}

/**
 * Build a minimal renderer-safe preview for a text attachment.
 * @param {string} text
 * @param {boolean} truncated
 * @returns {{ kind: 'text', previewText: string, truncated: boolean, charCount: number }}
 */
function buildTextPreview(text, truncated) {
  const lines = String(text || '').split(/\r?\n/).slice(0, 3)
  let preview = lines.join('\n').trim()
  const hadMoreLines = String(text || '').split(/\r?\n/).length > 3
  if (preview.length > PREVIEW_TEXT_MAX_CHARS) {
    preview = `${preview.slice(0, PREVIEW_TEXT_MAX_CHARS - 1).trimEnd()}…`
  } else if (hadMoreLines && preview) {
    preview = `${preview}…`
  }
  return {
    kind: 'text',
    previewText: preview,
    truncated: Boolean(truncated),
    charCount: String(text || '').length,
  }
}

/**
 * Compute target dimensions so longest side is at most maxSide.
 * @param {number} width
 * @param {number} height
 * @param {number} [maxSide]
 * @returns {{ width: number, height: number, scaled: boolean }}
 */
function computeScaledDimensions(width, height, maxSide = MAX_ATTACHMENT_IMAGE_SIDE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, scaled: false }
  }
  const longest = Math.max(width, height)
  if (longest <= maxSide) {
    return { width: Math.round(width), height: Math.round(height), scaled: false }
  }
  const ratio = maxSide / longest
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  }
}

/**
 * Pick the best text MIME type from `wl-paste --primary --list-types` output.
 * Returns null if no text MIME type is present.
 * @param {string} mimeListOutput
 * @returns {string|null}
 */
function pickPreferredTextMimeType(mimeListOutput) {
  const types = String(mimeListOutput || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (types.length === 0) return null

  const findExact = (target) => types.find((t) => t.toLowerCase() === target)
  return (
    findExact('text/plain;charset=utf-8') ||
    findExact('text/plain') ||
    types.find((t) => t === 'UTF8_STRING') ||
    types.find((t) => t === 'STRING') ||
    types.find((t) => t === 'TEXT') ||
    types.find((t) => t.toLowerCase().startsWith('text/')) ||
    null
  )
}

/**
 * Select the user-facing error message for a failed capture operation.
 * Returns null when a Linux screen selection was cancelled with Esc.
 * @param {{ platform: string, kind: 'text'|'screen', code?: string, exitCode?: number|null, killed?: boolean, empty?: boolean, cancelled?: boolean }} info
 * @returns {string|null}
 */
function selectCaptureErrorMessage({ platform, kind, code, exitCode, killed, empty, cancelled }) {
  if (kind === 'screen' && cancelled) {
    return null
  }
  if (code === 'ENOENT') {
    return kind === 'text'
      ? 'Install wl-clipboard to use this'
      : 'Install grim and slurp to use this'
  }
  if (kind === 'text' && (empty || (platform !== 'win32' && exitCode === 1 && !killed))) {
    return platform === 'win32'
      ? 'Copy some text first'
      : "Couldn't get selected text from this app"
  }
  return "This isn't possible here"
}

/**
 * Build Gemini request parts for a user turn, optionally including a pending attachment.
 * @param {string} userMessage
 * @param {{ kind: 'text', text: string } | { kind: 'image', mimeType?: string, dataBase64: string } | null} attachment
 * @returns {Array<object>}
 */
function buildGeminiTurnParts(userMessage, attachment) {
  const trimmed = typeof userMessage === 'string' ? userMessage.trim() : ''
  if (!attachment) {
    return trimmed ? [{ text: trimmed }] : []
  }
  if (attachment.kind === 'text') {
    return trimmed
      ? [{ text: trimmed }, { text: attachment.text }]
      : [{ text: attachment.text }]
  }
  if (attachment.kind === 'image') {
    const promptPart = { text: trimmed || 'Please look at this attached image.' }
    const imagePart = {
      inlineData: {
        mimeType: attachment.mimeType || 'image/png',
        data: attachment.dataBase64,
      },
    }
    return [promptPart, imagePart]
  }
  return trimmed ? [{ text: trimmed }] : []
}

/**
 * Build sanitized chatHistory parts for a succeeded turn (never stores image payloads).
 * @param {string} userMessage
 * @param {{ kind: 'text', text: string } | { kind: 'image' } | null} attachment
 * @returns {Array<{ text: string }>}
 */
function buildHistoryTurnParts(userMessage, attachment) {
  const trimmed = typeof userMessage === 'string' ? userMessage.trim() : ''
  if (!attachment) {
    return trimmed ? [{ text: trimmed }] : []
  }
  if (attachment.kind === 'image') {
    const note = trimmed ? `${trimmed} [Attached screenshot]` : '[Attached screenshot]'
    return [{ text: note }]
  }
  if (attachment.kind === 'text') {
    const note = trimmed
      ? `${trimmed}\n\n[Attached text (${String(attachment.text || '').length} chars)]`
      : `[Attached text (${String(attachment.text || '').length} chars)]`
    return [{ text: note }]
  }
  return trimmed ? [{ text: trimmed }] : []
}

module.exports = {
  MAX_ATTACHMENT_CHARS,
  MAX_ATTACHMENT_IMAGE_SIDE,
  PREVIEW_TEXT_MAX_CHARS,
  PREVIEW_THUMBNAIL_MAX_SIDE,
  limitAttachmentText,
  buildTextPreview,
  computeScaledDimensions,
  pickPreferredTextMimeType,
  selectCaptureErrorMessage,
  buildGeminiTurnParts,
  buildHistoryTurnParts,
}
