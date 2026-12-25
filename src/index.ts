import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { normalizePath, type Plugin, type ResolvedConfig, type Rolldown } from 'vite'
import { createContext, type Context } from './context.ts'
import { MIME, checkJxl, type Prepared, type SourceFormat } from './encoder.ts'
import { writeIcons } from './favicon.ts'
import { resolveOptions, type ImageOptions } from './options.ts'
import { defaultConfig, loadGenerated, resolveGenerated } from './standalone.ts'
import { SvgOptimizer } from './svg.ts'
import { markCss, shrinkInlined, transformCss, transformScript, type CssOutput } from './transforms/css.ts'
import { transformHtml } from './transforms/html.ts'
import { transformJsx } from './transforms/jsx.ts'
import { transformSvelte } from './transforms/svelte.ts'
import { transformVue } from './transforms/vue.ts'

export type {
  Effort,
  EffortOptions,
  EncodeOptions,
  FaviconOptions,
  ImageFormat,
  ImageOptions,
} from './options.ts'

const NAME = '@squeezekit/vite-plugin-squeeze-images'
const IMAGE_FILE = /\.(?:png|jpe?g|webp|avif|gif|svg)$/i

/** Loads a compiler from the user's project, so it matches the version they build with. */
async function loadCompiler<T extends { parse: unknown }>(root: string, name: string): Promise<T> {
  const file = createRequire(path.join(root, 'package.json')).resolve(name)
  const module = (await import(pathToFileURL(file).href)) as T & { default?: T }
  return typeof module.parse === 'function' ? module : module.default!
}

const textOf = (source: string | Uint8Array): string =>
  typeof source === 'string' ? source : Buffer.from(source).toString()

/** Looks for the name of an output file in a text, also in the form that it has in a URL. */
function mentions(text: string, fileName: string): boolean {
  const base = path.posix.basename(fileName)
  return text.includes(base) || text.includes(encodeURI(base))
}

/**
 * Tells Vite which images the stylesheets of a script use now. Its manifests are written
 * after this, and servers preload what they list.
 */
function updateMetadata(
  bundle: Rolldown.OutputBundle,
  replaced: Map<string, Set<string>>,
  cssCodeSplit: boolean,
): void {
  const sheets = Object.values(bundle).flatMap((file) =>
    file.type === 'asset' && file.fileName.endsWith('.css')
      ? { name: file.fileName, css: textOf(file.source) }
      : [],
  )
  for (const file of Object.values(bundle)) {
    if (file.type !== 'chunk' || !file.viteMetadata) continue
    const { importedAssets: assets, importedCss } = file.viteMetadata
    // Without `cssCodeSplit`, Vite does not say that a script needs the only stylesheet.
    // Stylesheets that a script imports with `?url` are assets.
    const own = sheets.filter(({ name }) => !cssCodeSplit || importedCss.has(name) || assets.has(name))
    const texts = [file.code, ...own.map(({ css }) => css)]
    for (const [name, names] of replaced) {
      if (!assets.has(name)) continue
      // The script can use the original as well, and so can CSS that stays as it is.
      if (!texts.some((text) => mentions(text, name))) assets.delete(name)
      for (const added of names) assets.add(added)
    }
  }
}

/** Removes images from the output that nothing refers to any more. */
function removeUnused(bundle: Rolldown.OutputBundle, names: Iterable<string>): void {
  const texts = Object.entries(bundle).flatMap(([fileName, file]) => {
    if (file.type === 'chunk') return file.code
    return /\.(?:css|html|json|webmanifest|svg|js)$/.test(fileName) ? textOf(file.source) : []
  })
  for (const name of names) {
    if (name in bundle && !texts.some((text) => mentions(text, name))) delete bundle[name]
  }
}

