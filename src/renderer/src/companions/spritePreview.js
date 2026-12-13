/**
 * Pure helper to compute a tight opaque bounding box (with optional padding) and
 * integer pixel scale for frame 0 of a sprite strip cell.
 *
 * @param {Uint8ClampedArray | Uint8Array | number[]} rgbaData - RGBA pixel buffer for a single cell (length >= cellWidth * cellHeight * 4)
 * @param {number} cellWidth
 * @param {number} cellHeight
 * @param {object} [options]
 * @param {number} [options.alphaThreshold=20]
 * @param {number} [options.padding=4]
 * @param {number} [options.targetHeightPx=136]
 * @returns {{ sx: number, sy: number, sw: number, sh: number, scale: number, drawW: number, drawH: number, empty: boolean }}
 */
export function computeFrameCropBox(
  rgbaData,
  cellWidth,
  cellHeight,
  { alphaThreshold = 20, padding = 4, targetHeightPx = 136 } = {}
) {
  const w = Math.max(1, Math.floor(cellWidth || 0))
  const h = Math.max(1, Math.floor(cellHeight || 0))
  if (!rgbaData || rgbaData.length < w * h * 4) {
    return { sx: 0, sy: 0, sw: w, sh: h, scale: 1, drawW: w, drawH: h, empty: true }
  }

  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4
    for (let x = 0; x < w; x++) {
      const alpha = rgbaData[rowOffset + x * 4 + 3]
      if (alpha > alphaThreshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { sx: 0, sy: 0, sw: w, sh: h, scale: 1, drawW: w, drawH: h, empty: true }
  }

  const pad = Math.max(0, Math.floor(padding))
  const sx = Math.max(0, minX - pad)
  const sy = Math.max(0, minY - pad)
  const ex = Math.min(w, maxX + 1 + pad)
  const ey = Math.min(h, maxY + 1 + pad)
  const sw = ex - sx
  const sh = ey - sy
  const scale = Math.max(1, Math.round(targetHeightPx / Math.max(1, sh)))

  return {
    sx,
    sy,
    sw,
    sh,
    scale,
    drawW: sw * scale,
    drawH: sh * scale,
    empty: false,
  }
}
