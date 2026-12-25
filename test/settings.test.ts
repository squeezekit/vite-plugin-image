import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { build, createBuilder, type InlineConfig, type Rolldown } from 'vite'
import squeezeImages, { type ImageOptions } from '../src/index.ts'
import { checkMarkup, fast, fixture, jpeg, type Fixture, type Output } from './helpers.ts'

let files: Record<string, string | Buffer>
beforeAll(async () => {
  const [hero, comp, bg, late, open] = await Promise.all(
    [400, 401, 402, 403, 404].map((width) => jpeg(width, 300)),
  )
  files = {
    'index.html':
      '<link rel="stylesheet" href="/page.css"><img src="/hero.jpg"><img src="/open.jpg">' +
      '<script type="module" src="/main.jsx"></script>',
    'page.css': '.page{background:url(./bg.jpg)}.open{background:url(/open.jpg)}',
    'main.jsx':
      "import photo from './comp.jpg'\nconsole.log(<img src={photo} alt=\"\" />)\nimport('./late.js').then(console.log)",
    'late.js': "import './late.css'\nexport default 1",
    'late.css': '.late{background:url("./late.jpg") no-repeat}',
    'hero.jpg': hero!,
    'comp.jpg': comp!,
    'bg.jpg': bg!,
    'late.jpg': late!,
    'public/open.jpg': open!,
  }
})

/** The formats that most users get. */
const auto: ImageOptions = { formats: 'auto' }
const external: InlineConfig = { build: { rolldownOptions: { external: [/^react/] } } }
const withReact = (config: InlineConfig): InlineConfig => ({
  ...config,
  build: {
    ...config.build,
    rolldownOptions: { ...external.build!.rolldownOptions, ...config.build?.rolldownOptions },
  },
})

async function site(
  config: InlineConfig,
  options: ImageOptions = auto,
): Promise<{ site: Fixture; output: Output; css: string; js: string; html: string }> {
  const project = await fixture(files, options)
  const output = await project.build(withReact(config))
  const all = async (pattern: RegExp): Promise<string> => {
    const names = output.files.filter((name) => pattern.test(name))
    return (await Promise.all(names.map((name) => readFile(path.join(output.dir, name), 'utf8')))).join('\n')
  }
  const [css, js, html] = await Promise.all([all(/\.css$/), all(/\.js$/), all(/\.html$/)])
  return { site: project, output, css, js, html }
}

const images = (output: Output): string[] =>
  output.files.filter((name) => /\.(?:avif|webp|jpg)$/.test(name)).map((name) => path.basename(name))
const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length

/** Every image that a stylesheet or script names has to be in the output. */
function checkNames(output: Output, text: string): void {
  const known = new Set(images(output))
  for (const [name] of text.matchAll(/[\w%-]+-[\w-]{8}\.(?:avif|webp|jpg)/g)) {
    expect(known, name).toContain(decodeURI(name))
  }
}

