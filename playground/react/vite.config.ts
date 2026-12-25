import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import squeezeImages from '../../src/index.ts'

export default defineConfig({
  plugins: [react(), squeezeImages({ report: 'verbose' })],
})
