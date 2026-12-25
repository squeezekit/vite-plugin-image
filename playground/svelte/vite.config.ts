import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import squeezeImages from '../../src/index.ts'

export default defineConfig({
  plugins: [svelte(), squeezeImages({ report: 'verbose' })],
})
