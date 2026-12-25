import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp, { type Metadata } from 'sharp'
import { createServer } from 'vite'
import { describe, expect, it } from 'vite-plus/test'
import squeezeImages from '../src/index.ts'
import { fast, fixture, jpeg, photo, type Output } from './helpers.ts'

const svg = (color = '#1d5fc4'): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="${color}"/></svg>`
const png = (size: number): Promise<Buffer> => photo(size, size).png().toBuffer()
const page = (...links: string[]): string =>
  `<html>\n  <head>\n    ${links.join('\n    ')}\n  </head>\n  <body></body>\n</html>`

/** The images inside an ICO file. */
async function readIco(content: Buffer): Promise<{ size: number; image: Metadata }[]> {
  expect([content.readUInt16LE(0), content.readUInt16LE(2)]).toEqual([0, 1])
  return Promise.all(
    Array.from({ length: content.readUInt16LE(4) }, async (_, index) => {
      const entry = 6 + 16 * index
      const start = content.readUInt32LE(entry + 12)
      const data = content.subarray(start, start + content.readUInt32LE(entry + 8))
      return { size: content[entry]!, image: await sharp(data).metadata() }
    }),
  )
}

interface Link {
  rel: string
  href: string
  sizes: string | undefined
  type: string | undefined
}

/** Reads the icon links of a page, and checks that every file has the sizes its link promises. */
async function readLinks(output: Output, base = '/', name = 'index.html'): Promise<Link[]> {
  const html = await output.read(name)
  const links = [...html.matchAll(/<link\b[^>]*>/g)].map(([tag]) => {
    const value = (attribute: string) => new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)?.[1]
    return { rel: value('rel')!, href: value('href')!, sizes: value('sizes'), type: value('type') }
  })
  for (const { rel, href, sizes, type } of links) {
    if (!rel.includes('icon') || !sizes) continue
    const content = await readFile(path.join(output.dir, href.slice(base.length)))
    if (href.endsWith('.ico')) {
      const images = await readIco(content)
      expect(images.map(({ size }) => `${size}x${size}`).join(' ')).toBe(sizes)
      expect(images.map((entry) => entry.image.width)).toEqual(images.map(({ size }) => size))
      expect(images.every((entry) => entry.image.channels === 4 && !entry.image.isPalette)).toBe(true)
    } else {
      const { width, height, format } = await sharp(content).metadata()
      expect([`${width}x${height}`, `image/${format}`]).toEqual([sizes, type ?? 'image/png'])
    }
  }
  return links
}

const summary = (links: Link[]): string[] =>
  links.map(({ rel, href, sizes }) => `${rel} ${/\.\w+$/.exec(href)![0]} ${sizes ?? '-'}`)
const pixel = async (file: string, x: number, y: number): Promise<number[]> => [
  ...(await sharp(file).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer()),
]
const touchIcon = (output: Output): string =>
  path.join(
    output.dir,
    output.files.find((file) => file.includes('apple-touch-icon'))!,
  )

const FULL = [
  'icon .ico 16x16 32x32 48x48',
  'icon .png 192x192',
  'icon .svg -',
  'apple-touch-icon .png 180x180',
]

describe('from an SVG', () => {
  it('adds the icons for browsers, Android and iOS', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="./src/logo.svg">', '<title>a</title>'),
      'src/logo.svg': svg(),
    })
    const output = await site.build()
    expect(summary(await readLinks(output))).toEqual(FULL)
    expect(await output.read('index.html')).toMatch(
      /<head>\n {4}<link [^>]+>\n {4}<link [^>]+>\n {4}<link [^>]+>\n {4}<link [^>]+>\n {4}<title>/,
    )
    expect(site.messages.join('\n')).toMatch(/src\/logo\.svg -> 3 icons, [\d.]+ kB/)
  })

  it('also answers requests to /favicon.ico', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="/logo.svg">'),
      'public/logo.svg': svg(),
    })
    const { dir } = await site.build()
    expect((await readIco(await readFile(path.join(dir, 'favicon.ico')))).map(({ size }) => size)).toEqual([
      16, 32, 48,
    ])
  })

  it.each(['/sub/', './'])('works with base %s', async (base) => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="/logo.svg">'),
      'public/logo.svg': svg(),
    })
    const links = await readLinks(await site.build({ base }), base)
    expect(summary(links)).toEqual(FULL)
    expect(links.every(({ href }) => href.startsWith(base))).toBe(true)
  })

  it('is sharp at every size', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="./logo.svg">'),
      'logo.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h4v8H0z"/><path fill="#fff" d="M4 0h4v8H4z"/></svg>',
    })
    const { dir, files } = await site.build()
    const file = path.join(
      dir,
      files.find((name) => name.includes('icon-192'))!,
    )
    expect((await pixel(file, 95, 96)).slice(0, 3)).toEqual([0, 0, 0])
    expect((await pixel(file, 96, 96)).slice(0, 3)).toEqual([255, 255, 255])
  })
})

describe('from a PNG or JPEG', () => {
  it('replaces a large file', async () => {
    const site = await fixture({
      'index.html': page('<link rel="shortcut icon" type="image/x-icon" href="./logo.png" />'),
      'logo.png': await png(600),
    })
    const output = await site.build()
    expect(summary(await readLinks(output))).toEqual([
      'icon .ico 16x16 32x32 48x48',
      'shortcut icon .png 192x192',
      'apple-touch-icon .png 180x180',
    ])
    expect(output.files.some((file) => file.includes('logo'))).toBe(false)
  })

  it('never upscales, and keeps a file that is small enough', async () => {
    const site = await fixture(
      { 'index.html': page('<link rel="icon" href="./logo.png">'), 'logo.png': await png(64) },
      { report: 'verbose' },
    )
    expect(summary(await readLinks(await site.build()))).toEqual([
      'icon .ico 16x16 32x32 48x48',
      'icon .png -',
    ])
    expect(site.messages.join('\n')).toContain('apple-touch-icon: the icon is smaller than 180px')
  })

  it('keeps the shape of an image that is not square', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="./logo.jpg">'),
      'logo.jpg': await jpeg(800, 400),
    })
    const output = await site.build()
    await readLinks(output)
    const file = path.join(
      output.dir,
      output.files.find((name) => name.includes('icon-192'))!,
    )
    expect((await pixel(file, 96, 5)).at(-1)).toBe(0)
    expect((await pixel(file, 96, 96)).at(-1)).toBe(255)
  })
})

describe('icons on home screens', () => {
  const build = async (source: string | Buffer, favicon = {}): Promise<string> => {
    const name = typeof source === 'string' ? 'logo.svg' : 'logo.png'
    const site = await fixture(
      { 'index.html': page(`<link rel="icon" href="./${name}">`), [name]: source },
      { favicon },
    )
    const file = touchIcon(await site.build())
    expect((await sharp(file).metadata()).hasAlpha).toBe(false)
    return file
  }

  it('have a background and space around a transparent icon', async () => {
    const file = await build(svg())
    expect(await pixel(file, 90, 10)).toEqual([255, 255, 255])
    expect(await pixel(file, 90, 26)).toEqual([0x1d, 0x5f, 0xc4])
  })

  it('use the options', async () => {
    const file = await build(svg(), { background: '#ff0000', padding: 0 })
    expect(await pixel(file, 1, 1)).toEqual([255, 0, 0])
    expect(await pixel(file, 90, 3)).toEqual([0x1d, 0x5f, 0xc4])
  })

  it('stay as they are when they fill the square', async () => {
    const solid = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#00ff00' } })
      .png()
      .toBuffer()
    expect(await pixel(await build(solid), 0, 0)).toEqual([0, 255, 0])
  })
})

describe('icons that already exist', () => {
  it('are kept, and only missing ones are added', async () => {
    const site = await fixture({
      'index.html': page(
        '<link rel="icon" href="/favicon.ico" sizes="32x32">',
        '<link rel="icon" href="./logo.svg" type="image/svg+xml">',
        '<link rel="apple-touch-icon" href="/touch.png">',
      ),
      'logo.svg': svg(),
      'public/favicon.ico': 'mine',
      'public/touch.png': await sharp(await png(180))
        .png({ palette: true, colours: 4 })
        .toBuffer(),
    })
    const output = await site.build()
    const html = await output.read('index.html')
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32">')
    expect(html).toContain('<link rel="apple-touch-icon" href="/touch.png">')
    expect(html.match(/<link/g)).toHaveLength(4)
    expect(html).toContain('sizes="192x192"')
    expect(await output.read('favicon.ico')).toBe('mine')
  })

  it('in public/ without a link are respected', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" href="./logo.svg">'),
      'logo.svg': svg(),
      'public/favicon.ico': 'mine',
      'public/apple-touch-icon.png': await png(180),
    })
    const output = await site.build()
    expect(summary(await readLinks(output))).toEqual(['icon .png 192x192', 'icon .svg -'])
    expect(await output.read('favicon.ico')).toBe('mine')
  })

  it('lose pixels they do not need', async () => {
    const large = await png(500)
    const site = await fixture({
      'index.html': page(
        '<link rel="icon" sizes="96x96" href="./a.png">',
        '<link rel="apple-touch-icon" href="./b.png">',
      ),
      'a.png': large,
      'b.png': large,
    })
    expect(summary(await readLinks(await site.build()))).toEqual([
      'icon .ico 16x16 32x32 48x48',
      'icon .png 192x192',
      'icon .png 96x96',
      'apple-touch-icon .png 180x180',
    ])
  })

  it('are converted when iOS cannot read them', async () => {
    const site = await fixture({
      'index.html': page(
        '<link rel="icon" href="./logo.svg">',
        '<link rel="apple-touch-icon" href="./logo.svg">',
      ),
      'logo.svg': svg(),
    })
    expect(summary(await readLinks(await site.build()))).toEqual(FULL)
  })
})

describe('web app manifests', () => {
  const links = ['<link rel="icon" href="/logo.svg">', '<link rel="manifest" href="/app/site.webmanifest">']

  it('get icons when they have none', async () => {
    const site = await fixture({
      'index.html': page(...links),
      'public/logo.svg': svg(),
      'public/app/site.webmanifest': '{ "name": "A", "start_url": "/" }',
    })
    const output = await site.build({ base: '/sub/' })
    const manifest = JSON.parse(await output.read('app/site.webmanifest'))
    expect(manifest).toMatchObject({ name: 'A', start_url: '/' })
    expect(
      manifest.icons.map(({ sizes, purpose }: Record<string, string>) => [sizes, purpose ?? 'any']),
    ).toEqual([
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ])
    for (const { src, sizes, type } of manifest.icons) {
      const { width, height, format } = await sharp(path.join(output.dir, 'app', src)).metadata()
      expect([`${width}x${height}`, `image/${format}`]).toEqual([sizes, type])
    }
  })

  it('stay as they are when they have icons', async () => {
    const text = '{ "icons": [{ "src": "/mine.png", "sizes": "192x192" }] }'
    const site = await fixture({
      'index.html': page(...links),
      'public/logo.svg': svg(),
      'public/app/site.webmanifest': text,
    })
    expect(await (await site.build()).read('app/site.webmanifest')).toBe(text)
  })

  it('outside of public/ are left to Vite', async () => {
    const site = await fixture({
      'index.html': page(
        '<link rel="icon" href="./logo.svg">',
        '<link rel="manifest" href="./site.webmanifest">',
      ),
      'logo.svg': svg(),
      'site.webmanifest': '{ "name": "A" }',
    })
    const output = await site.build({ publicDir: false })
    expect(output.files.filter((file) => file.endsWith('.webmanifest'))).toHaveLength(1)
    expect(await output.read(/\.webmanifest$/)).toBe('{ "name": "A" }')
  })

  it('that are not valid stop the build', async () => {
    const site = await fixture({
      'index.html': page(...links),
      'public/logo.svg': svg(),
      'public/app/site.webmanifest': '{ name: }',
    })
    await expect(site.build()).rejects.toThrow('public/app/site.webmanifest:1')
  })
})

describe('pages stay as they are', () => {
  it.each([
    ['without an icon', '<meta name="a">', ''],
    ['with an empty icon', '<link rel="icon" href="data:,">', 'data URI'],
    ['with a remote icon', '<link rel="icon" href="https://example.com/a.svg">', 'remote URL'],
    ['with only an ICO file', '<link rel="icon" href="/a.ico">', 'an ICO file is too small'],
    [
      'with icons for light and dark mode',
      '<link rel="icon" media="(prefers-color-scheme: dark)" href="/a.svg">',
      'icons with a media attribute',
    ],
  ])('%s', async (_, link, reason) => {
    const site = await fixture(
      { 'index.html': page(link), 'public/a.ico': 'x', 'public/a.svg': svg() },
      { report: 'verbose' },
    )
    const output = await site.build()
    expect(await output.read('index.html')).toContain(`<head>\n    ${link}\n  </head>`)
    expect(output.files).not.toContain('favicon.ico')
    expect(site.messages.join('\n')).toContain(reason)
  })

  it('with data-srcset-ignore, which is removed', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" data-srcset-ignore href="/a.svg">'),
      'public/a.svg': svg(),
    })
    const html = await (await site.build()).read('index.html')
    expect(html).toContain('<head>\n    <link rel="icon" href="/a.svg">\n  </head>')
  })

  it.each([{ favicon: false }, { exclude: '**/a.svg' }])('with the options %j', async (options) => {
    const site = await fixture(
      { 'index.html': page('<link rel="icon" href="/a.svg">'), 'public/a.svg': svg() },
      options,
    )
    const output = await site.build()
    expect((await output.read('index.html')).match(/<link/g)).toHaveLength(1)
    expect(output.files).not.toContain('favicon.ico')
  })

  it('in dev', async () => {
    const html = page('<link rel="icon" href="/a.svg">')
    const { root } = await fixture({ 'index.html': html, 'public/a.svg': svg() })
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: path.join(root, 'node_modules/.vite'),
      server: { middlewareMode: true, ws: false },
      plugins: [squeezeImages(fast)],
    })
    const result = await server.transformIndexHtml('/index.html', html)
    await server.close()
    expect(result.match(/rel="[^"]*icon"/g)).toHaveLength(1)
    expect(existsSync(path.join(root, 'node_modules/.cache/squeezekit'))).toBe(false)
  })
})

describe('errors', () => {
  it('name the file and the line', async () => {
    const files = { 'index.html': page('<link rel="icon" href="/a.svg">'), 'public/a.svg': '<svg' }
    await expect((await fixture(files)).build()).rejects.toThrow(/index\.html:3 /)
    const lenient = await fixture(files, { onError: 'warn' })
    expect((await (await lenient.build()).read('index.html')).match(/<link/g)).toHaveLength(1)
    expect(lenient.messages.join('\n')).toMatch(/index\.html:3 /)
  })

  it('explain which attributes work', async () => {
    const site = await fixture({
      'index.html': page('<link rel="icon" data-srcset-widths="1" href="/a.svg">'),
      'public/a.svg': svg(),
    })
    await expect(site.build()).rejects.toThrow('"data-srcset-widths" does not work on <link>')
  })
})

it('creates one set of icons when the plugin is used twice', async () => {
  const site = await fixture(
    { 'index.html': page('<link rel="icon" href="./logo.svg">'), 'logo.svg': svg() },
    {},
    [squeezeImages(fast)],
  )
  expect(summary(await readLinks(await site.build()))).toEqual(FULL)
})

it('uses the icon of the home page for /favicon.ico', async () => {
  const site = await fixture({
    'about/index.html': page('<link rel="icon" href="/a.svg">'),
    'index.html': page('<link rel="icon" href="/b.svg">'),
    'public/a.svg': svg('#ff0000'),
    'public/b.svg': svg('#0000ff'),
  })
  const output = await site.build({
    build: {
      rolldownOptions: {
        input: [path.join(site.root, 'about/index.html'), path.join(site.root, 'index.html')],
      },
    },
  })
  const [home, about] = [await readLinks(output), await readLinks(output, '/', 'about/index.html')]
  expect(home[0]!.href).not.toBe(about[0]!.href)
  const read = (name: string): Promise<Buffer> => readFile(path.join(output.dir, name))
  expect((await read('favicon.ico')).equals(await read(home[0]!.href))).toBe(true)
})

it('uses the sizes from the options', async () => {
  const site = await fixture(
    { 'index.html': page('<link rel="icon" href="./logo.svg">'), 'logo.svg': svg() },
    { favicon: { sizes: [32, 96, 256] } },
  )
  expect(summary(await readLinks(await site.build()))).toEqual([
    'icon .ico 32x32',
    'icon .png 96x96',
    'icon .png 256x256',
    'icon .svg -',
    'apple-touch-icon .png 180x180',
  ])
})
