/**
 * 锚点账本：完整请求总量的判定值。
 *
 * `total = anchor.promptTokens + (local − anchor.local)`。`local` 是下一次请求真正发送内容的
 * 启发式价：投影后的派生消息加工具 schema。system 提示词是 surface 节点，已含在派生消息
 * 里，不另加。锚点在带 usage 的 assistant 消息落库时采样——此刻的派生消息恰好是该请求的
 * 输入加这条回复，减去回复自身即得请求侧的本地价。pre-step 时本轮输入尚未落 surface，
 * 不能作为采样点。
 *
 * @module
 */

import type { Message } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { estimateContent, estimateMessage, estimateToolsTokens } from '@deepseek-ai/dsh-token-meter/estimate'
import type { AccPricing } from './blocks.ts'

/** 派生历史共享同一个冻结消息对象，未变消息的价可以按引用复用。 */
const messagePrice = new WeakMap<Message, number>()

/** ACC 使用的固定启发式计价。 */
export const pricing: AccPricing = {
  message(message, content) {
    if (content !== undefined) return estimateContent(content)
    let price = messagePrice.get(message)
    if (price === undefined) {
      price = estimateMessage(message)
      messagePrice.set(message, price)
    }
    return price
  },
  text: text => estimateContent([{ type: 'text', text }]),
}

/** 一次 provider 实报与同一时刻本地计价的配对。 */
export interface AccAnchor {
  /** provider 实报的 prompt token：未缓存输入、缓存读与缓存写三项之和，不含输出。 */
  promptTokens: number
  /** 采样时刻请求侧内容的本地价。 */
  local: number
  /** 采样请求的路由；判定时的模型与它不同则锚点作废。 */
  provider: string
  model: string
  /** 采样事件的 seq。 */
  seq: number
}

/** 一次判定对应的模型路由；会话尚无 assistant 消息时为 `undefined`。 */
export type ModelRoute = { readonly provider: string; readonly model: string } | undefined

/**
 * 当前派生消息加工具 schema 的启发式价。
 * @param session - 目标会话。
 * @returns 本地价。
 */
export function localTokens(session: Session): number {
  let total = estimateToolsTokens(session.requestHeader())
  for (const message of session.deriveMessages()) total += pricing.message(message)
  return total
}

/**
 * 为一条刚落库的 assistant 消息采样锚点。
 * @param event - 已进入日志的 `assistant/message` 事件。
 * @param session - 该事件所属的会话。
 * @returns 锚点；adapter 没有报告用量时为 `null`。
 */
export function anchorOf(event: SessionEvent<'assistant/message'>, session: Session): AccAnchor | null {
  const usage = event.data.usage
  if (usage === undefined) return null
  const message = event.data.message
  return {
    promptTokens: usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0),
    local: localTokens(session) - (message.content.length === 0 ? 0 : estimateMessage(message)),
    provider: message.source.provider,
    model: message.source.model,
    seq: event.seq,
  }
}

/**
 * 完整请求总量的判定值。锚点缺失、其事件已不在日志里、当前模型与采样请求不同，
 * 或外推值落到 0 以下时，退回本地估算。
 * @param session - 被测量的会话。
 * @param anchor - 最近一次有效锚点。
 * @param selection - 本次判定对应的模型路由；未知时传 `undefined`，锚点随之失效。
 * @returns 判定用的 token 总量。
 */
export function totalTokens(
  session: Session,
  anchor: AccAnchor | null,
  selection: ModelRoute,
): number {
  const local = localTokens(session)
  if (anchor === null || selection === undefined || anchor.seq >= session.seq
    || anchor.provider !== selection.provider || anchor.model !== selection.model) return local
  const extrapolated = anchor.promptTokens + (local - anchor.local)
  // 压缩后本地价大幅缩水，外推值落到 0 以下说明锚点已不可用：退回本地估算，不能当成没有上下文。
  return extrapolated > 0 ? extrapolated : local
}

/**
 * 本次判定对应的上下文窗口。`request/context` 只反映最近一次已发出请求的路由；换模型后的
 * 首个 pre-step 读到的仍是旧模型的窗口，此时按窗口未知处理。
 * @param session - 被测量的会话。
 * @param selection - 本次判定对应的模型路由；未知时传 `undefined`，窗口按未知处理。
 * @returns 窗口 token 数；未知时为 `undefined`。
 */
export function contextWindowOf(
  session: Session,
  selection: ModelRoute,
): number | undefined {
  const context = session.requestContext()
  if (selection === undefined || context?.provider !== selection.provider || context.model !== selection.model) return undefined
  return context.contextWindow
}

/**
 * 最近一条 assistant 消息的路由，即正在执行的这一步实际使用的模型。
 * @param session - 被测量的会话。
 * @returns provider 与 model；尚无 assistant 消息时为 `undefined`。
 */
export function currentRoute(session: Session): { readonly provider: string; readonly model: string } | undefined {
  const last = session.deriveMessages().findLast(message => message.role === 'assistant')
  return last?.role === 'assistant' ? { provider: last.source.provider, model: last.source.model } : undefined
}
