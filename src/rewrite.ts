import type MagicString from 'magic-string'
import type { Context } from './context.ts'
import { MIME, type OutputFormat } from './encoder.ts'
import { OptionError, parseFormats, parseWidths, splitList, type ImageFormat } from './options.ts'
import {
  Skip,
  autoSizes,
  isMovingGif,
  resolveFormats,
  type Candidate,
  type FormatSet,
  type LocalEntry,
} from './picture.ts'
import type { Resolution } from './resolve.ts'
import { parseSrcset } from './srcset.ts'
import { isSvg } from './svg.ts'
import { singleFormat } from './targets.ts'

/** An attribute as written in the source file. */
export interface Attribute {
  /** Lowercase name without framework syntax: `srcSet` and `:srcset` are both `srcset`. */
  name: string
  start: number
  end: number
  /** Source text, used to copy an attribute to another element. */
  raw: string
  /** The value when it is a constant. Undefined when it is only known at runtime. */
  value?: string | undefined
  /** The file, when the value is an imported image. */
  file?: string | undefined
}

export interface Tag {
  start: number
  end: number
  /** Offset right after the tag name. */
  nameEnd: number
  attributes: Attribute[]
  /** Offset of the last spread (`{...props}`), which can override attributes before it. */
  spread?: number | undefined
}

/** An `<img>`, with the `<picture>` around it when there is one. */
export interface ImageMarkup {
  img: Tag
  picture?: { tag: Tag; sources: Tag[]; dynamic: boolean } | undefined
}

/** How a file type writes attributes and refers to files. */
export interface Dialect {
  resolve(url: string): Promise<Resolution>
  attribute(name: string, value: string): string
  /** Attribute that points to generated files. */
  files(name: 'src' | 'srcset', candidates: Candidate[]): string
  /** Attributes that must move to the `<picture>`, such as `key` or `v-if`. */
  hoist(attribute: Attribute): boolean
  /** End of an element without children. */
  close: '>' | ' />'
  /**
   * Vite does not handle a relative `src` in this file type by itself, so files
   * have to be imported even when they do not change.
   */
  needsImports?: boolean
}

export const PREFIX = 'data-srcset-'
const OVERRIDES = ['ignore', 'widths', 'formats', 'quality']

export const find = (tag: Tag, name: string): Attribute | undefined =>
  tag.attributes.find((attribute) => attribute.name === name)

interface Overrides {
  widths?: number[]
  formats?: ImageFormat[]
  quality?: number
}

function readOverrides(img: Tag): Overrides {
  const result: Overrides = {}
  for (const { name, value } of img.attributes) {
    if (!name.startsWith(PREFIX)) continue
    const key = name.slice(PREFIX.length)
    if (!OVERRIDES.includes(key)) {
      throw new OptionError(
        `Unknown attribute "${name}". Available: ${OVERRIDES.map((o) => PREFIX + o).join(', ')}.`,
      )
    }
    if (key === 'ignore') continue
    if (value === undefined) throw new OptionError(`"${name}" must be a constant value.`)
    if (key === 'widths') result.widths = parseWidths(splitList(value).map(Number), `"${name}"`)
    if (key === 'formats') result.formats = parseFormats(splitList(value), `"${name}"`)
    if (key === 'quality') {
      const quality = Number(value)
      if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
        throw new OptionError(`"${name}" must be a whole number from 1 to 100, got "${value}".`)
      }
      result.quality = quality
    }
  }
  return result
}

const TYPE_BY_EXTENSION: Record<string, string> = {
  jxl: MIME.jxl,
  avif: MIME.avif,
  webp: MIME.webp,
  jpg: MIME.jpeg,
  jpeg: MIME.jpeg,
  png: MIME.png,
  gif: MIME.gif,
}

export interface Job {
  context: Context
  dialect: Dialect
  code: string
  id: string
  output: MagicString
}

export type Edit = (output: MagicString) => void

