/**
 * ACC 的宿主内会话投影：按日志重建 surface 副本、块短号与压缩写入组的完整性。
 *
 * 同步读取历史事件已被禁止，重启后需要的状态全部由本单元折叠得出。`nodes` 镜像
 * `Session.surface` 的节点顺序：每个 surface 事件到来时记下它的角色、块数与短号基址，
 * replace 则按起止 seq 定位并压缩为单个新节点，新节点继承所在位置的 turn 与 step。
 * 短号只在节点进入 surface 时分配，被压或被遮蔽后不回收，因此同一份日志永远折叠出同一组短号。
 *
 * @module
 */

import { z } from 'zod'
import { SessionSeq, isSurfaceEvent, type SurfaceEvent, type SurfaceOp } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import {
  ACC_COMPRESS_RECORD_TYPE,
  ACC_INGRESS_ARCHIVE_RECORD_TYPE,
  accCompressDataSchema,
  accIngressArchiveDataSchema,
  type AccArchiveMeta,
} from './projection.ts'
import { ACC_TOOL_NAMES } from './blocks.ts'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** surface 节点的消息角色。 */
export type AccNodeRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool'

/** 工具结果事件载荷里除消息以外的部分。 */
const resultSchema = z.object({
  turn: z.number(),
  step: z.number(),
  // 事件里可以缺省的字段在这里用 `null` 表示缺席，不用可选属性。
  error: z.object({ name: z.string(), code: z.string(), reason: z.string().nullable() }).strict().nullable(),
  meta: z.json().nullable(),
}).strict()

/** 工具结果事件载荷里除消息以外的部分；事件里缺席的可选字段在这里是 `null`。 */
export type ToolResultRest = z.infer<typeof resultSchema>

/**
 * 把折叠状态里记录的 `tool/result` 错误信息还原为事件载荷形态（`null` reason 省略）。
 * @param error - 折叠状态里的失败信息。
 * @returns `tool/result` 事件载荷的 `error` 字段。
 */
export function toolResultErrorOf(error: NonNullable<ToolResultRest['error']>): { name: string; code: string; reason?: string } {
  const { reason, ...rest } = error
  return { ...rest, ...(reason === null ? {} : { reason }) }
}

/** surface 上一个节点的折叠事实。 */
export interface AccNode {
  /** 节点事件的 seq。 */
  seq: SessionSeq
  /** 节点所在位置的 turn；替换不改变它。 */
  turn: number
  /** 节点所在位置的 step；替换不改变它。 */
  step: number
  /** 节点第一个短号位。 */
  base: number
  /** 节点占用的连续短号位数；0 表示节点没有可压缩块。 */
  count: number
  /** 节点是否不派生模型消息。 */
  empty: boolean
  /** 节点的消息角色。 */
  role: AccNodeRole
  /** 是否是被压工具对留下的残桩结果：持有短号位，但不再是候选。 */
  stub: boolean
  /** 若本节点是由入站截流替换生成的预览 `tool/result`，记录其原始完整 `tool/result` 的事件 seq；否则为 `null`。 */
  ingressArchiveSeq: SessionSeq | null
  /**
   * `tool/result` 事件载荷里除消息以外的部分，其它节点为 `null`。surface 只允许工具结果的
   * 替换改内容，残桩替换必须把其余字段原样带回，而新代码不能同步读历史事件，所以在这里记下。
   */
  result: ToolResultRest | null
}

/** ACC 折叠状态。 */
export interface AccFoldState {
  /** 下一个可分配的短号。 */
  next: number
  /** 当前 surface 节点，按模型可见顺序。 */
  nodes: AccNode[]
  /** 最近一次 `turn/start` 的 turn 号。 */
  turn: number
  /** 最近一次 `step/start` 的 step 号。 */
  step: number
  /** 尚未到达的压缩写入组成员数；0 表示没有未完成的组。 */
  expect: number
  /** 是否存在不完整的压缩写入组；为 true 后本会话的 ACC 停用。 */
  broken: boolean
  /** ACC 自己工具的 callId（来自 tool/call 事件）：它们不进清单，成功压缩时清走。 */
  accCallIds: string[]
  /** 本会话已归档、允许 `recall_archived_tool` 回取的原始 `tool/result` 事件 seq 白名单。 */
  archivedSeqs: SessionSeq[]
  /** 已归档工具结果的轻量索引元数据（供目录与 BM25 元信息加权）。 */
  archivedEntries: AccArchiveMeta[]
  /** 已通过入站归档声明登记的原始 `tool/result` 事件 seq 列表；对应的非残桩 `replace` 替换节点自动继承 `ingressArchiveSeq`。 */
  ingressArchiveOrigSeqs: SessionSeq[]
}

const nodeSchema = z.object({
  seq: z.number().int().nonnegative().transform(SessionSeq),
  turn: z.number(),
  step: z.number(),
  base: z.number(),
  count: z.number(),
  empty: z.boolean(),
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  stub: z.boolean(),
  ingressArchiveSeq: z.number().int().nonnegative().transform(SessionSeq).nullable(),
  result: resultSchema.nullable(),
}).strict()

