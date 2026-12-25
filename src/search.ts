import type { OutputFormat } from './encoder.ts'
import { similarity, toPlanes, type Pixels } from './similarity.ts'

/** Part of the cache key. Change it when a search could give a different result. */
export const SEARCH_VERSION = 'search-4'

/**
 * How similar a file has to look. Below this, textures such as water, leaves and cloth
 * start to look smooth. Chosen by looking at enlarged parts of faces, landscapes, paintings,
 * drawings, text and noise.
 */
export const GOAL = 0.978
/** A file that is so little better than the goal is good enough. */
const CLOSE = 0.002
/** Higher numbers cost a lot of bytes and show nothing new. */
const MAX_QUALITY = 95
/** For images that do not reach the goal with any quality, such as thin red lines on blue. */
const BACKUP: Partial<Record<OutputFormat, Settings[]>> = {
  avif: [{ lossless: true }],
  webp: [{ lossless: true }],
  jpeg: [{ chromaSubsampling: '4:4:4' }],
  jxl: [{ lossless: true }],
}

type Settings = Record<string, unknown>

/**
 * Settings that change how a format spends its bytes. Every combination of one item
 * from each list is tried, because the best one is different for each image.
 */
const STYLES: Record<OutputFormat, Settings[][]> = {
  avif: [
    [{}, { bitdepth: 10 }],
    [{}, { tune: 'ssim' }, { tune: 'psnr' }],
    [{}, { chromaSubsampling: '4:2:0' }],
  ],
  webp: [
    [{}, ...['photo', 'picture', 'drawing', 'icon', 'text'].map((preset) => ({ preset }))],
    [{}, { smartSubsample: true }],
    [{}, { smartDeblock: true }],
  ],
  jpeg: [
    [{}, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((quantisationTable) => ({ quantisationTable }))],
    [{}, { chromaSubsampling: '4:4:4' }],
  ],
  jxl: [],
  png: [],
}

/** Smaller changes that are only tried with the best styles. */
const EXTRAS: Partial<Record<OutputFormat, Settings[]>> = {
  webp: [90, 75, 50, 25].map((alphaQuality) => ({ alphaQuality })),
  jpeg: [
    { overshootDeringing: false },
    { trellisQuantisation: false },
    { progressive: false, optimiseScans: false },
  ],
}

/** Settings without a quality to search for. They win for some drawings and screenshots. */
const FIXED: Partial<Record<OutputFormat, Settings[]>> = {
  avif: [{ lossless: true }],
  webp: [
    { lossless: true, quality: 100 },
    ...[1, 20, 40, 60, 80].map((quality) => ({ nearLossless: true, quality })),
  ],
  jxl: [{ lossless: true }],
  png: [
    { adaptiveFiltering: true },
    ...[2, 4, 16, 256].map((colours) => ({ palette: true, quality: 100, effort: 10, dither: 0, colours })),
  ],
}

/** Finds the right quality with less effort. Only the best styles are encoded with all of it. */
const DRAFT: Partial<Record<OutputFormat, Settings>> = {
  avif: { effort: 4 },
  webp: { effort: 4 },
  jxl: { effort: 7 },
}
const FINAL: Partial<Record<OutputFormat, Settings>> = {
  avif: { effort: 9 },
  webp: { effort: 6 },
  jxl: { effort: 9 },
}

/** How far the best quality number can be from the normal one. */
const BELOW = 40
const ABOVE = 25
/** How many styles get the full effort. For AVIF and JPEG XL, that takes most of the time. */
const FINALISTS: Record<OutputFormat, number> = { avif: 2, jxl: 2, webp: 4, jpeg: 4, png: 0 }
/** How much larger a draft may be than the best file and still have a chance. */
const CHANCE = 1.15
const REFINE = 4
/** How many styles are tried at the same time. The result depends on it, so it is the same on every computer. */
const BATCH = 4

export interface Trial {
  format: OutputFormat
  settings: Settings
  /** Names of settings that the user chose. They are not changed. */
  fixed: ReadonlySet<string>
  original: Pixels
  /** The source lost quality before, so a file without any loss would be huge. */
  lossy?: boolean
  encode(settings: Settings): Promise<Buffer>
  decode(file: Buffer): Promise<Pixels>
}

/** A file that looks good enough, and what a search for a smaller one has to know about it. */
export interface Kept {
  file: Buffer
  quality: number
  /** The file to compare with. It is another one when a lossless file is smaller. */
  reference: Buffer
}

interface Attempt {
  file: Buffer
  /** Looks at least as good as it has to. */
  good: boolean
}

