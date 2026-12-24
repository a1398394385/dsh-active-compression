import { describe, expect, it } from 'vitest'
import { toolPairingBalancedAfter, toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createAssistantMessage, createToolResultMessage, createUserMessage, type ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import {
  ARCHIVE_MIN_CHARS,
  extractArchiveBrief,
  formatArchiveIndexLine,
  renderArchiveSection,
} from '../src/archive.ts'
import type { AccView } from '../src/blocks.ts'
import { pricing } from '../src/measure.ts'
import { ACC_COMPRESS_RECORD_TYPE, type AccBlockPart } from '../src/projection.ts'
import { CHECKPOINT_PREAMBLE, STUB_RESULT_TEXT, blockId, planWrites, type AccWritePlan } from '../src/surface-writes.ts'
import { ROUTE, createSession, foldOf, must, userMessage, viewOf, writeSystem, writeTurn } from './support.ts'

function commit(session: Session, result: AccWritePlan): void {
  appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, result.data)
  session.append(result.inputs)
}

interface PlanOptions {
  method?: 'normal' | 'strong'
  forced?: boolean
  body?: string
  tokensBefore?: number
  archiveEnabled?: boolean
}

function plan(session: Session, ids: readonly string[], options: PlanOptions = {}): AccWritePlan {
  const fold = foldOf(session)
  const view = viewOf(session)
  return planWrites(
    view,
    fold,
    view.blocks,
    new Set(ids),
    options.method ?? 'normal',
    options.forced ?? false,
    options.body ?? 'the summary',
    { turn: fold.turn, step: fold.step },
    options.tokensBefore ?? 5_000,
    pricing,
    'independent',
    options.archiveEnabled ?? false,
  )
}

/** 会话里指定部分的全部块标识，按 surface 顺序。 */
function ids(session: Session, part?: AccBlockPart): string[] {
  return viewOf(session).blocks
    .filter(block => part === undefined || block.ref.part === part)
    .map(block => blockId(block.ref.seq, block.ref.part))
}

function summaryText(depth: number, method: string, blocks: number, tokens: number, body = 'the summary'): string {
  return `<acc-summary depth="${depth}" method="${method}" blocks="${blocks}" tokens="${tokens}">\n${CHECKPOINT_PREAMBLE}\n${body}\n</acc-summary>`
}

/** 模型可见的消息轮廓：角色加内容块类型。 */
function outline(session: Session): string[] {
  return session.deriveMessages().map(message => `${message.role}:${message.content.map(block => block.type).join('+')}`)
}

function summarySource(session: Session): UserMessage['source'] {
  const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
  if (summary === undefined) throw new Error('fixture: no summary')
  return summary.source
}

function three(): Session {
  const session = createSession('three')
  writeSystem(session)
  writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
  writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
  writeTurn(session, 3, { prompt: 'three', text: 'reply three' })
  return session
}

describe('blockId', () => {
  it('names reasoning and text by suffix and everything else by its node', () => {
    expect(blockId(SessionSeq(7), 'reasoning')).toBe('7#r')
    expect(blockId(SessionSeq(7), 'text')).toBe('7#t')
    expect(blockId(SessionSeq(7), 'user')).toBe('7')
    expect(blockId(SessionSeq(7), 'tool')).toBe('7')
  })
})