const foldStateSchema = z.object({
  next: z.number(),
  nodes: z.array(nodeSchema),
  turn: z.number(),
  step: z.number(),
  expect: z.number(),
  broken: z.boolean(),
  accCallIds: z.array(z.string()),
  archivedSeqs: z.array(z.number().int().nonnegative().transform(SessionSeq)),
  archivedEntries: z.array(z.object({
    seq: z.number().int().nonnegative().transform(SessionSeq),
    tool: z.string(),
    intent: z.string().optional(),
    rawBytes: z.number().int().nonnegative(),
    brief: z.string().optional(),
  }).strict()),
  ingressArchiveOrigSeqs: z.array(z.number().int().nonnegative().transform(SessionSeq)),
}).strict()

/** 不产生可压缩块的 user 消息来源：ACC 摘要、ACC 提示与原生压缩的检查点。 */
const NON_BLOCK_USER_SOURCES: ReadonlySet<string> = new Set(['acc-summary', 'acc-hint', 'compact-checkpoint'])

/** 节点里由事件本身决定的事实；turn、step 与残桩标记由节点所在位置决定。 */
type NodeFacts = Omit<AccNode, 'turn' | 'step' | 'stub' | 'ingressArchiveSeq' | 'result'> & { result?: ToolResultRest }

/**
 * 为一个进入 surface 的事件计算由事件本身决定的节点事实。短号位从 `base` 起连续分配：
 * user 与 tool/result 节点各占一位，非空 assistant 节点固定占两位（reasoning 块取 `base`，
 * text 块取 `base + 1`，不论当时是否存在），因此先压掉 reasoning 不会改变同一节点 text 块的短号。
 * @param event - 刚进入 surface 的消息事件。
 * @param base - 节点第一个短号位。
 * @returns 节点的事实。
 */
function nodeOf(event: SurfaceEvent, base: number): NodeFacts {
  switch (event.type) {
    case 'user/message':
      return {
        seq: event.seq,
        base,
        count: NON_BLOCK_USER_SOURCES.has(event.data.source.kind) ? 0 : 1,
        empty: false,
        role: 'user',
      }
    case 'tool/result':
      return {
        seq: event.seq,
        base,
        count: 1,
        empty: false,
        role: 'tool',
        result: {
          turn: event.data.turn,
          step: event.data.step,
          error: event.data.error === undefined ? null : { ...event.data.error, reason: event.data.error.reason ?? null },
          meta: event.data.meta ?? null,
        },
      }
    case 'assistant/message':
      return {
        seq: event.seq,
        base,
        count: event.data.message.content.length === 0 ? 0 : 2,
        empty: event.data.message.content.length === 0,
        role: 'assistant',
      }
    case 'developer/message':
      return { seq: event.seq, base, count: 0, empty: event.data.message.content.length === 0, role: 'developer' }
    case 'system/message':
      return { seq: event.seq, base, count: 0, empty: event.data.message.content.length === 0, role: 'system' }
    /* v8 ignore next -- closed-union exhaustiveness guard */
    default:
      return assertNever(event, 'surface event')
  }
}

/**
 * 把一个 surface 事件并入节点副本；其余字段原样保留。
 * @param state - 事件之前的折叠状态，已反映本次事件对写入组完整性的影响。
 * @param event - 刚进入 surface 的消息事件。
 * @param op - 它进入 surface 的方式。
 * @param stub - 它是否是被压工具对留下的残桩结果。
 * @returns 并入节点后的状态。
 * @throws 当 replace 的起止 seq 不在折叠出的节点副本里。
 */
function foldNode(state: AccFoldState, event: SurfaceEvent, op: SurfaceOp, stub: boolean): AccFoldState {
  // 追加的节点属于当前 turn 与 step；替换的节点留在原位置，继承那里的 turn 与 step。
  // 工具结果以自己载荷里的 turn 与 step 为准，残桩替换必须原样带回它们。
  const place = op === 'append' ? undefined : state.nodes.find(entry => entry.seq === op.startSeq)
  const facts = nodeOf(event, state.next)
  const ingressArchiveSeq = !stub
    && event.type === 'tool/result'
    && op !== 'append'
    && op.startSeq === op.endSeq
    && state.ingressArchiveOrigSeqs.includes(op.startSeq)
    ? op.startSeq
    : null
  const node: AccNode = {
    ...facts,
    result: facts.result ?? null,
    turn: facts.result?.turn ?? place?.turn ?? state.turn,
    step: facts.result?.step ?? place?.step ?? state.step,
    stub,
    ingressArchiveSeq,
  }
  const next = state.next + node.count
  if (op === 'append') return { ...state, nodes: [...state.nodes, node], next }
  const startIdx = state.nodes.findIndex(entry => entry.seq === op.startSeq)
  const endIdx = state.nodes.findIndex(entry => entry.seq === op.endSeq)
  if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) {
    throw new Error(`acc fold: replace at seq ${event.seq} names a range outside the folded surface`)
  }
  return {
    ...state,
    nodes: [...state.nodes.slice(0, startIdx), node, ...state.nodes.slice(endIdx + 1)],
    next,
  }
}

