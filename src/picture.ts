import type { Encoder, OutputFormat, SourceFormat, SourceImage } from './encoder.ts'
import type { ImageFormat } from './options.ts'

/** A `srcset` candidate that points to a file on disk. */
export interface Candidate {
  file: string
  bytes: number
  w?: number
  x?: number
  /** The file becomes a part of the page instead of being linked. */
  inline?: boolean
}

export interface FormatSet {
  format: SourceFormat
  candidates: Candidate[]
}

export interface LocalEntry {
  file: string
  w?: number | undefined
  x?: number | undefined
}

export interface PlanRequest {
  entries: LocalEntry[]
  /** `create` replaces a plain `src`; the others keep the files the author listed. */
  mode: 'create' | 'extend' | 'formats-only'
  formats: ImageFormat[]
  widths: number[]
  quality?: number | undefined
  minSize: number
  /** Formats that all target browsers show. What follows the best of them is not needed. */
  universal?: ReadonlySet<string>
  /** Use new files instead of the ones the author listed, because their format is not needed. */
  replace?: boolean
  /** Leave out formats that save nothing. */
  dropLarger?: boolean
  /** Only decide on names. The files are created when a browser asks for them. */
  lazy?: boolean
}

export interface Plan {
  /** Sets for new `<source>` elements, best first. */
  sources: FormatSet[]
  /** The set for the element that was already there. Undefined when it can stay as it is. */
  fallback: FormatSet | undefined
  main: SourceImage
  images: SourceImage[]
}

/** Thrown when an image should be left alone. The message says why. */
export class Skip extends Error {
  override name = 'Skip'
}

/** The widths to generate for an image: never larger than the image itself. */
export function planWidths(original: number, widths: number[]): number[] {
  const largest = Math.max(...widths)
  const smaller = widths.filter((width) => width < original)
  return original <= largest ? [...smaller, original] : smaller
}

/** Turns `original` into a real format. A GIF that does not move becomes a PNG. */
export function resolveFormats(formats: ImageFormat[], original: SourceFormat): OutputFormat[] {
  const own = original === 'gif' ? 'png' : original
  return [...new Set(formats.map((format) => (format === 'original' ? own : format)))]
}

/** A `sizes` value that keeps the layout of an image without one. */
export function autoSizes(displayWidth: number, lazy: boolean): string {
  return `${lazy ? 'auto, ' : ''}(max-width: ${displayWidth}px) 100vw, ${displayWidth}px`
}

const largestBytes = (set: FormatSet): number => set.candidates.at(-1)!.bytes

/** Drops formats that do not save anything compared to a format that follows them. */
export function dropUseless(sets: FormatSet[]): FormatSet[] {
  return sets.filter((set, index) =>
    sets.slice(index + 1).every((later) => largestBytes(set) < largestBytes(later)),
  )
}

/** The only animated images that get smaller without losing much. */
export const isMovingGif = (image: SourceImage): boolean => image.animated && image.format === 'gif'

const sameRatio = (a: SourceImage, b: SourceImage): boolean =>
  Math.abs(a.width / a.height - b.width / b.height) / (a.width / a.height) < 0.02

interface Item {
  image: SourceImage
  width: number
  w?: number
  x?: number
  /** Listed by the author, so the original format does not need a new file. */
  own: boolean
}

