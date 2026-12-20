import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { AccEntry, AccView } from '../src/blocks.ts'
import { resolveConfig } from '../src/config.ts'
import { AccCompactionError } from '../src/error.ts'
import { buildMicroCard, chooseMicroCandidate, evaluateMicroEconomics, MICRO_DEFAULTS, microAboveTokens, microTargetTokens } from '../src/micro.ts'
import { compressContext, freshManifest, runMicroCut, runtimeOf, takeSnapshot } from '../src/runtime.ts'
import { archiveToolText, closeTombstoneStore, listArchivedTools, openTombstoneStore, readArchivedTool } from '../src/tombstone.ts'
import { ROUTE, bulk, createSession, foldOf, writeSystem, writeTurn } from './support.ts'

const originalDb = process.env.ACC_TOMBSTONE_DB
const tempDirs: string[] = []
const openedDbs: string[] = []
afterEach(() => {
  for (const db of openedDbs.splice(0)) closeTombstoneStore(db)
  if (originalDb === undefined) delete process.env.ACC_TOMBSTONE_DB
  else process.env.ACC_TOMBSTONE_DB = originalDb
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fakeEntry(index: number, tokens: number, role: 'assistant' | 'tool' = 'assistant', text = ''): AccEntry {
  const message = role === 'tool'
    ? { role: 'tool', source: { kind: 'tool', callId: `call-${index}` }, toolCallId: `call-${index}`, content: [{ type: 'text', text }] }
    : { role: 'assistant', source: { provider: 'p', model: 'm' }, content: [{ type: 'text', text }] }
  return {
    node: { seq: index, turn: 1, step: 1, base: index, count: 1, stub: false, result: null } as never,
    message: message as never,
    blocks: [{ ref: { seq: index, part: 'text' }, number: index, tokens, age: 0, intent: text.slice(0, 80) }],
    tokens,
    summary: false,
  }
}

describe('lossless tool archive (Plan B)', () => {
  it('archives raw tool text and replaces the folded result with a CTM-compatible tombstone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-tomb-'))
    tempDirs.push(dir)
    const db = path.join(dir, 'ledger.sqlite')
    openedDbs.push(db)
    process.env.ACC_TOMBSTONE_DB = db
    const resolved = resolveConfig({
      l1: 200, l2: 400, l3: 600, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      target: 200, targetUnit: 'fixed', minCompress: 50, minCompressUnit: 'fixed',
      summaryBudgetMax: 50_000, summaryBudgetMaxUnit: 'fixed', summaryDivisor: 1, manifestRenderBudget: 100_000, tailTurns: 1, tailTokens: 20, tailTokensUnit: 'fixed', tailUserMessages: 0,
      microCut: false, losslessToolArchive: true,
    })
    const session = createSession('archive-session')
    writeSystem(session)
    const raw = bulk('T', 1800)
    writeTurn(session, 1, { prompt: 'inspect output', tools: [['bash', raw]] })
    writeTurn(session, 2, { prompt: 'older follow-up', text: 'follow-up answer' })
    writeTurn(session, 3, { prompt: 'current' })
    const fold = foldOf(session)
    const runtime = runtimeOf(session)
    const snapshot = takeSnapshot(session, fold, resolved, null, ROUTE)
    runtime.manifest = freshManifest(snapshot)
    const result = JSON.parse(compressContext(session, fold, snapshot, runtime, [], 'ok', false, { archive: true })) as { ok: boolean; method: string }
    expect(result.ok).toBe(true)
    expect(result.method).toBe('normal')
    const store = openTombstoneStore(db)
    const rows = listArchivedTools('archive-session', store)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.tool).toBe('bash')
    const restored = readArchivedTool(rows[0]!.id, store)
    expect(restored?.text).toBe(raw)
    const record = session.snapshotEvents().map(pluginRecordOf).find(item => item?.type === 'plugin:active-compression/compress')
    expect(record?.data).toMatchObject({ archivedToolCount: 1, archivedRawBytes: Buffer.byteLength(raw, 'utf8'), archivedTombBytes: expect.any(Number) })
    expect((record?.data as { archivedTombBytes?: number }).archivedTombBytes).toBeGreaterThan(0)
    expect((record?.data as { archivedTombBytes?: number }).archivedTombBytes!).toBeLessThan(Buffer.byteLength(raw, 'utf8'))
    const toolMessages = session.deriveMessages().filter(message => message.role === 'tool')
    expect(toolMessages.some(message => message.content.some(block => block.type === 'text' && block.text.startsWith(`[已归档] #${rows[0]!.id} bash`)))).toBe(true)
  })

  it('deduplicates identical raw text in one session and returns the same ledger id', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-tomb-'))
    tempDirs.push(dir)
    const db = path.join(dir, 'ledger.sqlite')
    openedDbs.push(db)
    const store = openTombstoneStore(db)
    const first = archiveToolText(store, { sessionId: 's', tool: 'grep', text: 'Error: port 8080 failed\n' + 'x'.repeat(600) })
    const second = archiveToolText(store, { sessionId: 's', tool: 'grep', text: 'Error: port 8080 failed\n' + 'x'.repeat(600) })
    expect(second.id).toBe(first.id)
    expect(readArchivedTool(first.id, store)?.text).toContain('port 8080 failed')
  })

  it('commits nothing when the archive ledger cannot be opened', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-tomb-fail-'))
    tempDirs.push(dir)
    process.env.ACC_TOMBSTONE_DB = dir // a directory cannot be opened as SQLite
    const resolved = resolveConfig({
      l1: 200, l2: 400, l3: 600, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      target: 200, targetUnit: 'fixed', minCompress: 50, minCompressUnit: 'fixed',
      summaryBudgetMax: 50_000, summaryBudgetMaxUnit: 'fixed', summaryDivisor: 1, manifestRenderBudget: 100_000,
      tailTurns: 1, tailTokens: 20, tailTokensUnit: 'fixed', tailUserMessages: 0, microCut: false, losslessToolArchive: true,
    })
    const session = createSession('archive-failure')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'inspect output', tools: [['bash', bulk('T', 1800)]] })
    writeTurn(session, 2, { prompt: 'older follow-up', text: 'follow-up answer' })
    writeTurn(session, 3, { prompt: 'current' })
    const fold = foldOf(session)
    const runtime = runtimeOf(session)
    const snapshot = takeSnapshot(session, fold, resolved, null, ROUTE)
    runtime.manifest = freshManifest(snapshot)
    const messageCount = session.deriveMessages().length
    let caught: unknown
    try {
      compressContext(session, fold, snapshot, runtime, [], 'ok', false, { archive: true })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(AccCompactionError)
    expect((caught as AccCompactionError).code).toBe('ACC_ARCHIVE_FAILED')
    expect(session.deriveMessages().length).toBe(messageCount)
    expect(runtime.manifest?.consumed).toBe(false)
  })
})

