/**
 * 压缩后残留清理回归测试（移植并收紧自 PR #4）：
 * - 强压与普通压缩清理过期 `acc-hint`；
 * - 强压与非前缀阻断普通压缩解锁非冻结、非保护尾的旧残桩调用组，同时保留归档原文可回取；
 * - 普通压缩绝不越过冻结区或夹在中间的保留业务块，守住左侧 KV 缓存前缀；
 * - 部分 live 组与保护尾残桩始终保持完整配对。
 */

import { describe, expect, it } from 'vitest'
import { toolPairingBalancedAfter } from '@deepseek-ai/dsh-compaction'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { Session } from '@deepseek-ai/dsh-session'
import { recallArchivedTool } from '../src/archive.ts'
import { resolveConfig, type Config } from '../src/config.ts'
import { FORCED_COMPRESSION_INSTRUCTION } from '../src/hint.ts'
import { pricing } from '../src/measure.ts'
import { ACC_COMPRESS_RECORD_TYPE, type AccCompressData } from '../src/projection.ts'
import { compressContext, freshManifest, runtimeOf, takeSnapshot } from '../src/runtime.ts'
import { STUB_RESULT_TEXT, blockId, planWrites, type AccWritePlan } from '../src/surface-writes.ts'
import { ROUTE, bulk, createSession, foldOf, viewOf, writeSystem, writeTurn } from './support.ts'

const SMALL_TAIL: Config = { tailTurns: 1, tailTokens: 1, tailTokensUnit: 'percent', tailUserMessages: 0 }

function commit(session: Session, result: AccWritePlan): void {
  appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, result.data)
  session.append(result.inputs)
}

function stepTargets(session: Session, blockIds: string[]): void {
  const fold = foldOf(session)
  const view = viewOf(session, SMALL_TAIL)
  const result = planWrites(
    view, fold, view.blocks, new Set(blockIds), 'normal', false,
    'Folded summary body.', { turn: fold.turn, step: fold.step }, 20_000, pricing, 'independent', true,
  )
  commit(session, result)
}

function runCompress(session: Session, forced: boolean, keepIds: string[] = []) {
  const config = resolveConfig({
    ...SMALL_TAIL,
    l1: 200, l2: 400, l3: 600, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
    target: 50, targetUnit: 'fixed', minCompress: 20, minCompressUnit: 'fixed',
    summaryBudgetMax: 50, summaryBudgetMaxUnit: 'fixed', summaryDivisor: 1,
  })
  const snapshot = takeSnapshot(session, foldOf(session), config, null, ROUTE, forced)
  runtimeOf(session).manifest = freshManifest(snapshot)
  return JSON.parse(
    compressContext(session, foldOf(session), snapshot, runtimeOf(session), keepIds, 'Folded summary body.', forced, true),
  ) as { ok: boolean; method: string }
}

function hintsOnSurface(session: Session): string[] {
  return session.deriveMessages()
    .filter(m => m.source.kind === 'acc-hint')
    .map(m => m.content.map(b => b.type === 'text' ? b.text : '').join(''))
}

function appendPostSummaryHints(session: Session): void {
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: FORCED_COMPRESSION_INSTRUCTION }],
    source: { kind: 'acc-hint' },
  }), { surfaceOp: 'append' })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: '[context-status] tier=L3 manifest\nb1 | 100 | 0t | stale manifest\n'.repeat(150) }],
    source: { kind: 'acc-hint' },
  }), { surfaceOp: 'append' })
}

function callerOnSurface(session: Session, turn: number): boolean {
  return session.deriveMessages().some(m => m.role === 'assistant' && m.content.some(b => b.type === 'tool-call' && b.id === `call-${turn}-0`))
}

function toolMessagesForTurn(session: Session, turn: number) {
  return session.deriveMessages().filter(m => m.role === 'tool' && m.toolCallId?.startsWith(`call-${turn}-`))
}

function expectPaired(session: Session) {
  const tail = session.surface.nodes.at(-1)
  expect(tail).toBeDefined()
  expect(toolPairingBalancedAfter(session, tail!)).toBe(true)
  expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
}

