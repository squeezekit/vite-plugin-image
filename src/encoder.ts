import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'
import { OptionError, type EncodeOptions } from './options.ts'
import { SEARCH_VERSION, findSmallest, keepDetails, type Trial } from './search.ts'
import type { Pixels } from './similarity.ts'

export type OutputFormat = keyof EncodeOptions
/** GIF files are only read. WebP does the same with much less data. */
export type SourceFormat = OutputFormat | 'gif'

export const MIME: Record<SourceFormat, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  png: 'image/png',
  jxl: 'image/jxl',
  gif: 'image/gif',
}
const EXTENSION: Record<OutputFormat, string> = {
  avif: 'avif',
  webp: 'webp',
  jpeg: 'jpg',
  png: 'png',
  jxl: 'jxl',
}

/**
 * How many threads work on one AVIF. The number changes the bytes of the file, and by
 * default it depends on the computer. Then a laptop and a CI machine would create
 * different file names for the same image, and visitors would download it again.
 */
const THREADS = 4

/** Larger images are compared at a smaller size. */
const COMPARED_PIXELS = 8_000_000

/** sharp can only write JPEG XL when its libvips was built with it. */
export const canWriteJxl = Boolean(
  (sharp.format as unknown as Record<string, typeof sharp.format.webp>).jxl?.output.buffer,
)

/** Fails with an explanation when this sharp cannot write JPEG XL. */
export function checkJxl(): void {
  if (canWriteJxl) return
  throw new OptionError(
    `"jxl" needs a version of sharp that can write JPEG XL. sharp ${sharp.versions.sharp} from npm cannot do that. Remove "jxl" from the formats for now.`,
  )
}

/** What we know about an image file on disk. Width and height are as displayed. */
export interface SourceImage {
  file: string
  hash: string
  bytes: number
  format: SourceFormat
  width: number
  height: number
  animated: boolean
  /** Carries EXIF, ICC, XMP or IPTC data, so its bytes should not be reused as they are. */
  hasMetadata: boolean
  /** A WebP or AVIF file that lost quality when it was created. */
  compressed: boolean
}

export interface Variant {
  file: string
  bytes: number
  /** True when the file was already in the cache before this build. */
  cached: boolean
}

/** A file that is only created when a browser asks for it. */
export interface Prepared {
  file: string
  /** Changes when the content of the file does. */
  key: string
  format: OutputFormat
  source: SourceImage
  create(): Promise<Variant>
}

export interface Measure {
  /** Names of settings that must not change, because the user chose them. */
  chosen: Record<OutputFormat, string[]>
  /** Also try many settings for each image to find the smallest file. */
  search: boolean
}

export interface EncoderConfig {
  root: string
  cacheDir: string
  concurrency?: number | undefined
  encode: Required<EncodeOptions>
  /** Settings for a second attempt. The smaller file wins. */
  alternative?: Partial<Record<OutputFormat, Record<string, unknown>>>
  /** Compare each file with its source, and use a better quality when details get lost. */
  measure?: Measure | undefined
  /** Replace files that an earlier build left in the cache. */
  refresh?: boolean
  /** Called before the first search, because it takes long. */
  onSearch?: () => void
  /** Called for every requested variant once its file exists. */
  onVariant?: (variant: Variant) => void
}

/** A short hash that identifies some content. */
export const digest = (...parts: (string | Buffer)[]): string => {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part)
  return hash.digest('hex').slice(0, 16)
}

/** ASCII file name without characters that need escaping in a `srcset`. */
function safeStem(file: string): string {
  const stem = path
    .parse(file)
    .name.replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return stem || 'image'
}

/** sharp only decodes the first frame of an animated PNG, so we have to notice them ourselves. */
function isAnimatedPng(bytes: Buffer): boolean {
  let offset = 8
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (type === 'acTL') return true
    if (type === 'IDAT') return false
    offset += 12 + bytes.readUInt32BE(offset)
  }
  return false
}

/** WebP can be lossless. That is written in the name of the part with the pixels. */
function isLossyWebp(bytes: Buffer): boolean {
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('latin1', offset, offset + 4)
    if (type === 'VP8 ') return true
    if (type === 'VP8L') return false
    const size = bytes.readUInt32LE(offset + 4)
    offset += 8 + size + (size % 2)
  }
  return false
}

/** Files that were prepared but may not exist yet, for all instances of the plugin. */
const prepared = new Set<string>()
export const isPrepared = (file: string): boolean => prepared.has(path.normalize(file))

function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: (() => void)[] = []
  return async (task) => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    else active++
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

