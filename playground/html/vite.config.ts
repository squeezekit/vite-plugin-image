import { defineConfig } from 'vite'
import squeezeImages from '../../src/index.ts'

export default defineConfig({
  plugins: [squeezeImages({ report: 'verbose' })],
})