/** 构造 turn 3 的 C1 调用组只剩非冻结、非保护残桩的布局（C1 后追加三个完整 turn 使其离开保护区）。 */
function makeNonFrozenGroup(keepR1Live: boolean) {
  const session = createSession(keepR1Live ? 'partial-live' : 'all-stub-group')
  writeSystem(session)
  const ua1 = writeTurn(session, 1, { prompt: 'early A', text: 'reply A' })
  writeTurn(session, 2, { prompt: 'early B', text: 'reply B' })
  const raw0 = `RAW_PAYLOAD_FIRST_77\n${bulk('x', 300)}`
  const raw1 = `RAW_PAYLOAD_SECOND_88\n${bulk('y', 300)}`
  const t1 = writeTurn(session, 3, {
    prompt: 'run two tools',
    tools: [['bash', raw0, '{"command":"one"}'], ['bash', raw1, '{"command":"two"}']],
  })
  writeTurn(session, 4, { prompt: bulk('later prompt ', 50), text: bulk('later text ', 50) })
  writeTurn(session, 5, { prompt: bulk('later prompt 2 ', 50), text: bulk('later text 2 ', 50) })
  writeTurn(session, 6, { prompt: 'current user turn' })

  const hostSeq = t1.user!
  const stubSeqs = keepR1Live ? [t1.results[0]!] : [t1.results[0]!, t1.results[1]!]
  const record: AccCompressData = {
    hostSeq,
    depth: 1,
    method: 'normal',
    forced: false,
    tokensBefore: 20_000,
    tokensAfter: 10_000,
    summaryTokens: 10,
    protectedTokens: 0,
    compressedBlockIds: stubSeqs.map(seq => `${seq}`),
    keepSeqs: [],
    supersedes: [],
    voidedRanges: [],
    stubbedResults: stubSeqs,
    rewrites: [],
    degradedAppend: false,
    archivedSeqs: stubSeqs,
    archivedToolCount: stubSeqs.length,
    archivedRawBytes: stubSeqs.length * 2_000,
    archivedTombBytes: stubSeqs.length * 60,
    archivedEntries: stubSeqs.map(seq => ({ seq, tool: 'bash', rawBytes: 2_000, intent: 'legacy archived output' })),
  }
  const summary = createUserMessage({
    content: [{ type: 'text', text: '<acc-summary depth="1" method="normal" blocks="1" tokens="10">\nlegacy summary\n</acc-summary>' }],
    source: { kind: 'acc-summary', depth: 1, method: 'normal' },
  })
  appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, record)
  session.append([
    ['user/message', summary, { surfaceOp: { op: 'replace', startSeq: hostSeq, endSeq: hostSeq }, sourceEventSeqs: [hostSeq] }],
    ...stubSeqs.map(seq => {
      const event = session.snapshotEvents().find(e => e.seq === seq)!
      const rest = (event as Extract<typeof event, { type: 'tool/result' }>).data
      const message = { ...rest.message, content: [{ type: 'text' as const, text: `[Archived tool result: bash seq=${seq}.] ${STUB_RESULT_TEXT}` }] }
      return ['tool/result', { ...rest, message }, { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] }] as const
    }),
  ])
  expect(ua1.user).toBeDefined()

  const view = viewOf(session, SMALL_TAIL)
  const e0 = view.entries.find(e => e.message.toolCallId === 'call-3-0')!
  const e1 = view.entries.find(e => e.message.toolCallId === 'call-3-1')!
  expect(e0.node.stub).toBe(true)
  expect(e1.node.stub).toBe(!keepR1Live)
  for (const entry of [e0, e1]) {
    const idx = view.entries.indexOf(entry)
    expect(idx).toBeGreaterThan(view.zoneEdge)
    expect(view.protectedIndices.has(idx)).toBe(false)
  }
  return { session, t1, raw0, raw1 }
}

