import { describe, expect, it } from 'vitest'

import { findChangedRegions, focusBox } from '../imageDiff'

const WIDTH = 200
const HEIGHT = 100

function canvas(fill = 240): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([fill, fill, fill, 255], i)
  return pixels
}

function paint(pixels: Uint8ClampedArray, x: number, y: number, width: number, height: number, value = 20) {
  for (let row = y; row < y + height; row += 1) {
    for (let column = x; column < x + width; column += 1) pixels.set([value, value, value, 255], (row * WIDTH + column) * 4)
  }
  return pixels
}

describe('changed regions', () => {
  it('finds nothing in identical shots', () => {
    const diff = findChangedRegions(canvas(), canvas(), WIDTH, HEIGHT)
    expect(diff.regions).toEqual([])
    expect(diff.changedRatio).toBe(0)
  })

  it('boxes one changed area', () => {
    const diff = findChangedRegions(canvas(), paint(canvas(), 120, 10, 40, 16), WIDTH, HEIGHT)
    expect(diff.regions).toHaveLength(1)
    const [region] = diff.regions
    expect(region!.x).toBeLessThanOrEqual(120 / WIDTH)
    expect(region!.x + region!.width).toBeGreaterThanOrEqual(160 / WIDTH)
    expect(region!.y).toBeLessThanOrEqual(10 / HEIGHT)
    expect(diff.changedRatio).toBeCloseTo((40 * 16) / (WIDTH * HEIGHT))
  })

  it('keeps far apart changes separate and in reading order', () => {
    const after = paint(paint(canvas(), 150, 70, 20, 20), 10, 10, 20, 10)
    const diff = findChangedRegions(canvas(), after, WIDTH, HEIGHT)
    expect(diff.regions).toHaveLength(2)
    expect(diff.changeCount).toBe(2)
    expect(diff.regions[0]!.y).toBeLessThan(diff.regions[1]!.y)
  })

  it('ignores faint noise and single stray pixels', () => {
    const after = paint(canvas(), 0, 0, WIDTH, HEIGHT, 230)
    paint(after, 50, 50, 1, 1)
    expect(findChangedRegions(canvas(), after, WIDTH, HEIGHT).regions).toEqual([])
  })
})

describe('zoom focus', () => {
  it('centers a same-shape crop on small changes', () => {
    const focus = focusBox([{ x: 0.6, y: 0.1, width: 0.3, height: 0.1 }])!
    expect(focus.size).toBeCloseTo(0.39)
    expect(focus.x + focus.size).toBeLessThanOrEqual(1)
    expect(focus.y).toBeGreaterThanOrEqual(0)
  })

  it('skips zooming when the change already fills most of the shot', () => {
    expect(focusBox([{ x: 0, y: 0, width: 0.8, height: 0.5 }])).toBeNull()
    expect(focusBox([])).toBeNull()
  })
})