/** Finds the files behind a tag's `srcset` or `src`. */
async function readEntries(
  tag: Tag,
  dialect: Dialect,
): Promise<{ entries: LocalEntry[]; kind: 'src' | 'srcset' }> {
  const src = find(tag, 'src')
  const srcset = find(tag, 'srcset')
  const used = srcset ?? src
  if (!used) throw new Skip('no src')
  for (const attribute of [src, srcset]) {
    if (attribute && tag.spread !== undefined && tag.spread > attribute.start) {
      throw new Skip('a spread after src may override it')
    }
  }
  const locate = async (attribute: Attribute, url: string): Promise<string> => {
    const resolution = await dialect.resolve(url)
    if ('file' in resolution) return resolution.file
    throw Object.assign(new Skip(resolution.skip), { url, missing: resolution.missing, attribute })
  }
  const plain = async (attribute: Attribute): Promise<string> => {
    if (attribute.file) return attribute.file
    if (attribute.value === undefined) throw new Skip(`${attribute.name} is only known at runtime`)
    if (!attribute.value.trim()) throw new Skip(`empty ${attribute.name}`)
    return locate(attribute, attribute.value.trim())
  }

  if (!srcset) return { entries: [{ file: await plain(src!) }], kind: 'src' }
  if (srcset.file) return { entries: [{ file: srcset.file }], kind: 'srcset' }
  if (srcset.value === undefined) throw new Skip('srcset is only known at runtime')
  const parsed = parseSrcset(srcset.value)
  if (!parsed) throw new Skip('srcset is not valid')
  const entries: LocalEntry[] = await Promise.all(
    parsed.map(async ({ url, w, x }) => ({ file: await locate(srcset, url), w, x })),
  )
  // With density descriptors, `src` is the 1x image unless the srcset lists one.
  if (src && parsed.every((entry) => entry.w === undefined && entry.x !== 1)) {
    entries.unshift({ file: await plain(src), x: 1 })
  }
  return { entries, kind: 'srcset' }
}

export const removal =
  (code: string, attribute: Attribute): Edit =>
  (output) => {
    let start = attribute.start
    while (/\s/.test(code[start - 1] ?? '')) start--
    output.remove(start, attribute.end)
  }

/**
 * A new `<source>`. Browsers read it although it is `hidden`, but do not lay it out.
 * Otherwise it takes a place in a grid or flex layout when the `<picture>` has
 * `display: contents`. Written without a value, because React leaves out `hidden=""`.
 */
function sourceTag(dialect: Dialect, set: FormatSet, extra: string[]): string {
  const attributes = [
    dialect.attribute('type', MIME[set.format]),
    ...extra,
    dialect.files('srcset', set.candidates),
    'hidden',
  ]
  return `<source ${attributes.join(' ')}${dialect.close}`
}

interface Sizes {
  /** Written by the author. */
  own: boolean
  text: string
}

const keepSizes: Sizes = { own: true, text: '' }

const usesWidths = (candidates: Candidate[]): boolean =>
  candidates.some((candidate) => candidate.w !== undefined)

/**
 * The `sizes` for a new `<source>`. An author's `srcset` with widths but without
 * `sizes` means 100vw. It stays like that, or the layout would change.
 */
const sizesOf = (set: FormatSet, sizes: Sizes, hadWidths: boolean): string[] =>
  usesWidths(set.candidates) && (sizes.own || !hadWidths) ? [sizes.text] : []

/** Returns `width` and `height` attributes, unless they could change the layout. */
function dimensions(job: Job, img: Tag, natural: { width: number; height: number }): string {
  const { options } = job.context
  const style = find(img, 'style')
  if (!options.dimensions || img.spread !== undefined || (style && /width|height/i.test(style.raw))) return ''
  const [width, height] = [find(img, 'width'), find(img, 'height')]
  const ratio = natural.width / natural.height
  const known = (attribute: Attribute | undefined): number => Number(attribute?.value ?? Number.NaN)
  let size: [name: string, value: number][] = []
  if (!width && !height) {
    size = [
      ['width', natural.width],
      ['height', natural.height],
    ]
  } else if (width && !height && known(width) > 0) size = [['height', Math.round(known(width) / ratio)]]
  else if (height && !width && known(height) > 0) size = [['width', Math.round(known(height) * ratio)]]
  return size.map(([name, value]) => ` ${job.dialect.attribute(name, String(value))}`).join('')
}

