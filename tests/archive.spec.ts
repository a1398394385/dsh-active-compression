import { describe, expect, it } from 'vitest'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import {
  ARCHIVE_MIN_CHARS,
  extractArchiveBrief,
  formatArchiveStub,
  readArchivedTool,
} from '../src/archive.ts'
import { pricing } from '../src/measure.ts'
import { ACC_COMPRESS_RECORD_TYPE } from '../src/projection.ts'
import { ACC_ARCHIVE_PROMPT_ADDENDUM, ACC_CONTEXT_BUDGET_PROMPT } from '../src/prompt.ts'
import { accFoldProjectionDefinition } from '../src/rebuild.ts'
import { extractSessionAccRows } from '../src/stats.ts'
import { STUB_RESULT_TEXT, blockId, planWrites, type AccWritePlan } from '../src/surface-writes.ts'
import { createSession, foldOf, mountAcc, viewOf, writeSystem, writeTurn } from './support.ts'

function commit(session: Session, plan: AccWritePlan): void {
  appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, plan.data)
  session.append(plan.inputs)
}

function bigOutput(label: string, extraLines = ''): string {
  const head = `${label}\n`
  const pad = 'x'.repeat(Math.max(ARCHIVE_MIN_CHARS + 64, 600))
  return `${head}${extraLines}${pad}`
}

