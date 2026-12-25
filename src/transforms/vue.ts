import path from 'node:path'
import MagicString from 'magic-string'
import type * as Compiler from 'vue/compiler-sfc'
import type { Context } from '../context.ts'
import { resolveImage, type ResolveId } from '../resolve.ts'
import { rewriteImage, type Attribute, type Dialect, type ImageMarkup, type Tag } from '../rewrite.ts'
import {
  escapeAttribute,
  importedImages,
  noImages,
  parseScript,
  relativeUrls,
  removeUnusedImports,
  type Node,
  type ResolveImport,
} from './shared.ts'

const ELEMENT = 1
const TEXT = 2
const COMMENT = 3
const ATTRIBUTE = 6

/** These decide whether and how often an element is rendered, so they belong on the outermost one. */
const HOISTED = /^(?:v-(?:if|else-if|else|for|slot|memo|once)|key|slot)$/

export async function transformVue(
  context: Context,
  code: string,
  id: string,
  compiler: typeof Compiler,
  resolve: { url: ResolveId; import: ResolveImport },
): Promise<MagicString | undefined> {
  // Vue caches parsed files and removes directives from them while compiling. The
  // unused `sourceRoot` gives us our own cache entry, which nobody modifies.
  const { descriptor, errors } = compiler.parse(code, {
    filename: id,
    sourceMap: false,
    sourceRoot: 'squeezekit',
  })
  const root = descriptor.template?.ast as Node
  if (errors.length > 0 || !root) return undefined

  const { scriptSetup } = descriptor
  const { files: images, statements: own } = scriptSetup
    ? await importedImages(
        parseScript(scriptSetup.content, scriptSetup.lang),
        resolve.import,
        scriptSetup.loc.start.offset,
      )
    : noImages

  const toTag = (node: Node, scope: string): Tag => {
    let spread: number | undefined
    const attributes: Attribute[] = []
    for (const prop of node.props) {
      const { start, end } = prop.loc
      const base = { start: start.offset, end: end.offset, raw: prop.loc.source }
      if (prop.type === ATTRIBUTE) {
        attributes.push({ ...base, name: prop.name.toLowerCase(), value: prop.value?.content ?? '' })
      } else if (prop.name !== 'bind') attributes.push({ ...base, name: `v-${prop.name}` })
      else if (!prop.arg?.isStatic) spread = base.start
      else {
        const expression: string = prop.exp?.content.trim() ?? prop.arg.content
        const text = /^(?:'([^'\\]*)'|"([^"\\]*)"|(\d+))$/.exec(expression)
        const local = new RegExp(`(?<![\\w$])${expression.replace(/[^\w$]/g, '')}(?![\\w$])`).test(scope)
        attributes.push({
          ...base,
          name: prop.arg.content.toLowerCase(),
          value: text ? (text[1] ?? text[2] ?? text[3]) : undefined,
          file: local ? undefined : images.get(expression),
        })
      }
    }
    const start = node.loc.start.offset
    return { start, end: node.loc.end.offset, nameEnd: start + 1 + node.tag.length, attributes, spread }
  }

  const found: ImageMarkup[] = []
  const visit = (node: Node, scope: string, picture?: Node): void => {
    if (node.type === ELEMENT) {
      const directives = node.props.filter((prop: Node) => prop.type !== ATTRIBUTE)
      // Names from v-for and slots can shadow imports.
      for (const prop of directives) {
        if (prop.name === 'for' || prop.name === 'slot') scope += ` ${prop.exp?.loc.source ?? ''}`
      }
      if (node.tag === 'img') {
        const markup: ImageMarkup = { img: toTag(node, scope) }
        if (picture) {
          const children = picture.children.filter(
            (child: Node) => child.type !== COMMENT && !(child.type === TEXT && !child.content.trim()),
          )
          const conditional = (child: Node) =>
            child.props?.some((prop: Node) => /^(?:if|else|else-if|for)$/.test(prop.name))
          const sources = children.filter((child: Node) => child.tag === 'source')
          markup.picture = {
            tag: toTag(picture, scope),
            sources: sources.map((child: Node) => toTag(child, scope)),
            dynamic:
              children.length !== sources.length + 1 ||
              !children.includes(node) ||
              children.some((c: Node) => conditional(c)),
          }
        }
        found.push(markup)
      }
      if (node.tag === 'picture') picture = node
    }
    for (const child of node.children ?? []) visit(child, scope, picture)
  }
  visit(root, '')
  if (found.length === 0) return undefined

  const from = path.dirname(id)
  // In builds, Vue turns the code of a component into the id of its scoped styles, and that id
  // changes the names of files. So the code must not contain the path of the cache. In dev, Vue
  // writes URLs that Vite does not resolve again.
  const shorten = context.dev ? undefined : (file: string) => context.encoder.shortName(file)
  const dialect: Dialect = {
    resolve: (url) => resolveImage({ url, from, config: context.config, resolveId: resolve.url }),
    attribute: (name, value) => `${name}="${escapeAttribute(value)}"`,
    files: (name, candidates) => `${name}="${relativeUrls(from, candidates, shorten)}"`,
    hoist: ({ name }) => HOISTED.test(name),
    close: ' />',
  }
  const output = new MagicString(code)
  await Promise.all(found.map((markup) => rewriteImage({ context, dialect, code, id, output }, markup)))
  if (!output.hasChanged()) return undefined
  removeUnusedImports(output, own)
  return output
}
