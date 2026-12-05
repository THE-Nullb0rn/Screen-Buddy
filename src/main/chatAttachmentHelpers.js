'use strict'

const MAX_ATTACHMENT_CHARS = 8000
const PREVIEW_TEXT_MAX_CHARS = 220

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
 * Select the user-facing error message for a failed text capture operation.
 * @param {{ platform: string, code?: string, exitCode?: number|null, killed?: boolean, empty?: boolean }} info
 * @returns {string}
 */
function selectCaptureErrorMessage({ platform, code, exitCode, killed, empty }) {
  if (code === 'ENOENT') {
    return 'Install wl-clipboard to use this'
  }
  if (empty || (platform !== 'win32' && exitCode === 1 && !killed)) {
    return platform === 'win32'
      ? 'Copy some text first'
      : "Couldn't get selected text from this app"
  }
  return "This isn't possible here"
}

/**
 * Build Gemini request parts for a user turn, optionally including a pending text attachment.
 * @param {string} userMessage
 * @param {{ kind: 'text', text: string } | null} attachment
 * @returns {Array<{ text: string }>}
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
  return trimmed ? [{ text: trimmed }] : []
}

/**
 * Build in-memory chatHistory parts for a succeeded turn, keeping attached text (8000-char limit).
 * @param {string} userMessage
 * @param {{ kind: 'text', text: string } | null} attachment
 * @returns {Array<{ text: string }>}
 */
function buildHistoryTurnParts(userMessage, attachment) {
  const trimmed = typeof userMessage === 'string' ? userMessage.trim() : ''
  if (!attachment) {
    return trimmed ? [{ text: trimmed }] : []
  }
  if (attachment.kind === 'text') {
    const limited = limitAttachmentText(attachment.text)
    return trimmed
      ? [{ text: trimmed }, { text: limited.text }]
      : [{ text: limited.text }]
  }
  return trimmed ? [{ text: trimmed }] : []
}

module.exports = {
  MAX_ATTACHMENT_CHARS,
  PREVIEW_TEXT_MAX_CHARS,
  limitAttachmentText,
  buildTextPreview,
  pickPreferredTextMimeType,
  selectCaptureErrorMessage,
  buildGeminiTurnParts,
  buildHistoryTurnParts,
}
