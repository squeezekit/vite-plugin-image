// Checked by `tsc`, never executed.
import { defineConfig } from 'vite'
import squeezeImages, { squeezeImages as named, type ImageOptions } from '../../src/index.ts'

export default defineConfig({
  plugins: [
    squeezeImages(),
    named({ formats: ['webp', 'original'], widths: [400], encode: { avif: { quality: 40 } } }),
    squeezeImages({ include: '**/*.jpg', exclude: [/logo/], report: false, sizes: '50vw' }),
  ],
})

export const wrong: ImageOptions[] = [
  // @ts-expect-error unknown option
  { format: ['avif'] },
  // @ts-expect-error unknown format
  { formats: ['jpg'] },
  // @ts-expect-error widths are numbers
  { widths: ['400'] },
  // @ts-expect-error unknown mode
  { existing: 'keep' },
  // @ts-expect-error unknown encoder setting
  { encode: { avif: { qualty: 1 } } },
]
