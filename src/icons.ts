import { readFile } from 'node:fs/promises'
import sharp, { type PngOptions, type Sharp } from 'sharp'
import { digest, type Encoder, type Variant } from './encoder.ts'
import type { FaviconOptions } from './options.ts'

/** The largest size that belongs in an ICO file. Larger ones are smaller and more useful as PNG. */
export const ICO_LIMIT = 48
/** The size iOS and iPadOS use on the home screen. */
export const TOUCH_SIZE = 180
/** The part of a maskable icon that every phone shows is a circle, so a square needs this much space. */
const MASKABLE_PADDING = 0.2

export interface IconSource {
  file: string
  hash: string
  bytes: number
  vector: boolean
  animated: boolean
  /** The longest side in pixels. SVG files can be drawn at any size. */
  size: number
  /** The longest side of an SVG at its normal resolution. */
  natural: number
}

export async function readIcon(encoder: Encoder, file: string): Promise<IconSource> {
  if (!/\.svg$/i.test(file)) {
    const { hash, bytes, animated, width, height } = await encoder.inspect(file)
    const size = Math.max(width, height)
    return { file, hash, bytes, vector: false, animated, size, natural: size }
  }
  const content = await readFile(file)
  const { width, height } = await sharp(content).metadata()
  return {
    file,
    hash: digest(content),
    bytes: content.length,
    vector: true,
    animated: false,
    size: Number.POSITIVE_INFINITY,
    natural: Math.max(width, height),
  }
}

/** Packs PNG images into an ICO file. */
export function packIco(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + 16 * index
    // One byte per side, where 0 means 256.
    header.writeUInt8(size % 256, entry)
    header.writeUInt8(size % 256, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

/** Draws icons and keeps them in the cache of the encoder. */
export class IconMaker {
  readonly #encoder: Encoder
  readonly #png: PngOptions
  readonly #background: string
  readonly #padding: number

  constructor(encoder: Encoder, png: PngOptions, { background, padding }: Required<FaviconOptions>) {
    this.#encoder = encoder
    this.#png = png
    this.#background = background
    this.#padding = padding
  }

  /** A square PNG, transparent where the source is. */
  png(source: IconSource, size: number, name = `icon-${size}`): Promise<Variant> {
    return this.#store(source, `${name}.png`, [size, this.#png], async () =>
      (await this.#draw(source, size)).png(this.#png).toBuffer(),
    )
  }

  /** One ICO file with several sizes. */
  ico(source: IconSource, sizes: number[]): Promise<Variant> {
    return this.#store(source, 'favicon.ico', sizes, async () =>
      packIco(
        await Promise.all(
          sizes.map(async (size) => ({
            size,
            // Windows only reads 32-bit PNG images inside ICO files.
            png: await (
              await this.#draw(source, size)
            )
              .toColourspace('srgb')
              .ensureAlpha()
              .png({ compressionLevel: 9 })
              .toBuffer(),
          })),
        ),
      ),
    )
  }

  /** The icon for the home screen of iPhones and iPads. */
  touch(source: IconSource): Promise<Variant> | undefined {
    return this.#tile(source, TOUCH_SIZE, 'apple-touch-icon', this.#padding)
  }

  /** The icon that Android cuts into the shape the phone uses. */
  maskable(source: IconSource, size: number): Promise<Variant> | undefined {
    return this.#tile(source, size, `icon-maskable-${size}`, Math.max(this.#padding, MASKABLE_PADDING))
  }

  /**
   * An icon without transparency. Transparent sources get a background and some
   * space around them. Others already fill their square and stay as they are.
   * Undefined when the source is too small.
   */
  #tile(source: IconSource, size: number, name: string, padding: number): Promise<Variant> | undefined {
    const inner = size - 2 * Math.round(size * padding)
    if (source.size < inner) return undefined
    return this.#store(source, `${name}.png`, [size, padding, this.#background, this.#png], async () => {
      const full = await (await this.#draw(source, size)).png().toBuffer()
      const { isOpaque } = await sharp(full).stats()
      if (isOpaque && source.size >= size) return sharp(full).removeAlpha().png(this.#png).toBuffer()
      const image = await (await this.#draw(source, inner)).png().toBuffer()
      const space = (size - inner) / 2
      const background = this.#background
      return sharp(image)
        .flatten({ background })
        .extend({ top: space, bottom: space, left: space, right: space, background })
        .png(this.#png)
        .toBuffer()
    })
  }

  async #draw(source: IconSource, size: number): Promise<Sharp> {
    // An SVG is drawn at the size it is needed, because enlarging pixels makes it blurry.
    const density = Math.min(100_000, Math.max(1, (72 * size) / source.natural))
    return sharp(await readFile(source.file), source.vector ? { density } : {})
      .autoOrient()
      .resize({ width: size, height: size, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  }

  #store(
    source: IconSource,
    name: string,
    settings: unknown[],
    create: () => Promise<Buffer>,
  ): Promise<Variant> {
    const key = digest(source.hash, name, JSON.stringify(settings), sharp.versions.sharp ?? '')
    return this.#encoder.store(key, name, create)
  }
}
