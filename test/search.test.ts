import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'
import { describe, expect, it } from 'vite-plus/test'
import { Encoder, canWriteJxl, type OutputFormat } from '../src/encoder.ts'
import type { Effort, EncodeOptions } from '../src/index.ts'
import { measureFor, resolveOptions, secondTry, settingsFor } from '../src/options.ts'
import { GOAL, findSmallest, keepDetails, type Trial } from '../src/search.ts'
import { similarity, toPlanes, type Pixels } from '../src/similarity.ts'
import { TMP, fixture, jpeg, photo } from './helpers.ts'

async function pixels(file: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(file).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

describe('similarity', () => {
  it('is 1 for the same image and lower the worse a copy is', async () => {
    const source = await photo(160, 120).png().toBuffer()
    const reference = toPlanes(await pixels(source))
    const score = async (quality: number) =>
      similarity(reference, toPlanes(await pixels(await sharp(source).webp({ quality }).toBuffer())))
    expect(similarity(reference, reference)).toBe(1)
    const [good, medium, bad] = [await score(95), await score(60), await score(5)]
    expect(good).toBeLessThan(1)
    expect(good).toBeGreaterThan(medium)
    expect(medium).toBeGreaterThan(bad)
  })

  it('ignores the color of transparent pixels, but not the transparency', () => {
    const image = (red: number, alpha: number): Pixels => ({
      data: new Uint8Array(32 * 32 * 4).map((_, i) => [red, 0, 0, alpha][i % 4]!),
      width: 32,
      height: 32,
      channels: 4,
    })
    expect(similarity(toPlanes(image(0, 0)), toPlanes(image(255, 0)))).toBe(1)
    expect(similarity(toPlanes(image(0, 0)), toPlanes(image(0, 255)))).toBeLessThan(0.9)
  })

  it('does not hide damaged colors behind a perfect transparency', async () => {
    const source = await photo(160, 120).png().toBuffer()
    const damaged = await sharp(source).webp({ quality: 20 }).toBuffer()
    const score = async (alpha: boolean) => {
      const planes = async (file: Buffer) =>
        toPlanes(await pixels(await sharp(file)[alpha ? 'ensureAlpha' : 'removeAlpha']().png().toBuffer()))
      return similarity(await planes(source), await planes(damaged))
    }
    expect(await score(true)).toBe(await score(false))
  })

  it('works for images that are too small to compare', () => {
    const image: Pixels = { data: new Uint8Array(12), width: 2, height: 2, channels: 3 }
    expect(similarity(toPlanes(image), toPlanes(image))).toBe(1)
  })
})

it('creates the same AVIF on every computer', async () => {
  const { root } = await fixture({ 'a.png': await photo(300, 200).png().toBuffer() })
  const files = []
  for (const threads of [1, 8]) {
    // The default depends on the number of CPU cores.
    sharp.concurrency(threads)
    const { encode } = resolveOptions({}, {})
    const encoder = new Encoder({ root, cacheDir: path.join(root, String(threads)), encode })
    const { file } = await encoder.encode(await encoder.inspect(path.join(root, 'a.png')), 'avif', 300)
    files.push(await readFile(file))
  }
  expect(files[0]!.equals(files[1]!)).toBe(true)
})

describe('best effort', () => {
  /** A photo with film grain, which encoders like to smooth away. */
  const grain = async (width: number, height: number): Promise<Buffer> => {
    const pixels = await photo(width, height).removeAlpha().raw().toBuffer()
    let seed = 7
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
    const noisy = pixels.map((value) => Math.max(0, Math.min(255, value + (random() + random()) * 24)))
    return sharp(noisy, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer()
  }
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#fff"/>${Array.from(
    { length: 12 },
    (_, i) => `<path d="M0 ${i * 13}L240 ${160 - i * 13}" stroke="#d00" stroke-width="2"/>`,
  ).join('')}</svg>`

  const encode = async (
    source: Buffer,
    format: OutputFormat,
    {
      effort = 'best',
      options = {},
      quality,
    }: { effort?: Effort; options?: EncodeOptions; quality?: number } = {},
  ) => {
    const { root } = await fixture({ 'a.png': source })
    const { encode: settings, chosen } = resolveOptions({ encode: options }, {})
    const encoder = new Encoder({
      root,
      cacheDir: path.join(root, 'cache'),
      encode: settingsFor({ encode: settings, chosen }, effort),
      alternative: secondTry(effort, chosen),
      measure: measureFor(effort, chosen),
    })
    const image = await encoder.inspect(path.join(root, 'a.png'))
    const file = await readFile((await encoder.encode(image, format, image.width, quality)).file)
    return { file, score: similarity(toPlanes(await pixels(source)), toPlanes(await pixels(file))) }
  }

  it('keeps details that AVIF would lose', async () => {
    const source = await grain(240, 160)
    const balanced = await encode(source, 'avif', { effort: 'balanced' })
    const [high, best] = [await encode(source, 'avif', { effort: 'high' }), await encode(source, 'avif')]
    expect(balanced.score).toBeLessThan(GOAL)
    expect(high.score).toBeGreaterThanOrEqual(GOAL)
    expect(best.score).toBeGreaterThanOrEqual(GOAL)
    expect(best.file.length).toBeLessThanOrEqual(high.file.length)
    expect(best.file.length).toBeGreaterThan(balanced.file.length)
  })

  it.each(['avif', 'webp', 'jpeg'] as const)(
    'raises the quality of %s only as far as needed',
    async (format) => {
      const source = await grain(240, 160)
      const original = await pixels(source)
      const score = async (file: Buffer) => similarity(toPlanes(original), toPlanes(await pixels(file)))
      const write = (settings: object) => sharp(source)[format](settings).toBuffer()
      const kept = await keepDetails({
        format,
        settings: { quality: 25 },
        fixed: new Set(),
        lossy: true,
        original,
        encode: write,
        decode: pixels,
      })
      expect(await score(await write({ quality: 25 }))).toBeLessThan(GOAL)
      expect(await score(kept.file)).toBeGreaterThanOrEqual(GOAL)
      expect(kept.quality).toBeGreaterThan(25)
      expect(kept.quality).toBeLessThan(90)
      expect(await score(await write({ quality: kept.quality - 8 }))).toBeLessThan(GOAL)
    },
  )

  it('does not raise the quality of images that look good already', async () => {
    const source = await photo(240, 160).blur(3).png().toBuffer()
    const normal = await encode(source, 'avif', { effort: 'balanced', quality: 55 })
    const best = await encode(source, 'avif')
    expect(normal.score).toBeGreaterThan(GOAL)
    expect(best.file.length).toBeLessThanOrEqual(normal.file.length)
  })

  it('spends few bytes on colored noise in the dark', async () => {
    let seed = 7
    const noise = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
    const data = (await photo(240, 160).removeAlpha().raw().toBuffer()).map((value) =>
      Math.max(0, Math.min(255, value * 0.2 + (noise() + noise()) * 24)),
    )
    const source = await sharp(data, { raw: { width: 240, height: 160, channels: 3 } })
      .png()
      .toBuffer()
    const best = await encode(source, 'avif', { effort: 'high' })
    const careful = await encode(source, 'avif', { effort: 'balanced', quality: 70 })
    expect(best.score).toBeGreaterThanOrEqual(GOAL)
    expect(best.file.length).toBeLessThan(careful.file.length)
  })

  it('ignores noise that nobody sees', () => {
    const image = (noise: number): Pixels => ({
      data: new Uint8Array(200 * 150 * 3).map((_, i) => 120 + ((Math.floor(i / 3) * 7919) % 5) * noise),
      width: 200,
      height: 150,
      channels: 3,
    })
    expect(similarity(toPlanes(image(1)), toPlanes(image(0)))).toBeGreaterThan(GOAL)
    expect(similarity(toPlanes(image(1)), toPlanes(image(0)), true)).toBeLessThan(0.995)
    expect(similarity(toPlanes(image(9)), toPlanes(image(0)))).toBeLessThan(GOAL)
  })

  it('compares huge images at a smaller size', async () => {
    const source = await photo(3300, 2500).blur(3).png({ compressionLevel: 1 }).toBuffer()
    const { file, score } = await encode(source, 'webp', { options: { webp: { effort: 0 } } })
    expect((await sharp(file).metadata()).width).toBe(3300)
    expect(score).toBeGreaterThan(0.9)
  })

  it.each([
    ['CMYK', (image: Sharp) => image.toColourspace('cmyk').jpeg({ quality: 95 })],
    ['16 bit', (image: Sharp) => image.toColourspace('rgb16').png()],
    ['Display P3', (image: Sharp) => image.withIccProfile('p3').png()],
    ['rotated', (image: Sharp) => image.withMetadata({ orientation: 3 }).jpeg({ quality: 95 })],
  ])('compares %s images with the right colors', async (_, change) => {
    const image = photo(120, 80).blur(2).removeAlpha()
    const source = await change(sharp(await image.png().toBuffer())).toBuffer()
    const { root } = await fixture({ 'a.png': source })
    const options = resolveOptions({}, {})
    const encoder = new Encoder({
      root,
      cacheDir: path.join(root, 'cache'),
      encode: settingsFor(options, 'high'),
      measure: measureFor('high', options.chosen),
    })
    const { file } = await encoder.encode(await encoder.inspect(path.join(root, 'a.png')), 'avif', 120)
    const upright = await sharp(source).autoOrient().toColourspace('srgb').png().toBuffer()
    const score = similarity(toPlanes(await pixels(upright)), toPlanes(await pixels(await readFile(file))))
    expect(score).toBeGreaterThanOrEqual(GOAL - 0.005)
  })

  it('uses a quality that the user chose as it is', async () => {
    const source = await grain(240, 160)
    const chosen = await encode(source, 'webp', { options: { webp: { quality: 30 } } })
    const single = await encode(source, 'webp', { quality: 30 })
    expect(chosen.score).toBeLessThan(GOAL)
    expect(single.file.equals(chosen.file)).toBe(true)
  })

  it('makes drawings smaller without any loss, unless the user decided about that', async () => {
    const source = await sharp(Buffer.from(drawing)).removeAlpha().png().toBuffer()
    const best = await encode(source, 'webp')
    expect(best.score).toBe(1)
    expect(best.file.length).toBeLessThan((await encode(source, 'webp', { effort: 'balanced' })).file.length)
    expect((await encode(source, 'webp', { options: { webp: { lossless: false } } })).score).toBeLessThan(1)
  })

  it('has a plan for images that no quality is enough for', async () => {
    const original = await pixels(await photo(64, 48).png().toBuffer())
    const damaged = { ...original, data: original.data.map((value, i) => (i % 5 ? value : 255 - value)) }
    const run = async (format: OutputFormat, repairs: string) => {
      const tried: Record<string, unknown>[] = []
      const { reference } = await keepDetails({
        format,
        settings: { quality: 80 },
        fixed: new Set(),
        original,
        encode: async (settings) => {
          tried.push(settings)
          return Buffer.alloc(settings[repairs] ? 900 : 100, settings[repairs] ? 1 : 0)
        },
        decode: async (file) => (file[0] ? original : damaged),
      })
      return { repaired: reference[0] === 1, tried }
    }
    expect((await run('avif', 'lossless')).repaired).toBe(true)
    expect((await run('webp', 'lossless')).repaired).toBe(true)
    const jpeg = await run('jpeg', 'chromaSubsampling')
    expect(jpeg.repaired).toBe(true)
    expect(jpeg.tried.at(-1)).toEqual({ quality: 81, chromaSubsampling: '4:4:4' })
    // Nothing helps, so the file with the best quality has to do.
    const hopeless = await run('jpeg', 'unknown')
    expect(hopeless.repaired).toBe(false)
    expect(hopeless.tried.at(-1)).toEqual({ quality: 95 })
  })
})

describe('paranoid effort', () => {
  const encoder = (name: string, paranoid: boolean, encode = {}) => {
    const { encode: settings, chosen } = resolveOptions({ encode }, {})
    return new Encoder({
      root: TMP,
      cacheDir: path.join(TMP, 'search', name, String(paranoid)),
      encode: settingsFor({ encode: settings, chosen }, 'paranoid'),
      alternative: secondTry('paranoid', chosen),
      measure: { chosen, search: paranoid },
      refresh: true,
    })
  }

  it.each([...(['avif', 'webp', 'jpeg', 'png'] as const), ...(canWriteJxl ? (['jxl'] as const) : [])])(
    'is never larger or worse than the normal result for %s',
    async (format) => {
      const { root } = await fixture({ 'a.png': await photo(64, 48).png().toBuffer() })
      const file = path.join(root, 'a.png')
      const [normal, search] = [encoder(format, false), encoder(format, true)]
      const source = await normal.inspect(file)
      const [before, after] = [
        await normal.encode(source, format, 64),
        await search.encode(source, format, 64),
      ]
      expect(after.file).not.toBe(before.file)
      expect(after.bytes).toBeLessThanOrEqual(before.bytes)
      const reference = toPlanes(await pixels(await sharp(file).toBuffer()))
      const score = async (name: string, strict: boolean) =>
        similarity(reference, toPlanes(await pixels(await sharp(name).png().toBuffer())), strict)
      expect(await score(after.file, true)).toBeGreaterThanOrEqual((await score(before.file, true)) - 1e-6)
      expect(await score(after.file, false)).toBeGreaterThanOrEqual(GOAL)
    },
  )

  it('keeps transparency', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect x="20" y="20" width="120" height="90" fill="#c00"/></svg>',
    )
    const { root } = await fixture({ 'a.png': await sharp(svg).png().toBuffer() })
    const search = encoder('drawing', true)
    const { file } = await search.encode(await search.inspect(path.join(root, 'a.png')), 'webp', 200)
    expect((await sharp(file).raw().toBuffer())[3]).toBe(0)
    expect((await sharp(file).stats()).isOpaque).toBe(false)
  })

  it('does not change settings that the user chose', async () => {
    const original = await pixels(await photo(64, 48).png().toBuffer())
    const tried: Record<string, unknown>[] = []
    const trial: Trial = {
      format: 'jpeg',
      settings: { quality: 80, quantizationTable: 2, chromaSubsampling: '4:2:0' },
      fixed: new Set(['quality', 'quantizationTable', 'chromaSubsampling']),
      original,
      encode: async (settings) => {
        tried.push(settings)
        return Buffer.alloc(90)
      },
      decode: async () => original,
    }
    const start = Buffer.alloc(100)
    await findSmallest(trial, { file: start, quality: 80, reference: start })
    expect(tried.length).toBeGreaterThan(3)
    for (const settings of tried) {
      expect(settings).toMatchObject({ quantizationTable: 2, chromaSubsampling: '4:2:0' })
      expect(settings).not.toHaveProperty('quantisationTable')
    }
  })

  it('goes on when sharp does not support a combination', async () => {
    const original = await pixels(await photo(64, 48).png().toBuffer())
    const normal = Buffer.alloc(100)
    const trial: Trial = {
      format: 'avif',
      settings: { quality: 50 },
      fixed: new Set(),
      original,
      encode: async () => {
        throw new Error('not supported')
      },
      decode: async () => original,
    }
    expect(await findSmallest(trial, { file: normal, quality: 50, reference: normal })).toBe(normal)
  })

  it('says why a build takes long, once', async () => {
    const site = await fixture(
      {
        'index.html': '<img src="./a.jpg"><img src="./b.jpg">',
        'a.jpg': await jpeg(100, 80),
        'b.jpg': await jpeg(110, 80),
      },
      { effort: 'paranoid', formats: ['webp'], minSize: 0 },
    )
    await site.build()
    expect(site.messages.filter((message) => message.includes('"paranoid"'))).toHaveLength(1)
    site.messages.length = 0
    await site.build()
    expect(site.messages.join('\n')).toContain(' 0 encoded')
    expect(site.messages.join('\n')).not.toContain('"paranoid"')
  })
})
