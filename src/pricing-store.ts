/**
 * Host 端 `model-price-table` 镜像缓存与后台异步同步管理：
 * - 自有缓存置于 `<DSH_HOME>/cache/active-compression/pricing.ccsa.json`；
 * - 若自有缓存尚未就绪，可零延迟复用本机 `<DSH_HOME>/token-usage/pricing.ccsa.json` 与
 *   `pricing-associations.json` 作暖机与人工别名兜底（无对 `token-usage` 插件的运行依赖）；
 * - 后台按需从官方 Gitee / GitHub 镜像同步、严格校验并原子替换。
 *
 * @module
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  createPricingLookup,
  parseCloudPricing,
  resolvePricingUrl,
  type CloudPricingTable,
  type ManualModelAssociation,
  type PricingLookup,
  type PricingSourceInput,
} from './pricing.ts'

/** 缓存目录内的标准云端镜像文件名。 */
export const PRICING_CACHE_FILENAME = 'pricing.ccsa.json'

/** 默认云端刷新间隔（6 小时）。 */
export const PRICING_REFRESH_INTERVAL_MS = 6 * 3_600_000

/** 与 analyzer / token-usage 一致的下载体积硬上限（1 MiB）。 */
const MAX_FEED_BYTES = 1_048_576
const FETCH_TIMEOUT_MS = 5_000
const SHARED_ASSOCIATIONS_FILENAME = 'pricing-associations.json'

/** 解析日志接收器最小接口。 */
export interface PricingLogger {
  warn(message: string): void
}

/** 构造 PricingStore 的可选依赖与路径覆写。 */
export interface AccPricingStoreOptions {
  /** 动态读取当前插件的镜像区域与 URL 覆写配置。 */
  readonly getSource: () => PricingSourceInput
  /** 显式 `$DSH_HOME` 覆写（测试用）；省略时遵循 `$DSH_HOME` → `~/.dsh`。 */
  readonly dshHome?: string
  /** 可选自定义 `fetch`（测试注入）。 */
  readonly fetchImpl?: typeof fetch
  /** 刷新周期（毫秒），默认 6 小时。 */
  readonly refreshIntervalMs?: number
  /** 诊断日志输出。 */
  readonly logger?: PricingLogger
  /** 禁用自动云端拉取（纯离线/静态场景，如无外部配置 `Remote` 单测）。 */
  readonly disableNetworkSync?: boolean
}

/** 对外暴露的定价读取结果，供统计计算与 `overview` 快照包装元数据。 */
export interface PricingSnapshotState {
  readonly lookup: PricingLookup | undefined
  readonly available: boolean
  readonly version: number | undefined
  readonly usdExchangeRate: number | undefined
}

interface ParsedFileCache<T> {
  path: string
  mtimeMs: number
  size: number
  value: T | null
}

/**
 * 解析当前生效的 DSH 数据根目录：显式参数 → 非空 `$DSH_HOME` → `~/.dsh`。
 * 支持前导 `~` 与 `~/` 展开。
 * @param configured - 可选显式目录覆盖。
 * @returns 规范化后的绝对路径。
 */
export function resolveDshHome(configured?: string): string {
  const fromEnv = process.env.DSH_HOME
  const raw = configured !== undefined && configured.trim() !== ''
    ? configured
    : fromEnv !== undefined && fromEnv.trim() !== ''
      ? fromEnv
      : join(homedir(), '.dsh')
  const trimmed = raw.trim()
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return resolve(join(homedir(), trimmed.slice(2)))
  return resolve(trimmed)
}

function parseAssociationsJson(raw: unknown): ManualModelAssociation[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return []
  const record = raw as Record<string, unknown>
  if (record.version !== 1 || !Array.isArray(record.associations)) return []
  const out: ManualModelAssociation[] = []
  for (const row of record.associations) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue
    const item = row as Record<string, unknown>
    if (
      typeof item.sourceModel === 'string'
      && item.sourceModel !== ''
      && typeof item.targetModelId === 'string'
      && item.targetModelId !== ''
    ) {
      out.push({ sourceModel: item.sourceModel, targetModelId: item.targetModelId })
    }
  }
  return out
}

async function fileMeta(path: string): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const info = await stat(path)
    return { mtimeMs: info.mtimeMs, size: info.size }
  } catch {
    return null
  }
}

/**
 * 管理本地镜像读取、文件变更复用缓存及后台云端刷新，退出时自动中止进行中的请求。
 */
export class AccPricingStore {
  readonly ownCachePath: string
  readonly sharedCachePath: string
  readonly sharedAssociationsPath: string

