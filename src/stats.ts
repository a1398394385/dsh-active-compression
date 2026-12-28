/** 按会话比较 ACC 实际用量和底座原生用量，压缩记录只展示本次观测值。 */
import type { Context } from '@deepseek-ai/cordis'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import type {} from '@deepseek-ai/dsh-compaction/types'
import type { Session, SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import {
  ACC_COMPRESS_RECORD_TYPE,
  accCompressDataSchema,
  type AccCompressData,
  type AccRange,
} from './projection.ts'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { costOfTokens, type PricingLookup } from './pricing.ts'
import {
  simulateSession,
  type BaselineCompactionPolicy,
} from './stats-baseline.ts'
import { rangeBucket, summarizeAccRows } from './summary.ts'
import type { AccCompressionStatRow, AccStatsSummary, AccSavings, AccCacheBucket } from './types.ts'

export { summarizeAccRows } from './summary.ts'

/** 被折叠后重读会算作页错误的只读工具。 */
const READ_TOOLS: ReadonlySet<string> = new Set(['read'])

/** 能消除页错误的写工具。 */
const WRITE_TOOLS: ReadonlySet<string> = new Set(['write', 'edit'])

const COMPRESS_TOOL = 'compress_context'
const STATUS_TOOL = 'context_status'

/** 页错误只看压缩后前三个成功请求。 */
const PAGE_FAULT_TURNS = 3

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readTitlePayload(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined
  return typeof data.title === 'string' && data.title !== '' ? data.title : undefined
}

function readSelectionModel(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined
  if (typeof data.model === 'string' && data.model !== '') return data.model
  return undefined
}

function resolveEventModel(event: SessionEvent): string | undefined {
  if (event.type === 'request/header') {
    const { model } = event.data.header.config
    return model !== '' ? model : undefined
  }
  if ((event.type as string) === 'model/selection') {
    return readSelectionModel(event.data)
  }
  return undefined
}

/** 一次工具调用在统计里的形状：页错误与额外成本只关心名称和文件路径。 */
interface UsageCall {
  id: string
  name: string
  path: string | null
}

/** 统计抽取的可选附加策略（主要在 Host 上下文注入底座压缩阈值）。 */
export interface ExtractAccStatsOptions {
  readonly asOf?: number
  readonly baselinePolicy?: BaselineCompactionPolicy | undefined
}

function routeKey(provider: string, model: string): string {
  return `${provider}\u0000${model}`
}

/** 一条 assistant 消息实报的用量，以及它发出的工具调用与当轮窗口容量。 */
interface UsageSample {
  seq: number
  time: number
  provider: string
  model: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 未缓存输入、缓存读与缓存写三项之和；0 表示这次请求没有可用的用量。 */
  promptTokens: number
  /** 只有成功产生 prompt 的请求才能参与前缀命中率与 prompt 下降的比较。 */
  valid: boolean
  contextWindow: number | undefined
  maxTokens: number | undefined
  /** 这条消息发出的调用；PTC 子调用后来挂到同一个数组上。 */
  calls: UsageCall[]
}

/** 一条压缩记录及其发生时的会话上下文。 */
interface CompressRecord {
  seq: number
  time: number
  data: AccCompressData
  model: string
  sessionTitle?: string
  agentPreset?: string
}

function pathOfArguments(raw: unknown): string | null {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!isRecord(parsed)) return null
  for (const key of ['file_path', 'path', 'filePath']) {
    const value = parsed[key]
    if (typeof value !== 'string' || value.trim() === '') continue
    const path = value.trim().replace(/:\d+(?:-\d+)?$/, '')
    if (path !== '') return path
  }
  return null
}

function usageSampleOf(
  event: SessionEvent<'assistant/message'>,
  contextWindows: ReadonlyMap<string, number>,
  explicitMaxTokens: ReadonlyMap<string, number>,
): UsageSample | null {
  const usage = event.data.usage
  if (usage === undefined) return null
  const message = event.data.message
  const calls: UsageCall[] = []
  for (const block of message.content) {
    if (block.type !== 'tool-call') continue
    calls.push({ id: block.id, name: block.name, path: pathOfArguments(block.arguments) })
  }
  const input = usage.inputTokens
  const output = usage.outputTokens
  const cacheRead = usage.cacheReadTokens ?? 0
  const cacheWrite = usage.cacheWriteTokens ?? 0
  const promptTokens = input + cacheRead + cacheWrite
  const key = routeKey(message.source.provider, message.source.model)
  return {
    seq: event.seq,
    time: event.time,
    provider: message.source.provider,
    model: message.source.model,
    input,
    output,
    cacheRead,
    cacheWrite,
    promptTokens,
    valid: promptTokens > 0,
    contextWindow: contextWindows.get(key),
    maxTokens: explicitMaxTokens.get(key),
    calls,
  }
}

