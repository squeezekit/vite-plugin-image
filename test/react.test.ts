import path from 'node:path'
import { pathToFileURL } from 'node:url'
import react from '@vitejs/plugin-react'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { ImageOptions } from '../src/index.ts'
import { checkMarkup, fixture, jpeg, photo } from './helpers.ts'

let hero: Buffer
let small: Buffer
beforeAll(async () => {
  ;[hero, small] = await Promise.all([jpeg(400, 300), jpeg(200, 150)])
})

/** Builds a component for the browser and the server, and renders the server build. */
async function render(
  component: string,
  options: ImageOptions = {},
  extra: Record<string, string | Buffer> = {},
) {
  const site = await fixture(
    {
      'src/App.tsx': component,
      'src/client.tsx': `import { hydrateRoot } from 'react-dom/client'\nimport App from './App'\nhydrateRoot(document.body, <App />)`,
      'src/server.tsx': `import { renderToStaticMarkup } from 'react-dom/server'\nimport App from './App'\nexport const html = () => renderToStaticMarkup(<App />)`,
      'src/hero.jpg': hero,
      'src/small.jpg': small,
      'public/pub.jpg': hero,
      ...extra,
    },
    options,
    [react()],
  )
  const alias = { '@': path.join(site.root, 'src') }
  const client = await site.build({
    resolve: { alias },
    build: { rolldownOptions: { input: 'src/client.tsx' } },
  })
  const server = await site.build({ resolve: { alias }, build: { ssr: 'src/server.tsx', outDir: 'server' } })
  const entry = server.files.find((file) => /^server\.m?js$/.test(file))!
  const { html } = (await import(pathToFileURL(path.join(server.dir, entry)).href)) as { html(): string }
  const markup = html().replace(/<link rel="preload"[^>]*>/g, '')
  return {
    html: markup,
    site,
    client,
    server,
    tags: await checkMarkup(markup.replaceAll('srcSet', 'srcset'), client.dir),
  }
}

const all = ['image/avif', 'image/webp', undefined]

describe('images in JSX', () => {
  it('work with imported files', async () => {
    const { tags, html, server } = await render(`
      import hero from './hero.jpg'
      // Türkçe açıklama 🎉 shifts byte offsets
      const title: string = 'ığüş'
      export default function App() {
        return <main><h1>{title}</h1><img className="a" src={hero} alt={title as string} /></main>
      }`)
    expect(tags.map((tag) => tag.type)).toEqual(all)
    expect(tags[0]!.widths).toEqual([100, 200])
    expect(html).toMatch(
      /<h1>ığüş<\/h1><picture>.*<img width="400" height="300" class="a" .* alt="ığüş"\/><\/picture>/,
    )
    // React leaves out `hidden=""`, so this has to be written as a boolean.
    expect(html.match(/<source [^>]*hidden=""/g)).toHaveLength(2)
    // The server build only refers to files, it must not ship them again.
    expect(server.files.filter((file) => /\.(?:avif|webp)$/.test(file))).toEqual([])
  })

  it.each(['./hero.jpg', '/pub.jpg', '@/hero.jpg'])('work with src="%s"', async (src) => {
    const { tags } = await render(`export default () => <img src="${src}" alt="" />`)
    expect(tags.map((tag) => tag.type)).toEqual(all)
  })

  it('extend an existing srcSet', async () => {
    const { tags } = await render(
      `export default () => <img src="./hero.jpg" srcSet={'./small.jpg 200w, ./hero.jpg 400w'} sizes="50vw" alt="" />`,
      { widths: [100] },
    )
    expect(tags.map((tag) => [tag.widths, tag.sizes])).toEqual([
      [[100, 200, 400], '50vw'],
      [[100, 200, 400], '50vw'],
      [[100, 200, 400], '50vw'],
    ])
  })

  it('import the files of an existing srcSet that does not change', async () => {
    const { tags } = await render(
      `export default () => <img src="./hero.jpg" srcSet="./small.jpg 200w, ./hero.jpg 400w" alt="" />`,
      { existing: 'formats-only' },
    )
    expect(tags.map((tag) => tag.widths)).toEqual([
      [200, 400],
      [200, 400],
      [200, 400],
    ])
  })

  it('extend an existing <picture>', async () => {
    const webp = await photo(400, 300).webp().toBuffer()
    const { tags, html } = await render(
      `import hero from './hero.jpg'
      import webp from './hero.webp'
      export default () => (
        <picture>
          {/* comment */}
          <source type="image/webp" srcSet={webp} />
          <img src={hero} alt="" />
        </picture>
      )`,
      {},
      { 'src/hero.webp': webp },
    )
    expect(tags.map((tag) => tag.type)).toEqual(all)
    expect(html.match(/<picture/g)).toHaveLength(1)
  })

  it('move key to the <picture> and keep the rest on the <img>', async () => {
    const { html, site } = await render(`
      import hero from './hero.jpg'
      export default () => <ul>{[1, 2].map((n) => <img key={n} id={'i' + n} src={hero} alt="" />)}</ul>`)
    expect(html.match(/<picture><source/g)).toHaveLength(2)
    expect(html).toContain('id="i1"')
    expect(site.messages.join('\n')).not.toContain('key')
  })

  it('keep directives first', async () => {
    const { client } = await render(`'use client'\nexport default () => <img src="./hero.jpg" alt="" />`)
    expect(client.files.some((file) => file.endsWith('.avif'))).toBe(true)
  })

  it('support style in pictureAttributes', async () => {
    const { html } = await render(`export default () => <img src="./hero.jpg" alt="" />`, {
      pictureAttributes: { class: 'p', style: 'display: contents; --a: 1' },
    })
    expect(html).toContain('<picture class="p" style="display:contents;--a:1">')
  })
})

describe('images in JSX that are left alone', () => {
  it.each([
    [
      'values only known at runtime',
      `const a = Date.now() ? '/pub.jpg' : ''\nexport default () => <img src={a} alt="" />`,
    ],
    ['a spread after src', `const p = {}\nexport default () => <img src="/pub.jpg" {...p} alt="" />`],
    [
      'components',
      `const Img = (p: { src: string }) => <i title={p.src} />\nexport default () => <Img src="/pub.jpg" />`,
    ],
    [
      'a parameter with the name of an import',
      `import hero from './hero.jpg'\nconst I = ({ hero }: { hero: string }) => <img src={hero} alt="" />\nexport default () => <I hero={hero} />`,
    ],
    [
      'a <picture> with conditional children',
      `export default () => <picture>{Date.now() && <source srcSet="/pub.jpg" />}<img src="/pub.jpg" alt="" /></picture>`,
    ],
  ])('%s', async (_, code) => {
    const { html, client } = await render(code)
    expect(html).not.toContain('image/avif')
    expect(client.files.some((file) => file.endsWith('.avif'))).toBe(false)
  })

  it('keeps a spread before src, but adds no dimensions', async () => {
    const { html, tags } = await render(
      `const p = { width: 7 }\nexport default () => <img {...p} src="/pub.jpg" alt="" />`,
    )
    expect(tags).toHaveLength(3)
    expect(html).toContain('<img width="7" src=')
  })

  it('warns about relative files that do not exist', async () => {
    const site = await fixture(
      { 'src/a.tsx': `export const A = () => <img src="./nope.jpg" />\nconsole.log(A)` },
      {},
      [react()],
    )
    await site.build({ build: { rolldownOptions: { input: 'src/a.tsx' } } })
    expect(site.messages.join('\n')).toContain('src/a.tsx:1 Image not found: ./nope.jpg')
  })
})
