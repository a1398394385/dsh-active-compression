/**
 * ACC 的两个模型工具：`context_status` 取本轮清单，`compress_context` 提交压缩。
 *
 * 两个执行体从取快照到批量提交都在同一个同步段内完成，同一会话上的两次调用天然互斥，
 * 不需要再加会话锁。
 *
 * @module
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { ToolContextUnavailableError, defineTool, type ToolDefinition, type ToolExecution, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { ARCHIVE_READ_DEFAULT_LIMIT, ARCHIVE_READ_MAX_LIMIT, recallArchivedTool, type RecallArchiveArgs } from './archive.ts'
import type { ResolvedConfig } from './config.ts'
import { AccCompactionError } from './error.ts'
import { currentRoute } from './measure.ts'
import type { PricingLookup } from './pricing.ts'
import type { AccFoldState } from './rebuild.ts'
import { compressContext, runtimeOf, statusText, takeSnapshot, type AccRuntime, type AccSnapshot } from './runtime.ts'

const STATUS_DESCRIPTION
  = `Check the ACC context dashboard and fetch the current compression manifest (context management).

Returns the prompt tier (L1/L2/L3), the compression method allowed this round (normal/strong), active-zone and projected token totals, optional breakeven turns, the standing instruction, and the current round's manifest, largest first (blocks cut by the manifest budget are exempt this round and re-listed next round).

Each manifest line is bN | tokens | age | intent:
- bN: block short id; pass it to compress_context in keep.
- tokens: estimated token count of the block.
- age: number of real user turns since the block; 0t is the current turn. Tool steps and injected hints do not count.
- intent: truncated one-line preview of the block (tool call intent for tool blocks).

Every call returns the latest snapshot and refreshes the round: the manifest it returns is THE compression scope — compress_context keep ids must come from the most recent context_status return, and a successful compress consumes it. When a final notice or forced round supplies a manifest, use it directly. During a forced round, context_status is unavailable.`

const COMPRESS_DESCRIPTION
  = `Compress old conversation blocks into a summary (context management).

Use the latest valid, unconsumed manifest. If none is available, call context_status first. When a final notice or forced round supplies a manifest, use it directly. During a forced round, context_status is unavailable. For direct calls, call compress_context alone. In PTC, await tools.compress_context inside run_code.

Pass:
- keep: the bN short ids from that manifest that must stay in the context verbatim (recent/important ones).
- summary: a working-state summary of every listed block NOT kept, structured in three parts:
  1. established findings: conclusions, root causes, exact file paths/values/decisions that later work depends on;
  2. workspace state: files changed so far, tests run and their results, environment facts;
  3. remaining actions: what is still to be done, starting with your concrete next step.
  Unresolved issues recorded in the summary must be consistent with the remaining actions — never state an open problem and then propose to finish (summary self-consistency).
  Keep the summary within the summary budget reported in the active manifest.

One successful compress consumes the manifest — call context_status again for the next round. Compressed blocks leave the context and are represented by a persistent summary; details folded into a summary are gone from the context, so record what later work depends on (paths, values, decisions) in the summary text itself. The protected tail and blocks outside the manifest are never compressed — do not list them in keep.`

const RECALL_ARCHIVE_DESCRIPTION
  = `List, search, or read archived tool results folded out of context or offloaded on ingress (lossless, backed by session log).

Four modes by arguments:
- {}: list archived tool results (newest first, with seq, tool, call intent, size, and brief).
- { queries: [...] }: BM25 + CJK 2-gram search across all archived results (tool name, intent, and full output). Pass multiple synonyms, error codes, identifiers, or bilingual keywords to widen recall. Returns matching seqs and @offset snippets.
- { seq, queries: [...] }: locate matching @offset snippets inside one large archived result.
- { seq, offset?, limit? }: read the exact original output slice verbatim.

Use ONLY for non-reproducible historical outputs (command/test logs, build errors, remote/API responses, search aggregations, or pre-edit snapshots no longer on disk). For workspace files still on disk, use your normal file-read tool instead.`

/** 一次工具调用所在的会话事实。 */
interface ToolScope {
  session: Session
  fold: AccFoldState
  runtime: AccRuntime
  snapshot: AccSnapshot
}

