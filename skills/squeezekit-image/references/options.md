# Options

All options are optional. Your editor completes them and shows these descriptions in `vite.config.ts`, and in a `vite.config.js` that uses `defineConfig`. A misspelled option stops the build with a suggestion.

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [
    squeezeImages({
      formats: ['avif', 'webp'],
      widths: [480, 800, 1200, 1600, 2400],
      encode: { avif: { quality: 65 } },
    }),
  ],
})
```

Settings are applied in this order, and later ones win: defaults, plugin options, [environment variables](#environment-variables), `data-srcset-*` attributes on an image.

## Which images

### `include`

**Type:** `string | RegExp | (string | RegExp)[]`\
**Default:** `undefined`

Only process image files that match. Globs are resolved from the Vite root. Without it, every PNG, JPEG, WebP, AVIF and GIF file is processed, and with [`svg`](#svg) also every SVG file.

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ include: 'src/photos/**' })
```

### `exclude`

**Type:** `string | RegExp | (string | RegExp)[]`\
**Default:** `undefined`

Never process image files that match.

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ exclude: ['**/logos/**', /\.pixel\.png$/] })
```

### `minSize`

**Type:** `number`\
**Default:** `4096`

Leave images smaller than this many bytes alone. They gain little, and Vite puts them directly into your HTML, CSS or JavaScript. This does not apply to [`svg`](#svg) and [`favicon`](#favicon).

### `html`

**Type:** `boolean`\
**Default:** `true`

Process HTML files.

### `jsx`

**Type:** `boolean`\
**Default:** `true`

Process `<img>` and `<picture>` in `.jsx` and `.tsx` files.

### `vue`

**Type:** `boolean`\
**Default:** `true`

Process templates in `.vue` files.

### `svelte`

**Type:** `boolean`\
**Default:** `true`

Process markup in `.svelte` files.

### `css`

**Type:** `boolean`\
**Default:** `true`

Add AVIF and WebP versions of images in `background` and `background-image`.

### `svg`

**Type:** `boolean`\
**Default:** `false`

Make SVG files smaller with [SVGO](https://svgo.dev): in the `src` of an `<img>`, in CSS backgrounds and in icons. Install SVGO first, with `npm install -D svgo`. If your project has a `svgo.config.js`, its settings are used.

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ svg: true })
```

The plugin draws each file before and after. If they do not look the same, it keeps your file and prints a warning. SVG files that you import as text or as a component are not changed.

### `favicon`

**Type:** `boolean | { sizes?: number[]; background?: string; padding?: number }`\
**Default:** `{ sizes: [16, 32, 48, 192], background: '#ffffff', padding: 0.1 }`

Create the icons that browsers, phones and tablets need from the `<link rel="icon">` in your HTML files. Icons you already have are kept. `false` leaves all icons alone.

- `sizes` are the sizes for browsers, in pixels. Those up to 48 go into one `favicon.ico`, larger ones become PNG files. Icons are never upscaled.
- `background` is the color behind transparent icons on home screens.
- `padding` is the space around them on each side, from 0 to 0.4. `0.1` means 18 pixels for an icon of 180. The maskable icon for Android gets at least `0.2`.

