import path from 'node:path'
import type { Logger } from 'vite'
import type { FormatSet } from './picture.ts'
import type { SourceImage } from './encoder.ts'
import type { ResolvedOptions } from './options.ts'

const NAME = '@squeezekit/vite-plugin-squeeze-images'
const SERVER_RECIPE =
  'https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/recipes.md#prerendered-and-server-rendered-sites'

export const formatBytes = (bytes: number): string =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1e6
      ? `${(bytes / 1000).toFixed(1)} kB`
      : `${(bytes / 1e6).toFixed(2)} MB`

export interface NamedFile {
  name: string
  bytes: number
}

interface Entry {
  before: number
  after: number
  files: Set<string>
}

function alreadyCompressed(files: string[]): string {
  const [first, second, third, ...rest] = files
  const list =
    [first, second, third].filter(Boolean).join(', ') + (rest.length > 0 ? ` and ${rest.length} more` : '')
  const [subject, them] = files.length === 1 ? ['This image was', 'it'] : ['These images were', 'them']
  return (
    `${subject} already compressed, and converting ${them} again loses quality: ${list}. ` +
    'Use the original PNG or JPEG if you have it. Turn this warning off with "sourceWarning: false".'
  )
}

function alsoCopied(files: Map<string, number>): string {
  const total = [...files.values()].reduce((sum, bytes) => sum + bytes, 0)
  const [first, second, third, ...rest] = [...files.keys()].toSorted()
  const list =
    [first, second, third].filter(Boolean).join(', ') + (rest.length > 0 ? ` and ${rest.length} more` : '')
  return (
    `The app also contains the originals of images in the public folder (${formatBytes(total)}): ${list}. ` +
    'Vite copies that folder as it is. Move the images next to your code to leave the originals out.'
  )
}

/** Collects what happened during a build and prints it once at the end. */
export class Report {
  readonly #images = new Map<string, Entry>()
  readonly #cached = new Set<string>()
  readonly #created = new Set<string>()
  /** Survives `print`, because a build can have several environments. */
  readonly #known = new Set<string>()
  readonly #skipped = new Map<string, string>()
  readonly #icons = new Map<string, Map<string, number>>()
  readonly #warned = new Set<string>()
  readonly #compressed = new Set<string>()
  readonly #copied = new Map<string, number>()
  #searching = false
  readonly #root: string
  readonly #logger: Logger
  readonly #level: ResolvedOptions['report']

  constructor(root: string, logger: Logger, level: ResolvedOptions['report']) {
    this.#root = root
    this.#logger = logger
    this.#level = level
  }

  /** The path from the Vite root, with forward slashes on Windows too, like in Vite's own messages. */
  relative(file: string): string {
    return path.relative(this.#root, file).replaceAll(path.sep, '/') || file
  }

  /** Counts a generated file. Files that this build already produced are not counted twice. */
  variant(file: string, cached: boolean): void {
    if (this.#created.has(file)) return
    if (cached || this.#known.has(file)) this.#cached.add(file)
    else this.#created.add(file)
    this.#known.add(file)
  }

  optimized(image: Pick<SourceImage, 'file' | 'bytes'>, sets: Pick<FormatSet, 'candidates'>[]): void {
    const best = sets.find((set) => set.candidates.length > 0)?.candidates.at(-1)
    if (!best) return
    const entry = this.#images.get(image.file) ?? {
      before: image.bytes,
      after: image.bytes,
      files: new Set(),
    }
    entry.after = Math.min(entry.after, best.bytes)
    for (const set of sets)
      for (const { file } of set.candidates) if (file !== image.file) entry.files.add(file)
    this.#images.set(image.file, entry)
  }

  /** Lists files that were created from the icon of a site. */
  icon(source: string, files: NamedFile[]): void {
    const known = this.#icons.get(source) ?? new Map<string, number>()
    for (const { name, bytes } of files) known.set(name, bytes)
    this.#icons.set(source, known)
  }

  skipped(where: string, url: string, reason: string): void {
    this.#skipped.set(`${where} ${url}`, reason)
  }

  warn(message: string): void {
    if (this.#warned.has(message)) return
    this.#warned.add(message)
    this.#logger.warn(`[${NAME}] ${message}`)
  }

  /** Remembers an image that lost quality before it was used here. Dev says so at once. */
  compressed(file: string, now: boolean): void {
    if (now) this.warn(alreadyCompressed([this.relative(file)]))
    else this.#compressed.add(this.relative(file))
  }

  /** Remembers an original that is a part of an app next to its smaller version. */
  copied({ file, bytes }: Pick<SourceImage, 'file' | 'bytes'>): void {
    this.#copied.set(this.relative(file), bytes)
  }

  /** Explains once why encoding takes so long. */
  searching(): void {
    if (this.#searching || this.#level === false) return
    this.#searching = true
    this.#logger.info(
      `\n[${NAME}] Trying many settings for each image, because "effort" is "paranoid". ` +
        'This can take minutes. The next build uses the results from the cache.',
    )
  }

  /** `written` is false for a build that only refers to image files, like most server builds. */
  print(written = true): void {
    if (this.#level !== false && this.#compressed.size > 0) {
      this.warn(alreadyCompressed([...this.#compressed].toSorted()))
    }
    this.#compressed.clear()
    if (this.#level !== false && this.#copied.size > 0) this.warn(alsoCopied(this.#copied))
    this.#copied.clear()
    if (this.#level === false || this.#images.size + this.#skipped.size + this.#icons.size === 0) return
    const lines: string[] = []
    if (this.#level === 'verbose') {
      for (const [file, { before, after, files }] of this.#images) {
        lines.push(
          `  ${this.relative(file)}  ${formatBytes(before)} -> ${formatBytes(after)}  (${files.size} files)`,
        )
      }
      for (const [where, reason] of this.#skipped) lines.push(`  skipped ${where}: ${reason}`)
    }
    const entries = [...this.#images.values()]
    if (entries.length > 0) {
      const before = entries.reduce((sum, entry) => sum + entry.before, 0)
      const after = entries.reduce((sum, entry) => sum + entry.after, 0)
      const saved = Math.round((1 - after / before) * 100)
      const images = `${entries.length} image${entries.length === 1 ? '' : 's'}`
      const files = new Set(entries.flatMap((entry) => [...entry.files])).size
      lines.unshift(
        `${images} -> ${files} files, ${formatBytes(before)} -> ${formatBytes(after)} at full size (-${saved}%), ` +
          `${this.#created.size} encoded, ${this.#cached.size} from cache`,
      )
      if (!written && files > 0) {
        lines.push(
          '  This server build does not write the image files. That is fine for images that the client build ' +
            `has too. Images that only the server uses will be missing: ${SERVER_RECIPE}`,
        )
      }
    } else if (lines.length > 0) lines.unshift('no images optimized')
    const icons = [...this.#icons].map(([source, files]) => {
      const total = [...files.values()].reduce((sum, bytes) => sum + bytes, 0)
      const list = [...files].map(([name, bytes]) => `\n  ${name}  ${formatBytes(bytes)}`)
      const count = `${files.size} icon${files.size === 1 ? '' : 's'}`
      return `${this.relative(source)} -> ${count}, ${formatBytes(total)}${this.#level === 'verbose' ? list.join('') : ''}`
    })
    for (const line of icons) this.#logger.info(`\n[${NAME}] ${line}`)
    if (lines.length > 0) this.#logger.info(`\n[${NAME}] ${lines.join('\n')}`)
    this.#images.clear()
    this.#skipped.clear()
    this.#icons.clear()
    this.#cached.clear()
    this.#created.clear()
  }
}
