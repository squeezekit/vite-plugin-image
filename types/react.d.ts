import type { SrcsetAttributes } from './attributes.js'

declare module 'react' {
  interface ImgHTMLAttributes<T> extends SrcsetAttributes {}
}