The icons for iOS and for web app manifests always have the sizes that those need. PNG files use the settings in [`encode.png`](#encode).

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ favicon: { background: '#1d5fc4', padding: 0 } })
```

[Read more about favicons](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/favicon.md).

## What to generate

### `app`

**Type:** `boolean`\
**Default:** `false`

For builds that go into a mobile app, for example with [Capacitor](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/frameworks.md#mobile-apps-with-capacitor). A website offers many files, and a browser loads one of them. An app contains all of them, so more files only make it larger. With `app: true`, each image becomes one small file:

- [`formats: 'auto'`](#formats) picks one format that works on all phones in your `build.target`: AVIF or WebP, whichever is smaller. Desktop browsers in the target do not count.
- [`widths`](#widths) is `[1600]` and [`existing`](#existing) is `'formats-only'`.
- [`favicon`](#favicon) is `false`, because an app has no browser tab.
- The original of a CSS background is removed from the output when nothing else uses it.
- The build warns about originals in `public/`, because Vite copies that folder into the app as it is.

Options that you set yourself win over these defaults. If the same project is also a website, use the environment variable for the build of the app:

```bash
SQUEEZEKIT_IMAGE_APP=1 npx vite build
```

### `formats`

**Type:** `'auto' | ('jxl' | 'avif' | 'webp' | 'original')[]`\
**Default:** `'auto'`

Formats to generate. `'auto'` creates what the browsers in Vite's [`build.target`](https://vite.dev/config/build-options.html#build-target) need. Browsers in `build.cssTarget` count too.

| Your target browsers                       | Formats                                |
| ------------------------------------------ | -------------------------------------- |
| Vite's default (Baseline Widely Available) | AVIF, with WebP as the fallback        |
| All support AVIF, for example Edge 121     | AVIF or WebP, whichever is smaller     |
| Some do not support WebP                   | AVIF, WebP and the format of your file |

So by default there is no JPEG or PNG in the markup, also when your file is one. It does not matter which format you start with: PNG, JPEG, WebP and AVIF files are all converted.

An animated GIF becomes an animated WebP, which is usually much smaller. No other format works for animations in all browsers. When `'original'` is in the list, your GIF stays next to it exactly as it is, because compressing it again as a GIF saves almost nothing. A GIF that does not move is treated like a PNG.

You can also choose the formats yourself, best first. The browser uses the first one it supports, and the last one becomes the `<img>` fallback. Use `'original'` when something other than a browser reads your images, such as an email program or an old feed reader:

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ formats: ['avif', 'webp', 'original'] })
```

