import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { createServer, type InlineConfig, type ViteDevServer } from 'vite'
import squeezeImages, { type ImageOptions } from '../src/index.ts'
import { fast, fixture, jpeg } from './helpers.ts'

const body = '<body><img src="./src/hero.jpg" alt=""></body>'

interface Site {
  server: ViteDevServer
  root: string
  url: string
  cache: string
  close(): Promise<void>
}

async function start(options: ImageOptions = {}, config: InlineConfig = {}): Promise<Site> {
  const { root } = await fixture({
    'index.html': body,
    'src/App.tsx': `export const App = () => <img key="a" src="./hero.jpg" srcSet="./hero.jpg 400w" alt="" />`,
    'src/App.vue': `<template><img v-if="true" src="./hero.jpg"></template>`,
    'src/App.svelte': `<img src="./hero.jpg" alt="">`,
    'src/a.css': '.a { background: url(./hero.jpg) }',
    'src/hero.jpg': await jpeg(400, 300),
  })
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    cacheDir: path.join(root, 'node_modules/.vite'),
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
    ...config,
    plugins: [
      react(),
      vue(),
      svelte({ configFile: false }),
      squeezeImages({ ...fast, ...options }),
      config.plugins,
    ],
  })
  const http: Server = createHttpServer(server.middlewares)
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  return {
    server,
    root,
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    cache: path.join(root, 'node_modules/.cache/squeezekit'),
    async close() {
      http.close()
      await server.close()
    },
  }
}

/** All image URLs in a page or a compiled component, as the browser would request them. */
const urls = (code: string, page: string): string[] =>
  [...code.matchAll(/[^\s"'`(,]*\/[\da-f]{16}\/[^\s"'`),]+/g)].map(([url]) => new URL(url, page).href)

describe('the dev server', () => {
  let site: Site
  beforeAll(async () => {
    site = await start()
  })
  afterAll(() => site.close())
  const load = async (url: string): Promise<string> => (await site.server.transformRequest(url))!.code

  it('lists the new files in HTML, but only encodes them when the browser asks', async () => {
    const html = await site.server.transformIndexHtml('/index.html', body)
    expect(html).toMatch(
      /<picture><source type="image\/avif" [^>]*><source type="image\/webp" [^>]*><img width="400" height="300" src="[^"]+hero-200w\.jpg/,
    )
    expect(existsSync(site.cache)).toBe(false)

    const url = urls(html, `${site.url}/`).find((name) => name.includes('100w.avif'))!
    const response = await fetch(url)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/avif')
    const { width, format } = await sharp(Buffer.from(await response.arrayBuffer())).metadata()
    expect([width, format]).toEqual([100, 'heif'])
    expect(existsSync(site.cache)).toBe(true)

    const etag = response.headers.get('etag')!
    const again = await fetch(url, { headers: { 'if-none-match': etag } })
    expect(again.status).toBe(304)
  })

  it.each(['App.tsx', 'App.vue', 'App.svelte'])('serves every file that %s refers to', async (name) => {
    const code = await load(`/src/${name}`)
    expect(code).toMatch(/picture/)
    const found = new Set(urls(code, `${site.url}/src/`))
    expect(found.size).toBeGreaterThan(3)
    for (const url of found) {
      const response = await fetch(url)
      expect([url, response.status]).toEqual([url, 200])
      const content = await response.text()
      // Scripts import the URL first, and then the browser requests that.
      if (!url.includes('import')) continue
      const target = urls(content, site.url)[0]!
      expect((await fetch(target)).headers.get('content-type')).toMatch(/^image\//)
    }
  })

  it('renders on the server', async () => {
    const { App } = await site.server.ssrLoadModule('/src/App.tsx')
    expect(JSON.stringify(App())).toMatch(/hero-\d+w\.avif/)
  })

  it('leaves CSS alone', async () => {
    expect(await load('/src/a.css')).not.toContain('image-set')
  })

  it('uses a changed image', async () => {
    const before = await load('/src/App.tsx')
    const file = path.join(site.root, 'src/hero.jpg')
    await writeFile(file, await jpeg(420, 300))
    site.server.watcher.emit('change', file)
    await expect.poll(() => load('/src/App.tsx')).not.toBe(before)
  })
})

it('dev works with a cache outside of the root and with a base', async () => {
  const site = await start({ cacheDir: '../outside-cache' }, { base: '/docs/' })
  try {
    const page = await site.server.transformIndexHtml('/index.html', body)
    const code = (await site.server.transformRequest('/src/App.svelte'))!.code
    for (const url of [...urls(page, `${site.url}/docs/`), ...urls(code, `${site.url}/docs/src/`)]) {
      expect([url, (await fetch(url)).status]).toEqual([url, 200])
    }
  } finally {
    await site.close()
  }
})

it('dev shows the files of the author with effort.dev: false', async () => {
  const site = await start({ effort: { dev: false } })
  try {
    const html = await site.server.transformIndexHtml('/index.html', body)
    expect(html).toContain('<picture><img width="400" height="300" src="./src/hero.jpg" alt=""></picture>')
    const { code } = (await site.server.transformRequest('/src/App.tsx'))!
    expect(code).toMatch(/import __image0_0 from "\/src\/hero\.jpg\?(?:import&)?no-inline/)
    expect(code).toMatch(/\("picture", \{/)
    expect(existsSync(site.cache)).toBe(false)
  } finally {
    await site.close()
  }
})

it('dev sends the original when an image cannot be encoded', async () => {
  const site = await start({ encode: { avif: { effort: 99 } } })
  try {
    const html = await site.server.transformIndexHtml('/index.html', body)
    const response = await fetch(urls(html, `${site.url}/`).find((name) => name.includes('.avif'))!)
    expect([response.status, response.headers.get('content-type')]).toEqual([200, 'image/jpeg'])
    const original = await readFile(path.join(site.root, 'src/hero.jpg'))
    expect(Buffer.from(await response.arrayBuffer()).equals(original)).toBe(true)
  } finally {
    await site.close()
  }
})

it('a second instance in dev leaves the files of the first one alone', async () => {
  const second = squeezeImages({ include: 'src/other/**', formats: ['webp'] })
  const site = await start({}, { plugins: [second] })
  try {
    const html = await site.server.transformIndexHtml('/index.html', body)
    expect(html.match(/<picture/g)).toHaveLength(1)
    expect(html.match(/<source/g)).toHaveLength(2)
  } finally {
    await site.close()
  }
})
