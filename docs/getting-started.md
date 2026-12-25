# Getting started

## 1. Install

Use the command of your package manager:

```bash
npm install -D @squeezekit/vite-plugin-squeeze-images
pnpm add -D @squeezekit/vite-plugin-squeeze-images
yarn add -D @squeezekit/vite-plugin-squeeze-images
bun add -d @squeezekit/vite-plugin-squeeze-images
```

You need Vite 8 or later, or Vite+, and Node.js 22.12 or later. The plugin encodes images with [sharp](https://sharp.pixelplumbing.com), which is installed along with it and comes ready to use for macOS, Windows and Linux.

## 2. Add the plugin

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages()],
})
```

It works next to the React, Vue and Svelte plugins, and the order does not matter:

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [react(), squeezeImages()],
})
```

With Vite+, import `defineConfig` from `vite-plus` instead. Everything else is the same.

## 3. Check your CSS

The plugin adds `width` and `height` attributes, so the browser can reserve space before an image has loaded. If your CSS changes the width of images, it also has to set the height to `auto`:

```css
img {
  max-width: 100%;
  height: auto;
}
```

Your images are now inside a `<picture>` element. Selectors like `.card > img` no longer match; use `.card img`. For images that are flex or grid items, see [this recipe](recipes.md#images-in-flex-and-grid-layouts).

You can see both effects in dev. `vite dev` creates the same markup, and encodes an image when your browser asks for it for the first time.

## 4. Build

```bash
npx vite build
```

The first build encodes every image and works hard to make the files small, so it can take a while for a site with many photos. Later builds use the cache. If that is too slow, [lower the effort](recipes.md#make-builds-faster).

To see what happened to each image, and why some were skipped, turn on the detailed report:

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages({ report: 'verbose' })],
})
```

## 5. Tell the browser how large your images are

This is optional, but often the biggest improvement. The browser picks a file based on the `sizes` attribute. Without one, the plugin assumes an image can fill the screen up to its original width. If an image takes up half of the page, say so:

```html
<img src="./photo.jpg" sizes="(min-width: 800px) 50vw, 100vw" alt="" />
```

For images with `loading="lazy"`, browsers that support `sizes="auto"` work this out by themselves. The plugin adds it for you.

## Next steps

- [All options](options.md)
- [Favicons for all devices from one file](favicon.md)
- [Settings for a single image](per-image.md)
- [Cache images in CI](recipes.md#cache-images-in-ci)