describe('automatic micro cut policy (small knife)', () => {
  it('selects a bounded, tail-near candidate before the protected tail', () => {
    const entries = Array.from({ length: 7 }, (_, i) => fakeEntry(i, 6_000, i % 2 === 0 ? 'assistant' : 'tool', `entry ${i}`))
    const view = { entries, blocks: entries.flatMap(e => e.blocks), candidates: [], protectedIndices: new Set([6]), protectedBlocks: [], zoneEdge: -1, zoneTokens: 0, lastSummary: undefined } satisfies AccView
    const candidate = chooseMicroCandidate(view, view.protectedIndices, 42_000)
    expect(candidate?.startIndex).toBe(4)
    expect(candidate?.endIndex).toBe(5)
    expect(candidate?.spanTokens).toBe(12_000)
    expect(candidate?.prefixTokens).toBe(24_000)
  })

  it('enforces net gain, cache payback and growth gates', () => {
    const ok = evaluateMicroEconomics({ conversationTokens: 100_000, spanTokens: 32_000, cardTokens: 1_000, prefixTokens: 60_000, lastMicroConversationTokens: null })
    expect(ok).toMatchObject({ allow: true, reason: 'ok', netGain: 31_000 })
    expect(ok.payback).toBeLessThanOrEqual(MICRO_DEFAULTS.paybackSteps)
    expect(evaluateMicroEconomics({ conversationTokens: 100_000, spanTokens: 32_000, cardTokens: 1_000, prefixTokens: 0 }).reason).toBe('payback')
    expect(evaluateMicroEconomics({ conversationTokens: 100_000, spanTokens: 9_000, cardTokens: 2_000, prefixTokens: 80_000 }).reason).toBe('net-gain')
    expect(evaluateMicroEconomics({ conversationTokens: 100_000, spanTokens: 32_000, cardTokens: 1_000, prefixTokens: 60_000, lastMicroConversationTokens: 80_000 }).reason).toBe('growth')
  })

  it('builds a deterministic local extract card with constraints and errors first', () => {
    const entries = [
      fakeEntry(1, 1000, 'assistant', '普通过程输出。\n决定：必须保留会话专属检查点。\nError: ACC_ARCHIVE_FAILED at D:\\dsh\\plugin.ts:42'),
      fakeEntry(2, 1000, 'tool', 'exit code 1 失败\n随机低价值行 xxxxxxxxxxxxxxxxx'),
    ]
    const card = buildMicroCard(entries)
    expect(card).toContain('[ACC 小刀自动提取卡]')
    expect(card).toContain('必须保留会话专属检查点')
    expect(card).toContain('ACC_ARCHIVE_FAILED')
    expect(card.indexOf('必须保留会话专属检查点')).toBeLessThan(card.indexOf('随机低价值行'))
    expect(card.length).toBeLessThanOrEqual(MICRO_DEFAULTS.cardMaxChars)
  })

  it('scales thresholds to the active window', () => {
    expect(microTargetTokens(1_000_000)).toBe(32_000)
    expect(microTargetTokens(50_000)).toBe(8_000)
    expect(microAboveTokens(400_000)).toBe(180_000)
    expect(microAboveTokens(20_000)).toBe(24_000)
  })

  it('performs an automatic local micro cut and enforces the growth gate on the next step', () => {
    const resolved = resolveConfig({
      l1: 400, l2: 600, l3: 800, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      target: 100, targetUnit: 'fixed', minCompress: 50, minCompressUnit: 'fixed',
      summaryBudgetMax: 50_000, summaryBudgetMaxUnit: 'fixed', summaryDivisor: 1,
      tailTurns: 1, tailTokens: 20_000, tailTokensUnit: 'fixed', tailUserMessages: 0,
      microCut: true, losslessToolArchive: false,
    })
    const session = createSession('micro-session')
    writeSystem(session)
    const body = bulk('m', 1_000)
    for (let turn = 1; turn <= 150; turn++) writeTurn(session, turn, { text: body })
    // 小刀写在打开的 step 里：这里模拟 agent/request 时 step/start 已落盘。
    session.append('turn/start', { turn: 151 })
    session.append('step/start', { turn: 151, step: 1 })
    const placement = { turn: 151, step: 1 }
    const fold = foldOf(session)
    const runtime = runtimeOf(session)
    const snapshot = { ...takeSnapshot(session, fold, resolved, null, ROUTE), total: 300_000 }
    const cut = runMicroCut(session, fold, snapshot, runtime, { placement })
    expect(cut).not.toBeNull()
    expect(cut!.compressedBlocks).toBeGreaterThan(0)
    expect(cut!.compressedTokens).toBeGreaterThanOrEqual(MICRO_DEFAULTS.chunkMinTokens)
    expect(cut!.payback).toBeLessThanOrEqual(MICRO_DEFAULTS.paybackSteps)
    expect(runtime.microDiagnostic).toContain('triggered(')
    const microCard = session.deriveMessages().find(message => message.role === 'user' && message.source.kind === 'acc-summary' && message.source.method === 'micro')
    expect(microCard?.content.some(block => block.type === 'text' && block.text.includes('[ACC 小刀自动提取卡]'))).toBe(true)
    const afterFold = foldOf(session)
    const after = takeSnapshot(session, afterFold, resolved, null, ROUTE)
    const second = runMicroCut(session, afterFold, { ...after, total: 300_000 }, runtime, { placement })
    expect(second).toBeNull()
    expect(runtime.microDiagnostic).toMatch(/^(rejected:(growth|payback|net-gain)|no-candidate)/)
  })

  it('refuses void placeholders outside the folded turn and step and writes nothing', () => {
    const resolved = resolveConfig({
      l1: 400, l2: 600, l3: 800, l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      target: 100, targetUnit: 'fixed', minCompress: 50, minCompressUnit: 'fixed',
      summaryBudgetMax: 50_000, summaryBudgetMaxUnit: 'fixed', summaryDivisor: 1,
      tailTurns: 1, tailTokens: 20_000, tailTokensUnit: 'fixed', tailUserMessages: 0,
      microCut: true, losslessToolArchive: false,
    })
    const session = createSession('micro-stale-placement')
    writeSystem(session)
    const body = bulk('m', 1_000)
    for (let turn = 1; turn <= 150; turn++) writeTurn(session, turn, { text: body })
    const fold = foldOf(session)
    const runtime = runtimeOf(session)
    const snapshot = { ...takeSnapshot(session, fold, resolved, null, ROUTE), total: 300_000 }
    const before = session.seq
    expect(() => runMicroCut(session, fold, snapshot, runtime, { placement: { turn: 151, step: 1 } }))
      .toThrow(/void placeholders require the open turn\/step/)
    expect(session.seq).toBe(before)
  })
})
