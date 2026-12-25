import type { SrcsetAttributes } from './attributes.js'

declare module 'vue' {
  interface ImgHTMLAttributes extends SrcsetAttributes {}
}
