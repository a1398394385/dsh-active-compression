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
import { ToolContextUnavailableError, defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ResolvedConfig } from './config.ts'
import { AccCompactionError } from './error.ts'
import { currentRoute } from './measure.ts'
import type { AccFoldState } from './rebuild.ts'
import { compressContext, runtimeOf, statusText, takeSnapshot, type AccRuntime, type AccSnapshot } from './runtime.ts'
import { readArchivedTool } from './tombstone.ts'

const STATUS_DESCRIPTION
  = `Check the ACC context dashboard and fetch the current compression manifest (context management).

Returns the prompt tier (L1/L2/L3), the compression method allowed this round (normal/strong), active-zone and projected token totals, optional breakeven turns, the standing instruction, and the current round's manifest, largest first (blocks cut by the manifest budget are exempt this round and re-listed next round).

Each manifest line is bN | tokens | age | intent:
- bN: block short id; pass it to compress_context in keep.
- tokens: estimated token count of the block.
- age: number of real user turns since the block; 0t is the current turn. Tool steps and injected hints do not count.
- intent: truncated one-line preview of the block (tool call intent for tool blocks).

Every call returns the latest snapshot and refreshes the round: the manifest it returns is THE compression scope — compress_context keep ids must come from the most recent context_status return, and a successful compress consumes it. Call any time; a good habit is to check after finishing a stage of work and compress what has settled.

This tool only inspects context. It does not satisfy the mandatory pre-compression checkpoint: before calling compress_context, you must first create or update this session's checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md under the current working directory and confirm the write succeeded. Resolve DSH_SESSION_ID from the runtime environment; never use a shared unsuffixed filename across sessions.`

const COMPRESS_DESCRIPTION
  = `Compress old conversation blocks into a summary (context management).

MANDATORY PRE-COMPRESSION CHECKPOINT — do this before calling this tool:
1. Resolve the session-specific path .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md under the session's current working directory. DSH_SESSION_ID is available in the shell environment (PowerShell: $env:DSH_SESSION_ID; POSIX: $DSH_SESSION_ID); create the directory if needed and pass the resolved literal path to your file-writing tools. Multiple sessions can share one workspace, so never use one shared unsuffixed checkpoint filename for normal work. On resume reuse the same session-id file; on fork read the source checkpoint named by the inherited summary and write the fork's own session-id file before compressing.
2. Create or update this session's Markdown checkpoint using your file-writing tools. Treat it as a compact rolling snapshot of the latest effective state, not an append-only history log: merge new verified progress, remove completed actions, and replace or mark superseded conclusions instead of presenting stale state as current. Aim for roughly 2,000–4,000 tokens as a soft guideline; reference paths to raw logs instead of pasting them, and never include secrets. It must be current at this boundary and contain: the goal and still-active user requirements; established findings, decisions, exact paths, values, errors, and rejected approaches; workspace state, files changed, and validation results; unresolved issues; and concrete remaining actions with the immediate next step.
3. Read the file-write tool result and confirm that the write succeeded. If writing fails, do not call compress_context; fix the failure or report it. Never claim a checkpoint exists unless the write was confirmed.
4. Only after that confirmed disk write, call compress_context. The summary must explicitly name the resolved session checkpoint path as the detailed recovery document, remain consistent with it, and still cover every listed block not kept within the summary budget.
On the first L2 notice, if more than 1–2 final steps remain, write or update this session's checkpoint before starting another substantive step even if you are not compressing that turn. Never wait for L3 or a forced round. The checkpoint is not automatically in the next request: after a successful compression, or when resuming or forking a session whose summary points to it, read the relevant parts before relying on detailed state. If a forced round arrives with no current checkpoint, that is emergency recovery for an earlier omission, never a planned path: submit the most accurate summary, explicitly state that the session checkpoint is missing or stale, then write or update this session's checkpoint immediately after compression before any other work.

Call context_status first: its manifest lists this round's compressible blocks as bN short ids (largest first). Then call with:
- keep: the bN short ids from that manifest that must stay in the context verbatim (recent/important ones).
- summary: a working-state summary of every listed block NOT kept, structured in three parts:
  1. established findings: conclusions, root causes, exact file paths/values/decisions that later work depends on;
  2. workspace state: files changed so far, tests run and their results, environment facts;
  3. remaining actions: what is still to be done, starting with your concrete next step.
  Unresolved issues recorded in the summary must be consistent with the remaining actions — never state an open problem and then propose to finish (summary self-consistency).

One successful compress consumes the manifest — call context_status again for the next round. Compressed blocks leave the context and are represented by a persistent summary; details folded into a summary are gone from the context, so record what later work depends on (paths, values, decisions) in the summary text itself. The protected tail and blocks outside the manifest are never compressed — do not list them in keep. A good habit: check context_status and compress after finishing a stage of work, before the context grows large.`