export interface PtcProgram {
  readonly forced: boolean
  compressed: boolean
}

/** 工具工厂的依赖。 */
export interface AccToolDeps {
  readonly programs: WeakMap<symbol, PtcProgram>
  /** 已解析配置。 */
  config: ResolvedConfig
  /** ACC 折叠单元的读取入口。 */
  fold: ProjectionHandle<AccFoldState>
  /** 同步读取已加载的定价查询器（用于常规回本步数估算）。 */
  readonly getPricingLookup?: (() => PricingLookup | undefined) | undefined
}

/**
 * 解析一次工具调用所在的会话，取出它的折叠状态、运行态与快照。
 * @param exec - 工具执行上下文。
 * @param deps - 工具依赖。
 * @returns 会话事实。
 * @throws `ToolContextUnavailableError` when the caller has no agent.
 */
function scopeOf(exec: ToolRunContext, deps: AccToolDeps): ToolScope {
  const session = exec.agent?.session
  /* v8 ignore next -- scoped tools resolve against an agent before the body runs; an agent-less call fails resolution */
  if (session === undefined) {
    throw new ToolContextUnavailableError('ACC tools require a calling agent (exec.agent was undefined)')
  }
  const fold = deps.fold.stateOf(session)
  const runtime = runtimeOf(session)
  // 工具只在一步的 tool-call 之后执行，最后一条 assistant 消息就是本步实际使用的模型。
  const route = currentRoute(session)
  const snapshot = takeSnapshot(session, fold, deps.config, runtime.anchor, route, runtime.forced, {
    pricingLookup: deps.getPricingLookup?.(),
  })
  return { session, fold, runtime, snapshot }
}

/**
 * 上下文未过激活线时工具返回的拒绝；两个工具各用自己的名字。
 * @param snapshot - 本轮快照。
 * @param tool - 被调用的工具名。
 * @returns 拒绝错误。
 */
function belowActivationLine(snapshot: AccSnapshot, tool: 'context_status' | 'compress_context'): AccCompactionError {
  return new AccCompactionError(
    `Context total is ${snapshot.total} tokens, at or below the L1 activation line ${snapshot.params.l1}; the context is too small to compress — ${tool} returns once the total grows past L1.`,
    'ACC_CONTEXT_TOO_SMALL',
  )
}

/**
 * `context_status` 的执行体。
 * @param exec - 工具执行上下文。
 * @param deps - 工具依赖。
 * @returns 状态面板文本。
 */
function runStatus(exec: ToolRunContext, deps: AccToolDeps): string {
  const { runtime, snapshot } = scopeOf(exec, deps)
  if (snapshot.plan.tier === 'none' && !runtime.forced) throw belowActivationLine(snapshot, 'context_status')
  return statusText(snapshot, runtime, runtime.forced)
}

/**
 * 只有 PTC 调度器保证独占屏障，顶层调用仍须独占模型步骤。
 * @param exec - 当前工具执行上下文。
 * @param session - 调用所属的会话。
 * @param programs - 当前插件已准入的 PTC 程序及其强制轮状态。
 * @returns 触发并发守卫时的拒绝原因；允许单独执行时返回 `undefined`。
 */
export function concurrentCompressReason(exec: Readonly<ToolExecution>, session: Session, programs?: WeakMap<symbol, PtcProgram>): string | undefined {
  const ptc = exec.parent && programs?.has(exec.parent.token)
  if (!ptc && (exec.parent !== undefined || exec.rootCallId !== exec.callId)) {
    return 'compress_context must be called directly and alone, not inside a nested program. Retry calling only compress_context.'
  }
  const messages = session.deriveMessages()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'assistant') continue
    if (!message.content.some(block => block.type === 'tool-call' && block.id === exec.rootCallId)) continue
    const toolCallCount = message.content.filter(block => block.type === 'tool-call').length
    if (toolCallCount > 1) {
      return 'compress_context must be called alone (not alongside other tool calls in the same assistant step). Retry calling only compress_context.'
    }
    return undefined
  }
  return undefined
}

