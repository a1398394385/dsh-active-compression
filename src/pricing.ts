/**
 * `model-price-table` 开放定价规范的纯计算引擎：
 * - 校验并加载 RMB 云端定价表（含 `calendars`、`timeRules`、`contextTiers`、`dailySlots`）；
 * - 按 `modelId` → 历史 `aliases` → `aliasPatterns` 三阶段（含 `provider/` 尾缀剥离）识别模型；
 * - 结合请求时间戳与上下文大小计算四维单价（元 / 百万 token）与请求成本。
 *
 * 本模块仅依赖标准 JS/Intl API，可在 Host 与纯测试中无副作用导入。
 * @module
 */

/** 国内（Gitee）官方 `model-price-table` 云端数据源。 */
export const DEFAULT_PRICING_URL_DOMESTIC =
  'https://gitee.com/oyw125/model-price-table/raw/master/model_pricing.json'

/** 海外（GitHub）官方 `model-price-table` 云端数据源。 */
export const DEFAULT_PRICING_URL_OVERSEAS =
  'https://raw.githubusercontent.com/LaoYueHanNi/model-price-table/master/model_pricing.json'

/** 云端源缺省 `usdExchangeRate` 时使用的人民币兑美元默认汇率。 */
export const DEFAULT_USD_EXCHANGE_RATE = 7

/** 峰谷时段的默认时钟偏移（北京时间 UTC+8）。 */
export const SLOT_TZ_OFFSET_HOURS = 8

const DEFAULT_CALENDAR_TZ = 'Asia/Shanghai'

/** 云端镜像区域（同时决定费用展示货币）。 */
export type PricingRegion = 'domestic' | 'overseas'

/** 前端费用的展示货币。 */
export type PricingCurrency = 'CNY' | 'USD'

/** 确定镜像同步 URL 的配置输入。 */
export interface PricingSourceInput {
  readonly pricingUrl?: string
  readonly pricingUrlDomestic?: string
  readonly pricingUrlOverseas?: string
  readonly pricingRegion?: PricingRegion
}

/** 一次请求解析出的四维单价（单位：人民币元 / 百万 token）。 */
export interface ModelPricingRates {
  readonly inputPerMillion: number
  readonly outputPerMillion: number
  readonly cacheReadPerMillion: number
  readonly cacheWritePerMillion: number
}

/** 单次峰谷窗口。 */
export interface PricingWindow {
  readonly startMinute: number
  readonly endMinute: number
}

/** 解析后的节假日/例外日历。 */
export interface PricingCalendar {
  readonly label?: string
  readonly timeZone: string
  readonly offDays: ReadonlySet<string>
  readonly workDays: ReadonlySet<string>
}

/** 节点上的单个峰谷时段覆盖。 */
export interface PricingSlot {
  readonly label?: string
  readonly windows: readonly PricingWindow[]
  readonly daysOfWeek?: readonly number[]
  readonly calendar?: string
  readonly rates: ModelPricingRates
}

/** 容器内的一档上下文阶梯定价。 */
export interface PricingContextTier {
  readonly threshold: number
  readonly rates: ModelPricingRates
  readonly dailySlots: readonly PricingSlot[]
}

/** 闭区间 `[startTime, endTime]`（Unix 秒）内的时期覆盖规则。 */
export interface PricingTimeRule {
  readonly label?: string
  readonly startTime: number
  readonly endTime: number
  readonly rates: ModelPricingRates
  readonly dailySlots: readonly PricingSlot[]
  readonly contextTiers: readonly PricingContextTier[]
}

/** 单个模型的完整规则集合。 */
export interface PricingModelEntry {
  readonly modelId: string
  readonly family?: string
  readonly aliases: readonly string[]
  readonly aliasPatterns: readonly string[]
  readonly rates: ModelPricingRates
  readonly dailySlots: readonly PricingSlot[]
  readonly contextTiers: readonly PricingContextTier[]
  readonly timeRules: readonly PricingTimeRule[]
}

