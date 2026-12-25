import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Encoder } from '../src/encoder.ts'
import { importedImages, parseScript } from '../src/transforms/shared.ts'
import { fixture, jpeg } from './helpers.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

/** Makes one image slower than the others, like a large photo on a busy computer. */
function slowDown(name: string): void {
  const { encode } = Encoder.prototype
  vi.spyOn(Encoder.prototype, 'encode').mockImplementation(async function (this: Encoder, source, ...rest) {
    if (path.basename(source.file) === name) await new Promise((resolve) => setTimeout(resolve, 100))
    return encode.call(this, source, ...rest)
  })
}

const images =
  '<img src="./a.jpg" alt="" /><picture><img src="./b.jpg" alt="" /></picture><img src="./a.jpg" />'

it.each([
  ['App.tsx', `export default () => <main>${images}</main>`, () => react()],
  ['App.svelte', images, () => svelte({ configFile: false })],
  ['App.vue', `<template>${images}</template>`, () => vue()],
])('the order in which images are ready does not change the output of %s', async (name, code, plugin) => {
  // Otherwise, Vue and Svelte write the path of a component into the script.
  vi.stubEnv('NODE_ENV', 'production')
  const build = async (slow: string) => {
    slowDown(slow)
    const site = await fixture(
      {
        [`src/${name}`]: code,
        'src/client.js': `import App from './${name}'\nglobalThis.App = App`,
        'src/a.jpg': await jpeg(400, 300),
        'src/b.jpg': await jpeg(300, 200),
      },
      {},
      [plugin()],
    )
    const { files, dir } = await site.build({
      build: { assetsInlineLimit: 0, rolldownOptions: { input: 'src/client.js' } },
    })
    vi.restoreAllMocks()
    const script = files.find((file) => file.endsWith('.js'))!
    return readFile(path.join(dir, script), 'utf8')
  }
  const output = await build('a.jpg')
  // The new files are listed in the order of the source.
  expect(output.search(/assets\/a-100w/)).toBeLessThan(output.search(/assets\/b-100w/))
  expect(await build('b.jpg')).toBe(output)
})

it('imports stay in the order of the source', async () => {
  const script = parseScript(`import a from './a.jpg'\nimport b from './b.jpg'`, 'ts')
  const { files, statements } = await importedImages(script, async (url) => {
    if (url === './a.jpg') await new Promise((resolve) => setTimeout(resolve, 20))
    return url
  })
  expect([...files.keys()]).toEqual(['a', 'b'])
  expect(statements.map(({ name }) => name)).toEqual(['a', 'b'])
})
