import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { digest, type Encoder, type Variant } from './encoder.ts'
import { OptionError } from './options.ts'
import { similarity, toPlanes, type Pixels } from './similarity.ts'

export const isSvg = (file: string): boolean => /\.svg$/i.test(file)

/** The parts of SVGO that the plugin uses. */
interface Svgo {
  VERSION: string
  optimize(content: string, config: object): { data: string }
  loadConfig(file: undefined, folder: string): Promise<object | null | undefined>
}

/** Drawings are compared at this size, and count as equal from this similarity on. */
const COMPARE_SIZE = 512
const EQUAL = 0.995

async function draw(content: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(content)
    .resize({ width: COMPARE_SIZE, height: COMPARE_SIZE, fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

async function looksEqual(before: Buffer, after: Buffer): Promise<boolean> {
  const [a, b] = await Promise.all([draw(before), draw(after)])
  return a.width === b.width && a.height === b.height && similarity(toPlanes(a), toPlanes(b), true) >= EQUAL
}

/** Makes SVG files smaller with SVGO, which comes from the user's project. */
export class SvgOptimizer {
  /** Changes when the same file could give a different result. */
  readonly version: string
  readonly #svgo: Svgo
  readonly #config: object

  private constructor(svgo: Svgo, config: object) {
    this.#svgo = svgo
    this.#config = { multipass: true, ...config }
    const text = JSON.stringify(this.#config, (_, value: unknown) =>
      typeof value === 'function' || value instanceof RegExp ? String(value) : value,
    )
    this.version = digest(svgo.VERSION, text)
  }

  /** Loads SVGO and the `svgo.config.js` of the project. */
  static async load(root: string): Promise<SvgOptimizer> {
    let file: string
    try {
      file = createRequire(path.join(root, 'package.json')).resolve('svgo')
    } catch {
      throw new OptionError('"svg" needs SVGO. Install it with: npm install --save-dev svgo')
    }
    const module = (await import(pathToFileURL(file).href)) as Svgo & { default?: Svgo }
    const svgo = typeof module.optimize === 'function' ? module : module.default!
    return new SvgOptimizer(svgo, (await svgo.loadConfig(undefined, root)) ?? {})
  }

  /** Returns a smaller file, or the original when SVGO cannot improve it or changes how it looks. */
  async optimize(encoder: Encoder, file: string, warn: (message: string) => void): Promise<Variant> {
    const content = await readFile(file)
    const original: Variant = { file, bytes: content.length, cached: true }
    const key = digest(content, 'svg', this.version, sharp.versions.sharp ?? '')
    const variant = await encoder.store(key, path.basename(file), async () => {
      const { data } = this.#svgo.optimize(content.toString(), { ...this.#config, path: file })
      const result = Buffer.from(data)
      if (result.length >= content.length) return content
      if (await looksEqual(content, result)) return result
      warn('looks different after SVGO, so it stays as it is.')
      return content
    })
    return variant.bytes < content.length ? variant : original
  }
}
