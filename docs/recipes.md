# Recipes

## Cache images in CI

Encoding is the slow part, and a fresh CI machine has no cache. Keep the cache outside `node_modules`, because `npm ci` deletes that folder. With GitHub Actions:

```yaml
env:
  SQUEEZEKIT_IMAGE_CACHE_DIR: .cache/squeezekit

steps:
  - uses: actions/checkout@v7
  - uses: actions/cache@v6
    with:
      path: .cache/squeezekit
      key: images-${{ github.run_id }}
      restore-keys: images-
  - run: npm ci
  - run: npm run build
```

Every run saves its cache under a new key, and `restore-keys` finds the latest one. The path is relative to the Vite root, so adjust it if your site is not at the root of the repository. The plugin never removes old files, so start with a new key prefix now and then.

## Make builds faster

- Lower the [effort](options.md#effort). `effort: 'high'` protects details in the same way and takes about a quarter of the time. Its AVIF files are up to 8% larger. `effort: 'balanced'` is faster still, but detailed photos can look a little smooth.
- Leave out AVIF, which takes most of the time: `formats: ['webp']`.
- Use fewer `widths`.

For a quick build on your computer, with the best files still coming from CI:

```bash
SQUEEZEKIT_IMAGE_EFFORT=fast npx vite build
```

To skip images for a quick local build:

```bash
SQUEEZEKIT_IMAGE_DISABLE=1 npx vite build
```

## Images in flex and grid layouts

The new `<picture>` becomes the flex or grid item instead of the `<img>`. With `display: contents`, the `<img>` takes its place again:

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages({ pictureAttributes: { style: 'display: contents' } })],
})
```

If your Content Security Policy does not allow inline styles, use a class instead:

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages({ pictureAttributes: { class: 'contents' } })],
})
```

```css
.contents {
  display: contents;
}
```

The `<source>` elements that the plugin creates are `hidden`, so they take no place in the layout. The browser still reads them when it chooses a file.

## Different settings for photos and screenshots

Use the plugin twice with patterns that do not overlap:

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [
    squeezeImages({ exclude: '**/screenshots/**' }),
    squeezeImages({
      include: '**/screenshots/**',
      formats: ['webp'],
      encode: { webp: { lossless: true } },
    }),
  ],
})
```

## Load the most important image first

The plugin does not change how images are loaded. For the main image at the top of a page, add `fetchpriority="high"`. For images further down, add `loading="lazy"`:

```html
<!-- Visible right away -->
<img src="./hero.jpg" fetchpriority="high" alt="" />

<!-- Further down -->
<img src="./gallery.jpg" loading="lazy" alt="" />
```

## Serve the site from a subfolder or a CDN

There is nothing to do in a normal build. The plugin leaves URLs to Vite, so `base` applies to generated images like to all other files.

A server build is different: Vite does not support `base: './'` there. See the next recipe.

## Prerendered and server-rendered sites

This is for sites with their own Vite server build (`build.ssr`), and for components that only run on the server.

A server build writes no image files by default, because Vite expects them in the client build. The client build does not know the images of a component that it does not contain. The HTML then points to files that do not exist. This happens with all imported images, also without this plugin. The [report](options.md#report) of a server build reminds you of it.

Turn on [`build.ssrEmitAssets`](https://vite.dev/config/build-options.html#build-ssremitassets) in the server build, and copy its `assets` folder into the client output:

```ts
import { cpSync } from 'node:fs'
import { build } from 'vite'

await build({ build: { outDir: 'dist' } })
await build({ build: { ssr: 'src/server.js', ssrEmitAssets: true, outDir: 'dist-server' } })
cpSync('dist-server/assets', 'dist/assets', { recursive: true })
```

Images are not encoded twice, because both builds use the same cache.

For a site in a subfolder, use the full path as `base`, such as `/sub/`. With `base: './'`, a server build writes URLs that start with `/`. If the site has to work in any folder, change the URLs after rendering.