**`'original'` is optimized too.** It means the format of your file, not the file itself: a JPEG stays a JPEG and a PNG stays a PNG, but both are compressed again and get all [`widths`](#widths). JPEG files use MozJPEG, and PNG files stay lossless. To publish a file exactly as it is, use [`data-srcset-ignore`](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/per-image.md) on the image.

AVIF gives the smallest files and takes by far the longest to encode. For much faster builds, use `['webp']`. With a single format, the plugin creates no `<picture>`, only a `srcset`.

This includes the old browsers of [`@vitejs/plugin-legacy`](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy) 8.2.5 or later. It does not name them in server builds, so list the formats there if you support browsers without WebP.

A server build uses the target of the client, so both create the same markup. Only when they have separate config files with different targets for browsers, list the formats in both.

`'jxl'` is JPEG XL. It needs a version of sharp that can write it, and sharp 0.35 from npm cannot. The build tells you when that is the case. Only new browsers support JPEG XL, so it is never created automatically and cannot be the last format.

### `dropLarger`

**Type:** `boolean`\
**Default:** `true`

Do not create files that save nothing. A format is left out for an image when its largest version is not smaller than the one in a format after it. For example, there is no AVIF when WebP is smaller. The other widths of that format are not even encoded. With automatic formats, a JPEG, PNG or GIF that is smaller than its new version is used as it is.

### `widths`

**Type:** `number[]`\
**Default:** `[480, 800, 1200, 1600, 2400]`

Widths to generate, in pixels. Images are never upscaled.

- **Up to the largest width, the original width is always included:** a 1000px wide image gets 480, 800 and 1000.
- **Wider images stop at the largest width:** a 6000px wide photo gets 2400 at most, because hardly any screen shows more. Add a larger number if you need it.

Remember high-density screens when you choose the largest width: an image that is shown 1200px wide needs 2400 pixels there.

### `effort`

**Type:** `Effort | { dev?: Effort | false; build?: Effort }`\
**Default:** `{ dev: 'balanced', build: 'best' }`

How much time to spend on each image.

| Effort       | What it does                                                                           | Time compared to `'balanced'` |
| ------------ | -------------------------------------------------------------------------------------- | ----------------------------- |
| `'fast'`     | For quick builds.                                                                      | a third                       |
| `'balanced'` | The same quality number for all images. Skin, water or cloth can look a little smooth. |                               |
| `'high'`     | Protects details: a better quality for AVIF, and a check of each file.                 | 1.2 to 2.5 times longer       |
| `'best'`     | Like `'high'`, and also makes AVIF files up to 8% smaller.                             | 5 to 10 times longer          |
| `'paranoid'` | Like `'best'`, and tries many settings to save another 0 to 15%.                       | about 200 times longer        |

A single value, such as `effort: 'fast'`, is for builds. In dev, images are encoded when the browser asks for them. `dev: false` encodes nothing there and shows your own files. All results are cached, so only the first build takes this long.

**`'high'`, `'best'` and `'paranoid'` protect your details.** They start with quality 55 for AVIF, because skin can look painted with 50. Then they compare each file with your image. When too much is lost, they look for the lowest quality that keeps it. In our tests with more than 40 photos, paintings, drawings and screenshots, from 240 to 4288 pixels wide, AVIF files were about 20% larger than with `'balanced'`, and WebP files had the same size.

- Noise that nobody sees does not count. Visible film grain does, and can double the size of a file.
- Drawings and screenshots become lossless WebP files when that is smaller.
- A [`quality`](#encode) that you choose is used as it is, and so is `data-srcset-quality`.
- Animations are not compared.

**`'paranoid'` is for the last few bytes.** It tries 10 bit colors, different ways to judge quality, less color detail, all WebP presets and filters, all JPEG tables, lossless versions and PNG palettes. One file of 1600 pixels takes about a minute. It is not available for dev.

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ effort: { dev: false, build: 'paranoid' } })
```

Settings in [`encode`](#encode) win over the effort. [How the comparison works](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/how-it-works.md#how-details-are-protected).

### `encode`

**Type:** `{ avif?: AvifOptions; webp?: WebpOptions; jpeg?: JpegOptions; png?: PngOptions; jxl?: JxlOptions }`\
**Default:** `{ avif: { quality: 50 }, webp: { quality: 80 }, jpeg: { quality: 80, mozjpeg: true }, png: { compressionLevel: 9 }, jxl: { quality: 75 } }`

Encoder settings per format. They are passed to sharp and merged with the defaults, so you only write what you want to change. The efforts `'high'`, `'best'` and `'paranoid'` use quality 55 for AVIF, or more [when an image needs it](#effort). When you set a `quality`, all images get exactly that one. See sharp's documentation for [AVIF](https://sharp.pixelplumbing.com/api-output/#avif), [WebP](https://sharp.pixelplumbing.com/api-output/#webp), [JPEG](https://sharp.pixelplumbing.com/api-output/#jpeg) and [PNG](https://sharp.pixelplumbing.com/api-output/#png).

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({
  encode: {
    avif: { quality: 60 },
    webp: { quality: 75 },
    png: { palette: true },
  },
})
```