const combine = (lists: Settings[][]): Settings[] =>
  lists.reduce<Settings[]>(
    (all, list) => all.flatMap((style) => list.map((item) => ({ ...style, ...item }))),
    [{}],
  )

/** sharp accepts some names in British and American English. */
const spelling = (name: string): string => name.replace('ization', 'isation').replace('izeScans', 'iseScans')

/** Checks if a setting may be used for an image. What the user chose stays as it is. */
function permission(fixed: ReadonlySet<string>): (changes: Settings) => boolean {
  const names = new Set([...fixed].map(spelling))
  return (changes) => Object.keys(changes).every((name) => !names.has(name))
}

const smallest = <T extends { file: Buffer }>(files: T[]): T | undefined =>
  files.reduce<T | undefined>(
    (best, item) => (best && best.file.length <= item.file.length ? best : item),
    undefined,
  )

/**
 * Encodes an image so that its details stay visible. Most images are fine with the
 * normal quality. For the others, it finds the lowest quality that is good enough.
 * A quality that the user chose is not changed. `draft` are settings that take less time.
 * They find the quality, and are used when they give the smaller file.
 */
export async function keepDetails(trial: Trial, draft?: Settings): Promise<Kept> {
  const { format, settings, encode } = trial
  const quality = Number(settings.quality)
  const allowed = permission(trial.fixed)
  const source = toPlanes(trial.original)
  const score = async (file: Buffer): Promise<number> =>
    similarity(source, toPlanes(await trial.decode(file)))
  const run = async (changes: Settings) => {
    const file = await encode({ ...settings, ...changes })
    return { file, score: await score(file), quality: Number(changes.quality ?? quality) }
  }
  type Result = Awaited<ReturnType<typeof run>>
  const good = (result: Result): boolean => result.score >= GOAL

  // Drawings and screenshots are often smaller without any loss.
  const exact =
    format === 'webp' && !trial.lossy && !settings.lossless && allowed({ lossless: true, nearLossless: true })
  const [lossless, first] = await Promise.all([
    exact ? encode({ ...settings, lossless: true }) : undefined,
    run({ ...draft }),
  ])
  const finish = (result: Result): Kept => ({
    file: lossless && lossless.length < result.file.length ? lossless : result.file,
    quality: result.quality,
    reference: result.file,
  })

  const unchanged = settings.lossless || !(quality > 0) || !allowed({ quality })
  if (unchanged || good(first)) {
    if (!draft) return finish(first)
    const second = await run({})
    return finish(smallest([first, second].filter((result) => unchanged || good(result)))!)
  }

  /** Finds the lowest quality that reaches the goal with some settings. Less effort is enough for that. */
  const raise = async (style: Settings): Promise<Result | undefined> => {
    const attempt = (at: number): Promise<Result> => run({ ...style, ...draft, quality: at })
    let low = first
    let found: Result | undefined
    // Most images only need a little more, so larger steps come later.
    for (let step = 8; !found && low.quality < MAX_QUALITY; step *= 2) {
      const result = await attempt(Math.min(low.quality + step, MAX_QUALITY))
      if (good(result)) found = result
      else low = result
    }
    if (!found) return undefined
    // The look changes evenly between two qualities, so the right one is easy to guess.
    while (found.quality - low.quality > 1 && found.score > GOAL + CLOSE) {
      const part = (GOAL + CLOSE / 2 - low.score) / (found.score - low.score)
      const guess = Math.round(low.quality + part * (found.quality - low.quality))
      const result = await attempt(Math.max(low.quality + 1, Math.min(found.quality - 1, guess)))
      if (good(result)) found = result
      else low = result
    }
    if (!draft) return found
    // More effort changes the look a little, so the right quality can be a bit higher.
    const results = [found]
    for (const step of [0, 2]) {
      const result = await run({ ...style, quality: Math.min(found.quality + step, 100) })
      results.push(result)
      if (good(result) || result.file.length >= found.file.length) break
    }
    return smallest(results.filter(good))
  }

  const raised = await raise({})
  if (raised) return finish(raised)
  const others: Result[] = []
  for (const style of (BACKUP[format] ?? []).filter(allowed)) {
    const result = style.lossless ? await run(style) : await raise(style)
    if (result && good(result)) return finish(result)
    if (result) others.push(result)
  }
  // Nothing reaches the goal, so the best that this format can do has to be enough.
  others.push(await run({ quality: MAX_QUALITY }))
  return finish(others.reduce((best, result) => (result.score > best.score ? result : best)))
}

/**
 * Tries many settings and returns the smallest file that looks at least as good
 * as the one it starts with. It is never larger. The comparison is strict, or the search
 * would find files that only just pass, with stains that a person notices.
 */
