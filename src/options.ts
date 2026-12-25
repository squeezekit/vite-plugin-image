import sharp, {
  type AvifOptions,
  type JpegOptions,
  type JxlOptions,
  type PngOptions,
  type WebpOptions,
} from 'sharp'
import type { FilterPattern } from 'vite'
import type { Measure } from './encoder.ts'

/** An output format. `'original'` keeps the format of the source file. */
export type ImageFormat = 'jxl' | 'avif' | 'webp' | 'original'

/** How much time to spend on each image. */
export type Effort = 'fast' | 'balanced' | 'high' | 'best' | 'paranoid'

export interface EffortOptions {
  /**
   * For the dev server, where images are encoded when the browser asks for them.
   * `false` encodes nothing in dev and shows your own files.
   * @default 'balanced'
   */
  dev?: Exclude<Effort, 'paranoid'> | false
  /**
   * For builds.
   * @default 'best'
   */
  build?: Effort
}

export interface EncodeOptions {
  /**
   * Options passed to sharp's `avif()`.
   * With the efforts `'high'`, `'best'` and `'paranoid'`, the quality is at least 55.
   * @default { quality: 50 }
   * @see https://sharp.pixelplumbing.com/api-output/#avif
   */
  avif?: AvifOptions
  /**
   * Options passed to sharp's `webp()`.
   * @default { quality: 80 }
   * @see https://sharp.pixelplumbing.com/api-output/#webp
   */
  webp?: WebpOptions
  /**
   * Options passed to sharp's `jpeg()`.
   * @default { quality: 80, mozjpeg: true }
   * @see https://sharp.pixelplumbing.com/api-output/#jpeg
   */
  jpeg?: JpegOptions
  /**
   * Options passed to sharp's `png()`.
   * @default { compressionLevel: 9 }
   * @see https://sharp.pixelplumbing.com/api-output/#png
   */
  png?: PngOptions
  /**
   * Options passed to sharp's `jxl()`, which needs a sharp that can write JPEG XL.
   * @default { quality: 75 }
   * @see https://sharp.pixelplumbing.com/api-output/#jxl
   */
  jxl?: JxlOptions
}

export interface FaviconOptions {
  /**
   * Sizes of the icon in browsers, in pixels. Sizes up to 48 go into one
   * `favicon.ico`, larger ones become PNG files. Icons are never upscaled.
   * @default [16, 32, 48, 192]
   */
  sizes?: number[]
  /**
   * The color behind transparent icons on the home screens of phones and
   * tablets. iOS would make it black.
   * @default '#ffffff'
   */
  background?: string
  /**
   * Space around transparent icons on home screens, on each side, as a part of
   * the size. The maskable icon for Android gets at least 0.2, because phones
   * cut it into different shapes.
   * @default 0.1
   */
  padding?: number
}