describe('lossless tool archive', () => {
  it('extractArchiveBrief prioritizes error lines and truncates long text', () => {
    expect(extractArchiveBrief('step 1 ok\nError: ENOENT missing file\nstep 3')).toContain('Error: ENOENT missing file')
    expect(extractArchiveBrief('   first useful line   \nsecond line')).toBe('first useful line')
    const long = 'a'.repeat(120)
    expect([...extractArchiveBrief(long)].length).toBe(80)
    expect(extractArchiveBrief(long).endsWith('…')).toBe(true)
  })

  it('keeps default behavior unchanged when archive is disabled', () => {
    const session = createSession('archive-off')
    writeSystem(session)
    const seqs = writeTurn(session, 1, {
      tools: [['bash', bigOutput('run tests', 'exit code 1\n')], ['bash', 'small']],
    })
    writeTurn(session, 2, { prompt: 'next', text: 'ok' })
    const fold = foldOf(session)
    const view = viewOf(session)
    const target = blockId(seqs.results[0]!, 'tool')
    const plan = planWrites(view, fold, view.blocks, new Set([target]), 'normal', false, 'sum', { turn: fold.turn, step: fold.step }, 2_000, pricing, 'independent', false)
    expect(plan.data.archivedToolCount).toBeUndefined()
    expect(plan.data.archivedSeqs).toBeUndefined()
    const summaryEvent = plan.inputs[0]
    expect(JSON.stringify(summaryEvent)).not.toContain('<acc-archives>')
    const stubEvent = plan.inputs.find(input => input[0] === 'tool/result')
    expect(JSON.stringify(stubEvent)).toContain(STUB_RESULT_TEXT)
  })

  it('indexes removed large tool results in <acc-archives> and skips small results', async () => {
    const session = createSession('archive-removed')
    writeSystem(session)
    const large = bigOutput('pnpm test output', 'FAILED tests/demo.spec.ts\n')
    const seqs = writeTurn(session, 1, {
      tools: [
        ['bash', large, '{"command":"pnpm test"}'],
        ['bash', 'short ok'],
      ],
    })
    writeTurn(session, 2, { prompt: 'next', text: 'ok' })
    const fold = foldOf(session)
    const view = viewOf(session)
    const targets = new Set(seqs.results.map(seq => blockId(seq, 'tool')))
    const plan = planWrites(view, fold, view.blocks, targets, 'normal', false, 'summary body', { turn: fold.turn, step: fold.step }, 3_000, pricing, 'independent', true)

    // 整组结果被压时 calling assistant 照常移除，不为墓碑锁死载体。
    expect(plan.data.stubbedResults).toEqual([])
    expect(plan.data.archivedToolCount).toBe(1)
    expect(plan.data.archivedSeqs).toEqual([seqs.results[0]])
    expect(plan.data.archivedRawBytes).toBe(Buffer.byteLength(large, 'utf8'))
    expect((plan.data.archivedTombBytes ?? 0)).toBeGreaterThan(0)

    commit(session, plan)
    const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
    const summaryText = summary?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    expect(summaryText).toContain('<acc-archives>')
    expect(summaryText).toContain(`seq=${seqs.results[0]} bash`)
    expect(summaryText).toContain('FAILED tests/demo.spec.ts')

    // 投影白名单随重放更新，且 read_archived_tool 支持分页无损回取。
    const afterFold = foldOf(session)
    expect(afterFold.archivedSeqs).toEqual([seqs.results[0]])
    const first = await readArchivedTool(session, afterFold, seqs.results[0]!, 0, 40)
    expect(first).toContain('truncated; call read_archived_tool')
    expect(first).toContain('pnpm test output')
    const full = await readArchivedTool(session, afterFold, seqs.results[0]!, 0, 4_000)
    expect(full).toContain(large)

    // 非白名单 seq 拒绝访问。
    await expect(readArchivedTool(session, afterFold, seqs.results[1]!, 0, 100)).rejects.toMatchObject({
      code: 'ACC_ARCHIVE_NOT_FOUND',
    })
  })

  it('upgrades stubbed large tool results into archived tombstones with seq pointers', async () => {
    const session = createSession('archive-stub')
    writeSystem(session)
    const large = bigOutput('api response', 'Error: rate limit 429\n')
    const seqs = writeTurn(session, 1, {
      tools: [
        ['fetch', large],
        ['read', 'kept small'],
      ],
    })
    writeTurn(session, 2, { prompt: 'next', text: 'ok' })
    const fold = foldOf(session)
    const view = viewOf(session)
    const target = blockId(seqs.results[0]!, 'tool')
    const plan = planWrites(view, fold, view.blocks, new Set([target]), 'normal', false, 'summary body', { turn: fold.turn, step: fold.step }, 3_000, pricing, 'independent', true)

    expect(plan.data.stubbedResults).toEqual([seqs.results[0]])
    expect(plan.data.archivedToolCount).toBe(1)
    expect(plan.data.archivedSeqs).toEqual([seqs.results[0]])

    commit(session, plan)
    const stubMessage = session.deriveMessages().find(message => message.role === 'tool')
    const expectedStub = formatArchiveStub({
      seq: seqs.results[0]!,
      toolName: 'fetch',
      rawBytes: Buffer.byteLength(large, 'utf8'),
      brief: 'Error: rate limit 429',
    })
    expect(stubMessage?.content).toEqual([{ type: 'text', text: expectedStub }])
    const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
    const summaryText = summary?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    expect(summaryText).not.toContain('<acc-archives>')

    const rows = extractSessionAccRows(session.header, await session.readEvents())
    expect(rows).toHaveLength(1)
    expect(rows[0]?.archivedToolCount).toBe(1)
    expect(rows[0]?.archivedRawBytes).toBe(Buffer.byteLength(large, 'utf8'))
    expect(rows[0]?.archivedTombBytes).toBe(Buffer.byteLength(expectedStub, 'utf8'))
  })

  it('exposes read_archived_tool and prompt addendum only when enabled', async () => {
    const off = await mountAcc([], { config: { losslessToolArchive: false } })
    const offAgent = await off.agent('arch-off-agent')
    const offTools = off.ctx.tools.getAll(offAgent).map(tool => tool.name)
    expect(offTools).toContain('context_status')
    expect(offTools).toContain('compress_context')
    expect(offTools).not.toContain('read_archived_tool')
    const offPrompt = await off.ctx.systemPrompt.assemble({ agent: offAgent, scope: offAgent })
    expect(offPrompt.sections.find(section => section.name === 'acc:context-budget')?.text).toBe(ACC_CONTEXT_BUDGET_PROMPT)

    const on = await mountAcc([], { config: { losslessToolArchive: true } })
    const onAgent = await on.agent('arch-on-agent')
    const onTools = on.ctx.tools.getAll(onAgent).map(tool => tool.name)
    expect(onTools).toContain('read_archived_tool')
    const onPrompt = await on.ctx.systemPrompt.assemble({ agent: onAgent, scope: onAgent })
    expect(onPrompt.sections.find(section => section.name === 'acc:context-budget')?.text).toBe(
      `${ACC_CONTEXT_BUDGET_PROMPT}${ACC_ARCHIVE_PROMPT_ADDENDUM}`,
    )
  })

  it('deduplicates archivedSeqs across fold projection replay and tolerates older records', () => {
    expect(accFoldProjectionDefinition.stateVersion).toBe(4)
    const init = accFoldProjectionDefinition.init()
    expect(init.archivedSeqs).toEqual([])
    const s = SessionSeq(12)
    expect(accFoldProjectionDefinition.stateSchema.parse({ ...init, archivedSeqs: [s] }).archivedSeqs).toEqual([s])
  })
})
