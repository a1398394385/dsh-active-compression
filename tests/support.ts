/**
 * 测试夹具：带 ACC 投影的会话、可控窗口与用量的假 adapter、真实 agent 栈的挂载。
 */

import { rmSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { createTestAgent, mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { BasicCompactionEngine, type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import type { ContentBlock, GenerateOptions, LlmResolvedModelInfo, StreamChunk, ToolCallId, UserMessage } from '@deepseek-ai/dsh-llm'
import {
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm'
import { checkSessionLog, type SessionEvent, type SessionHeader, type SessionId, type SessionSeq } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { MockAdapter } from './mock-adapter.ts'
import { pricing } from '../src/measure.ts'
import { accCompressProjection } from '../src/projection.ts'
import { accFoldProjectionDefinition, type AccFoldState } from '../src/rebuild.ts'
import { buildView, type AccView } from '../src/blocks.ts'
import { paramsFor, resolveConfig, type Config } from '../src/config.ts'
import * as acc from '../src/index.ts'

// Session 必须绑定 SessionData；requestContext 等内核状态由 Store 在该服务上注册。
const sessionDataContext = new Context()
await mountAgentLoopTestDependencies(sessionDataContext)

export const PROVIDER = 'acc-test'
export const MODEL = 'acc-mock'
export const ROUTE = { provider: PROVIDER, model: MODEL }
export const WINDOW = 8_000

/** 把档位缩到测试体量：消息几千字符即可跨线。 */
export const SMALL_LINES: Partial<Config> = { l1: 600, l2: 1_000, l3: 1_400, target: 400, minCompress: 40 }

/** 一个 turn 的消息内容。 */
export interface TurnSpec {
  prompt?: string
  reasoning?: string
  text?: string
  /** 工具调用：名称、结果文本与可选参数 JSON、可选固定 callId。 */
  tools?: ReadonlyArray<readonly [name: string, result: string, args?: string, callId?: string]>
  /** assistant 消息实报的 prompt token。 */
  usage?: number
}

/** 一个 turn 写入后各表面事件的 seq。 */
export interface TurnSeqs {
  user?: SessionSeq
  assistant?: SessionSeq
  results: SessionSeq[]
}

/**
 * 建一个带 ACC 消息投影的独立会话。
 * @param id - 会话 id。
 * @param seed - 重放用的既有日志。
 * @param header - 会话头；省略时用默认头。
 * @returns 会话。
 */
export function createSession(id = 'acc', seed?: readonly SessionEvent[], header?: SessionHeader): Session {
  const sessionId = brandString<SessionId>(id)
  const log = checkSessionLog(sessionId, header, seed, undefined, 'snapshot')
  const data = new ArraySessionData(log, sessionDataContext.sessionData)
  return Session.fromData(data, { mode: 'create', projections: [accCompressProjection] })
}

/** 建一个不挂 ACC 消息投影的独立会话。 */
export function createBareSession(id: string, seed?: readonly SessionEvent[], header?: SessionHeader): Session {
  const sessionId = brandString<SessionId>(id)
  const log = checkSessionLog(sessionId, header, seed, undefined, 'snapshot')
  const data = new ArraySessionData(log, sessionDataContext.sessionData)
  return Session.fromData(data, { mode: 'create' })
}

/**
 * 取会话头，可覆盖个别字段。
 * @param session - 提供默认头的会话。
 * @param overrides - 要覆盖的字段。
 * @returns 新的会话头。
 */
export function headerOf(session: Session, overrides: Partial<SessionHeader> = {}): SessionHeader {
  return { ...session.header, ...overrides }
}

/**
 * 在 surface 最前写入 system 节点。
 * @param session - 目标会话。
 * @param text - 系统提示词。
 * @returns system 事件的 seq。
 */
export function writeSystem(session: Session, text = 'system prompt'): number {
  return session.append('system/message', { turn: 1, step: 1, message: createSystemMessage(text) }, { surfaceOp: 'append' }).seq
}

/**
 * 写入模型路由的上下文窗口。
 * @param session - 目标会话。
 * @param contextWindow - 窗口 token 数；省略时视为路由未声明窗口。
 */
export function writeRoute(session: Session, contextWindow?: number): void {
  session.append('request/context', { provider: PROVIDER, model: MODEL, ...(contextWindow === undefined ? {} : { contextWindow }) })
}

/**
 * 写入一个完整的 turn。
 * @param session - 目标会话。
 * @param turn - turn 号。
 * @param spec - 消息内容。
 * @returns 各表面事件的 seq。
 */
export function writeTurn(session: Pick<Session, 'append'>, turn: number, spec: TurnSpec = {}): TurnSeqs {
  const seqs: TurnSeqs = { results: [] }
  session.append('turn/start', { turn })
  if (spec.prompt !== undefined) {
    seqs.user = session.append('user/message', userMessage(spec.prompt), { surfaceOp: 'append' }).seq
  }
  session.append('step/start', { turn, step: 1 })
  const calls = (spec.tools ?? []).map(([name, , args, callId], index) => ({
    type: 'tool-call' as const,
    id: brandString<ToolCallId>(callId ?? `call-${turn}-${index}`),
    name,
    arguments: args ?? '{}',
  }))
  const content: ContentBlock[] = [
    ...(spec.reasoning === undefined ? [] : [{ type: 'reasoning' as const, text: spec.reasoning }]),
    ...(spec.text === undefined ? [] : [{ type: 'text' as const, text: spec.text }]),
    ...calls,
  ]
  if (content.length > 0) {
    seqs.assistant = session.append('assistant/message', {
      turn,
      step: 1,
      stream: [],
      usage: { inputTokens: spec.usage ?? 10, outputTokens: 4 },
      message: createAssistantMessage({ content, source: ROUTE }),
    }, { surfaceOp: 'append' }).seq
  }
  for (const [index, [name, result, args]] of (spec.tools ?? []).entries()) {
    const id = calls[index]?.id
    if (id === undefined) continue
    session.append('tool/call', { turn, step: 1, callId: id, name, arguments: args ?? '{}' })
    seqs.results.push(session.append('tool/result', {
      turn,
      step: 1,
      message: createToolResultMessage({ callId: id, content: [{ type: 'text', text: result }], isError: false }),
    }, { surfaceOp: 'append' }).seq)
  }
  session.append('step/end', { turn, step: 1 })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
  return seqs
}

/**
 * 真实用户输入消息。
 * @param text - 文本。
 * @returns user 消息。
 */
export function userMessage(text: string): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/**
 * 把会话日志折叠成 ACC 状态。
 * @param session - 目标会话。
 * @returns 折叠状态。
 */
export function foldOf(session: Pick<Session, 'snapshotEvents'>): AccFoldState {
  const { apply, init } = accFoldProjectionDefinition
  return session.snapshotEvents().reduce((state, event) => apply(state, event), init())
}

/**
 * 取夹具必然写入过的事件 seq。
 * @param seq - 可选的 seq。
 * @returns 同一个 seq。
 * @throws 当夹具没有写入该事件。
 */
export function must(seq: SessionSeq | undefined): SessionSeq {
  if (seq === undefined) throw new Error('fixture: the event was not written')
  return seq
}

/**
 * 按给定配置合成块视图。
 * @param session - 目标会话。
 * @param config - 插件配置。
 * @param contextWindow - 传给保护区计算的窗口；只影响档位线，不影响块视图。
 * @returns 块视图。
 */
export function viewOf(session: Session, config: Config = {}, contextWindow = WINDOW): AccView {
  return buildView(foldOf(session), session.deriveMessages(), pricing, paramsFor(resolveConfig(config), contextWindow))
}

/** 把 usage 估算成请求文本的四分之一字符数，模拟 provider 实报。 */
export function reportedUsage(options: GenerateOptions): { inputTokens: number; outputTokens: number } {
  return { inputTokens: Math.ceil(JSON.stringify(options.messages).length / 4), outputTokens: 8 }
}

/** 一次模型调用实报的用量。 */
export interface UsageReport {
  inputTokens: number
  outputTokens: number
}

/** 按请求计算实报用量的函数。 */
export type UsageFn = (options: GenerateOptions) => UsageReport

/**
 * 一段文本的流式响应。
 * @param text - 回复文本。
 * @param usage - 实报用量；省略时按请求内容估算。
 * @returns 流块序列。
 */
export function textReply(text: string, usage?: UsageFn): (options: GenerateOptions) => StreamChunk[] {
  return options => [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: (usage ?? reportedUsage)(options) },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/**
 * 一次工具调用的流式响应，可带一段 reasoning。
 * @param callId - 调用 id。
 * @param name - 工具名。
 * @param args - 实参。
 * @param options - 可选的 reasoning 文本与用量函数。
 * @returns 流块序列。
 */
export function toolReply(
  callId: string,
  name: string,
  args: object,
  options: { reasoning?: string; usage?: UsageFn } = {},
): (request: GenerateOptions) => StreamChunk[] {
  const argumentsJson = JSON.stringify(args)
  return request => [
    ...(options.reasoning === undefined ? [] : [
      { type: 'block-start' as const, index: 0, blockType: 'reasoning' as const },
      { type: 'reasoning-delta' as const, index: 0, text: options.reasoning },
      { type: 'block-end' as const, index: 0, block: { type: 'reasoning' as const, text: options.reasoning } },
    ]),
    { type: 'block-start', index: 1, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>(callId), name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 1, block: { type: 'tool-call', id: brandString<ToolCallId>(callId), name, arguments: argumentsJson } },
    { type: 'usage', usage: (options.usage ?? reportedUsage)(request) },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

/** 脚本条目：流块序列，或按请求计算流块的函数。 */
export type Script = (StreamChunk[] | ((options: GenerateOptions) => StreamChunk[]))[]

/** 声明了上下文窗口的假 adapter。 */
export class WindowAdapter extends MockAdapter {
  constructor(
    script: Script,
    readonly contextWindow: number | undefined = WINDOW,
  ) {
    super(script)
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return super.resolveModel(provider, model).then(info => ({
      ...info,
      ...(this.contextWindow === undefined ? {} : { context: { contextWindow: this.contextWindow } }),
    }))
  }
}

/** 挂载好的真实 agent 栈。 */
export interface Harness {
  ctx: Context
  adapter: WindowAdapter
  /** 建一个使用假模型的 agent。 */
  agent(id: string): Promise<Agent>
  /** 给 agent 发一条用户输入并等它空闲。 */
  say(agent: Agent, text: string): Promise<void>
}

/** 挂载选项。 */
export interface MountOptions {
  /** 插件配置。 */
  config?: Config
  /** 路由声明的窗口；`undefined` 表示不声明。 */
  contextWindow?: number
  /** compaction-basic 的配置。 */
  compaction?: BasicCompactionConfig
  persistence?: boolean
  /** 装配 ACC 之前执行的额外挂载。 */
  before?: (ctx: Context) => Promise<void>
  /** 自定义 `$DSH_HOME`；省略时为每次挂载创建独立临时目录并隔离宿主 `~/.dsh`。 */
  dshHome?: string
  /** 预写入 `cache/active-compression/pricing.ccsa.json` 的定价表；省略时写入最小合法空表避免联网。 */
  pricingFeed?: Record<string, unknown>
}

const mountedContexts: Context[] = []
const mountedTempDirs: string[] = []

afterEach(async () => {
  const contexts = mountedContexts.splice(0)
  for (const ctx of contexts) {
    try {
      await ctx.fiber.dispose()
    } catch {
      // 单条释放失败不阻断后续上下文与临时目录清理。
    }
  }
  const dirs = mountedTempDirs.splice(0)
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // 单目录清理失败不阻断其余目录清理。
    }
  }
})

/**
 * 挂载真实 agent 栈：关闭自动压缩的 compaction-basic、ACC 插件与一个假 adapter。
 * @param script - 假模型的响应脚本。
 * @param options - 挂载选项。
 * @returns 可驱动 agent 的夹具。
 */
export async function mountAcc(script: Script, options: MountOptions = {}): Promise<Harness> {
  const tempDir = options.dshHome === undefined
    ? await mkdtemp(join(tmpdir(), 'acc-test-dsh-'))
    : undefined
  if (tempDir !== undefined) mountedTempDirs.push(tempDir)
  const home = options.dshHome ?? tempDir!
  const feed = options.pricingFeed ?? (tempDir !== undefined
    ? { version: 1, updatedAt: Date.now(), currency: 'RMB', usdExchangeRate: 7, models: [] }
    : undefined)
  if (feed !== undefined) {
    const cacheDir = join(home, 'cache', 'active-compression')
    await mkdir(cacheDir, { recursive: true })
    await writeFile(join(cacheDir, 'pricing.ccsa.json'), JSON.stringify(feed))
  }

  const ctx = new Context()
  mountedContexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  if (options.persistence) await ctx.plugin(JsonlPersistence, { root: join(home, 'sessions') })
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(TokenMeter)
  const adapter = new WindowAdapter(script, options.contextWindow)
  ctx.llm.registerAdapter([PROVIDER], adapter)
  await ctx.plugin(BasicCompactionEngine, { auto: false, ...options.compaction })
  if (options.before !== undefined) await options.before(ctx)
  await ctx.plugin(acc, Object.assign({}, SMALL_LINES, options.config, { pricingDshHome: home }))
  return {
    ctx,
    adapter,
    agent: id => createTestAgent(ctx, brandString<SessionId>(id), ROUTE),
    say: async (agent, text) => {
      agent.followup(userMessage(text))
      await agent.whenIdle()
    },
  }
}

/** 取工具结果里写给模型的文本。 */
export function resultText(result: { content: readonly { type: string; text?: string }[] }): string {
  return result.content.map(block => block.text ?? '').join('\n')
}

/** 多轮大消息的正文：每条约 `tokens` 个 token。 */
export function bulk(prefix: string, tokens: number): string {
  return `${prefix}${'x'.repeat(tokens * 4 - prefix.length)}`
}
