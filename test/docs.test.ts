import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import vm from 'node:vm'
import { describe, expect, it } from 'vite-plus/test'
import { defaultOptions } from '../src/options.ts'
import { TMP } from './helpers.ts'

const root = path.join(import.meta.dirname, '..')
const read = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

const documents = [
  'README.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'AGENTS.md',
  'llms.txt',
  'skills/squeezekit-image/SKILL.md',
  'skills/squeezekit-image/references/options.md',
  ...(await readdir(path.join(root, 'docs'))).map((name) => `docs/${name}`),
]
const texts = new Map(await Promise.all(documents.map(async (file) => [file, await read(file)] as const)))

const withoutCode = (text: string): string => text.replace(/^( *)```[\s\S]*?^\1```$/gm, '')

/** The anchors GitHub creates for headings. */
const anchors = (text: string): string[] =>
  [...withoutCode(text).matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title!
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replaceAll(' ', '-'),
  )

describe('docs/options.md', () => {
  const sections = texts.get('docs/options.md')!.split(/^### /m).slice(1)
  const documented = Object.fromEntries(
    sections.map((section) => {
      const name = /^`(\w+)`/.exec(section)![1]!
      const value = /^\*\*Default:\*\* `(.+)`$/m.exec(section)![1]!
      // Parsed as JSON to get plain objects of this realm.
      const json = vm.runInNewContext(`JSON.stringify([${value}])`) as string
      return [name, value === 'undefined' ? undefined : (JSON.parse(json) as unknown[])[0]]
    }),
  )

  it('describes every option with its default', () => {
    expect(documented).toStrictEqual({ ...defaultOptions })
  })

  it('is the same as the copy in the skill', () => {
    expect(texts.get('skills/squeezekit-image/references/options.md')).toBe(texts.get('docs/options.md'))
  })

  it('lists the environment variables the code reads', async () => {
    const names = (text: string, pattern: RegExp) =>
      [...new Set([...text.matchAll(pattern)].map(([, name]) => name))].toSorted()
    const used = names(await read('src/options.ts'), /\$\{ENV\}([A-Z_]+)/g)
    expect(used.length).toBeGreaterThan(0)
    expect(names(texts.get('docs/options.md')!, /SQUEEZEKIT_IMAGE_([A-Z_]+)/g)).toEqual(used)
  })
})

it('the option table in the README shows the real defaults', () => {
  const rows = [...texts.get('README.md')!.matchAll(/^\| \[`(\w+)`\]\([^)]*\) +\| `(.+?)` +\|/gm)]
  expect(rows.length).toBeGreaterThan(5)
  for (const [, name, value] of rows) {
    const json = vm.runInNewContext(`JSON.stringify([${value}])`) as string
    expect([name, JSON.parse(json)]).toEqual([name, [defaultOptions[name as keyof typeof defaultOptions]]])
  }
})

it('links lead to files and headings that exist', () => {
  const broken: string[] = []
  for (const [file, text] of texts) {
    for (const [, link] of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link!)) continue
      const [target, anchor] = link!.split('#')
      const resolved = target ? path.posix.join(path.posix.dirname(file), target) : file
      const found = existsSync(path.join(root, resolved))
      if (!found || (anchor && !anchors(texts.get(resolved) ?? '').includes(anchor))) {
        broken.push(`${file}: ${link}`)
      }
    }
  }
  expect(broken).toEqual([])
})

it('examples in TypeScript have no type errors', async () => {
  const dir = path.join(TMP, 'docs')
  await mkdir(dir, { recursive: true })
  let count = 0
  for (const [file, text] of texts) {
    for (const [, indent, code] of text.matchAll(/^( *)```ts\n([\s\S]*?)^\1```$/gm)) {
      const name = `${file.replace(/\W+/g, '-')}-${++count}.ts`
      await writeFile(path.join(dir, name), code!.replaceAll(new RegExp(`^${indent}`, 'gm'), ''))
    }
  }
  expect(count).toBeGreaterThan(10)
  const config = {
    extends: '../../../tsconfig.json',
    compilerOptions: { paths: { '@squeezekit/vite-plugin-squeeze-images': ['../../../src/index.ts'] } },
    include: ['*.ts'],
    exclude: [],
  }
  await writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify(config))
  const tsc = path.join(root, 'node_modules/typescript/bin/tsc')
  const result = await promisify(execFile)(process.execPath, [tsc, '-p', dir]).then(
    () => '',
    (error: { stdout: string }) => error.stdout,
  )
  expect(result).toBe('')
})

it('the skill follows the format that tools expect', () => {
  const text = texts.get('skills/squeezekit-image/SKILL.md')!
  const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text)!
  expect(name).toBe('squeezekit-image')
  expect(description!.length).toBeLessThanOrEqual(1024)
  // An unquoted YAML value must not contain these.
  expect(description).not.toMatch(/: | #/)
})