/** The `sizes` attribute for a tag: the author's own, the configured one, or a derived one. */
function sizesFor(job: Job, tag: Tag, img: Tag, naturalWidth: number): Sizes {
  const own = find(tag, 'sizes')
  if (own) return { own: true, text: own.raw }
  const { sizes } = job.context.options
  if (sizes !== 'auto') return { own: false, text: job.dialect.attribute('sizes', sizes) }
  const width = Number(find(img, 'width')?.value)
  const lazy = find(img, 'loading')?.value === 'lazy'
  return {
    own: false,
    text: job.dialect.attribute('sizes', autoSizes(width > 0 ? width : naturalWidth, lazy)),
  }
}

/** Imports the author's own relative files, for file types where Vite leaves them alone. */
async function importFiles(job: Job, tag: Tag, names: ('src' | 'srcset')[]): Promise<Edit[]> {
  const { dialect } = job
  if (!dialect.needsImports) return []
  const edits: Edit[] = []
  for (const name of names) {
    const attribute = find(tag, name)
    if (!attribute?.value) continue
    const parsed = name === 'src' ? [{ url: attribute.value.trim() }] : (parseSrcset(attribute.value) ?? [])
    if (parsed.every(({ url }) => url.startsWith('/'))) continue
    const candidates: Candidate[] = []
    for (const { url, ...size } of parsed) {
      const resolution = await dialect.resolve(url)
      if (!('file' in resolution)) continue
      const { file } = resolution
      candidates.push({ file, bytes: 0, inline: await job.context.inlines(file), ...size })
    }
    if (candidates.length !== parsed.length) continue
    edits.push((output) => output.overwrite(attribute.start, attribute.end, dialect.files(name, candidates)))
  }
  return edits
}

/** Points an existing tag at generated files. `both` includes the `src` next to a `srcset`. */
function updateTag(job: Job, tag: Tag, set: FormatSet, sizes: Sizes, both = false): Edit[] {
  const { dialect } = job
  const src = find(tag, 'src')
  const srcset = find(tag, 'srcset')
  const largest = set.candidates.at(-1)!
  /** Without the size, which a `src` cannot have. */
  const plain = ({ file, bytes, inline = false }: Candidate): Candidate[] => [{ file, bytes, inline }]
  const list = srcset || set.candidates.length > 1 ? dialect.files('srcset', set.candidates) : ''
  const extra = usesWidths(set.candidates) && !sizes.own ? ` ${sizes.text}` : ''
  const edits: Edit[] = []
  if (srcset) {
    edits.push((output) => output.overwrite(srcset.start, srcset.end, list + extra))
    if (src && both) {
      // With density descriptors, `src` is the 1x image.
      const first = set.candidates.find((candidate) => candidate.x === 1) ?? largest
      edits.push((output) => output.overwrite(src.start, src.end, dialect.files('src', plain(first))))
    }
  } else if (src) {
    const text = [dialect.files('src', plain(largest)), list].filter(Boolean).join(' ') + extra
    edits.push((output) => output.overwrite(src.start, src.end, text))
  }
  return edits
}

/** The formats for an image, and whether files the author listed in other formats can go. */
function chosenFormats(context: Context, overrides: Overrides) {
  if (overrides.formats) return { formats: overrides.formats, universal: new Set<string>(), replace: false }
  const { formats, universal } = context.formats.markup
  return { formats, universal, replace: universal.size > 0 && !formats.includes('original') }
}