describe('planWrites', () => {
  it('places the summary on the first removed node and voids the other removed nodes', () => {
    const session = three()
    // 事件 seq：system 0；turn 1 的输入 2、回复 4；turn 3 的输入 14。
    const result = plan(session, ['2', '4#t', '14'])
    expect(result.data).toMatchObject({
      hostSeq: 2,
      voidedRanges: [{ startSeq: 4, endSeq: 4 }, { startSeq: 14, endSeq: 14 }],
      rewrites: [],
      compressedBlockIds: ['2', '4#t', '14'],
      keepSeqs: [8, 10, 16],
      method: 'normal',
      forced: false,
      degradedAppend: false,
      depth: 1,
      tokensBefore: 5_000,
      tokensAfter: Math.max(0, 5_000 - result.compressedTokens + result.data.summaryTokens),
      supersedes: [],
    })
    expect(result.compressed.map(block => block.ref.part)).toEqual(['user', 'text', 'user'])
    expect(result.inputs.map(input => input[0])).toEqual(['user/message', 'developer/message', 'developer/message'])
    commit(session, result)
    expect(outline(session)).toEqual(['system:text', 'user:text', 'user:text', 'assistant:text', 'assistant:text'])
    expect(session.deriveMessages()[1]?.content).toEqual([{ type: 'text', text: summaryText(1, 'normal', 3, result.compressedTokens) }])
    expect(summarySource(session)).toEqual({ kind: 'acc-summary', depth: 1, method: 'normal' })
    expect(session.surface.nodes).toEqual([0, 20, 21, 8, 10, 22, 16])
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
  })

  it('spells out every replacement intent', () => {
    const session = three()
    const result = plan(session, ['2', '4#t', '14'])
    expect(result.inputs.map(input => input[2])).toEqual([
      { surfaceOp: { op: 'replace', startSeq: 2, endSeq: 2 }, sourceEventSeqs: [2] },
      { surfaceOp: { op: 'replace', startSeq: 4, endSeq: 4 }, sourceEventSeqs: [4] },
      { surfaceOp: { op: 'replace', startSeq: 14, endSeq: 14 }, sourceEventSeqs: [14] },
    ])
  })

  it('keeps a caller whose other blocks stay and replaces the folded result with a stub', () => {
    const session = createSession('partial')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', reasoning: 'think', text: 'say', tools: [['read', 'a'], ['write', 'b']] })
    // 事件 seq：输入 2、回复 4、第一个结果 6、第二个结果 8；批次的三个事件是 11、12、13。
    const result = plan(session, ['4#r', '8'])
    expect(result.data).toMatchObject({
      hostSeq: null,
      voidedRanges: [],
      stubbedResults: [8],
      degradedAppend: true,
      rewrites: [{ seq: 4, dropReasoning: true, dropText: false }],
      compressedBlockIds: ['4#r', '8'],
      keepSeqs: [2, 4, 6],
    })
    commit(session, result)
    // 调用留着，结果换成占位：调用与结果仍然成对，第一个工具对原样保留。
    expect(outline(session)).toEqual([
      'system:text',
      'user:text',
      'assistant:text+tool-call+tool-call',
      'tool:text',
      'tool:text',
      'user:text',
    ])
    expect(session.deriveMessages().at(-2)?.content).toEqual([{ type: 'text', text: STUB_RESULT_TEXT }])
    expect(session.deriveMessages().at(-1)?.content).toEqual([{ type: 'text', text: summaryText(1, 'normal', 2, result.compressedTokens) }])
    expect(session.surface.nodes).toEqual([0, 2, 4, 6, 13, 12])
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
    // 残桩不再是候选。
    expect(viewOf(session).candidates.map(block => block.ref.seq)).not.toContain(13)
  })

  it('leaves a stub beside the call when a tool pair folds alone', () => {
    const session = createSession('pair')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'a']] })
    const result = plan(session, ['6'])
    expect(result.data).toMatchObject({
      hostSeq: null,
      voidedRanges: [],
      stubbedResults: [6],
      degradedAppend: true,
      rewrites: [],
    })
    expect(result.data.compressedBlockIds).toEqual(['6'])
    commit(session, result)
    expect(outline(session)).toEqual(['system:text', 'user:text', 'assistant:text+tool-call', 'tool:text', 'user:text'])
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedBefore(session, tail)).toBe(true)
  })

  it('removes a caller together with its tool pairs and keeps the surface pairing balanced', () => {
    const session = createSession('pair-gone')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'a']] })
    // 事件 seq：输入 2、回复 4、结果 6。
    const result = plan(session, ['4#t', '6'])
    expect(result.data).toMatchObject({
      hostSeq: 4,
      voidedRanges: [{ startSeq: 6, endSeq: 6 }],
      stubbedResults: [],
      rewrites: [],
      degradedAppend: false,
    })
    commit(session, result)
    expect(outline(session)).toEqual(['system:text', 'user:text', 'user:text'])
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    // surface 的配对账本只看事件：调用与结果一起离开，尾部仍然平衡。
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
    expect(toolPairingBalancedBefore(session, tail)).toBe(true)
  })

  it('carries the recorded failure and metadata of a stubbed result back unchanged', () => {
    const cases = [
      { error: { name: 'ToolError', code: 'E_READ', reason: 'missing' }, meta: { attempt: 1 } },
      { error: { name: 'ToolError', code: 'E_READ' } },
    ]
    for (const [index, extra] of cases.entries()) {
      const session = createSession(`failure-${index}`)
      writeSystem(session)
      session.append('turn/start', { turn: 1 })
      session.append('user/message', userMessage('one'), { surfaceOp: 'append' })
      session.append('step/start', { turn: 1, step: 1 })
      const callId = brandString<ToolCallId>(`call-1-${index}`)
      session.append('assistant/message', {
        turn: 1,
        step: 1,
        stream: [],
        message: createAssistantMessage({
          content: [{ type: 'text', text: 'say' }, { type: 'tool-call', id: callId, name: 'read', arguments: '{}' }],
          source: ROUTE,
        }),
      }, { surfaceOp: 'append' })
      session.append('tool/call', { turn: 1, step: 1, callId, name: 'read', arguments: '{}' })
      // 事件 seq：结果 6。
      session.append('tool/result', {
        turn: 1,
        step: 1,
        message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'boom' }], isError: true }),
        ...extra,
      }, { surfaceOp: 'append' })
      const result = plan(session, ['6'])
      const stub = result.inputs.at(-1)
      if (stub?.[0] !== 'tool/result') throw new Error('fixture: the stub write is missing')
      expect(stub[1]).toMatchObject({ turn: 1, step: 1, ...extra })
      commit(session, result)
      expect(session.deriveMessages().find(message => message.role === 'tool')).toMatchObject({
        toolCallId: callId,
        isError: true,
        content: [{ type: 'text', text: STUB_RESULT_TEXT }],
      })
    }
  })

  it('appends the summary when no node leaves whole', () => {
    const session = createSession('append')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', reasoning: 'think', text: 'say', tools: [['read', 'a']] })
    const result = plan(session, ['4#r'], { tokensBefore: 0 })
    expect(result.data).toMatchObject({
      hostSeq: null,
      voidedRanges: [],
      degradedAppend: true,
      tokensAfter: result.data.summaryTokens - result.compressedTokens,
    })
    expect(result.inputs).toHaveLength(1)
    expect(result.inputs[0]?.[2]).toEqual({ surfaceOp: 'append' })
    commit(session, result)
    expect(outline(session).slice(-2)).toEqual(['tool:text', 'user:text'])
    expect(session.surface.nodes.at(-1)).toBe(10)
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
  })

  it('marks a forced compression on the decision and the summary source', () => {
    const session = three()
    const result = plan(session, ['2', '4#t'], { forced: true })
    expect(result.data).toMatchObject({ forced: true, method: 'normal', hostSeq: 2 })
    commit(session, result)
    expect(summarySource(session)).toEqual({ kind: 'acc-summary', depth: 1, method: 'normal', forced: true })
  })

  it('absorbs neighbouring empty nodes into one void range and never touches the system node', () => {
    const session = createSession('absorb')
    writeSystem(session)
    const first = writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    const empty = session.append('assistant/message', {
      turn: 1,
      step: 1,
      stream: [],
      message: createAssistantMessage({ content: [], source: ROUTE }),
    }, { surfaceOp: 'append' }).seq
    const second = writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const result = plan(session, ids(session))
    expect(result.data.hostSeq).toBe(must(first.user))
    expect(result.data.voidedRanges).toEqual([{ startSeq: must(first.assistant), endSeq: must(second.assistant) }])
    expect(result.inputs[1]?.[2]).toEqual({
      surfaceOp: { op: 'replace', startSeq: must(first.assistant), endSeq: must(second.assistant) },
      sourceEventSeqs: [must(first.assistant), empty, must(second.user), must(second.assistant)],
    })
    commit(session, result)
    expect(outline(session)).toEqual(['system:text', 'user:text'])
    expect(session.surface.nodes).toEqual([0, 15, 16])
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
  })

  it('folds the frozen prefix and the older summary into one strong summary', () => {
    const session = createSession('strong')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'keep me', text: 'reply one' })
    session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'hint' }], source: { kind: 'acc-hint' } }), { surfaceOp: 'append' })
    writeTurn(session, 2, { prompt: 'fold me', text: 'reply two' })
    // 第一次常规压缩：摘要 15 落在 turn 2 的输入上，它之前的输入、回复与提示成为冻结区。
    commit(session, plan(session, ['9', '11#t']))
    writeTurn(session, 3, { prompt: 'three', text: 'reply three' })
    const beforeView = viewOf(session)
    const result = plan(session, ['18', '20#t'], { method: 'strong' })
    expect(result.supersededTokens).toBe(beforeView.zoneTokens)
    expect(result.supersededTokens).toBeGreaterThan(0)
    expect(result.data).toMatchObject({
      method: 'strong',
      hostSeq: 2,
      voidedRanges: [{ startSeq: 4, endSeq: 20 }],
      supersedes: [15],
      depth: 2,
      degradedAppend: false,
      compressedBlockIds: ['2', '4#t', '18', '20#t'],
      tokensAfter: Math.max(0, 5_000 - result.compressedTokens - result.supersededTokens + result.data.summaryTokens),
    })
    commit(session, result)
    expect(outline(session)).toEqual(['system:text', 'user:text'])
    expect(session.deriveMessages()[1]?.content).toEqual([{
      type: 'text',
      text: summaryText(2, 'strong', 4, result.compressedTokens),
    }])
    expect(summarySource(session)).toEqual({ kind: 'acc-summary', depth: 2, method: 'strong' })
    expect(session.surface.nodes).toEqual([0, 24, 25])
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
  })

  it('leaves a caller whose call has no result node in place (pending result)', () => {
    const session = createSession('orphan-call')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'a']] })
    // 源视图里的另一种配对缺口：结果节点已不在 surface 上，调用却还在。
    // 结果缺位也可能是调用正在执行、结果尚未落盘，所以不能当成“结果已经离开”。
    const view = viewOf(session)
    const resultSeq = must(view.entries.find(entry => entry.message.role === 'tool')?.node.seq)
    const orphaned: AccView = {
      ...view,
      entries: view.entries.filter(entry => entry.message.role !== 'tool'),
      blocks: view.blocks.filter(block => block.ref.part !== 'tool'),
    }
    const whole = foldOf(session)
    const result = planWrites(
      orphaned,
      { ...whole, nodes: whole.nodes.filter(node => node.seq !== resultSeq) },
      orphaned.blocks,
      new Set(['4#t']),
      'normal',
      false,
      'body',
      { turn: 1, step: 1 },
      0,
      pricing,
    )
    expect(result.data).toMatchObject({
      hostSeq: null,
      voidedRanges: [],
      stubbedResults: [],
      rewrites: [{ seq: 4, dropReasoning: false, dropText: true }],
      degradedAppend: true,
    })
  })

  it('voids an orphaned result without rewriting a caller', () => {
    const session = createSession('orphan')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'a']] })
    // 源视图里的配对缺口：调用已不在 assistant 消息上，结果却还在。
    const view = viewOf(session)
    const orphaned: AccView = {
      ...view,
      entries: view.entries.map(entry => entry.message.role !== 'assistant' ? entry : {
        ...entry,
        message: { ...entry.message, content: entry.message.content.filter(block => block.type !== 'tool-call') },
      }),
    }
    const result = planWrites(orphaned, foldOf(session), view.blocks, new Set(['6']), 'normal', false, 'body', { turn: 1, step: 1 }, 0, pricing)
    expect(result.data).toMatchObject({ hostSeq: 6, voidedRanges: [], rewrites: [], degradedAppend: false })
    expect(result.data.compressedBlockIds).toEqual(['6'])
  })

  it('keeps a kept read result in a mixed ACC batch', () => {
    const session = createSession('acc-mixed-keep')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say one', tools: [['context_status', 'dashboard'], ['read', 'kept result']] })
    const view = viewOf(session)
    const read = view.blocks.find(block => block.ref.part === 'tool' && block.intent.startsWith('read:'))
    if (read === undefined) throw new Error('fixture: no read block')
    const compressed = view.blocks
      .filter(block => block !== read && !block.intent.startsWith('context_status:'))
      .map(block => blockId(block.ref.seq, block.ref.part))
    commit(session, plan(session, compressed))
    const derived = session.deriveMessages()
    // read 结果被 keep 后，同一个混合消息里的 ACC 调用与结果也不能被单独清走。
    expect(derived.some(message => message.role === 'tool' && message.toolCallId === 'call-1-1')).toBe(true)
    expect(derived.some(message => message.role === 'tool' && message.toolCallId === 'call-1-0')).toBe(true)
    expect(derived.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.id === 'call-1-0'))).toBe(true)
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
  })

  it('removes a mixed ACC batch only when its ordinary tool results are compressed too', () => {
    const session = createSession('acc-mixed-all')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say one', tools: [['context_status', 'dashboard'], ['read', 'gone result']] })
    const view = viewOf(session)
    const all = view.blocks
      .filter(block => !block.intent.startsWith('context_status:'))
      .map(block => blockId(block.ref.seq, block.ref.part))
    commit(session, plan(session, all))
    const derived = session.deriveMessages()
    expect(derived.some(message => message.role === 'tool')).toBe(false)
    expect(derived.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call'))).toBe(false)
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
  })

  it('removes an ACC-only caller together with its result on a successful compression', () => {
    const session = createSession('acc-cleanup')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', tools: [['context_status', 'dashboard']] })
    writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const target = viewOf(session).blocks.find(block => block.ref.part === 'user')
    if (target === undefined) throw new Error('fixture: no user block')
    commit(session, plan(session, [blockId(target.ref.seq, target.ref.part)]))
    const derived = session.deriveMessages()
    expect(derived.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.name === 'context_status'))).toBe(false)
    expect(derived.some(message => message.role === 'tool' && message.toolCallId === 'call-1-0')).toBe(false)
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
  })

  it('leaves ACC pairs in the frozen prefix untouched by a normal compression', () => {
    const session = createSession('acc-frozen')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say one', tools: [['context_status', 'dashboard']] })
    // 升级前的日志：旧摘要之前还留着 ACC 工具对。
    const oldSummary = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'older summary' }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }), { surfaceOp: 'append' }).seq
    writeTurn(session, 2, { prompt: 'two', text: 'reply two' })

    const config = { tailTurns: 0, tailTokens: 0, tailUserMessages: 0 }
    const view = viewOf(session, config)
    const target = view.candidates.find(block => block.ref.seq > oldSummary)
    if (target === undefined) throw new Error('fixture: no candidate after the old summary')
    const fold = foldOf(session)
    const result = planWrites(view, fold, view.blocks, new Set([blockId(target.ref.seq, target.ref.part)]), 'normal', false, 'body', { turn: fold.turn, step: fold.step }, 5_000, pricing)
    expect(result.data.hostSeq ?? 0).toBeGreaterThan(oldSummary)
    commit(session, result)
    const derived = session.deriveMessages()
    expect(derived.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.name === 'context_status'))).toBe(true)
    expect(derived.some(message => message.role === 'tool' && message.toolCallId === 'call-1-0')).toBe(true)
  })

  it('keeps a mixed ACC batch when an ordinary tool call has not landed its result yet', () => {
    const session = createSession('acc-mixed-pending')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say one', tools: [['context_status', 'dashboard'], ['read', 'later']] })
    const view = viewOf(session)
    const readResultSeq = must(view.entries.find(entry => entry.message.role === 'tool' && entry.message.toolCallId === 'call-1-1')?.node.seq)
    const pending: AccView = {
      ...view,
      entries: view.entries.filter(entry => entry.node.seq !== readResultSeq),
      blocks: view.blocks.filter(block => block.ref.seq !== readResultSeq),
    }
    const compressed = new Set(pending.blocks
      .filter(block => block.ref.part !== 'tool' || !block.intent.startsWith('read:'))
      .filter(block => !block.intent.startsWith('context_status:'))
      .map(block => blockId(block.ref.seq, block.ref.part)))
    const fold = foldOf(session)
    const result = planWrites(pending, fold, pending.blocks, compressed, 'normal', false, 'body', { turn: fold.turn, step: fold.step }, 5_000, pricing)
    commit(session, result)
    // 结果还没落盘的 read 调用还在：它的回执日后落盘时仍有调用方。
    expect(session.deriveMessages().some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.id === 'call-1-1'))).toBe(true)
    expect(session.deriveMessages().some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.id === 'call-1-0'))).toBe(true)
  })

  it('lets reasoning follow the ACC tool group in with-tools mode', () => {
    const session = createSession('acc-with-tools')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', reasoning: 'think', text: 'say', tools: [['context_status', 'dashboard']] })
    const view = viewOf(session, { thinkingMode: 'with-tools', tailTurns: 0, tailTokens: 0, tailUserMessages: 0 })
    expect(view.candidates.map(block => block.ref.part)).not.toContain('reasoning')
    const target = view.candidates.find(block => block.ref.part === 'text')
    if (target === undefined) throw new Error('fixture: no text candidate')
    const fold = foldOf(session)
    const result = planWrites(view, fold, view.blocks, new Set([blockId(target.ref.seq, target.ref.part)]), 'normal', false, 'body', { turn: fold.turn, step: fold.step }, 5_000, pricing, 'with-tools')
    commit(session, result)
    const derived = session.deriveMessages()
    expect(derived.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'reasoning'
        || (block.type === 'tool-call' && block.name === 'context_status')))).toBe(false)
    expect(derived.some(message => message.role === 'tool' && message.toolCallId === 'call-1-0')).toBe(false)
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
  })

  it('keeps an in-flight compress_context call whose result has not landed yet', () => {
    const session = createSession('acc-inflight')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say one', tools: [['context_status', 'dashboard']] })
    session.append('turn/start', { turn: 2 })
    session.append('step/start', { turn: 2, step: 1 })
    const callId = brandString<ToolCallId>('call-2-0')
    const args = JSON.stringify({ keep: [], summary: 'folded' })
    session.append('assistant/message', {
      turn: 2,
      step: 1,
      stream: [],
      usage: { inputTokens: 10, outputTokens: 4 },
      message: createAssistantMessage({ content: [{ type: 'tool-call', id: callId, name: 'compress_context', arguments: args }], source: ROUTE }),
    }, { surfaceOp: 'append' })
    session.append('tool/call', { turn: 2, step: 1, callId, name: 'compress_context', arguments: args })
    const target = viewOf(session).blocks.find(block => block.ref.part === 'user')
    if (target === undefined) throw new Error('fixture: no user block')
    commit(session, plan(session, [blockId(target.ref.seq, target.ref.part)]))
    // 结果在压缩之后才落盘。
    session.append('tool/result', {
      turn: 2,
      step: 1,
      message: createToolResultMessage({ callId, content: [{ type: 'text', text: '{"ok":true}' }], isError: false }),
    }, { surfaceOp: 'append' })
    const tail = session.surface.nodes.at(-1)
    if (tail === undefined) throw new Error('fixture: empty surface')
    expect(toolPairingBalancedAfter(session, tail)).toBe(true)
    expect(session.deriveMessages().some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.id === callId))).toBe(true)
  })

  it('keeps prior archive visibility on strong compression and leaves normal compression unchanged', () => {
    const pad = 'z'.repeat(ARCHIVE_MIN_CHARS + 32)
    const session = createSession('strong-keepalive-writes')
    writeSystem(session)
    const t1 = writeTurn(session, 1, {
      tools: [
        ['bash', `old bash\n${pad}`, '{"command":"pnpm lint"}'],
        ['grep', `old grep\n${pad}`, '{"pattern":"needle"}'],
      ],
    })
    writeTurn(session, 2, { prompt: 'turn 2', text: 'reply 2' })
    const t1Targets = t1.results.map(seq => blockId(seq, 'tool'))
    commit(session, plan(session, t1Targets, { archiveEnabled: true }))
    expect(foldOf(session).archivedSeqs).toHaveLength(2)

    const t3 = writeTurn(session, 3, {
      tools: [
        ['read', `new read\n${pad}`, '{"path":"src/a.ts"}'],
        ['bash', `new bash\n${pad}`, '{"command":"pnpm check"}'],
      ],
    })
    writeTurn(session, 4, { prompt: 'turn 4', text: 'reply 4' })
    const t3ReadOnly = [blockId(t3.results[0]!, 'tool')]
    const t3Both = t3.results.map(seq => blockId(seq, 'tool'))

    // 普通压缩不带历史保活提示，也不在只有 read 归档时渲染 <acc-archives>。
    const normalRead = plan(session, t3ReadOnly, { method: 'normal', archiveEnabled: true })
    const normalSummary = normalRead.inputs[0]?.[1]
    expect(JSON.stringify(normalSummary)).not.toContain('<acc-archives>')

    // 强压缩即使本轮只有 read（removedArchives 为空），也必须携带 total=3 的保活提示。
    const strongReadOnly = plan(session, t3ReadOnly, { method: 'strong', archiveEnabled: true })
    expect(strongReadOnly.data.archivedToolCount).toBe(1)
    const readOnlySummaryInput = strongReadOnly.inputs[0]
    const readOnlySummaryText = readOnlySummaryInput?.[0] === 'user/message'
      ? readOnlySummaryInput[1].content.map(b => b.type === 'text' ? b.text : '').join('')
      : ''
    expect(readOnlySummaryText).toContain(renderArchiveSection([], { priorCount: 2, totalCount: 3 }))

    // 强压缩同时存在 2 条历史归档与本轮 2 条新归档（1 read + 1 bash）时：
    // - archivedToolCount / archivedTombBytes 仅统计本轮新归档；
    // - <acc-archives> 包含 bash 索引行以及 (2 earlier, 4 total) 保活提示。
    const strongMixed = plan(session, t3Both, { method: 'strong', archiveEnabled: true })
    const bashOut = `new bash\n${pad}`
    const expectedLine = formatArchiveIndexLine({
      seq: t3.results[1]!,
      toolName: 'bash',
      intent: 'pnpm check',
      rawBytes: Buffer.byteLength(bashOut, 'utf8'),
      brief: extractArchiveBrief(bashOut),
    })
    expect(strongMixed.data.archivedToolCount).toBe(2)
    expect(strongMixed.data.archivedTombBytes).toBe(Buffer.byteLength(expectedLine, 'utf8'))
    const mixedSummaryInput = strongMixed.inputs[0]
    const mixedText = mixedSummaryInput?.[0] === 'user/message'
      ? mixedSummaryInput[1].content.map(b => b.type === 'text' ? b.text : '').join('')
      : ''
    expect(mixedText).toContain(expectedLine)
    expect(mixedText).toContain('2 earlier, 4 total')
    expect(mixedText).not.toContain(`seq=${t3.results[0]} read`)
  })

  it('pairs repeated toolCallIds by surface position so folding round 2 keeps round 1 intact', () => {
    const pad = 'x'.repeat(ARCHIVE_MIN_CHARS + 32)
    const session = createSession('surface-dup-callid')
    writeSystem(session)
    const t1 = writeTurn(session, 1, { prompt: 'turn 1', tools: [['bash', `first\n${pad}`, '{"command":"cmd-1"}', 'dup-id']] })
    const t2 = writeTurn(session, 2, { prompt: 'turn 2', tools: [['bash', `second\n${pad}`, '{"command":"cmd-2"}', 'dup-id']] })
    writeTurn(session, 3, { prompt: 'turn 3', text: 'tail' })

    const view = viewOf(session, { tailTurns: 1, tailTokens: 0, tailUserMessages: 0 })
    const fold = foldOf(session)
    const planSecond = planWrites(
      view,
      fold,
      view.blocks,
      new Set([blockId(must(t2.user), 'user'), blockId(must(t2.results[0]), 'tool')]),
      'normal',
      false,
      'folded turn 2 only',
      { turn: fold.turn, step: fold.step },
      4_000,
      pricing,
      'independent',
      true,
    )
    expect(planSecond.data.archivedSeqs).toEqual([must(t2.results[0])])
    expect(planSecond.data.stubbedResults).toEqual([])
    commit(session, planSecond)

    const nodes = session.surface.nodes
    expect(nodes.includes(must(t1.assistant))).toBe(true)
    expect(nodes.includes(must(t1.results[0]))).toBe(true)
    expect(nodes.includes(must(t2.assistant))).toBe(false)
    expect(nodes.includes(must(t2.results[0]))).toBe(false)
    expect(toolPairingBalancedAfter(session, nodes.at(-1)!)).toBe(true)
  })
})
