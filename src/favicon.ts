import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Context } from './context.ts'
import type { Variant } from './encoder.ts'
import { ICO_LIMIT, IconMaker, TOUCH_SIZE, readIcon, type IconSource } from './icons.ts'
import { OptionError, type FaviconOptions } from './options.ts'
import { Skip, planWidths } from './picture.ts'
import { resolveImage } from './resolve.ts'
import { PREFIX, explain, find, lineAt, removal, type Edit, type Job, type Tag } from './rewrite.ts'
import { relativeUrls } from './transforms/shared.ts'

/** What one HTML file needs when the output is written. */
export interface PageIcons {
  /** The generated ICO file, for requests to `/favicon.ico`. */
  ico?: string
  /** Web app manifests in the public folder, with the icon they can use. */
  manifests: Map<string, IconSource>
}

const ICONS = { pattern: /\.(?:svg|png|jpe?g|webp|avif|ico)$/i, name: 'SVG, PNG, JPEG, WebP, AVIF or ICO' }
const MANIFESTS = { pattern: /\.(?:json|webmanifest)$/i, name: 'JSON or WEBMANIFEST' }
/** Android uses the small one on the home screen and the large one while an app starts. */
const MANIFEST_SIZES = [192, 512]

const hasRel = (link: Tag, pattern: RegExp): boolean =>
  (find(link, 'rel')?.value ?? '').split(/\s+/).some((token) => pattern.test(token))
const isIcon = (link: Tag): boolean => hasRel(link, /^icon$/i)
const isTouchIcon = (link: Tag): boolean => hasRel(link, /^apple-touch-icon(?:-precomposed)?$/i)
const isManifest = (link: Tag): boolean => hasRel(link, /^manifest$/i)

const square = (size: number): string => `${size}x${size}`

/** The size an author wrote, when it is a single one. */
function declaredSize(link: Tag): number | undefined {
  const [, width, height] = /^\s*(\d+)x(\d+)\s*$/i.exec(find(link, 'sizes')?.value ?? '') ?? []
  return width && width === height ? Number(width) : undefined
}

type LinkJob = Omit<Job, 'dialect'>

/** Points an existing link at a generated PNG file. */
function pointTo(link: Tag, href: string, size: number): Edit {
  const values: [name: string, text: string][] = [
    ['href', href],
    ['type', 'type="image/png"'],
    ['sizes', `sizes="${square(size)}"`],
  ]
  return (output) => {
    for (const [name, text] of values) {
      const attribute = find(link, name)
      if (attribute) output.overwrite(attribute.start, attribute.end, text)
      else output.appendLeft(link.nameEnd, ` ${text}`)
    }
  }
}

