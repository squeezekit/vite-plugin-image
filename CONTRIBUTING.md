# Contributing

Thank you for helping! For a larger change, please open an issue first, so we can agree on the direction.

## Setup

You need Node.js 22.18 or later.

```bash
npm install
npm test
npm run check
```

| Command         | What it does                                              |
| --------------- | --------------------------------------------------------- |
| `npm test`      | Runs all tests. Most of them build small sites with Vite. |
| `npm run check` | Checks formatting, lint rules and types.                  |
| `npm run fix`   | Fixes formatting and simple lint problems.                |
| `npm run build` | Builds the package into `dist/`.                          |

The project uses [Vite+](https://viteplus.dev) for tests, linting and formatting.

## Try your change

```bash
node playground/images.mjs
npx vite build playground/html
npx vite preview playground/html
```

There are playgrounds for `html`, `react`, `vue` and `svelte`. They use the source code directly, so there is nothing to build first.

## Before you open a pull request

- Add a test. For markup, use `checkMarkup` from `test/helpers.ts`. It opens every generated file and compares it with what the markup promises.
- If you add or change an option, update `docs/options.md`. A test compares it with the code. Then copy it to `skills/squeezekit-image/references/options.md`.
- Add a line to `CHANGELOG.md`.

## The license of your contribution

The project is paid for by [company licenses](docs/license.md), so your code has to be a part of them too. When you open a pull request, you agree to this:

- You wrote the change yourself, or you have the right to submit it.
- Enes Çağlar may publish it under the license of this project and under other licenses, including commercial ones.

You keep the copyright of your work.

[AGENTS.md](AGENTS.md) describes how the code is organized.
