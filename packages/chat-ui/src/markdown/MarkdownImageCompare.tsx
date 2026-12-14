import * as React from 'react'
import type { ExtraProps } from 'react-markdown'
import {
  CircleCheck, Columns2, History, Maximize2, Rows2, ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react'

import { ImagePreviewModal } from '../components/ImagePreviewModal'
import { useResolvedMarkdownImageSrc } from './MarkdownImage'
import { focusBox, useImageDiff, type ImageComparison } from './imageDiff'

export type CompareImage = { src: string; alt: string }
type Side = 'before' | 'after'
type Mode = Side | 'split'
type Size = { width: number; height: number }

const BEFORE_ALT = /^before\b/i
const AFTER_ALT = /^after\b/i
// below this each shot gets under ~230px, so flipping reads better than splitting
const SPLIT_MIN_WIDTH = 480
// wide shots get squashed side by side, so they stack instead
const STACK_MIN_ASPECT = 1.8
const MAX_FRAME_HEIGHT = 280
const MIN_WIDTH = 240
// small overshoot so the switch, the swap and the zoom feel springy
const SPRING = 'ease-[cubic-bezier(0.34,1.56,0.64,1)]'
const SIDE_LABELS: Record<Side, string> = { before: 'Before', after: 'After' }
const SIDE_ICONS: Record<Side, LucideIcon> = { before: History, after: CircleCheck }
const OTHER: Record<Side, Side> = { before: 'after', after: 'before' }

// a paragraph with only `![before …](a)` and `![after …](b)` becomes a compare card
export function findBeforeAfterPair(node: ExtraProps['node']): { before: CompareImage; after: CompareImage } | null {
  const children = node?.children
  if (!Array.isArray(children)) return null
  const images: CompareImage[] = []
  for (const child of children) {
    if (child?.type === 'text' && !String(child.value ?? '').trim()) continue
    if (child?.type === 'element' && child.tagName === 'br') continue
    if (child?.type !== 'element' || child.tagName !== 'img') return null
    const src = child.properties?.src
    if (typeof src !== 'string' || !src) return null
    images.push({ src, alt: String(child.properties?.alt ?? '') })
  }
  if (images.length !== 2) return null
  const before = images.find((image) => BEFORE_ALT.test(image.alt))
  const after = images.find((image) => AFTER_ALT.test(image.alt))
  return before && after && before !== after ? { before, after } : null
}

function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

function describeChanges({ changeCount }: ImageComparison): string {
  if (!changeCount) return 'no visible change'
  return `${changeCount} visual ${changeCount === 1 ? 'change' : 'changes'}`
}

const iconButtonClassName = 'flex size-6 items-center justify-center rounded-full text-neutral-400 transition-[color,background-color,transform] duration-(--interaction-duration) motion-reduce:transition-none active:scale-90 hover:bg-(--chat-surface-muted) hover:text-neutral-900 aria-pressed:bg-(--chat-surface-muted) aria-pressed:text-neutral-900 dark:text-neutral-500 dark:hover:text-neutral-100 dark:aria-pressed:text-neutral-100'
const frameClassName = 'relative block w-full overflow-hidden rounded-xl bg-neutral-100 ring-1 ring-black/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-900 dark:ring-white/[0.08]'

export function MarkdownImageCompare({ before, after }: { before: CompareImage; after: CompareImage }) {
  const sources: Record<Side, string | undefined> = {
    before: useResolvedMarkdownImageSrc(before.src),
    after: useResolvedMarkdownImageSrc(after.src),
  }
  const alts: Record<Side, string> = { before: before.alt, after: after.alt }
  const [mode, setMode] = React.useState<Mode>('after')
  const [sizes, setSizes] = React.useState<Partial<Record<Side, Size>>>({})
  const [preview, setPreview] = React.useState<Side | null>(null)
  const [zoomed, setZoomed] = React.useState(false)
  const [peeking, setPeeking] = React.useState(false)
  const outerRef = React.useRef<HTMLElement>(null)
  const groupRef = React.useRef<HTMLDivElement>(null)
  const availableWidth = useElementWidth(outerRef)
  const comparison = useImageDiff(sources.before, sources.after)
  const focus = comparison ? focusBox(comparison.regions) : null
  const zoom = zoomed && focus ? focus : null

  // one shared box sized to the larger shot, so both draw at the same scale
  const box = sizes.before && sizes.after
    ? { width: Math.max(sizes.before.width, sizes.after.width), height: Math.max(sizes.before.height, sizes.after.height) }
    : sizes.after ?? sizes.before ?? null
  const aspect = box ? box.width / box.height : 16 / 9
  const stacked = aspect >= STACK_MIN_ASPECT
  const canSplit = stacked || availableWidth >= SPLIT_MIN_WIDTH
  const modes: Mode[] = canSplit ? ['before', 'after', 'split'] : ['before', 'after']
  const activeMode: Mode = mode === 'split' && !canSplit ? 'after' : mode
  const shownSide: Side | null = activeMode === 'split' ? null : peeking ? OTHER[activeMode] : activeMode
  const sizesDiffer = Boolean(sizes.before && sizes.after
    && (sizes.before.width !== sizes.after.width || sizes.before.height !== sizes.after.height))

  const [thumb, setThumb] = React.useState<{ left: number; width: number; ready: boolean } | null>(null)
  React.useLayoutEffect(() => {
    const active = groupRef.current?.querySelector<HTMLElement>(`[data-compare-mode="${activeMode}"]`)
    if (!active) return
    setThumb((current) => ({ left: active.offsetLeft, width: active.offsetWidth, ready: current !== null }))
  }, [activeMode, canSplit, stacked])

  const moveSelection = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = modes[(modes.indexOf(activeMode) + step + modes.length) % modes.length]!
    setMode(next)
    event.currentTarget.querySelector<HTMLElement>(`[data-compare-mode="${next}"]`)?.focus()
  }

  // each shot sits on its own edge color, so a shorter shot never leaves a strip
  const layer = (side: Side, visible: boolean) => {
    const size = sizes[side]
    return (
      <div
        key={side}
        aria-hidden={visible ? undefined : true}
        className={`absolute inset-0 transition-[opacity,transform] duration-200 ${SPRING} motion-reduce:transition-none ${visible ? 'scale-100 opacity-100' : 'scale-[0.985] opacity-0'}`}
        style={{ background: comparison?.fills[side] }}
      >
        {/* zoom is a scale around the focus box, so the frame never resizes */}
        <div
          className={`absolute inset-0 origin-top-left transition-transform duration-300 ${SPRING} motion-reduce:transition-none`}
          style={{ transform: zoom ? `scale(${1 / zoom.size}) translate(${-zoom.x * 100}%, ${-zoom.y * 100}%)` : undefined }}
        >
          <img
            src={sources[side]}
            alt={alts[side]}
            draggable={false}
            data-compare-side={side}
            onLoad={(event) => {
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget
              if (width > 0 && height > 0) setSizes((current) => ({ ...current, [side]: { width, height } }))
            }}
            className="absolute left-0 top-0 h-auto max-w-none"
            style={{ width: box && size ? `${(size.width / box.width) * 100}%` : '100%' }}
          />
        </div>
      </div>
    )
  }

  const label = (text: string) => (
    <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-medium leading-4 text-white backdrop-blur-md">
      {text}
    </span>
  )

  // the block hugs the shot when flipping and uses the full width side by side
  // never draw a shot larger than it was on screen, so text keeps its real size
  const pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const naturalWidth = box ? box.width / pixelRatio : Number.POSITIVE_INFINITY
  const frameWidth = Math.round(Math.min(MAX_FRAME_HEIGHT * aspect, naturalWidth))
  const fitWidth = Math.max(frameWidth, MIN_WIDTH)
  // pixel widths, so switching modes can spring between them
  const blockWidth = !availableWidth ? undefined
    : activeMode === 'split' && !stacked ? availableWidth : Math.min(availableWidth, fitWidth)

  return (
    <figure ref={outerRef} data-image-compare="" className="my-2 w-full max-w-[720px]">
      <div
        className={`max-w-full transition-[width] duration-300 ${SPRING} motion-reduce:transition-none`}
        style={{ width: blockWidth }}
      >
        <div className="flex items-center justify-between gap-2 pb-2">
          <div
            role="radiogroup"
            aria-label="Compare screenshots"
            ref={groupRef}
            onKeyDown={moveSelection}
            className="relative inline-flex min-w-0 rounded-full bg-(--chat-surface-muted) p-0.5"
          >
            {thumb ? (
              <span
                aria-hidden="true"
                className={`absolute inset-y-0.5 left-0 rounded-full bg-white shadow-sm dark:bg-neutral-700 ${thumb.ready ? `transition-[transform,width] duration-300 ${SPRING}` : ''} motion-reduce:transition-none`}
                style={{ width: thumb.width, transform: `translateX(${thumb.left}px)` }}
              />
            ) : null}
            {modes.map((option) => {
              const Icon = option === 'split' ? (stacked ? Rows2 : Columns2) : SIDE_ICONS[option]
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={option === activeMode}
                  tabIndex={option === activeMode ? 0 : -1}
                  data-compare-mode={option}
                  onClick={() => setMode(option)}
                  className="relative inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full pl-2 pr-2.5 text-xs text-neutral-500 transition-[color,transform] duration-(--interaction-duration) motion-reduce:transition-none hover:text-neutral-900 active:scale-95 focus-visible:outline-2 focus-visible:outline-blue-500 aria-checked:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 dark:aria-checked:text-white"
                >
                  <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                  {option === 'split' ? (stacked ? 'Stacked' : 'Side by side') : SIDE_LABELS[option]}
                </button>
              )
            })}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {focus ? (
              <button
                type="button"
                aria-pressed={zoomed}
                aria-label={zoomed ? 'Show the whole shot' : 'Zoom to changes'}
                title={zoomed ? 'Show the whole shot' : 'Zoom to changes'}
                onClick={() => setZoomed((value) => !value)}
                className={iconButtonClassName}
              >
                {zoomed ? <ZoomOut className="size-3.5" /> : <ZoomIn className="size-3.5" />}
              </button>
            ) : null}
            {shownSide ? (
              <button
                type="button"
                onClick={() => setPreview(shownSide)}
                aria-label={`Enlarge ${shownSide} screenshot`}
                title="Enlarge"
                className={iconButtonClassName}
              >
                <Maximize2 className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        {shownSide === null ? (
          <div className={stacked ? 'grid gap-2' : 'grid grid-cols-2 gap-2'}>
            {(['before', 'after'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setPreview(side)}
                aria-label={`Enlarge ${side} screenshot`}
                className={`${frameClassName} cursor-zoom-in`}
                style={{ aspectRatio: aspect }}
              >
                {layer(side, true)}
                {label(SIDE_LABELS[side])}
              </button>
            ))}
          </div>
        ) : (
          <div className="max-w-full" style={{ width: frameWidth }}>
            {/* press and hold, or hold space, to see the other version */}
            <div
              role="img"
              tabIndex={0}
              aria-label={`${alts[shownSide] || SIDE_LABELS[shownSide]}. Hold space to see the other version.`}
              className={`${frameClassName} cursor-pointer touch-none select-none`}
              style={{ aspectRatio: aspect }}
              title="Hold to see the other version"
              onKeyDown={(event) => {
                if (event.key !== ' ') return
                event.preventDefault()
                setPeeking(true)
              }}
              onKeyUp={(event) => { if (event.key === ' ') setPeeking(false) }}
              onBlur={() => setPeeking(false)}
              onPointerDown={() => setPeeking(true)}
              onPointerUp={() => setPeeking(false)}
              onPointerLeave={() => setPeeking(false)}
              onPointerCancel={() => setPeeking(false)}
            >
              {layer('before', shownSide === 'before')}
              {layer('after', shownSide === 'after')}
              {peeking && label(SIDE_LABELS[shownSide])}
            </div>
          </div>
        )}

        <figcaption className="flex flex-wrap items-center gap-x-2 px-0.5 pt-1.5 text-[11px] leading-4 text-neutral-500 tabular-nums dark:text-neutral-400">
          {comparison ? <span>{describeChanges(comparison)}</span> : null}
          {sizesDiffer ? <span className="text-amber-600 dark:text-amber-400">sizes differ</span> : null}
          {shownSide ? <span className="ml-auto text-neutral-400 dark:text-neutral-500">hold to compare</span> : null}
        </figcaption>

        <ImagePreviewModal
          open={preview !== null && Boolean(sources[preview])}
          src={preview ? sources[preview] ?? '' : ''}
          alt={preview ? alts[preview] || SIDE_LABELS[preview] : 'Image preview'}
          onClose={() => setPreview(null)}
        />
      </div>
    </figure>
  )
}
