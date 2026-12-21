/**
 * 右侧会话面板 ACC 分栏的共享数据源、统计汇总与格式化纯函数。
 * @module dsh-active-compression/client/acc-panel-store
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ContextPressureProjection } from '@deepseek-ai/dsh-token-meter/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AccCompressionStatRow, AccOverviewSnapshot } from '../types.ts'

/** 后台共享缓存轮询间隔（毫秒）。 */
const BACKGROUND_REFRESH_MS = 10_000
/** 连接尚未就绪或失败时的退避重试间隔（毫秒）。 */
const RETRY_REFRESH_MS = 2_000

/** 面板共享缓存快照。 */
export interface AccPanelFeedState {
  readonly status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'
  readonly refreshing: boolean
  readonly rows: readonly AccCompressionStatRow[]
  readonly currency: 'CNY' | 'USD'
  readonly usdExchangeRate: number
  readonly pricingAvailable: boolean
  readonly error: string | null
  readonly fetchedAt: number | null
}

/** 从 Host Remote 读取 ACC 总览的最小契约。 */
export interface AccOverviewRemote {
  overview(signal: AbortSignal): Promise<RemoteResult<AccOverviewSnapshot>>
}

/** 当前会话汇总指标。 */
export interface AccPanelSummary {
  readonly count: number
  readonly normal: number
  readonly strong: number
  readonly forced: number
  readonly averageSummaryTokens: number
  readonly netSavedTokens: number
  readonly netSavedCost: number | null
  readonly pricedCount: number
  readonly archivedTools: number
  readonly archivedRawBytes: number
  readonly archivedTombBytes: number
}

/** 当前上下文窗口占用的渲染读数。 */
export interface AccPressureReading {
  readonly used: number
  readonly window: number
  readonly percent: number
}

/**
 * 格式化面板用的紧凑 token 数值（保留正负符号与三位量级）。
 * @param value - token 数。
 * @returns 紧凑格式字符串，如 `12.5k`、`1.25M`。
 */
export function formatPanelTokens(value: number): string {
  const numeric = Number.isFinite(value) ? value : 0
  const abs = Math.abs(numeric)
  const sign = numeric < 0 ? '−' : ''
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${sign}${abs >= 1e5 ? Math.round(abs / 1e3).toString() : (abs / 1e3).toFixed(1)}k`
  return `${sign}${Math.round(abs)}`
}

/**
 * 格式化字节体积为易读二进制单位。
 * @param value - 字节数。
 * @returns 含单位的字符串，如 `18.4 KiB`。
 */
export function formatPanelBytes(value: number): string {
  const bytes = Math.max(0, Number.isFinite(value) ? value : 0)
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 1024 * 100 ? 1 : 0)} KiB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(2)} MiB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`
}

/**
 * 格式化毫秒时间戳为紧凑月日时分。
 * @param timestamp - Unix 毫秒时间戳。
 * @returns `MM-DD HH:mm` 或占位符。
 */
export function formatPanelStamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—'
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return '—'
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 判断一条记录是否具备有效的 provider 实测压降值。
 * @param row - 单次压缩记录。
 * @returns 是否具备有效 `promptDropTokens`。
 */
export function hasMeasuredDrop(row: AccCompressionStatRow): row is AccCompressionStatRow & { promptDropTokens: number } {
  return row.promptDropTokens !== null && Number.isFinite(row.promptDropTokens)
}

/**
 * 计算单次压缩显示用的压缩后 token 值（优先采用实测压降）。
 * @param row - 单次压缩记录。
 * @returns 压缩后显示 token 数。
 */
export function measuredAfterTokens(row: AccCompressionStatRow): number {
  if (hasMeasuredDrop(row)) return Math.max(0, row.tokensBefore - Math.max(0, row.promptDropTokens))
  return Math.max(0, row.tokensAfter)
}

/**
 * 计算单次压缩降幅百分比（优先基于实测 `promptDropTokens`）。
 * @param row - 单次压缩记录。
 * @returns 百分比数值（`0..100`），分母无效时返回 `null`。
 */
export function reductionPercent(row: AccCompressionStatRow): number | null {
  if (row.tokensBefore <= 0) return null
  const delta = hasMeasuredDrop(row) ? Math.max(0, row.promptDropTokens) : Math.max(0, row.savedTokens)
  return Math.max(0, Math.min(100, (delta / row.tokensBefore) * 100))
}

/**
 * 提取实时上下文占用与窗口比率。
 * @param pressure - `contextPressure` 投影对象。
 * @returns 占用读数，窗口未知时返回 `null`。
 */
export function readContextPressure(pressure: ContextPressureProjection | undefined): AccPressureReading | null {
  if (pressure === undefined) return null
  const used = pressure.projectedTokens ?? pressure.pressureTokens
  const window = pressure.contextWindow
  if (typeof used !== 'number' || typeof window !== 'number' || window <= 0) return null
  const percent = Math.max(0, Math.min(100, Math.round((used / window) * 100)))
  return { used, window, percent }
}

/**
 * 筛选并按时间倒序整理属于目标会话的压缩记录。
 * @param rows - 全量压缩记录。
 * @param sessionId - 当前会话 id。
 * @returns 该会话的压缩明细列表。
 */
export function rowsForSession(rows: readonly AccCompressionStatRow[], sessionId: string): AccCompressionStatRow[] {
  return rows.filter(row => row.sessionId === sessionId)
}

/**
 * 汇总单个会话的 ACC 压缩核心指标。
 * @param rows - 当前会话的压缩明细。
 * @returns 汇总统计。
 */
