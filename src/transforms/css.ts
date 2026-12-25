import { readFile } from 'node:fs/promises'
import path from 'node:path'
import MagicString from 'magic-string'
import { parseSync, type ResolvedConfig } from 'vite'
import type { Context } from '../context.ts'
import { MIME, digest, type OutputFormat, type SourceImage } from '../encoder.ts'
import type { ImageFormat } from '../options.ts'
import { Skip, dropUseless, isMovingGif, resolveFormats, type FormatSet } from '../picture.ts'
import { isSvg } from '../svg.ts'
import { singleFormat } from '../targets.ts'
import { walk } from './shared.ts'

/**
 * CSS is processed in two steps, because `@import`, Sass and Less files only
 * exist as a whole after Vite has compiled them:
 *
 * 1. After Vite compiled a stylesheet, `markCss` adds `#sqk-<id>` to the
 *    URLs in backgrounds. A fragment is harmless if it is ever left behind, and
 *    it makes the hashed name of the CSS file depend on the plugin options.
 * 2. When the bundle is written, `transformCss` replaces marked declarations
 *    with a plain one and an `image-set()` one. Doing this after minification
 *    matters: minifiers would remove the plain one, which older browsers need.
 */
const MARKER = '#sqk-'
const isMarkedFor = (url: string, id: string): boolean =>
  url.split(MARKER)[1]?.split('_').includes(id) ?? false

/** Adds the marker of a plugin instance. Several instances share one fragment: `#sqk-a_b`. */
const mark = (url: string, id: string): string => `${url}${url.includes(MARKER) ? '_' : MARKER}${id}`

function unmark(url: string, id: string): string {
  const [clean, ids = ''] = url.split(MARKER)
  const others = ids.split('_').filter((other) => other && other !== id)
  return others.length > 0 ? `${clean}${MARKER}${others.join('_')}` : clean!
}
const PROPERTY = /^background(?:-image)?$/i
const URL_FUNCTION = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/gi

export interface Declaration {
  start: number
  end: number
  property: string
  value: string
}

/** Finds the declarations in a stylesheet, including nested ones. */
export function* declarations(css: string): Generator<Declaration> {
  let start = 0
  let depth = 0
  for (let i = 0; i <= css.length; i++) {
    const char = css[i]
    if (char === '\\') i++
    else if (char === '"' || char === "'") {
      for (i++; i < css.length && css[i] !== char; i++) if (css[i] === '\\') i++
    } else if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const blank = css.slice(start, i).trim() === ''
      i = end === -1 ? css.length : end + 1
      if (blank) start = i + 1
    } else if (char === '(') {
      // An unquoted url() may contain any character except a closing parenthesis.
      if (/url$/i.test(css.slice(Math.max(0, i - 3), i)) && !/^\s*["']/.test(css.slice(i + 1, i + 20))) {
        const end = css.indexOf(')', i)
        i = end === -1 ? css.length : end
      } else depth++
    } else if (char === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && char === '{') start = i + 1
    else if (depth === 0 && (char === ';' || char === '}' || char === undefined)) {
      const text = css.slice(start, i)
      const colon = text.indexOf(':')
      if (colon !== -1) {
        const lead = text.length - text.trimStart().length
        yield {
          start: start + lead,
          end: i,
          property: text.slice(0, colon).trim(),
          value: text.slice(colon + 1).trim(),
        }
      }
      start = i + 1
    }
  }
}

function replaceDeclarations(css: string, replace: (declaration: Declaration) => string | undefined): string {
  let result = ''
  let last = 0
  for (const declaration of declarations(css)) {
    if (!PROPERTY.test(declaration.property)) continue
    const text = replace(declaration)
    if (text === undefined) continue
    result += css.slice(last, declaration.start) + text
    last = declaration.end
  }
  return result + css.slice(last)
}

const urlOf = (match: readonly (string | undefined)[]): string => match[1] ?? match[2] ?? match[3] ?? ''

/** How Vite writes a file until its name is known. The second part stands for a query or fragment. */
const ASSET = /^__VITE_ASSET__([\w$]{22})(?:_([a-f\d]{24}))?__$/

