import path from 'node:path'
import MagicString from 'magic-string'
import type * as Compiler from 'svelte/compiler'
import type { Context } from '../context.ts'
import { resolveImage, type ResolveId } from '../resolve.ts'
import { rewriteImage, type Attribute, type Dialect, type ImageMarkup, type Tag } from '../rewrite.ts'
import { descriptor } from '../srcset.ts'
import {
  Imports,
  escapeAttribute,
  importedImages,
  removeUnusedImports,
  walk,
  type Node,
  type ResolveImport,
} from './shared.ts'

/** Replaces style contents with spaces: SCSS would not parse, and offsets must stay the same. */
const blankStyles = (code: string): string =>
  code.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g,
    (_, open: string, content: string, close: string) => {
      return open + content.replace(/[^\n]/g, ' ') + close
    },
  )

export async function transformSvelte(
  context: Context,
  code: string,
  id: string,
  compiler: typeof Compiler,
  resolve: { url: ResolveId; import: ResolveImport },
): Promise<MagicString | undefined> {
  let ast: Node
  try {
    ast = compiler.parse(blankStyles(code), { filename: id, modern: true })
  } catch {
    // Leave syntax errors to the Svelte plugin. It explains them better.
    return undefined
  }

  const elements: { node: Node; picture: Node | undefined; scope: string }[] = []
  const visit = (root: Node, picture: Node | undefined, scope: string): void =>
    walk(root, (node) => {
      if (node.type === 'EachBlock' || node.type === 'SnippetBlock' || node.type === 'AwaitBlock') {
        // Names declared by blocks can shadow imports.
        const names = [node.context, ...(node.parameters ?? []), node.value, node.error]
        const inner = names.filter(Boolean).map((name) => code.slice(name.start, name.end))
        const parts = [node.body, node.fallback, node.pending, node.then, node.catch].filter(Boolean)
        for (const part of parts) visit(part, picture, `${scope} ${inner.join(' ')}`)
        return false
      }
      if (node.type !== 'RegularElement') return
      if (node.name === 'img') elements.push({ node, picture, scope })
      if (node.name !== 'picture') return
      visit(node.fragment, node, scope)
      return false
    })
  visit(ast.fragment, undefined, '')
  if (elements.length === 0) return undefined

  const { files: images, statements: own } = await importedImages(
    ast.instance?.content.body ?? [],
    resolve.import,
  )

  const toTag = (node: Node, scope: string): Tag => {
    let spread: number | undefined
    const attributes: Attribute[] = []
    for (const attribute of node.attributes) {
      const { type, name, start, end } = attribute
      if (type === 'SpreadAttribute') spread = start
      const base = { start, end, raw: code.slice(start, end) }
      if (type !== 'Attribute') {
        attributes.push({ ...base, name: type })
        continue
      }
      const parts = attribute.value === true ? [] : [attribute.value].flat()
      const expression =
        parts.length === 1 && parts[0].type === 'ExpressionTag' ? parts[0].expression : undefined
      const local =
        expression?.type === 'Identifier' &&
        new RegExp(`(?<![\\w$])${expression.name.replace(/\$/g, '\\$')}(?![\\w$])`).test(scope)
      attributes.push({
        ...base,
        name: name.toLowerCase(),
        value: parts.every((part) => part.type === 'Text')
          ? parts.map((part) => part.data).join('')
          : expression?.type === 'Literal' && /^(?:string|number)$/.test(typeof expression.value)
            ? String(expression.value)
            : undefined,
        file: expression?.type === 'Identifier' && !local ? images.get(expression.name) : undefined,
      })
    }
    return {
      start: node.start,
      end: node.end,
      nameEnd: node.start + 1 + node.name.length,
      attributes,
      spread,
    }
  }

  const imports = Imports.forElements(elements, code)
  const from = path.dirname(id)
  const dialectFor = (names: Imports): Dialect => ({
    resolve: (url) => resolveImage({ url, from, config: context.config, resolveId: resolve.url }),
    attribute: (name, value) => `${name}="${escapeAttribute(value).replace(/\{/g, '&#123;')}"`,
    files(name, candidates) {
      if (name === 'src') return `src={${names.name(candidates[0]!)}}`
      const list = candidates.map((candidate) => `{${names.name(candidate)}}${descriptor(candidate)}`)
      return `srcset="${list.join(', ')}"`
    },
    hoist: ({ name }) => name === 'slot' || name === 'AnimateDirective',
    close: ' />',
    needsImports: true,
  })

  const output = new MagicString(code)
  await Promise.all(
    elements.map(({ node, picture, scope }, index) => {
      const markup: ImageMarkup = { img: toTag(node, scope) }
      if (picture) {
        const children = picture.fragment.nodes.filter(
          (child: Node) => child.type !== 'Comment' && !(child.type === 'Text' && !child.data.trim()),
        )
        const sources = children.filter((child: Node) => child.name === 'source')
        markup.picture = {
          tag: toTag(picture, scope),
          sources: sources.map((child: Node) => toTag(child, scope)),
          dynamic: children.length !== sources.length + 1 || !children.includes(node),
        }
      }
      const dialect = dialectFor(imports[index]!)
      return rewriteImage({ context, dialect, code, id, output }, markup)
    }),
  )
  if (!output.hasChanged()) return undefined
  removeUnusedImports(output, own)

  const statements = imports.join('')
  if (statements && ast.instance) output.appendRight(ast.instance.content.start, `\n${statements}`)
  else if (statements) output.prepend(`<script>\n${statements}</script>\n\n`)
  return output
}
