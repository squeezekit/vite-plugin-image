import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { resolveConfig, type InlineConfig, type PluginOption } from 'vite'
import { canWriteJxl } from '../src/encoder.ts'
import type { ImageOptions } from '../src/index.ts'
import { chooseFormats } from '../src/targets.ts'
import { checkMarkup, fixture, jpeg, photo } from './helpers.ts'

const auto: ImageOptions = { formats: 'auto' }
let large: Buffer
let small: Buffer
beforeAll(async () => {
  ;[large, small] = await Promise.all([jpeg(400, 300), jpeg(200, 150)])
})

async function render(
  body: string,
  options: ImageOptions = {},
  files: Record<string, Buffer | string> = {},
  config: InlineConfig = {},
) {
  const site = await fixture(
    { 'index.html': `<body>${body}</body>`, 'src/hero.jpg': large, 'src/small.jpg': small, ...files },
    { ...auto, ...options },
  )
  const output = await site.build(config)
  const html = /<body>([\s\S]*)<\/body>/.exec(await output.read('index.html'))![1]!
  return { html, site, output, tags: await checkMarkup(html, output.dir) }
}

const extensions = (files: string[]): string[] =>
  [...new Set(files.map((file) => path.extname(file)).filter((name) => name && name !== '.html'))].toSorted()

