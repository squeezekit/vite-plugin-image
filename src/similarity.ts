/** Decoded pixels, 8 bits per channel. */
export interface Pixels {
  data: Uint8Array
  width: number
  height: number
  channels: number
}

interface Plane {
  data: Float32Array
  width: number
  height: number
  weight: number
  /** Texture that is weaker than this is noise that nobody sees, such as in a clear sky. */
  invisible: number
  /** Differences this small hardly count. */
  tolerance: number
  /** Opacity counts for itself, so that a perfect one does not hide damaged colors. */
  opacity?: boolean
}

const WINDOW = 8
/** Large images have so many windows that every other one is enough. */
const stepFor = (width: number, height: number): number => (width * height > 1_000_000 ? 8 : 4)
const C1 = (0.01 * 255) ** 2
const C2 = (0.03 * 255) ** 2
/** Colors change less than brightness, so a stain on skin is a small number too. */
const C2_COLOR = 20

/**
 * Averages blocks of 2x2 pixels, which is roughly how an image looks from further away.
 * That removes three quarters of the noise, so what is left has to be weaker to be invisible.
 */
function halve(plane: Plane): Plane {
  const { data, width, height } = plane
  const [w, h] = [width >> 1, height >> 1]
  const result = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * width + 2 * x
      result[y * w + x] = (data[i]! + data[i + 1]! + data[i + width]! + data[i + width + 1]!) / 4
    }
  }
  return { ...plane, data: result, width: w, height: h, invisible: plane.invisible / 4 }
}

/**
 * Splits an image into brightness, color and opacity, at the scales that matter for each.
 * Nobody looks at single pixels, so the brightness counts most at half of its size.
 */
export function toPlanes({ data, width, height, channels }: Pixels): Plane[] {
  const size = width * height
  const color = channels >= 3
  const alpha = channels === 2 || channels === 4
  const plane = (weight: number, invisible: number, tolerance: number): Plane => ({
    data: new Float32Array(size),
    width,
    height,
    weight,
    invisible,
    tolerance,
  })
  const luma = plane(0.1, 4, C2)
  const [blue, red] = [plane(0.1, 32, C2_COLOR), plane(0.1, 32, C2_COLOR)]
  const opacity: Plane = { ...plane(1, 4, C2), opacity: true }
  for (let i = 0, p = 0; i < size; i++, p += channels) {
    // Colors of transparent pixels are invisible, so they must not count.
    const a = alpha ? data[p + channels - 1]! / 255 : 1
    const r = data[p]! * a
    const g = color ? data[p + 1]! * a : r
    const b = color ? data[p + 2]! * a : r
    const y = 0.299 * r + 0.587 * g + 0.114 * b
    luma.data[i] = y
    blue.data[i] = 128 + 0.564 * (b - y)
    red.data[i] = 128 + 0.713 * (r - y)
    opacity.data[i] = a * 255
  }
  const half = halve(luma)
  const planes = [luma, { ...half, weight: 0.4 }, { ...halve(half), weight: 0.3 }]
  // The eye sees fine changes of color much worse than those of brightness.
  if (color) planes.push(halve(halve(blue)), halve(halve(red)))
  if (alpha) planes.push(opacity)
  return planes.filter((item) => item.width >= WINDOW && item.height >= WINDOW)
}

/**
 * The structural similarity (SSIM) of two planes: the average, and that of the worst 10 percent.
 * SSIM asks for the same grain at the same place, but people only notice when texture gets
 * weaker. So its strength counts more here than its pattern, unless `strict` is set.
 */
function compare(a: Plane, b: Plane, strict: boolean): number {
  const { width, height, invisible, tolerance } = a
  const step = stepFor(width, height)
  const columns = Math.floor((width - WINDOW) / step) + 1
  const rows = Math.floor((height - WINDOW) / step) + 1
  const values = new Float32Array(columns * rows)
  const count = WINDOW * WINDOW
  let sum = 0
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let [sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0]
      for (let y = 0; y < WINDOW; y++) {
        let i = (row * step + y) * width + column * step
        for (let x = 0; x < WINDOW; x++, i++) {
          const [va, vb] = [a.data[i]!, b.data[i]!]
          sa += va
          sb += vb
          saa += va * va
          sbb += vb * vb
          sab += va * vb
        }
      }
      const [ma, mb] = [sa / count, sb / count]
      const varianceA = Math.max(0, saa / count - ma * ma)
      const varianceB = Math.max(0, sbb / count - mb * mb)
      const covariance = sab / count - ma * mb
      const brightness = (2 * ma * mb + C1) / (ma * ma + mb * mb + C1)
      let value = brightness * ((2 * covariance + tolerance) / (varianceA + varianceB + tolerance))
      if (!strict) {
        const visibleA = Math.max(0, varianceA - invisible)
        const visibleB = Math.max(0, varianceB - invisible)
        const strength = (2 * Math.sqrt(visibleA * visibleB) + tolerance) / (visibleA + visibleB + tolerance)
        const deviations = Math.sqrt(varianceA * varianceB)
        const pattern = Math.max(0, (covariance + tolerance / 2) / (deviations + tolerance / 2))
        value = brightness * strength * Math.sqrt(Math.sqrt(pattern))
      }
      values[row * columns + column] = value
      sum += value
    }
  }
  values.sort()
  const worst = Math.max(1, Math.floor(values.length / 10))
  let low = 0
  for (let i = 0; i < worst; i++) low += values[i]!
  return (sum / values.length + low / worst) / 2
}

/**
 * How similar two images of the same size look, where 1 is identical. An average
 * alone hides small areas with visible damage, so the worst parts count as much.
 * `strict` is for drawings, where every change counts.
 */
export function similarity(a: Plane[], b: Plane[], strict = false): number {
  let [total, weights, opacity] = [0, 0, 1]
  for (const [index, plane] of a.entries()) {
    const value = compare(plane, b[index]!, strict)
    if (plane.opacity) opacity = value
    else {
      total += plane.weight * value
      weights += plane.weight
    }
  }
  return weights > 0 ? (total / weights) * opacity : 1
}