export class Encoder {
  readonly #config: EncoderConfig
  readonly #run: ReturnType<typeof limiter>
  readonly #sources = new Map<string, { stamp: string; image: Promise<SourceImage> }>()
  readonly #variants = new Map<string, Promise<Variant>>()
  readonly #prepared = new Map<string, Prepared>()

  constructor(config: EncoderConfig) {
    this.#config = config
    const automatic = Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2)))
    this.#run = limiter(config.concurrency ?? automatic)
  }

  async inspect(file: string): Promise<SourceImage> {
    const info = await stat(file)
    const stamp = `${info.mtimeMs}:${info.size}`
    const known = this.#sources.get(file)
    if (known?.stamp === stamp) return known.image
    const image = this.#read(file)
    this.#sources.set(file, { stamp, image })
    return image
  }

  async #read(file: string): Promise<SourceImage> {
    const bytes = await readFile(file)
    const meta = await sharp(bytes).metadata()
    const format = (meta.format as string) === 'heif' ? 'avif' : (meta.format as string)
    if (!(format in MIME)) throw new Error(`unsupported image format "${format}"`)
    const turned = (meta.orientation ?? 1) >= 5
    return {
      file,
      hash: digest(bytes),
      bytes: bytes.length,
      format: format as SourceFormat,
      width: turned ? meta.height : meta.width,
      height: turned ? meta.width : meta.height,
      animated: (meta.pages ?? 1) > 1 || (format === 'png' && isAnimatedPng(bytes)),
      hasMetadata: Boolean(meta.exif || meta.icc || meta.xmp || meta.iptc),
      compressed: format === 'avif' || (format === 'webp' && isLossyWebp(bytes)),
    }
  }

  /** Encodes an image, or returns the cached result of an earlier build. */
  async encode(source: SourceImage, format: OutputFormat, width: number, quality?: number): Promise<Variant> {
    const { key, name, settings } = this.#describe(source, format, width, quality)
    const done = await this.store(key, name, async () => {
      const input = await readFile(source.file)
      const output = source.animated
        ? await this.#animation(input, format, width, settings)
        : this.#config.measure && (format !== 'png' || this.#config.measure.search)
          ? await this.#measured(source, input, format, width, settings, quality !== undefined)
          : await this.#smaller(
              sharp(input).autoOrient().resize({ width, withoutEnlargement: true }),
              format,
              settings,
            )
      const sameImage = format === source.format && width === source.width && !source.hasMetadata
      return sameImage && output.length >= input.length ? input : output
    })
    this.#config.onVariant?.(done)
    return done
  }

  /** Decides on the name of a file, but only creates it when `find` leads to it. */
  prepare(source: SourceImage, format: OutputFormat, width: number, quality?: number): string {
    const { key, name } = this.#describe(source, format, width, quality)
    const file = path.join(this.#config.cacheDir, key, name)
    const create = (): Promise<Variant> => this.encode(source, format, width, quality)
    this.#prepared.set(`${key}/${name}`, { file, key, format, source, create })
    prepared.add(file)
    return file
  }

  /** Finds a prepared file by a URL or path that ends with its folder and name. */
  find(url: string): Prepared | undefined {
    const [, tail] = /[/\\]([\da-f]{16}[/\\][^/\\]+)$/.exec(url.split(/[?#]/)[0]!) ?? []
    if (!tail) return undefined
    const name = tail.replace('\\', '/')
    try {
      return this.#prepared.get(name) ?? this.#prepared.get(decodeURIComponent(name))
    } catch {
      return undefined
    }
  }

  /** The folder and name of a file in the cache. They stay the same when the cache is somewhere else. */
  shortName(file: string): string | undefined {
    const [key = '', name, ...rest] = path.relative(this.#config.cacheDir, file).split(path.sep)
    return /^[\da-f]{16}$/.test(key) && name && rest.length === 0 ? `${key}/${name}` : undefined
  }

  /** Finds a file in the cache by a relative URL with its `shortName`. */
  locate(url: string): string | undefined {
    const [, key, name] = /^\.\/([\da-f]{16})\/([^/\\?#]+)(?:\?|$)/.exec(url) ?? []
    if (!key || !name) return undefined
    const names = [name]
    try {
      names.push(decodeURIComponent(name))
    } catch {
      // The name itself contains a percent sign.
    }
    return names.map((known) => path.join(this.#config.cacheDir, key, known)).find((file) => existsSync(file))
  }

  #describe(source: SourceImage, format: OutputFormat, width: number, quality?: number) {
    const { measure } = this.#config
    const settings = { ...this.#config.encode[format], ...(quality && format !== 'png' ? { quality } : {}) }
    const key = digest(
      source.hash,
      format,
      String(width),
      JSON.stringify([settings, this.#config.alternative?.[format]]),
      sharp.versions.sharp ?? '',
      measure ? JSON.stringify([SEARCH_VERSION, measure.search, measure.chosen[format], quality]) : '',
    )
    return { key, name: `${safeStem(source.file)}-${width}w.${EXTENSION[format]}`, settings }
  }

  /** Photos get smaller with lossy frames, and recordings of a screen with lossless ones. */
  async #animation(input: Buffer, format: OutputFormat, width: number, settings: object): Promise<Buffer> {
    const attempts = 'lossless' in settings ? [{}] : [{}, { lossless: true }]
    const files = await Promise.all(
      attempts.map((attempt) => {
        const image = sharp(input, { animated: true, limitInputPixels: false })
        const resized = image.resize({ width, withoutEnlargement: true })
        return this.#write(resized, format, { minSize: true, ...settings, ...attempt })
      }),
    )
    return files.reduce((best, file) => (file.length < best.length ? file : best))
  }

  async #write(image: Sharp, format: OutputFormat, settings: object): Promise<Buffer> {
    if (format === 'jxl') checkJxl()
    // This counts for the whole process, so another tool may have changed it.
    sharp.concurrency(THREADS)
    return image[format](settings).toBuffer()
  }

  async #smaller(image: Sharp, format: OutputFormat, settings: object): Promise<Buffer> {
    const second = this.#config.alternative?.[format]
    const file = await this.#write(image.clone(), format, settings)
    if (!second) return file
    const other = await this.#write(image, format, { ...settings, ...second })
    return other.length < file.length ? other : file
  }

  /** Compares files with the source. `exact` means that the quality was chosen for this image. */
  async #measured(
    source: SourceImage,
    input: Buffer,
    format: OutputFormat,
    width: number,
    settings: object,
    exact: boolean,
  ): Promise<Buffer> {
    const { chosen, search } = this.#config.measure!
    if (search) this.#config.onSearch?.()
    // Every attempt starts from the same small image, so the source is only read once.
    const image = sharp(input).autoOrient().resize({ width, withoutEnlargement: true })
    const resized = await image.png({ compressionLevel: 1 }).toBuffer()
    const { hasAlpha, width: columns, height: rows } = await sharp(resized).metadata()
    // Single pixels do not matter in huge images, and comparing them would need a lot of memory.
    let shrink = 1
    while ((columns * rows) / shrink ** 2 > COMPARED_PIXELS) shrink *= 2
    const pixels = async (file: Buffer): Promise<Pixels> => {
      const flat = sharp(file).toColourspace('srgb')
      if (shrink > 1) flat.resize(Math.ceil(columns / shrink))
      const { data, info } = await (hasAlpha ? flat.ensureAlpha() : flat.removeAlpha())
        .raw()
        .toBuffer({ resolveWithObject: true })
      return { data, width: info.width, height: info.height, channels: info.channels }
    }
    const trial: Trial = {
      format,
      settings: { ...settings },
      fixed: new Set([...chosen[format], ...(exact ? ['quality'] : [])]),
      original: await pixels(resized),
      lossy: source.compressed || source.format === 'jpeg',
      encode: (changes) => this.#write(sharp(resized), format, changes),
      decode: pixels,
    }
    const kept = await keepDetails(trial, this.#config.alternative?.[format])
    return search ? findSmallest(trial, kept) : kept.file
  }

  /** Creates a file in the cache, unless this or an earlier build already did. The key identifies its content. */
  store(key: string, name: string, create: () => Promise<Buffer>): Promise<Variant> {
    const target = path.join(this.#config.cacheDir, key, name)
    let variant = this.#variants.get(target)
    if (!variant) {
      variant = this.#produce(target, create)
      this.#variants.set(target, variant)
      // In dev, a file that failed can be asked for again.
      variant.catch(() => this.#variants.delete(target))
    }
    return variant
  }

  async #produce(target: string, create: () => Promise<Buffer>): Promise<Variant> {
    const existing = await stat(target).catch(() => undefined)
    if (existing && !this.#config.refresh) return { file: target, bytes: existing.size, cached: true }
    return this.#run(async () => {
      const output = await create()
      await mkdir(path.dirname(target), { recursive: true })
      // Rename is atomic, so an interrupted build never leaves half a file in the cache.
      const temporary = `${target}.${randomUUID()}.tmp`
      await writeFile(temporary, output)
      await rename(temporary, target)
      return { file: target, bytes: output.length, cached: false }
    })
  }
}
