import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { PluginOption } from 'vite'
import type { ImageOptions } from '../src/index.ts'
import { SvgOptimizer } from '../src/svg.ts'
import { checkMarkup, fixture, jpeg, photo, type Output } from './helpers.ts'

let moving: Buffer
let still: Buffer

beforeAll(async () => {
  const source = await photo(320, 200).png().toBuffer()
  const frames = await Promise.all(
    [0, 20, 40].map((left) =>
      sharp(source).extract({ left, top: 0, width: 240, height: 160 }).png().toBuffer(),
    ),
  )
  moving = await sharp(frames, { join: { animated: true } })
    .gif({ delay: [50, 60, 70], loop: 2 })
    .toBuffer()
  still = await sharp(frames[0]).gif().toBuffer()
})

const auto: ImageOptions = { formats: 'auto' }
const metadata = async (output: Output, match: RegExp) =>
  sharp(
    await readFile(
      path.join(
        output.dir,
        output.files.find((name) => match.test(name))!,
      ),
    ),
  ).metadata()

describe('GIF', () => {
  const page = '<img src="./src/a.gif" alt="">'
  const build = async (gif: Buffer, options: ImageOptions = auto, html = page, target?: string) => {
    const site = await fixture({ 'index.html': html, 'src/a.gif': gif }, { report: 'verbose', ...options })
    const output = await site.build({ build: target ? { target } : {} })
    return { site, output, html: await output.read('index.html') }
  }

  it('keeps moving as WebP, with the same speed and number of repeats', async () => {
    const { output, html } = await build(moving)
    expect(html).not.toContain('.gif')
    expect(html).not.toContain('<source')
    expect(html).toMatch(/<img width="240" height="160" src="[^"]+-200w-[\w-]+\.webp" srcset="[^"]+ 100w, /)
    const { pages, delay, loop, width, height } = await metadata(output, /-200w-.*\.webp$/)
    expect({ pages, delay, loop, width, height }).toEqual({
      pages: 3,
      delay: [50, 60, 70],
      loop: 2,
      width: 200,
      height: 133,
    })
    expect(await metadata(output, /-100w-.*\.webp$/)).toMatchObject({ pages: 3, width: 100 })
    await checkMarkup(html, output.dir)
  })

  it('stays as a fallback for browsers without WebP', async () => {
    const { output, html } = await build(moving, auto, page, 'safari13')
    expect(html).toMatch(/<source type="image\/webp"[^>]+><img [^>]*src="[^"]+\.gif"/)
    await checkMarkup(html, output.dir)
  })

  it('is left alone when WebP is not wanted or not smaller', async () => {
    const only = await build(moving, { formats: ['avif', 'original'] })
    expect(only.html).toMatch(/<img src="[^"]+\.gif"/)
    expect(only.site.messages.join('\n')).toContain('only WebP can replace an animated GIF')
    // Black and white noise is what GIF is good at.
    let seed = 1
    const noise = () => {
      const pixels = Buffer.alloc(200 * 200).map(() => ((seed = (seed * 48271) % 2147483647) % 2) * 255)
      return sharp(pixels, { raw: { width: 200, height: 200, channels: 1 } })
        .png()
        .toBuffer()
    }
    const flat = await sharp([await noise(), await noise()], { join: { animated: true } })
      .gif()
      .toBuffer()
    const lossy = { ...auto, minSize: 0, encode: { webp: { quality: 100, lossless: false } } }
    const larger = await build(flat, lossy)
    expect(larger.site.messages.join('\n')).toContain('no format is smaller than the original')
  })

  it('that does not move becomes AVIF and WebP like all images', async () => {
    const { output, html } = await build(still)
    expect(html).toMatch(/<source type="image\/avif"[^>]+><img [^>]*src="[^"]+\.webp"/)
    await checkMarkup(html, output.dir)
    const all = await build(still, { formats: ['avif', 'webp', 'original'], dropLarger: false })
    expect(all.html).toMatch(/<img [^>]*src="[^"]+\.png"/)
    await checkMarkup(all.html, all.output.dir)
  })

  it('works in a srcset, a <picture> and CSS', async () => {
    const html = [
      '<img src="./src/a.gif" srcset="./src/a.gif 240w" sizes="50vw" alt="">',
      '<picture><source media="(min-width: 600px)" srcset="./src/a.gif"><img src="./src/a.gif" alt=""></picture>',
      '<link rel="stylesheet" href="./src/a.css">',
    ].join('\n')
    const files = { 'index.html': html, 'src/a.gif': moving, 'src/a.css': '.a{background:url(./a.gif)}' }
    const site = await fixture(files, auto)
    const output = await site.build()
    const result = await output.read('index.html')
    expect(result).not.toContain('.gif')
    await checkMarkup(result, output.dir)
    expect(await output.read(/\.css$/)).toMatch(/^\.a\{background:url\("[^"]+\.webp"\)\}\s*$/)
  })
})

describe('SVG', () => {
  const shapes = Array.from(
    { length: 60 },
    (_, i) =>
      `  <!-- shape ${i} -->\n  <rect x="${(i % 10) * 20}.0000" y="${Math.floor(i / 10) * 20}.0000" width="18.0000" height="18.0000" style="fill:#cc0000;fill-opacity:1"/>\n`,
  ).join('')
  const large = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">\n${shapes}</svg>\n`
  const small = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!-- a comment --><rect width="10.000" height="10.000"/></svg>`
  const files = { 'src/logo.svg': large }
  const linked = { build: { assetsInlineLimit: 0 } }
  const svgIn = (output: Output) => output.files.filter((name) => name.endsWith('.svg'))

  it('is left alone without the option', async () => {
    const page = { 'index.html': '<img src="./src/logo.svg" alt="">', ...files }
    const site = await fixture(page, { report: 'verbose' })
    const output = await site.build()
    expect((await stat(path.join(output.dir, svgIn(output)[0]!))).size).toBe(large.length)
    expect(site.messages.join('\n')).toContain('./src/logo.svg: SVG files need the "svg" option')
  })

  it('gets smaller and looks the same', async () => {
    const page = { 'index.html': '<img class="logo" src="./src/logo.svg" alt="">', ...files }
    const site = await fixture(page, { svg: true })
    const output = await site.build(linked)
    const html = await output.read('index.html')
    expect(html).toMatch(/^<img class="logo" src="\/assets\/logo-[\w-]+\.svg" alt="">\s*$/)
    expect(svgIn(output)).toHaveLength(1)
    const content = await output.read(/\.svg$/)
    expect(content.length).toBeLessThan(large.length / 2)
    expect(content).toContain('viewBox')
    expect(site.messages.join('\n')).toMatch(/1 image -> 1 files, .* 1 encoded, 0 from cache/)
    site.messages.length = 0
    await site.build(linked)
    expect(site.messages.join('\n')).toContain(' 0 encoded, 1 from cache')
  })

  it('can still become a part of the page when it is small', async () => {
    const page = { 'index.html': '<img src="./src/logo.svg" alt="">', 'src/logo.svg': small }
    const output = await (await fixture(page, { svg: true })).build()
    const html = await output.read('index.html')
    expect(html).toContain('src="data:image/svg+xml')
    expect(html).not.toContain('comment')
  })

  it('is replaced in CSS and as an icon', async () => {
    const page = {
      ...files,
      'index.html':
        '<link rel="icon" href="./src/icon.svg"><link rel="stylesheet" href="./src/a.css"><p class="a"></p>',
      'src/icon.svg': large.replace('0 0 200 120', '0 0 120 120'),
      'src/a.css': '.a{background:url(./logo.svg) center}',
    }
    const output = await (await fixture(page, { svg: true })).build(linked)
    const [html, css] = [await output.read('index.html'), await output.read(/\.css$/)]
    for (const [text, pattern] of [
      [html, /rel="icon" href="\/([^"]+\.svg)"/],
      [css, /background:url\("?[./]*(?:assets\/)?([^")]+\.svg)"?\) 50%/],
    ] as const) {
      const name = path.posix.basename(pattern.exec(text)?.[1] ?? 'missing')
      const file = output.files.find((other) => other.endsWith(name))!
      expect((await stat(path.join(output.dir, file))).size).toBeLessThan(large.length / 2)
    }
  })

  it.each<[string, PluginOption, Record<string, string>]>([
    [
      'React',
      react(),
      {
        'main.jsx': `import logo from './src/logo.svg'\nconsole.log(<img src={logo} alt="" />, <img src="./src/logo.svg" />)`,
      },
    ],
    [
      'Vue',
      vue(),
      {
        'main.js': `import App from './App.vue'\nconsole.log(App)`,
        'App.vue': `<script setup>\nimport logo from './src/logo.svg'\n</script>\n<template><img :src="logo" /><img src="./src/logo.svg" /></template>`,
      },
    ],
    [
      'Svelte',
      svelte({ configFile: false }),
      {
        'main.js': `import App from './App.svelte'\nconsole.log(App)`,
        'App.svelte': `<script>\nimport logo from './src/logo.svg'\n</script>\n<img src={logo} alt="" /><img src="./src/logo.svg" alt="" />`,
      },
    ],
  ])('works in %s', async (_, plugin, code) => {
    const entry = Object.keys(code)[0]!
    const page = { 'index.html': `<script type="module" src="/${entry}"></script>`, ...files, ...code }
    const output = await (await fixture(page, { svg: true }, [plugin])).build(linked)
    expect(svgIn(output)).toHaveLength(1)
    expect((await output.read(/\.svg$/)).length).toBeLessThan(large.length / 2)
  })

  it('stays as it is when SVGO changes how it looks', async () => {
    const page = {
      'index.html': '<img src="./src/logo.svg" alt="">',
      ...files,
      'svgo.config.js': `export default { plugins: [{ name: 'broken', fn: () => ({ element: { enter: (node) => { if (node.name === 'rect') node.attributes.fill = '#00f', node.attributes.style = '' } } }) }] }`,
    }
    const site = await fixture(page, { svg: true })
    const output = await site.build()
    expect(await output.read(/\.svg$/)).toBe(large)
    expect(site.messages.join('\n')).toContain('src/logo.svg looks different after SVGO')
  })

  it('leaves parts of a file and other formats of a <picture> alone', async () => {
    const html =
      '<img src="./src/logo.svg#one" alt=""><picture><source srcset="./src/b.jpg"><img src="./src/logo.svg" alt=""></picture>'
    const page = { 'index.html': html, ...files, 'src/b.jpg': await jpeg(120, 90) }
    const site = await fixture(page, { svg: true, report: 'verbose' })
    await site.build()
    expect(site.messages.join('\n')).toContain('a part of an SVG file')
    expect(site.messages.join('\n')).toContain('an SVG file in a <picture>')
    const cache = path.join(site.root, 'node_modules/.cache')
    expect(await readdir(cache).catch(() => [])).toEqual([])
  })

  it('explains how to install SVGO', async () => {
    await expect(SvgOptimizer.load('/')).rejects.toThrow('npm install --save-dev svgo')
  })
})
