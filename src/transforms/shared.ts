import path from 'node:path'
import type MagicString from 'magic-string'
import { normalizePath, parseSync } from 'vite'
import type { Candidate } from '../picture.ts'
import { descriptor } from '../srcset.ts'

export const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Tells Vite what to do with a file. Without it, Vite would decide by the path in our cache. */
const query = ({ inline }: Candidate): string => (inline ? '?inline' : '?no-inline')

/**
 * Writes files as URLs relative to `from`, for file types where Vite resolves those.
 * `shorten` can replace the path of a file with one that only this plugin resolves.
 */
export function relativeUrls(
  from: string,
  candidates: Candidate[],
  shorten?: (file: string) => string | undefined,
): string {
  return candidates
    .map((candidate) => {
      const relative = shorten?.(candidate.file) ?? normalizePath(path.relative(from, candidate.file))
      const url = encodeURI(relative.startsWith('.') ? relative : `./${relative}`).replace(/,/g, '%2C')
      return `${url}${query(candidate)}${descriptor(candidate)}`
    })
    .join(', ')
}

/** Collects `import` statements for the generated files of one element. */
export class Imports {
  readonly #names = new Map<string, string>()
  readonly #prefix: string

  private constructor(prefix: string) {
    this.#prefix = prefix
  }

  /**
   * Creates one list for each element, with names that do not occur in `code`. Which image is
   * ready first depends on the computer, so elements that share a list would change the code.
   */
  static forElements(elements: unknown[], code: string): Imports[] {
    let prefix = '__image'
    while (code.includes(prefix)) prefix = `_${prefix}`
    return elements.map((_, index) => new Imports(`${prefix}${index}_`))
  }

  name(candidate: Candidate): string {
    const url = normalizePath(candidate.file) + query(candidate)
    let name = this.#names.get(url)
    if (!name) {
      name = `${this.#prefix}${this.#names.size}`
      this.#names.set(url, name)
    }
    return name
  }

  toString(): string {
    return [...this.#names].map(([url, name]) => `import ${name} from ${JSON.stringify(url)};\n`).join('')
  }
}

/** A syntax tree node. Parsers disagree on types, so transforms check what they use. */
// oxlint-disable-next-line typescript/no-explicit-any
export type Node = any

/** Calls `visit` for every node, parents first. Return `false` to skip the children. */
export function walk(node: Node, visit: (node: Node) => boolean | void): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node.type === 'string' && visit(node) === false) return
  for (const key in node) if (key !== 'parent') walk(node[key], visit)
}

/** Resolves an import of an image to its file, or `undefined` when it is something else. */
export type ResolveImport = (specifier: string) => Promise<string | undefined>

/** An import of nothing but an image. */
export interface ImageImport {
  name: string
  start: number
  end: number
}

export interface ImportedImages {
  /** The files behind the names of default imports. */
  files: Map<string, string>
  statements: ImageImport[]
}

export const noImages: ImportedImages = { files: new Map(), statements: [] }

/** Finds images that a script imports. `offset` is where the script starts in its file. */
export async function importedImages(
  body: Node[],
  resolve: ResolveImport,
  offset = 0,
): Promise<ImportedImages> {
  const found = await Promise.all(
    body
      .filter((node) => node.type === 'ImportDeclaration' && node.importKind !== 'type')
      .map(async (node) => {
        const name = node.specifiers.find((s: Node) => s.type === 'ImportDefaultSpecifier')?.local.name
        return { node, name, file: name && (await resolve(node.source.value)) }
      }),
  )
  const files = new Map<string, string>()
  const statements: ImageImport[] = []
  for (const { node, name, file } of found) {
    if (!file) continue
    files.set(name, file)
    if (node.specifiers.length > 1) continue
    statements.push({ name, start: offset + node.start, end: offset + node.end })
  }
  return { files, statements }
}

/**
 * Removes imports of images that are not used any more. Vite would still copy
 * them to the output. An import stays when its name shows up anywhere else, even
 * in a comment. Call this before adding new imports.
 */
export function removeUnusedImports(output: MagicString, statements: ImageImport[]): void {
  for (const { name, start, end } of statements) {
    // The names of new files often contain the name of the import.
    const rest = output
      .clone()
      .remove(start, end)
      .toString()
      .replace(/\/[\da-f]{16}\/[^\s"',]+/g, '')
    const used = new RegExp(`(?<!\\w)${name.replaceAll('$', '\\$')}(?!\\w)`).test(rest)
    if (!used) output.remove(start, end)
  }
}

/** Parses a script that is embedded in another file. */
export function parseScript(code: string, language: string | undefined): Node[] {
  const extension = language && /^[cm]?[jt]sx?$/.test(language) ? language : 'js'
  return parseSync(`script.${extension}`, code).program.body as Node[]
}
