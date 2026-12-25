import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte'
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
      'src/App.svelte': component,
      'src/client.ts': `import { hydrate } from 'svelte'\nimport App from './App.svelte'\nhydrate(App, { target: document.body })`,
      'src/server.ts': `import { render } from 'svelte/server'\nimport App from './App.svelte'\nexport const html = () => render(App).body`,
      'src/hero.jpg': hero,
      'src/small.jpg': small,
      'public/pub.jpg': hero,
    },
    options,
    [svelte({ configFile: false, preprocess: vitePreprocess() })],
  )
  const alias = { $lib: path.join(site.root, 'src') }
  const client = await site.build({
    resolve: { alias },
    build: { rolldownOptions: { input: 'src/client.ts' } },
  })
  const server = await site.build({ resolve: { alias }, build: { ssr: 'src/server.ts', outDir: 'server' } })
  const entry = server.files.find((file) => /^server\.m?js$/.test(file))!
  const { html } = (await import(pathToFileURL(path.join(server.dir, entry)).href)) as { html(): string }
  const markup = html()
  return { html: markup, site, client, tags: await checkMarkup(markup, client.dir) }
}

const all = ['image/avif', 'image/webp', undefined]

describe('images in Svelte markup', () => {
  it.each(['./hero.jpg', '/pub.jpg', '$lib/hero.jpg'])('work with src="%s"', async (src) => {
    const { tags, html } = await render(`<p>ığ 🎉</p><img src="${src}" alt="ş">`)
    expect(tags.map((tag) => tag.type)).toEqual(all)
    expect(tags[0]!.widths).toEqual([100, 200])
    expect(html).toContain('width="400" height="300"')
    expect(html.match(/<source [^>]*hidden/g)).toHaveLength(2)
  })

  it('work with imported images, TypeScript and SCSS', async () => {
    const { tags } = await render(
      `<script lang="ts">
        import hero from './hero.jpg'
        let n: number = $state(1)
      </script>
      <img src={hero} alt={String(n)}>
      <style lang="scss">$a: 1px; img { margin: $a; &:hover { margin: 0 } }</style>`,
    )
    expect(tags.map((tag) => tag.type)).toEqual(all)
  })

  it('extend an existing srcset', async () => {
    const { tags } = await render(
      `<img src="./hero.jpg" srcset="./small.jpg 200w, ./hero.jpg 400w" sizes="50vw" alt="">`,
      { widths: [100] },
    )
    expect(tags.map((tag) => [tag.widths, tag.sizes])).toEqual(Array(3).fill([[100, 200, 400], '50vw']))
  })

  it('work for backgrounds in component styles', async () => {
    const { client } = await render(`<p class="a">x</p><style>.a { background: url('./hero.jpg') }</style>`)
    expect(await client.read(/\.css$/)).toContain('image-set(')
  })

  it('work inside blocks and an existing <picture>', async () => {
    const { tags, html } = await render(
      `{#each [1, 2] as n (n)}<img id="i{n}" src="./hero.jpg" alt="">{/each}
      <picture><source media="(min-width: 9px)" srcset="./hero.jpg"><img src="./small.jpg" alt=""></picture>`,
    )
    expect(tags.map((tag) => tag.type)).toEqual([...all, ...all, ...all, ...all])
    expect(html).toContain('id="i2"')
  })

  it.each([
    ['runtime values', `<script>const a = String('/pub.jpg')</script><img src={a} alt="">`],
    [
      'block variables with the name of an import',
      `<script>import hero from './hero.jpg'</script>{#each ['/pub.jpg'] as hero}<img src={hero} alt="">{/each}`,
    ],
  ])('leave %s alone', async (_, component) => {
    const { html } = await render(component)
    expect(html).not.toContain('image/avif')
  })
})
