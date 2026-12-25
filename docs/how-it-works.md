# How it works

The plugin rewrites source files before Vite and your framework see them. It does not invent URLs: it writes image files into a cache folder and refers to them like you would refer to your own files. Vite then adds hashes, applies `base` and copies them to the output.

## For each image in markup

1. **Find it.** HTML is parsed with parse5, JSX with Vite's own parser, and Vue and Svelte files with the compiler from your project.
2. **Resolve it.** The `src` or `srcset` has to lead to a file on disk. Otherwise the image is skipped, and the reason goes into the report.
3. **Plan it.** The plugin decides on formats and widths, taking into account what you already wrote.
4. **Encode it.** sharp creates the files. EXIF rotation is applied, colors are converted to sRGB, and metadata such as the location of a photo is removed. The largest width comes first. A format that saves nothing there is dropped, and its other widths are not encoded.
5. **Write it.** Only the attributes that change are replaced. If any step fails, the element stays exactly as it was.

## Backgrounds in CSS

CSS needs a different way, because `@import` and Sass files only exist as a whole after Vite has compiled them.

1. After Vite has compiled a stylesheet, the plugin adds a marker to the URLs of local images in backgrounds, such as `hero.jpg#sqk-1a2b3c4d`. The marker contains a fingerprint of your options. If you change them, the CSS file gets a new hashed name, and visitors do not keep an old one that refers to deleted images.
2. When Vite writes the output, the plugin replaces each marked declaration with a plain one and an `image-set()` one. This happens after minification, because minifiers would remove the plain one, which older browsers need.

## Favicons

The plugin finds the icon links of an HTML file and draws the missing sizes from the best one. New links point to files in the cache, like those of images. Two things have no link in the HTML that Vite could follow, so the plugin adds them when Vite writes the output: the copy at `/favicon.ico`, and the icons in a web app manifest.

## Vite's build settings

The plugin follows your Vite config. You do not have to repeat any of it in the plugin options.

| Setting                                          | What the plugin does                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `build.target`, `build.cssTarget`                | Chooses [formats](options.md#formats) that these browsers can show.                                            |
| `build.assetsInlineLimit`                        | An image that Vite would put into the page becomes one small version there, without a `srcset`.                |
| `build.lib`                                      | The same, because Vite puts all images into the files of a library.                                            |
| `base`, `experimental.renderBuiltUrl`            | All new URLs follow them, also in CSS.                                                                         |
| `build.assetsDir`, `assetFileNames`              | New files get names like all others.                                                                           |
| `build.cssCodeSplit`, `cssMinify`, `transformer` | Backgrounds are changed after all of them. This also works for CSS that Vite puts into an `iife` file.         |
| `build.manifest`, `ssrManifest`                  | Lists the images that pages really load.                                                                       |
| `build.watch`                                    | A changed image starts a new build.                                                                            |
| `build.ssr`, `environments`                      | Servers get the same markup as the client. See [the recipe](recipes.md#prerendered-and-server-rendered-sites). |

For an image that becomes a part of the page, Vite looks at the size of the original. The plugin only does more when a single file is left: then it is put into the page if it is smaller than the limit.

There are four cases where images in CSS stay as they are:

- Vite puts an image into the CSS, and you use [`include` or `exclude`](options.md#include). The plugin cannot tell which file it was.
- Vite puts an SVG into the CSS. Vite makes it a little smaller itself.
- The URL points to a part of an SVG, such as `sprite.svg#icon`, or has a query, such as `photo.png?v=2`. Images in the `public` folder are converted even with a query.
- The output format is `iife` and `base` is `''` or `'./'`. There, a script creates the URL when it runs.

## The cache

The name of a cached file depends on the content of the image, the format, the width, the encoder settings, the effort and the version of sharp. When any of these changes, a new file is created. That means the cache is never outdated, and you can share it between machines and branches.

## File names and browser caches

Vite puts a hash of the content into the name of each file: `photo.jpg` becomes `photo-800w-Cls4-Y9C.avif`. When you change the image, the name changes, and browsers load the new file. When nothing changes, the name stays the same, and visitors keep the file they have.

For this to work, the same image has to give the same bytes on every computer. The AVIF encoder creates different files depending on how many CPU threads it uses, so the plugin always uses four. This setting of sharp counts for the whole Vite process.

The folder of the cache does not change names either. There is one exception: with `build.minify: false`, Rolldown writes the path of each module into your scripts as a comment, and that includes files in the cache.

A new version of sharp or of this plugin can create other files, and then the names change once.

To turn the hashes off, set [`assetFileNames`](https://rolldown.rs/reference/OutputOptions.assetFileNames) to `'assets/[name][extname]'` in `build.rolldownOptions.output`. Then your server has to tell browsers when to load a file again.

## In dev

Images get the same `<picture>`, widths and dimensions as in a build, so CSS problems show up early. The files are named but not created. When the browser asks for one, the plugin encodes it with less [effort](options.md#effort), keeps it in the cache and sends it with an `ETag`. A page only waits for the few files the browser needs.

There are two differences to a build. The sizes of files are not known yet, so formats that save nothing are listed too. Backgrounds in CSS and favicons stay as you wrote them.

With [`effort: { dev: false }`](options.md#effort), nothing is encoded, and images show your own files inside of the `<picture>`.

## How details are protected

With the efforts `'high'`, `'best'` and `'paranoid'`, the plugin decodes each new file and compares it with your image. The result is a number, and 1 means that both are the same. A file needs at least 0.978. We chose this value by looking at enlarged parts of faces, landscapes, paintings, drawings, text and noise. AVIF with quality 55, and WebP and JPEG with 80, reach it for most images.

The number is based on SSIM and follows what people notice:

- It counts how strong a texture is more than its exact pattern. A blurred meadow is bad, but nobody checks each blade of grass.
- Half of the size counts more than single pixels, because nobody looks at those.
- Very weak noise does not count, and neither do fine changes of color. The eye hardly sees them, but they would make dark photos much larger.
- The worst parts of the image count as much as the average, so a damaged face in front of a clear sky is found.
- Skin is a special case. What makes it look painted is as weak as noise, so no such number finds it. That is why AVIF starts with quality 55 here, and not with 50.
- Images with more than 8 million pixels are compared at a smaller size. This saves time and memory.

When a file is not good enough, the plugin raises the quality until it is. If no quality helps, it uses a lossless file, or a JPEG with full color detail.

## The paranoid search

With `effort: 'paranoid'`, the plugin first creates the same file as with `'best'`. Then it looks for the lowest quality number that looks as good, for all combinations of encoder settings that can help. It does this with less effort first. The best two to four are encoded with the highest effort, and the smallest file wins.

This comparison is stricter: each pixel counts. Otherwise the search would find files that only just pass.
