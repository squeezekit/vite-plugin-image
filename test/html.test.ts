import { readdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { ImageOptions } from '../src/index.ts'
import { checkMarkup, fixture, jpeg, photo } from './helpers.ts'

let large: Buffer
let small: Buffer
beforeAll(async () => {
  ;[large, small] = await Promise.all([jpeg(400, 300), jpeg(200, 150)])
})

const page = (body: string) =>
  `<!doctype html>\n<html><head><title>Türkçe ığüş 🎉</title></head><body>${body}</body></html>\n`

async function render(
  body: string,
  options: ImageOptions = {},
  files: Record<string, Buffer> = {},
  base = '/',
) {
  const site = await fixture(
    { 'index.html': page(body), 'src/hero.jpg': large, 'src/small.jpg': small, ...files },
    options,
  )
  const output = await site.build({ base })
  const html = await output.read('index.html')
  const inner = /<body>([\s\S]*)<\/body>/.exec(html)![1]!
  return { html: inner, site, output, tags: await checkMarkup(inner, output.dir, base) }
}

describe('plain images', () => {
  it('become a <picture> with every format and width', async () => {
    const { html, tags, output } = await render(
      '<p>ğ</p><img class="a" src="./src/hero.jpg" alt="Kahraman ı">',
    )
    const sizes = '(max-width: 400px) 100vw, 400px'
    expect(tags).toEqual([
      { type: 'image/avif', widths: [100, 200], sizes, media: undefined },
      { type: 'image/webp', widths: [100, 200], sizes, media: undefined },
      { type: undefined, widths: [100, 200], sizes, media: undefined },
    ])
    expect(html).toMatch(
      /^<p>ğ<\/p><picture><source .*<img width="400" height="300" class="a" src="[^"]+" .* alt="Kahraman ı"><\/picture>$/,
    )
    expect(output.files.some((file) => /hero-200w-[\w-]+\.avif$/.test(file))).toBe(true)
  })

  it('work for files in public/ and root-relative paths', async () => {
    const { tags } = await render(
      '<img src="/pub.jpg"><img src="/src/hero.jpg">',
      {},
      { 'public/pub.jpg': large },
    )
    expect(tags.map((tag) => tag.type)).toEqual([
      'image/avif',
      'image/webp',
      undefined,
      'image/avif',
      'image/webp',
      undefined,
    ])
  })

  it.each(['/alt/', './'])('respect base %s', async (base) => {
    const { html, tags } = await render('<img src="./src/hero.jpg">', {}, {}, base)
    expect(tags).toHaveLength(3)
    expect(html).toContain(`src="${base}assets/hero-200w-`)
  })

  it('include the original width when it is below the largest one', async () => {
    const { tags } = await render('<img src="./src/hero.jpg">', { widths: [100, 300, 800] })
    expect(tags[0]!.widths).toEqual([100, 300, 400])
  })

  it('get no srcset when there is only one width', async () => {
    const { html } = await render('<img src="./src/small.jpg">', { widths: [800] })
    expect(html).not.toContain('sizes=')
    expect(html).toMatch(/<source type="image\/avif" srcset="[^" ]+" hidden>/)
    expect(html).toMatch(/<img width="200" height="150" src="[^"]+">/)
  })

  it('handle names with spaces, commas and non-ASCII characters', async () => {
    const name = 'src/kapı görseli, (1).jpg'
    const { tags } = await render(`<img src="./${name}">`, {}, { [name]: large })
    expect(tags[0]!.widths).toEqual([100, 200])
  })

  it('keep the format when the source is PNG with transparency', async () => {
    const png = await photo(300, 200).ensureAlpha(0.5).png().toBuffer()
    const { html } = await render('<img src="./src/a.png">', {}, { 'src/a.png': png })
    expect(html).toMatch(/<img [^>]*src="[^"]+\.png"/)
  })

  it('apply the EXIF orientation', async () => {
    const turned = await photo(400, 300).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const { html, output } = await render('<img src="./src/t.jpg">', {}, { 'src/t.jpg': turned })
    expect(html).toContain('width="300" height="400"')
    const file = output.files.find((name) => name.endsWith('.avif') && name.includes('200w'))!
    const meta = await sharp(path.join(output.dir, file)).metadata()
    expect(meta.height).toBeGreaterThan(meta.width)
  })
})