/** 通过结构、正则与日历引用的完整验证后生成的定价表快照。 */
export interface CloudPricingTable {
  readonly version: number
  readonly updatedAt: number
  readonly usdExchangeRate: number
  readonly calendars: ReadonlyMap<string, PricingCalendar>
  readonly models: readonly PricingModelEntry[]
}

/** 用户通过辅助配置文件指定的人工模型别名映射。 */
export interface ManualModelAssociation {
  readonly sourceModel: string
  readonly targetModelId: string
}

/** 查询器对单次请求做模型解析、费率计算与元信息汇总的接口。 */
export interface PricingLookup {
  readonly version: number
  readonly updatedAt: number
  readonly usdExchangeRate: number
  /** 按模型名、请求毫秒时间戳与输入上下文估算单价（元 / 百万 token）；未知模型返回 `undefined`。 */
  rateFor(modelName: string, timeMs: number, contextTokens: number): ModelPricingRates | undefined
  /** 按三阶段识别及可选人工关联解析模型标准化 ID。 */
  resolveModelId(modelName: string): string | undefined
}

/** 四个用量桶的 token 计数（用于统一计算 RMB 成本）。 */
export interface TokenUsageBuckets {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/**
 * 解析当前生效的定价镜像下载地址。
 * 优先级：`pricingUrl`（全覆写） > 区域对应镜像覆写 > 官方 Gitee / GitHub 源。
 * @param input - 定价区域与可选覆写地址。
 * @returns 目标 JSON URL。
 */
export function resolvePricingUrl(input: PricingSourceInput = {}): string {
  if (input.pricingUrl !== undefined && input.pricingUrl.trim() !== '') return input.pricingUrl.trim()
  if (input.pricingRegion === 'overseas') {
    if (input.pricingUrlOverseas !== undefined && input.pricingUrlOverseas.trim() !== '') {
      return input.pricingUrlOverseas.trim()
    }
    return DEFAULT_PRICING_URL_OVERSEAS
  }
  if (input.pricingUrlDomestic !== undefined && input.pricingUrlDomestic.trim() !== '') {
    return input.pricingUrlDomestic.trim()
  }
  return DEFAULT_PRICING_URL_DOMESTIC
}

/**
 * 根据区域配置推导前端展示货币：`overseas` 展示 USD（`$`），其余展示 CNY（`￥`）。
 * @param region - 云端镜像区域。
 * @returns `'CNY'` 或 `'USD'`。
 */
export function currencyOfPricingRegion(region?: PricingRegion): PricingCurrency {
  return region === 'overseas' ? 'USD' : 'CNY'
}

/** ASCII-only 小写折叠（严格对齐 `model-price-table` 规范）。 */
export function asciiFold(value: string): string {
  return value.replace(/[A-Z]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 32))
}

/** 从带 `/` 的路由名提取最后一段模型标识（如 `group/deepseek-flash` → `deepseek-flash`）。 */
export function providerSuffix(name: string): string | undefined {
  const parts = name.split('/')
  return parts.length > 1 && parts.every(part => part !== '') ? parts.at(-1) : undefined
}

const MAX_PATTERN_NESTING = 32

/**
 * 校验并编译 `model-price-table` 的便携 ECMAScript 别名正则子集：
 * 要求 `^...$` 锚定，仅允许字母数字 `/ _ : -`、转义标点、分组 `(...)`、分支 `|` 与可选 `?`。
 * @param pattern - 原始 `aliasPatterns[]` 项。
 * @returns 带 `i` 标志的 `RegExp` 对象。
 * @throws 违反便携子集语法时抛出 Error。
 */