/** Whether Vite would put all these files into the page. */
const inlinesAll = async (context: Context, entries: LocalEntry[]): Promise<boolean> =>
  (await Promise.all(entries.map(({ file }) => context.inlines(file)))).every(Boolean)

/** Whether a `src` next to a `srcset` is a local image, so another one can take its place. */
async function isLocal(dialect: Dialect, src: Attribute | undefined): Promise<boolean> {
  if (!src || src.file) return Boolean(src)
  return Boolean(src.value?.trim()) && 'file' in (await dialect.resolve(src.value!.trim()))
}

/** Points an `<img>` at a smaller version of its SVG file. One file is enough for all sizes. */
async function rewriteSvg(job: Job, img: Tag, { file }: LocalEntry): Promise<Edit[]> {
  const { context, dialect } = job
  if (!context.svg) throw new Skip('SVG files need the "svg" option')
  const src = find(img, 'src')!
  const smaller = context.dev ? undefined : await context.svg(file)
  if (!smaller || smaller.file === file) return importFiles(job, img, ['src'])
  const inline = await context.inlines(file, smaller.file)
  const text = dialect.files('src', [{ file: smaller.file, bytes: smaller.bytes, inline }])
  return [(output) => output.overwrite(src.start, src.end, text)]
}

/** Wraps a lone `<img>` in a `<picture>`. */
async function rewriteImg(job: Job, img: Tag, overrides: Overrides): Promise<Edit[]> {
  const { context, dialect, code } = job
  const { options } = context
  const { entries, kind } = await readEntries(img, dialect)
  if (kind === 'srcset' && options.existing === 'skip')
    throw new Skip('existing srcset, and "existing" is "skip"')
  if (entries.some((entry) => !context.accepts(entry.file))) throw new Skip('excluded by include/exclude')
  if (entries.some((entry) => isSvg(entry.file))) {
    if (kind === 'srcset') throw new Skip('an SVG file in a srcset')
    return rewriteSvg(job, img, entries[0]!)
  }

  const { formats, universal, replace } = chosenFormats(context, overrides)
  const hadWidths = entries.some((entry) => entry.w !== undefined)
  // The 1x image decides the natural size.
  const smallest = entries.reduce(
    (best, entry, i) => ((entry.x ?? 1) < (entries[best]!.x ?? 1) ? i : best),
    0,
  )
  const edits: Edit[] = []
  let sources = ''
  let extra = ''

  if (context.preview) {
    const images = await Promise.all(entries.map((entry) => context.encoder.inspect(entry.file)))
    if (images.some((image) => image.animated && !isMovingGif(image))) throw new Skip('animated image')
    if (Math.max(...images.map((image) => image.bytes)) < options.minSize)
      throw new Skip('smaller than minSize')
    if (!hadWidths) extra = dimensions(job, img, images[smallest]!)
    edits.push(...(await importFiles(job, img, ['src', 'srcset'])))
  } else {
    // An image that becomes a part of the page is loaded by everyone, so there is only one version.
    const inline = await inlinesAll(context, entries)
    const mode =
      kind === 'src' ? 'create' : options.existing === 'extend' && !inline ? 'extend' : 'formats-only'
    const { widths = options.widths } = overrides
    const request = inline
      ? { formats: singleFormat({ formats, universal }), widths: [Math.max(...widths)], replace: true }
      : { formats, replace }
    const plan = await context.plan({ entries, mode, ...overrides, universal, ...request })
    const { candidates = [] } = plan.fallback ?? {}
    // Also when it is small enough now, and there is nothing to choose from.
    const [only] = plan.sources.length === 0 && candidates.length === 1 ? candidates : []
    if (inline || (only && (await context.inlines(plan.main.file, only.file)))) {
      for (const candidate of candidates) candidate.inline = true
    }
    const sizes = sizesFor(job, img, img, plan.main.width)
    for (const set of plan.sources) sources += sourceTag(dialect, set, sizesOf(set, sizes, hadWidths))
    const both = request.replace && kind === 'srcset' && (await isLocal(dialect, find(img, 'src')))
    if (plan.fallback) edits.push(...updateTag(job, img, plan.fallback, hadWidths ? keepSizes : sizes, both))
    const untouched: ('src' | 'srcset')[] = plan.fallback ? [] : ['srcset']
    if (!plan.fallback || (kind === 'srcset' && !both)) untouched.push('src')
    edits.push(...(await importFiles(job, img, untouched)))
    if (!hadWidths) extra = dimensions(job, img, plan.images[smallest]!)
  }

  if (extra) edits.push((output) => output.appendLeft(img.nameEnd, extra))
  // Nothing comes before a format that all browsers show, so there is nothing to put into a <picture>.
  if (new Set(formats).size > 1 && !universal.has(formats[0]!)) {
    const hoisted = img.attributes.filter((attribute) => dialect.hoist(attribute))
    edits.push(...hoisted.map((attribute) => removal(code, attribute)))
    const attributes = [
      ...hoisted.map((attribute) => attribute.raw),
      ...Object.entries(options.pictureAttributes).map(([name, value]) => dialect.attribute(name, value)),
    ]
    const open = `<picture${attributes.map((attribute) => ` ${attribute}`).join('')}>${sources}`
    edits.push((output) => output.prependRight(img.start, open).appendLeft(img.end, '</picture>'))
  }
  return edits
}

