# Settings for a single image

Attributes on an `<img>` override the plugin options for that image. They work the same in HTML, JSX, Vue and Svelte, and are removed from the output. For an image inside a `<picture>`, put them on the `<img>`.

| Attribute             | Example           | Effect                                          |
| --------------------- | ----------------- | ----------------------------------------------- |
| `data-srcset-ignore`  |                   | Leaves the image exactly as it is.              |
| `data-srcset-widths`  | `"400,800"`       | Widths to generate, in pixels.                  |
| `data-srcset-formats` | `"webp,original"` | Formats to generate, best first.                |
| `data-srcset-quality` | `"60"`            | Quality from 1 to 100, for all formats but PNG. |

```html
<!-- A thumbnail does not need large versions -->
<img src="./thumb.jpg" width="160" data-srcset-widths="160,320" alt="" />

<!-- A photo where details matter -->
<img src="./product.jpg" data-srcset-quality="75" alt="" />
```

`data-srcset-quality` uses the same number for all formats, and the same number looks different in each. If you often need it, change [`encode`](options.md#encode) instead.

Values have to be constants. `data-srcset-widths={widths}` in JSX is an error, because the plugin reads your code without running it.

`data-srcset-ignore` also works on a `<link rel="icon">` in HTML, and then leaves [all icons of that page](favicon.md) alone.

## Editor completion

### React

Add this line to `src/vite-env.d.ts`, or to any other `.d.ts` file in your project:

```text
/// <reference types="@squeezekit/vite-plugin-squeeze-images/react" />
```

### Vue and Svelte

The same, with a different name at the end:

```text
/// <reference types="@squeezekit/vite-plugin-squeeze-images/vue" />
/// <reference types="@squeezekit/vite-plugin-squeeze-images/svelte" />
```

### HTML in VS Code

Add this to `.vscode/settings.json`:

```json
{
  "html.customData": ["./node_modules/@squeezekit/vite-plugin-squeeze-images/types/html-data.json"]
}
```