export function compileAliasPattern(pattern: string): RegExp {
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) {
    throw new Error(`alias pattern must be anchored with ^ and $: ${pattern}`)
  }
  const body = pattern.slice(1, -1)
  let offset = 0

  function parseGroup(depth: number): void {
    if (depth > MAX_PATTERN_NESTING) throw new Error('alias pattern nesting is too deep')
    let atoms = 0
    while (offset < body.length && body[offset] !== ')') {
      const ch = body[offset]!
      offset += 1
      if (ch === '|') {
        if (atoms === 0) throw new Error(`empty branch in alias pattern: ${pattern}`)
        atoms = 0
        continue
      }
      if (ch === '(') {
        parseGroup(depth + 1)
        if (body[offset] !== ')') throw new Error(`unclosed group in alias pattern: ${pattern}`)
        offset += 1
      } else if (ch === '\\') {
        const escaped = body[offset]
        if (escaped === undefined || /[A-Za-z0-9\s]/.test(escaped)) {
          throw new Error(`alias pattern allows escaped punctuation only: ${pattern}`)
        }
        offset += 1
      } else if (!/[A-Za-z0-9_/:\-]/.test(ch)) {
        throw new Error(`unsupported character "${ch}" in alias pattern: ${pattern}`)
      }
      atoms += 1
      if (body[offset] === '?') offset += 1
    }
    if (atoms === 0) throw new Error(`empty group or branch in alias pattern: ${pattern}`)
  }

  parseGroup(0)
  if (offset !== body.length) throw new Error(`unbalanced group in alias pattern: ${pattern}`)
  return new RegExp(pattern, 'i')
}

/** 要求整串精确匹配（拒绝 JS 中 `$` 匹配末尾 `\n` 的偏差）。 */
export function matchesAliasPattern(regex: RegExp, candidate: string): boolean {
  const match = regex.exec(candidate)
  return match !== null && match.index === 0 && match[0].length === candidate.length
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonNegFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

const CALENDAR_KEY_RE = /^[a-z0-9-]+$/
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

function isValidGregorianDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_RE.test(value)) return false
  const [yText, mText, dText] = value.split('-')
  const y = Number(yText)
  const m = Number(mText)
  const d = Number(dText)
  const utc = new Date(Date.UTC(y, m - 1, d))
  return utc.getUTCFullYear() === y && utc.getUTCMonth() + 1 === m && utc.getUTCDate() === d
}

function parseDateSet(value: unknown): Set<string> | null {
  if (value === undefined) return new Set()
  if (!Array.isArray(value)) return null
  const out = new Set<string>()
  for (const item of value) {
    if (!isValidGregorianDateKey(item) || out.has(item)) return null
    out.add(item)
  }
  return out
}

function parseCalendars(raw: unknown): Map<string, PricingCalendar> | null {
  if (raw === undefined) return new Map()
  if (!isObjectRecord(raw)) return null
  const calendars = new Map<string, PricingCalendar>()
  for (const [id, entry] of Object.entries(raw)) {
    if (!CALENDAR_KEY_RE.test(id) || !isObjectRecord(entry)) return null
    if (entry.label !== undefined && (typeof entry.label !== 'string' || entry.label === '')) return null
    if (entry.timeZone !== undefined && (typeof entry.timeZone !== 'string' || entry.timeZone === '')) return null
    const offDays = parseDateSet(entry.offDays)
    const workDays = parseDateSet(entry.workDays)
    if (offDays === null || workDays === null) return null
    for (const day of workDays) {
      if (offDays.has(day)) return null
    }
    const timeZone = entry.timeZone ?? DEFAULT_CALENDAR_TZ
    if (timeZone !== DEFAULT_CALENDAR_TZ) {
      try {
        // 预先验证自定义 IANA 时区合法，避免请求计算阶段报错。
        new Intl.DateTimeFormat('en-CA', { timeZone }).format(0)
      } catch {
        return null
      }
    }
    calendars.set(id, {
      ...(entry.label === undefined ? {} : { label: entry.label }),
      timeZone,
      offDays,
      workDays,
    })
  }
  return calendars
}

