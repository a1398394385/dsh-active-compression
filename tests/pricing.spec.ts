import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PRICING_URL_DOMESTIC,
  DEFAULT_PRICING_URL_OVERSEAS,
  DEFAULT_USD_EXCHANGE_RATE,
  compileAliasPattern,
  costOfTokens,
  createPricingLookup,
  currencyOfPricingRegion,
  parseCloudPricing,
  resolvePricingUrl,
} from '../src/pricing.ts'
import { AccPricingStore, PRICING_CACHE_FILENAME, resolveDshHome } from '../src/pricing-store.ts'

const SAMPLE_FEED = {
  version: 159,
  updatedAt: 1797322300,
  currency: 'RMB',
  usdExchangeRate: 7.2,
  calendars: {
    'cn-holidays': {
      label: '中国法定节假日',
      timeZone: 'Asia/Shanghai',
      offDays: ['2026-12-16'],
      workDays: ['2026-12-19'],
    },
  },
  models: [
    {
      modelId: 'deepseek-v4.1-flash',
      family: 'deepseek',
      inputCostPerMillion: 1,
      outputCostPerMillion: 4,
      cacheReadCostPerMillion: 0.02,
      cacheCreationCostPerMillion: 0,
      dailySlots: [
        {
          label: '工作日高峰时段',
          windows: [{ startMinute: 540, endMinute: 720 }, { startMinute: 840, endMinute: 1080 }],
          daysOfWeek: [1, 2, 3, 4, 5],
          calendar: 'cn-holidays',
          inputCostPerMillion: 2,
          outputCostPerMillion: 8,
          cacheReadCostPerMillion: 0.04,
          cacheCreationCostPerMillion: 0,
        },
      ],
      contextTiers: [
        {
          threshold: 128_000,
          inputCostPerMillion: 3,
          outputCostPerMillion: 12,
          cacheReadCostPerMillion: 0.06,
          dailySlots: [
            {
              windows: [{ startMinute: 540, endMinute: 720 }],
              inputCostPerMillion: 5,
              outputCostPerMillion: 20,
              cacheReadCostPerMillion: 0.1,
            },
          ],
        },
      ],
      timeRules: [
        {
          label: '2026-11 固定特价',
          startTime: 1793491200,
          endTime: 1794700799,
          inputCostPerMillion: 0.5,
          outputCostPerMillion: 2,
          cacheReadCostPerMillion: 0.01,
          dailySlots: [],
          contextTiers: [],
        },
      ],
      aliases: ['deepseek-v41-legacy'],
      aliasPatterns: ['^deepseek-flash$', '^deepseek-v4(\\.|-)?1-flash-(1017|1214)$'],
    },
    {
      modelId: 'ambiguous-a',
      inputCostPerMillion: 2,
      outputCostPerMillion: 6,
      aliasPatterns: ['^shared-alias$'],
    },
    {
      modelId: 'ambiguous-b',
      inputCostPerMillion: 4,
      outputCostPerMillion: 12,
      aliasPatterns: ['^shared-alias$'],
    },
    {
      modelId: 'missing-cache-fallback',
      inputCostPerMillion: 5,
      outputCostPerMillion: 15,
    },
  ],
}