function sameRoute(a: UsageSample, b: UsageSample): boolean {
  return a.provider === b.provider && a.model === b.model
}

/** 压缩记录之前最近一次发出指定工具的请求。 */
function lastCalling(usage: readonly UsageSample[], seq: number, tool: string): UsageSample | undefined {
  for (let index = usage.length - 1; index >= 0; index -= 1) {
    const sample = usage[index]
    if (sample === undefined || sample.seq >= seq) continue
    if (sample.calls.some(call => call.name === tool)) return sample
  }
  return undefined
}

function inRanges(seq: number, ranges: readonly AccRange[]): boolean {
  return ranges.some(range => seq >= range.startSeq && seq <= range.endSeq)
}

function sessionCache(
  sessionId: string,
  usage: readonly UsageSample[],
  records: readonly CompressRecord[],
  summaries: readonly SessionEvent<'compaction/summary'>[],
  asOf: number,
) {
  const buckets = new Map<number, AccCacheBucket>()
  const steady = new Map<number, number>()
  let previous: UsageSample | undefined
  let acc = 0
  let native = 0
  for (const sample of usage) {
    if (!sample.valid) continue
    const period = rangeBucket(sample.time, asOf)
    let bucket = buckets.get(period)
    if (!bucket) {
      bucket = {
        sessionId, timestamp: sample.time, prompt: 0, read: 0, steadyPrompt: 0, steadyRead: 0,
        firstPrompt: 0, firstRead: 0, firstInput: 0, firstCount: 0,
      }
      buckets.set(period, bucket)
    }
    bucket.prompt += sample.promptTokens
    bucket.read += sample.cacheRead

    // 连续改写共享同一次首轮请求，不能重复计算未缓存输入。
    const afterAcc = acc < records.length && records[acc]!.seq < sample.seq
    const afterNative = native < summaries.length && summaries[native]!.seq < sample.seq
    while (acc < records.length && records[acc]!.seq < sample.seq) acc++
    while (native < summaries.length && summaries[native]!.seq < sample.seq) native++
    if (afterAcc) {
      bucket.firstPrompt += sample.promptTokens
      bucket.firstRead += sample.cacheRead
      bucket.firstInput += sample.input
      bucket.firstCount++
    } else if (!afterNative && previous && sameRoute(previous, sample)) {
      bucket.steadyPrompt += sample.promptTokens
      bucket.steadyRead += sample.cacheRead
      // 历史明细的前缀保留率仍以先前请求为分母。
      steady.set(sample.seq, Math.min(1, sample.cacheRead / previous.promptTokens))
    }
    previous = sample
  }
  return { cache: [...buckets.values()], steady }
}

/**
 * 页错误：本次折叠掉的只读文件，在压缩后三轮内又被重新读取，且期间没有编辑过它。
 * 只比对路径，不关心读取参数；重读是折叠后的真实返工信号。
 */
function countPageFaults(
  record: CompressRecord,
  nextSeq: number,
  usage: readonly UsageSample[],
  resultCalls: ReadonlyMap<number, string>,
  callPaths: ReadonlyMap<string, UsageCall>,
): number {
  const folded = new Set<string>()
  for (const [seq, callId] of resultCalls) {
    if (!inRanges(seq, record.data.voidedRanges)) continue
    const call = callPaths.get(callId)
    if (call === undefined || !READ_TOOLS.has(call.name) || call.path === null) continue
    folded.add(call.path)
  }
  if (folded.size === 0) return 0

  const edited = new Set<string>()
  const faults = new Set<string>()
  let turns = 0
  for (const sample of usage) {
    if (sample.seq <= record.seq) continue
    if (sample.seq >= nextSeq) break
    if (!sample.valid) continue
    turns += 1
    if (turns > PAGE_FAULT_TURNS) break
    for (const call of sample.calls) {
      if (call.path === null) continue
      if (WRITE_TOOLS.has(call.name)) {
        edited.add(call.path)
        continue
      }
      if (!READ_TOOLS.has(call.name)) continue
      if (folded.has(call.path) && !edited.has(call.path)) faults.add(call.path)
    }
  }
  return faults.size
}