describe('build settings', () => {
  const cases: [name: string, config: InlineConfig][] = [
    ['base: "./"', { base: './' }],
    ['base: "/sub/"', { base: '/sub/' }],
    ['a base with a space', { base: '/a b/' }],
    ['a base on a CDN', { base: 'https://cdn.example.com/x/' }],
    ['assetsDir with folders', { build: { assetsDir: 'static/img' } }],
    ['no assetsDir', { build: { assetsDir: '' } }],
    ['assetsInlineLimit: 0', { build: { assetsInlineLimit: 0 } }],
    ['cssCodeSplit: false', { build: { cssCodeSplit: false } }],
    ['minify: false', { build: { minify: false } }],
    ['cssMinify: false', { build: { cssMinify: false } }],
    ['Lightning CSS as transformer', { css: { transformer: 'lightningcss' } }],
    ['sourcemap', { build: { sourcemap: true } }],
    ['manifest and ssrManifest', { build: { manifest: true, ssrManifest: true } }],
    ['chunkImportMap', { build: { chunkImportMap: true } }],
    [
      'names without a hash in other folders',
      {
        build: {
          rolldownOptions: {
            output: {
              assetFileNames: ({ names }) =>
                `${names[0]!.endsWith('css') ? 'css' : 'img/a'}/[name]-[hash][extname]`,
            },
          },
        },
      },
    ],
    [
      'renderBuiltUrl with a CDN',
      { experimental: { renderBuiltUrl: (name) => `https://cdn.example.com/a/${name}` } },
    ],
    ['renderBuiltUrl with a query', { experimental: { renderBuiltUrl: (name) => `/${name}?v=1` } }],
    ['renderBuiltUrl with relative URLs', { experimental: { renderBuiltUrl: () => ({ relative: true }) } }],
  ]

  it.each(cases)('%s', async (_, config) => {
    const { output, css, js, html } = await site(config)
    expect(count(html, /<source type="image\/avif"/g)).toBe(2)
    expect(count(css, /image-set\(/g)).toBe(3)
    expect(css + js).not.toContain('#sqk-')
    checkNames(output, css + js + html)
    if (config.base?.startsWith('/')) await checkMarkup(html, output.dir, config.base)
  })

  it('writes URLs in CSS the way renderBuiltUrl wants them', async () => {
    const hosts = new Set<string>()
    const { css } = await site({
      experimental: {
        renderBuiltUrl(name, { hostType }) {
          hosts.add(hostType)
          return `https://cdn.example.com/${hostType}/${name}?v=1`
        },
      },
    })
    expect(css).toMatch(
      /image-set\("?(?:url\("?)?https:\/\/cdn\.example\.com\/css\/assets\/bg-402w-[\w-]+\.avif\?v=1/,
    )
    expect(hosts).toContain('css')
  })

  it('lists the images in stylesheets that a page really loads in the manifests', async () => {
    const { output } = await site({ build: { manifest: true, ssrManifest: true } })
    const short = (names: string[]): string[] =>
      names
        .map((name) => path.basename(name).replace(/-[\w-]{8}(?=\.)/, ''))
        .filter((name) => /^(?:bg|late|open-404w)/.test(name) && !/\.(?:js|css)$/.test(name))
        .toSorted()
    const manifest = JSON.parse(await output.read('.vite/manifest.json')) as Record<
      string,
      { assets?: string[] }
    >
    const expected = ['bg-402w.avif', 'bg-402w.webp']
    expect(short(manifest['index.html']!.assets!)).toEqual(expect.arrayContaining(expected))
    expect(short(manifest['late.js']!.assets!)).toEqual(['late-403w.avif', 'late-403w.webp'])
    const preload = JSON.parse(await output.read('.vite/ssr-manifest.json')) as Record<string, string[]>
    expect(short(preload['late.css'] ?? preload['late.js']!)).toEqual(['late-403w.avif', 'late-403w.webp'])
    expect(short(manifest['index.html']!.assets!)).not.toContain('bg.jpg')
    // The file itself stays, because a server could still use it.
    expect(images(output).some((name) => /^bg-[\w-]{8}\.jpg$/.test(name))).toBe(true)
  })

  it('keeps an original in the manifest that a script uses too', async () => {
    const project = await fixture(
      { ...files, 'main.jsx': `import './page.css'\nimport url from './bg.jpg'\nconsole.log(url)` },
      auto,
    )
    const output = await project.build({ build: { manifest: true } })
    const manifest = JSON.parse(await output.read('.vite/manifest.json')) as Record<
      string,
      { assets?: string[] }
    >
    expect(manifest['index.html']!.assets!.join(' ')).toMatch(/bg-[\w-]{8}\.jpg/)
    expect(manifest['index.html']!.assets!.join(' ')).toContain('bg-402w')
  })

  describe('an original that a stylesheet uses in a place that stays as it is', () => {
    const background = '.a{background:url("./my bg.jpg")}'
    const border = '.b{border-image:url("./my bg.jpg") 1}'
    const listed = async (sheets: [string, string], config: InlineConfig = {}, query = '') => {
      const project = await fixture(
        {
          'index.html': '<script type="module" src="/main.js"></script>',
          'main.js': `import './a.css'\nimport * as b from './b.css${query}'\nconsole.log(b)`,
          'a.css': sheets[0],
          'b.css': sheets[1],
          'my bg.jpg': files['bg.jpg']!,
        },
        auto,
      )
      const output = await project.build({
        ...config,
        build: { manifest: true, ssrManifest: true, ...config.build },
      })
      const manifest = JSON.parse(await output.read('.vite/manifest.json')) as Record<
        string,
        { assets?: string[] }
      >
      const preload = JSON.parse(await output.read('.vite/ssr-manifest.json')) as Record<string, string[]>
      const short = (names: string[]): string[] =>
        images({ ...output, files: names })
          .map((name) => name.replace(/-[\w-]{8}(?=\.)/, ''))
          .toSorted()
      return [short(manifest['index.html']!.assets!), short(preload['main.js']!)]
    }
    const converted = ['my-bg-402w.avif', 'my-bg-402w.webp']
    const all = [...converted, 'my bg.jpg'].toSorted()

    it.each<[string, InlineConfig, string?]>([
      ['default settings', {}],
      ['cssCodeSplit: false', { build: { cssCodeSplit: false } }],
      ['base: "./"', { base: './' }],
      [
        'renderBuiltUrl',
        { experimental: { renderBuiltUrl: (name) => `https://cdn.example.com/${name}?v=1` } },
      ],
      ['iife', { build: { rolldownOptions: { output: { format: 'iife', codeSplitting: false } } } }],
      ['a stylesheet imported with ?url', {}, '?url'],
    ])('stays in the manifests with %s', async (_, config, query) => {
      expect(await listed([background, border], config, query)).toEqual([all, all])
      // Without that place, nothing uses the original any more.
      expect(await listed([background, '.b{color:red}'], config, query)).toEqual([converted, converted])
    })

    it('stays in the manifests with a URL that has a query', async () => {
      expect(await listed([background, '.b{background:url("./my bg.jpg?v=2")}'])).toEqual([all, all])
    })
  })

  it('write: false', async () => {
    const project = await fixture(files, auto)
    const result = (await build(
      withReact({
        root: project.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [squeezeImages({ ...fast, ...auto })],
        build: { write: false },
      }),
    )) as Rolldown.RolldownOutput
    expect(result.output.some(({ fileName }) => /bg-402w-.+\.avif$/.test(fileName))).toBe(true)
    await expect(stat(path.join(project.root, 'dist'))).rejects.toThrow('ENOENT')
  })

  it('several outputs', async () => {
    const project = await fixture(files, auto)
    const output = ['a', 'b'].map((name) => ({ dir: path.join(project.root, 'dist', name) }))
    const { files: names } = await project.build(withReact({ build: { rolldownOptions: { output } } }))
    const of = (folder: string): string[] =>
      names
        .filter((name) => name.startsWith(`${folder}/`) && /\.(?:avif|webp)$/.test(name))
        .map((name) => name.slice(2))
    expect(of('a').length).toBeGreaterThan(10)
    expect(of('b').toSorted()).toEqual(of('a').toSorted())
  })

  it('changes images in stylesheets that Vite writes into scripts', async () => {
    const { js, output } = await site({
      build: { rolldownOptions: { output: { format: 'iife', codeSplitting: false } } },
    })
    expect(count(js, /image-set\(/g)).toBe(3)
    expect(js).not.toContain('#sqk-')
    checkNames(output, js)
  })
})

describe('images that Vite puts into the page', () => {
  const inside = /data:image\/webp;base64,/g

  it.each<[string, InlineConfig]>([
    ['a number', { build: { assetsInlineLimit: 1e8 } }],
    ['a function', { build: { assetsInlineLimit: () => true } }],
  ])('become one small version when assetsInlineLimit is %s', async (_, config) => {
    const { output, html, css, js } = await site(config)
    expect([count(html, inside), count(css, inside), count(js, inside)]).toEqual([2, 3, 1])
    expect(html + css + js).not.toMatch(/srcset|image-set|image\/jpeg/i)
    expect(images(output)).toEqual(['open.jpg'])
  })

  it('are chosen by the path of the original', async () => {
    const seen: string[] = []
    const { html } = await site({
      build: {
        assetsInlineLimit(file) {
          seen.push(path.basename(file))
          return file.endsWith('hero.jpg')
        },
      },
    })
    expect(count(html, inside)).toBe(1)
    expect(count(html, /<source type="image\/avif"/g)).toBe(1)
    expect(seen.filter((name) => /-\d+w\./.test(name))).toEqual([])
  })

  it('are those that are small enough after encoding, when there is only one file', async () => {
    const options: ImageOptions = { formats: ['webp'], widths: [100] }
    const { html } = await site({}, options)
    expect(count(html, inside)).toBe(2)
    const { html: linked } = await site({ build: { assetsInlineLimit: 0 } }, options)
    expect(count(linked, inside)).toBe(0)
  })

  it('stay as they are in a stylesheet when nobody can tell which file they were', async () => {
    const { css } = await site({ build: { assetsInlineLimit: 1e8 } }, { ...auto, exclude: '**/other.jpg' })
    expect(count(css, /data:image\/jpeg/g)).toBe(2)
  })

  it('keep the files of a srcset, each in the best format', async () => {
    const project = await fixture(
      { ...files, 'index.html': '<img src="/hero.jpg" srcset="/hero.jpg 400w, /bg.jpg 402w" sizes="50vw">' },
      auto,
    )
    const output = await project.build({ build: { assetsInlineLimit: 1e8 } })
    const html = await output.read('index.html')
    expect(html).toMatch(/srcset="data:image\/webp;base64,[^ ]+ 400w, data:image\/webp;base64,[^ ]+ 402w"/)
    expect(images(output)).toEqual(['open.jpg'])
  })
})

describe('library mode', () => {
  it('puts images into the files of the library, like Vite does', async () => {
    const project = await fixture(
      { 'entry.jsx': `import './page.css'\n${String(files['main.jsx']).split('import(')[0]}`, ...files },
      auto,
    )
    const entry = path.join(project.root, 'entry.jsx')
    const output = await project.build(
      withReact({ build: { lib: { entry, formats: ['es'], fileName: 'lib' } } }),
    )
    expect(images(output)).toEqual(['open.jpg'])
    expect(await output.read('lib.js')).toContain('data:image/webp;base64,')
    const css = await output.read(/\.css$/)
    expect(css).toContain('data:image/webp;base64,')
    expect(css).not.toContain('data:image/jpeg')
  })
})

describe('target browsers', () => {
  it('are those of the client, also in a server build', async () => {
    const project = await fixture({ ...files, 'entry.jsx': files['main.jsx']! }, auto)
    const input = path.join(project.root, 'entry.jsx')
    const at = (name: string): string => path.join(project.root, 'dist', name)
    const builder = await createBuilder(
      withReact({
        root: project.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [squeezeImages({ ...fast, ...auto })],
        environments: {
          client: {
            build: {
              target: 'safari13',
              outDir: at('client'),
              rolldownOptions: { input, external: [/^react/] },
            },
          },
          ssr: { build: { target: 'node22', outDir: at('server'), rolldownOptions: { input } } },
        },
      }),
    )
    for (const environment of Object.values(builder.environments)) await builder.build(environment)
    const used = async (folder: string): Promise<string[]> => {
      const names = (await readdir(at(folder), { recursive: true })).filter((name) => name.endsWith('.js'))
      const code = (
        await Promise.all(names.map((name) => readFile(path.join(at(folder), name), 'utf8')))
      ).join('')
      return [...new Set([...code.matchAll(/comp-\d+w-[\w-]+\.\w+/g)].map(([name]) => name))].toSorted()
    }
    const client = await used('client')
    expect(client.map((name) => path.extname(name))).toContain('.jpg')
    expect(await used('server')).toEqual(client)
  })

  it.each([
    ['safari11', true],
    ['chrome61', false],
  ])('include %s in cssTarget, where plugin-legacy puts old browsers', async (cssTarget, needsJpeg) => {
    const { html, css } = await site({ build: { cssTarget } })
    expect(/<img [^>]*src="[^"]+\.jpg"/.test(html)).toBe(needsJpeg)
    expect(/\.jpg/.test(css)).toBe(needsJpeg)
    expect(html).toContain('type="image/avif"')
  })
})

it('builds again when an image changes in watch mode', async () => {
  const project = await fixture(
    { 'index.html': '<img src="./hero.jpg">', 'hero.jpg': files['hero.jpg']! },
    auto,
  )
  const watcher = (await build({
    root: project.root,
    configFile: false,
    logLevel: 'silent',
    plugins: [squeezeImages({ ...fast, ...auto })],
    build: { watch: {} },
  })) as Rolldown.RolldownWatcher
  const built = (): Promise<void> =>
    new Promise((resolve, reject) => {
      // A listener that is added during an event can still get that event.
      let started = false
      watcher.on('event', (event) => {
        if (event.code === 'START') started = true
        if (event.code === 'END' && started) resolve()
        if (event.code === 'ERROR') reject(event.error)
      })
    })
  try {
    await built()
    const again = built()
    await writeFile(path.join(project.root, 'hero.jpg'), files['late.jpg']!)
    await again
    const html = await readFile(path.join(project.root, 'dist/index.html'), 'utf8')
    expect(html).toContain('width="403"')
  } finally {
    await watcher.close()
  }
})
