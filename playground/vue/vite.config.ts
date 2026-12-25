import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import squeezeImages from '../../src/index.ts'

export default defineConfig({
  plugins: [vue(), squeezeImages({ report: 'verbose' })],
})
