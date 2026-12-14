import * as React from 'react'

/** A changed area, as fractions of the shared before/after box. */
export type ChangedRegion = { x: number; y: number; width: number; height: number }
export type ImageDiff = { regions: ChangedRegion[]; changeCount: number; changedRatio: number }
/** The diff plus each shot's bottom edge color, used to fill around a shorter shot. */
export type ImageComparison = ImageDiff & { fills: { before: string; after: string } }

// a channel has to move this much to count, so antialiasing and jpeg noise are ignored
const PIXEL_THRESHOLD = 32
const CELL = 8
const MIN_PIXELS_PER_CELL = 3
// cells this close join one region, so a changed line of text reads as one change
const JOIN_CELLS = 2
const MAX_REGIONS = 6
const MAX_DIFF_WIDTH = 480

/** Compares two same-sized RGBA buffers and groups changed pixels into regions. */
export function findChangedRegions(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): ImageDiff {
  const columns = Math.ceil(width / CELL)
  const rows = Math.ceil(height / CELL)
  const counts = new Uint16Array(columns * rows)
  let changedPixels = 0

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const delta = Math.max(
        Math.abs(before[i]! - after[i]!),
        Math.abs(before[i + 1]! - after[i + 1]!),
        Math.abs(before[i + 2]! - after[i + 2]!),
        Math.abs(before[i + 3]! - after[i + 3]!),
      )
      if (delta > PIXEL_THRESHOLD) {
        changedPixels += 1
        counts[Math.floor(y / CELL) * columns + Math.floor(x / CELL)]! += 1
      }
    }
  }

  const changed = Array.from(counts, (count) => count >= MIN_PIXELS_PER_CELL)
  const seen = new Uint8Array(columns * rows)
  const boxes: Array<{ left: number; top: number; right: number; bottom: number }> = []

  for (let start = 0; start < changed.length; start += 1) {
    if (!changed[start] || seen[start]) continue
    const box = { left: columns, top: rows, right: 0, bottom: 0 }
    const stack = [start]
    seen[start] = 1
    while (stack.length) {
      const cell = stack.pop()!
      const cx = cell % columns
      const cy = Math.floor(cell / columns)
      box.left = Math.min(box.left, cx)
      box.top = Math.min(box.top, cy)
      box.right = Math.max(box.right, cx + 1)
      box.bottom = Math.max(box.bottom, cy + 1)
      for (let ny = Math.max(0, cy - JOIN_CELLS); ny <= Math.min(rows - 1, cy + JOIN_CELLS); ny += 1) {
        for (let nx = Math.max(0, cx - JOIN_CELLS); nx <= Math.min(columns - 1, cx + JOIN_CELLS); nx += 1) {
          const next = ny * columns + nx
          if (changed[next] && !seen[next]) {
            seen[next] = 1
            stack.push(next)
          }
        }
      }
    }
    boxes.push(box)
  }

  const regions = boxes
    .sort((a, b) => (b.right - b.left) * (b.bottom - b.top) - (a.right - a.left) * (a.bottom - a.top))
    .slice(0, MAX_REGIONS)
    .map((box) => {
      const left = box.left * CELL
      const top = box.top * CELL
      return {
        x: left / width,
        y: top / height,
        width: (Math.min(width, box.right * CELL) - left) / width,
        height: (Math.min(height, box.bottom * CELL) - top) / height,
      }
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)

  return { regions, changeCount: boxes.length, changedRatio: changedPixels / (width * height) }
}

/**
 * Where to zoom so every change fills the frame. The crop keeps the shot's own
 * shape (equal fractions), so zooming is a plain scale and the frame never resizes.
 */
export function focusBox(regions: ChangedRegion[]): { x: number; y: number; size: number } | null {
  if (!regions.length) return null
  const left = Math.min(...regions.map((r) => r.x))
  const top = Math.min(...regions.map((r) => r.y))
  const right = Math.max(...regions.map((r) => r.x + r.width))
  const bottom = Math.max(...regions.map((r) => r.y + r.height))
  const size = Math.max((right - left) * 1.3, (bottom - top) * 1.3, 0.3)
  // zooming in less than ~1.4x isn't worth a control
  if (size > 0.7) return null
  const clamp = (center: number) => Math.min(Math.max(center - size / 2, 0), 1 - size)
  return { x: clamp((left + right) / 2), y: clamp((top + bottom) / 2), size }
}

function loadPixels(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    // local preview urls allow cors reads; without this the canvas is locked
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image failed to load'))
    image.src = src
  })
}

/** Runs the diff in the browser. Resolves to null when pixels can't be read. */
export function useImageDiff(beforeSrc: string | undefined, afterSrc: string | undefined): ImageComparison | null {
  const [diff, setDiff] = React.useState<{ key: string; value: ImageComparison | null } | null>(null)
  const key = `${beforeSrc}\n${afterSrc}`

  React.useEffect(() => {
    if (!beforeSrc || !afterSrc || typeof document === 'undefined') return
    let cancelled = false
    void Promise.all([loadPixels(beforeSrc), loadPixels(afterSrc)])
      .then(([before, after]) => {
        const boxWidth = Math.max(before.naturalWidth, after.naturalWidth)
        const boxHeight = Math.max(before.naturalHeight, after.naturalHeight)
        const scale = Math.min(1, MAX_DIFF_WIDTH / boxWidth)
        const width = Math.max(1, Math.round(boxWidth * scale))
        const height = Math.max(1, Math.round(boxHeight * scale))
        const read = (image: HTMLImageElement) => {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const context = canvas.getContext('2d', { willReadFrequently: true })
          if (!context) throw new Error('no canvas')
          context.drawImage(image, 0, 0, image.naturalWidth * scale, image.naturalHeight * scale)
          return context.getImageData(0, 0, width, height).data
        }
        const edge = (pixels: Uint8ClampedArray, image: HTMLImageElement) => {
          const row = Math.max(0, Math.round(image.naturalHeight * scale) - 1)
          const i = row * width * 4
          return `rgb(${pixels[i]}, ${pixels[i + 1]}, ${pixels[i + 2]})`
        }
        const beforePixels = read(before)
        const afterPixels = read(after)
        return {
          ...findChangedRegions(beforePixels, afterPixels, width, height),
          fills: { before: edge(beforePixels, before), after: edge(afterPixels, after) },
        }
      })
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setDiff({ key, value })
      })
    return () => { cancelled = true }
  }, [beforeSrc, afterSrc, key])

  return diff?.key === key ? diff.value : null
}
