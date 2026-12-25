import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { TextDocument, getLanguageService, newHTMLDataProvider } from 'vscode-html-languageservice'
import { TMP } from './helpers.ts'

const repository = path.join(import.meta.dirname, '..')
const project = path.join(TMP, 'completion')

/** Talks to the TypeScript language server, which is what editors use. */
class LanguageServer {
  readonly #process: ChildProcessWithoutNullStreams
  readonly #pending = new Map<number, (result: unknown) => void>()
  #buffer = Buffer.alloc(0)
  #id = 0

  constructor() {
    this.#process = spawn(
      process.execPath,
      [path.join(repository, 'node_modules/typescript/bin/tsc'), '--lsp', '--stdio'],
      {
        cwd: project,
      },
    )
    this.#process.stdout.on('data', (chunk: Buffer) => {
      this.#buffer = Buffer.concat([this.#buffer, chunk])
      for (;;) {
        const header = this.#buffer.indexOf('\r\n\r\n')
        if (header === -1) return
        const length = Number(/Content-Length: (\d+)/i.exec(this.#buffer.toString('latin1', 0, header))![1])
        if (this.#buffer.length < header + 4 + length) return
        const message = JSON.parse(this.#buffer.toString('utf8', header + 4, header + 4 + length))
        this.#buffer = this.#buffer.subarray(header + 4 + length)
        if (message.method && message.id !== undefined) {
          const items = message.params?.items as unknown[] | undefined
          this.#send({ id: message.id, result: items ? items.map(() => null) : null })
        } else if (message.id !== undefined) {
          this.#pending.get(message.id)?.(message.error ? message.error : message.result)
          this.#pending.delete(message.id)
        }
      }
    })
  }

  #send(message: object): void {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message })
    this.#process.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  }

  // oxlint-disable-next-line typescript/no-explicit-any
  request(method: string, params: object): Promise<any> {
    const id = ++this.#id
    this.#send({ id, method, params })
    return new Promise((resolve) => this.#pending.set(id, resolve))
  }

  notify(method: string, params: object): void {
    this.#send({ method, params })
  }

  /** Opens a file with a `|` in it and asks for something at that position. */
  async at(name: string, text: string, method = 'completion') {
    const offset = text.indexOf('|')
    const code = text.replace('|', '')
    const file = path.join(project, name)
    await writeFile(file, code)
    const uri = pathToFileURL(file).href
    const languageId = name.endsWith('x') ? 'typescriptreact' : 'typescript'
    this.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text: code } })
    const lines = code.slice(0, offset).split('\n')
    const position = { line: lines.length - 1, character: lines.at(-1)!.length }
    return this.request(`textDocument/${method}`, { textDocument: { uri }, position })
  }

  async labels(name: string, text: string): Promise<string[]> {
    const result = await this.at(name, text)
    const items = (Array.isArray(result) ? result : (result?.items ?? [])) as { label: string }[]
    return items.map(({ label }) => label.replace(/^["']|["'?]+$/g, ''))
  }

  stop(): void {
    this.#process.kill()
  }
}

describe('TypeScript', () => {
  let server: LanguageServer
  beforeAll(async () => {
    // Installed like in a real project, so the type references resolve through package.json.
    await mkdir(path.join(project, 'node_modules/@squeezekit'), { recursive: true })
    await symlink(
      repository,
      path.join(project, 'node_modules/@squeezekit/vite-plugin-squeeze-images'),
      'junction',
    )
    const name = '@squeezekit/vite-plugin-squeeze-images'
    await writeFile(
      path.join(project, 'tsconfig.json'),
      JSON.stringify({
        extends: '../../../tsconfig.json',
        compilerOptions: {
          jsx: 'react-jsx',
          paths: { [name]: ['../../../src/index.ts'] },
        },
        include: ['*'],
        exclude: [],
      }),
    )
    server = new LanguageServer()
    await server.request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(project).href,
      capabilities: { textDocument: { completion: { completionItem: { snippetSupport: false } } } },
    })
    server.notify('initialized', {})
  })
  afterAll(() => server.stop())

  const config = (options: string) =>
    `import { defineConfig } from 'vite'\nimport squeezeImages from '@squeezekit/vite-plugin-squeeze-images'\nexport default defineConfig({ plugins: [squeezeImages({ ${options} })] })\n`

  it.each([
    ['options', '|', ['formats', 'widths', 'sizes', 'existing', 'encode', 'cacheDir', 'report', 'onError']],
    ['formats', `formats: ['|']`, ['jxl', 'avif', 'webp', 'original']],
    ['formats', `formats: '|'`, ['auto']],
    ['effort', `effort: '|'`, ['fast', 'balanced', 'high', 'best', 'paranoid']],
    ['effort', `effort: { dev: '|' }`, ['fast', 'balanced', 'high', 'best']],
    ['existing', `existing: '|'`, ['extend', 'formats-only', 'skip']],
    ['report', `report: '|'`, ['summary', 'verbose']],
    ['sizes', `sizes: '|'`, ['auto']],
    ['encoders', 'encode: { | }', ['avif', 'webp', 'jpeg', 'png']],
    ['encoder settings', 'encode: { avif: { | } }', ['quality', 'effort', 'chromaSubsampling']],
  ])('completes %s in vite.config.ts', async (name, options, expected) => {
    expect(await server.labels(`${name.replace(' ', '-')}.config.ts`, config(options))).toEqual(
      expect.arrayContaining(expected),
    )
  })

  it('explains options on hover', async () => {
    const hover = await server.at('hover.config.ts', config('wid|ths: [1]'), 'hover')
    const text = JSON.stringify(hover)
    expect(text).toContain('Images are never upscaled')
    expect(text).toContain('[480, 800, 1200, 1600, 2400]')
  })

  const names = ['data-srcset-ignore', 'data-srcset-widths', 'data-srcset-formats', 'data-srcset-quality']
  const reference = (framework: string) =>
    `/// <reference types="@squeezekit/vite-plugin-squeeze-images/${framework}" />\n`

  it('completes attributes in JSX', async () => {
    const labels = await server.labels('a.tsx', `${reference('react')}export const a = <img | />\n`)
    expect(labels).toEqual(expect.arrayContaining(names))
    const values = await server.labels(
      'b.tsx',
      `${reference('react')}export const b = <img data-srcset-formats="|" />\n`,
    )
    expect(values).toContain('webp,original')
  })

  it.each([
    ['vue', `import type { ImgHTMLAttributes as Attributes } from 'vue'`],
    ['svelte', `import type { HTMLImgAttributes as Attributes } from 'svelte/elements'`],
  ])('completes attributes in %s', async (framework, importType) => {
    const code = `${reference(framework)}${importType}\nexport const a: Attributes = { '|' }\n`
    expect(await server.labels(`${framework}.ts`, code)).toEqual(expect.arrayContaining(names))
  })
})

describe('the HTML data file', () => {
  const complete = async (text: string): Promise<string[]> => {
    const data = JSON.parse(await readFile(path.join(repository, 'types/html-data.json'), 'utf8'))
    const service = getLanguageService({ customDataProviders: [newHTMLDataProvider('image', data)] })
    const document = TextDocument.create('file:///a.html', 'html', 1, text.replace('|', ''))
    const list = service.doComplete(
      document,
      document.positionAt(text.indexOf('|')),
      service.parseHTMLDocument(document),
    )
    return list.items.map(({ label }) => label)
  }

  it('completes attributes and their values', async () => {
    const attributes = await complete('<img |>')
    expect(attributes).toEqual(
      expect.arrayContaining(['src', 'alt', 'data-srcset-ignore', 'data-srcset-widths']),
    )
    expect(await complete('<img data-srcset-formats="|">')).toEqual(expect.arrayContaining(['webp,original']))
    expect(await complete('<p |>')).not.toContain('data-srcset-widths')
  })
})