/**
 * `compress_context` 的执行体。
 * @param exec - 工具执行上下文。
 * @param deps - 工具依赖。
 * @param args - 要保留的块短号与摘要正文。
 * @returns 提交结果的 JSON 文本。
 */
function runCompress(exec: ToolRunContext, deps: AccToolDeps, args: { keep: string[]; summary: string }): string {
  const session = exec.agent?.session
  /* v8 ignore next -- scoped tools resolve against an agent before the body runs; an agent-less call fails resolution */
  if (session === undefined) {
    throw new ToolContextUnavailableError('ACC tools require a calling agent (exec.agent was undefined)')
  }
  const concurrent = concurrentCompressReason(exec, session, deps.programs)
  if (concurrent !== undefined) throw new AccCompactionError(concurrent, 'ACC_CONCURRENT_COMPRESS')
  const { fold, runtime, snapshot } = scopeOf(exec, deps)
  if (snapshot.plan.tier === 'none' && !runtime.forced) throw belowActivationLine(snapshot, 'compress_context')
  const result = compressContext(session, fold, snapshot, runtime, args.keep, args.summary, runtime.forced, deps.config.losslessToolArchive)
  if (exec.parent) deps.programs.get(exec.parent.token)!.compressed = true
  return result
}

/**
 * `recall_archived_tool` 的执行体：提供目录、多词 BM25 检索、页内定位与按 `seq` 分页精读。
 * @param exec - 工具执行上下文。
 * @param deps - 工具依赖。
 * @param args - 目标事件 seq、检索词数组或分页范围。
 * @returns 目录、命中片段或带元信息头部的原始工具输出切片。
 */
async function runRecallArchive(
  exec: ToolRunContext,
  deps: AccToolDeps,
  args: RecallArchiveArgs,
): Promise<string> {
  const session = exec.agent?.session
  /* v8 ignore next -- scoped tools resolve against an agent before the body runs; an agent-less call fails resolution */
  if (session === undefined) {
    throw new ToolContextUnavailableError('ACC tools require a calling agent (exec.agent was undefined)')
  }
  return recallArchivedTool(session, deps.fold.stateOf(session), args)
}

/**
 * 构造 `context_status`、`compress_context` 与可选 `recall_archived_tool`。
 * @param deps - 工具依赖。
 * @returns 三个工具定义。
 */
export function createAccTools(deps: AccToolDeps): [ToolDefinition, ToolDefinition, ToolDefinition] {
  const status = defineTool({
    name: 'context_status',
    description: STATUS_DESCRIPTION,
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: (_args, exec) => Promise.resolve(runStatus(exec, deps)),
  })
  const compress = defineTool({
    name: 'compress_context',
    description: COMPRESS_DESCRIPTION,
    isConcurrencySafe: () => false,
    parameters: {
      keep: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'bN short ids from the current context_status manifest to keep verbatim.',
      },
      summary: {
        type: 'string',
        required: true,
        description: 'Summary covering every compressed block (not the kept ones).',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: (args, exec) => Promise.resolve(runCompress(exec, deps, args)),
  })
  const recallArchive = defineTool({
    name: 'recall_archived_tool',
    description: RECALL_ARCHIVE_DESCRIPTION,
    parameters: {
      seq: {
        type: 'integer',
        description: 'Original tool/result event seq. Omit to list or search all archived results.',
      },
      queries: {
        type: 'array',
        items: { type: 'string' },
        description: 'Keywords or phrases to search (expand synonyms, error codes, identifiers, and bilingual terms).',
      },
      offset: {
        type: 'integer',
        description: 'Optional starting character offset when reading verbatim (default 0).',
      },
      limit: {
        type: 'integer',
        description: `Optional max characters to return when reading verbatim (default ${ARCHIVE_READ_DEFAULT_LIMIT}, max ${ARCHIVE_READ_MAX_LIMIT}).`,
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: (args, exec) => runRecallArchive(exec, deps, args),
  })
  return [status, compress, recallArchive]
}