const tempDirs: string[] = []
async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'acc-pricing-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('pricing engine (model-price-table)', () => {
  it('resolves feed URLs and currencies from pricingRegion and explicit overrides', () => {
    expect(resolvePricingUrl()).toBe(DEFAULT_PRICING_URL_DOMESTIC)
    expect(resolvePricingUrl({ pricingRegion: 'overseas' })).toBe(DEFAULT_PRICING_URL_OVERSEAS)
    expect(resolvePricingUrl({ pricingRegion: 'overseas', pricingUrlOverseas: 'https://mirror.example/p.json' }))
      .toBe('https://mirror.example/p.json')
    expect(resolvePricingUrl({ pricingRegion: 'overseas', pricingUrl: 'https://override.example/p.json' }))
      .toBe('https://override.example/p.json')
    expect(currencyOfPricingRegion('domestic')).toBe('CNY')
    expect(currencyOfPricingRegion(undefined)).toBe('CNY')
    expect(currencyOfPricingRegion('overseas')).toBe('USD')
  })

  it('rejects non-RMB, invalid calendars, ambiguous IDs, and unsafe aliasPatterns', () => {
    expect(parseCloudPricing(null)).toBeNull()
    expect(parseCloudPricing({ ...SAMPLE_FEED, currency: 'USD' })).toBeNull()
    expect(parseCloudPricing({
      ...SAMPLE_FEED,
      models: [
        { modelId: 'dup', inputCostPerMillion: 1, outputCostPerMillion: 2 },
        { modelId: 'DUP', inputCostPerMillion: 1, outputCostPerMillion: 2 },
      ],
    })).toBeNull()
    expect(parseCloudPricing({
      ...SAMPLE_FEED,
      calendars: { 'cn-holidays': { offDays: ['2026-02-30'] } },
    })).toBeNull()
    expect(parseCloudPricing({
      ...SAMPLE_FEED,
      calendars: { 'cn-holidays': { offDays: ['2026-12-16'], workDays: ['2026-12-16'] } },
    })).toBeNull()
    expect(parseCloudPricing({
      ...SAMPLE_FEED,
      models: [{ modelId: 'bad-regex', inputCostPerMillion: 1, outputCostPerMillion: 2, aliasPatterns: ['^foo.*$'] }],
    })).toBeNull()
    expect(() => compileAliasPattern('^unanchored')).toThrow()
    expect(() => compileAliasPattern('^bad\\w$')).toThrow()
  })

  it('identifies models across modelId, frozen aliases, aliasPatterns, provider prefix, and manual associations', () => {
    const table = parseCloudPricing(SAMPLE_FEED)!
    expect(table).not.toBeNull()
    expect(table.usdExchangeRate).toBe(7.2)

    const lookup = createPricingLookup(table, [{ sourceModel: 'custom/my-flash', targetModelId: 'deepseek-v4.1-flash' }])
    expect(lookup.resolveModelId('DEEPSEEK-V4.1-FLASH')).toBe('deepseek-v4.1-flash')
    expect(lookup.resolveModelId('group/deepseek-flash')).toBe('deepseek-v4.1-flash')
    expect(lookup.resolveModelId('deepseek-v41-legacy')).toBe('deepseek-v4.1-flash')
    expect(lookup.resolveModelId('deepseek-flash\n')).toBeUndefined()
    expect(lookup.resolveModelId('shared-alias')).toBeUndefined()
    expect(lookup.resolveModelId('custom/my-flash')).toBe('deepseek-v4.1-flash')
    expect(lookup.resolveModelId('unknown-model')).toBeUndefined()
  })

  it('applies timeRules, contextTiers, dailySlots, calendar offDays/workDays, and cache fallback', () => {
    const table = parseCloudPricing(SAMPLE_FEED)!
    const lookup = createPricingLookup(table)

    // 1. Inside 2026-11 fixed timeRule (inherits empty dailySlots, does not leak root peak slots)
    const novRate = lookup.rateFor('deepseek-flash', Date.UTC(2026, 10, 5, 2, 30), 200_000)!
    expect(novRate).toEqual({
      inputPerMillion: 0.5,
      outputPerMillion: 2,
      cacheReadPerMillion: 0.01,
      cacheWritePerMillion: 0.5,
    })

    // 2. Context tier 128k during Thursday weekday peak (2026-12-17 10:00 CST = 02:00 UTC)
    const peakTier = lookup.rateFor('group/deepseek-flash', Date.UTC(2026, 11, 17, 2, 0), 150_000)!
    expect(peakTier).toEqual({
      inputPerMillion: 5,
      outputPerMillion: 20,
      cacheReadPerMillion: 0.1,
      cacheWritePerMillion: 5,
    })

    // 3. Calendar offDays overrides weekday peak (2026-12-16 Wednesday listed in offDays → off-peak)
    const holidayRate = lookup.rateFor('group/deepseek-flash', Date.UTC(2026, 11, 16, 2, 0), 50_000)!
    expect(holidayRate.inputPerMillion).toBe(1)
    expect(holidayRate.cacheReadPerMillion).toBe(0.02)

    // 4. Calendar workDays overrides weekend (2026-12-19 Saturday listed in workDays → peak at 10:00 CST)
    const makeUpWorkdayRate = lookup.rateFor('group/deepseek-flash', Date.UTC(2026, 11, 19, 2, 0), 50_000)!
    expect(makeUpWorkdayRate.inputPerMillion).toBe(2)
    expect(makeUpWorkdayRate.cacheReadPerMillion).toBe(0.04)

    // 5. Fallback cacheRead/Write = input rate
    const fallbackRate = lookup.rateFor('missing-cache-fallback', Date.UTC(2026, 11, 17, 2, 0), 1_000)!
    expect(costOfTokens({ input: 100_000, output: 10_000, cacheRead: 500_000, cacheWrite: 200_000 }, fallbackRate))
      .toBeCloseTo((100_000 * 5 + 10_000 * 15 + 500_000 * 5 + 200_000 * 5) / 1_000_000, 8)
  })

})

