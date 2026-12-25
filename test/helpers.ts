import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp, { type Sharp } from 'sharp'
import { build, createLogger, type InlineConfig, type PluginOption } from 'vite'
import squeezeImages, { type ImageOptions } from '../src/index.ts'

export const TMP = path.join(import.meta.dirname, '.tmp')

/** A photo-like image: smooth shapes with a little noise, so every encoder has something to do. */
export function photo(width: number, height: number): Sharp {
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 48271) % 2147483647
      const noise = (seed % 24) - 12
      const i = (y * width + x) * 3
      pixels[i] = Math.min(255, Math.max(0, 128 + 100 * Math.sin(x / 37) + noise))
      pixels[i + 1] = Math.min(255, Math.max(0, 128 + 100 * Math.cos(y / 29) + noise))
      pixels[i + 2] = Math.min(255, Math.max(0, ((x + y) * 255) / (width + height) + noise))
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
}

export const jpeg = (width: number, height: number): Promise<Buffer> =>
  photo(width, height).jpeg({ quality: 90 }).toBuffer()

export interface Fixture {
  root: string
  messages: string[]
  build(config?: InlineConfig): Promise<Output>
}

export interface Output {
  files: string[]
  dir: string
  read(match: string | RegExp): Promise<string>
}

type Files = Record<string, string | Buffer>

/** Small widths and a fixed quality keep the tests fast. All formats, so that each of them is tested. */
export const fast: ImageOptions = {
  formats: ['avif', 'webp', 'original'],
  widths: [100, 200],
  effort: 'balanced',
  encode: { avif: { effort: 0 }, webp: { effort: 0 } },
}

export async function fixture(
  files: Files,
  options: ImageOptions = {},
  plugins: PluginOption[] = [],
): Promise<Fixture> {
  const root = path.join(TMP, randomUUID().slice(0, 8))
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), content)
  }
  const messages: string[] = []
  const logger = createLogger('info')
  logger.info = logger.warn = logger.warnOnce = logger.error = (message) => void messages.push(message)

  return {
    root,
    messages,
    async build(config = {}) {
      const dir = path.join(root, config.build?.outDir ?? 'dist')
      await build({
        root,
        configFile: false,
        cacheDir: path.join(root, 'node_modules/.vite'),
        customLogger: logger,
        logLevel: 'warn',
        ...config,
        plugins: [...plugins, squeezeImages({ ...fast, ...options }), config.plugins],
        build: { outDir: dir, emptyOutDir: true, modulePreload: false, ...config.build },
      })
      const names = (await readdir(dir, { recursive: true })).map((name) => name.replaceAll('\\', '/'))
      return {
        files: names,
        dir,
        async read(match) {
          const name = names.find((file) => (typeof match === 'string' ? file === match : match.test(file)))
          if (!name) throw new Error(`no output file matches ${match} in ${names.join(', ')}`)
          return readFile(path.join(dir, name), 'utf8')
        },
      }
    },
  }
}

const FORMAT_OF: Record<string, string> = {
  'image/avif': 'avif',
  'image/webp': 'webp',
  'image/jpeg': 'jpeg',
  'image/png': 'png',
}

export interface Checked {
  type: string | undefined
  widths: number[]
  sizes: string | undefined
  media: string | undefined
}

const attributeOf = (tag: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1]

/**
 * Opens every file that rendered markup points to and checks that its real
 * width and format match what the markup promises.
 */
export async function checkMarkup(html: string, dir: string, base = '/', page = ''): Promise<Checked[]> {
  const locate = (url: string): string => {
    const clean = decodeURI(url)
    return clean.startsWith('.') ? path.join(dir, page, clean) : path.join(dir, clean.slice(base.length))
  }
  const result: Checked[] = []
  for (const [tag] of html.matchAll(/<(?:source|img)\b[^>]*>/gi)) {
    const type = attributeOf(tag, 'type')
    const srcset = attributeOf(tag, 'srcset') ?? ''
    const widths: number[] = []
    for (const candidate of srcset
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)) {
      const [url, size] = candidate.split(/\s+/)
      const meta = await sharp(await readFile(locate(url!))).metadata()
      const format = (meta.format as string) === 'heif' ? 'avif' : meta.format
      if (type && FORMAT_OF[type] !== format) throw new Error(`${url} is ${format}, but the type is ${type}`)
      if (size?.endsWith('w') && Number.parseInt(size) !== meta.width) {
        throw new Error(`${url} is ${meta.width}px wide, but the srcset says ${size}`)
      }
      widths.push(meta.width)
    }
    const src = attributeOf(tag, 'src')
    if (src && !/^(?:data:|https?:)/.test(src)) await readFile(locate(src))
    result.push({ type, widths, sizes: attributeOf(tag, 'sizes'), media: attributeOf(tag, 'media') })
  }
  return result
}