async function planIcons(job: LinkJob, links: Tag[], favicon: Required<FaviconOptions>): Promise<Edit[]> {
  const { context, code, id } = job
  const { config, encoder, options, report } = context
  const from = path.dirname(id)
  const maker = new IconMaker(encoder, options.encode.png, favicon)
  const inPublic = (name: string): boolean =>
    Boolean(config.publicDir) && existsSync(path.join(config.publicDir, name))

  const locate = async (link: Tag) => {
    const url = find(link, 'href')?.value?.trim()
    if (!url) throw new Skip('no href')
    const resolution = await resolveImage({ url, from, config, html: true, only: ICONS })
    if (!('file' in resolution)) {
      throw Object.assign(new Skip(resolution.skip), { url, missing: resolution.missing })
    }
    const { file } = resolution
    if (!context.accepts(file)) throw new Skip('excluded by include/exclude')
    return { link, icon: /\.ico$/i.test(file) ? undefined : await readIcon(encoder, file) }
  }

  const icons = links.filter(isIcon)
  if (icons.some((link) => find(link, 'media'))) throw new Skip('icons with a media attribute')
  const [own, ownTouch] = await Promise.all([
    Promise.all(icons.map(locate)),
    Promise.all(links.filter(isTouchIcon).map(locate)),
  ])
  const drawable = own.flatMap(({ icon }) => icon ?? [])
  if (drawable.length === 0) {
    throw new Skip('an ICO file is too small to create other icons from, use an SVG or a large PNG')
  }
  if (drawable.some((icon) => icon.animated)) throw new Skip('animated image')
  const source = drawable.reduce((best, icon) => (icon.size > best.size ? icon : best))
  const sizes = source.vector ? favicon.sizes : planWidths(source.size, favicon.sizes)

  const page: PageIcons = { manifests: new Map() }
  const edits: Edit[] = []
  const before: string[] = []
  const after: string[] = []
  const href = (variant: Variant): string => {
    report.icon(source.file, [{ name: path.basename(variant.file), bytes: variant.bytes }])
    return `href="${relativeUrls(from, [variant])}"`
  }

  // PNG links the author wrote keep their place, but do not need more pixels than they promise.
  const present = new Set<number>()
  for (const { link, icon } of own) {
    if (!icon) continue
    if (icon.vector) {
      const smaller = await context.svg?.(icon.file)
      if (smaller && smaller.file !== icon.file) {
        const attribute = find(link, 'href')!
        const text = `href="${relativeUrls(from, [smaller])}"`
        edits.push((output) => output.overwrite(attribute.start, attribute.end, text))
      }
      continue
    }
    const size = Math.min(declaredSize(link) ?? sizes.at(-1)!, icon.size)
    present.add(size)
    const png = await maker.png(icon, size)
    if (icon.size > size || png.bytes < icon.bytes) edits.push(pointTo(link, href(png), size))
  }

  const small = sizes.filter((size) => size <= ICO_LIMIT)
  if (small.length > 0 && !inPublic('favicon.ico') && own.every(({ icon }) => icon)) {
    const ico = await maker.ico(source, small)
    page.ico = ico.file
    before.push(`<link rel="icon" ${href(ico)} sizes="${small.map(square).join(' ')}">`)
  }
  for (const size of sizes) {
    if (size <= ICO_LIMIT || present.has(size)) continue
    const png = await maker.png(source, size)
    before.push(`<link rel="icon" type="image/png" sizes="${square(size)}" ${href(png)}>`)
  }

  for (const { link, icon } of ownTouch) {
    if (!icon) continue
    if (icon.vector) {
      // iOS ignores SVG files here.
      edits.push(pointTo(link, href(await maker.touch(icon)!), TOUCH_SIZE))
      continue
    }
    const size = Math.min(declaredSize(link) ?? TOUCH_SIZE, icon.size)
    const png = await maker.png(icon, size, 'apple-touch-icon')
    if (icon.size > size || png.bytes < icon.bytes) edits.push(pointTo(link, href(png), size))
  }
  if (ownTouch.length === 0 && !inPublic('apple-touch-icon.png')) {
    const touch = maker.touch(source)
    if (touch) {
      after.push(`<link rel="apple-touch-icon" sizes="${square(TOUCH_SIZE)}" ${href(await touch)}>`)
    } else {
      const where = `${report.relative(id)}:${lineAt(code, icons[0]!.start)}`
      report.skipped(where, 'apple-touch-icon', `the icon is smaller than ${TOUCH_SIZE}px`)
    }
  }

  for (const link of links.filter(isManifest)) {
    const url = find(link, 'href')?.value?.trim() ?? ''
    const resolution = await resolveImage({ url, from, config, html: true, only: MANIFESTS })
    // Vite does not read manifests, so only those in the public folder can point to icons at all.
    if (!('file' in resolution) || !config.publicDir) continue
    if (resolution.file.startsWith(path.join(config.publicDir, path.sep))) {
      page.manifests.set(resolution.file, source)
    }
  }
  context.icons.set(id, page)

  // New links go on their own line when the author's links do.
  const separator = /\r?\n[ \t]*$/.exec(code.slice(0, icons[0]!.start))?.[0] ?? ''
  edits.push((output) => {
    output.appendLeft(icons[0]!.start, before.map((link) => link + separator).join(''))
    output.appendLeft(icons.at(-1)!.end, after.map((link) => separator + link).join(''))
  })
  return edits
}

