import path from 'node:path'
import MagicString from 'magic-string'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import type { Context } from '../context.ts'
import { rewriteFavicon } from '../favicon.ts'
import { resolveImage } from '../resolve.ts'
import { rewriteImage, type Dialect, type ImageMarkup, type Tag } from '../rewrite.ts'
import { escapeAttribute, relativeUrls } from './shared.ts'

type HtmlNode = DefaultTreeAdapterTypes.Node
type HtmlElement = DefaultTreeAdapterTypes.Element

const isElement = (node: HtmlNode): node is HtmlElement => 'tagName' in node

function toTag(element: HtmlElement, html: string): Tag | undefined {
  const location = element.sourceCodeLocation
  if (!location) return undefined
  const attributes = Object.entries(location.attrs ?? {}).map(
    ([name, { startOffset: start, endOffset: end }]) => ({
      name,
      start,
      end,
      raw: html.slice(start, end),
      value: element.attrs.find((attribute) => attribute.name === name)?.value,
    }),
  )
  return {
    start: location.startOffset,
    end: location.endOffset,
    nameEnd: location.startOffset + 1 + element.tagName.length,
    attributes,
  }
}

interface Found {
  images: ImageMarkup[]
  links: Tag[]
}

function collect(node: HtmlNode, html: string, found: Found, picture?: HtmlElement): void {
  if (isElement(node)) {
    if (node.tagName === 'link') {
      const link = toTag(node, html)
      if (link) found.links.push(link)
    }
    if (node.tagName === 'img') {
      const img = toTag(node, html)
      const tag = picture && toTag(picture, html)
      if (!img || (picture && !tag)) return
      if (!picture || !tag) found.images.push({ img })
      else {
        const children = picture.childNodes.filter(isElement)
        const sources = children
          .filter((child) => child.tagName === 'source')
          .map((child) => toTag(child, html)!)
        found.images.push({ img, picture: { tag, sources, dynamic: !children.includes(node) } })
      }
    }
    if (node.tagName === 'picture') picture = node
  }
  if ('content' in node) collect(node.content, html, found, picture)
  if ('childNodes' in node) for (const child of node.childNodes) collect(child, html, found, picture)
}

export async function transformHtml(context: Context, html: string, id: string): Promise<string> {
  const found: Found = { images: [], links: [] }
  collect(parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false }), html, found)
  if (found.images.length + found.links.length === 0) return html

  const from = path.dirname(id)
  const attribute = (name: string, value: string): string => `${name}="${escapeAttribute(value)}"`
  const dialect: Dialect = {
    resolve: (url) => resolveImage({ url, from, config: context.config, html: true }),
    attribute,
    files: (name, candidates) => `${name}="${relativeUrls(from, candidates)}"`,
    hoist: ({ name }) => name === 'slot',
    close: '>',
  }
  const output = new MagicString(html)
  const job = { context, dialect, code: html, id, output }
  await Promise.all([
    ...found.images.map((markup) => rewriteImage(job, markup)),
    rewriteFavicon(job, found.links),
  ])
  return output.toString()
}
