# Existing `srcset` and `<picture>`

The plugin improves responsive images that you wrote by hand. Your `sizes`, your media queries and your choice of images stay as they are. The [`existing`](options.md#existing) option decides how much is added.

With [automatic formats](options.md#formats), WebP versions take the place of your JPEG and PNG files when all your target browsers support them. To keep your files as the fallback, use `formats: ['avif', 'webp', 'original']`.

## `srcset` with widths

```html
<img src="./a-1600.jpg" srcset="./a-800.jpg 800w, ./a-1600.jpg 1600w" sizes="50vw" alt="" />
```

With `'extend'`, this image gets:

- AVIF and WebP versions of both files
- the missing widths 480 and 1200 in every format, made from the largest file

A width is not added when you already have one within 10% of it. No widths are added at all when your files have different proportions, because then they are probably different crops, or when the number in the `srcset` does not match the real width of the largest file.

If your `srcset` has no `sizes`, none is added. Browsers treat that as `100vw`, and changing it could change your layout. In that case it is worth adding one yourself.

## `srcset` for high-density screens

```html
<img src="./logo.png" srcset="./logo@2x.png 2x" alt="" />
```

Every file gets AVIF and WebP versions. The descriptors stay the same, and `src` is used as the `1x` version.

## `<picture>`

```html
<picture>
  <source media="(min-width: 800px)" srcset="./wide.jpg" />
  <img src="./square.jpg" alt="" />
</picture>
```

Each media query gets its own AVIF and WebP versions. If you already offer some formats, or your `<source>` has a `type`, your files stay and only the missing formats are added, in the order of the [`formats`](options.md#formats) option.

No `width` and `height` are added to a `<picture>` with media queries, because the proportions may differ.

## What is left alone

- A `srcset` where at least one file is remote or missing
- A `<picture>` whose children depend on a condition or a loop, such as `{wide && <source … />}` in JSX or `v-if` in Vue

Use [`report: 'verbose'`](options.md#report) to see the reason for each image.