describe('formats for the target browsers', () => {
  it.each<[name: string, target: string | string[] | false, formats: string, universal: string]>([
    ["Vite's defaults", ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'], 'avif webp', 'webp'],
    ['a target without browsers', 'esnext', 'avif webp', 'webp'],
    ['a target for servers', ['es2022', 'node22'], 'avif webp', 'webp'],
    ['no target', false, 'avif webp', 'webp'],
    ['new browsers', ['chrome130', 'edge121', 'safari17', 'firefox130'], 'avif webp', 'avif webp'],
    ['an old Safari', ['chrome111', 'safari14'], 'avif webp original', ''],
    ['a version with several parts', ['safari16.3.1', 'chrome111'], 'avif webp', 'webp'],
    ['a browser we do not know', ['chrome130', 'ie11'], 'avif webp original', ''],
  ])('%s', (_, target, formats, universal) => {
    const choice = chooseFormats('auto', target)
    expect(choice.formats.join(' ')).toBe(formats)
    expect([...choice.universal].join(' ')).toBe(universal)
  })

  it('knows the defaults of the installed Vite', async () => {
    const { build } = await resolveConfig({ configFile: false }, 'build')
    expect(chooseFormats('auto', build.target)).toEqual(chooseFormats('auto', undefined))
    expect(chooseFormats('auto', build.cssTarget)).toEqual(chooseFormats('auto', undefined))
  })

  it('leaves formats alone that the user chose', () => {
    expect(chooseFormats(['webp'], 'chrome130')).toEqual({ formats: ['webp'], universal: new Set() })
  })
})

describe('automatic formats', () => {
  it('create no JPEG, even when the source is one', async () => {
    const { tags, html, output } = await render('<img src="./src/hero.jpg" alt="">')
    expect(tags.map((tag) => [tag.type, tag.widths])).toEqual([
      ['image/avif', [100, 200]],
      [undefined, [100, 200]],
    ])
    expect(html).toMatch(/<img [^>]*src="[^"]+\.webp"/)
    expect(extensions(output.files)).toEqual(['.avif', '.webp'])
  })

  it.each(['webp', 'avif', 'png'] as const)('convert a %s source too', async (format) => {
    const source = await photo(400, 300)[format]({ effort: 1 }).toBuffer()
    const { tags, output } = await render(
      `<img src="./src/a.${format}" alt="">`,
      {},
      { [`src/a.${format}`]: source },
    )
    expect(tags.map((tag) => tag.type)).toEqual(['image/avif', undefined])
    expect(extensions(output.files)).toEqual(['.avif', '.webp'])
  })

  it('keep the original for browsers without WebP', async () => {
    const config = { build: { target: 'safari14' } }
    const { tags, output } = await render('<img src="./src/hero.jpg" alt="">', {}, {}, config)
    expect(tags.map((tag) => tag.type)).toEqual(['image/avif', 'image/webp', undefined])
    expect(extensions(output.files)).toEqual(['.avif', '.jpg', '.webp'])
  })

  it('need only the smallest format when all browsers support it', async () => {
    const config = { build: { target: ['chrome130', 'safari17'] } }
    const { html, tags } = await render('<img src="./src/hero.jpg" alt="">', {}, {}, config)
    expect(tags).toHaveLength(1)
    expect(html).toMatch(/<img [^>]*src="[^"]+\.avif"/)
  })

  it('replace the files of an existing srcset', async () => {
    const { tags, html, output } = await render(
      '<img src="./src/hero.jpg" srcset="./src/small.jpg 200w, ./src/hero.jpg 400w" sizes="50vw">',
    )
    expect(tags.map((tag) => [tag.type, tag.widths, tag.sizes])).toEqual([
      ['image/avif', [100, 200, 400], '50vw'],
      [undefined, [100, 200, 400], '50vw'],
    ])
    expect(html).toMatch(/<img src="[^"]+hero-400w-[^"]+\.webp" srcset=/)
    expect(extensions(output.files)).toEqual(['.avif', '.webp'])
  })

  it('replace images with density descriptors', async () => {
    const { html, output } = await render('<img src="./src/small.jpg" srcset="./src/hero.jpg 2x">')
    expect(html).toMatch(
      /<img [^>]*src="[^"]+small-200w-[^"]+\.webp" srcset="[^"]+small-200w[^ ]+\.webp, [^"]+hero-400w[^ ]+\.webp 2x"/,
    )
    expect(extensions(output.files)).toEqual(['.avif', '.webp'])
  })

  it('keep a srcset with a single entry', async () => {
    const { tags } = await render('<img srcset="./src/hero.jpg 400w" sizes="50vw">', {
      existing: 'formats-only',
    })
    expect(tags.map((tag) => tag.widths)).toEqual([[400], [400]])
  })

  it('replace the files of a <picture> with media queries', async () => {
    const { tags, output } = await render(
      '<picture><source media="(min-width: 800px)" srcset="./src/hero.jpg"><img src="./src/small.jpg"></picture>',
    )
    const media = '(min-width: 800px)'
    expect(tags.map((tag) => [tag.type, tag.media])).toEqual([
      ['image/avif', media],
      [undefined, media],
      ['image/avif', undefined],
      [undefined, undefined],
    ])
    expect(extensions(output.files)).toEqual(['.avif', '.webp'])
  })

  it('keep what the author decided inside a <picture>', async () => {
    const webp = await photo(400, 300).webp({ lossless: true }).toBuffer()
    const { tags, html } = await render(
      '<picture><source type="image/webp" srcset="./src/h.webp"><img src="./src/hero.jpg"></picture>' +
        '<picture><source type="image/jpeg" media="print" srcset="./src/hero.jpg"><img src="./src/hero.jpg"></picture>',
      {},
      { 'src/h.webp': webp },
    )
    expect(tags.map((tag) => tag.type)).toEqual([
      'image/avif',
      'image/webp',
      undefined,
      'image/avif',
      'image/webp',
      'image/jpeg',
      'image/avif',
      undefined,
    ])
    expect(html).toMatch(/<img [^>]*src="\/assets\/hero-[\w-]+\.jpg"/)
  })

  it('do not apply to an image with its own formats', async () => {
    const { tags } = await render('<img src="./src/hero.jpg" data-srcset-formats="webp,original">')
    expect(tags.map((tag) => tag.type)).toEqual(['image/webp', undefined])
  })
})

describe('automatic formats in components', () => {
  const component = async (name: string, code: string, server: string, plugins: PluginOption[]) => {
    const site = await fixture(
      { [name]: code, 'src/server.js': server, 'src/hero.jpg': large },
      auto,
      plugins,
    )
    const output = await site.build({ build: { ssr: 'src/server.js', ssrEmitAssets: true } })
    const { html } = (await import(pathToFileURL(path.join(output.dir, 'server.js')).href)) as {
      html(): string | Promise<string>
    }
    const markup = (await html()).replace(/<link rel="preload"[^>]*>/g, '')
    const tags = await checkMarkup(markup.replaceAll('srcSet', 'srcset'), output.dir)
    expect(tags.map((tag) => tag.type)).toEqual(['image/avif', undefined])
    expect(markup).toMatch(/<img [^>]*src="[^"]+\.webp"/)
    expect(extensions(output.files)).toEqual(['.avif', '.js', '.webp'])
  }

  it.each([
    [
      'React',
      'src/App.jsx',
      `import hero from './hero.jpg'\nimport React from 'react'\nexport default () => <img src={hero} alt="" />`,
      `import { createElement } from 'react'\nimport { renderToStaticMarkup } from 'react-dom/server'\nimport App from './App.jsx'\nexport const html = () => renderToStaticMarkup(createElement(App))`,
      () => react(),
    ],
    [
      'Vue',
      'src/App.vue',
      `<script setup lang="ts">\nimport { ref } from 'vue'\nimport hero from './hero.jpg'\nconst text = ref('🎉')\n</script>\n<template><img :src="hero" :alt="text"></template>`,
      `import { createSSRApp } from 'vue'\nimport { renderToString } from 'vue/server-renderer'\nimport App from './App.vue'\nexport const html = () => renderToString(createSSRApp(App))`,
      () => vue(),
    ],
    [
      'Svelte',
      'src/App.svelte',
      `<script>\nimport hero from './hero.jpg'\n</script>\n<img src={hero} alt="">`,
      `import { render } from 'svelte/server'\nimport App from './App.svelte'\nexport const html = () => render(App).body`,
      () => svelte({ configFile: false }),
    ],
  ])('%s', async (_, name, code, server, plugin) => component(name, code, server, [plugin()]))
})

it('imports of images stay when something else uses them', async () => {
  const code = `import hero from './hero.jpg'\nexport const html = () => [hero, <img src={hero} alt="" />][0]`
  const files = { 'src/server.jsx': code, 'src/hero.jpg': large }
  const site = await fixture(files, auto, [react()])
  const output = await site.build({ build: { ssr: 'src/server.jsx', ssrEmitAssets: true } })
  const { html } = (await import(pathToFileURL(path.join(output.dir, 'server.js')).href)) as {
    html(): string
  }
  expect(html()).toMatch(/\.jpg$/)
  expect(extensions(output.files)).toEqual(['.avif', '.jpg', '.js', '.webp'])
})

describe('automatic formats in CSS', () => {
  const css = async (build: InlineConfig['build'] = {}, options: ImageOptions = {}, image = large) => {
    const { output } = await render(
      '<link rel="stylesheet" href="./src/a.css">',
      options,
      { 'src/a.css': '.a{background-image:url(./bg.jpg)}', 'src/bg.jpg': image },
      { build },
    )
    return output.read(/\.css$/)
  }

  it('use WebP as the fallback', async () => {
    expect(await css()).toMatch(
      /\.a\{background-image:url\("[^"]+\.webp"\);background-image:image-set\(url\("[^"]+\.avif"\) type\("image\/avif"\),url\("[^"]+\.webp"\) type\("image\/webp"\)\)\}/,
    )
  })

  it('follow cssTarget', async () => {
    expect(await css({ cssTarget: 'safari14' })).toMatch(/url\("[^"]+\.jpg"\);.*type\("image\/jpeg"\)/)
    expect(await css({ cssTarget: 'chrome130' })).toMatch(/\.a\{background-image:url\("[^"]+\.avif"\)\}/)
  })

  it('keep an original that is smaller', async () => {
    const tiny = await photo(400, 300).jpeg({ quality: 20 }).toBuffer()
    const result = await css(
      { assetsInlineLimit: 0 },
      { minSize: 0, encode: { webp: { quality: 100 }, avif: { quality: 100 } } },
      tiny,
    )
    expect(result).toMatch(/\.a\{background-image:url\([^)]+\.jpg\)?/)
    expect(result).not.toContain('image-set')
  })
})

describe('dropLarger', () => {
  const heavy: ImageOptions = { widths: [100, 400], encode: { avif: { quality: 100 }, webp: { quality: 1 } } }

  it('leaves out AVIF when WebP is smaller, and does not encode the rest of it', async () => {
    const { tags, output, site } = await render('<img src="./src/hero.jpg" alt="">', heavy)
    expect(tags.map((tag) => tag.type)).toEqual([undefined])
    expect(extensions(output.files)).toEqual(['.webp'])
    const cache = await readdir(path.join(site.root, 'node_modules/.cache/squeezekit/image'), {
      recursive: true,
    })
    expect(cache.filter((file) => file.endsWith('.avif'))).toHaveLength(1)
    expect(cache.filter((file) => file.endsWith('.webp'))).toHaveLength(2)
  })

  it('can be turned off', async () => {
    const { tags } = await render('<img src="./src/hero.jpg" alt="">', { ...heavy, dropLarger: false })
    expect(tags.map((tag) => [tag.type, tag.widths])).toEqual([
      ['image/avif', [100, 400]],
      [undefined, [100, 400]],
    ])
  })

  it('never replaces a JPEG with a larger file', async () => {
    const tiny = await photo(400, 300).jpeg({ quality: 20 }).toBuffer()
    const options = {
      minSize: 0,
      widths: [100, 400],
      encode: { webp: { quality: 100 }, avif: { quality: 100 } },
    }
    const { html, output } = await render(
      '<img src="./src/t.jpg" alt="">',
      options,
      { 'src/t.jpg': tiny },
      { build: { assetsInlineLimit: 0 } },
    )
    expect(html).toMatch(/<img [^>]*src="[^"]+\.jpg" srcset="[^"]+\.webp 100w, [^"]+\.jpg 400w"/)
    const kept = output.files.find((file) => file.endsWith('.jpg'))!
    expect((await stat(path.join(output.dir, kept))).size).toBe(tiny.length)
  })
})

describe('the warning about compressed sources', () => {
  const warning = /already compressed, and converting (?:it|them) again loses quality: ([^\n]*?)\. Use/
  const body =
    '<img src="./src/a.webp"><img src="./src/b.avif"><img src="./src/c.webp"><img src="./src/hero.jpg">'
  let files: Record<string, Buffer>
  beforeAll(async () => {
    files = {
      'src/a.webp': await photo(400, 300).webp().toBuffer(),
      'src/b.avif': await photo(400, 300).avif({ effort: 0 }).toBuffer(),
      'src/c.webp': await photo(400, 300).webp({ lossless: true }).toBuffer(),
    }
  })

  it('names lossy WebP and AVIF files once', async () => {
    const { site } = await render(body, {}, files)
    const text = site.messages.join('\n')
    expect(warning.exec(text)?.[1]).toBe('src/a.webp, src/b.avif')
    expect(text.match(/already compressed/g)).toHaveLength(1)
  })

  it('finds images in CSS', async () => {
    const { site } = await render(
      '<link rel="stylesheet" href="./src/a.css">',
      {},
      { ...files, 'src/a.css': '.a{background-image:url(./a.webp)}' },
    )
    expect(site.messages.join('\n')).toContain('This image was already compressed')
  })

  it.each<ImageOptions>([
    { sourceWarning: false },
    { report: false },
    { exclude: ['**/a.webp', '**/b.avif'] },
  ])('is silent with %j', async (options) => {
    const { site } = await render(body, options, files)
    expect(site.messages.join('\n')).not.toContain('already compressed')
  })
})

describe('refreshCache', () => {
  it('encodes again and replaces the files', async () => {
    const files = { 'index.html': '<img src="./src/hero.jpg">', 'src/hero.jpg': large }
    const site = await fixture(files, { ...auto, refreshCache: true })
    await site.build()
    const cache = path.join(site.root, 'node_modules/.cache/squeezekit/image')
    const names = (await readdir(cache, { recursive: true })).filter((name) => name.endsWith('.webp'))
    const file = path.join(cache, names[0]!)
    const good = await readFile(file)
    await writeFile(file, 'broken')
    site.messages.length = 0
    await site.build()
    expect(site.messages.join('\n')).toContain(', 4 encoded, 0 from cache')
    expect((await readFile(file)).equals(good)).toBe(true)
  })
})

describe('JPEG XL', () => {
  const formats: ImageOptions = {
    formats: ['jxl', 'avif', 'webp'],
    encode: { jxl: { effort: 1 } },
    dropLarger: false,
  }

  it.runIf(canWriteJxl)('is a source in front of the others', async () => {
    const site = await fixture({ 'index.html': '<img src="./src/hero.jpg">', 'src/hero.jpg': large }, formats)
    const output = await site.build()
    const html = await output.read('index.html')
    expect(html).toMatch(/<source type="image\/jxl" [^>]*srcset="[^"]+\.jxl 100w, [^"]+\.jxl 200w"/)
    const name = output.files.find((file) => file.endsWith('.jxl'))!
    const content = await readFile(path.join(output.dir, name))
    expect([content[0], content[1]]).toEqual([0xff, 0x0a])
  })

  it.runIf(!canWriteJxl)('explains that sharp cannot write it yet', async () => {
    const site = await fixture({ 'index.html': '<img src="./src/hero.jpg">', 'src/hero.jpg': large }, formats)
    await expect(site.build()).rejects.toThrow('"jxl" needs a version of sharp that can write JPEG XL')
  })
})

it('uses the effort for builds unless the encoder settings say otherwise', async () => {
  const image = { 'index.html': '<img src="./src/hero.jpg">', 'src/hero.jpg': small }
  const sizes = async (options: ImageOptions) => {
    const site = await fixture(image, { ...auto, encode: {}, widths: [200], ...options })
    const output = await site.build()
    const file = output.files.find((name) => name.endsWith('.avif'))!
    return (await readFile(path.join(output.dir, file))).toString('base64')
  }
  const expected = (effort: number) =>
    sharp(small)
      .resize({ width: 200 })
      .avif({ quality: 50, effort })
      .toBuffer()
      .then((buffer) => buffer.toString('base64'))
  const both = await Promise.all([expected(4), expected(7)])
  const quality = 50
  expect(await sizes({ effort: 'best', encode: { avif: { quality } } })).toBe(
    both[0]!.length < both[1]!.length ? both[0] : both[1],
  )
  expect(await sizes({ effort: 'balanced' })).toBe(both[0])
  expect(await sizes({ effort: 'fast' })).toBe(await expected(3))
  expect(await sizes({ effort: 'best', encode: { avif: { quality, effort: 1 } } })).toBe(await expected(1))
  // The default keeps the noise of this photo, which the normal quality smooths away.
  const normal = await sizes({ effort: 'best' })
  expect(normal.length).toBeGreaterThan(1.2 * both[0]!.length)
})
