import type { ImageFormat } from './options.ts'

/** Vite's own default for `build.target`, for targets that do not name any browser. */
const BASELINE = ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']

/**
 * The first versions that show still images in these formats everywhere they
 * run. JPEG XL is missing, because it is never chosen automatically.
 * @see https://caniuse.com/avif and https://caniuse.com/webp
 */
const SUPPORT: Record<'avif' | 'webp', Record<string, number[]>> = {
  avif: { chrome: [85], edge: [121], firefox: [93], safari: [16, 4], ios: [16, 4], opera: [71] },
  webp: { chrome: [32], edge: [18], firefox: [65], safari: [16], ios: [14], opera: [19] },
}

/** The browsers inside mobile apps: Android System WebView is Chrome, and iOS uses Safari's WebKit. */
const IN_APPS = /^(?:chrome|safari|ios)/i

/** Targets that say something about JavaScript, but nothing about images. */
const OTHER_TARGETS = /^(?:es(?:next|\d+)|node|deno|hermes|rhino)/i

const isAtLeast = (version: number[], minimum: number[]): boolean => {
  for (const [index, part] of minimum.entries()) {
    const own = version[index] ?? 0
    if (own !== part) return own > part
  }
  return true
}

function supports(format: 'avif' | 'webp', target: string): boolean {
  const [, name = '', version = ''] = /^([a-z]+)([\d.]*)$/i.exec(target) ?? []
  const minimum = SUPPORT[format][name.toLowerCase()]
  // Better a file too many than an image that does not show up.
  return minimum !== undefined && version !== '' && isAtLeast(version.split('.').map(Number), minimum)
}

export interface FormatChoice {
  /** Best first. The last one is the fallback. */
  formats: ImageFormat[]
  /** Formats that all target browsers show. Empty when the user chose the formats. */
  universal: ReadonlySet<string>
}

/**
 * Turns `formats: 'auto'` into the formats that the target browsers of a build need.
 * An app carries all its images with it, so it only gets formats that work everywhere.
 */
export function chooseFormats(
  formats: 'auto' | ImageFormat[],
  target: string | string[] | false | undefined,
  app = false,
): FormatChoice {
  if (formats !== 'auto') return { formats, universal: new Set() }
  const relevant = (names: string[]): string[] =>
    names.filter((name) => !OTHER_TARGETS.test(name) && (!app || IN_APPS.test(name)))
  const named = relevant([target || []].flat())
  const browsers = named.length > 0 ? named : relevant(BASELINE)
  const universal = (['avif', 'webp'] as const).filter((format) =>
    browsers.every((browser) => supports(format, browser)),
  )
  if (app) return { formats: universal.length > 0 ? universal : ['original'], universal: new Set(universal) }
  return {
    formats: universal.includes('webp') ? ['avif', 'webp'] : ['avif', 'webp', 'original'],
    universal: new Set(universal),
  }
}

/**
 * The choice when only one file is possible, because it becomes a part of the page.
 * Every browser has to show it, so it is the smallest universal format or the fallback.
 */
export function singleFormat({ formats, universal }: FormatChoice): ImageFormat[] {
  return universal.size > 0 ? formats.filter((format) => universal.has(format)) : formats.slice(-1)
}