  private readonly getSource: () => PricingSourceInput
  private readonly fetchImpl: typeof fetch
  private readonly refreshIntervalMs: number
  private readonly logger: PricingLogger | undefined
  private readonly disableNetworkSync: boolean
  private readonly lifetime = new AbortController()

  private tableCache: ParsedFileCache<CloudPricingTable> | null = null
  private assocCache: ParsedFileCache<ManualModelAssociation[]> | null = null
  private cachedLookup: { table: CloudPricingTable; assocKey: string; lookup: PricingLookup } | null = null

  private inflightSync: Promise<boolean> | null = null
  private publishEpoch = 0
  private lastSyncUrl: string | null = null
  private lastAttemptAt = 0

  constructor(options: AccPricingStoreOptions) {
    const home = resolveDshHome(options.dshHome)
    this.ownCachePath = join(home, 'cache', 'active-compression', PRICING_CACHE_FILENAME)
    this.sharedCachePath = join(home, 'token-usage', PRICING_CACHE_FILENAME)
    this.sharedAssociationsPath = join(home, 'token-usage', SHARED_ASSOCIATIONS_FILENAME)
    this.getSource = options.getSource
    this.fetchImpl = options.fetchImpl ?? fetch
    this.refreshIntervalMs = options.refreshIntervalMs ?? PRICING_REFRESH_INTERVAL_MS
    this.logger = options.logger
    this.disableNetworkSync = options.disableNetworkSync ?? false
  }

  /** 启动后台预热（先加载本地缓存入内存，再按需联网刷新；绝不阻塞插件挂载）。 */
  warmUp(): void {
    if (this.lifetime.signal.aborted) return
    void this.readPricing().catch(() => undefined)
  }

  /** 同步读取当前已加载到内存的定价查询器；尚未暖机完成时返回 undefined，绝不阻塞主流程。 */
  peekLookup(): PricingLookup | undefined {
    return this.cachedLookup?.lookup
  }

  /** 释放资源并取消在途网络同步请求。 */
  dispose(): void {
    this.lifetime.abort()
  }

  private async readTableFrom(path: string): Promise<{ table: CloudPricingTable | null; mtimeMs: number | null }> {
    const meta = await fileMeta(path)
    if (meta === null) return { table: null, mtimeMs: null }
    if (
      this.tableCache !== null
      && this.tableCache.path === path
      && this.tableCache.mtimeMs === meta.mtimeMs
      && this.tableCache.size === meta.size
    ) {
      return { table: this.tableCache.value, mtimeMs: meta.mtimeMs }
    }
    let parsed: CloudPricingTable | null = null
    try {
      const text = await readFile(path, 'utf8')
      parsed = parseCloudPricing(JSON.parse(text))
    } catch {
      parsed = null
    }
    this.tableCache = { path, mtimeMs: meta.mtimeMs, size: meta.size, value: parsed }
    return { table: parsed, mtimeMs: meta.mtimeMs }
  }

  private async readAssociations(): Promise<{ items: ManualModelAssociation[]; key: string }> {
    const meta = await fileMeta(this.sharedAssociationsPath)
    if (meta === null) return { items: [], key: 'none' }
    if (
      this.assocCache !== null
      && this.assocCache.path === this.sharedAssociationsPath
      && this.assocCache.mtimeMs === meta.mtimeMs
      && this.assocCache.size === meta.size
    ) {
      return { items: this.assocCache.value ?? [], key: `${meta.mtimeMs}:${meta.size}` }
    }
    let items: ManualModelAssociation[] = []
    try {
      const text = await readFile(this.sharedAssociationsPath, 'utf8')
      items = parseAssociationsJson(JSON.parse(text))
    } catch {
      items = []
    }
    this.assocCache = { path: this.sharedAssociationsPath, mtimeMs: meta.mtimeMs, size: meta.size, value: items }
    return { items, key: `${meta.mtimeMs}:${meta.size}` }
  }