/** The type of the images in an existing `<source>`. */
function typeOf(source: Tag): string | undefined {
  const type = find(source, 'type')
  if (type) return type.value?.toLowerCase()
  const srcset = find(source, 'srcset')
  const url = srcset?.file ?? parseSrcset(srcset?.value ?? '')?.[0]?.url
  return TYPE_BY_EXTENSION[/\.(\w+)(?:[?#].*)?$/.exec(url ?? '')?.[1]?.toLowerCase() ?? '']
}

/** Adds the missing formats to a `<picture>` the author wrote. */
async function rewritePicture(
  job: Job,
  { img, picture }: Required<Pick<ImageMarkup, 'img'>> & { picture: NonNullable<ImageMarkup['picture']> },
  overrides: Overrides,
): Promise<Edit[]> {
  const { context, dialect } = job
  const { options } = context
  if (options.existing === 'skip') throw new Skip('existing <picture>, and "existing" is "skip"')
  if (picture.dynamic) throw new Skip('<picture> has children that are only known at runtime')
  if (context.preview) {
    const tags = [img, ...picture.sources]
    return (await Promise.all(tags.map((tag) => importFiles(job, tag, ['src', 'srcset'])))).flat()
  }

  const { formats, universal, replace } = chosenFormats(context, overrides)
  const groups = new Map<string, Tag[]>()
  for (const source of picture.sources) {
    const media = find(source, 'media')?.raw ?? ''
    groups.set(media, [...(groups.get(media) ?? []), source])
  }
  if (!groups.has('')) groups.set('', [])

  const edits: Edit[] = []
  let reason: unknown
  for (const [media, sources] of groups) {
    const base = media ? sources.at(-1)! : img
    const others = media ? sources.slice(0, -1) : sources
    try {
      const { entries } = await readEntries(base, dialect)
      const present = new Set(others.map(typeOf))
      if (present.has(undefined)) throw new Skip('<source> has an unknown type')
      if (entries.some((entry) => !context.accepts(entry.file))) throw new Skip('excluded by include/exclude')
      if (entries.some((entry) => isSvg(entry.file))) throw new Skip('an SVG file in a <picture>')
      const main = await context.encoder.inspect(entries.at(-1)!.file)
      const missing = formats.filter((format) => format !== 'original' && !present.has(MIME[format]))
      if (missing.length === 0 && !formats.includes('original')) continue
      const hadWidths = entries.some((entry) => entry.w !== undefined)
      // Other sources and a `type` are decisions of the author, which new files could contradict.
      const alone = replace && others.length === 0 && !find(base, 'type')
      const inline = await inlinesAll(context, entries)
      if (inline && !alone) throw new Skip('Vite puts all files of this <picture> into the page')
      const plan = await context.plan({
        entries,
        mode: options.existing === 'extend' && !inline ? 'extend' : 'formats-only',
        ...overrides,
        formats: inline
          ? singleFormat({ formats, universal })
          : formats.includes('original')
            ? [...missing, 'original']
            : missing,
        universal,
        replace: alone,
      })
      for (const candidate of plan.fallback?.candidates ?? []) candidate.inline = inline
      const sizes = sizesFor(job, base, img, plan.main.width)
      const ranking = resolveFormats(formats, main.format)
      const rank = (type: string | undefined): number => {
        const index = ranking.findIndex((format: OutputFormat) => MIME[format] === type)
        return index === -1 ? Number.POSITIVE_INFINITY : index
      }
      for (const set of plan.sources) {
        const before = others.find((source) => rank(typeOf(source)) > rank(MIME[set.format])) ?? base
        const text = sourceTag(dialect, set, [...(media ? [media] : []), ...sizesOf(set, sizes, hadWidths)])
        edits.push((output) => output.appendLeft(before.start, text))
      }
      const both = alone && !media && (await isLocal(dialect, find(base, 'src')))
      if (plan.fallback)
        edits.push(...updateTag(job, base, plan.fallback, hadWidths ? keepSizes : sizes, both))
      else edits.push(...(await importFiles(job, base, ['src', 'srcset'])))
      for (const source of others) edits.push(...(await importFiles(job, source, ['srcset'])))
      if (!media && !hadWidths && groups.size === 1) {
        const extra = dimensions(job, img, plan.main)
        if (extra) edits.push((output) => output.appendLeft(img.nameEnd, extra))
      }
    } catch (error) {
      if (!(error instanceof Skip)) throw error
      reason = error
    }
  }
  if (edits.length === 0 && reason) throw reason
  return edits
}

export const lineAt = (code: string, offset: number): number => code.slice(0, offset).split('\n').length

/** Reports why an element stays as it is. Returns false for real errors. */
export function explain(
  context: Context,
  error: unknown,
  id: string,
  line: number,
  fallback: string,
): boolean {
  if (!(error instanceof Skip)) {
    context.fail(error, id, line)
    return false
  }
  const { url, missing } = error as Skip & { url?: string; missing?: boolean }
  const label = url ?? fallback
  const where = `${context.report.relative(id)}:${line}`
  context.report.skipped(where, label, error.message)
  if (missing && /^\.\.?\//.test(label)) context.report.warn(`${where} Image not found: ${label}`)
  return true
}

/** Rewrites one `<img>` or `<picture>`. Nothing is changed when any step fails. */
export async function rewriteImage(job: Job, markup: ImageMarkup): Promise<void> {
  const { context, code, id, output } = job
  const { img, picture } = markup
  const line = lineAt(code, img.start)
  const tags = picture ? [img, picture.tag, ...picture.sources] : [img]
  const own = tags.flatMap((tag) => tag.attributes).filter((attribute) => attribute.name.startsWith(PREFIX))
  let edits: Edit[] = []
  let skipped = false
  try {
    if (tags.some((tag) => find(tag, 'vite-ignore'))) throw new Skip('vite-ignore')
    if (own.some((attribute) => attribute.name === `${PREFIX}ignore`)) throw new Skip('data-srcset-ignore')
    const overrides = readOverrides(img)
    edits = picture
      ? await rewritePicture(job, { img, picture }, overrides)
      : await rewriteImg(job, img, overrides)
  } catch (error) {
    const label = find(img, 'src')?.value ?? find(img, 'srcset')?.value ?? '<img>'
    skipped = explain(context, error, id, line, label)
  }
  // A later instance of the plugin still needs the attributes of images that this one skips.
  if (!skipped || context.last) for (const attribute of own) removal(code, attribute)(output)
  for (const edit of edits) edit(output)
}
