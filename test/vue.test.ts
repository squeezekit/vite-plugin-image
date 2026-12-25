import { cp } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { ImageOptions } from '../src/index.ts'
import { checkMarkup, fixture, jpeg } from './helpers.ts'

let hero: Buffer
let small: Buffer
beforeAll(async () => {
  ;[hero, small] = await Promise.all([jpeg(400, 300), jpeg(200, 150)])
})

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