function parseNodeRates(node: Record<string, unknown>): ModelPricingRates | null {
  if (!isNonNegFinite(node.inputCostPerMillion) || !isNonNegFinite(node.outputCostPerMillion)) return null
  const input = node.inputCostPerMillion
  const output = node.outputCostPerMillion
  if (node.cacheReadCostPerMillion !== undefined && !isNonNegFinite(node.cacheReadCostPerMillion)) return null
  if (node.cacheCreationCostPerMillion !== undefined && !isNonNegFinite(node.cacheCreationCostPerMillion)) return null
  return {
    inputPerMillion: input,
    outputPerMillion: output,
    cacheReadPerMillion: (node.cacheReadCostPerMillion as number | undefined) ?? input,
    cacheWritePerMillion: (node.cacheCreationCostPerMillion as number | undefined) ?? input,
  }
}

function parseDailySlots(
  raw: unknown,
  calendars: ReadonlyMap<string, PricingCalendar>,
): PricingSlot[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: PricingSlot[] = []
  for (const item of raw) {
    if (!isObjectRecord(item)) return null
    const rates = parseNodeRates(item)
    if (rates === null || !Array.isArray(item.windows)) return null
    const windows: PricingWindow[] = []
    for (const w of item.windows) {
      if (!isObjectRecord(w) || !isNonNegFinite(w.startMinute) || !isNonNegFinite(w.endMinute)) continue
      windows.push({ startMinute: w.startMinute, endMinute: w.endMinute })
    }
    if (windows.length === 0) return null
    if (item.calendar !== undefined) {
      if (typeof item.calendar !== 'string' || item.calendar === '' || !calendars.has(item.calendar)) return null
    }
    const days = Array.isArray(item.daysOfWeek)
      ? [...new Set(item.daysOfWeek.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 7))]
      : undefined
    out.push({
      ...(typeof item.label === 'string' && item.label !== '' ? { label: item.label } : {}),
      windows,
      ...(days !== undefined && days.length > 0 ? { daysOfWeek: days } : {}),
      ...(typeof item.calendar === 'string' ? { calendar: item.calendar } : {}),
      rates,
    })
  }
  return out
}

function parseContextTiers(
  raw: unknown,
  calendars: ReadonlyMap<string, PricingCalendar>,
): PricingContextTier[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: PricingContextTier[] = []
  for (const item of raw) {
    if (!isObjectRecord(item) || !isNonNegFinite(item.threshold)) return null
    const rates = parseNodeRates(item)
    const dailySlots = parseDailySlots(item.dailySlots, calendars)
    if (rates === null || dailySlots === null) return null
    out.push({ threshold: item.threshold, rates, dailySlots })
  }
  return out
}

function parseTimeRules(
  raw: unknown,
  calendars: ReadonlyMap<string, PricingCalendar>,
): PricingTimeRule[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: PricingTimeRule[] = []
  for (const item of raw) {
    if (!isObjectRecord(item) || !isNonNegFinite(item.startTime) || !isNonNegFinite(item.endTime)) return null
    if (item.endTime <= 0 || item.startTime > item.endTime) continue
    const rates = parseNodeRates(item)
    const dailySlots = parseDailySlots(item.dailySlots, calendars)
    const contextTiers = parseContextTiers(item.contextTiers, calendars)
    if (rates === null || dailySlots === null || contextTiers === null) return null
    out.push({
      ...(typeof item.label === 'string' && item.label !== '' ? { label: item.label } : {}),
      startTime: item.startTime,
      endTime: item.endTime,
      rates,
      dailySlots,
      contextTiers,
    })
  }
  return out
}

function parseStringArray(raw: unknown): string[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || item === '' || seen.has(item)) return null
    seen.add(item)
    out.push(item)
  }
  return out
}

/**
 * 解析并校验云端 `model_pricing.json` / `pricing.ccsa.json` 内容。
 * 遇到非 RMB、日历/正则校验失败或唯一性冲突时返回 `null`，绝不静默误算。
 * @param value - JSON 解析后的原始值。
 * @returns 通过校验的定价表，不合法时返回 `null`。
 */
