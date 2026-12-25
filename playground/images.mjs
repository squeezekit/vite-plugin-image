// Creates the sample images, so the repository does not have to contain photos.
import { copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const here = (name) => path.join(import.meta.dirname, name)

function landscape(width, height) {
  const layers = [0.55, 0.65, 0.78].map((level, i) => {
    const points = Array.from({ length: 60 }, (_, x) => {
      const y = level + 0.06 * Math.sin(x * (0.35 + i * 0.13) + i) + 0.03 * Math.sin(x * 1.7 + i * 2)
      return `${(x / 59) * width},${y * height}`
    })
    const color = ['#5b6f8f', '#3c5a5e', '#1f3a35'][i]
    return `<polygon points="0,${height} ${points.join(' ')} ${width},${height}" fill="${color}"/>`
  })
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#27406b"/><stop offset=".5" stop-color="#e58f65"/><stop offset="1" stop-color="#f6d6a8"/>
    </linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#s)"/>
    <circle cx="${width * 0.7}" cy="${height * 0.42}" r="${height * 0.09}" fill="#fff3d6"/>${layers.join('')}
  </svg>`)
}

async function create(name, width, height) {
  const noise = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 18 },
    },
  })
    .png()
    .toBuffer()
  const file = here(name)
  await mkdir(path.dirname(file), { recursive: true })
  await sharp(landscape(width, height))
    .composite([{ input: noise, blend: 'soft-light' }])
    .jpeg({ quality: 88 })
    .toFile(file)
  return file
}

const [hero, small] = await Promise.all([
  create('html/src/hero.jpg', 2400, 1350),
  create('html/src/hero-800.jpg', 800, 450),
])
await mkdir(here('html/public'), { recursive: true })
await Promise.all([
  copyFile(hero, here('html/public/public.jpg')),
  ...['react', 'vue', 'svelte'].flatMap((name) => [
    copyFile(hero, here(`${name}/src/hero.jpg`)),
    copyFile(small, here(`${name}/src/hero-800.jpg`)),
  ]),
])