/** Completes the icons of an HTML file. Nothing is changed when any step fails. */
export async function rewriteFavicon(job: LinkJob, links: Tag[]): Promise<void> {
  const { context, code, id, output } = job
  const { favicon } = context.options
  context.icons.delete(id)
  const first = links.find(isIcon)
  if (!favicon || !first) return
  const attributes = links.flatMap((link) => link.attributes)
  const own = attributes.filter(({ name }) => name.startsWith(PREFIX))
  let edits: Edit[] = []
  let skipped = false
  try {
    if (attributes.some(({ name }) => name === 'vite-ignore')) throw new Skip('vite-ignore')
    const unknown = own.find(({ name }) => name !== `${PREFIX}ignore`)
    if (unknown) {
      throw new OptionError(`"${unknown.name}" does not work on <link>. Available: ${PREFIX}ignore.`)
    }
    if (own.length > 0) throw new Skip('data-srcset-ignore')
    // Dev shows the icon as it is, like it does for all images.
    if (!context.dev) edits = await planIcons(job, links, favicon)
  } catch (error) {
    skipped = explain(context, error, id, lineAt(code, first.start), find(first, 'href')?.value ?? '<link>')
  }
  if (!skipped || context.last) for (const attribute of own) removal(code, attribute)(output)
  for (const edit of edits) edit(output)
}

/** How to add files to the output. */
export interface IconOutput {
  has(fileName: string): boolean
  /** Writes a file with a fixed name. */
  write(fileName: string, content: string | Buffer): void
  /** Writes an asset and returns its hashed file name. */
  emit(name: string, content: Buffer): string
}

/** Adds the icons that are found without a link in the HTML: `/favicon.ico` and those in manifests. */
export async function writeIcons(context: Context, output: IconOutput): Promise<void> {
  const { config, encoder, options, report } = context
  if (!options.favicon) return
  const home = path.normalize(path.join(config.root, 'index.html'))
  const isHome = (id: string): number => Number(path.normalize(id) === home)
  // Files are transformed in any order. Sort them, so every build gives the same result.
  const pages = [...context.icons]
    .toSorted(([a], [b]) => isHome(b) - isHome(a) || (a < b ? -1 : 1))
    .map(([, page]) => page)

  const ico = pages.find((page) => page.ico)?.ico
  if (ico && !output.has('favicon.ico')) output.write('favicon.ico', await readFile(ico))

  const maker = new IconMaker(encoder, options.encode.png, options.favicon)
  const manifests = new Map(pages.toReversed().flatMap((page) => [...page.manifests]))
  for (const [file, source] of manifests) {
    const name = path.relative(config.publicDir, file).replaceAll(path.sep, '/')
    try {
      const manifest = JSON.parse(await readFile(file, 'utf8')) as { icons?: unknown[] }
      if (manifest.icons?.length) {
        report.skipped(report.relative(file), 'icons', 'the manifest already has icons')
        continue
      }
      const icons: Record<string, string>[] = []
      const add = async (size: number, icon: Variant, purpose?: string): Promise<void> => {
        const emitted = output.emit(path.basename(icon.file), await readFile(icon.file))
        report.icon(source.file, [{ name: path.basename(icon.file), bytes: icon.bytes }])
        // URLs in a manifest are relative to the manifest, which also works with any `base`.
        const src = path.posix.relative(path.posix.dirname(name), emitted)
        icons.push({ src, sizes: square(size), type: 'image/png', ...(purpose ? { purpose } : {}) })
      }
      for (const size of MANIFEST_SIZES) {
        if (size <= source.size) await add(size, await maker.png(source, size))
      }
      const maskable = maker.maskable(source, MANIFEST_SIZES.at(-1)!)
      if (maskable) await add(MANIFEST_SIZES.at(-1)!, await maskable, 'maskable')
      if (icons.length > 0) output.write(name, JSON.stringify({ ...manifest, icons }))
      else report.skipped(report.relative(file), 'icons', `the icon is smaller than ${MANIFEST_SIZES[0]}px`)
    } catch (error) {
      context.fail(error, file, 1)
    }
  }
}
