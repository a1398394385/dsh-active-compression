import { describe, expect, it } from 'vitest'
import { createAssistantMessage, createDeveloperMessage, createSystemMessage, createUserMessage, type DeveloperMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { ACC_COMPRESS_RECORD_TYPE, ACC_INGRESS_ARCHIVE_RECORD_TYPE, type AccCompressData } from '../src/projection.ts'
import { accFoldProjectionDefinition, type AccFoldState } from '../src/rebuild.ts'
import { createSession, foldOf, must, userMessage, writeSystem, writeTurn } from './support.ts'

const { apply, init } = accFoldProjectionDefinition

/** 一份合法的压缩声明数据，各用例按需覆盖字段。 */
function declaration(overrides: Partial<AccCompressData> = {}): AccCompressData {
  return {
    hostSeq: null,
    voidedRanges: [],
    stubbedResults: [],
    rewrites: [],
    compressedBlockIds: [],
    keepSeqs: [],
    method: 'normal',
    forced: false,
    degradedAppend: true,
    depth: 1,
    tokensBefore: 0,
    tokensAfter: 0,
    summaryTokens: 0,
    supersedes: [],
    ...overrides,
  }
}

function summaryMessage(text = 'summary'): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'acc-summary', depth: 1, method: 'normal' } })
}

function voidMessage(): DeveloperMessage {
  return createDeveloperMessage({ content: [], source: { kind: 'acc-void' } })
}

/** 把节点副本压成一行：角色首字母、seq、短号基址、短号位数，`e` 表示不派生消息。 */
function parts(state: AccFoldState): string[] {
  return state.nodes.map(node => `${node.role[0]}${node.seq}:${node.base}+${node.count}${node.empty ? 'e' : ''}`)
}

function fold(events: readonly SessionEvent[]): AccFoldState {
  return events.reduce((state, event) => apply(state, event), init())
}

describe('acc fold projection', () => {
  it('starts empty and assigns short-number slots in surface order', () => {
    expect(init()).toEqual({ next: 1, nodes: [], turn: 0, step: 0, expect: 0, broken: false, accCallIds: [], archivedSeqs: [], archivedEntries: [], ingressArchiveOrigSeqs: [] })
    const session = createSession('slots')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'hi', reasoning: 'think', text: 'answer', tools: [['read', 'ok']] })
    const state = foldOf(session)
    // seq 1、3、5 是 turn/start、step/start 与 tool/call，不进 surface。
    expect(parts(state)).toEqual(['s0:1+0', 'u2:1+1', 'a4:2+2', 't6:4+1'])
    expect(state).toMatchObject({ next: 5, turn: 1, step: 1 })
  })

  it('gives fixed nodes and empty messages no slot', () => {
    const session = createSession('fixed')
    session.append('user/message', summaryMessage(), { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'hint' }], source: { kind: 'acc-hint' } }), { surfaceOp: 'append' })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      stream: [],
      message: createAssistantMessage({ content: [], source: { provider: 'p', model: 'm' } }),
    }, { surfaceOp: 'append' })
    session.append('developer/message', { turn: 1, step: 1, message: voidMessage() }, { surfaceOp: 'append' })
    session.append('system/message', { turn: 1, step: 1, message: createSystemMessage('') }, { surfaceOp: 'append' })
    const state = foldOf(session)
    expect(parts(state)).toEqual(['u0:1+0', 'u1:1+0', 'a2:1+0e', 'd3:1+0e', 's4:1+0e'])
    expect(state.next).toBe(1)
  })

  it('tracks turn and step cursors and returns the same state for unrelated events', () => {
    let state = init()
    const feed = (event: SessionEvent): void => {
      state = apply(state, event)
    }
    feed({ type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 3 } })
    feed({ type: 'step/start', seq: SessionSeq(1), time: 0, data: { turn: 3, step: 2 } })
    expect(state).toMatchObject({ turn: 3, step: 2 })
    const settled = state
    feed({ type: 'turn/start', seq: SessionSeq(2), time: 0, data: { turn: 3 } })
    feed({ type: 'step/start', seq: SessionSeq(3), time: 0, data: { turn: 3, step: 2 } })
    feed({ type: 'step/end', seq: SessionSeq(4), time: 0, data: { turn: 3, step: 2 } })
    feed({ type: 'request/context', seq: SessionSeq(5), time: 0, data: { provider: 'p', model: 'm' } })
    expect(state).toBe(settled)
    feed({ type: ACC_COMPRESS_RECORD_TYPE, seq: SessionSeq(6), time: 0, ignorable: true, data: declaration() } as SessionEvent)
    expect(state).toMatchObject({ turn: 3, step: 2, expect: 1, broken: false })
  })

  it('folds a replace into the range start and keeps numbering monotonic', () => {
    const session = createSession('replace')
    writeSystem(session)
    const first = writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    const second = writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const host = must(first.user)
    const end = must(second.assistant)
    const sources = [host, must(first.assistant), must(second.user), end]
    session.append('user/message', summaryMessage(), {
      surfaceOp: { op: 'replace', startSeq: host, endSeq: end },
      sourceEventSeqs: sources,
    })
    const state = foldOf(session)
    // 没有声明的摘要节点把日志标成写坏，但节点副本仍如实镜像 surface。
    expect(parts(state)).toEqual(['s0:1+0', 'u13:7+0'])
    expect(state).toMatchObject({ next: 7, broken: true })
    // 同一份日志重新折叠得到同一组短号。
    const resumed = foldOf(createSession('replace', session.snapshotEvents(), session.header))
    expect(parts(resumed)).toEqual(['s0:1+0', 'u13:7+0'])
  })

  it('rejects a replace whose range is outside the folded nodes', () => {
    const session = createSession('bad-range')
    writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    const events = session.snapshotEvents()
    const reply = events.find(event => event.type === 'assistant/message')
    const prompt = events.find(event => event.type === 'user/message')
    if (reply?.type !== 'assistant/message' || prompt?.type !== 'user/message') throw new Error('fixture: missing messages')
    const stray = { ...reply, seq: SessionSeq(99), surfaceOp: { op: 'replace', startSeq: SessionSeq(98), endSeq: SessionSeq(98) } } as const
    expect(() => fold([...events, stray])).toThrow(/replace at seq 99 names a range outside the folded surface/)
    const reversed = { ...reply, seq: SessionSeq(99), surfaceOp: { op: 'replace', startSeq: reply.seq, endSeq: prompt.seq } } as const
    expect(() => fold([...events, reversed])).toThrow(/names a range outside the folded surface/)
  })
})