export async function findSmallest(trial: Trial, start: Kept): Promise<Buffer> {
  const { format, encode, original } = trial
  const settings: Settings = { ...trial.settings, quality: start.quality }
  if (settings.lossless) return start.file
  const source = toPlanes(original)
  const reference = toPlanes(await trial.decode(start.reference))
  const [strictGoal, goal] = [
    similarity(source, reference, true),
    Math.min(GOAL, similarity(source, reference)),
  ]
  const looksGood = async (file: Buffer): Promise<boolean> => {
    const planes = toPlanes(await trial.decode(file))
    return similarity(source, planes, true) >= strictGoal && similarity(source, planes) >= goal
  }
  let best = start.file

  /** Files above the limit are not compared. */
  const attempt = async (changes: Settings, limit: number): Promise<Attempt | undefined> => {
    // The normal settings work, so only this combination is not supported.
    const file = await encode({ ...settings, ...changes }).catch(() => undefined)
    if (!file) return undefined
    return { file, good: file.length < limit && (await looksGood(file)) }
  }
  /** Remembers the smallest good file. The order decides between files of the same size. */
  const keep = (attempts: (Attempt | undefined)[]): void => {
    const found = smallest(attempts.filter((item) => item !== undefined && item.good) as Attempt[])
    if (found && found.file.length < best.length) best = found.file
  }
  /** Works on several items at once. All of them see the same best file, so the result is always the same. */
  const batches = async <T>(
    items: T[],
    task: (item: T) => Promise<(Attempt | undefined)[]>,
  ): Promise<void> => {
    for (let i = 0; i < items.length; i += BATCH) {
      keep((await Promise.all(items.slice(i, i + BATCH).map(task))).flat())
    }
  }

  // The search may use any quality number, because the goal decides how good the result has to look.
  const fixed = new Set(trial.fixed)
  fixed.delete('quality')
  const allowed = permission(fixed)
  const [draft, final] = fixed.has('effort') ? [{}, {}] : [DRAFT[format] ?? {}, FINAL[format] ?? {}]
  const chance = (): number => best.length * CHANCE

  await batches((FIXED[format] ?? []).filter(allowed), async (changes) => {
    const limit = chance()
    const first = await attempt({ ...changes, ...draft }, limit)
    const again = FINAL[format] && first && first.file.length < limit
    return [first, again ? await attempt({ ...changes, ...final }, limit) : undefined]
  })

  const { quality } = start
  if (!(quality > 0) || format === 'png') return best

  const drafts: { style: Settings; quality: number; bytes: number }[] = []
  await batches(combine(STYLES[format]).filter(allowed), async (style) => {
    const limit = chance()
    let low = Math.max(1, quality - BELOW)
    let high = Math.min(100, quality + ABOVE)
    let found: { file: Buffer; good: boolean; quality: number } | undefined
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      const result = await attempt({ ...style, ...draft, quality: middle }, limit)
      if (!result) break
      if (result.good) found = { ...result, quality: middle }
      // A file that is too large is no reason to try an even higher quality.
      if (result.good || result.file.length >= limit) high = middle
      else low = middle + 1
    }
    if (found) drafts.push({ style, quality: found.quality, bytes: found.file.length })
    return [found]
  })

  const order = (style: Settings): string => JSON.stringify(style)
  drafts.sort((a, b) => a.bytes - b.bytes || (order(a.style) < order(b.style) ? -1 : 1))
  const alpha = original.channels === 2 || original.channels === 4
  await batches(drafts.slice(0, FINALISTS[format]), async (candidate) => {
    // More effort changes the quality a little, so the result can be a few steps away.
    const at = (step: number): Settings => ({
      ...candidate.style,
      ...final,
      quality: candidate.quality + step,
    })
    const smaller = best.length
    const first = await attempt(at(0), Infinity)
    if (!first) return []
    const results: (Attempt | undefined)[] = [first]
    const direction = first.good ? -1 : 1
    let last = first.good ? 0 : undefined
    for (let step = direction; Math.abs(step) <= REFINE; step += direction) {
      const next = candidate.quality + step
      if (next < 1 || next > 100 || (!first.good && first.file.length >= smaller)) break
      const result = await attempt(at(step), Infinity)
      results.push(result)
      if (result?.good) last = step
      if (result?.good !== first.good) break
    }
    if (last === undefined) return results
    const extras = (EXTRAS[format] ?? []).filter(
      (extra) => allowed(extra) && (!('alphaQuality' in extra) || alpha),
    )
    for (const extra of extras) results.push(await attempt({ ...at(last), ...extra }, smaller))
    return results
  })
  return best
}