export interface ImageOptions {
  /**
   * The build goes into a mobile app, for example with Capacitor. All images are a
   * part of the app then, so each one becomes a single small file:
   * - `formats: 'auto'` picks one format that works in the web views of Android and iOS
   * - `widths` is `[1600]` and `existing` is `'formats-only'`, unless you set them
   * - no icons for browsers, unless you set `favicon`
   * - originals that no file uses any more are removed from the output
   * @default false
   * @example process.env.APP === 'true'
   */
  app?: boolean
  /**
   * Only process image files matching these patterns (glob, RegExp or an array
   * of both). Patterns are matched against the absolute path of the image.
   * @default undefined (every PNG, JPEG, WebP and AVIF file)
   * @example ['src/photos/**']
   */
  include?: FilterPattern | undefined
  /**
   * Never process image files matching these patterns.
   * @default undefined
   * @example ['**\/logos/**']
   */
  exclude?: FilterPattern | undefined
  /**
   * Formats to generate, best first. The browser uses the first one it
   * supports, and the last one becomes the `<img>` fallback. `'auto'` creates
   * what the browsers in Vite's `build.target` need. By default that is AVIF
   * with WebP as the fallback, and no JPEG or PNG.
   * @default 'auto'
   * @example ['webp'] // much faster builds, slightly larger files
   * @example ['avif', 'webp', 'original'] // for programs that only read JPEG or PNG
   */
  formats?: 'auto' | ImageFormat[]
  /**
   * Do not create files that save nothing. A format is left out for an image
   * when it is not smaller than the formats after it.
   * @default true
   */
  dropLarger?: boolean
  /**
   * Widths to generate, in pixels. Images are never upscaled. The original
   * width is added when it is smaller than the largest width listed here.
   * @default [480, 800, 1200, 1600, 2400]
   */
  widths?: number[]
  /**
   * The `sizes` attribute for images that do not have one. `'auto'` derives it
   * from the `width` attribute or the original width, so the layout does not
   * change. A `sizes` attribute you wrote yourself always wins.
   * @default 'auto'
   * @example '(min-width: 1024px) 50vw, 100vw'
   */
  sizes?: 'auto' | (string & {})
  /**
   * What to do with a `srcset` or `<picture>` you already wrote:
   * - `'extend'`: add the missing formats and the missing widths
   * - `'formats-only'`: add the missing formats, keep your widths
   * - `'skip'`: leave them alone
   * @default 'extend'
   */
  existing?: 'extend' | 'formats-only' | 'skip'
  /**
   * Add missing `width` and `height` attributes to prevent layout shift. If
   * your CSS sets the width of images, it should also set `height: auto`.
   * @default true
   */
  dimensions?: boolean
  /**
   * Leave images smaller than this many bytes alone.
   * @default 4096
   */
  minSize?: number
  /**
   * How much time to spend on each image:
   * - `'fast'`: for quick builds
   * - `'balanced'`: the same quality number for all images
   * - `'high'`: a better quality, and a check that each file keeps its details
   * - `'best'`: like `'high'`, with smaller AVIF files
   * - `'paranoid'`: also tries many settings for each image, which can take minutes
   *
   * A single value is for builds.
   * @default { dev: 'balanced', build: 'best' }
   * @example { dev: false, build: 'paranoid' }
   */
  effort?: Effort | EffortOptions
  /** Encoder settings per format, passed straight to sharp. They win over `effort`, also a `quality`. */
  encode?: EncodeOptions
  /**
   * Process HTML files.
   * @default true
   */
  html?: boolean
  /**
   * Process `<img>` and `<picture>` in `.jsx` and `.tsx` files.
   * @default true
   */
  jsx?: boolean
  /**
   * Process templates in `.vue` files.
   * @default true
   */
  vue?: boolean
  /**
   * Process markup in `.svelte` files.
   * @default true
   */
  svelte?: boolean
  /**
   * Add AVIF/WebP `image-set()` versions of `background` and
   * `background-image` declarations.
   * @default true
   */
  css?: boolean
  /**
   * Make SVG files smaller with SVGO: in `<img>`, CSS backgrounds and icons. Needs
   * `npm install --save-dev svgo`, and uses your `svgo.config.js` when you have one.
   * @default false
   */
  svg?: boolean
  /**
   * Create the icons that browsers, phones and tablets need from the
   * `<link rel="icon">` in HTML files. Icons you already have are kept. `false`
   * leaves all icons alone.
   * @default { sizes: [16, 32, 48, 192], background: '#ffffff', padding: 0.1 }
   * @example { background: '#1d5fc4', padding: 0 }
   */
  favicon?: boolean | FaviconOptions
  /**
   * Attributes for the `<picture>` elements the plugin creates.
   * @default {}
   * @example { style: 'display: contents' } // keep flex and grid layouts intact
   */
  pictureAttributes?: Record<string, string>
  /**
   * Where encoded images are cached between builds. Relative paths are resolved
   * from the Vite root.
   * @default 'node_modules/.cache/squeezekit/image'
   */
  cacheDir?: string | undefined
  /**
   * Encode all images again and replace the files in the cache.
   * @default false
   */
  refreshCache?: boolean
  /**
   * How many images to encode at the same time.
   * @default undefined (half of the CPU cores, at most 8)
   */
  concurrency?: number | undefined
  /**
   * What to do when an image cannot be read or encoded.
   * - `'fail'`: stop the build
   * - `'warn'`: print a warning and leave the image as it is
   * @default 'fail'
   */
  onError?: 'fail' | 'warn'
  /**
   * Warn about WebP and AVIF images that were compressed before. Converting them
   * again loses quality, so the original PNG or JPEG gives better results.
   * @default true
   */
  sourceWarning?: boolean
  /**
   * What to print after a build.
   * - `'summary'`: one line with totals
   * - `'verbose'`: also list every image, and why others were skipped
   * - `false`: nothing
   * @default 'summary'
   */
  report?: 'summary' | 'verbose' | false
}

export interface ResolvedOptions extends Required<
  Omit<ImageOptions, 'include' | 'exclude' | 'encode' | 'effort' | 'favicon' | 'cacheDir' | 'concurrency'>
