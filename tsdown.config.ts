import { defineConfig } from 'tsdown'

// `vp pack` runs tsdown too, but only when `vite` is replaced by Vite+'s own copy.
// We want to develop and test against the Vite that most people use.
export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  dts: true,
  fixedExtension: false,
})