Quality numbers mean different things in each format: AVIF 50 looks roughly like JPEG 80. The settings for [`jxl`](https://sharp.pixelplumbing.com/api-output/#jxl) only matter with that format.

### `sizes`

**Type:** `string`\
**Default:** `'auto'`

The `sizes` attribute for images that do not have one. `'auto'` uses the `width` attribute, or the original width, so your layout does not change: `(max-width: 800px) 100vw, 800px`. Images with `loading="lazy"` also get the keyword `auto`, which lets the browser use the real size.

A `sizes` attribute in your markup always wins. That is also the better place for it, because it is rarely the same for all images.

### `existing`

**Type:** `'extend' | 'formats-only' | 'skip'`\
**Default:** `'extend'`

What to do with a `srcset` or `<picture>` that you wrote:

- `'extend'` adds the missing formats and the missing widths.
- `'formats-only'` adds the missing formats and keeps your widths.
- `'skip'` leaves them alone.

### `dimensions`

**Type:** `boolean`\
**Default:** `true`

Add missing `width` and `height` attributes, so the page does not jump while images load. If your CSS sets the width of images, it has to set `height: auto` too. Turn this off if you cannot change your CSS.

### `pictureAttributes`

**Type:** `Record<string, string>`\
**Default:** `{}`

Attributes for the `<picture>` elements that the plugin creates. Write them as in HTML; in JSX, `class` and `style` are converted.

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ pictureAttributes: { style: 'display: contents' } })
```

`display: contents` is for images in [flex and grid layouts](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/recipes.md#images-in-flex-and-grid-layouts).

## How to build

### `cacheDir`

**Type:** `string`\
**Default:** `undefined`

Where encoded images are kept between builds. Relative paths start at the Vite root. Without it, that is `.cache/squeezekit/image` in the `node_modules` folder that Vite uses for its own cache. The plugin never deletes old files from the cache. You can delete the folder at any time.

An image is only encoded again when the image, its width or the settings change.

### `refreshCache`

**Type:** `boolean`\
**Default:** `false`

Encode all images again and replace the files in the cache. You should not need this, because the cache notices all changes by itself. It helps when a file in the cache is damaged. For a single build, use the environment variable:

```bash
SQUEEZEKIT_IMAGE_REFRESH_CACHE=1 npx vite build
```

This is not about the cache of browsers. Vite puts a hash of the content into the name of each file, so browsers load a changed image right away. `ETag` headers come from your web server. The dev server sends them.

### `concurrency`

**Type:** `number`\
**Default:** `undefined`

How many images to encode at the same time. Without it, that is half of your CPU cores, and at most 8. Use a lower number if a build runs out of memory.

You rarely need this. One AVIF file already uses four threads, so a few images keep a normal computer busy. Node.js lets sharp work on four files at once. If you have more than 16 cores, you can try to raise that with the environment variable `UV_THREADPOOL_SIZE`, for example `UV_THREADPOOL_SIZE=8 vite build`.

The graphics card is not used. sharp has no support for it, and the AVIF encoders of graphics cards create larger files, which are also different on every computer.

### `onError`

**Type:** `'fail' | 'warn'`\
**Default:** `'fail'`

What to do when an image cannot be read or encoded, for example because the file is damaged. `'warn'` prints a warning and leaves the image as it is.

### `sourceWarning`

**Type:** `boolean`\
**Default:** `true`

Warn about images that lost quality before the plugin saw them: WebP files that are not lossless, and AVIF files. They are converted like all others, but each conversion loses a little more. If you still have the original PNG or JPEG, put that into your project instead. JPEG files give no warning, because cameras create them. With [`report: false`](#report), builds do not print this warning either.

### `report`

**Type:** `'summary' | 'verbose' | false`\
**Default:** `'summary'`

What to print after a build. `'verbose'` also lists every image with its savings, and every skipped image with the reason. A server build that does not write image files says so here.

## Environment variables

These override the plugin options, which is useful in CI or for a quick local build.

| Variable                         | Example         | Effect                            |
| -------------------------------- | --------------- | --------------------------------- |
| `SQUEEZEKIT_IMAGE_DISABLE`       | `1`             | Turns the plugin off.             |
| `SQUEEZEKIT_IMAGE_APP`           | `1`             | Overrides `app`.                  |
| `SQUEEZEKIT_IMAGE_FORMATS`       | `webp,original` | Overrides `formats`.              |
| `SQUEEZEKIT_IMAGE_EFFORT`        | `fast`          | Overrides the `effort` of builds. |
| `SQUEEZEKIT_IMAGE_CACHE_DIR`     | `.cache/images` | Overrides `cacheDir`.             |
| `SQUEEZEKIT_IMAGE_REFRESH_CACHE` | `1`             | Overrides `refreshCache`.         |
| `SQUEEZEKIT_IMAGE_CONCURRENCY`   | `2`             | Overrides `concurrency`.          |

```bash
SQUEEZEKIT_IMAGE_DISABLE=1 npx vite build
```

There are no command line flags. Vite does not accept flags it does not know: `vite build --formats webp` stops with "Unknown option".