/** Encodes an image that the browser asks for in dev, and sends it. */
async function sendPrepared(
  { key, source, format, create }: Prepared,
  { report, config }: Context,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  for (const [name, value] of Object.entries(config.server.headers ?? {})) {
    if (value !== undefined) response.setHeader(name, value)
  }
  // The key is a fingerprint of the content, so the browser can keep the file until it changes.
  const tag = `"${key}"`
  response.setHeader('Cache-Control', 'no-cache')
  let type: SourceFormat = format
  let content: Buffer
  try {
    const cached = request.headers['if-none-match'] === tag
    const { file } = await create()
    response.setHeader('ETag', tag)
    if (cached) {
      response.writeHead(304).end()
      return
    }
    content = await readFile(file)
  } catch (error) {
    // The original is better than a missing image while somebody works on the page.
    report.warn(`${report.relative(source.file)} ${error instanceof Error ? error.message : String(error)}`)
    content = await readFile(source.file)
    type = source.format
  }
  response.setHeader('Content-Type', MIME[type])
  response.setHeader('Content-Length', content.length)
  response.end(request.method === 'HEAD' ? undefined : content)
}

/** Reports the images that a file uses, because it only refers to their new versions. */
const watching = (context: Context, watch: (file: string) => void): Context => ({
  ...context,
  plan(request) {
    for (const { file } of request.entries) watch(file)
    return context.plan(request)
  },
  svg:
    context.svg &&
    ((file) => {
      watch(file)
      return context.svg!(file)
    }),
})

/**
 * Turns images into responsive AVIF and WebP versions at build time. Works on
 * plain `<img>` tags, on a `srcset` or `<picture>` you already wrote, and on CSS
 * backgrounds. Also creates all icons a site needs from its `<link rel="icon">`.
 *
 * @example
 * import { defineConfig } from 'vite'
 * import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'
 *
 * export default defineConfig({
 *   plugins: [squeezeImages()],
 * })
 */