describe('sizes and dimensions', () => {
  it('derives sizes from the width attribute', async () => {
    const { tags } = await render('<img src="./src/hero.jpg" width="150" loading="lazy">')
    expect(tags[0]!.sizes).toBe('auto, (max-width: 150px) 100vw, 150px')
  })

  it('completes a single dimension', async () => {
    const { html } = await render(
      '<img src="./src/hero.jpg" width="200"><img src="./src/hero.jpg" height="150">',
    )
    expect(html).toContain('<img height="150" src=')
    expect(html).toContain('<img width="200" src=')
  })

  it('keeps sizes from the author', async () => {
    const { tags } = await render('<img src="./src/hero.jpg" sizes="50vw">', { sizes: '10vw' })
    expect(tags.map((tag) => tag.sizes)).toEqual(['50vw', '50vw', '50vw'])
  })

  it('uses the sizes option', async () => {
    const { tags } = await render('<img src="./src/hero.jpg">', { sizes: '10vw' })
    expect(tags.map((tag) => tag.sizes)).toEqual(['10vw', '10vw', '10vw'])
  })

  it.each([
    ['the option is off', '', { dimensions: false }],
    ['an inline style sets the size', ' style="width: 100%"', {}],
  ])('adds no dimensions when %s', async (_, attributes, options) => {
    const { html } = await render(`<img src="./src/hero.jpg"${attributes}>`, options)
    expect(html).not.toMatch(/ (?:width|height)="/)
  })
})

describe('existing srcsets', () => {
  const srcset = 'srcset="./src/small.jpg 200w, ./src/hero.jpg 400w" sizes="50vw"'

  it('get the missing formats and widths', async () => {
    const { tags, html } = await render(`<img src="./src/hero.jpg" ${srcset}>`, {
      widths: [100, 210, 300, 800],
    })
    // 210 is too close to the 200 that is already there, 800 would be upscaled.
    expect(tags.map((tag) => [tag.type, tag.widths, tag.sizes])).toEqual([
      ['image/avif', [100, 200, 300, 400], '50vw'],
      ['image/webp', [100, 200, 300, 400], '50vw'],
      [undefined, [100, 200, 300, 400], '50vw'],
    ])
    expect(html).not.toMatch(/ width="/)
  })

  it('keep their widths with "formats-only"', async () => {
    const { tags, html } = await render(`<img src="./src/hero.jpg" ${srcset}>`, { existing: 'formats-only' })
    expect(tags.map((tag) => tag.widths)).toEqual([
      [200, 400],
      [200, 400],
      [200, 400],
    ])
    expect(html).toMatch(/<img src="\/assets\/hero-[^"]+" srcset="\/assets\/small-/)
  })

  it('stay as they are with "skip"', async () => {
    const { tags } = await render(`<img src="./src/hero.jpg" ${srcset}>`, { existing: 'skip' })
    expect(tags).toHaveLength(1)
  })

  it('do not get a sizes attribute, because that would change the layout', async () => {
    const { tags } = await render('<img srcset="./src/small.jpg 200w, ./src/hero.jpg 400w">')
    expect(tags.map((tag) => tag.sizes)).toEqual([undefined, undefined, undefined])
  })

  it('get no extra widths when the images differ', async () => {
    const square = await jpeg(200, 200)
    const { tags } = await render(
      '<img srcset="./src/sq.jpg 200w, ./src/hero.jpg 400w">',
      {},
      { 'src/sq.jpg': square },
    )
    expect(tags.map((tag) => tag.widths)).toEqual([
      [200, 400],
      [200, 400],
      [200, 400],
    ])
  })

  it('keep density descriptors and include src as 1x', async () => {
    const { html, tags } = await render('<img src="./src/small.jpg" srcset="./src/hero.jpg 2x">')
    expect(tags.map((tag) => tag.widths)).toEqual([[200, 400], [200, 400], [400]])
    expect(html).toMatch(
      /<source type="image\/avif" srcset="\/assets\/small-200w-[^ ]+\.avif, \/assets\/hero-400w-[^ ]+\.avif 2x" hidden>/,
    )
    expect(html).toContain('width="200" height="150"')
  })
})

describe('existing <picture> elements', () => {
  it('get missing formats in order of preference', async () => {
    const webp = await photo(400, 300).webp().toBuffer()
    const { html, tags } = await render(
      '<picture><source type="image/webp" srcset="./src/h.webp"><img src="./src/hero.jpg"></picture>',
      { existing: 'formats-only' },
      { 'src/h.webp': webp },
    )
    expect(tags.map((tag) => tag.type)).toEqual(['image/avif', 'image/webp', undefined])
    expect(html.match(/<picture/g)).toHaveLength(1)
  })

  it('put a less preferred format behind the existing one', async () => {
    const avif = await photo(400, 300).avif({ effort: 0 }).toBuffer()
    const { tags } = await render(
      '<picture><source type="image/avif" srcset="./src/h.avif"><img src="./src/hero.jpg"></picture>',
      {},
      { 'src/h.avif': avif },
    )
    expect(tags.map((tag) => tag.type)).toEqual(['image/avif', 'image/webp', undefined])
  })

  it('keep art direction per media query', async () => {
    const { tags, html } = await render(
      `<picture>
        <source media="(min-width: 800px)" srcset="./src/hero.jpg">
        <img src="./src/small.jpg">
      </picture>`,
    )
    const media = '(min-width: 800px)'
    expect(tags.map((tag) => [tag.type, tag.media])).toEqual([
      ['image/avif', media],
      ['image/webp', media],
      [undefined, media],
      ['image/avif', undefined],
      ['image/webp', undefined],
      [undefined, undefined],
    ])
    expect(html).not.toMatch(/ width="/)
  })
})

describe('per-image attributes', () => {
  it('override the options and are removed', async () => {
    const { html, tags } = await render(
      '<img data-srcset-widths="150" data-srcset-formats="webp,original" src="./src/hero.jpg" data-srcset-quality="30">',
    )
    expect(tags.map((tag) => [tag.type, tag.widths])).toEqual([
      ['image/webp', [150]],
      [undefined, []],
    ])
    expect(html).not.toContain('data-srcset')
  })

  it('can leave an image alone', async () => {
    const { html } = await render('<img src="./src/hero.jpg" data-srcset-ignore alt="x">')
    expect(html).toMatch(/^<img src="\/assets\/hero-[\w-]+\.jpg" alt="x">$/)
  })

  it('report mistakes with file and line', async () => {
    const broken = render('\n\n<img src="./src/hero.jpg" data-srcset-width="1">')
    await expect(broken).rejects.toThrow(/index\.html:4 .*Unknown attribute "data-srcset-width"/)
  })
})

describe('images that are left alone', () => {
  it('are listed with a reason in the verbose report', async () => {
    const gif = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64')
    const frames = await photo(60, 60).webp().toBuffer()
    const animated = await sharp([frames, await sharp(frames).negate().toBuffer()], {
      join: { animated: true },
    })
      .webp()
      .toBuffer()
    // sharp cannot write an animated PNG. The `acTL` chunk after the header is what makes it one.
    const png = await photo(60, 60).png().toBuffer()
    const chunk = Buffer.alloc(20)
    chunk.writeUInt32BE(8)
    chunk.write('acTL', 4, 'latin1')
    const apng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])
    const { html, site } = await render(
      [
        '<img src="https://example.com/a.jpg">',
        '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',
        '<img src="./src/a.gif">',
        '<img src="./src/a.bmp">',
        '<img src="./src/tiny.jpg">',
        '<img src="./src/anim.webp">',
        '<img src="./src/anim.png">',
        '<img vite-ignore src="/ignored.jpg">',
        '<img src="./src/no-photos/x.jpg">',
      ].join('\n'),
      { report: 'verbose', exclude: '**/no-photos/**', minSize: 1000 },
      {
        'public/ignored.jpg': large,
        'src/a.gif': gif,
        'src/a.bmp': Buffer.from('BM'),
        'src/tiny.jpg': await jpeg(8, 8),
        'src/anim.webp': animated,
        'src/anim.png': apng,
        'src/no-photos/x.jpg': large,
      },
    )
    expect(html).not.toContain('<picture')
    const report = site.messages.join('\n')
    for (const reason of [
      'index.html:2 https://example.com/a.jpg: remote URL',
      'data URI',
      './src/a.gif: smaller than minSize',
      './src/a.bmp: not a PNG, JPEG, WebP, AVIF, GIF or SVG file',
      './src/tiny.jpg: smaller than minSize',
      './src/anim.webp: animated image',
      './src/anim.png: animated image',
      '/ignored.jpg: vite-ignore',
      './src/no-photos/x.jpg: excluded by include/exclude',
    ]) {
      expect(report).toContain(reason)
    }
  })

  it('include images inside <noscript> and <template> only when they are local', async () => {
    const { html } = await render(
      '<noscript><img src="https://t.co/p.gif"></noscript><noscript><img src="./src/hero.jpg"></noscript><template><img src="./src/hero.jpg"></template>',
    )
    expect(html).toMatch(/<template><picture>/)
    expect(html).toMatch(/<noscript><picture>/)
    expect(html).toContain('<noscript><img src="https://t.co/p.gif"></noscript>')
  })
})

