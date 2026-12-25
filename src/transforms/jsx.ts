import path from 'node:path'
import MagicString from 'magic-string'
import { parseSync } from 'vite'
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

const REACT_NAMES: Record<string, string> = { srcset: 'srcSet', class: 'className' }

/** `display: contents` -> `{ display: "contents" }` */
function styleObject(css: string): string {
  const entries = css
    .split(';')
    .map((declaration) => declaration.split(/:(.*)/s).map((part) => part.trim()))
    .filter(([name, value]) => name && value)
    .map(([name, value]) => [
      name!.startsWith('--')
        ? name!
        : name!.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value!,
    ])
  return JSON.stringify(Object.fromEntries(entries))
}

function unwrap(node: Node): Node {
  while (
    node &&
    /^(?:ParenthesizedExpression|TSAsExpression|TSNonNullExpression|TSSatisfiesExpression)$/.test(node.type)
  ) {
    node = node.expression
  }
  return node
}

function constant(value: Node): string | undefined {
  // An attribute without a value, like `hidden`.
  if (value === null) return ''
  const node = unwrap(value.type === 'JSXExpressionContainer' ? value.expression : value)
  if (node.type === 'Literal' && /^(?:string|number)$/.test(typeof node.value)) return String(node.value)
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

/** Names that are declared anywhere below the top level imports, and may shadow them. */
function declaredNames(program: Node): Set<string> {
  const names = new Set<string>()
  const add = (pattern: Node): void =>
    walk(pattern, (node) => {
      if (node.type === 'Identifier') names.add(node.name)
    })
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator') add(node.id)
    else if (Array.isArray(node.params)) add(node.params)
    else if (node.params?.items) add(node.params.items)
    else if (node.type === 'CatchClause') add(node.param)
  })
  return names
}

export async function transformJsx(
  context: Context,
  code: string,
  id: string,
  resolve: { url: ResolveId; import: ResolveImport },
): Promise<MagicString | undefined> {
  const { program, errors } = parseSync(id, code) as { program: Node; errors: unknown[] }
  // Leave syntax errors to the plugin that compiles the file. It explains them better.
  if (errors.length > 0) return undefined

  const elements: { node: Node; picture: Node | undefined }[] = []
  const visit = (root: Node, picture: Node | undefined): void =>
    walk(root, (node) => {
      if (node.type !== 'JSXElement') return
      const name = node.openingElement.name.name
      if (name === 'img') elements.push({ node, picture })
      if (name !== 'picture') return
      visit(node.children, node)
      return false
    })
  visit(program, undefined)
  if (elements.length === 0) return undefined

  const { files: images, statements: own } = await importedImages(program.body, resolve.import)
  const shadowed = images.size > 0 ? declaredNames(program) : new Set<string>()

  const toTag = (element: Node): Tag => {
    const { name, attributes } = element.openingElement
    const list: Attribute[] = []
    let spread: number | undefined
    for (const node of attributes) {
      if (node.type === 'JSXSpreadAttribute') {
        spread = node.start
        continue
      }
      const expression =
        node.value?.type === 'JSXExpressionContainer' ? unwrap(node.value.expression) : undefined
      const variable = expression?.type === 'Identifier' ? expression.name : undefined
      list.push({
        name: String(node.name.name?.name ?? node.name.name).toLowerCase(),
        start: node.start,
        end: node.end,
        raw: code.slice(node.start, node.end),
        value: constant(node.value),
        file: variable && !shadowed.has(variable) ? images.get(variable) : undefined,
      })
    }
    return { start: element.start, end: element.end, nameEnd: name.end, attributes: list, spread }
  }

  const imports = Imports.forElements(elements, code)
  const from = path.dirname(id)
  const dialectFor = (names: Imports): Dialect => ({
    resolve: (url) => resolveImage({ url, from, config: context.config, resolveId: resolve.url }),
    attribute: (name, value) =>
      name === 'style'
        ? `style={${styleObject(value)}}`
        : `${REACT_NAMES[name] ?? name}="${escapeAttribute(value)}"`,
    files(name, candidates) {
      if (name === 'src') return `src={${names.name(candidates[0]!)}}`
      const list = candidates.map((candidate) => `\${${names.name(candidate)}}${descriptor(candidate)}`)
      return `srcSet={\`${list.join(', ')}\`}`
    },
    hoist: ({ name }) => name === 'key' || name === 'slot',
    close: ' />',
    needsImports: true,
  })

  const output = new MagicString(code)
  await Promise.all(
    elements.map(({ node, picture }, index) => {
      const markup: ImageMarkup = { img: toTag(node) }
      if (picture) {
        const children = picture.children.filter((child: Node) => {
          if (child.type === 'JSXText') return child.value.trim() !== ''
          return !(child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression')
        })
        const sources = children.filter((child: Node) => child.openingElement?.name.name === 'source')
        markup.picture = {
          tag: toTag(picture),
          sources: sources.map(toTag),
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
  if (statements) {
    // Directives such as 'use client' have to stay in front of the imports.
    const first = program.body.find((node: Node) => !node.directive)
    output.appendLeft(first ? first.start : code.length, first ? statements : `\n${statements}`)
  }
  return output
}