> {
  include: FilterPattern | undefined
  exclude: FilterPattern | undefined
  encode: Required<EncodeOptions>
  effort: Required<EffortOptions>
  /** Names of the encoder settings that the user chose. */
  chosen: Record<keyof EncodeOptions, string[]>
  favicon: Required<FaviconOptions> | false
  cacheDir: string | undefined
  concurrency: number | undefined
  disabled: boolean
}

export const defaultOptions = {
  app: false,
  include: undefined,
  exclude: undefined,
  formats: 'auto',
  dropLarger: true,
  widths: [480, 800, 1200, 1600, 2400],
  sizes: 'auto',
  existing: 'extend',
  dimensions: true,
  minSize: 4096,
  effort: { dev: 'balanced', build: 'best' },
  encode: {
    avif: { quality: 50 },
    webp: { quality: 80 },
    jpeg: { quality: 80, mozjpeg: true },
    png: { compressionLevel: 9 },
    jxl: { quality: 75 },
  },
  html: true,
  jsx: true,
  vue: true,
  svelte: true,
  css: true,
  svg: false,
  favicon: { sizes: [16, 32, 48, 192], background: '#ffffff', padding: 0.1 },
  pictureAttributes: {},
  cacheDir: undefined,
  refreshCache: false,
  concurrency: undefined,
  onError: 'fail',
  sourceWarning: true,
  report: 'summary',
} satisfies ImageOptions

/** What `app` changes. The screens of phones are up to 1440 pixels wide. */
const APP_DEFAULTS = { widths: [1600], existing: 'formats-only', favicon: false } satisfies ImageOptions

export const FORMATS: readonly ImageFormat[] = ['jxl', 'avif', 'webp', 'original']

/**
 * What each effort means for the encoders, measured with files that look the
 * same. Compared to AVIF 4, 3 is 11 percent larger and five times faster, and 7 is
 * 2 to 11 percent smaller and takes three times as long. 6 is sometimes larger than
 * 4. WebP gains nothing after 4. With `measured`, files are compared with their source.
 */
const EFFORTS: Record<Effort, { avif: number; webp: number; jxl: number; measured: boolean }> = {
  fast: { avif: 3, webp: 4, jxl: 3, measured: false },
  balanced: { avif: 4, webp: 4, jxl: 4, measured: false },
  high: { avif: 4, webp: 4, jxl: 4, measured: true },
  best: { avif: 7, webp: 4, jxl: 7, measured: true },
  paranoid: { avif: 7, webp: 4, jxl: 7, measured: true },
}
const isEffort = (value: unknown): value is Effort => typeof value === 'string' && value in EFFORTS

const PREFIX = '[@squeezekit/vite-plugin-squeeze-images]'

export class OptionError extends Error {
  override name = 'OptionError'
  constructor(message: string) {
    super(`${PREFIX} ${message}`)
  }
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]!
}

function suggest(input: string, known: readonly string[]): string {
  const [best] = known
    .map((name) => ({ name, d: distance(input.toLowerCase(), name.toLowerCase()) }))
    .sort((a, b) => a.d - b.d)
  return best && best.d <= Math.max(2, Math.floor(best.name.length / 3))
    ? ` Did you mean "${best.name}"?`
    : ` Available: ${known.join(', ')}.`
}

const show = (value: unknown): string => JSON.stringify(value) ?? String(value)

function checkKeys(object: object, known: readonly string[], label: string): void {
  for (const key of Object.keys(object)) {
    if (!known.includes(key)) throw new OptionError(`Unknown ${label} "${key}".${suggest(key, known)}`)
  }
}

export function parseFormats(input: readonly string[], source: string): ImageFormat[] {
  if (input.length === 0) throw new OptionError(`${source} must list at least one format.`)
  for (const format of input) {
    if (!(FORMATS as readonly string[]).includes(format)) {
      throw new OptionError(`Unknown format ${show(format)} in ${source}.${suggest(String(format), FORMATS)}`)
    }
  }
  if (input.at(-1) === 'jxl') {
    throw new OptionError(
      `"jxl" cannot be the last format in ${source}, because not all browsers support it.`,
    )
  }
  return [...new Set(input)] as ImageFormat[]
}

export function parseWidths(input: readonly number[], source: string, noun = 'width'): number[] {
  if (input.length === 0) throw new OptionError(`${source} must list at least one ${noun}.`)
  for (const width of input) {
    if (!Number.isInteger(width) || width < 1) {
      throw new OptionError(`${source} must contain positive whole numbers, got ${show(width)}.`)
    }
  }
  return [...new Set(input)].sort((a, b) => a - b)
}

