# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- **Changed:** The plugin now needs Node.js 26 or later. Version 0.2.1 works with Node.js 22.12 or later
- Fixes the names of CSS and JavaScript files with Vue components that use `<style scoped>`. They depended on the folder of [`cacheDir`](docs/options.md#cachedir), so CI and your computer could create different names. When you update, the names of these files change once
- Fixes the names of JavaScript files with JSX and Svelte components that show several images. They depended on which image was ready first, so two builds of the same code could create different names. When you update, the names of these files can change once
- Fixes builds with Vite 8.4 or later that stopped with `Unable to get file name for unknown file` when CSS has a URL with a query or fragment, such as `url(./photo.png?v=2)` or `url(./sprite.svg#icon)`. These URLs stay as they are
- Fixes backgrounds such as `url(/sprite.svg#icon)` with a file in the `public` folder and [`svg: true`](docs/options.md#svg). They lost the part after the `#`
- Fixes `build.manifest` and `build.ssrManifest` when a stylesheet uses an image in a background and also in a place that the plugin does not change, such as `border-image`. The original was missing from the lists, although the CSS still needs it

## 0.2.1

- **Changed:** The plugin is now free for companies with up to US $500,000 a year and up to 50 people, instead of US $1 million and 100 people. Larger companies need a [license](docs/license.md#prices), from US $49 a month. Version 0.2.0 keeps its limits

## 0.2.0

A new license, and better looking and smaller output with new defaults. Read the first six points before you update.

- **Changed:** The license is now the [Business Source License 1.1](LICENSE) instead of MIT. The plugin stays free for people and for companies with up to US $1 million a year and up to 100 people. Larger companies need a [company license](docs/license.md)
- **Changed:** The package is now called `@squeezekit/vite-plugin-squeeze-images` instead of `@squeezekit/vite-plugin-image`, and the plugin `squeezeImages()` instead of `image()`. Remove the old package, install the new one, and change the import in your Vite config. The names of options and environment variables stay the same
- **Changed:** `formats` is now `'auto'` and follows Vite's `build.target`. By default that is AVIF with WebP as the fallback, and no JPEG or PNG. Use `formats: ['avif', 'webp', 'original']` to get the old behavior
- **Changed:** Builds use a better quality for AVIF, compare each file with your image, and raise the quality when details get lost. AVIF files are about 20% larger, and the first build takes 5 to 10 times longer. Use `effort: 'high'` for faster builds that look the same, or `effort: 'balanced'` to get the old behavior. Encoded images are cached as before
- **Changed:** Dev shows the same markup as a build and encodes images when the browser asks for them. Use `effort: { dev: false }` to get the old behavior
- **Changed:** GIF files are converted, and animated ones become animated WebP. Use `exclude: '**/*.gif'` to get the old behavior
- Adds [`app`](docs/options.md#app) for mobile apps, for example with Capacitor. Each image becomes one small file
- Works in Rolldown and Rollup [without Vite](docs/frameworks.md#rolldown-and-rollup-without-vite), and in tools such as tsdown
- Follows more of [Vite's build settings](docs/how-it-works.md#vites-build-settings):
  - Images that Vite puts into the page, because of `assetsInlineLimit` or in library mode, become one small version. Before, `assetsInlineLimit` was ignored in markup
  - Backgrounds in CSS work with `renderBuiltUrl`, with a `base` on a CDN or with spaces, and in `iife` files
  - Browsers in `build.cssTarget` count for all images. This includes the old browsers of `@vitejs/plugin-legacy` 8.2.5 or later
  - Server builds use the target of the client
- Creates no `<picture>` when one format is enough for all browsers
- Adds [`svg`](docs/options.md#svg) to make SVG files smaller with SVGO
- Creates the same AVIF files on every computer. Before, the number of CPU cores changed the files and their names
- Adds [`effort`](docs/options.md#effort) with the levels `'fast'`, `'balanced'`, `'high'`, `'best'` and `'paranoid'`. The last three protect details, and `'paranoid'` also tries many settings for each image
- Drawings and screenshots become lossless WebP files when that is smaller
- Adds JPEG XL as a [format](docs/options.md#formats) for versions of sharp that can write it
- Warns about WebP and AVIF sources that were compressed before. Turn it off with [`sourceWarning: false`](docs/options.md#sourcewarning)
- Adds [`dropLarger`](docs/options.md#droplarger) to keep formats that save nothing, and does not encode all widths of a format that is dropped
- Adds [`refreshCache`](docs/options.md#refreshcache) to encode all images again
- Hides the `<source>` elements it creates, so `display: contents` keeps flex and grid layouts intact without extra CSS. You can remove the rule `picture > source { display: none }` that 0.1.1 asked for
- Says in the report when a server build does not write the image files, and links to [the recipe](docs/recipes.md#prerendered-and-server-rendered-sites)
- Removes imports of images that nothing uses any more, so the original is not copied to the output
- `build --watch` and dev notice when an image in a component changes, and `build --watch` also in HTML
- Creates all favicons from the `<link rel="icon">` in HTML files: `favicon.ico`, PNG files, an `apple-touch-icon` and icons for web app manifests. Icons you already have are kept. Change it with the new [`favicon`](docs/options.md#favicon) option, or turn it off with `favicon: false`

## 0.1.1

Better documentation. The output of the plugin does not change. Published as `@squeezekit/vite-plugin-image` under the MIT license.

- Fixes the `display: contents` recipe for flex and grid layouts. It also needs `picture > source { display: none }` in your CSS
- Explains images on prerendered and server-rendered pages
- Adds the install commands for pnpm, Yarn and Bun, and a better way to install the AI skill

## 0.1.0

First version. Published as `@squeezekit/vite-plugin-image` under the MIT license.

- Turns `<img>` tags in HTML, JSX, Vue and Svelte into `<picture>` elements with AVIF, WebP and several widths
- Adds missing formats and widths to an existing `srcset` or `<picture>`
- Adds AVIF and WebP versions of CSS backgrounds with `image-set()`
- Settings through plugin options, environment variables and `data-srcset-*` attributes
- Editor completion for options and attributes
