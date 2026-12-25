// Checked by `tsc`, never executed.
import type { HTMLImgAttributes } from 'svelte/elements'
import type { ImgHTMLAttributes } from 'vue'
import '../../types/react.d.ts'
import '../../types/svelte.d.ts'
import '../../types/vue.d.ts'

export const right = [
  <img key="1" data-srcset-ignore />,
  <img key="2" data-srcset-widths="400,800" data-srcset-formats="avif" data-srcset-quality={60} />,
  <img key="3" data-srcset-quality="60" />,
]
export const vue: ImgHTMLAttributes = { src: 'a.jpg', 'data-srcset-widths': '400' }
export const svelte: HTMLImgAttributes = { src: 'a.jpg', 'data-srcset-widths': '400' }

// @ts-expect-error not a list of numbers
export const widths = <img data-srcset-widths={[400]} />
// @ts-expect-error not a number
export const quality = <img data-srcset-quality="high" />
// @ts-expect-error not a string
export const vueWrong: ImgHTMLAttributes = { 'data-srcset-widths': 400 }
