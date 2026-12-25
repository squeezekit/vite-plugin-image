import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { transformWithOxc } from 'vite'
import squeezeImages, { type ImageOptions } from '../src/index.ts'
import { fast, fixture, jpeg } from './helpers.ts'

let root: string
beforeEach(async () => {
  const code = 'import photo from \'./photo.jpg\'\nexport const App = () => <img src={photo} alt="" />'
  const site = await fixture({ 'package.json': '{}', 'app.jsx': code, 'photo.jpg': await jpeg(400, 300) })
  root = site.root
  vi.spyOn(process, 'cwd').mockReturnValue(root)
})
afterEach(() => vi.restoreAllMocks())

const options: ImageOptions = { ...fast, formats: 'auto', report: false }

/** Rollup does not read JSX by itself. */
const jsx = {
  name: 'jsx',
  async transform(code: string, id: string) {
    return id.endsWith('.jsx') ? { code: (await transformWithOxc(code, id)).code, map: null } : undefined
  },
}

const bundlers: [string, (plugin: ImageOptions, dir: string, extra?: object) => Promise<unknown>][] = [
  [
    'Rolldown',
    async (plugin, dir, extra) => {
      const bundle = await rolldown({
        input: path.join(root, 'app.jsx'),
        external: [/^react/],
        plugins: [squeezeImages(plugin), extra as never],
      })
      await bundle.write({ dir })
      await bundle.close()
    },
  ],
  [
    'Rollup',
    async (plugin, dir, extra) => {
      const input = path.join(root, 'app.jsx')
      const bundle = await rollup({
        input,
        external: [/^react/],
        plugins: [squeezeImages(plugin) as never, extra as never, jsx],
      })
      await bundle.write({ dir })
      await bundle.close()
    },
  ],
]

it.each(bundlers)('%s builds components without Vite', async (_, run) => {
  const dir = path.join(root, 'out')
  const mode = process.env['NODE_ENV']
  await run(options, dir)
  expect(process.env['NODE_ENV']).toBe(mode)
  const code = await readFile(path.join(dir, 'app.js'), 'utf8')
  const names = await readdir(path.join(dir, 'assets'))
  expect(names.map((name) => name.replace(/-[\w-]{8}\./, '.')).toSorted()).toEqual([
    'photo-100w.avif',
    'photo-100w.webp',
    'photo-200w.avif',
    'photo-200w.webp',
  ])
  for (const name of names) expect(code).toContain(`assets/${name}`)
  expect(code).toMatch(/new URL\(["']assets\/photo-100w[^"']+["'], import\.meta\.url\)/)
})

it.each(bundlers)('%s puts a single small file into the script', async (_, run) => {
  const dir = path.join(root, 'out')
  await run({ ...options, formats: ['webp'], widths: [100] }, dir)
  expect(await readFile(path.join(dir, 'app.js'), 'utf8')).toContain('data:image/webp;base64,')
  expect(await readdir(dir)).toEqual(['app.js'])
})

it.each(bundlers)('%s finds the files that Vue components refer to', async (_, run) => {
  const dir = path.join(root, 'out')
  await writeFile(path.join(root, 'App.vue'), '<template><img src="./photo.jpg" alt=""></template>')
  await writeFile(path.join(root, 'app.jsx'), "export { default } from './App.vue'")
  /** Compilers for Vue turn the URLs in a template into imports. */
  const compiler = {
    name: 'compiler',
    transform(code: string, id: string) {
      if (!id.endsWith('.vue')) return undefined
      const urls = [...new Set(code.match(/[^\s"]+\?no-inline/g))]
      const imports = urls.map((url, i) => `import a${i} from ${JSON.stringify(url)}`)
      const names = urls.map((_url, i) => `a${i}`)
      return { code: `${imports.join('\n')}\nexport default [${names.join()}]`, map: null, moduleType: 'js' }
    },
  }
  await run(options, dir, compiler)
  const code = await readFile(path.join(dir, 'app.js'), 'utf8')
  const names = await readdir(path.join(dir, 'assets'))
  expect(names).toHaveLength(4)
  for (const name of names) expect(code).toContain(`assets/${name}`)
})
