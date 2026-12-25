# Troubleshooting

Start with `squeezeImages({ report: 'verbose' })`. It lists every image the plugin found, and why it left some alone.

## Images are stretched

Your CSS sets the width of the image, and the new `height` attribute sets the height. Add `height: auto`:

```css
img {
  max-width: 100%;
  height: auto;
}
```

If you cannot change the CSS, use [`dimensions: false`](options.md#dimensions).

## The layout changed

The `<img>` is now inside a `<picture>`.

- Selectors with `>` or `+` next to `img` no longer match. Use a descendant selector, such as `.card img`.
- In flex and grid layouts, use [`display: contents`](recipes.md#images-in-flex-and-grid-layouts).

`vite dev` creates the same markup as a build, so you can find these problems there.

## Images are missing on server-rendered pages

The HTML points to files that do not exist (404), and the report of the server build says that it does not write the image files. The component probably only runs on the server. [This recipe](recipes.md#prerendered-and-server-rendered-sites) shows how to add them.

## An image is not processed

| Reason in the report                         | What to do                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `src is only known at runtime`               | Import the image and use the imported name directly, without a function or a condition.       |
| `a spread after src may override it`         | Put the spread before `src`: `<img {...props} src={hero} />`.                                 |
| `file not found`                             | Check the path. It is relative to the file you write it in, or starts with `/` for `public/`. |
| `not a relative, public or aliased path`     | Write `./hero.jpg` instead of `hero.jpg`.                                                     |
| `SVG files need the "svg" option`            | Install SVGO and turn on [`svg`](options.md#svg).                                             |
| `animated image`                             | Nothing. Of all animated images, only GIF files are converted.                                |
| `smaller than minSize`                       | Lower [`minSize`](options.md#minsize) if you really want this.                                |
| `has a query that another plugin may handle` | Remove the query, for example `?w=400`, if no other plugin needs it.                          |
| `existing srcset, and "existing" is "skip"`  | Change the [`existing`](options.md#existing) option.                                          |

For favicons:

| Reason in the report                                  | What to do                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| `an ICO file is too small to create other icons from` | Link to an SVG or a large PNG instead.                             |
| `the icon is smaller than 180px`                      | Use a larger file. Icons are never upscaled.                       |
| `icons with a media attribute`                        | Nothing. The plugin does not change icons for light and dark mode. |
| `the manifest already has icons`                      | Nothing, or remove `icons` from the manifest to get new ones.      |

An image that does not appear in the report at all is not in a file type the plugin reads. See [the overview](frameworks.md).

## The icon on a phone has a white border

The icon has transparent parts, and phones need a background there. [Choose the color and the space around it](favicon.md#icons-on-home-screens).

## The old favicon is still there

Browsers keep favicons for a long time, also after a reload. Test in a private window. Phones only load a new icon when you add the site to the home screen again.

## A format is missing

The plugin leaves out a format when its largest version is not smaller than the one in a later format. This is common for small PNG graphics and for images that are already heavily compressed. The browser would only download more.

## I need JPEG or PNG files

By default the plugin creates AVIF and WebP, because all browsers in Vite's default `build.target` support WebP. Add the format of your file with [`formats: ['avif', 'webp', 'original']`](options.md#formats), or only for one image with `data-srcset-formats="avif,webp,original"`.

## This image was already compressed

This warning is about WebP and AVIF files in your project that lost quality before. The plugin converts them too, but starting from the original PNG or JPEG gives better and often smaller files. If you do not have it, turn the warning off with [`sourceWarning: false`](options.md#sourcewarning).

## `"jxl" needs a version of sharp that can write JPEG XL`

sharp 0.35 from npm cannot do that. Remove `'jxl'` from [`formats`](options.md#formats) until you use a version that can.

## The browser loads a larger file than expected

- High-density screens need two or three times as many pixels as the image is wide on the page.
- Without a `sizes` attribute, the browser assumes the image fills the screen up to its original width. [Add one](getting-started.md#5-tell-the-browser-how-large-your-images-are).
- Browsers prefer a larger version that is already in their cache. Test in a private window.

## The build is slow

Only the first build encodes all images, and by default it takes its time to make them small. If every build is slow, the cache does not survive between builds, which is normal in CI. [Keep it there too](recipes.md#cache-images-in-ci), or [make builds faster](recipes.md#make-builds-faster).

Vite may print a `PLUGIN_TIMINGS` warning that names this plugin. During a first build that is expected.

## Colored text looks dull in WebP

WebP stores colors at half of the size, so thin red or purple letters lose some of their color. AVIF does not have this problem, and most browsers load that. If you need better WebP files, set `encode: { webp: { smartSubsample: true } }`. They get about 4% larger. For single images with text, `encode: { webp: { lossless: true } }` in a [second instance](recipes.md#different-settings-for-photos-and-screenshots) keeps every pixel.

## `Unknown option` when I pass a flag to `vite build`

Vite only accepts its own flags. Use `vite.config.ts` or an [environment variable](options.md#environment-variables).

## sharp cannot be installed or loaded

sharp comes with prebuilt files for each system. If `node_modules` was copied from another system, for example into a Docker image, install again there. See [sharp's installation guide](https://sharp.pixelplumbing.com/install/).
