/** Attributes on `<img>` that override the plugin options for one image. They are removed from the output. */
export interface SrcsetAttributes {
  /** Leave this image exactly as it is. */
  'data-srcset-ignore'?: boolean | '' | undefined
  /**
   * Widths to generate for this image, in pixels.
   * @example "400,800"
   */
  'data-srcset-widths'?: string | undefined
  /**
   * Formats to generate for this image, best first. The last one is the fallback.
   * @example "webp,original"
   */
  'data-srcset-formats'?:
    | 'avif,webp'
    | 'avif,webp,original'
    | 'webp,original'
    | 'avif,original'
    | 'original'
    | 'webp'
    | (string & {})
    | undefined
  /**
   * Quality for this image, from 1 to 100. Applies to all formats but PNG.
   * @example "60"
   */
  'data-srcset-quality'?: number | `${number}` | undefined
}
