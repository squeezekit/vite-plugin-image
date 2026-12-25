import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import squeezeImages, { type ImageOptions } from '../src/index.ts'
import { declarations, markCss } from '../src/transforms/css.ts'
import { checkMarkup, fixture, jpeg } from './helpers.ts'

let hero: Buffer
beforeAll(async () => {
  hero = await jpeg(400, 300)
})

async function render(
  files: Record<string, string | Buffer>,
  options: ImageOptions = {},
  base = '/',
  build = {},
) {
  const site = await fixture(
    {
      'index.html': '<script type="module" src="/src/main.js"></script>',
      'src/main.js': `import './${Object.keys(files)[0]!.replace('src/', '')}'`,
      'src/hero.jpg': hero,
      'public/pub.jpg': hero,
      ...files,
    },
    options,
  )
  const output = await site.build({ base, build })
  const name = output.files.find((file) => file.endsWith('.css'))!
  const css = await output.read(name)
  // Every URL has to lead to a file with the promised format.
  for (const [, url, type] of css.matchAll(/url\("([^"]+)"\) type\("image\/(\w+)"\)/g)) {
    const file = url!.startsWith('.')
      ? path.join(output.dir, path.dirname(name), url!)
      : path.join(output.dir, url!.slice(base.length))
    const { format } = await sharp(await readFile(file)).metadata()
    expect((format as string) === 'heif' ? 'avif' : format).toBe(type)
  }
  return { css, name, output, site }
}