export async function planImage(encoder: Encoder, request: PlanRequest): Promise<Plan> {
  const { entries, mode, widths, quality } = request
  const images = await Promise.all(entries.map((entry) => encoder.inspect(entry.file)))
  const animated = images.some((image) => image.animated)
  if (animated && !images.every(isMovingGif)) throw new Skip('animated image')
  if (Math.max(...images.map((image) => image.bytes)) < request.minSize)
    throw new Skip('smaller than minSize')

  const rank = (entry: LocalEntry): number => entry.w ?? entry.x ?? 1
  const order = entries.map((_, index) => index).sort((a, b) => rank(entries[a]!) - rank(entries[b]!))
  const mainIndex = order.at(-1)!
  const main = images[mainIndex]!
  const mainWidth = entries[mainIndex]!.w

  let items: Item[]
  const plain = entries.length === 1 && mainWidth === undefined && (entries[0]!.x ?? 1) === 1
  if (plain) {
    const planned = mode === 'formats-only' ? [main.width] : planWidths(main.width, widths)
    items = planned.map((width) => ({
      image: main,
      width,
      own: mode !== 'create' && width === main.width,
      ...(planned.length > 1 ? { w: width } : {}),
    }))
  } else {
    items = order.map((index) => {
      const { w, x } = entries[index]!
      const image = images[index]!
      return { image, width: image.width, own: true, ...(w === undefined ? { x: x ?? 1 } : { w }) }
    })
    // Only fill gaps when the candidates really are one image and the author's numbers are right.
    const honest = mainWidth !== undefined && Math.abs(mainWidth - main.width) / main.width < 0.02
    if (mode === 'extend' && honest && images.every((image) => sameRatio(image, main))) {
      const known = entries.map((entry) => entry.w!)
      const missing = widths.filter(
        (width) => width < mainWidth && known.every((other) => Math.abs(other - width) / width > 0.1),
      )
      items.push(...missing.map((width) => ({ image: main, width, w: width, own: false })))
      items.sort((a, b) => a.w! - b.w!)
    }
  }

  const describe = ({ w, x }: Item) => ({
    ...(w === undefined ? {} : { w }),
    ...(x === undefined ? {} : { x }),
  })
  const { universal = new Set(), dropLarger = true, lazy = false } = request
  const variant = async (item: Item, format: OutputFormat): Promise<Candidate> => {
    if (lazy) {
      const file = encoder.prepare(item.image, format, item.width, quality)
      return { file, bytes: 0, ...describe(item) }
    }
    const { file, bytes } = await encoder.encode(item.image, format, item.width, quality)
    return { file, bytes, ...describe(item) }
  }
  const own = (item: Item): Candidate => ({
    file: item.image.file,
    bytes: item.image.bytes,
    ...describe(item),
  })
  // The largest file decides whether a format is worth it, so the others wait for that decision.
  const largest = items.at(-1)!
  const others = items.slice(0, -1)
  const start = (list: OutputFormat[]): Promise<FormatSet[]> =>
    Promise.all(list.map(async (format) => ({ format, candidates: [await variant(largest, format)] })))
  const complete = async ({ format, candidates }: FormatSet): Promise<FormatSet> => ({
    format,
    candidates: [
      ...(await Promise.all(others.map((item) => variant(item, format as OutputFormat)))),
      ...candidates,
    ],
  })
  const select = dropLarger && !lazy ? dropUseless : (sets: FormatSet[]) => sets

  if (animated) {
    // No other format works in animations everywhere.
    if (!request.formats.includes('webp')) throw new Skip('only WebP can replace an animated GIF')
    const [webp] = await start(['webp'])
    if (dropLarger && !lazy && largestBytes(webp!) >= main.bytes) {
      throw new Skip('no format is smaller than the original')
    }
    const set = await complete(webp!)
    const enough = universal.has('webp') || request.formats.at(-1) === 'webp'
    return enough && (mode === 'create' || request.replace)
      ? { sources: [], fallback: set, main, images }
      : { sources: [set], fallback: undefined, main, images }
  }

  const formats = resolveFormats(request.formats, main.format)
  if (mode === 'create' || request.replace) {
    /** An `<img>` can mix formats, so a JPEG or PNG that is smaller than its new version stays. */
    const smaller = (item: Item, candidate: Candidate): Candidate => {
      const { bytes, format, hasMetadata, width } = item.image
      const usable = universal.size > 0 && dropLarger && !lazy && !hasMetadata && width === item.width
      return usable && /^(?:jpeg|png|gif)$/.test(format) && bytes <= candidate.bytes ? own(item) : candidate
    }
    const sets = await start(formats)
    const last = sets.at(-1)!
    last.candidates = last.candidates.map((candidate) => smaller(largest, candidate))
    const selected = select(sets)
    const enough = selected.findIndex(({ format }) => universal.has(format))
    const needed = await Promise.all(
      (enough === -1 ? selected : selected.slice(0, enough + 1)).map((set) => complete(set)),
    )
    const fallback = needed.at(-1)!
    fallback.candidates = fallback.candidates.map((candidate, index) => smaller(items[index]!, candidate))
    return { sources: needed.slice(0, -1), fallback, main, images }
  }

  const extended =
    main.format !== 'gif' && request.formats.includes('original') && items.some((item) => !item.own)
  const sets = await start(formats.filter((format) => format !== main.format))
  const base: FormatSet = { format: main.format, candidates: [{ file: main.file, bytes: main.bytes }] }
  const [sources, candidates] = await Promise.all([
    Promise.all(
      select([...sets, base])
        .slice(0, -1)
        .map((set) => complete(set)),
    ),
    extended
      ? Promise.all(items.map((item) => (item.own ? own(item) : variant(item, main.format as OutputFormat))))
      : undefined,
  ])
  return { sources, fallback: candidates && { format: main.format, candidates }, main, images }
}