const DATA_URL = /^data:image\/(png|jpeg|webp|avif|gif);base64,([\w+/=]+)$/

/** What `shrinkInlined` created, so that another instance of the plugin does not encode it again. */
const shrunk = new Set<string>()

/**
 * Makes images smaller that Vite already put into a stylesheet, because of
 * `build.assetsInlineLimit` or `build.lib`. There can only be one file for all browsers.
 */
export async function shrinkInlined(context: Context, css: string, id: string): Promise<string> {
  const { encoder, options, report } = context
  // Vite does not say which file an image came from.
  if (options.include || options.exclude || !css.includes('data:image/')) return css
  const smaller = new Map<string, string>()
  for (const { property, value } of declarations(css)) {
    if (!PROPERTY.test(property)) continue
    for (const match of value.matchAll(URL_FUNCTION)) {
      const url = urlOf(match)
      const [, type, data] = DATA_URL.exec(url) ?? []
      if (!type || !data || smaller.has(url) || shrunk.has(url)) continue
      const content = Buffer.from(data, 'base64')
      if (content.length < options.minSize) continue
      const key = digest(content)
      try {
        const name = `inline.${type === 'jpeg' ? 'jpg' : type}`
        const { file } = await encoder.store(key, name, async () => content)
        const image = await encoder.inspect(file)
        if (image.animated && !isMovingGif(image)) throw new Skip('animated image')
        const best = await smallestSingle(context, image)
        if (!best) throw new Skip('no format is smaller than the original')
        report.optimized({ file: `${id}#${key.slice(0, 8)}`, bytes: image.bytes }, [best])
        const next = await dataUrl(best)
        smaller.set(url, next)
        shrunk.add(next)
      } catch (error) {
        if (error instanceof Skip)
          report.skipped(report.relative(id), `image ${key.slice(0, 8)}`, error.message)
        else context.fail(error, id, 1)
      }
    }
  }
  if (smaller.size === 0) return css
  return replaceDeclarations(css, ({ property, value }) => {
    const next = value.replace(URL_FUNCTION, (text, ...groups: (string | undefined)[]) => {
      const found = smaller.get(groups[0] ?? groups[1] ?? groups[2] ?? '')
      return found ? `url("${found}")` : text
    })
    return next === value ? undefined : `${property}: ${next}`
  })
}

/** The best version of an image when there can only be one, or undefined when the original is. */
async function smallestSingle(context: Context, image: SourceImage): Promise<FormatSet | undefined> {
  const formats = resolveFormats(singleFormat(context.formats.css), image.format).filter(
    (format) => !image.animated || format === 'webp',
  )
  const sets = await Promise.all(
    formats.map(async (format): Promise<FormatSet> => {
      const { file, bytes } = await context.encoder.encode(image, format, image.width)
      return { format, candidates: [{ file, bytes }] }
    }),
  )
  const size = (set: FormatSet): number => set.candidates[0]!.bytes
  const [best] = sets.toSorted((a, b) => size(a) - size(b))
  return best && size(best) < image.bytes ? best : undefined
}

const dataUrl = async ({ format, candidates: [candidate] }: FormatSet): Promise<string> =>
  `data:${MIME[format]};base64,${await readFile(candidate!.file, 'base64')}`