const ARCHIVE_GET_DESCRIPTION
  = `Read back a raw tool result archived by ACC's lossless tombstone ledger (context management).

When ACC folds a large tool result, its visible context may contain a marker like [已归档] #123 bash — 关键：… · sha256:… . The original text was compressed into the local ledger before folding and can be retrieved verbatim with this tool using id 123. Only archives belonging to the current session are readable. This is a read-only retrieval: it does not compress, rewrite history or replace the mandatory checkpoint before compress_context.`

/** 一次工具调用所在的会话事实。 */
interface ToolScope {
  session: Session
  fold: AccFoldState
  runtime: AccRuntime
  snapshot: AccSnapshot
}

/** 工具工厂的依赖。 */
export interface AccToolDeps {
  /** 已解析配置。 */
  config: ResolvedConfig
  /** ACC 折叠单元的读取入口。 */
  fold: ProjectionHandle<AccFoldState>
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
  const snapshot = takeSnapshot(session, fold, deps.config, runtime.anchor, route)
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
 * `compress_context` 的执行体。
 * @param exec - 工具执行上下文。
 * @param deps - 工具依赖。
 * @param args - 要保留的块短号与摘要正文。
 * @returns 提交结果的 JSON 文本。
 */
function runCompress(exec: ToolRunContext, deps: AccToolDeps, args: { keep: string[]; summary: string }): string {
  const { session, fold, runtime, snapshot } = scopeOf(exec, deps)
  if (snapshot.plan.tier === 'none' && !runtime.forced) throw belowActivationLine(snapshot, 'compress_context')
  return compressContext(session, fold, snapshot, runtime, args.keep, args.summary, runtime.forced, { archive: deps.config.losslessToolArchive })
}

/**
 * 构造 `context_status` 与 `compress_context`。
 * @param deps - 工具依赖。
 * @returns 两个工具定义。
 */
export function createAccTools(deps: AccToolDeps): ToolDefinition[] {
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
  const readArchive = defineTool({
    name: 'read_archived_tool',
    description: ARCHIVE_GET_DESCRIPTION,
    parameters: {
      id: { type: 'integer', required: true, description: 'Ledger id from the [已归档] #id tombstone.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: (args, exec) => Promise.resolve((() => {
      const session = exec.agent?.session
      if (session === undefined) throw new ToolContextUnavailableError('ACC tools require a calling agent (exec.agent was undefined)')
      const archived = readArchivedTool(args.id)
      if (archived === null || archived.sessionId !== session.header.id) {
        throw new AccCompactionError(`No archived tool result #${args.id} exists for this session.`, 'ACC_ARCHIVE_NOT_FOUND')
      }
      return archived.text
    })()),
  })
  // Keep retrieval available even after archiving is switched off: the ledger
  // survives config changes and old tombstones must remain readable. New
  // archiving itself is gated dynamically in runCompress/runMicroCut.
  return [status, compress, readArchive]
}
