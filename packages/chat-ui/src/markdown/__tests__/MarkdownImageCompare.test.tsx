// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MarkdownMessage } from '../MarkdownMessage'
import { createAssistantMarkdownComponents } from '../assistantMarkdownComponents'
import { ToolHostProvider, type ToolHostContextValue } from '../../tools/ToolHostContext'

vi.mock('@inspector/ui', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const host: ToolHostContextValue = { isGlobalStreaming: false, pendingMcpToolCalls: [], approvalMode: 'run_everything' }
const PAIR = '![before: checkout at 375px](/before.png)\n![after: checkout at 375px](/after.png)'

let root: Root | null = null
let container: HTMLDivElement | null = null

async function render(text: string, width = 360) {
  container = document.createElement('div')
  document.body.appendChild(container)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width } as DOMRect)
  root = createRoot(container)
  await act(async () => root!.render(
    <ToolHostProvider value={host}>
      <MarkdownMessage text={text} components={createAssistantMarkdownComponents()} />
    </ToolHostProvider>,
  ))
  return container
}

const mode = (name: string) => container!.querySelector<HTMLButtonElement>(`[role="radio"][data-compare-mode="${name}"]`)
const shot = (side: string) => container!.querySelector<HTMLImageElement>(`img[data-compare-side="${side}"]`)!
// the layer around each shot carries its visibility
const hidden = (side: string) => shot(side).parentElement!.parentElement!.getAttribute('aria-hidden') === 'true'

async function load(image: HTMLImageElement, width: number, height: number) {
  Object.defineProperties(image, {
    naturalWidth: { value: width, configurable: true },
    naturalHeight: { value: height, configurable: true },
  })
  await act(async () => image.dispatchEvent(new Event('load')))
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  container?.remove()
  root = null
  container = null
  vi.restoreAllMocks()
})

describe('before and after screenshots', () => {
  it('flips between the two shots in one frame', async () => {
    await render(PAIR)
    expect(container!.querySelector('[data-image-compare]')).not.toBeNull()
    expect(container!.querySelector('p')).toBeNull()
    expect(mode('split')).toBeNull()
    expect(mode('after')?.getAttribute('aria-checked')).toBe('true')
    expect(hidden('before')).toBe(true)

    await act(async () => mode('before')!.click())
    expect(hidden('before')).toBe(false)
    expect(hidden('after')).toBe(true)
    expect(shot('before').closest('[role="img"]')).toBe(shot('after').closest('[role="img"]'))
  })

  it('moves the choice with arrow keys', async () => {
    await render(PAIR)
    await act(async () => mode('after')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(mode('before')?.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(mode('before'))
  })

  it('shows the other version while the shot is held', async () => {
    await render(PAIR)
    const frame = container!.querySelector<HTMLElement>('[role="img"]')!
    expect(frame.textContent).toBe('')
    await act(async () => frame.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
    expect(hidden('before')).toBe(false)
    expect(frame.textContent).toBe('Before')
    await act(async () => frame.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })))
    expect(hidden('before')).toBe(true)
    expect(frame.textContent).toBe('')
  })

  it('offers side by side only when the chat is wide enough', async () => {
    await render(PAIR, 640)
    await act(async () => mode('split')!.click())
    expect(container!.querySelectorAll('button[aria-label^="Enlarge"][style]')).toHaveLength(2)
    expect(hidden('before')).toBe(false)
    expect(hidden('after')).toBe(false)
  })

  it('stacks wide shots instead of squeezing them side by side', async () => {
    await render(PAIR)
    await load(shot('before'), 2048, 440)
    await load(shot('after'), 2048, 440)
    expect(mode('split')?.textContent).toBe('Stacked')
  })

  it('keeps both shots at the same scale and flags a size mismatch', async () => {
    await render(PAIR)
    await load(shot('before'), 375, 300)
    await load(shot('after'), 375, 320)
    expect(shot('before').style.width).toBe('100%')
    expect(shot('after').style.width).toBe('100%')
    expect(container!.textContent).toContain('sizes differ')

    await load(shot('before'), 750, 600)
    expect(shot('after').style.width).toBe('50%')
  })

  it('never draws a shot larger than it was on screen', async () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
    await render(PAIR)
    await load(shot('before'), 300, 200)
    await load(shot('after'), 300, 200)
    const frame = container!.querySelector<HTMLElement>('[role="img"]')!
    expect(frame.parentElement!.style.width).toBe('150px')
  })

  it.each([
    ['two plain images', '![one](/a.png)\n![two](/b.png)'],
    ['a pair with text', 'look: ![before](/a.png) ![after](/b.png)'],
    ['a single image', '![before](/a.png)'],
  ])('leaves %s alone', async (_name, text) => {
    await render(text)
    expect(container!.querySelector('[data-image-compare]')).toBeNull()
    expect(container!.querySelector('p')).not.toBeNull()
  })
})