/**
 * ACC 折叠单元（宿主内，不发布客户端视图）。
 *
 * 一个 `acc/compress` 事件声明它之后的成员数：摘要节点总是成员，无论它是 replace 还是
 * append；成员必须紧随其后全部到达。成员之间或之后出现其它事件，或出现没有声明的
 * ACC 节点，都意味着日志在写入组中间被截断，状态转为 `broken`。
 */
export const accFoldProjectionDefinition = {
  key: 'activeCompression',
  stateVersion: 11,
  stateSchema: foldStateSchema,
  init: (): AccFoldState => ({
    next: 1,
    nodes: [],
    turn: 0,
    step: 0,
    expect: 0,
    broken: false,
    accCallIds: [],
    archivedSeqs: [],
    archivedEntries: [],
    ingressArchiveOrigSeqs: [],
  }),
  apply: (state, event) => {
    if (event.type === 'turn/start') {
      return state.turn === event.data.turn ? state : { ...state, turn: event.data.turn }
    }
    if (event.type === 'step/start') {
      return state.step === event.data.step ? state : { ...state, step: event.data.step }
    }
    // ACC 工具名只存在于 tool/call 事件上；记下 callId 才能把后来的结果（含孤儿结果）认出来。
    if (event.type === 'tool/call' && ACC_TOOL_NAMES.has(event.data.name)) {
      state = { ...state, accCallIds: [...state.accCallIds, event.data.callId] }
    }
    const record = pluginRecordOf(event)
    if (record?.type === ACC_COMPRESS_RECORD_TYPE) {
      if (state.broken) return state
      // 上一组尚未收齐就来了新的声明，同样按写坏处理。
      if (state.expect > 0) return { ...state, expect: 0, broken: true }
      const parsed = accCompressDataSchema.safeParse(record.data)
      if (!parsed.success) return { ...state, expect: 0, broken: true }
      const data = parsed.data
      const incoming = data.archivedSeqs ?? []
      const archivedSeqs = incoming.length === 0
        ? state.archivedSeqs
        : [...new Set([...state.archivedSeqs, ...incoming])]
      const incomingEntries = data.archivedEntries ?? []
      const archivedEntries = incomingEntries.length === 0
        ? state.archivedEntries
        : [
          ...state.archivedEntries,
          ...incomingEntries.filter(entry => !state.archivedEntries.some(prev => prev.seq === entry.seq)),
        ]
      return { ...state, expect: 1 + data.voidedRanges.length + data.stubbedResults.length, archivedSeqs, archivedEntries }
    }
    if (record?.type === ACC_INGRESS_ARCHIVE_RECORD_TYPE) {
      if (state.broken) return state
      if (state.expect > 0) return { ...state, expect: 0, broken: true }
      const parsed = accIngressArchiveDataSchema.safeParse(record.data)
      if (!parsed.success) return state
      const data = parsed.data
      const archivedSeqs = state.archivedSeqs.includes(data.origSeq)
        ? state.archivedSeqs
        : [...state.archivedSeqs, data.origSeq]
      const archivedEntries = state.archivedEntries.some(entry => entry.seq === data.origSeq)
        ? state.archivedEntries
        : [
            ...state.archivedEntries,
            {
              seq: data.origSeq,
              tool: data.tool,
              ...(data.intent === undefined ? {} : { intent: data.intent }),
              rawBytes: data.rawBytes,
              ...(data.brief === undefined ? {} : { brief: data.brief }),
            },
          ]
      const ingressArchiveOrigSeqs = state.ingressArchiveOrigSeqs.includes(data.origSeq)
        ? state.ingressArchiveOrigSeqs
        : [...state.ingressArchiveOrigSeqs, data.origSeq]
      return { ...state, archivedSeqs, archivedEntries, ingressArchiveOrigSeqs }
    }
    const summary = event.type === 'user/message' && event.data.source.kind === 'acc-summary'
    const voided = event.type === 'developer/message' && event.data.message.source.kind === 'acc-void'
    // 写入组是单次批量提交，声明之后到达的结果只可能是它声明的残桩成员。
    const stub = !state.broken && state.expect > 0 && event.type === 'tool/result'
    let base = state
    if (!state.broken) {
      if (state.expect > 0) {
        // 成员必须紧随声明到达：夹进其它事件即写坏。
        base = summary || voided || stub ? { ...state, expect: state.expect - 1 } : { ...state, expect: 0, broken: true }
      } else if (summary || voided) {
        base = { ...state, broken: true }
      }
    }
    if (!isSurfaceEvent(event)) return base
    return foldNode(base, event, event.surfaceOp, stub)
  },
} satisfies ProjectionDefinition<'activeCompression', AccFoldState>
