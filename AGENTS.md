# Working on this repository

`@squeezekit/vite-plugin-squeeze-images` is a Vite plugin that rewrites images to responsive AVIF and WebP markup. This file is for people and AI agents who change the plugin. To use the plugin in a project, read `llms.txt`.

## Commands

```bash
npm install
npm test                             # all tests
npx vp test run test/html.test.ts    # one file
npm run check                        # formatting, lint and types
npm run fix                          # fix formatting and lint
npm run build                        # dist/, with tsdown
```

`node playground/images.mjs` creates the sample images. After that, `npx vite build playground/react` builds a playground.

Run `npm run check` and `npm test` before you say that something is done.

## Code

| File                | Task                                                                            |
| ------------------- | ------------------------------------------------------------------------------- |
| `src/index.ts`      | Entry. Returns three Vite plugins: markup, CSS marking, CSS output              |
| `src/options.ts`    | Option types with their editor documentation, defaults, validation, environment |
| `src/context.ts`    | What the transforms share in one build                                          |
| `src/resolve.ts`    | From a URL in the source to a file                                              |
| `src/srcset.ts`     | Reads `srcset` values                                                           |
| `src/picture.ts`    | Decides on formats, widths and `sizes`                                          |
| `src/targets.ts`    | Which formats the target browsers need                                          |
| `src/encoder.ts`    | sharp, the cache and the limit on parallel work                                 |
| `src/svg.ts`        | Makes SVG files smaller with SVGO from the user's project                       |
| `src/search.ts`     | Raises the quality until details stay, and the search with `effort: 'paranoid'` |
| `src/similarity.ts` | Measures how similar two images look                                            |
| `src/rewrite.ts`    | Edits an `<img>` or `<picture>`, the same for all file types                    |
| `src/favicon.ts`    | Completes the icon links of an HTML file and web app manifests                  |
| `src/icons.ts`      | Draws icons with sharp and packs ICO files                                      |
| `src/transforms/`   | One file per file type. Finds images and describes the syntax as a `Dialect`    |
| `src/standalone.ts` | Replaces what Vite does when Rolldown or Rollup runs the plugin alone           |
| `src/report.ts`     | What is printed after a build                                                   |
| `types/`            | Completion for `data-srcset-*` attributes, published as it is                   |

[docs/how-it-works.md](docs/how-it-works.md) explains the build steps.

## Rules

- Never create output URLs in markup. Refer to files in the cache with `?no-inline` and let Vite do the rest. This is what makes `base`, SSR and hashing work.
- Leave an element exactly as it was when something about it is not understood: throw `Skip` with a reason that helps the user. Real errors go to `context.fail`.
- Only change the attributes that need it. Use `magic-string` edits, and never print a whole syntax tree.
- Keep behavior that all file types share in `src/rewrite.ts`, not in a transform.
- `vue`, `svelte` and `svgo` are optional. Only load them from the user's project.
- Never delete files from the cache of a user.
- The license is BUSL-1.1, see [docs/license.md](docs/license.md). Do not call the project open source. Do not copy code from other projects, and only add dependencies with a permissive license such as MIT or Apache 2.0, because company licenses are sold.
- Do not change the terms in `LICENSE` below the parameters. The Business Source License forbids it.

## Things that are easy to get wrong

