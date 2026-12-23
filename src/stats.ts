/**
 * 从持久化会话与内存活跃会话汇总 `acc/compress` 决策及其请求用量指标。
 *
 * 支出归因取实测开销（`context_status`、`compress_context` 及其触发的缓存重建）；
 * 收益通过 `stats-baseline` 仿真「关闭 ACC、按底座策略自动压缩」的锯齿波基线，
 * 扣除底座重置影响并按周期比例分摊至各次压缩记录。
 * @module
 */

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
  attributeBaselineSavings,
  type BaselineAccRecord,
  type BaselineCompactionPolicy,
  type BaselineUsageSample,
} from './stats-baseline.ts'
import { rangeBucket, summarizeAccRows } from './summary.ts'
import type { AccCompressionStatRow, AccStatsSummary, AccCacheBucket } from './types.ts'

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
  readonly cache?: AccCacheBucket[]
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

function firstAfter(usage: readonly UsageSample[], seq: number): UsageSample | undefined {
  return usage.find(sample => sample.seq > seq)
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
  summaries: readonly number[],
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
    const afterNative = native < summaries.length && summaries[native]! < sample.seq
    while (acc < records.length && records[acc]!.seq < sample.seq) acc++
    while (native < summaries.length && summaries[native]! < sample.seq) native++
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

function isStandaloneStatusSample(
  statusAnchor: UsageSample | undefined,
  compressAnchor: UsageSample | undefined,
): statusAnchor is UsageSample {
  if (statusAnchor === undefined || statusAnchor.seq === compressAnchor?.seq) return false
  const toolCalls = statusAnchor.calls.filter(call => call.name !== 'run_code')
  return toolCalls.length === 1 && toolCalls[0]?.name === STATUS_TOOL
}

interface IntrinsicCapexResult {
  readonly capexCost: number | null
  readonly costEligible: boolean
}

function evaluateIntrinsicCapex(
  pricing: PricingLookup | undefined,
  promptDropTokens: number | null,
  compressAnchor: UsageSample | undefined,
  firstValidAfter: UsageSample | undefined,
  standaloneStatus: UsageSample | undefined,
): IntrinsicCapexResult {
  if (
    pricing === undefined
    || promptDropTokens === null
    || compressAnchor === undefined
    || !compressAnchor.valid
    || firstValidAfter === undefined
  ) {
    return { capexCost: null, costEligible: false }
  }
  const rComp = pricing.rateFor(compressAnchor.model, compressAnchor.time, compressAnchor.promptTokens)
  const rAfter = pricing.rateFor(firstValidAfter.model, firstValidAfter.time, firstValidAfter.promptTokens)
  const rStat = standaloneStatus === undefined
    ? undefined
    : pricing.rateFor(standaloneStatus.model, standaloneStatus.time, standaloneStatus.promptTokens)
  if (rComp === undefined || rAfter === undefined || (standaloneStatus !== undefined && rStat === undefined)) {
    return { capexCost: null, costEligible: false }
  }

  const rebuildTax = (
    firstValidAfter.input * Math.max(0, rAfter.inputPerMillion - rAfter.cacheReadPerMillion)
    + firstValidAfter.cacheWrite * Math.max(0, rAfter.cacheWritePerMillion - rAfter.cacheReadPerMillion)
  ) / 1_000_000
  const compressOutputCost = (compressAnchor.output * rComp.outputPerMillion) / 1_000_000
  const standaloneStatusCost = standaloneStatus === undefined || rStat === undefined
    ? 0
    : costOfTokens(standaloneStatus, rStat)
  return {
    capexCost: rebuildTax + compressOutputCost + standaloneStatusCost,
    costEligible: true,
  }
}

/**
 * 从单个会话的有序事件列表抽取全部 `acc/compress` 统计行，并通过底座自动压缩基线
 * 修正多轮重复累计带来的高估。
 * @param header - 会话头信息。
 * @param events - 按 `seq` 递增的会话事件。
 * @param pricing - 可选模型定价查询器；提供时同时计算 RMB 节省与投入成本。
 * @param options - 可选基线策略配置。
 * @returns 该会话内所有 ACC 压缩记录。
 */
export function extractSessionAccRows(
  header: SessionHeader,
  events: readonly SessionEvent[],
  pricing?: PricingLookup,
  options: ExtractAccStatsOptions = {},
): AccCompressionStatRow[] {
  const usage: UsageSample[] = []
  const records: CompressRecord[] = []
  const realBaseSeqs: number[] = []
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
      realBaseSeqs.push(event.seq)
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

  const { steady, cache } = sessionCache(header.id, usage, records, realBaseSeqs, Date.now())
  options.cache?.push(...cache)

  interface PreliminaryRecord {
    readonly record: CompressRecord
    readonly compressedTokens: number
    readonly requestsAfter: number
    readonly promptDropTokens: number | null
    readonly extraInput: number
    readonly extraOutput: number
    readonly extraCacheRead: number
    readonly extraCacheWrite: number
    readonly extraTokensSpent: number
    readonly capex: IntrinsicCapexResult
    readonly prefixRetention: number | null
    readonly pageFaults: number
    readonly baseline: BaselineAccRecord
  }

  const preliminary: PreliminaryRecord[] = records.map((record, index) => {
    const next = records[index + 1]
    const nextSeq = next === undefined ? Number.POSITIVE_INFINITY : next.seq
    const compressedTokens = Math.max(0, record.data.tokensBefore - record.data.tokensAfter)
    const requestsAfter = usage.filter(sample => sample.seq > record.seq).length

    const statusAnchor = lastCalling(usage, record.seq, STATUS_TOOL)
    // 只有旧日志允许回溯。明确缺失的锚点不能借用之前的失败请求。
    const decision = record.data.decision
    const compressAnchor = decision === undefined
      ? lastCalling(usage, record.seq, COMPRESS_TOOL)
      : usage.find(sample => sample.seq === decision.anchorSeq && sample.seq < record.seq && sample.valid)
    const extra = new Set<UsageSample>()
    for (const anchor of [statusAnchor, compressAnchor]) {
      if (anchor === undefined) continue
      extra.add(anchor)
      const follow = firstAfter(usage, anchor.seq)
      if (follow !== undefined) extra.add(follow)
    }
    let extraInput = 0
    let extraOutput = 0
    let extraCacheRead = 0
    let extraCacheWrite = 0
    for (const sample of extra) {
      extraInput += sample.input
      extraOutput += sample.output
      extraCacheRead += sample.cacheRead
      extraCacheWrite += sample.cacheWrite
    }

    const firstValidAfter = usage.find(sample => sample.seq > record.seq && sample.valid)
    let promptDropTokens: number | null = null
    if (
      compressAnchor !== undefined
      && compressAnchor.valid
      && firstValidAfter !== undefined
      && sameRoute(compressAnchor, firstValidAfter)
    ) {
      promptDropTokens = Math.max(0, compressAnchor.promptTokens - firstValidAfter.promptTokens)
    }

    const standaloneStatus = isStandaloneStatusSample(statusAnchor, compressAnchor) ? statusAnchor : undefined
    const standaloneStatusTokens = standaloneStatus === undefined
      ? 0
      : standaloneStatus.input + standaloneStatus.output + standaloneStatus.cacheRead + standaloneStatus.cacheWrite
    const extraTokensSpent = (compressAnchor?.output ?? 0) + standaloneStatusTokens
    const capex = evaluateIntrinsicCapex(
      pricing,
      promptDropTokens,
      compressAnchor,
      firstValidAfter,
      standaloneStatus,
    )

    const rates: number[] = []
    for (const sample of usage) {
      if (sample.seq <= record.seq) continue
      if (sample.seq >= nextSeq) break
      const rate = steady.get(sample.seq)
      if (rate !== undefined) rates.push(rate)
    }

    return {
      record,
      compressedTokens,
      requestsAfter,
      promptDropTokens,
      extraInput,
      extraOutput,
      extraCacheRead,
      extraCacheWrite,
      extraTokensSpent,
      capex,
      prefixRetention: rates.length === 0 ? null : rates.reduce((sum, rate) => sum + rate, 0) / rates.length,
      pageFaults: countPageFaults(record, nextSeq, usage, resultCalls, callPaths),
      baseline: {
        index,
        seq: record.seq,
        tokenDropBasis: promptDropTokens ?? compressedTokens,
        costEligible: capex.costEligible,
        rebuildTurnSeq: firstValidAfter?.seq,
      },
    }
  })

  const validUsage: BaselineUsageSample[] = usage
    .filter(sample => sample.valid)
    .map(sample => ({
      seq: sample.seq,
      time: sample.time,
      provider: sample.provider,
      model: sample.model,
      input: sample.input,
      output: sample.output,
      cacheRead: sample.cacheRead,
      cacheWrite: sample.cacheWrite,
      promptTokens: sample.promptTokens,
      contextWindow: sample.contextWindow,
      maxTokens: sample.maxTokens,
    }))

  const baseline = attributeBaselineSavings(
    validUsage,
    preliminary.map(item => item.baseline),
    realBaseSeqs,
    pricing,
    options.baselinePolicy,
  )

  return preliminary.map((item, index) => {
    const { record } = item
    const attributedTokens = baseline.avoidedPromptTokensByRecord[index] ?? 0
    const survivalRatio = baseline.avoidedSurvivalRatioByRecord[index] ?? 1
    const rawAvoided = item.compressedTokens * item.requestsAfter
    const avoidedTokens = Math.max(0, Math.round(rawAvoided * survivalRatio))
    const netSavedTokens = Math.round(attributedTokens) - item.extraTokensSpent
    const savedCost = baseline.savedCostByRecord[index] ?? null
    const capexCost = item.capex.capexCost
    const netSavedCost = savedCost !== null && capexCost !== null ? savedCost - capexCost : null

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
      savedTokens: item.compressedTokens,
      avoidedTokens,
      requestsAfter: item.requestsAfter,
      promptDropTokens: item.promptDropTokens,
      prefixRetention: item.prefixRetention,
      pageFaults: item.pageFaults,
      statusTokens: record.data.statusTokens ?? null,
      hints: record.data.hints ?? null,
      extraInput: item.extraInput,
      extraOutput: item.extraOutput,
      extraCacheRead: item.extraCacheRead,
      extraCacheWrite: item.extraCacheWrite,
      summaryTokens: record.data.summaryTokens,
      ...(record.data.protectedTokens === undefined ? {} : { protectedTokens: record.data.protectedTokens }),
      netSavedTokens,
      savedCost,
      capexCost,
      netSavedCost,
      ...(record.data.archivedToolCount === undefined ? {} : { archivedToolCount: record.data.archivedToolCount }),
      ...(record.data.archivedRawBytes === undefined ? {} : { archivedRawBytes: record.data.archivedRawBytes }),
      ...(record.data.archivedTombBytes === undefined ? {} : { archivedTombBytes: record.data.archivedTombBytes }),
      supersedesCount: record.data.supersedes.length,
    }
  })
}

