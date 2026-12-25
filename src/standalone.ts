import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveConfig, type ResolvedConfig } from 'vite'
import { MIME, type SourceFormat } from './encoder.ts'

/**
 * Rolldown and Rollup can use the plugin without Vite, for example to build a library of
 * components. Then nobody calls `configResolved`, and nobody handles imports of images.
 * This file does both.
 */

/** Vite's defaults for the current folder, without reading a config file. */
export async function defaultConfig(): Promise<ResolvedConfig> {
  const before = process.env['NODE_ENV']
  try {
    return await resolveConfig({ configFile: false, envDir: false }, 'build')
  } finally {
    // Vite sets it for its own builds, and other plugins may read it.
    if (before === undefined) delete process.env['NODE_ENV']
    else process.env['NODE_ENV'] = before
  }
}

const GENERATED = /^(.+\.(?:png|jpe?g|webp|avif|gif|svg|jxl))\?(no-inline|inline)$/i

/** Resolves the imports that the transforms add. */
export function resolveGenerated(id: string, importer: string | undefined): string | undefined {
  const [, file, query] = GENERATED.exec(id) ?? []
  if (!file) return undefined
  return `${path.isAbsolute(file) || !importer ? file : path.resolve(path.dirname(importer), file)}?${query}`
}

/** Loads a file as a module that exports its URL. */
export async function loadGenerated(
  id: string,
  emit: (asset: { type: 'asset'; name: string; source: Buffer }) => string,
): Promise<{ code: string; moduleType: 'js' } | undefined> {
  const [, file, query] = GENERATED.exec(id) ?? []
  if (!file) return undefined
  const source = await readFile(file)
  if (query === 'inline') {
    const extension = path.extname(file).slice(1).toLowerCase()
    const type =
      extension === 'svg' ? 'image/svg+xml' : MIME[(extension === 'jpg' ? 'jpeg' : extension) as SourceFormat]
    const url = `data:${type};base64,${source.toString('base64')}`
    return { code: `export default ${JSON.stringify(url)}`, moduleType: 'js' }
  }
  const reference = emit({ type: 'asset', name: path.basename(file), source })
  return { code: `export default import.meta.ROLLUP_FILE_URL_${reference}`, moduleType: 'js' }
}