describe('acc fold projection: write groups', () => {
  it('counts the summary and every void member of a declared group', () => {
    const session = createSession('group')
    writeSystem(session)
    const t1 = writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    const t2 = writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const host = must(t1.user)
    const gone = must(t2.user)
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration({ hostSeq: host, voidedRanges: [{ startSeq: gone, endSeq: gone }], degradedAppend: false }))
    expect(foldOf(session).expect).toBe(2)
    session.append('user/message', summaryMessage(), {
      surfaceOp: { op: 'replace', startSeq: host, endSeq: host },
      sourceEventSeqs: [host],
    })
    expect(foldOf(session).expect).toBe(1)
    session.append('developer/message', { turn: 2, step: 1, message: voidMessage() }, {
      surfaceOp: { op: 'replace', startSeq: gone, endSeq: gone },
      sourceEventSeqs: [gone],
    })
    const state = foldOf(session)
    expect(state).toMatchObject({ expect: 0, broken: false, next: 7 })
    expect(parts(state)).toEqual(['s0:1+0', 'u14:7+0', 'a4:2+2', 'd15:7+0e', 'a10:5+2'])
    // 被压掉的短号不回收：之后的节点从 7 继续。
    writeTurn(session, 3, { prompt: 'three' })
    expect(foldOf(session).nodes.at(-1)).toMatchObject({ base: 7, count: 1 })
  })

  it('counts an appended summary as the only member of a degraded group', () => {
    const session = createSession('appended')
    writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration())
    expect(foldOf(session).expect).toBe(1)
    session.append('user/message', summaryMessage(), { surfaceOp: 'append' })
    const state = foldOf(session)
    expect(state).toMatchObject({ expect: 0, broken: false })
    expect(parts(state)).toEqual(['u1:1+1', 'a3:2+2', 'u7:4+0'])
  })

  it('marks a summary or void node that no declaration covers as broken', () => {
    const stray = createSession('undeclared')
    stray.append('user/message', summaryMessage(), { surfaceOp: 'append' })
    expect(foldOf(stray)).toMatchObject({ expect: 0, broken: true })
    expect(parts(foldOf(stray))).toEqual(['u0:1+0'])

    const voided = createSession('undeclared-void')
    voided.append('developer/message', { turn: 1, step: 1, message: voidMessage() }, { surfaceOp: 'append' })
    expect(foldOf(voided).broken).toBe(true)
  })

  it('marks a foreign event between declared members as broken and keeps folding', () => {
    const session = createSession('interleaved')
    writeSystem(session)
    const t1 = writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    const t2 = writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const gone = must(t2.user)
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration({ hostSeq: must(t1.user), voidedRanges: [{ startSeq: gone, endSeq: gone }], degradedAppend: false }))
    session.append('user/message', userMessage('interrupt'), { surfaceOp: 'append' })
    const state = foldOf(session)
    expect(state).toMatchObject({ expect: 0, broken: true })
    expect(parts(state)).toEqual(['s0:1+0', 'u2:1+1', 'a4:2+2', 'u8:4+1', 'a10:5+2', 'u14:7+1'])
  })

  it('marks a new declaration that arrives before its predecessor is complete', () => {
    const session = createSession('stacked')
    writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration())
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration())
    expect(foldOf(session)).toMatchObject({ expect: 0, broken: true })
  })

  it('is sticky: once broken, later declarations no longer touch the state', () => {
    const session = createSession('sticky')
    writeTurn(session, 1, { prompt: 'one', text: 'reply one' })
    session.append('user/message', summaryMessage(), { surfaceOp: 'append' })
    const broken = foldOf(session)
    const declared = session.seq
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration({ hostSeq: SessionSeq(0) }))
    session.append('user/message', userMessage('later'), { surfaceOp: 'append' })
    const events = session.snapshotEvents()
    const declaration2 = events[declared]
    if (declaration2?.type !== ACC_COMPRESS_RECORD_TYPE) throw new Error('fixture: missing declaration')
    expect(apply(broken, declaration2)).toBe(broken)
    expect(foldOf(session)).toMatchObject({ broken: true, expect: 0, next: 5 })
  })

  it('counts a stub result as a declared member and keeps the position turn and step on replaced nodes', () => {
    const session = createSession('stub')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'reply one', tools: [['read', 'ok']] })
    writeTurn(session, 2, { prompt: 'two', text: 'reply two' })
    const events = session.snapshotEvents()
    const host = must(events.find(event => event.type === 'user/message')?.seq)
    const result = must(events.find(event => event.type === 'tool/result')?.seq)
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, declaration({ hostSeq: host, stubbedResults: [result], degradedAppend: false }))
    expect(foldOf(session).expect).toBe(2)
    session.append('user/message', summaryMessage(), {
      surfaceOp: { op: 'replace', startSeq: host, endSeq: host },
      sourceEventSeqs: [host],
    })
    expect(foldOf(session).expect).toBe(1)
    const original = events.find(event => event.type === 'tool/result')
    if (original?.type !== 'tool/result') throw new Error('fixture: missing result')
    session.append('tool/result', {
      ...original.data,
      message: { ...original.data.message, content: [] },
    }, { surfaceOp: { op: 'replace', startSeq: result, endSeq: result }, sourceEventSeqs: [result] })
    const state = foldOf(session)
    expect(state).toMatchObject({ expect: 0, broken: false })
    // 替换发生在第 1 轮的位置：节点继承那里记下的 turn 与 step，而不是写入时的第 2 轮；
    // 用户消息写在 step/start 之前，沿用当时最近的 step（第 1 轮是 0）。
    expect(state.nodes.map(node => [node.role, node.seq, node.turn, node.step, node.stub])).toEqual([
      ['system', 0, 0, 0, false],
      ['user', session.surface.nodes[1], 1, 0, false],
      ['assistant', session.surface.nodes[2], 1, 1, false],
      ['tool', session.surface.nodes[3], 1, 1, true],
      ['user', session.surface.nodes[4], 2, 1, false],
      ['assistant', session.surface.nodes[5], 2, 1, false],
    ])
  })

  it('tracks ingressArchiveSeq on preview nodes and round-trips through stateSchema', () => {
    expect(accFoldProjectionDefinition.stateVersion).toBe(11)
    const session = createSession('ingress-node-ptr')
    writeSystem(session)
    const t1 = writeTurn(session, 1, { prompt: 'run', tools: [['bash', 'raw huge output']] })
    const origSeq = must(t1.results[0])
    const origEvent = session.snapshotEvents().find(e => e.seq === origSeq)
    if (origEvent?.type !== 'tool/result') throw new Error('fixture: missing tool/result')

    // 先写归档声明，再提交替换；replace 节点通过 state.ingressArchiveOrigSeqs 自动继承指针。
    appendPluginRecord(session, ACC_INGRESS_ARCHIVE_RECORD_TYPE, {
      origSeq,
      tool: 'bash',
      intent: 'pnpm test',
      rawBytes: 4096,
      brief: 'raw huge output',
      originalTokens: 1000,
      previewTokens: 100,
    })
    const previewEvent = session.append('tool/result', {
      ...origEvent.data,
      message: { ...origEvent.data.message, content: [{ type: 'text', text: '[ACC ingress preview: ...]' }] },
    }, { surfaceOp: { op: 'replace', startSeq: origSeq, endSeq: origSeq }, sourceEventSeqs: [origSeq] })

    const folded = foldOf(session)
    expect(folded.archivedSeqs).toEqual([origSeq])
    expect(folded.ingressArchiveOrigSeqs).toEqual([origSeq])
    expect(folded.nodes.find(n => n.seq === previewEvent.seq)?.ingressArchiveSeq).toBe(origSeq)
    const serialized: unknown = JSON.parse(JSON.stringify(folded))
    expect(accFoldProjectionDefinition.stateSchema.parse(serialized)).toEqual(folded)
  })
})