/**
 * 从有序事件分别提取压缩明细和会话账目。
 * @param header - 会话头信息。
 * @param events - 按 `seq` 递增的会话事件。
 * @param pricing - 可选模型定价查询器；提供时同时计算 RMB 节省与投入成本。
 * @param options - 可选基线策略配置。
 * @returns 该会话内的压缩明细和分时段账目。
 */
export function extractSessionAccStats(
  header: SessionHeader,
  events: readonly SessionEvent[],
  pricing?: PricingLookup,
  options: ExtractAccStatsOptions = {},
): { rows: AccCompressionStatRow[]; savings: AccSavings[]; cache: AccCacheBucket[] } {
  const usage: UsageSample[] = []
  const records: CompressRecord[] = []
  const summaries: SessionEvent<'compaction/summary'>[] = []
  const callPaths = new Map<string, UsageCall>()
  const resultCalls = new Map<number, string>()
  /** PTC 的根调用 id → 发起它的 assistant 消息；子调用没有自己的 usage。 */
  const callOwners = new Map<string, UsageSample>()
  const contextWindows = new Map<string, number>()
  const explicitMaxTokens = new Map<string, number>()
  let currentModel = 'unknown'
  let sessionTitle: string | undefined
  let agentPreset = header.agentPreset

  for (const event of events) {
    const model = resolveEventModel(event)
    if (model !== undefined) currentModel = model

    if (event.type === 'request/header') {
      const { provider, model: reqModel, maxTokens } = event.data.header.config
      if (provider !== '' && reqModel !== '') {
        if (typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0) {
          explicitMaxTokens.set(routeKey(provider, reqModel), maxTokens)
        } else {
          explicitMaxTokens.delete(routeKey(provider, reqModel))
        }
      }
      continue
    }

    if (event.type === 'request/context') {
      const { provider, model: ctxModel, contextWindow } = event.data
      if (provider !== '' && ctxModel !== '' && typeof contextWindow === 'number' && contextWindow > 0) {
        contextWindows.set(routeKey(provider, ctxModel), contextWindow)
      }
      continue
    }

    if (event.type === 'compaction/summary') {
      summaries.push(event)
      continue
    }

    if ((event.type as string) === 'session/title') {
      const title = readTitlePayload(event.data)
      if (title !== undefined) sessionTitle = title
      continue
    }

    if (event.type === 'agent-preset/selected') {
      agentPreset = event.data.agentPreset
      continue
    }

    if (event.type === 'assistant/message') {
      const sample = usageSampleOf(event, contextWindows, explicitMaxTokens)
      if (sample !== null) {
        usage.push(sample)
        currentModel = sample.model
        for (const call of sample.calls) callPaths.set(call.id, call)
      }
      continue
    }

    if (event.type === 'tool/call') {
      const callId = String(event.data.callId)
      callPaths.set(callId, {
        id: callId,
        name: event.data.name,
        path: pathOfArguments(event.data.arguments),
      })
      // PTC 子调用没有自己的 usage，只能挂在发起 run_code 的那条 assistant 消息上。
      const owner = usage[usage.length - 1]
      if (owner !== undefined) callOwners.set(callId, owner)
      continue
    }

    if ((event.type as string) === 'tool/ptc-dispatch-start') {
      const data = event.data as unknown as { rootCallId: string; subCallId: string; name: string; arguments: unknown }
      const owner = callOwners.get(String(data.rootCallId))
      if (owner !== undefined) {
        owner.calls.push({ id: String(data.subCallId), name: data.name, path: pathOfArguments(data.arguments) })
      }
      continue
    }

    if (event.type === 'tool/result') {
      resultCalls.set(event.seq, event.data.message.toolCallId)
      continue
    }

    const record = pluginRecordOf(event)
    if (record?.type !== ACC_COMPRESS_RECORD_TYPE) continue
    const parsed = accCompressDataSchema.safeParse(record.data)
    if (!parsed.success) continue
    records.push({
      seq: event.seq,
      time: event.time,
      data: parsed.data,
      model: currentModel,
      ...(sessionTitle === undefined ? {} : { sessionTitle }),
      ...(agentPreset === undefined ? {} : { agentPreset }),
    })
  }

  const isAccCall = (sample: UsageSample) =>
    sample.calls.some(call => call.name === STATUS_TOOL || call.name === COMPRESS_TOOL)
  if (!records.length && !usage.some(isAccCall)) return { rows: [], savings: [], cache: [] }
  const asOf = options.asOf ?? Date.now()
  const { cache, steady } = sessionCache(header.id, usage, records, summaries, asOf)
  const drops: { seq: number; tokens: number }[] = []
  const rows = records.map((record, index): AccCompressionStatRow => {
    const next = records[index + 1]
    const nextSeq = next === undefined ? Number.POSITIVE_INFINITY : next.seq
    const previousRecordSeq = index === 0 ? Number.NEGATIVE_INFINITY : records[index - 1]!.seq
    const projectedDrop = record.data.tokensBefore - record.data.tokensAfter
    const compressedTokens = Math.max(0, projectedDrop)
    const requestsAfter = usage.filter(sample => sample.seq > record.seq).length

    // 只有旧日志允许回溯。明确缺失的锚点不能借用之前的失败请求。
    const decision = record.data.decision
    const compressAnchor = decision === undefined
      ? lastCalling(usage, record.seq, COMPRESS_TOOL)
      : usage.find(sample => sample.seq === decision.anchorSeq && sample.seq < record.seq && sample.valid)

    // 成本只取上一次压缩落盘后、本次压缩落盘前的 status / compress 轮次（含失败未落盘的 compress 尝试）。
    // 不跨周期借旧 status，也不把压缩前后的普通对话轮次算进来。
    const costSamples = usage.filter(sample =>
      sample.seq > previousRecordSeq
      && sample.seq < record.seq
      && isAccCall(sample),
    )
    let callCost: number | null = costSamples.length ? 0 : null
    let extraInput = 0
    let extraOutput = 0
    let extraCacheRead = 0
    let extraCacheWrite = 0
    for (const sample of costSamples) {
      extraInput += sample.input
      extraOutput += sample.output
      extraCacheRead += sample.cacheRead
      extraCacheWrite += sample.cacheWrite
      const price = pricing?.rateFor(sample.model, sample.time, sample.promptTokens)
      if (!price) callCost = null
      else if (callCost !== null) callCost += costOfTokens(sample, price)
    }

    const firstValidAfter = usage.find(sample => sample.seq > record.seq && sample.valid)
    let promptDropTokens: number | null = null
    if (
      compressAnchor !== undefined
      && compressAnchor.seq > previousRecordSeq
      && compressAnchor.valid
      && firstValidAfter !== undefined
      && firstValidAfter.seq < nextSeq
      && !summaries.some(event => event.seq > record.seq && event.seq < firstValidAfter.seq)
      && sameRoute(compressAnchor, firstValidAfter)
    ) {
      promptDropTokens = Math.max(0, compressAnchor.promptTokens - firstValidAfter.promptTokens)
    }

    // 同口径时保留压缩到下次请求之间的自然增长，旧记录优先采用实测降幅。
    const tokens = compressAnchor?.promptTokens === record.data.tokensBefore && compressAnchor.seq > previousRecordSeq
      ? projectedDrop : promptDropTokens ?? projectedDrop
    drops.push({ seq: record.seq, tokens })

    const rates: number[] = []
    for (const sample of usage) {
      if (sample.seq <= record.seq) continue
      if (sample.seq >= nextSeq) break
      const rate = steady.get(sample.seq)
      if (rate !== undefined) rates.push(rate)
    }

    return {
      id: `${header.id}:${record.seq}`,
      sessionId: header.id,
      ...(record.sessionTitle === undefined ? {} : { sessionTitle: record.sessionTitle }),
      ...(record.agentPreset === undefined ? {} : { agentPreset: record.agentPreset }),
      model: record.model,
      timestamp: record.time,
      seq: record.seq,
      method: record.data.method,
      forced: record.data.forced,
      degradedAppend: record.data.degradedAppend,
      depth: record.data.depth,
      compressedCount: record.data.compressedBlockIds.length,
      keptCount: record.data.keepSeqs.length,
      tokensBefore: record.data.tokensBefore,
      tokensAfter: record.data.tokensAfter,
      savedTokens: compressedTokens,
      requestsAfter,
      promptDropTokens,
      prefixRetention: rates.length === 0 ? null : rates.reduce((sum, rate) => sum + rate, 0) / rates.length,
      pageFaults: countPageFaults(record, nextSeq, usage, resultCalls, callPaths),
      statusTokens: record.data.statusTokens ?? null,
      hints: record.data.hints ?? null,
      extraInput,
      extraOutput,
      extraCacheRead,
      extraCacheWrite,
      summaryTokens: record.data.summaryTokens,
      ...(record.data.protectedTokens === undefined ? {} : { protectedTokens: record.data.protectedTokens }),
      callCost,
      ...(record.data.archivedToolCount === undefined ? {} : { archivedToolCount: record.data.archivedToolCount }),
      ...(record.data.archivedRawBytes === undefined ? {} : { archivedRawBytes: record.data.archivedRawBytes }),
      ...(record.data.archivedTombBytes === undefined ? {} : { archivedTombBytes: record.data.archivedTombBytes }),
      supersedesCount: record.data.supersedes.length,
    }
  })
  const savings = simulateSession(
    header.id, usage.map(sample => ({ ...sample, accCall: isAccCall(sample) })),
    drops, summaries, pricing, options.baselinePolicy, asOf,
  )
  return { rows, savings, cache }
}