const sets = (css: string): number => css.match(/image-set\(/g)?.length ?? 0

describe('CSS backgrounds', () => {
  it('get an image-set() after a plain fallback', async () => {
    const { css } = await render({
      'src/a.css': '.a { color: red; background: #fff url(./hero.jpg) no-repeat center / cover }',
    })
    const url = String.raw`url\("\/assets\/hero-[\w-]+\.jpg"\)`
    expect(css).toMatch(
      new RegExp(
        String.raw`background:#fff ${url} [^;]*;background:#fff image-set\(url\("[^"]+\.avif"\) type\("image\/avif"\),url\("[^"]+\.webp"\) type\("image\/webp"\),${url} type\("image\/jpeg"\)\)`,
      ),
    )
    expect(css).not.toContain('#sqk')
  })

  it('work in imported CSS, SCSS partials and nested rules', async () => {
    const { css } = await render({
      'src/a.scss': `@use './part'; .s { &:hover { background-image: url('./hero.jpg') } }`,
      'src/_part.scss': '.p { background-image: url(./hero.jpg) }',
      'src/b.css': `@import './c.css';`,
      'src/c.css': '.c { background-image: url("./hero.jpg") }',
      'src/main.js': `import './a.scss'; import './b.css'`,
    })
    expect(css).toMatch(/\.p[^{]*\{background-image:url/)
    expect(css).toMatch(/\.s:hover[^{]*\{background-image:url/)
    expect(css).toMatch(/\.c[^{]*\{background-image:url/)
    expect(sets(css)).toBeGreaterThan(0)
  })

  it.each(['/', '/alt/', './'])('work for public files with base %s', async (base) => {
    const { css } = await render({ 'src/a.css': '.a{background-image:url(/pub.jpg)}' }, {}, base)
    expect(sets(css)).toBe(1)
  })

  it('work without minification and in a single CSS file', async () => {
    const build = { minify: false, cssMinify: false, cssCodeSplit: false }
    const { css } = await render({ 'src/a.css': '.a { background-image: url(./hero.jpg); }' }, {}, '/', build)
    expect(sets(css)).toBe(1)
  })

  it('handle several backgrounds', async () => {
    const { css } = await render({
      'src/a.css': '.a{background-image:linear-gradient(red,blue),url(./hero.jpg),url(/pub.jpg)}',
    })
    expect(sets(css)).toBe(2)
    expect(css).toContain('linear-gradient(')
  })

  it('work in CSS Modules', async () => {
    const { css } = await render({
      'src/a.module.css': '.a{background-image:url(./hero.jpg)}',
      'src/main.js': `import styles from './a.module.css'; console.log(styles.a)`,
    })
    expect(sets(css)).toBe(1)
  })

  it('work when the plugin is used twice with different settings', async () => {
    const site = await fixture(
      {
        'index.html':
          '<link rel="stylesheet" href="/src/a.css"><img src="./src/hero.jpg"><img src="./src/shots/s.jpg">' +
          '<img src="./src/shots/s.jpg" data-srcset-ignore><img src="./src/shots/s.jpg" data-srcset-widths="60,70">',
        'src/a.css': '.a{background-image:url(./hero.jpg)}.b{background-image:url(./shots/s.jpg)}',
        'src/hero.jpg': hero,
        'src/shots/s.jpg': await jpeg(300, 300),
      },
      { exclude: '**/shots/**' },
    )
    const output = await site.build({
      plugins: [squeezeImages({ include: 'src/shots/**', formats: ['webp', 'original'], widths: [50] })],
    })
    const css = await output.read(/\.css$/)
    expect(css).toMatch(/\.a\{[^}]*image-set\([^}]*\.avif/)
    expect(css).toMatch(/\.b\{background-image:url\([^;]*;background-image:image-set\(url\("[^"]*\.webp"\)/)
    expect(css).not.toContain('#sqk')
    const tags = await checkMarkup(await output.read('index.html'), output.dir)
    expect(tags.map((tag) => [tag.type, tag.widths.length])).toEqual([
      ['image/avif', 2],
      ['image/webp', 2],
      [undefined, 2],
      ['image/webp', 1],
      [undefined, 0],
      [undefined, 0],
      ['image/webp', 2],
      [undefined, 2],
    ])
    expect(await output.read('index.html')).not.toContain('data-srcset')
  })

  it('get a new file name when the encoder settings change', async () => {
    const files = { 'src/a.css': '.a{background-image:url(./hero.jpg)}' }
    const [first, second] = await Promise.all([
      render(files),
      render(files, { encode: { avif: { quality: 20 } } }),
    ])
    expect(first.name).not.toBe(second.name)
  })

  it.each([
    ['small images', '.a{background-image:url(./hero.jpg)}', { minSize: 1e9 }],
    ['excluded images', '.a{background-image:url(./hero.jpg)}', { exclude: '**/hero.jpg' }],
    ['other properties', '.a{border-image:url(./hero.jpg) 1}', {}],
    ['remote images', '.a{background-image:url(https://example.com/a.jpg)}', {}],
    ['everything when the option is off', '.a{background-image:url(./hero.jpg)}', { css: false }],
  ])('leave %s alone', async (_, css, options) => {
    const result = await render({ 'src/a.css': css }, options)
    expect(sets(result.css)).toBe(0)
    expect(result.css).not.toContain('#sqk')
    expect(result.output.files.filter((file) => file.endsWith('.avif'))).toEqual([])
  })
})

describe('declarations', () => {
  const list = (css: string) => [...declarations(css)].map(({ property, value }) => [property, value])

  it('ignores separators in strings, comments and url()', () => {
    expect(
      list(
        `/* a:b; */ .a::before{content:";}{";/* c:d */ background:url(data:image/png;base64,AA==) } b{x:y}`,
      ),
    ).toEqual([
      ['content', '";}{"'],
      ['background', 'url(data:image/png;base64,AA==)'],
      ['x', 'y'],
    ])
  })

  it('finds declarations in nested rules', () => {
    expect(list('@media (a:b){.a{c:d;&:hover{e:f}g:h}}')).toEqual([
      ['c', 'd'],
      ['e', 'f'],
      ['g', 'h'],
    ])
  })
})

it('marks nothing in declarations that already use image-set()', () => {
  const css = '.a{background-image:image-set(url("/a.jpg") 1x)}'
  expect(markCss(css, 'x', () => '')).toBe(css)
})
