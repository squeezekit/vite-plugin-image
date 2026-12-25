import { describe, expect, it } from 'vite-plus/test'
import squeezeImages from '../src/index.ts'
import { defaultOptions, resolveOptions, settingsFor, type Effort } from '../src/options.ts'

const resolve = (options: object, env: Record<string, string> = {}) => resolveOptions(options as never, env)

describe('resolveOptions', () => {
  it('uses the defaults without options', () => {
    const chosen = { avif: [], webp: [], jpeg: [], png: [], jxl: [] }
    expect(resolve({})).toEqual({ ...defaultOptions, chosen, disabled: false })
  })

  it('merges encoder settings with the defaults', () => {
    const options = resolve({ encode: { avif: { effort: 2 } } })
    const { encode, chosen } = options
    expect(encode.avif).toEqual({ quality: 50, effort: 2 })
    expect(encode.webp).toEqual(defaultOptions.encode.webp)
    expect(chosen.avif).toEqual(['effort'])
    expect(settingsFor(options, 'best').avif.effort).toBe(2)
    expect(settingsFor(options, 'best').jxl.effort).toBe(7)
  })

  it('starts with a better AVIF quality when details are protected', () => {
    const quality = (effort: Effort, encode = {}) => settingsFor(resolve({ encode }), effort).avif.quality
    expect(quality('balanced')).toBe(50)
    expect(quality('high')).toBe(55)
    expect(quality('best')).toBe(55)
    expect(quality('best', { avif: { quality: 50 } })).toBe(50)
  })

  it('reads the effort as one value for builds or as an object', () => {
    expect(resolve({ effort: 'paranoid' }).effort).toEqual({ dev: 'balanced', build: 'paranoid' })
    expect(resolve({ effort: { dev: false } }).effort).toEqual({ dev: false, build: 'best' })
    expect(resolve({ effort: { dev: 'fast', build: 'fast' } }).effort).toEqual({ dev: 'fast', build: 'fast' })
  })

  it('merges favicon settings with the defaults', () => {
    expect(resolve({ favicon: true }).favicon).toEqual(defaultOptions.favicon)
    expect(resolve({ favicon: false }).favicon).toBe(false)
    expect(resolve({ favicon: { sizes: [64, 32], padding: undefined } }).favicon).toEqual({
      ...defaultOptions.favicon,
      sizes: [32, 64],
    })
  })

  it('ignores options that are undefined', () => {
    expect(resolve({ formats: undefined, minSize: undefined }).formats).toEqual(defaultOptions.formats)
  })

  it('sorts widths and removes duplicates', () => {
    expect(resolve({ widths: [800, 400, 800] }).widths).toEqual([400, 800])
  })

  it.each([
    [{ format: ['avif'] }, 'Unknown option "format". Did you mean "formats"?'],
    [{ widhts: [1] }, 'Unknown option "widhts". Did you mean "widths"?'],
    [{ something: 1 }, 'Unknown option "something". Available: app, include,'],
    [{ formats: ['avfi'] }, 'Unknown format "avfi" in "formats". Did you mean "avif"?'],
    [{ formats: [] }, '"formats" must list at least one format.'],
    [{ formats: 'avif' }, '"formats" must be "auto" or an array, got "avif".'],
    [{ formats: ['avif', 'jxl'] }, '"jxl" cannot be the last format in "formats"'],
    [
      { effort: 'max' },
      '"effort" must be an object or one of "fast", "balanced", "high", "best", "paranoid", got "max".',
    ],
    [{ effort: { dev: 'paranoid' } }, '"effort.dev" cannot be "paranoid"'],
    [
      { effort: { dev: true } },
      '"effort.dev" must be false, "fast", "balanced", "high" or "best", got true.',
    ],
    [{ effort: { build: false } }, '"effort.build" must be one of "fast",'],
    [{ effort: { biuld: 'fast' } }, 'Unknown "effort" option "biuld". Did you mean "build"?'],
    [{ dropLarger: 1 }, '"dropLarger" must be true or false, got 1.'],
    [{ widths: [0] }, '"widths" must contain positive whole numbers, got 0.'],
    [{ existing: 'keep' }, '"existing" must be one of "extend", "formats-only", "skip", got "keep".'],
    [{ encode: { jpg: {} } }, 'Unknown "encode" format "jpg". Did you mean "jpeg"?'],
    [{ css: 'yes' }, '"css" must be true or false, got "yes".'],
    [{ concurrency: 0 }, '"concurrency" must be a positive whole number, got 0.'],
    [{ sizes: '' }, '"sizes" must be a non-empty string, got "".'],
    [{ favicon: 'logo.svg' }, '"favicon" must be true, false or an object, got "logo.svg".'],
    [{ favicon: { size: [32] } }, 'Unknown "favicon" option "size". Did you mean "sizes"?'],
    [{ favicon: { sizes: [] } }, '"favicon.sizes" must list at least one size.'],
    [
      { favicon: { background: 'bleu' } },
      '"favicon.background" must be a color such as "#1d5fc4", got "bleu".',
    ],
    [{ favicon: { padding: 10 } }, '"favicon.padding" must be a number from 0 to 0.4, got 10.'],
  ])('explains what is wrong with %j', (options, message) => {
    expect(() => resolve(options)).toThrow(message)
  })
})

describe('environment variables', () => {
  it('win over plugin options', () => {
    const options = resolve(
      { formats: ['avif'], cacheDir: 'a', concurrency: 1 },
      {
        SQUEEZEKIT_IMAGE_FORMATS: 'webp, original',
        SQUEEZEKIT_IMAGE_CACHE_DIR: 'b',
        SQUEEZEKIT_IMAGE_CONCURRENCY: '3',
        SQUEEZEKIT_IMAGE_EFFORT: 'fast',
        SQUEEZEKIT_IMAGE_REFRESH_CACHE: '1',
      },
    )
    expect(options).toMatchObject({
      formats: ['webp', 'original'],
      cacheDir: 'b',
      concurrency: 3,
      effort: { dev: 'balanced', build: 'fast' },
      refreshCache: true,
    })
    expect(resolve({ formats: ['avif'] }, { SQUEEZEKIT_IMAGE_FORMATS: 'auto' }).formats).toBe('auto')
    // Settings of one instance must not leak into the defaults.
    expect(defaultOptions.effort.build).toBe('best')
  })

  it('are validated as well', () => {
    expect(() => resolve({}, { SQUEEZEKIT_IMAGE_FORMATS: 'png' })).toThrow('in SQUEEZEKIT_IMAGE_FORMATS')
    expect(() => resolve({}, { SQUEEZEKIT_IMAGE_EFFORT: 'x' })).toThrow('SQUEEZEKIT_IMAGE_EFFORT must be')
    expect(() => resolve({}, { SQUEEZEKIT_IMAGE_CONCURRENCY: 'x' })).toThrow('SQUEEZEKIT_IMAGE_CONCURRENCY')
  })

  it.each([
    ['1', true],
    ['true', true],
    ['0', false],
    ['false', false],
    ['', false],
  ])('DISABLE=%j', (value, disabled) => {
    expect(resolve({}, { SQUEEZEKIT_IMAGE_DISABLE: value }).disabled).toBe(disabled)
  })

  it('can turn the plugin off', () => {
    process.env.SQUEEZEKIT_IMAGE_DISABLE = '1'
    try {
      expect(squeezeImages()).toEqual([])
    } finally {
      delete process.env.SQUEEZEKIT_IMAGE_DISABLE
    }
  })
})
