import { cp, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import squeezeImages, { type ImageOptions } from '../src/index.ts'
import { checkMarkup, fixture, jpeg } from './helpers.ts'

let hero: Buffer
let small: Buffer
beforeAll(async () => {
  ;[hero, small] = await Promise.all([jpeg(400, 300), jpeg(200, 150)])
})

afterEach(() => vi.unstubAllEnvs())

async function render(component: string, options: ImageOptions = {}) {
  const site = await fixture(
    {
      'src/App.vue': component,
      'src/client.ts': `import { createSSRApp } from 'vue'\nimport App from './App.vue'\ncreateSSRApp(App).mount('body')`,
      'src/server.ts': `import { createSSRApp } from 'vue'\nimport { renderToString } from 'vue/server-renderer'\nimport App from './App.vue'\nexport const html = () => renderToString(createSSRApp(App))`,
      'src/hero.jpg': hero,
      'src/small.jpg': small,
      'public/pub.jpg': hero,
    },
    options,
    [vue()],
  )
  const alias = { '@': path.join(site.root, 'src') }
  const client = await site.build({
    resolve: { alias },
    build: { rolldownOptions: { input: 'src/client.ts' } },
  })
  const server = await site.build({ resolve: { alias }, build: { ssr: 'src/server.ts', outDir: 'server' } })
  const entry = server.files.find((file) => /^server\.m?js$/.test(file))!
  const { html } = (await import(pathToFileURL(path.join(server.dir, entry)).href)) as {
    html(): Promise<string>
  }
  const markup = await html()
  return { html: markup, site, client, tags: await checkMarkup(markup, client.dir) }
}

const all = ['image/avif', 'image/webp', undefined]

it.each([
  ['/', '/'],
  ['/sub/', '/sub/'],
  // Vite does not support relative URLs in a server build.
  ['./', '/'],
])('the recipe for components that only run on the server works with base "%s"', async (base, expected) => {
  const site = await fixture(
    {
      'src/client.js': 'console.log(1)',
      'src/App.vue': '<template><img src="./hero.jpg" alt=""></template>',
      'src/server.js': `import { createSSRApp } from 'vue'\nimport { renderToString } from 'vue/server-renderer'\nimport App from './App.vue'\nexport const html = () => renderToString(createSSRApp(App))`,
      'src/hero.jpg': hero,
    },
    {},
    [vue()],
  )
  const note = 'This server build does not write the image files.'
  const client = await site.build({ base, build: { rolldownOptions: { input: 'src/client.js' } } })
  await site.build({ base, build: { ssr: 'src/server.js', outDir: 'server' } })
  expect(site.messages.join('\n')).toContain(note)
  site.messages.length = 0
  const server = await site.build({
    base,
    build: { ssr: 'src/server.js', ssrEmitAssets: true, outDir: 'server' },
  })
  expect(site.messages.join('\n')).toContain('1 image -> 6 files')
  expect(site.messages.join('\n')).not.toContain(note)
  const entry = server.files.find((file) => /^server\.m?js$/.test(file))!
  const { html } = (await import(pathToFileURL(path.join(server.dir, entry)).href)) as {
    html(): Promise<string>
  }
  const markup = await html()
  expect(markup).toContain(`src="${expected}assets/`)
  await expect(checkMarkup(markup, client.dir, expected)).rejects.toThrow('ENOENT')
  await cp(path.join(server.dir, 'assets'), path.join(client.dir, 'assets'), { recursive: true })
  expect((await checkMarkup(markup, client.dir, expected)).map((tag) => tag.type)).toEqual(all)
})

it('the folder of the cache does not change the output', async () => {
  // Only then, Vue uses the code of a component for the id of its scoped styles.
  vi.stubEnv('NODE_ENV', 'production')
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">\n  <!-- a -->\n  <path d="M 0 0 L 9 9"/>\n</svg>`
  const files = {
    'src/client.js': `import { createApp } from 'vue'\nimport App from './App.vue'\ncreateApp(App).mount('body')`,
    'src/App.vue': `<script setup>import small from './small.jpg'</script>
      <template>
        <img src="./hero.jpg" alt=""><img :src="small" alt=""><img src="./my drawing, 100%25 ş.svg" alt="">
        <picture><source media="(min-width: 9px)" srcset="/pub.jpg"><img src="./hero.jpg" alt=""></picture>
      </template>
      <style scoped>img { background: url(./hero.jpg) }</style>`,
    'src/hero.jpg': hero,
    'src/small.jpg': small,
    'src/my drawing, 100% ş.svg': drawing,
    // Rolldown merges files with the same content.
    'public/pub.jpg': await jpeg(300, 200),
  }
  const build = async (cacheDir?: string) => {
    const site = await fixture(files, { svg: true, ...(cacheDir ? { cacheDir } : {}) }, [vue()])
    const { files: names, dir } = await site.build({
      build: { assetsInlineLimit: 0, rolldownOptions: { input: 'src/client.js' } },
    })
    const content: Record<string, string> = {}
    for (const name of names.toSorted()) {
      const file = path.join(dir, name)
      if ((await stat(file)).isFile()) content[name] = (await readFile(file)).toString('base64')
    }
    expect(site.messages.join('\n')).not.toMatch(/not found|warn/i)
    return content
  }
  const output = await build()
  const text = (type: string) =>
    Buffer.from(output[Object.keys(output).find((name) => name.endsWith(type))!]!, 'base64').toString()
  expect(text('.css')).toMatch(/data-v-[\da-f]{8}/)
  expect(text('.js')).toMatch(/assets\/hero-100w-[\w-]+\.avif/)
  expect(text('.svg')).not.toContain('<!--')
  for (const cacheDir of ['.cache/squeezekit', '../outside-cache']) {
    expect(await build(cacheDir)).toEqual(output)
  }
})

it('a second instance leaves the files of the first one alone', async () => {
  const site = await fixture(
    {
      'src/client.js': `import App from './App.vue'\nconsole.log(App)`,
      'src/App.vue': `<template><img src="./hero.jpg" alt=""><img src="./shots/s.jpg" alt=""></template>`,
      'src/hero.jpg': hero,
      'src/shots/s.jpg': small,
    },
    { exclude: '**/shots/**' },
    [vue()],
  )
  const output = await site.build({
    build: { rolldownOptions: { input: 'src/client.js' } },
    plugins: [squeezeImages({ include: 'src/shots/**', formats: ['webp', 'original'], widths: [50] })],
  })
  expect(site.messages.join('\n')).not.toContain('not found')
  const code = await output.read(/\.js$/)
  expect(code.match(/image\/avif/g)).toHaveLength(1)
  expect(code.match(/image\/webp/g)).toHaveLength(2)
  expect(code.match(/assets\/hero-/g)).toHaveLength(6)
  expect(code.match(/assets\/s-/g)).toHaveLength(2)
})

describe('images in Vue templates', () => {
  it.each(['./hero.jpg', '/pub.jpg', '@/hero.jpg'])('work with src="%s"', async (src) => {
    const { tags, html } = await render(`<template><p>ığ 🎉</p><img src="${src}" alt="ş"></template>`)
    expect(tags.map((tag) => tag.type)).toEqual(all)
    expect(tags[0]!.widths).toEqual([100, 200])
    expect(html).toContain('width="400" height="300"')
    expect(html.match(/<source [^>]*hidden/g)).toHaveLength(2)
  })

  it('work with images imported in <script setup lang="ts">', async () => {
    const { tags } = await render(
      `<script setup lang="ts">
      import hero from './hero.jpg'
      const n: number = 1
      </script>
      <template><img :src="hero" :alt="String(n)"></template>
      <style lang="scss">$a: 1px; img { margin: $a }</style>`,
    )
    expect(tags.map((tag) => tag.type)).toEqual(all)
  })

  it('extend an existing srcset', async () => {
    const { tags } = await render(
      `<template><img src="./hero.jpg" srcset="./small.jpg 200w, ./hero.jpg 400w" sizes="50vw"></template>`,
      { widths: [100] },
    )
    expect(tags.map((tag) => [tag.widths, tag.sizes])).toEqual(Array(3).fill([[100, 200, 400], '50vw']))
  })

  it('move v-for, v-if and key to the <picture>', async () => {
    const { html } = await render(
      `<script setup>const list = [1, 2]; const no = false</script>
      <template>
        <div><img v-for="n in list" :key="n" :id="'i' + n" src="./hero.jpg"></div>
        <img v-if="no" src="./hero.jpg"><b v-else>else</b>
      </template>`,
    )
    expect(html.match(/<picture><source/g)).toHaveLength(2)
    expect(html).toContain('id="i2"')
    expect(html).toContain('<b>else</b>')
  })

  it('extend an existing <picture>', async () => {
    const { tags, html } = await render(
      `<template><picture><source media="(min-width: 9px)" srcset="./hero.jpg"><img src="./small.jpg"></picture></template>`,
    )
    expect(tags.map((tag) => tag.type)).toEqual([...all, ...all])
    expect(html.match(/<picture/g)).toHaveLength(1)
  })

  it('work inside v-pre, where bindings are plain text', async () => {
    const { tags, html } = await render(`<template><div v-pre>{{ x }}<img src="./hero.jpg"></div></template>`)
    expect(tags.map((tag) => tag.type)).toEqual(all)
    expect(html).toContain('{{ x }}')
  })

  it.each([
    [
      'runtime values',
      `<script setup>const a = String('/pub.jpg')</script><template><img :src="a"></template>`,
    ],
    [
      'loop variables with the name of an import',
      `<script setup>import hero from './hero.jpg'</script><template><img v-for="hero in ['/pub.jpg']" :src="hero"></template>`,
    ],
  ])('leave %s alone', async (_, component) => {
    const { html } = await render(component)
    expect(html).not.toContain('image/avif')
  })
})
