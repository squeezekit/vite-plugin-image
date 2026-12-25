import { describe, expect, it } from 'vite-plus/test'
import { descriptor, parseSrcset } from '../src/srcset.ts'

describe('parseSrcset', () => {
  it.each([
    ['a.jpg', [{ url: 'a.jpg', x: 1 }]],
    [
      'a.jpg 1x, b.jpg 2x',
      [
        { url: 'a.jpg', x: 1 },
        { url: 'b.jpg', x: 2 },
      ],
    ],
    [
      'a.jpg, b.jpg 1.5x',
      [
        { url: 'a.jpg', x: 1 },
        { url: 'b.jpg', x: 1.5 },
      ],
    ],
    [
      '\n a.jpg 400w,\n b.jpg   800w,\n',
      [
        { url: 'a.jpg', w: 400 },
        { url: 'b.jpg', w: 800 },
      ],
    ],
    [
      'a.jpg 400w,b.jpg 800w',
      [
        { url: 'a.jpg', w: 400 },
        { url: 'b.jpg', w: 800 },
      ],
    ],
    ['i/w_1,h_2/a.jpg 1x', [{ url: 'i/w_1,h_2/a.jpg', x: 1 }]],
  ])('parses %j', (input, expected) => {
    expect(parseSrcset(input)).toEqual(expected)
  })

  it.each(['', ' , ', 'a.jpg 400w, b.jpg', 'a.jpg 400w, b.jpg 2x', 'a.jpg 0w', 'a.jpg 400q', 'a.jpg 1x 2x'])(
    'rejects %j',
    (input) => {
      expect(parseSrcset(input)).toBeUndefined()
    },
  )
})

it('formats descriptors', () => {
  expect([{ w: 400 }, { x: 2 }, { x: 1 }, {}].map(descriptor)).toEqual([' 400w', ' 2x', '', ''])
})