export function splitList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

function positiveInteger(value: number, source: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new OptionError(`${source} must be a positive whole number, got ${show(value)}.`)
  }
  return value
}

function isColor(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    sharp({ create: { width: 1, height: 1, channels: 3, background: value } })
    return true
  } catch {
    return false
  }
}

function resolveFavicon(input: ImageOptions['favicon']): Required<FaviconOptions> | false {
  if (input === false) return false
  if (input === true) return defaultOptions.favicon
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new OptionError(`"favicon" must be true, false or an object, got ${show(input)}.`)
  }
  checkKeys(input, Object.keys(defaultOptions.favicon), '"favicon" option')
  const given = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
  const merged = { ...defaultOptions.favicon, ...given } as Required<FaviconOptions>
  if (!Array.isArray(merged.sizes)) {
    throw new OptionError(`"favicon.sizes" must be an array, got ${show(merged.sizes)}.`)
  }
  if (!isColor(merged.background)) {
    throw new OptionError(
      `"favicon.background" must be a color such as "#1d5fc4", got ${show(merged.background)}.`,
    )
  }
  if (typeof merged.padding !== 'number' || !(merged.padding >= 0 && merged.padding <= 0.4)) {
    throw new OptionError(`"favicon.padding" must be a number from 0 to 0.4, got ${show(merged.padding)}.`)
  }
  return { ...merged, sizes: parseWidths(merged.sizes, '"favicon.sizes"', 'size') }
}

function resolveEffort(input: unknown, source: string): Required<EffortOptions> {
  const defaults: Required<EffortOptions> = { ...defaultOptions.effort }
  if (input === undefined) return defaults
  const levels = Object.keys(EFFORTS).map(show).join(', ')
  if (typeof input !== 'object' || input === null) {
    if (isEffort(input)) return { ...defaults, build: input }
    throw new OptionError(`${source} must be an object or one of ${levels}, got ${show(input)}.`)
  }
  checkKeys(input, Object.keys(defaults), '"effort" option')
  const { dev = defaults.dev, build = defaults.build } = input as EffortOptions
  if ((dev as unknown) === 'paranoid') {
    throw new OptionError(
      '"effort.dev" cannot be "paranoid", because every image would take minutes to show up.',
    )
  }
  if (dev !== false && !isEffort(dev)) {
    throw new OptionError(
      `"effort.dev" must be false, "fast", "balanced", "high" or "best", got ${show(dev)}.`,
    )
  }
  if (!isEffort(build)) throw new OptionError(`"effort.build" must be one of ${levels}, got ${show(build)}.`)
  return { dev, build }
}

/**
 * AVIF starts higher when details are protected. With 50, skin looks a little painted. No
 * measure we tried finds that, because what gets lost is as weak as noise.
 */
const CAREFUL_AVIF_QUALITY = 55

/** The encoder settings for a level of effort. What the user chose wins. */
export function settingsFor(
  { encode, chosen }: Pick<ResolvedOptions, 'encode' | 'chosen'>,
  effort: Effort,
): Required<EncodeOptions> {
  const { avif, webp, jxl, measured } = EFFORTS[effort]
  const careful = measured && !chosen.avif.includes('quality')
  return {
    ...encode,
    avif: { effort: avif, ...encode.avif, ...(careful ? { quality: CAREFUL_AVIF_QUALITY } : {}) },
    webp: { effort: webp, ...encode.webp },
    jxl: { effort: jxl, ...encode.jxl },
  }
}

/**
 * With the same quality number, AVIF 7 is smaller than 4 for most images, but larger
 * for some. The high efforts try both, so they never give a larger file.
 */
export function secondTry(effort: Effort, chosen: ResolvedOptions['chosen']): { avif?: { effort: number } } {
  const useful = EFFORTS[effort].avif > EFFORTS.balanced.avif && !chosen.avif.includes('effort')
  return useful ? { avif: { effort: EFFORTS.balanced.avif } } : {}
}

/** With high efforts, no image may lose visible details. */
export function measureFor(effort: Effort, chosen: ResolvedOptions['chosen']): Measure | undefined {
  return EFFORTS[effort].measured ? { chosen, search: effort === 'paranoid' } : undefined
}

const isOn = (value: string | undefined): boolean =>
  value !== undefined && !['', '0', 'false'].includes(value.toLowerCase())

