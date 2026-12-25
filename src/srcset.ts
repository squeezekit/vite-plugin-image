/** One candidate of a `srcset`. Without a descriptor, `x` is 1. */
export interface SrcsetEntry {
  url: string
  /** Value of a `w` descriptor. */
  w?: number
  /** Value of an `x` descriptor. */
  x?: number
}

/**
 * Parses a `srcset` attribute. Follows the HTML algorithm where it matters:
 * a URL may contain commas, but not start or end with one.
 * Returns `undefined` when the value is not valid.
 */
export function parseSrcset(input: string): SrcsetEntry[] | undefined {
  const entries: SrcsetEntry[] = []
  let rest = input.replace(/^[\s,]+/, '')
  while (rest) {
    const raw = /^\S+/.exec(rest)![0]
    rest = rest.slice(raw.length)
    const url = raw.replace(/,+$/, '')
    let descriptor = ''
    if (url === raw) {
      descriptor = /^[^,]*/.exec(rest)![0]
      rest = rest.slice(descriptor.length)
      descriptor = descriptor.trim()
    }
    rest = rest.replace(/^[\s,]+/, '')
    if (!descriptor) {
      entries.push({ url, x: 1 })
      continue
    }
    const match = /^(\d+(?:\.\d+)?)([wx])$/.exec(descriptor)
    if (!match) return undefined
    const value = Number(match[1])
    if (!(value > 0)) return undefined
    entries.push(match[2] === 'w' ? { url, w: value } : { url, x: value })
  }
  const usesWidth = entries.some((entry) => entry.w !== undefined)
  if (entries.length === 0 || (usesWidth && entries.some((entry) => entry.w === undefined))) {
    return undefined
  }
  return entries
}

/** Formats the descriptor of an entry, with a leading space, or an empty string for 1x. */
export function descriptor(entry: { w?: number; x?: number }): string {
  if (entry.w !== undefined) return ` ${entry.w}w`
  return entry.x === undefined || entry.x === 1 ? '' : ` ${entry.x}x`
}