/** Step 1: marks the URLs of local images in a stylesheet that Vite has compiled. */
export function markCss(css: string, id: string, assetName: (reference: string) => string): string {
  return replaceDeclarations(css, ({ property, value }) => {
    if (/image-set\(/i.test(value)) return undefined
    let changed = false
    const marked = value.replace(URL_FUNCTION, (text, ...groups: (string | undefined)[]) => {
      const url = groups[0] ?? groups[1] ?? groups[2] ?? ''
      const [clean = ''] = url.split(MARKER)
      const [, reference, suffix] = ASSET.exec(clean) ?? []
      // Like in markup, the author wants this exact file, or only a part of an SVG file.
      if (suffix) return text
      const local = reference
        ? /\.(?:png|jpe?g|webp|avif|gif|svg)$/i.test(assetName(reference))
        : /^__VITE_PUBLIC_ASSET__\w+__$/.test(clean) ||
          /^\/[^/?#][^?#]*\.(?:png|jpe?g|webp|avif|gif|svg)$/i.test(clean)
      if (!local) return text
      changed = true
      return `url("${mark(url, id)}")`
    })
    return changed ? `${property}: ${marked}` : undefined
  })
}

/** The part of Rolldown's plugin context and bundle that step 2 needs. */
export interface CssOutput {
  /** Name of the CSS file in the output directory. */
  fileName: string
  /** Finds the source file of an emitted or public file. */
  sourceOf(outputName: string): string | undefined
  /** Emits a file and returns its name in the output directory. */
  emit(name: string, source: Buffer): string
  /** Called when a stylesheet uses these files instead of an old one, which can be one of them. */
  replaced(outputName: string, by: string[]): void
}

/** Finds the output file that a URL in a CSS file points to, and its source. */
function findOutput(url: string, output: CssOutput): { name: string; file: string } | undefined {
  const clean = decodeURIComponent(url.replace(/[?#].*$/, ''))
  const absolute = /^(?:(?:[a-z][a-z\d+.-]*:)?\/\/[^/]*)?\//i.exec(clean)
  let name = absolute
    ? clean.slice(absolute[0].length)
    : path.posix.join(path.posix.dirname(output.fileName), clean)
  // `base` and `renderBuiltUrl` can put any folders in front of the name.
  for (;;) {
    const file = output.sourceOf(name)
    if (file) return { name, file }
    const slash = name.indexOf('/')
    if (!absolute || slash === -1) return undefined
    name = name.slice(slash + 1)
  }
}

/** The URL of a new file in a stylesheet, written the way Vite does it. */
function builtUrl({ base, experimental }: ResolvedConfig, fileName: string, cssFile: string): string {
  const host = { type: 'asset', hostId: cssFile, hostType: 'css', ssr: false } as const
  const rendered = experimental.renderBuiltUrl?.(fileName, host)
  if (rendered && typeof rendered === 'string') {
    const [clean = ''] = rendered.split(/[?#]/)
    return encodeURI(clean) + rendered.slice(clean.length)
  }
  const relative = typeof rendered === 'object' ? rendered.relative : undefined
  if (!(relative ?? (base === '' || base === './'))) return base + encodeURI(fileName)
  const url = path.posix.relative(path.posix.dirname(cssFile), fileName)
  return encodeURI(url.startsWith('.') ? url : `./${url}`)
}

/** Step 2: writes `image-set()` declarations next to the marked ones. */
export async function transformCss(context: Context, css: string, output: CssOutput): Promise<string> {
  const { encoder, options, config, report, id } = context
  const { formats: chosen, universal } = context.formats.css
  const marked = new Map<string, { plain: string; modern: string }>()

  const convert = async (url: string): Promise<{ plain: string; modern: string }> => {
    const found = findOutput(url, output)
    if (!found) throw new Skip('source file not found')
    const { name: current, file } = found
    const write = (name: string): string => `url("${builtUrl(config, name, output.fileName)}")`
    if (!context.accepts(file)) throw new Skip('excluded by include/exclude')
    if (isSvg(file)) {
      if (url.includes('#')) throw new Skip('a part of an SVG file')
      if (!context.svg) throw new Skip('SVG files need the "svg" option')
      const smaller = await context.svg(file)
      if (smaller.file === file) throw new Skip('SVGO cannot make it smaller')
      const name = output.emit(path.basename(file), await readFile(smaller.file))
      const plain = write(name)
      output.replaced(current, [name])
      return { plain, modern: plain }
    }
    const image = await encoder.inspect(file)
    if (image.animated && !isMovingGif(image)) throw new Skip('animated image')
    if (image.bytes < options.minSize) throw new Skip('smaller than minSize')
    const embed = async (set: FormatSet): Promise<{ plain: string; modern: string }> => {
      const plain = `url("${await dataUrl(set)}")`
      output.replaced(current, [])
      return { plain, modern: plain }
    }
    if (await context.inlines(file)) {
      const best = await smallestSingle(context, image)
      if (!best) throw new Skip('no format is smaller than the original')
      context.used(image)
      report.optimized(image, [best])
      return embed(best)
    }
    // The author's file is always the last one, so there is no need for another in its format.
    const formats = chosen.filter(
      (format): format is Exclude<ImageFormat, 'original'> =>
        format !== 'original' && format !== image.format && (!image.animated || format === 'webp'),
    )
    const encode = async (format: OutputFormat): Promise<FormatSet> => {
      const { file: variant, bytes } = await encoder.encode(image, format, image.width)
      return { format, candidates: [{ file: variant, bytes }] }
    }
    const original: FormatSet = { format: image.format, candidates: [{ file, bytes: image.bytes }] }
    const all = [...(await Promise.all(formats.map(encode))), original]
    const selected = options.dropLarger ? dropUseless(all) : all
    // Nothing is needed after a format that all target browsers show.
    const enough = selected.findIndex(({ format }) => universal.has(format))
    const sets = enough === -1 ? selected : selected.slice(0, enough + 1)
    if (sets[0] === original) throw new Skip('no format is smaller than the original')
    context.used(image)
    report.optimized(image, sets)
    const [only] = sets
    if (sets.length === 1 && (await context.inlines(file, only!.candidates[0]!.file))) return embed(only!)
    const parts = await Promise.all(
      sets.map(async ({ format, candidates: [candidate] }) => {
        if (candidate!.file === file) return { name: current, url: `url("${url}")`, format }
        const name = output.emit(path.basename(candidate!.file), await readFile(candidate!.file))
        return { name, url: write(name), format }
      }),
    )
    output.replaced(
      current,
      parts.map(({ name }) => name),
    )
    const plain = parts.at(-1)!.url
    if (parts.length === 1) return { plain, modern: plain }
    const list = parts.map((part) => `${part.url} type("${MIME[part.format]}")`)
    return { plain, modern: `image-set(${list.join(',')})` }
  }

  for (const { property, value } of declarations(css)) {
    if (!PROPERTY.test(property) || !value.includes(MARKER)) continue
    for (const match of value.matchAll(URL_FUNCTION)) {
      const url = urlOf(match)
      if (!isMarkedFor(url, id) || marked.has(url)) continue
      const clean = url.split(MARKER)[0]!
      try {
        marked.set(url, await convert(clean))
      } catch (error) {
        if (error instanceof Skip) report.skipped(output.fileName, clean, error.message)
        else context.fail(error, output.fileName, 1)
      }
    }
  }

  return replaceDeclarations(css, ({ property, value }) => {
    if (!value.includes(MARKER)) return undefined
    const write = (convertUrl: (url: string) => string): string =>
      value.replace(URL_FUNCTION, (text, ...groups: (string | undefined)[]) => {
        const url = groups[0] ?? groups[1] ?? groups[2] ?? ''
        return isMarkedFor(url, id) ? convertUrl(url) : text
      })
    // A converted URL is done. Others keep the markers of other plugin instances.
    const plain = write((url) => marked.get(url)?.plain ?? `url("${unmark(url, id)}")`)
    const modern = write((url) => marked.get(url)?.modern ?? `url("${unmark(url, id)}")`)
    return plain === modern ? `${property}:${plain}` : `${property}:${plain};${property}:${modern}`
  })
}

/**
 * Step 2 for stylesheets inside scripts. Vite writes them for output formats such as `iife`.
 * When a URL is put together at runtime, the image stays as it is.
 */
export async function transformScript(context: Context, code: string, output: CssOutput): Promise<string> {
  const sheets: { start: number; end: number; css: string }[] = []
  walk(parseSync(output.fileName, code).program, (node) => {
    const css =
      node.type === 'Literal'
        ? node.value
        : node.type === 'TemplateLiteral' && node.expressions.length === 0
          ? node.quasis[0].value.cooked
          : undefined
    if (typeof css === 'string' && css.includes(MARKER))
      sheets.push({ start: node.start, end: node.end, css })
  })
  const result = new MagicString(code)
  for (const { start, end, css } of sheets) {
    // Half a stylesheet has no complete declaration, so this only changes what it understands.
    result.overwrite(start, end, JSON.stringify(await transformCss(context, css, output)))
  }
  return result.toString().replace(/#sqk-[\da-f_]+/g, (marker) => unmark(marker, context.id))
}
