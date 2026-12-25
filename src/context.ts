import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { createFilter, type ResolvedConfig } from 'vite'
import sharp from 'sharp'
import { Encoder, digest, type SourceImage, type Variant } from './encoder.ts'
import type { PageIcons } from './favicon.ts'
import { measureFor, secondTry, settingsFor, type ResolvedOptions } from './options.ts'
import { Skip, planImage, type Plan, type PlanRequest } from './picture.ts'
import { Report } from './report.ts'
import type { SvgOptimizer } from './svg.ts'
import { chooseFormats, type FormatChoice } from './targets.ts'

/** Everything the transforms share during one build or dev session. */
export interface Context {
  options: ResolvedOptions
  config: ResolvedConfig
  encoder: Encoder
  report: Report
  /** Identifies the settings of this plugin instance. Changes when the output could change. */
  id: string
  /** False when the user added the plugin again after this one, usually with other settings. */
  last: boolean
  /** The formats for markup and for CSS, which can have different target browsers. */
  formats: { markup: FormatChoice; css: FormatChoice }
  /** True for the dev server. */
  dev: boolean
  /** True in dev when images get their `<picture>`, but keep the files of the author. */
  preview: boolean
  /** What the icons of each HTML file still need when the output is written. */
  icons: Map<string, PageIcons>
  /** Whether the `include` and `exclude` options select this image. */
  accepts(file: string): boolean
  /** Plans and encodes an image. Throws `Skip` when it should be left alone. */
  plan(request: Pick<PlanRequest, 'entries' | 'mode'> & Partial<PlanRequest>): Promise<Plan>
  /** Makes an SVG file smaller. Undefined when the option is off. */
  svg: ((file: string) => Promise<Variant>) | undefined
  /** Notes that an image was used that lost quality before. */
  used(image: SourceImage): void
  /**
   * Whether Vite puts a file into the page instead of linking to it. That depends on
   * `build.assetsInlineLimit` and `build.lib`. `shipped` is the file that replaces `source`.
   */
  inlines(source: string, shipped?: string): Promise<boolean>
  /** Applies the `onError` option to an error at a position in a file. */
  fail(error: unknown, id: string, line: number): void
}

/** What Vite uses when a function for `build.assetsInlineLimit` returns nothing. */
const INLINE_LIMIT = 4096

function defaultCacheDir(config: ResolvedConfig): string {
  const parent = path.dirname(config.cacheDir)
  return path.basename(parent) === 'node_modules'
    ? path.join(parent, '.cache/squeezekit/image')
    : path.join(config.cacheDir, 'squeezekit/image')
}

export function createContext(
  options: ResolvedOptions,
  config: ResolvedConfig,
  last = true,
  svgo?: SvgOptimizer,
): Context {
  const cacheDir = options.cacheDir ? path.resolve(config.root, options.cacheDir) : defaultCacheDir(config)
  const report = new Report(config.root, config.logger, options.report)
  const dev = config.command === 'serve'
  const effort = dev ? options.effort.dev : options.effort.build
  const encode = settingsFor(options, effort || 'balanced')
  const alternative = secondTry(effort || 'balanced', options.chosen)
  // Vite's bundled dev server reads files while it transforms, so they have to exist.
  const lazy = dev && !config.experimental.bundledDev
  const measure = measureFor(effort || 'balanced', options.chosen)
  // Servers have their own `target`, but the browsers that read their markup are those of the client.
  const { build } = config.environments.client ?? config
  const choice = {
    // `cssTarget` can name older browsers than `target`, and they show the same images.
    markup: chooseFormats(options.formats, [build.target || [], build.cssTarget || []].flat(), options.app),
    css: chooseFormats(options.formats, build.cssTarget, options.app),
  }
  const encoder = new Encoder({
    root: config.root,
    cacheDir,
    concurrency: options.concurrency,
    encode,
    alternative,
    measure,
    refresh: options.refreshCache,
    onSearch: () => report.searching(),
    onVariant: ({ file, cached }) => report.variant(file, cached),
  })
  const selected = createFilter(options.include, options.exclude, { resolve: config.root })
  // When the plugin is used twice, the second one must not process results of the first.
  const caches = [cacheDir, defaultCacheDir(config)].map((folder) => folder + path.sep)
  const filter = (file: string): boolean =>
    !caches.some((folder) => path.normalize(file).startsWith(folder)) && selected(file)
  const { include, exclude, minSize, dropLarger } = options
  const { formats, universal } = choice.css
  const settings = [
    include,
    exclude,
    encode,
    formats,
    [...universal],
    minSize,
    dropLarger,
    measure,
    alternative,
    svgo?.version,
    build.assetsInlineLimit,
  ]
  settings.push(sharp.versions.sharp)
  const id = digest(
    JSON.stringify(settings, (_, value) =>
      value instanceof RegExp || typeof value === 'function' ? String(value) : value,
    ),
  )

  const publicDir = config.publicDir && build.copyPublicDir && path.normalize(config.publicDir) + path.sep
  const used = (image: SourceImage): void => {
    if (options.app && !dev && publicDir && path.normalize(image.file).startsWith(publicDir)) {
      report.copied(image)
    }
    if (options.sourceWarning && image.compressed) report.compressed(image.file, dev)
  }

  return {
    options,
    config,
    encoder,
    report,
    id: id.slice(0, 8),
    last,
    formats: choice,
    dev,
    preview: effort === false,
    icons: new Map(),
    accepts: (file) => filter(file),
    async plan(request) {
      if (request.entries.some((entry) => !filter(entry.file))) throw new Skip('excluded by include/exclude')
      const { formats } = choice.markup
      const defaults = { formats, widths: options.widths, minSize, dropLarger, lazy }
      const plan = await planImage(encoder, { ...defaults, ...request })
      for (const image of plan.images) used(image)
      const sets = plan.fallback ? [...plan.sources, plan.fallback] : plan.sources
      if (sets.length > 0 && !dev) report.optimized(plan.main, sets)
      return plan
    },
    svg:
      svgo &&
      (async (file) => {
        const variant = await svgo.optimize(encoder, file, (message) =>
          report.warn(`${report.relative(file)} ${message}`),
        )
        if (variant.file !== file) {
          report.variant(variant.file, variant.cached)
          report.optimized({ file, bytes: (await stat(file)).size }, [{ candidates: [variant] }])
        }
        return variant
      }),
    used,
    async inlines(source, shipped = source) {
      if (dev) return false
      if (build.lib) return true
      const { assetsInlineLimit: limit } = build
      if (typeof limit !== 'function') return (await stat(shipped)).size < Number(limit)
      const content = await readFile(shipped)
      return limit(source, content) ?? content.length < INLINE_LIMIT
    },
    fail(error, id, line) {
      const reason = error instanceof Error ? error.message : String(error)
      const message = `${report.relative(id)}:${line} ${reason}`
      if (options.onError === 'warn') {
        report.warn(message)
        return
      }
      throw Object.assign(new Error(message, { cause: error }), { id, loc: { file: id, line, column: 0 } })
    },
  }
}