export function parseCloudPricing(value: unknown): CloudPricingTable | null {
  if (!isObjectRecord(value)) return null
  if (value.currency !== 'RMB' || !Array.isArray(value.models)) return null
  const calendars = parseCalendars(value.calendars)
  if (calendars === null) return null

  const seenIds = new Set<string>()
  const models: PricingModelEntry[] = []

  for (const raw of value.models) {
    if (!isObjectRecord(raw) || typeof raw.modelId !== 'string' || raw.modelId === '') return null
    const foldedId = asciiFold(raw.modelId)
    if (seenIds.has(foldedId)) return null
    seenIds.add(foldedId)

    const rates = parseNodeRates(raw)
    const dailySlots = parseDailySlots(raw.dailySlots, calendars)
    const contextTiers = parseContextTiers(raw.contextTiers, calendars)
    const timeRules = parseTimeRules(raw.timeRules, calendars)
    const aliases = parseStringArray(raw.aliases)
    const aliasPatterns = parseStringArray(raw.aliasPatterns)
    if (
      rates === null
      || dailySlots === null
      || contextTiers === null
      || timeRules === null
      || aliases === null
      || aliasPatterns === null
    ) {
      return null
    }
    try {
      for (const pattern of aliasPatterns) compileAliasPattern(pattern)
    } catch {
      return null
    }

    models.push({
      modelId: raw.modelId,
      ...(typeof raw.family === 'string' && raw.family !== '' ? { family: raw.family } : {}),
      aliases,
      aliasPatterns,
      rates,
      dailySlots,
      contextTiers,
      timeRules,
    })
  }

  return {
    version: isNonNegFinite(value.version) ? value.version : 0,
    updatedAt: isNonNegFinite(value.updatedAt) ? value.updatedAt : 0,
    usdExchangeRate: isPositiveFinite(value.usdExchangeRate) ? value.usdExchangeRate : DEFAULT_USD_EXCHANGE_RATE,
    calendars,
    models,
  }
}

interface DayClockParts {
  dayKey: string
  weekday: number
  minuteOfDay: number
}

const tzFormatterCache = new Map<string, Intl.DateTimeFormat>()

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
}

function clockInTimeZone(epochSeconds: number, timeZone: string): DayClockParts {
  if (timeZone === DEFAULT_CALENDAR_TZ) {
    const localSec = epochSeconds + SLOT_TZ_OFFSET_HOURS * 3600
    const localDay = Math.floor(localSec / 86_400)
    const secondOfDay = ((localSec % 86_400) + 86_400) % 86_400
    const dt = new Date(localDay * 86_400_000)
    const y = String(dt.getUTCFullYear()).padStart(4, '0')
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
    const d = String(dt.getUTCDate()).padStart(2, '0')
    const weekday = (((localDay + 3) % 7) + 7) % 7 + 1
    return {
      dayKey: `${y}-${m}-${d}`,
      weekday,
      minuteOfDay: Math.floor(secondOfDay / 60),
    }
  }

  let fmt = tzFormatterCache.get(timeZone)
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
    tzFormatterCache.set(timeZone, fmt)
  }
  const parts = fmt.formatToParts(new Date(epochSeconds * 1000))
  const byType = new Map(parts.map(p => [p.type, p.value]))
  const year = byType.get('year') ?? '1970'
  const month = byType.get('month') ?? '01'
  const day = byType.get('day') ?? '01'
  const rawHour = Number(byType.get('hour') ?? '0')
  const hour = rawHour === 24 ? 0 : rawHour
  const minute = Number(byType.get('minute') ?? '0')
  const weekday = WEEKDAY_MAP[byType.get('weekday') ?? 'Mon'] ?? 1
  return {
    dayKey: `${year}-${month}-${day}`,
    weekday,
    minuteOfDay: hour * 60 + minute,
  }
}