const ENV = 'SQUEEZEKIT_IMAGE_'

/** Merges defaults, plugin options and environment variables, in that order. */
export function resolveOptions(
  input: ImageOptions = {},
  env: Record<string, string | undefined> = process.env,
): ResolvedOptions {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new OptionError(`Options must be an object, got ${show(input)}.`)
  }
  checkKeys(input, Object.keys(defaultOptions), 'option')
  const given = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
  const inApp = env[`${ENV}APP`]
  const app = inApp === undefined ? (input.app ?? defaultOptions.app) : isOn(inApp)
  const defaults = { ...defaultOptions, ...(app === true ? APP_DEFAULTS : {}) }
  const merged = { ...defaults, ...given, app } as ResolvedOptions

  const oneOf = (key: 'existing' | 'onError' | 'report', allowed: readonly unknown[]) => {
    if (!allowed.includes(merged[key])) {
      throw new OptionError(
        `"${key}" must be one of ${allowed.map(show).join(', ')}, got ${show(merged[key])}.`,
      )
    }
  }
  oneOf('existing', ['extend', 'formats-only', 'skip'])
  oneOf('onError', ['fail', 'warn'])
  oneOf('report', ['summary', 'verbose', false])

  const flags = ['dimensions', 'html', 'jsx', 'vue', 'svelte', 'css'] as const
  for (const key of [...flags, 'app', 'svg', 'dropLarger', 'refreshCache', 'sourceWarning'] as const) {
    if (typeof merged[key] !== 'boolean') {
      throw new OptionError(`"${key}" must be true or false, got ${show(merged[key])}.`)
    }
  }
  if (merged.formats !== 'auto' && !Array.isArray(merged.formats)) {
    throw new OptionError(`"formats" must be "auto" or an array, got ${show(merged.formats)}.`)
  }
  if (!Array.isArray(merged.widths)) {
    throw new OptionError(`"widths" must be an array, got ${show(merged.widths)}.`)
  }
  if (typeof merged.sizes !== 'string' || !merged.sizes.trim()) {
    throw new OptionError(`"sizes" must be a non-empty string, got ${show(merged.sizes)}.`)
  }
  if (typeof merged.minSize !== 'number' || !(merged.minSize >= 0)) {
    throw new OptionError(`"minSize" must be a number of bytes, got ${show(merged.minSize)}.`)
  }
  if (merged.formats !== 'auto') merged.formats = parseFormats(merged.formats, '"formats"')
  merged.widths = parseWidths(merged.widths, '"widths"')
  if (merged.concurrency !== undefined) positiveInteger(merged.concurrency, '"concurrency"')

  merged.favicon = resolveFavicon(input.favicon ?? defaults.favicon)
  merged.effort = resolveEffort(input.effort, '"effort"')

  const encode = input.encode ?? {}
  checkKeys(encode, Object.keys(defaultOptions.encode), '"encode" format')
  merged.encode = {
    avif: { ...defaultOptions.encode.avif, ...encode.avif },
    webp: { ...defaultOptions.encode.webp, ...encode.webp },
    jpeg: { ...defaultOptions.encode.jpeg, ...encode.jpeg },
    png: { ...defaultOptions.encode.png, ...encode.png },
    jxl: { ...defaultOptions.encode.jxl, ...encode.jxl },
  }
  const names = (format: keyof EncodeOptions): string[] => Object.keys(encode[format] ?? {})
  merged.chosen = {
    avif: names('avif'),
    webp: names('webp'),
    jpeg: names('jpeg'),
    png: names('png'),
    jxl: names('jxl'),
  }

  merged.disabled = isOn(env[`${ENV}DISABLE`])
  const formats = env[`${ENV}FORMATS`]
  if (formats) {
    merged.formats = formats === 'auto' ? 'auto' : parseFormats(splitList(formats), `${ENV}FORMATS`)
  }
  const effort = env[`${ENV}EFFORT`]
  if (effort) merged.effort.build = resolveEffort(effort, `${ENV}EFFORT`).build
  const refresh = env[`${ENV}REFRESH_CACHE`]
  if (refresh !== undefined) merged.refreshCache = isOn(refresh)
  const cacheDir = env[`${ENV}CACHE_DIR`]
  if (cacheDir) merged.cacheDir = cacheDir
  const concurrency = env[`${ENV}CONCURRENCY`]
  if (concurrency) merged.concurrency = positiveInteger(Number(concurrency), `${ENV}CONCURRENCY`)
  return merged
}