function readHostBaselinePolicy(ctx: Context): BaselineCompactionPolicy | undefined {
  const compaction = ctx.get('compaction')
  if (!(compaction instanceof BasicCompactionEngine)) return undefined
  return {
    thresholdRatio: compaction.config.thresholdRatio,
    retainTail: compaction.config.retainTail,
    quoteRatio: compaction.config.quoteRatio,
    quoteTokens: compaction.config.quoteTokens,
    retainRatio: compaction.config.retainRatio,
    retainTokens: compaction.config.retainTokens,
    headroomTokens: compaction.config.headroomTokens,
  }
}

/**
 * 汇总全部活跃会话与持久化会话中的 `acc/compress` 统计数据。
 * @param ctx - Host 插件上下文。
 * @param signal - 可选取消信号。
 * @param pricing - 可选模型定价查询器。
 * @returns 按时间倒序排列的明细记录及汇总指标。
 */
export async function collectAccStats(
  ctx: Context,
  signal?: AbortSignal,
  pricing?: PricingLookup,
): Promise<{ summary: AccStatsSummary; cache: AccCacheBucket[]; savings: AccSavings[]; asOf: number; rows: AccCompressionStatRow[] }> {
  const liveById = new Map<SessionId, Session>()
  for (const session of ctx.sessions.list()) liveById.set(session.id, session)

  const baselinePolicy = readHostBaselinePolicy(ctx)
  const asOf = Date.now()
  const cache: AccCacheBucket[] = []
  const savings: AccSavings[] = []
  const rows: AccCompressionStatRow[] = []
  function appendSession(header: SessionHeader, events: readonly SessionEvent[]): void {
    const stats = extractSessionAccStats(header, events, pricing, { baselinePolicy, asOf })
    rows.push(...stats.rows)
    savings.push(...stats.savings)
    cache.push(...stats.cache)
  }
  const seenIds = new Set<SessionId>()
  const persistence = ctx.get('sessionPersistence')

  if (persistence !== undefined) {
    const options = signal === undefined ? undefined : { signal }
    const snapshots = await persistence.list(options)
    for (const snapshot of snapshots) {
      signal?.throwIfAborted()
      const sessionId = snapshot.header.id
      seenIds.add(sessionId)
      const live = liveById.get(sessionId)
      if (live !== undefined) {
        // oxlint-disable-next-line typescript/no-deprecated -- Read-only stats scan across live in-memory events.
        appendSession(live.header, live.snapshotEvents())
        continue
      }
      try {
        await using handle = await persistence.open(sessionId, 'read', options)
        const slice = await handle.read(0, undefined, options)
        appendSession(handle.header, slice.events)
      } catch (error: unknown) {
        if (signal?.aborted) throw error
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`active-compression: skipped session ${sessionId} while collecting stats: ${message}`)
      }
    }
  }

  for (const [id, live] of liveById) {
    if (seenIds.has(id)) continue
    // oxlint-disable-next-line typescript/no-deprecated -- Read-only stats scan across live in-memory events.
    appendSession(live.header, live.snapshotEvents())
  }

  rows.sort((a, b) => (b.timestamp - a.timestamp) || (b.seq - a.seq))
  return { summary: summarizeAccRows(rows, savings), rows, savings, cache, asOf }
}
