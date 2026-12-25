import { describe, expect, it } from 'vite-plus/test'
import { autoSizes, dropUseless, planWidths, resolveFormats, type FormatSet } from '../src/picture.ts'

describe('planWidths', () => {
  const widths = [480, 800, 1200]
  it.each([
    [2000, [480, 800, 1200]],
    [1200, [480, 800, 1200]],
    [1000, [480, 800, 1000]],
    [300, [300]],
  ])('for a %ipx wide image', (original, expected) => {
    expect(planWidths(original, widths)).toEqual(expected)
  })
})

describe('resolveFormats', () => {
  it.each([
    ['jpeg', ['avif', 'webp', 'jpeg']],
    ['webp', ['avif', 'webp']],
    ['avif', ['avif', 'webp']],
  ] as const)('for a %s source', (source, expected) => {
    expect(resolveFormats(['avif', 'webp', 'original'], source)).toEqual(expected)
  })
})

it('derives sizes that keep the layout', () => {
  expect(autoSizes(640, false)).toBe('(max-width: 640px) 100vw, 640px')
  expect(autoSizes(640, true)).toBe('auto, (max-width: 640px) 100vw, 640px')
})

describe('dropUseless', () => {
  const set = (format: FormatSet['format'], bytes: number): FormatSet => ({
    format,
    candidates: [
      { file: 'small', bytes: 1 },
      { file: 'large', bytes },
    ],
  })
  const formats = (...sets: FormatSet[]) => dropUseless(sets).map(({ format }) => format)

  it('keeps formats that get smaller', () => {
    expect(formats(set('avif', 10), set('webp', 20), set('jpeg', 30))).toEqual(['avif', 'webp', 'jpeg'])
  })
  it('drops formats that are not smaller than a later one', () => {
    expect(formats(set('avif', 25), set('webp', 20), set('jpeg', 30))).toEqual(['webp', 'jpeg'])
    expect(formats(set('avif', 10), set('webp', 30), set('jpeg', 30))).toEqual(['avif', 'jpeg'])
  })
  it('always keeps the last one', () => {
    expect(formats(set('avif', 9), set('webp', 9), set('jpeg', 1))).toEqual(['jpeg'])
  })
})