export function squeezeImages(options: ImageOptions = {}): Plugin[] {
  const resolved = resolveOptions(options)
  if (resolved.disabled) return []

  let context: Context
  /** Images in HTML files, so that `vite build --watch` notices when they change. */
  const inHtml = new Set<string>()
  const compilers = new Map<string, Promise<unknown>>()
  const compiler = <T extends { parse: unknown }>(name: string): Promise<T> => {
    let loading = compilers.get(name) as Promise<T> | undefined
    if (!loading) {
      loading = loadCompiler<T>(context.config.root, name)
      compilers.set(name, loading)
    }
    return loading
  }

  /** True when Rolldown or Rollup runs the plugin without Vite. */
  let standalone = false
  const start = async (config: ResolvedConfig, last: boolean): Promise<void> => {
    const svgo = resolved.svg ? await SvgOptimizer.load(config.root) : undefined
    context = createContext(resolved, config, last, svgo)
    const { markup: inMarkup, css: inCss } = context.formats
    if ([...inMarkup.formats, ...inCss.formats].includes('jxl')) checkJxl()
  }

  const markup: Plugin = {
    name: `${NAME}:markup`,
    enforce: 'pre',
    async configResolved(config) {
      const instances = config.plugins.filter((plugin) => plugin.name === markup.name)
      await start(config, instances.at(-1) === markup)
    },
    async buildStart() {
      if (context as Context | undefined) return
      standalone = true
      await start(await defaultConfig(), true)
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? ''
        // With `?import`, a script asks for the URL of an image and not for the image.
        const prepared = /[?&]import\b/.test(url) ? undefined : context.encoder.find(url)
        if (!prepared || !/^(?:GET|HEAD)$/.test(request.method ?? '')) return next()
        sendPrepared(prepared, context, request, response).catch(next)
      })
    },
    resolveId: {
      order: 'pre',
      filter: { id: /\.(?:avif|webp|jpe?g|png|jxl|gif|svg)(?:\?(?:no-)?inline)?$/i },
      handler(id, importer) {
        const cached = context.encoder.locate(id)
        if (cached) return normalizePath(cached) + (/\?.*$/.exec(id)?.[0] ?? '')
        if (standalone) return resolveGenerated(id, importer)
        // In dev, scripts import files that do not exist until the browser asks for them.
        // Vite also looks for each of them without the query, to watch it for changes.
        const prepared = context.encoder.find(id)
        return prepared && normalizePath(prepared.file) + (id.endsWith('?no-inline') ? '?no-inline' : '')
      },
    },
    load: {
      filter: { id: /\?(?:no-)?inline$/ },
      handler(id) {
        return standalone ? loadGenerated(id, (asset) => this.emitFile(asset)) : undefined
      },
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html, { filename }) =>
        resolved.html
          ? transformHtml(
              watching(context, (file) => inHtml.add(file)),
              html,
              filename,
            )
          : html,
    },
    buildEnd() {
      // Vite gives us no way to do this while it reads the HTML.
      for (const file of inHtml) this.addWatchFile(file)
    },
    transform: {
      order: 'pre',
      filter: {
        // Queries other than Vite's own cache busters mean this is only a part of the file.
        id: { include: /\.(?:[jt]sx|vue|svelte)(?:\?(?:t|v)=[^&]*)?$/, exclude: /\/node_modules\// },
        code: /<img\b/,
      },
      async handler(code, id) {
        const file = id.split('?')[0]!
        const kind = path.extname(file).slice(1)
        const resolveId = async (url: string): Promise<string | undefined> =>
          (await this.resolve(url, id))?.id
        const resolve = {
          url: resolveId,
          async import(specifier: string): Promise<string | undefined> {
            const [name = '', query] = specifier.split('?')
            if (!IMAGE_FILE.test(name) || (query && query !== 'url')) return undefined
            const target = (await resolveId(name))?.split('?')[0]
            return target && existsSync(target) ? target : undefined
          },
        }
        const watched = watching(context, (image) => this.addWatchFile(image))
        let output
        if (kind === 'vue') {
          if (resolved.vue)
            output = await transformVue(watched, code, file, await compiler('vue/compiler-sfc'), resolve)
        } else if (kind === 'svelte') {
          if (resolved.svelte) {
            output = await transformSvelte(watched, code, file, await compiler('svelte/compiler'), resolve)
          }
        } else if (resolved.jsx) output = await transformJsx(watched, code, file, resolve)
        return (
          output && { code: output.toString(), map: output.generateMap({ hires: 'boundary', source: id }) }
        )
      },
    },
  }

  const css: Plugin = {
    name: `${NAME}:css`,
    apply: 'build',
    transform: {
      filter: {
        id: {
          include: /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss|sss)(?:$|\?)/,
          exclude: /[?&](?:inline|raw|url|html-proxy)\b/,
        },
        code: /background/i,
      },
      async handler(code, id) {
        if (standalone || !resolved.css || this.environment.config.consumer === 'server') return undefined
        const shrunk = await shrinkInlined(context, code, id.split('?')[0]!)
        const marked = markCss(shrunk, context.id, (reference) => this.getFileName(reference))
        return marked === code ? undefined : { code: marked, map: null }
      },
    },
  }

  const output: Plugin = {
    name: `${NAME}:output`,
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      if (standalone || this.environment.config.consumer === 'server') return
      const emit = (name: string, source: string | Buffer): string =>
        this.getFileName(this.emitFile({ type: 'asset', name, source }))
      await writeIcons(context, {
        has: (fileName) => fileName in bundle,
        write: (fileName, source) => void this.emitFile({ type: 'asset', fileName, source }),
        emit,
      })
      if (!resolved.css) return
      const { root, publicDir } = context.config
      const replaced = new Map<string, Set<string>>()
      const outputFor = (fileName: string): CssOutput => ({
        fileName,
        sourceOf(name) {
          const emitted = bundle[name]
          const original = emitted?.type === 'asset' ? emitted.originalFileNames[0] : undefined
          const candidates = [
            original && path.resolve(root, original),
            publicDir && path.join(publicDir, name),
          ]
          return candidates.find((file) => file && IMAGE_FILE.test(file) && existsSync(file)) || undefined
        },
        emit,
        replaced: (name, by) => void replaced.set(name, new Set([...(replaced.get(name) ?? []), ...by])),
      })
      for (const [fileName, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') {
          if (file.code.includes('#sqk-')) {
            file.code = await transformScript(context, file.code, outputFor(fileName))
          }
        } else if (fileName.endsWith('.css')) {
          const source = textOf(file.source)
          if (source.includes('#sqk-')) file.source = await transformCss(context, source, outputFor(fileName))
        }
      }
      updateMetadata(bundle, replaced, this.environment.config.build.cssCodeSplit)
      if (resolved.app) removeUnused(bundle, replaced.keys())
    },
    writeBundle() {
      if (standalone) context.report.print()
    },
    closeBundle() {
      if (standalone) return
      const { consumer, build } = this.environment.config
      context.report.print(consumer === 'client' || build.emitAssets)
    },
  }

  return [markup, css, output]
}

export default squeezeImages