function matchDailySlot(
  slots: readonly PricingSlot[],
  epochSeconds: number,
  calendars: ReadonlyMap<string, PricingCalendar>,
): PricingSlot | undefined {
  for (const slot of slots) {
    const cal = slot.calendar === undefined ? undefined : calendars.get(slot.calendar)
    const clock = clockInTimeZone(epochSeconds, cal?.timeZone ?? DEFAULT_CALENDAR_TZ)
    if (cal !== undefined && cal.offDays.has(clock.dayKey)) continue
    const bypassDaysOfWeek = cal !== undefined && cal.workDays.has(clock.dayKey)
    if (!bypassDaysOfWeek && slot.daysOfWeek !== undefined && slot.daysOfWeek.length > 0) {
      if (!slot.daysOfWeek.includes(clock.weekday)) continue
    }
    if (slot.windows.some(w => clock.minuteOfDay >= w.startMinute && clock.minuteOfDay < w.endMinute)) {
      return slot
    }
  }
  return undefined
}

function selectContextTier(tiers: readonly PricingContextTier[], contextTokens: number): PricingContextTier | undefined {
  let best: PricingContextTier | undefined
  for (const tier of tiers) {
    if (tier.threshold <= contextTokens && (best === undefined || tier.threshold > best.threshold)) {
      best = tier
    }
  }
  return best
}

function matchTimeRule(model: PricingModelEntry, seconds: number): PricingTimeRule | undefined {
  return model.timeRules.find(
    rule => (rule.startTime !== 0 || rule.endTime !== 0) && seconds >= rule.startTime && seconds <= rule.endTime,
  )
}

/**
 * 按三层互斥规则计算一个模型的最终四维单价（`timeRules` → `contextTiers` → `dailySlots`）。
 * 命中阶梯或时间规则时，峰谷槽仅查看该节点自身挂载的 `dailySlots`，绝不回退继承根峰谷。
 * @param model - 模型定价条目。
 * @param calendars - 顶层日历映射。
 * @param timeMs - 请求毫秒时间戳。
 * @param contextTokens - 请求输入端上下文长度（`input + cacheRead + cacheWrite`）。
 * @returns 命中的四维单价（元 / 百万 token）。
 */
export function resolveModelRates(
  model: PricingModelEntry,
  calendars: ReadonlyMap<string, PricingCalendar>,
  timeMs: number,
  contextTokens: number,
): ModelPricingRates {
  const seconds = Math.floor(timeMs / 1000)
  const timeRule = matchTimeRule(model, seconds)
  const tiers = timeRule === undefined ? model.contextTiers : timeRule.contextTiers
  const tier = selectContextTier(tiers, contextTokens)
  const activeNode = tier !== undefined
    ? { rates: tier.rates, dailySlots: tier.dailySlots }
    : timeRule !== undefined
      ? { rates: timeRule.rates, dailySlots: timeRule.dailySlots }
      : { rates: model.rates, dailySlots: model.dailySlots }
  const slot = matchDailySlot(activeNode.dailySlots, seconds, calendars)
  return slot === undefined ? activeNode.rates : slot.rates
}

function addLookupSet(map: Map<string, Set<string>>, rawKey: string, modelId: string): void {
  const key = asciiFold(rawKey)
  let set = map.get(key)
  if (set === undefined) {
    set = new Set<string>()
    map.set(key, set)
  }
  set.add(modelId)
}

function uniqueMatch(candidates: Set<string> | undefined): string | undefined {
  if (candidates === undefined || candidates.size !== 1) return undefined
  return candidates.values().next().value
}

/**
 * 基于已解析定价表与可选人工关联创建可缓存的快速定价查询器。
 * @param table - `parseCloudPricing` 产出的合法定价表。
 * @param associations - 可选的人工 `sourceModel → targetModelId` 映射列表（仅自动未命中时兜底）。
 * @returns 定价查询实例。
 */
