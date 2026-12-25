import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type { ResolvedConfig } from 'vite'
import { isPrepared } from './encoder.ts'

const IMAGES = { pattern: /\.(?:png|jpe?g|webp|avif|gif|svg)$/i, name: 'PNG, JPEG, WebP, AVIF, GIF or SVG' }

const isFile = (file: string): boolean => isPrepared(file) || (existsSync(file) && statSync(file).isFile())

/** Splits `./a.jpg?url#x` into a decoded path and its query. */
function splitUrl(url: string): { pathname: string; query: string } {
  const [beforeHash = ''] = url.split('#')
  const [raw = '', query = ''] = beforeHash.split('?')
  try {
    return { pathname: decodeURI(raw), query }
  } catch {
    return { pathname: raw, query }
  }
}

export type Resolution = { file: string } | { skip: string; missing?: boolean }

export type ResolveId = (url: string) => Promise<string | undefined>

export interface ResolveRequest {
  url: string
  /** Directory of the file that contains the URL. */
  from: string
  config: ResolvedConfig
  /** HTML resolves `a.jpg` and `/src/a.jpg` as files; component templates do not. */
  html?: boolean
  /** File types to accept instead of the usual ones, and how to describe them. */
  only?: { pattern: RegExp; name: string }
  /** Vite's own resolver, used for aliases such as `@/a.jpg`. */
  resolveId?: ResolveId | undefined
}

function matchesAlias(url: string, config: ResolvedConfig): boolean {
  return config.resolve.alias.some(({ find }) =>
    typeof find === 'string'
      ? url === find || url.startsWith(find.endsWith('/') ? find : `${find}/`)
      : find.test(url),
  )
}

/** Finds the file on disk that a URL in markup refers to, or explains why there is none. */
export async function resolveImage(request: ResolveRequest): Promise<Resolution> {
  const { url, from, config, html, resolveId, only = IMAGES } = request
  if (/^data:/i.test(url)) return { skip: 'data URI' }
  if (/^(?:[a-z][a-z\d+.-]+:|\/\/)/i.test(url)) return { skip: 'remote URL' }
  const { pathname, query } = splitUrl(url)
  if (!only.pattern.test(pathname)) return { skip: `not a ${only.name} file` }
  if (/\.svg$/i.test(pathname) && url.includes('#')) return { skip: 'a part of an SVG file' }
  if (query && !/^(?:url|no-inline)$/.test(query))
    return { skip: 'has a query that another plugin may handle' }

  if (pathname.startsWith('/')) {
    const candidates = config.publicDir ? [path.join(config.publicDir, pathname)] : []
    if (html) candidates.push(path.join(config.root, pathname))
    const file = candidates.find(isFile)
    return file ? { file } : { skip: 'file not found', missing: true }
  }
  if (html || /^\.\.?\//.test(pathname)) {
    const file = path.resolve(from, pathname)
    if (isFile(file)) return { file }
    // Another instance of the plugin can refer to files in its cache.
    const resolved = (await resolveId?.(pathname))?.split('?')[0]
    return resolved && isFile(resolved) ? { file: resolved } : { skip: 'file not found', missing: true }
  }
  if (resolveId && matchesAlias(pathname, config)) {
    const resolved = (await resolveId(pathname))?.split('?')[0]
    return resolved && isFile(resolved) ? { file: resolved } : { skip: 'file not found', missing: true }
  }
  return { skip: 'not a relative, public or aliased path' }
}