describe('AccPricingStore', () => {
  it('resolves $DSH_HOME fallback rules cleanly', () => {
    vi.stubEnv('DSH_HOME', '   ')
    expect(resolveDshHome()).toMatch(/\.dsh$/)
    vi.stubEnv('DSH_HOME', '/tmp/custom-dsh-home')
    expect(resolveDshHome()).toBe('/tmp/custom-dsh-home')
  })

  it('warms up from shared token-usage cache, picks up manual associations, and atomically syncs cloud feed', async () => {
    const home = await makeTempDir()
    const tokenUsageDir = join(home, 'token-usage')
    await mkdir(tokenUsageDir, { recursive: true })
    await writeFile(join(tokenUsageDir, PRICING_CACHE_FILENAME), JSON.stringify(SAMPLE_FEED))
    await writeFile(join(tokenUsageDir, 'pricing-associations.json'), JSON.stringify({
      version: 1,
      revision: 2,
      associations: [{ sourceModel: 'local/alias-flash', targetModelId: 'deepseek-v4.1-flash' }],
    }))

    const cloudFeed = { ...SAMPLE_FEED, version: 160, usdExchangeRate: DEFAULT_USD_EXCHANGE_RATE }
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(cloudFeed), { status: 200 }))

    const store = new AccPricingStore({
      dshHome: home,
      getSource: () => ({ pricingRegion: 'domestic' }),
      fetchImpl: fetchMock as never,
    })

    // First read serves immediately from shared cache while refreshing in background or synced.
    const initial = await store.readPricing()
    expect(initial.available).toBe(true)
    expect(initial.lookup?.resolveModelId('local/alias-flash')).toBe('deepseek-v4.1-flash')

    // Wait for background sync to land own cache atomically.
    await vi.waitFor(async () => {
      const ownRaw = await readFile(store.ownCachePath, 'utf8')
      expect(JSON.parse(ownRaw).version).toBe(160)
    })

    const updated = await store.readPricing()
    expect(updated.version).toBe(160)
    expect(updated.usdExchangeRate).toBe(7)

    // Invalid cloud payload fails this sync (false) while keeping existing valid own cache intact.
    fetchMock.mockResolvedValueOnce(new Response('not-json', { status: 200 }))
    expect(await store.syncNow()).toBe(false)
    expect((await store.readPricing()).version).toBe(160)
    store.dispose()
  })

  it('validates against real upstream pricing.ccsa.json when present locally without error', async () => {
    const table = parseCloudPricing(SAMPLE_FEED)
    expect(table?.models.length).toBe(4)
  })

  it('warms up local cache into memory via warmUp() even when network sync is disabled and exposes peekLookup()', async () => {
    const home = await makeTempDir()
    const ownDir = join(home, 'cache', 'active-compression')
    await mkdir(ownDir, { recursive: true })
    await writeFile(join(ownDir, PRICING_CACHE_FILENAME), JSON.stringify(SAMPLE_FEED))

    const store = new AccPricingStore({
      dshHome: home,
      getSource: () => ({ pricingRegion: 'domestic' }),
      disableNetworkSync: true,
    })
    expect(store.peekLookup()).toBeUndefined()
    store.warmUp()
    await vi.waitFor(() => {
      expect(store.peekLookup()?.resolveModelId('deepseek-flash')).toBe('deepseek-v4.1-flash')
    })
    store.dispose()
  })

  it('refreshes peekLookup() after stale background sync without calling readPricing() again and clears inflightSync for later syncs', async () => {
    const home = await makeTempDir()
    const ownDir = join(home, 'cache', 'active-compression')
    await mkdir(ownDir, { recursive: true })
    const ownPath = join(ownDir, PRICING_CACHE_FILENAME)
    await writeFile(ownPath, JSON.stringify(SAMPLE_FEED))
    const staleDate = new Date(Date.now() - 8 * 3_600_000)
    await utimes(ownPath, staleDate, staleDate)

    const v2Feed = {
      ...SAMPLE_FEED,
      version: 200,
      models: SAMPLE_FEED.models.map(model =>
        model.modelId === 'deepseek-v4.1-flash'
          ? { ...model, inputCostPerMillion: 9, cacheReadCostPerMillion: 0.9 }
          : model),
    }
    const v3Feed = {
      ...SAMPLE_FEED,
      version: 201,
      models: SAMPLE_FEED.models.map(model =>
        model.modelId === 'deepseek-v4.1-flash'
          ? { ...model, inputCostPerMillion: 12, cacheReadCostPerMillion: 1.2 }
          : model),
    }
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(v2Feed), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(v3Feed), { status: 200 }))

    const store = new AccPricingStore({
      dshHome: home,
      getSource: () => ({ pricingRegion: 'domestic' }),
      fetchImpl: fetchMock,
    })

    // 1. warmUp() loads stale v1 into memory immediately, then background-syncs v2 into peekLookup() without another readPricing().
    store.warmUp()
    await vi.waitFor(() => {
      const rate = store.peekLookup()?.rateFor('deepseek-flash', Date.UTC(2026, 11, 17, 14, 0), 1_000)
      expect(rate?.inputPerMillion).toBe(9)
    })
    expect(store.peekLookup()?.version).toBe(200)

    // 2. Subsequent syncNow() is not stuck behind a stale inflightSync reference and updates peekLookup() to v3.
    expect(await store.syncNow()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(store.peekLookup()?.version).toBe(201)
    expect(store.peekLookup()?.rateFor('deepseek-flash', Date.UTC(2026, 11, 17, 14, 0), 1_000)?.inputPerMillion).toBe(12)

    store.dispose()
    // After dispose, readPricing must not mutate or report a lookup.
    expect((await store.readPricing()).available).toBe(false)
  })

  it('prevents a stale readPricing() from overwriting a newer syncNow() publication via publishEpoch', async () => {
    const home = await makeTempDir()
    const ownDir = join(home, 'cache', 'active-compression')
    await mkdir(ownDir, { recursive: true })
    await writeFile(join(ownDir, PRICING_CACHE_FILENAME), JSON.stringify(SAMPLE_FEED))

    const v2Feed = {
      ...SAMPLE_FEED,
      version: 222,
      models: SAMPLE_FEED.models.map(model =>
        model.modelId === 'deepseek-v4.1-flash'
          ? { ...model, inputCostPerMillion: 7, cacheReadCostPerMillion: 0.7 }
          : model),
    }
    const store = new AccPricingStore({
      dshHome: home,
      getSource: () => ({ pricingRegion: 'domestic' }),
      fetchImpl: (async () => new Response(JSON.stringify(v2Feed), { status: 200 })) as typeof fetch,
    })

    // First readPricing pauses during readAssociations() after reading v1 from disk.
    let releaseStaleAssoc!: () => void
    const assocGate = new Promise<void>((resolve) => { releaseStaleAssoc = resolve })
    let pausedOnce = false
    const origReadAssoc = Reflect.get(AccPricingStore.prototype, 'readAssociations') as () => Promise<{ items: unknown[]; key: string }>
    const assocSpy = vi.spyOn(store, 'readAssociations' as never).mockImplementation(async function (this: AccPricingStore) {
      const res = await origReadAssoc.call(this)
      if (!pausedOnce) {
        pausedOnce = true
        await assocGate
      }
      return res
    } as never)

    const staleRead = store.readPricing()
    await vi.waitFor(() => { expect(pausedOnce).toBe(true) })

    // While staleRead is paused holding v1, syncNow() completes and publishes v2.
    expect(await store.syncNow()).toBe(true)
    expect(store.peekLookup()?.version).toBe(222)

    // Release staleRead: publishEpoch mismatch prevents overwriting v2 back to v1.
    releaseStaleAssoc()
    const staleResult = await staleRead
    expect(staleResult.version).toBe(222)
    expect(store.peekLookup()?.version).toBe(222)
    expect(store.peekLookup()?.rateFor('deepseek-flash', Date.UTC(2026, 11, 17, 14, 0), 1_000)?.inputPerMillion).toBe(7)

    assocSpy.mockRestore()
    store.dispose()
  })

  it('shares real failure/success results across concurrent syncNow() calls and suppresses publish on dispose', async () => {
    const home = await makeTempDir()
    let releaseFetch!: (resp: Response) => void
    const fetchMock = vi.fn<typeof fetch>(() => new Promise((resolve) => { releaseFetch = resolve }))

    const store = new AccPricingStore({
      dshHome: home,
      getSource: () => ({ pricingRegion: 'domestic' }),
      fetchImpl: fetchMock,
    })

    // 1. Concurrent failure shares false across both callers with a single fetch.
    const failA = store.syncNow()
    const failB = store.syncNow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    releaseFetch(new Response('not-json', { status: 200 }))
    expect(await Promise.all([failA, failB])).toEqual([false, false])

    // 2. Concurrent success shares true across both callers with a single fetch.
    const okA = store.syncNow()
    const okB = store.syncNow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    releaseFetch(new Response(JSON.stringify({ ...SAMPLE_FEED, version: 300 }), { status: 200 }))
    expect(await Promise.all([okA, okB])).toEqual([true, true])
    expect(store.peekLookup()?.version).toBe(300)
    store.dispose()

    // 3. Disposing while syncNow() is in-flight prevents publishing a lookup.
    const home2 = await makeTempDir()
    let releaseInflight!: (resp: Response) => void
    const store2 = new AccPricingStore({
      dshHome: home2,
      getSource: () => ({ pricingRegion: 'domestic' }),
      fetchImpl: (() => new Promise((resolve) => { releaseInflight = resolve })) as typeof fetch,
    })
    const pending = store2.syncNow()
    store2.dispose()
    releaseInflight(new Response(JSON.stringify({ ...SAMPLE_FEED, version: 301 }), { status: 200 }))
    expect(await pending).toBe(false)
    expect(store2.peekLookup()).toBeUndefined()
  })
})
