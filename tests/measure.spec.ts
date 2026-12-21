import { describe, expect, it } from 'vitest'
import { createAssistantMessage, createDeveloperMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { estimateContent, estimateMessage, estimateToolsTokens } from '@deepseek-ai/dsh-token-meter/estimate'
import { countTokens } from 'acc-tokenizer'
import { anchorOf, contextWindowOf, createPricing, currentRoute, localTokens, pricing, totalTokens, type AccAnchor } from '../src/measure.ts'
import { ROUTE, createSession, userMessage, writeRoute, writeSystem, writeTurn } from './support.ts'

function anchor(rest: Partial<AccAnchor> = {}): AccAnchor {
  return { promptTokens: 1_000, local: 800, provider: 'acc-test', model: 'acc-mock', seq: 2, ...rest }
}

/** 取夹具里最后一条 assistant 事件。 */
function lastAssistant(session: Session): SessionEvent<'assistant/message'> {
  const event = session.snapshotEvents().findLast(entry => entry.type === 'assistant/message')
  if (event === undefined) throw new Error('fixture: no assistant event')
  return event
}

function withTools(session: Session): void {
  session.append('request/header', {
    header: {
      config: ROUTE,
      tools: [{ name: 'read', description: 'Read a file.', parameters: { type: 'object' } }],
    },
    reason: 'initial',
  })
}

describe('localTokens', () => {
  it('prices the derived messages once and adds the tool schemas', () => {
    const session = createSession('local')
    writeSystem(session, 'sys')
    writeTurn(session, 1, { prompt: 'hello', text: 'hi there' })
    const messages = session.deriveMessages().reduce((sum, message) => sum + estimateMessage(message), 0)
    expect(localTokens(session)).toBe(messages)
    withTools(session)
    expect(localTokens(session)).toBe(messages + estimateToolsTokens(session.requestHeader()))
  })
})

describe('pricing', () => {
  it('prices whole messages, selected blocks, and bare text with the shared heuristic', () => {
    const session = createSession('pricing')
    writeTurn(session, 1, { prompt: 'hello', reasoning: 'think', text: 'hi there' })
    const assistant = session.deriveMessages().find(message => message.role === 'assistant')
    if (assistant === undefined) throw new Error('fixture: no assistant message')
    expect(pricing.message(assistant)).toBe(estimateMessage(assistant))
    expect(pricing.message(assistant, assistant.content.slice(0, 1))).toBe(estimateContent(assistant.content.slice(0, 1)))
    expect(pricing.text('plain text')).toBe(estimateContent([{ type: 'text', text: 'plain text' }]))
    expect(pricing.text('')).toBe(4)
  })
})

describe('anchorOf', () => {
  it('pairs the reported prompt tokens with the request-side local price', () => {
    const session = createSession('anchor')
    writeSystem(session, 'sys')
    writeTurn(session, 1, { prompt: 'hello', text: 'hi there' })
    const event = lastAssistant(session)
    // 夹具默认 usage 只带输入；这里换成带缓存读写两桶的实报。
    const reported: SessionEvent<'assistant/message'> = {
      ...event,
      data: { ...event.data, usage: { inputTokens: 900, outputTokens: 4, cacheReadTokens: 70, cacheWriteTokens: 30 } },
    }
    expect(anchorOf(reported, session)).toEqual({
      promptTokens: 1_000,
      local: localTokens(session) - estimateMessage(reported.data.message),
      seq: event.seq,
      provider: 'acc-test',
      model: 'acc-mock',
    })
  })

  it('returns null without usage and skips the reply itself when it is empty', () => {
    const empty = (id: string, usage?: { inputTokens: number; outputTokens: number }): Session => {
      const session = createSession(id)
      session.append('turn/start', { turn: 1 })
      session.append('step/start', { turn: 1, step: 1 })
      session.append('assistant/message', {
        turn: 1,
        step: 1,
        stream: [],
        ...(usage === undefined ? {} : { usage }),
        message: createAssistantMessage({ content: [], source: ROUTE }),
      }, { surfaceOp: 'append' })
      return session
    }
    expect(anchorOf(lastAssistant(empty('no-usage')), empty('no-usage'))).toBeNull()
    const used = empty('empty-used', { inputTokens: 5, outputTokens: 0 })
    expect(anchorOf(lastAssistant(used), used)).toMatchObject({ promptTokens: 5, local: localTokens(used) })
  })
})

describe('totalTokens', () => {
  it('extrapolates from a valid anchor and falls back to the local price otherwise', () => {
    const session = createSession('total')
    writeTurn(session, 1, { prompt: 'hello', text: 'hi there' })
    const local = localTokens(session)
    expect(totalTokens(session, null, ROUTE)).toBe(local)
    expect(totalTokens(session, anchor(), ROUTE)).toBe(1_000 + local - 800)
    expect(totalTokens(session, anchor({ provider: 'other' }), ROUTE)).toBe(local)
    expect(totalTokens(session, anchor({ model: 'other' }), ROUTE)).toBe(local)
    expect(totalTokens(session, anchor(), undefined)).toBe(local)
    // 锚点事件已不在日志里，按分支被替换处理。
    expect(totalTokens(session, anchor({ seq: session.seq }), ROUTE)).toBe(local)
    expect(totalTokens(session, anchor({ seq: session.seq - 1 }), ROUTE)).toBe(1_000 + local - 800)
    // 外推值落到 0 以下说明锚点已不可用（压缩后常见）：退回本地估算，不能当成 0 token。
    expect(totalTokens(session, anchor({ promptTokens: 1, local: 1_000_000 }), ROUTE)).toBe(local)
  })
})

describe('contextWindowOf', () => {
  it('returns the window only when the last request used the same route', () => {
    const session = createSession('window')
    writeTurn(session, 1, { prompt: 'hello', text: 'hi there' })
    expect(contextWindowOf(session, ROUTE)).toBeUndefined()
    expect(contextWindowOf(session, undefined)).toBeUndefined()
    writeRoute(session, 8_000)
    expect(contextWindowOf(session, ROUTE)).toBe(8_000)
    expect(contextWindowOf(session, { provider: 'other', model: 'acc-mock' })).toBeUndefined()
    expect(contextWindowOf(session, { provider: 'acc-test', model: 'other' })).toBeUndefined()
    expect(contextWindowOf(session, undefined)).toBeUndefined()
    const bare = createSession('windowless')
    writeRoute(bare)
    expect(contextWindowOf(bare, ROUTE)).toBeUndefined()
  })
})

describe('currentRoute', () => {
  it('reads the route of the latest assistant message', () => {
    const session = createSession('route')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'hello' })
    expect(currentRoute(session)).toBeUndefined()
    session.append('user/message', userMessage('again'), { surfaceOp: 'append' })
    const reply = session.append('assistant/message', {
      turn: 1,
      step: 1,
      stream: [],
      message: createAssistantMessage({ content: [{ type: 'text', text: 'hi' }], source: { provider: 'other', model: 'model-b' } }),
    }, { surfaceOp: 'append' })
    expect(currentRoute(session)).toEqual({ provider: 'other', model: 'model-b' })
    session.append('developer/message', {
      turn: 1,
      step: 1,
      message: createDeveloperMessage({ content: [], source: { kind: 'acc-void' } }),
    }, { surfaceOp: { op: 'replace', startSeq: reply.seq, endSeq: reply.seq }, sourceEventSeqs: [reply.seq] })
    expect(currentRoute(session)).toBeUndefined()
  })
})

describe('createPricing with acc-tokenizer', () => {
  it('uses model-specific tokenizers and isolates caches across families', () => {
    const sample = '主动上下文压缩需要在切换模型时按模型族分桶缓存，避免复用旧词表估算结果。'
    const session = createSession('multi-model')
    writeTurn(session, 1, { prompt: sample, text: sample })

    const fallbackLocal = localTokens(session, pricing)
    const gptPricing = createPricing('openai/gpt-4o')
    const deepseekPricing = createPricing('deepseek-v4')
    const minimaxPricing = createPricing('minimax/MiniMax-M2.5')

    expect(gptPricing.text(sample)).toBe(countTokens('openai/gpt-4o', sample) + 4)
    expect(deepseekPricing.text(sample)).toBe(countTokens('deepseek-v4', sample) + 4)
    expect(minimaxPricing.text(sample)).toBe(countTokens('minimax/MiniMax-M2.5', sample) + 4)
    expect(localTokens(session, gptPricing)).not.toBe(fallbackLocal)
    expect(localTokens(session, pricing)).toBe(fallbackLocal)
    expect(createPricing('local/custom-llama')).toBe(pricing)
  })
})
