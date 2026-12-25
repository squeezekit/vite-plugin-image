# HTML, React, Vue, Svelte, CSS and apps

The plugin finds images in your source files, so it needs to know at build time which file an image is. In short:

| You write                         | HTML | React | Vue | Svelte |
| --------------------------------- | ---- | ----- | --- | ------ |
| `src="./a.jpg"`                   | Yes  | Yes   | Yes | Yes    |
| `src="/a.jpg"` (from `public/`)   | Yes  | Yes   | Yes | Yes    |
| `src="@/a.jpg"` (an alias)        | No   | Yes   | Yes | Yes    |
| `import a from './a.jpg'` and `a` |      | Yes   | Yes | Yes    |
| A value computed at runtime       |      | No    | No  | No     |

## HTML

All `<img>` and `<picture>` elements in your HTML entry files are processed, including those inside `<noscript>` and `<template>`. Add `vite-ignore` or `data-srcset-ignore` to an element to skip it.

A `<link rel="icon">` becomes [a complete set of icons](favicon.md).

Backgrounds in a `<style>` element or a `style` attribute are not processed. Move them to a CSS file.

## React and other JSX

```tsx
import hero from './hero.jpg'

export function Hero({ title }: { title: string }) {
  return <img src={hero} alt={title} className="hero" />
}
```

A relative `src="./hero.jpg"` works as well. Vite alone does not support that in JSX; the plugin adds the import for you, in dev too.

- `key` moves to the new `<picture>`. `ref`, `className` and event handlers stay on the `<img>`.
- `<img src={hero} {...props} />` is skipped, because the props could replace `src`. `<img {...props} src={hero} />` works, but gets no `width` and `height`.
- Your own components, such as `<Image src="…">`, are not touched. Put the `<img>` with a fixed source where it is used, or accept a ready-made element as a prop.

## Vue

```vue
<script setup>
import hero from './hero.jpg'
</script>

<template>
  <img src="./hero.jpg" alt="" />
  <img :src="hero" alt="" />
</template>
```

- `v-if`, `v-else`, `v-for`, `key` and slot attributes move to the new `<picture>`.
- Images are only recognized in imports from `<script setup>`.
- Do not turn off `transformAssetUrls` in the Vue plugin. Generated files are resolved with it.
- Pug templates are not processed.

## Svelte

```svelte
<script>
  import hero from './hero.jpg'
</script>

<img src="./hero.jpg" alt="" />
<img src={hero} alt="" />
```

A relative `src="./hero.jpg"` works in dev and in builds. Svelte alone would need an import for it.

## CSS

```css
.hero {
  background: #222 url('./hero.jpg') center / cover;
}
```

becomes:

```css
.hero {
  background: #222 url('/assets/hero.webp') center / cover;
  background: #222
    image-set(url('/assets/hero.avif') type('image/avif'), url('/assets/hero.webp') type('image/webp'))
    center / cover;
}
```

Browsers without support for `image-set()` with `type()` use the first line. Vite still copies `hero.jpg` to the output, but no page loads it.

This works for CSS, Sass, Less, Stylus and CSS Modules, for files loaded with `@import` or `@use`, and for `<style>` in Vue and Svelte components. CSS cannot choose an image by width, so backgrounds only get new formats and keep their size. Declarations that already use `image-set()`, custom properties (`--hero: url(…)`) and CSS imported with `?inline` are left alone.

## Frameworks based on Vite

SvelteKit, React Router and others compile components with Vite, and the plugin processes those the same way. Add it next to the plugin of the framework:

```js
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [sveltekit(), squeezeImages()],
})
```

These frameworks create their HTML themselves, so images and favicons in HTML templates such as `app.html` are not processed.

We tried version 0.1.0 with small apps in SvelteKit 3 and React Router 8, but there are no automatic tests for frameworks yet, and we have not tried others such as Nuxt. If something does not work, please [open an issue](https://github.com/squeezekit/vite-plugin-squeeze-images/issues).

## Mobile apps with Capacitor

Capacitor puts the output of `vite build` into an app. Turn on [`app`](options.md#app) for that build, so each image becomes one small file instead of many:

```bash
SQUEEZEKIT_IMAGE_APP=1 npx vite build
npx cap sync
```

If the project is only an app, write `squeezeImages({ app: true })` into the Vite config instead. In our small test project, the images went from 441 kB to 30 kB, without the original in `public/`.

- **Import images or use relative paths.** Everything in `public/` is copied into the app, also when a smaller version exists. The build lists those files.
- **Choose the phones you support.** Vite's default output needs iOS 16.4 and Chrome 111. Capacitor 9 also runs on iOS 16.0, and on Android with a WebView from version 60. Set [`build.target`](https://vite.dev/config/build-options.html#build-target) to what you support, such as `['chrome111', 'ios16.4']`, and [`android.minWebViewVersion`](https://capacitorjs.com/docs/config) to the same version of Chrome. With `ios16` in the target, images become WebP instead of AVIF.
- **Tablets** have more pixels than phones. Use `widths: [2400]` if large images look soft there.
- **App icons and splash screens** are not a part of the web build. [`@capacitor/assets`](https://github.com/ionic-team/capacitor-assets) creates them.

We tried this with Capacitor 9.2 in the iOS 27 simulator. We have not run it on an Android device yet.

## Vite+

Vite+ contains Vite, so there is nothing special to do:

```js
import { defineConfig } from 'vite-plus'
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default defineConfig({
  plugins: [squeezeImages()],
})
```

We tried `vp build`, `vp dev` and `vp pack` with version 1.12.

## Rolldown and Rollup without Vite

The plugin also works in Rolldown and Rollup, and in tools that use them, such as tsdown and `vp pack`. This is for libraries of components. Vite has to be installed, but does not run.

```js
// rolldown.config.js
import squeezeImages from '@squeezekit/vite-plugin-squeeze-images'

export default {
  input: 'src/index.jsx',
  external: [/^react/],
  plugins: [squeezeImages()],
}
```

- Images in JSX, Vue and Svelte components are processed. HTML files, CSS and favicons need Vite.
- Only imports in processed `<img>` elements work. For other imports of images, add a plugin that loads them.
- Rollup cannot read JSX. Put the plugin that compiles it after this one.
- The plugin uses the types of Vite, which fit Rolldown but not Rollup. In a `rollup.config.ts`, write `squeezeImages() as never`.
- The formats follow Vite's default target. Use [`formats`](options.md#formats) to change them.
- Scripts find their images with `import.meta.url`, so use the output format `es`.

In [library mode](https://vite.dev/guide/build.html#library-mode), Vite puts all images into the scripts and stylesheets of the library. The plugin then uses one small version of each image.

## Angular

Angular is not supported. `ng build` uses esbuild, and Vite is only its [server for development](https://angular.dev/tools/cli/build-system-migration), so Vite plugins never see your templates. For Angular, use [`NgOptimizedImage`](https://angular.dev/guide/image-optimization) with an image CDN.