function readHostBaselinePolicy(ctx: Context): BaselineCompactionPolicy | undefined {
  const compaction = ctx.get('compaction')
  if (!(compaction instanceof BasicCompactionEngine)) return undefined
  return {
    thresholdRatio: compaction.config.thresholdRatio,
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
): Promise<{ summary: AccStatsSummary; rows: AccCompressionStatRow[] }> {
  const liveById = new Map<SessionId, Session>()
  for (const session of ctx.sessions.list()) liveById.set(session.id, session)

  const baselinePolicy = readHostBaselinePolicy(ctx)
  const extractOptions: ExtractAccStatsOptions = baselinePolicy === undefined ? {} : { baselinePolicy }

  const rows: AccCompressionStatRow[] = []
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
        rows.push(...extractSessionAccRows(live.header, live.snapshotEvents(), pricing, extractOptions))
        continue
      }
      try {
        await using handle = await persistence.open(sessionId, 'read', options)
        const slice = await handle.read(0, undefined, options)
        rows.push(...extractSessionAccRows(handle.header, slice.events, pricing, extractOptions))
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
    rows.push(...extractSessionAccRows(live.header, live.snapshotEvents(), pricing, extractOptions))
  }

  rows.sort((a, b) => (b.timestamp - a.timestamp) || (b.seq - a.seq))
  return { summary: summarizeAccRows(rows), rows }
}