describe('post-compression residue cleanup', () => {
  it('clears stale acc-hint after the previous summary on strong compression', () => {
    const session = createSession('hint-strong')
    writeSystem(session)
    writeTurn(session, 1, { prompt: bulk('alpha ', 80), text: bulk('beta ', 80) })
    writeTurn(session, 2, { prompt: 'current work', text: 'answer' })
    stepTargets(session, [blockId(session.surface.nodes[1]!, 'user')])
    appendPostSummaryHints(session)
    expect(hintsOnSurface(session)).toHaveLength(2)

    const out = runCompress(session, true)
    expect(out).toMatchObject({ ok: true, method: 'strong' })
    expect(runtimeOf(session).forced).toBe(false)
    expect(hintsOnSurface(session)).toEqual([])
    expectPaired(session)
  })

  it('clears stale acc-hint after the previous summary on normal compression', () => {
    const session = createSession('hint-normal')
    writeSystem(session)
    writeTurn(session, 1, { prompt: bulk('alpha ', 80), text: bulk('beta ', 80) })
    stepTargets(session, [blockId(session.surface.nodes[1]!, 'user')])
    appendPostSummaryHints(session)
    expect(hintsOnSurface(session)).toHaveLength(2)
    writeTurn(session, 2, { prompt: bulk('current work ', 120), text: bulk('gamma ', 120) })
    writeTurn(session, 3, { prompt: 'latest user message' })

    const out = runCompress(session, false)
    expect(out).toMatchObject({ ok: true, method: 'normal' })
    expect(hintsOnSurface(session)).toEqual([])
    expectPaired(session)
  })

  it('preserves frozen-zone hints and hints before kept business blocks during normal compression to keep KV prefix intact', () => {
    const session = createSession('hint-prefix-guard')
    writeSystem(session)
    // 1) 在保留的 turn 1 之前放一条提示，压掉 turn 2 后该提示进入冻结区（index <= zoneEdge）。
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '[context: 20K/100K] frozen' }],
      source: { kind: 'acc-hint' },
    }), { surfaceOp: 'append' })
    writeTurn(session, 1, { prompt: bulk('anchor keep ', 80), text: bulk('anchor reply ', 80) })
    const t2 = writeTurn(session, 2, { prompt: bulk('first ', 80), text: bulk('reply1 ', 80) })
    stepTargets(session, [blockId(t2.user!, 'user')])
    // 2) 摘要后紧接一条提示，再接被保留的 turn 3，再接被压的 turn 4 与最新提示。
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '[context: 30K/100K] before-kept' }],
      source: { kind: 'acc-hint' },
    }), { surfaceOp: 'append' })
    const t3 = writeTurn(session, 3, { prompt: bulk('keep me ', 80), text: bulk('keep reply ', 80) })
    const t4 = writeTurn(session, 4, { prompt: bulk('compress me ', 120), text: bulk('compress reply ', 120) })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '[context: 45K/100K] after-compressed' }],
      source: { kind: 'acc-hint' },
    }), { surfaceOp: 'append' })
    writeTurn(session, 5, { prompt: 'latest user message' })

    const fold = foldOf(session)
    const view = viewOf(session, SMALL_TAIL)
    const result = planWrites(
      view,
      fold,
      view.blocks,
      new Set([blockId(t4.user!, 'user'), blockId(t4.assistant!, 'text')]),
      'normal',
      false,
      'Folded turn 4 only.',
      { turn: fold.turn, step: fold.step },
      20_000,
      pricing,
    )
    // 新摘要必须落在 turn 4 上，绝不能提前到 turn 3 之前的旧提示或冻结区提示破坏左侧 KV 缓存前缀。
    expect(result.data.hostSeq).toBe(t4.user)
    commit(session, result)
    expect(hintsOnSurface(session)).toEqual([
      '[context: 20K/100K] frozen',
      '[context: 30K/100K] before-kept',
    ])
    expect(session.deriveMessages().some(m => m.role === 'user' && m.content.some(b => b.type === 'text' && b.text.includes('keep me')))).toBe(true)
    expect(t3.user).toBeDefined()
    expectPaired(session)
  })

  it('strong removes a non-protected group of non-frozen legacy stubs and keeps archived originals recoverable', async () => {
    const { session, t1 } = makeNonFrozenGroup(false)
    expect(callerOnSurface(session, 3)).toBe(true)
    expect(toolMessagesForTurn(session, 3)).toHaveLength(2)

    const out = runCompress(session, true)
    expect(out.ok).toBe(true)
    expect(callerOnSurface(session, 3)).toBe(false)
    expect(toolMessagesForTurn(session, 3)).toHaveLength(0)
    expectPaired(session)

    const text0 = await recallArchivedTool(session, foldOf(session), { seq: Number(t1.results[0]) })
    const text1 = await recallArchivedTool(session, foldOf(session), { seq: Number(t1.results[1]) })
    expect(text0).toContain('RAW_PAYLOAD_FIRST_77')
    expect(text1).toContain('RAW_PAYLOAD_SECOND_88')
    const search = await recallArchivedTool(session, foldOf(session), { queries: ['RAW_PAYLOAD_FIRST_77'] })
    expect(search).toContain(`seq=${t1.results[0]}`)
  })

  it('keeps a non-frozen legacy stub group before a kept turn during normal compression to protect KV prefix', () => {
    const { session } = makeNonFrozenGroup(false)
    const view = viewOf(session, SMALL_TAIL)
    // 只压 turn 5，保留 turn 4：turn 3 的纯残桩组位于 turn 4 之前，normal 不应跨过 turn 4 删它。
    const t5User = view.entries.find(e => e.message.role === 'user' && e.message.content.some(b => b.type === 'text' && b.text.includes('later prompt 2')))!
    const result = planWrites(
      view,
      foldOf(session),
      view.blocks,
      new Set([blockId(t5User.node.seq, 'user')]),
      'normal',
      false,
      'Fold turn 5 only.',
      { turn: foldOf(session).turn, step: foldOf(session).step },
      20_000,
      pricing,
    )
    expect(result.data.hostSeq).toBe(t5User.node.seq)
    commit(session, result)
    expect(callerOnSurface(session, 3)).toBe(true)
    expect(toolMessagesForTurn(session, 3)).toHaveLength(2)
    expectPaired(session)
  })

  it('keeps a partially live group and its legacy stub when its live result is kept', () => {
    const { session } = makeNonFrozenGroup(true)
    const view = viewOf(session, SMALL_TAIL)
    const r1Seq = view.entries.find(e => e.message.toolCallId === 'call-3-1')!.node.seq
    const liveR1 = view.candidates.find(b => b.ref.part === 'tool' && b.ref.seq === r1Seq)
    expect(liveR1).toBeDefined()

    const out = runCompress(session, true, [`b${liveR1!.number}`])
    expect(out.ok).toBe(true)
    expect(callerOnSurface(session, 3)).toBe(true)
    expect(toolMessagesForTurn(session, 3)).toHaveLength(2)
    expectPaired(session)
  })

  it('never removes protected-tail stubs while cleaning unprotected ones', () => {
    const session = createSession('protected-tail-stubs')
    writeSystem(session)
    writeTurn(session, 1, { prompt: bulk('old request ', 80), text: bulk('old reply ', 80) })
    const last = writeTurn(session, 2, { prompt: 'protected turn', tools: [['bash', bulk('protected out 1 ', 200)], ['bash', bulk('protected out 2 ', 200)]] })
    const view = viewOf(session, { tailTokens: 50, tailTokensUnit: 'percent', tailTurns: 4, tailUserMessages: 5 })
    const result = planWrites(
      view, foldOf(session), view.blocks, new Set([blockId(last.results[0]!, 'tool')]), 'normal', false,
      'keep last group stubbed', { turn: foldOf(session).turn, step: foldOf(session).step }, 20_000, pricing, 'independent', true,
    )
    commit(session, result)
    expect(toolMessagesForTurn(session, 2)).toHaveLength(2)

    const config = resolveConfig({
      l1: 20, l2: 40, l3: 60, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      target: 20, targetUnit: 'fixed', minCompress: 1, minCompressUnit: 'fixed',
      summaryBudgetMax: 50, summaryBudgetMaxUnit: 'fixed', tailTurns: 4, tailTokens: 50, tailTokensUnit: 'percent', tailUserMessages: 5,
    })
    const snapshot = takeSnapshot(session, foldOf(session), config, null, ROUTE, true)
    runtimeOf(session).manifest = freshManifest(snapshot)
    const out = JSON.parse(
      compressContext(session, foldOf(session), snapshot, runtimeOf(session), [], 'Strong fold older only.', true, true),
    ) as { ok: boolean }
    expect(out.ok).toBe(true)
    expect(toolMessagesForTurn(session, 2)).toHaveLength(2)
    expect(callerOnSurface(session, 2)).toBe(true)
    expectPaired(session)
  })
})