- Plugins do not see files loaded with `@import` in CSS. That is why CSS is only marked in `transform` and changed in `generateBundle`.
- `image-set()` has to be written after minification, or the minifier removes the line for older browsers.
- In production builds, Vue makes the id of scoped styles from the code of a component. That is why `src/transforms/vue.ts` writes `Encoder.shortName()` instead of the path of the cache, and `resolveId` finds the file. Vue only does this with `NODE_ENV=production`, and tests have to set that.
- `vue/compiler-sfc` caches parsed files, and compiling changes them. `src/transforms/vue.ts` passes its own `sourceRoot` to get a separate copy.
- New `<source>` elements are `hidden`. Without it, each one becomes an item in grid and flex layouts when the `<picture>` has `display: contents`. Write `hidden` without a value, because React leaves out `hidden=""`.
- Browsers prefer ICO, SVG or PNG in different situations. Read `docs/favicon.md` before you change the order or the attributes of icon links.
- `favicon.ico` is written twice: with a hash for the link, and as `/favicon.ico` for programs that do not read the HTML.
- The plugin can be used twice in one config. An instance must not process files that another one created, or remove its CSS markers and `data-srcset-*` attributes.
- More effort does not always give smaller files. AVIF 6 is often larger than 4 when both look the same. Compare files with the same `similarity()`, not with the same quality number, before you change `EFFORTS`.
- The bytes of an AVIF depend on the number of threads. `THREADS` in `src/encoder.ts` keeps them the same on every computer. Changing it changes the file names of all users.
- `similarity()` only compares, and encoders can trick it. Look at enlarged crops of photos, drawings and noise before you change it, `GOAL` or a setting of the paranoid search. The search needs `strict`, or it finds files with stains.
- We tried about 1,900 variants of `similarity()`, and none of them notices painted skin. `CAREFUL_AVIF_QUALITY` solves that. Check faces by eye when you change it.
- Raise `SEARCH_VERSION` when you change `similarity()` or `src/search.ts`. Otherwise users keep old files from their cache.
- Vite decides by the size of the original whether an image becomes a part of the page. `context.inlines` repeats that decision, and `?inline` or `?no-inline` makes sure that Vite does the same for the new file.
- In CSS, Vite has already inlined images when the plugin sees them. `shrinkInlined` encodes them again, and must not do it twice when the plugin is used twice.
- Read `target` and the inline limit from `config.environments.client`. A server build has its own target, and would create other markup.
- URLs in CSS can have any form because of `base` and `renderBuiltUrl`. Compare them with the names in the bundle, and never cut off a fixed prefix.
- Only `app` may remove originals from the output. On websites, a server or a manifest can still use them.
- Without Vite, `configResolved` never runs and `this.environment` does not exist. Check `standalone` before you use it.
- `rolldown` and `rollup` are only installed for `test/standalone.test.ts`.
- Run the tests in one process. They share `test/.tmp`.
- Images of a component are encoded at the same time and are ready in any order. Elements must not share anything that counts or collects in that order, so `Imports.forElements()` creates one list for each. `test/order.test.ts` checks this.
- Results must not depend on the speed or the number of cores. In `src/search.ts`, work that runs at the same time only sees what was known before it started, so `BATCH` is a constant.
- sharp 0.36 will write JPEG XL, but reject SVG and JPEG XL files as input by default. `src/icons.ts`, `src/svg.ts` and the paranoid search read them.
- In dev, files in the cache are named before they exist. `Encoder.prepare` creates the name, `resolveId` lets scripts import it, and a middleware encodes it. Vite resolves each import a second time without `?no-inline`.
- `sass` stays on version 1, because Vite 8.4 does not accept version 2. Vite 8.5 will.
- `vp pack` replaces Vite with the version inside Vite+. The package is built with `tsdown`, and tested with the real Vite.

## Documentation

- `docs/options.md` has to match `src/options.ts`, and `skills/squeezekit-image/references/options.md` has to be a copy of it. `test/docs.test.ts` checks both, and also types and links in all documents.
- Write short sentences in simple English.

## SqueezeKit packages

Other packages of the family follow the same conventions: `@squeezekit/vite-plugin-squeeze-<topic>` as name, `squeeze<Topic>()` as export, for example `squeezeImages()`, the option names `include`, `exclude`, `encode`, `cacheDir`, `concurrency`, `onError` and `report`, environment variables that start with `SQUEEZEKIT_<TOPIC>_`, the cache in `node_modules/.cache/squeezekit/<topic>`, and `squeezekit-<topic>` as skill name.
