<img src="https://raw.githubusercontent.com/squeezekit/vite-plugin-squeeze-images/main/.github/brand/image.svg" width="96" height="96" alt="" />

# @squeezekit/vite-plugin-squeeze-images

Turn the images on your site into responsive AVIF and WebP versions at build time. Keep writing plain `<img>` tags; the plugin finds them and writes the `<picture>`, `srcset` and `sizes` for you.

_Part of SqueezeKit, a family of Vite plugins that make websites lighter._

**Free for personal projects and most companies.** Companies with more than US $1 million a year or more than 100 people [need a license](docs/license.md).

- **No special syntax.** Works on the `<img>` tags, `srcset`s and `<picture>` elements you already have.
- **Improves existing `srcset`s.** Adds missing formats and widths, and keeps your files, `sizes` and art direction.
- **Only the formats you need.** Follows the browsers in your Vite config: AVIF with a WebP fallback by default, and no JPEG.
- **HTML, React, Vue, Svelte and CSS** backgrounds, including Sass and `@import`.
- **No mushy photos.** Each file is compared with your image, and gets a better quality when details would be lost.
- **GIF and SVG too.** Animated GIFs become much smaller WebP files, and [SVGO](docs/options.md#svg) can shrink your SVGs.
- **All favicons from one file.** Link to your SVG or PNG, and get the icons for browsers, iOS and Android.
- **Mobile apps.** With [`app: true`](docs/options.md#app), each image is one small file in your Capacitor app.
- **Works hard once.** Builds look for the smallest files, dev is quick, and a cache makes sure that no image is encoded twice.
- **Fully typed.** Your editor completes every option and explains it.

## Before and after

You write:

```html
<img src="./hero.jpg" alt="Mountains at sunset" />
```

Your visitors get:

```html
<picture>
  <source
    type="image/avif"
    sizes="(max-width: 2400px) 100vw, 2400px"
    srcset="/assets/hero-480w-Q3_4CBvs.avif 480w, /assets/hero-800w-DLpioIpA.avif 800w, …"
    hidden
  />
  <img
    width="2400"
    height="1350"
    src="/assets/hero-2400w-CO2HGIad.webp"
    srcset="/assets/hero-480w-CV25SPa3.webp 480w, /assets/hero-800w-E1NVbTUn.webp 800w, …"
    sizes="(max-width: 2400px) 100vw, 2400px"
    alt="Mountains at sunset"
  />
</picture>
```

## Install

Use the command of your package manager:

```bash
npm install -D @squeezekit/vite-plugin-squeeze-images
pnpm add -D @squeezekit/vite-plugin-squeeze-images
yarn add -D @squeezekit/vite-plugin-squeeze-images
bun add -d @squeezekit/vite-plugin-squeeze-images
```

Then add the plugin to your Vite config:

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages()],
})
```

That is all. Run `vite build` and look at the summary:

```text
[@squeezekit/vite-plugin-squeeze-images] 3 images -> 24 files, 1.44 MB -> 358.6 kB at full size (-75%), 24 encoded, 0 from cache
```

One thing to check in your CSS: the plugin adds `width` and `height` attributes to prevent layout shift. If you set the width of images in CSS, also set `height: auto`, or they will look stretched. Many resets, including Tailwind's, already do this.

```css
img {
  max-width: 100%;
  height: auto;
}
```

Requires Vite 8 or later (or Vite+) and Node.js 22.12 or later. For components, it also works in [Rolldown and Rollup](docs/frameworks.md#rolldown-and-rollup-without-vite).

## Options

Every option has a default. The ones you are most likely to change:

| Option                                                   | Default                              | What it does                                                                                |
| -------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------- |
| [`formats`](docs/options.md#formats)                     | `'auto'`                             | Formats to generate. By default, what your target browsers need.                            |
| [`effort`](docs/options.md#effort)                       | `{ dev: 'balanced', build: 'best' }` | How much time to spend on each image, from `'fast'` to `'paranoid'`.                        |
| [`widths`](docs/options.md#widths)                       | `[480, 800, 1200, 1600, 2400]`       | Widths to generate. Images are never upscaled.                                              |
| [`sizes`](docs/options.md#sizes)                         | `'auto'`                             | `sizes` for images that have none.                                                          |
| [`existing`](docs/options.md#existing)                   | `'extend'`                           | What to do with a `srcset` you wrote: extend it, only add formats, skip.                    |
| [`encode`](docs/options.md#encode)                       | AVIF 50, WebP 80, JPEG 80            | Quality and other [sharp](https://sharp.pixelplumbing.com) settings.                        |
| [`include` / `exclude`](docs/options.md#include)         | all images                           | Which images to process.                                                                    |
| [`dimensions`](docs/options.md#dimensions)               | `true`                               | Adds missing `width` and `height`.                                                          |
| [`pictureAttributes`](docs/options.md#pictureattributes) | `{}`                                 | Attributes for the new `<picture>` elements.                                                |
| [`svg`](docs/options.md#svg)                             | `false`                              | Makes SVG files smaller. Needs `npm install -D svgo`.                                       |
| [`favicon`](docs/options.md#favicon)                     | on, white background                 | [Icons](docs/favicon.md) for browsers, iOS and Android.                                     |
| [`app`](docs/options.md#app)                             | `false`                              | One small file per image, for [mobile apps](docs/frameworks.md#mobile-apps-with-capacitor). |
| [`report`](docs/options.md#report)                       | `'summary'`                          | `'verbose'` lists every image, and why others were skipped.                                 |

[All options](docs/options.md), with examples and advice.

### For a single image

```html
<img src="./hero.jpg" data-srcset-widths="600,1200" data-srcset-quality="70" alt="" />
<img src="./logo.png" data-srcset-formats="webp,original" alt="" />
<img src="./chart.png" data-srcset-ignore alt="" />
```

These attributes are removed from the output. [More about them](docs/per-image.md), including editor completion.

## Documentation

- [Getting started](docs/getting-started.md)
- [All options](docs/options.md)
- [Settings for a single image](docs/per-image.md)
- [Existing `srcset` and `<picture>`](docs/existing-srcset.md)
- [HTML, React, Vue, Svelte, CSS and apps](docs/frameworks.md): also Capacitor, Vite+, Rolldown and Rollup
- [Favicons](docs/favicon.md)
- [Recipes](docs/recipes.md): caching in CI, faster builds, flex and grid layouts, server-rendered sites
- [Troubleshooting](docs/troubleshooting.md)
- [How it works](docs/how-it-works.md)
- [License](docs/license.md): who can use the plugin for free, and how to buy a license

### For AI assistants

The package contains a skill that teaches your coding assistant to set up and configure the plugin. Run this once after you install the package:

```bash
npx skills sync --include @squeezekit/vite-plugin-squeeze-images
```

This links the skill from `node_modules`, so it always matches the version you use. The links are added to `.gitignore`, so everyone on your team runs the command once.

With pnpm 12, you can use pnpm itself instead:

```bash
pnpm approve --capability skills @squeezekit/vite-plugin-squeeze-images
```

To get the skill before you install the package, use `npx skills add squeezekit/vite-plugin-squeeze-images`.

There is also an [llms.txt](llms.txt) with a short summary and links to all documentation.

## What it does not do

- **Images only known at runtime**, such as `<img src={user.avatar}>`, and remote images. Use an image CDN for those.
- **Animated WebP and PNG.** They are left as they are. Animated GIFs are converted.
- **Angular.** Its build does not use Vite. [Why](docs/frameworks.md#angular).
- **Astro, Markdown and MDX files.** Images in components they use are processed.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The source code is public under the [Business Source License 1.1](LICENSE):

- **Free** for you and for companies with up to US $1 million a year and up to 100 people.
- **Larger companies** need a [company license](docs/license.md#buy-a-company-license).
- You cannot offer the plugin, or a copy of it, as a competing product.
- Each version changes to the MIT license four years after its release.

[The license in simple words](docs/license.md). Versions before 0.2.0 use the MIT license.
