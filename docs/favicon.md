# Favicons

Browsers, phones and search engines all want the icon of your site in their own format and size. Link to one good file, and the plugin creates the others.

You write:

```html
<link rel="icon" href="./src/logo.svg" />
```

After a build, your page has:

```html
<link rel="icon" href="/assets/favicon-C5QgU2t3.ico" sizes="16x16 32x32 48x48" />
<link rel="icon" type="image/png" sizes="192x192" href="/assets/icon-192-BbjmX3NU.png" />
<link rel="icon" href="/assets/logo-Bz4i8Vbn.svg" />
<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon-u74nibE4.png" />
```

This works for `<link>` elements in HTML files. There is nothing to turn on.

## What you get

| File                                            | For                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| Your SVG                                        | Tabs in current browsers. It is sharp at every size and can support dark mode.  |
| `favicon.ico` with 16, 32 and 48 pixels         | Safari, which prefers it, older browsers and Google Search, which reads no SVG. |
| PNG with 192 pixels                             | Android, and everything else that wants a large icon.                           |
| `apple-touch-icon.png` with 180 pixels          | The home screen of iPhones and iPads.                                           |
| PNG with 192 and 512 pixels, and a maskable one | Installed web apps, [if you have a manifest](#web-app-manifests).               |

There is also a copy at `/favicon.ico`, because some programs ask for that address without reading your HTML.

Browsers only download the icons they use, so more links do not make the page heavier.

## Choose a good source

- **An SVG is best.** It can be drawn at any size. A square one with a `viewBox` works best.
- **A PNG should have at least 512 pixels.** Icons are never upscaled, so a small file gives you fewer icons. A PNG that is larger than needed is replaced: visitors do not download your 2000 pixel logo for a tab.
- **An ICO file is not enough** to create other icons.

Icons that are not square get transparent space on two sides.

## Icons on home screens

iOS makes transparent parts of an icon black, and Android cuts icons into circles and other shapes. For these two, a transparent icon gets a white background and some space around it. Choose your own color like this:

```ts
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages({ favicon: { background: '#1d5fc4' } })],
})
```

If your logo is already a colored square with round corners, use its color and no space. The phone then makes the round corners:

```ts
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

squeezeImages({ favicon: { background: '#1d5fc4', padding: 0 } })
```

An icon without any transparency fills the whole square already and is used as it is. Keep important parts away from its edges, because Android may cut them off.

## Icons you already have

The plugin keeps them and adds what is missing:

- With a link to an ICO file, or with `public/favicon.ico`, no other ICO file is created.
- With a link to an `apple-touch-icon`, or with `public/apple-touch-icon.png`, that one is used. When it is an SVG, which iOS cannot read, it is converted.
- PNG files with more pixels than their link promises are made smaller.
- When a link has a `media` attribute, for example for dark mode, all icons stay as they are.

To leave the icons of one page alone, add `data-srcset-ignore` to one of the links. To turn icons off everywhere, use [`favicon: false`](options.md#favicon).

## Web app manifests

When a page links to a manifest in `public/` that has no `icons`, the plugin adds them:

```html
<link rel="manifest" href="/site.webmanifest" />
```

It does not change a manifest that already lists icons, and does not create one. A manifest also decides how your site opens after someone installs it, and only you know that.

## Limits

- Icons in `<svelte:head>`, in React components and in templates such as `app.html` of SvelteKit are not processed.
- The icons are drawn without a browser. Scripts, web fonts and `prefers-color-scheme` in an SVG have no effect on the created files. The SVG itself is not changed, so dark mode still works where browsers support it.
- In dev, your page keeps its own icon. The others are only created in a build.
