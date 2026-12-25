---
name: squeezekit-image
description: Set up, configure and debug @squeezekit/vite-plugin-squeeze-images, a Vite plugin that turns images into responsive AVIF and WebP markup (picture, srcset, sizes) at build time. Use it when a project built with Vite or Vite+ needs smaller or responsive images, a better srcset, AVIF or WebP files, favicons for all devices, a better LCP or faster image builds, and when the code mentions @squeezekit/vite-plugin-squeeze-images or data-srcset attributes.
---

# SqueezeKit image plugin

`@squeezekit/vite-plugin-squeeze-images` finds the images in HTML, JSX/TSX, Vue, Svelte and CSS during `vite build`. It writes AVIF and WebP files in several widths, and replaces each `<img>` with a `<picture>`. JPEG and PNG are only created when the browsers in `build.target` need them. The source code keeps its plain `<img>` tags.

## Set it up

1. Check the requirements: Vite 8 or later (or Vite+) and Node.js 22.12 or later. Do not install it with an older Vite.
2. Install it: `npm install -D @squeezekit/vite-plugin-squeeze-images`, or the same with the package manager of the project. Tell the user about the license: it is free for people and for companies with up to US $1 million a year and up to 100 people, and larger companies need a [company license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
3. Add it to the Vite config, next to the plugins that are already there. The order does not matter.

   ```ts
   import { defineConfig } from 'vite'
   import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

   export default defineConfig({
     plugins: [squeezeImages()],
   })
   ```

4. Make sure the CSS has `height: auto` for images whose width it sets. The plugin adds `width` and `height` attributes, and without this rule images look stretched.
5. Search the CSS for selectors that break when an `<img>` gets a `<picture>` around it: `> img`, `+ img`, `img:first-child`, and images that are flex or grid items. Use descendant selectors. For flex and grid items, use `squeezeImages({ pictureAttributes: { style: 'display: contents' } })`.
6. Run the build and read the summary. Use `squeezeImages({ report: 'verbose' })` to see why images were skipped.

Start without options. The defaults suit most sites.

## Write images so the plugin finds them

- Use a constant path or an imported file: `src="./hero.jpg"`, `src="/hero.jpg"` for `public/`, or `src={hero}` after `import hero from './hero.jpg'`.
- Images that are only known at runtime (`src={user.avatar}`) and remote images are skipped. Do not try to work around this; suggest an image CDN.
- In JSX, put spreads before `src`: `<img {...props} src={hero} />`.
- Add a `sizes` attribute when an image does not fill the screen. This often saves more than any option: `sizes="(min-width: 800px) 50vw, 100vw"`.
- Put the original PNG or JPEG into the project. WebP and AVIF files work too, but converting them again loses quality, and the build warns about it. Never convert images by hand first.
- Do not write `<picture>`, `srcset` or AVIF imports by hand for new images.

## Improve an existing `srcset`

Leave the markup as it is. By default, missing formats and widths are added, and the `sizes` and `media` of the author are kept. Set `existing: 'formats-only'` to keep the exact widths, or `existing: 'skip'` to leave such images alone.

## Favicons

One `<link rel="icon" href="./src/logo.svg" />` in an HTML file is enough. The build adds `favicon.ico`, a PNG with 192 pixels, an `apple-touch-icon` and a copy at `/favicon.ico`. It also adds icons to a manifest in `public/` that has none.

- Link to an SVG, or to a PNG with at least 512 pixels. Do not create other sizes by hand and do not install a favicon generator.
- Existing icons are kept. If a site has an old set of generated icons, suggest removing all but the best source, including `public/favicon.ico` and `public/apple-touch-icon.png`. Ask before you delete them.
- If the logo has transparent parts, set `favicon: { background: '#…' }` to a color that suits it. For a colored square with round corners, use its color and `padding: 0`.
- Only links in HTML files are processed, not those in components or in `app.html` of SvelteKit.

## Mobile apps

If the project has a `capacitor.config` file, the build goes into an app, and every file makes it larger. Set `app: true`. If the project is also a website, run the build of the app with `SQUEEZEKIT_IMAGE_APP=1` instead, before `npx cap sync`. Move images from `public/` next to the code, because Vite copies that folder into the app as it is. Do not use the plugin for app icons and splash screens; `@capacitor/assets` creates those.

## Choose settings

| Goal                                  | Setting                                                                |
| ------------------------------------- | ---------------------------------------------------------------------- |
| A mobile app, such as Capacitor       | `app: true`, or `SQUEEZEKIT_IMAGE_APP=1` for one build                 |
| Faster builds                         | `effort: 'high'`, then `'balanced'`, fewer `widths`, and a cache in CI |
| Photos look smooth or blurry          | Remove `quality` from `encode` and use `effort: 'high'` or `'best'`    |
| The smallest files, at any cost       | `effort: 'paranoid'`                                                   |
| JPEG or PNG fallbacks                 | `formats: ['avif', 'webp', 'original']`                                |
| Smaller SVG files                     | `npm install -D svgo`, then `svg: true`                                |
| Leave GIF files alone                 | `exclude: '**/*.gif'`                                                  |
| No encoding in dev                    | `effort: { dev: false }`                                               |
| No warning about compressed sources   | `sourceWarning: false`                                                 |
| Better quality                        | `encode: { avif: { quality: 60 } }`                                    |
| Skip some images                      | `exclude: '**/logos/**'`, or `data-srcset-ignore` on the `<img>`       |
| Other widths or quality for one image | `data-srcset-widths="400,800"`, `data-srcset-quality="70"`             |
| Other formats for one image           | `data-srcset-formats="webp,original"`                                  |
| Leave favicons alone                  | `favicon: false`, or `data-srcset-ignore` on the `<link>`              |
| No build failure for a damaged image  | `onError: 'warn'`                                                      |
| Turn it off for one build             | environment variable `SQUEEZEKIT_IMAGE_DISABLE=1`                      |

Read [references/options.md](references/options.md) for every option, its type and default, and the environment variables. Do not guess option names: a wrong one stops the build.

## Common mistakes

- Adding the plugin to an Angular project. `ng build` does not use Vite, so nothing happens. Suggest `NgOptimizedImage`.
- Passing flags such as `vite build --formats webp`. Vite rejects flags it does not know. Use the config or an environment variable.
- Expecting optimized CSS backgrounds or favicons in `vite dev`. Those are only created in a build.
- Adding `'jxl'`. sharp 0.35 from npm cannot write JPEG XL, and the build stops. Never use it as the last format.
- Thinking that `'original'` copies the file. It keeps the format, and compresses the image again in all widths. Use `data-srcset-ignore` to publish a file exactly as it is.
- Missing images (404) on prerendered or server-rendered pages. A Vite server build writes no assets by default, and the report says so. Set `build.ssrEmitAssets: true` there and copy its `assets` folder into the client output. Use a full path such as `/sub/` as `base`, because `./` does not work in a server build.
- Reporting a missing format as a bug. A format is left out when it is not smaller than the ones after it.
- Adding queries such as `?w=400`. They belong to vite-imagetools, and the image is skipped.
- Caching `node_modules/.cache` in CI together with `npm ci`, which deletes it. Set `SQUEEZEKIT_IMAGE_CACHE_DIR` to a folder outside `node_modules` and cache that.

## Check the result

After a build, look for `<picture>` in the output and for `.avif` files in the assets folder. In a browser, `document.querySelector('img').currentSrc` should end in `.avif`, with a width that suits the screen.
