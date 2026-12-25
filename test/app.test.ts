import { stat } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { InlineConfig } from 'vite'
import { resolveOptions, type ImageOptions } from '../src/options.ts'
import { chooseFormats } from '../src/targets.ts'
import { fixture, jpeg, photo } from './helpers.ts'

let files: Record<string, string | Buffer>
beforeAll(async () => {
  files = {
    'index.html':
      '<link rel="icon" href="/icon.png"><link rel="stylesheet" href="/main.css"><img src="/hero.jpg"><img src="/open.jpg">',
    'main.css': '.a{background:url(./bg.jpg)}',
    'hero.jpg': await jpeg(400, 300),
    'bg.jpg': await jpeg(401, 300),
    'public/open.jpg': await jpeg(402, 300),
    'icon.png': await photo(256, 256).png().toBuffer(),
  }
})

/** The images here are so small that Vite would put them into the page. */
const linked: InlineConfig = { build: { assetsInlineLimit: 0 } }
const app: ImageOptions = { app: true, formats: 'auto', widths: [200] }
const images = (names: string[]): string[] =>
  names
    .filter((name) => /\.(?:avif|webp|jpg|ico)$/.test(name))
    .map((name) => path.basename(name).replace(/-[\w-]{8}(?=\.)/, ''))
    .toSorted()

describe('app', () => {
  it('gives each image one file, and leaves out what an app does not need', async () => {
    const site = await fixture(files, app)
    const output = await site.build(linked)
    const html = await output.read('index.html')
    expect(images(output.files)).toEqual(['bg-401w.avif', 'hero-200w.avif', 'open-200w.avif', 'open.jpg'])
    expect(html).not.toMatch(/<picture|srcset|apple-touch-icon/)
    expect(html).toMatch(/<img width="400" height="300" src="\/assets\/hero-200w-[\w-]+\.avif">/)
    expect(await output.read(/\.css$/)).toMatch(/^\.a\{background:url\("\/assets\/bg-401w-[\w-]+\.avif"\)\}/)
  })

  it('warns about originals in the public folder', async () => {
    const site = await fixture(files, app)
    await site.build()
    const size = (await stat(path.join(site.root, 'public/open.jpg'))).size
    const [warning] = site.messages.filter((message) => message.includes('also contains the originals'))
    expect(warning).toContain(`(${(size / 1000).toFixed(1)} kB): public/open.jpg.`)
    const quiet = await fixture(files, app)
    await quiet.build({ build: { copyPublicDir: false } })
    expect(quiet.messages.join()).not.toContain('also contains the originals')
  })

  it('keeps an original that something else uses', async () => {
    const site = await fixture(
      {
        ...files,
        'index.html': `${String(files['index.html'])}<a href="/bg.jpg" download></a><script type="module" src="/x.js"></script>`,
        'x.js': "import url from './bg.jpg'\nconsole.log(url)",
      },
      app,
    )
    const output = await site.build({ build: { manifest: true } })
    expect(images(output.files)).toContain('bg.jpg')
    expect(await output.read('.vite/manifest.json')).toContain('bg.jpg')
  })

  it('removes originals from the manifest too', async () => {
    const site = await fixture(files, app)
    const output = await site.build({ build: { manifest: true } })
    const manifest = JSON.parse(await output.read('.vite/manifest.json')) as Record<
      string,
      { file: string; assets?: string[] }
    >
    const named = Object.values(manifest).flatMap(({ file, assets = [] }) => [file, ...assets])
    for (const name of named) expect(output.files, name).toContain(name)
  })

  it('keeps the originals of a website', async () => {
    const site = await fixture(files, { formats: 'auto' })
    expect(images((await site.build()).files)).toContain('bg.jpg')
  })

  it('keeps the widths of a srcset, in one format', async () => {
    const site = await fixture(
      { ...files, 'index.html': '<img src="/hero.jpg" srcset="/bg.jpg 401w, /hero.jpg 400w" sizes="50vw">' },
      app,
    )
    expect(images((await site.build()).files)).toEqual(['bg-401w.avif', 'hero-400w.avif', 'open.jpg'])
  })

  it.each<[string, InlineConfig, string[]]>([
    ['WebP for older phones', { build: { target: ['chrome80', 'ios15'] } }, ['.webp']],
    ['the original for very old phones', { build: { target: ['chrome80', 'ios13'] } }, ['.jpg']],
    [
      'AVIF, although a desktop browser is older',
      { build: { target: ['chrome111', 'ios17', 'edge100'] } },
      ['.avif'],
    ],
  ])('uses %s', async (_, config, expected) => {
    const site = await fixture({ 'index.html': '<img src="/hero.jpg">', 'hero.jpg': files['hero.jpg']! }, app)
    const { files: names } = await site.build({ build: { ...linked.build, ...config.build } })
    expect(names.filter((name) => name.includes('hero-')).map((name) => path.extname(name))).toEqual(expected)
  })
})

describe('the defaults of an app', () => {
  it('change only what the user did not set', () => {
    expect(resolveOptions({ app: true }, {})).toMatchObject({
      app: true,
      widths: [1600],
      favicon: false,
      existing: 'formats-only',
    })
    const own = resolveOptions({ app: true, widths: [800], existing: 'extend', favicon: true }, {})
    expect(own).toMatchObject({ widths: [800], existing: 'extend', favicon: { padding: 0.1 } })
    expect(resolveOptions({}, {})).toMatchObject({ app: false, existing: 'extend' })
  })

  it('come with an environment variable too', () => {
    expect(resolveOptions({}, { SQUEEZEKIT_IMAGE_APP: '1' })).toMatchObject({ app: true, widths: [1600] })
    expect(resolveOptions({ app: true }, { SQUEEZEKIT_IMAGE_APP: '0' })).toMatchObject({ app: false })
    expect(() => resolveOptions({ app: 'yes' as never }, {})).toThrow('"app" must be true or false')
  })

  it('use only the browsers of phones', () => {
    expect(chooseFormats('auto', undefined, true).formats).toEqual(['avif', 'webp'])
    expect(chooseFormats('auto', ['firefox50'], true).formats).toEqual(['avif', 'webp'])
    expect(chooseFormats(['webp'], undefined, true).formats).toEqual(['webp'])
  })
})