export function summarizePanelRows(rows: readonly AccCompressionStatRow[]): AccPanelSummary {
  let normal = 0
  let strong = 0
  let forced = 0
  let summaryTokens = 0
  let netSavedTokens = 0
  let netSavedCostSum = 0
  let pricedCount = 0
  let archivedTools = 0
  let archivedRawBytes = 0
  let archivedTombBytes = 0

  for (const row of rows) {
    if (row.method === 'strong') strong += 1
    else normal += 1
    if (row.forced) forced += 1
    summaryTokens += Math.max(0, row.summaryTokens)
    const rowNetTokens = typeof row.netSavedTokens === 'number' && Number.isFinite(row.netSavedTokens)
      ? row.netSavedTokens
      : (hasMeasuredDrop(row) ? Math.max(0, row.promptDropTokens) : Math.max(0, row.savedTokens))
        * Math.max(0, row.requestsAfter)
    netSavedTokens += rowNetTokens
    if (typeof row.netSavedCost === 'number' && Number.isFinite(row.netSavedCost)) {
      pricedCount += 1
      netSavedCostSum += row.netSavedCost
    }
    archivedTools += Math.max(0, Math.round(row.archivedToolCount ?? 0))
    archivedRawBytes += Math.max(0, row.archivedRawBytes ?? 0)
    archivedTombBytes += Math.max(0, row.archivedTombBytes ?? 0)
  }

  return {
    count: rows.length,
    normal,
    strong,
    forced,
    averageSummaryTokens: rows.length === 0 ? 0 : Math.round(summaryTokens / rows.length),
    netSavedTokens,
    netSavedCost: pricedCount === 0 ? null : netSavedCostSum,
    pricedCount,
    archivedTools,
    archivedRawBytes,
    archivedTombBytes,
  }
}

/** 共享后台轮询的 ACC 面板数据源。 */
export interface AccPanelFeed {
  readonly store: SnapshotStore<AccPanelFeedState>
  setRemote(remote: AccOverviewRemote | null): void
  refresh(force?: boolean): Promise<void>
  start(): void
  dispose(): void
}

/**
 * 创建 ACC 会话面板共享缓存与后台刷新控制器。
 * @returns 面板数据源控制器，须在插件卸载时调用 `dispose()`。
 */
export function createAccPanelFeed(): AccPanelFeed {
  const store = createSnapshotStore<AccPanelFeedState>({
    status: 'idle',
    refreshing: false,
    rows: [],
    currency: 'CNY',
    usdExchangeRate: 7,
    pricingAvailable: false,
    error: null,
    fetchedAt: null,
  })

  let remote: AccOverviewRemote | null = null
  let inflight: Promise<void> | null = null
  let inflightController: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let started = false

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const scheduleNext = (delayMs: number): void => {
    if (disposed || !started) return
    clearTimer()
    timer = setTimeout(() => { void refresh(false) }, delayMs)
  }

  const onVisibilityChange = (): void => {
    if (disposed || !started) return
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void refresh(false)
    }
  }

  const refresh = async (force = false): Promise<void> => {
    if (disposed) return
    if (remote === null) {
      store.set({ ...store.getSnapshot(), status: 'unavailable', refreshing: false })
      scheduleNext(RETRY_REFRESH_MS)
      return
    }
    if (inflight !== null) {
      if (!force) return inflight
      await inflight
      if (disposed) return
    }

    const current = store.getSnapshot()
    if (current.rows.length === 0 && current.status === 'idle') {
      store.set({ ...current, status: 'loading', refreshing: true, error: null })
    } else {
      store.set({ ...current, refreshing: true, error: null })
    }

    const controller = new AbortController()
    inflightController = controller
    const targetRemote = remote

    let task: Promise<void> | undefined
    task = (async () => {
      let nextDelay = BACKGROUND_REFRESH_MS
      try {
        const result = await targetRemote.overview(controller.signal)
        if (disposed || controller.signal.aborted) return
        if (!result.ok) {
          nextDelay = RETRY_REFRESH_MS
          const prev = store.getSnapshot()
          store.set({
            ...prev,
            status: prev.rows.length > 0 ? 'ready' : 'error',
            refreshing: false,
            error: result.error.message,
          })
          return
        }
        store.set({
          status: 'ready',
          refreshing: false,
          rows: result.value.rows,
          currency: result.value.currency ?? 'CNY',
          usdExchangeRate: result.value.usdExchangeRate ?? 7,
          pricingAvailable: result.value.pricingAvailable ?? false,
          error: null,
          fetchedAt: Date.now(),
        })
      } catch (error: unknown) {
        if (disposed || controller.signal.aborted) return
        nextDelay = RETRY_REFRESH_MS
        const message = error instanceof Error ? error.message : String(error)
        const prev = store.getSnapshot()
        store.set({
          ...prev,
          status: prev.rows.length > 0 ? 'ready' : 'error',
          refreshing: false,
          error: message,
        })
      } finally {
        if (inflight === task) {
          inflight = null
          inflightController = null
        }
        scheduleNext(nextDelay)
      }
    })()

    inflight = task
    return task
  }

  return {
    store,
    setRemote(next) {
      remote = next
      if (next === null) {
        inflightController?.abort()
        store.set({
          status: 'unavailable',
          refreshing: false,
          rows: [],
          currency: 'CNY',
          usdExchangeRate: 7,
          pricingAvailable: false,
          error: null,
          fetchedAt: null,
        })
        return
      }
      if (started && !disposed) void refresh(false)
    },
    refresh,
    start() {
      if (disposed || started) return
      started = true
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange)
      }
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void refresh(false)
      } else {
        scheduleNext(BACKGROUND_REFRESH_MS)
      }
    },
    dispose() {
      disposed = true
      started = false
      clearTimer()
      inflightController?.abort()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    },
  }
}