export function createPricingLookup(
  table: CloudPricingTable,
  associations: readonly ManualModelAssociation[] = [],
): PricingLookup {
  const byModelId = new Map<string, PricingModelEntry>()
  const exactIdIndex = new Map<string, Set<string>>()
  const exactAliasIndex = new Map<string, Set<string>>()
  const compiledPatterns: Array<{ modelId: string; regex: RegExp }> = []

  for (const model of table.models) {
    byModelId.set(model.modelId, model)
    addLookupSet(exactIdIndex, model.modelId, model.modelId)
    for (const alias of model.aliases) {
      addLookupSet(exactAliasIndex, alias, model.modelId)
    }
    for (const pattern of model.aliasPatterns) {
      compiledPatterns.push({ modelId: model.modelId, regex: compileAliasPattern(pattern) })
    }
  }

  const manualIndex = new Map<string, string>()
  const foldedModelIdToCanonical = new Map<string, string>()
  for (const model of table.models) foldedModelIdToCanonical.set(asciiFold(model.modelId), model.modelId)
  for (const assoc of associations) {
    const target = foldedModelIdToCanonical.get(asciiFold(assoc.targetModelId))
    if (target !== undefined) manualIndex.set(asciiFold(assoc.sourceModel), target)
  }

  const resolvedCache = new Map<string, string | null>()

  const resolveAutomatic = (rawName: string): string | undefined => {
    if (rawName === '') return undefined
    const suffix = providerSuffix(rawName)
    const candidates = suffix === undefined ? [rawName] : [rawName, suffix]

    // 1. Exact modelId match
    for (const candidate of candidates) {
      const hits = exactIdIndex.get(asciiFold(candidate))
      if (hits !== undefined && hits.size > 0) return uniqueMatch(hits)
    }
    // 2. Exact frozen aliases match
    for (const candidate of candidates) {
      const hits = exactAliasIndex.get(asciiFold(candidate))
      if (hits !== undefined && hits.size > 0) return uniqueMatch(hits)
    }
    // 3. Portable regex aliasPatterns match (full-span, case-insensitive)
    const regexHits = new Set<string>()
    for (const { modelId, regex } of compiledPatterns) {
      for (const candidate of candidates) {
        if (matchesAliasPattern(regex, candidate)) regexHits.add(modelId)
      }
    }
    return uniqueMatch(regexHits)
  }

  const resolveModelId = (modelName: string): string | undefined => {
    if (modelName === '') return undefined
    const cached = resolvedCache.get(modelName)
    if (cached !== undefined) return cached ?? undefined
    const auto = resolveAutomatic(modelName)
    const finalId = auto ?? manualIndex.get(asciiFold(modelName))
    resolvedCache.set(modelName, finalId ?? null)
    return finalId
  }

  const findModel = (modelName: string): PricingModelEntry | undefined => {
    const id = resolveModelId(modelName)
    return id === undefined ? undefined : byModelId.get(id)
  }

  return {
    version: table.version,
    updatedAt: table.updatedAt,
    usdExchangeRate: table.usdExchangeRate,
    resolveModelId,
    rateFor(modelName: string, timeMs: number, contextTokens: number): ModelPricingRates | undefined {
      const model = findModel(modelName)
      return model === undefined ? undefined : resolveModelRates(model, table.calendars, timeMs, contextTokens)
    },
  }
}

/**
 * 按四维单价计算一组 token 的费用（人民币元）。
 * @param tokens - 四维 token 数量。
 * @param rates - 单价（元 / 百万 token）。
 * @returns 总费用（人民币元）。
 */
export function costOfTokens(tokens: TokenUsageBuckets, rates: ModelPricingRates): number {
  const M = 1_000_000
  return (
    (tokens.input * rates.inputPerMillion)
    + (tokens.output * rates.outputPerMillion)
    + (tokens.cacheRead * rates.cacheReadPerMillion)
    + (tokens.cacheWrite * rates.cacheWritePerMillion)
  ) / M
}