  /**
   * 立即执行一次校验型云端同步（共享进行中请求）；失败时保留原有本地缓存。
   */
  async syncNow(signal?: AbortSignal): Promise<boolean> {
    if (this.disableNetworkSync || this.lifetime.signal.aborted || signal?.aborted) return false
    const targetUrl = resolvePricingUrl(this.getSource())
    if (this.inflightSync !== null) {
      return await this.inflightSync
    }

    const task = (async (): Promise<boolean> => {
      this.lastAttemptAt = Date.now()
      this.lastSyncUrl = targetUrl
      const combined = AbortSignal.any([
        this.lifetime.signal,
        AbortSignal.timeout(FETCH_TIMEOUT_MS),
        ...(signal === undefined ? [] : [signal]),
      ])
      const response = await this.fetchImpl(targetUrl, { signal: combined })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const text = await response.text()
      if (text.length > MAX_FEED_BYTES) throw new Error('pricing feed exceeds 1 MiB limit')
      const table = parseCloudPricing(JSON.parse(text))
      if (table === null) throw new Error('pricing feed failed RMB/schema validation')

      const tmp = `${this.ownCachePath}.${process.pid}.${randomUUID()}.tmp`
      await mkdir(dirname(this.ownCachePath), { recursive: true })
      try {
        await writeFile(tmp, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
        if (this.lifetime.signal.aborted) return false
        await rename(tmp, this.ownCachePath)
      } finally {
        await unlink(tmp).catch(() => undefined)
      }
      // 刷新文件缓存并在发布新查询器前递增单调纪元，防止并发旧 readPricing 盖回旧版本。
      this.tableCache = null
      if (this.lifetime.signal.aborted) return false
      const assoc = await this.readAssociations()
      if (this.lifetime.signal.aborted) return false
      this.publishEpoch += 1
      this.cachedLookup = {
        table,
        assocKey: assoc.key,
        lookup: createPricingLookup(table, assoc.items),
      }
      return true
    })()

    const wrapped: Promise<boolean> = task.catch((error: unknown) => {
      if (!this.lifetime.signal.aborted && !signal?.aborted) {
        const reason = error instanceof Error ? error.message : String(error)
        this.logger?.warn(`active-compression: cloud pricing sync skipped (${targetUrl}): ${reason}`)
      }
      return false
    }).finally(() => {
      if (this.inflightSync === wrapped) this.inflightSync = null
    })
    this.inflightSync = wrapped

    return await wrapped
  }

  /**
   * 获取当前可用定价查询器：
   * - 有本地自有或共享缓存时零阻塞直接返回，若过期或切换了区域镜像则后台刷新；
   * - 若全无本地缓存且允许联网，首次等待一次同步后再返回。
   */
  async readPricing(signal?: AbortSignal): Promise<PricingSnapshotState> {
    const startEpoch = this.publishEpoch
    const targetUrl = resolvePricingUrl(this.getSource())
    const own = await this.readTableFrom(this.ownCachePath)
    let activeTable = own.table
    let needBackgroundSync = false

    const now = Date.now()
    if (own.table === null || own.mtimeMs === null) {
      needBackgroundSync = true
    } else if (this.lastSyncUrl !== null && this.lastSyncUrl !== targetUrl) {
      needBackgroundSync = true
    } else if (now - own.mtimeMs >= this.refreshIntervalMs && now - this.lastAttemptAt >= 60_000) {
      needBackgroundSync = true
    }

    if (activeTable === null) {
      const shared = await this.readTableFrom(this.sharedCachePath)
      if (shared.table !== null) activeTable = shared.table
    }

    if (activeTable === null && !this.disableNetworkSync && !this.lifetime.signal.aborted) {
      // 完全无本地缓存时的冷启动：尝试一次联网拉取再构建统计。
      if (now - this.lastAttemptAt >= 10_000 || this.inflightSync !== null) {
        await this.syncNow(signal)
        const refreshed = await this.readTableFrom(this.ownCachePath)
        activeTable = refreshed.table
      }
    } else if (needBackgroundSync && !this.disableNetworkSync && !this.lifetime.signal.aborted) {
      if (this.inflightSync === null && (now - this.lastAttemptAt >= 10_000 || this.lastSyncUrl !== targetUrl)) {
        void this.syncNow().catch(() => undefined)
      }
    }

    if (activeTable === null || this.lifetime.signal.aborted) {
      return {
        lookup: undefined,
        available: false,
        version: undefined,
        usdExchangeRate: undefined,
      }
    }

    const assoc = await this.readAssociations()
    if (this.lifetime.signal.aborted) {
      return {
        lookup: undefined,
        available: false,
        version: undefined,
        usdExchangeRate: undefined,
      }
    }
    if (this.publishEpoch !== startEpoch && this.cachedLookup !== null) {
      return {
        lookup: this.cachedLookup.lookup,
        available: true,
        version: this.cachedLookup.table.version,
        usdExchangeRate: this.cachedLookup.table.usdExchangeRate,
      }
    }
    if (
      this.cachedLookup === null
      || this.cachedLookup.table !== activeTable
      || this.cachedLookup.assocKey !== assoc.key
    ) {
      this.cachedLookup = {
        table: activeTable,
        assocKey: assoc.key,
        lookup: createPricingLookup(activeTable, assoc.items),
      }
    }

    return {
      lookup: this.cachedLookup.lookup,
      available: true,
      version: activeTable.version,
      usdExchangeRate: activeTable.usdExchangeRate,
    }
  }
}