describe('errors', () => {
  const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 1)])

  it('stop the build by default', async () => {
    const broken = render('<img src="./src/bad.jpg">', {}, { 'src/bad.jpg': corrupt })
    await expect(broken).rejects.toThrow(/index\.html:2 /)
  })

  it('are warnings with onError: "warn"', async () => {
    const { html, site } = await render(
      '<img src="./src/bad.jpg">',
      { onError: 'warn' },
      { 'src/bad.jpg': corrupt },
    )
    expect(html).toMatch(/^<img src="\/assets\/bad-/)
    expect(site.messages.join('\n')).toContain('index.html:2')
  })
})

describe('cache', () => {
  it('is reused by the next build', async () => {
    const { site, output } = await render('<img src="./src/hero.jpg">')
    expect(site.messages.join('\n')).toContain('1 image -> 6 files, ')
    expect(site.messages.join('\n')).not.toContain('server build')
    site.messages.length = 0
    const again = await site.build()
    expect(site.messages.join('\n')).toContain(', 0 encoded, 6 from cache')
    expect(again.files.sort()).toEqual(output.files.sort())
    const cache = await readdir(path.join(site.root, 'node_modules/.cache/squeezekit/image'))
    expect(cache).toHaveLength(6)
  })
})

it('hides new <source> elements, so that they take no place in grid and flex layouts', async () => {
  const { html } = await render(
    '<img src="./src/hero.jpg"><picture><source media="print" srcset="./src/hero.jpg"><img src="./src/small.jpg"></picture>',
  )
  const sources = html.match(/<source[^>]*>/g)!
  expect(sources).toHaveLength(7)
  // The seventh was written by the author.
  const own = sources.filter((source) => !source.endsWith(' hidden>'))
  expect(own).toEqual([expect.stringMatching(/^<source media="print" srcset="[^"]+\.jpg/)])
})

it('puts pictureAttributes on new <picture> elements', async () => {
  const { html } = await render('<img src="./src/hero.jpg">', {
    pictureAttributes: { class: 'x', style: 'display: contents' },
  })
  expect(html).toMatch(/^<picture class="x" style="display: contents">/)
})

it('creates no <picture> for a single format', async () => {
  const { html } = await render('<img src="./src/hero.jpg">', { formats: ['webp'] })
  expect(html).toMatch(
    /^<img [^>]*src="[^"]+\.webp" srcset="[^"]+\.webp 100w, [^"]+\.webp 200w" sizes="[^"]+">$/,
  )
})
