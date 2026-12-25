import type { SrcsetAttributes } from './attributes.js'

declare module 'svelte/elements' {
  interface HTMLImgAttributes extends SrcsetAttributes {}
}
