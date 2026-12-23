import { describe, expect, it } from 'vitest'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import {
  ARCHIVE_MIN_CHARS,
  extractArchiveBrief,
  extractArchiveIntent,
  formatArchiveIndexLine,
  formatArchiveStub,
  recallArchivedTool,
  tokenizeForSearch,
} from '../src/archive.ts'
import { pricing } from '../src/measure.ts'
import { ACC_COMPRESS_RECORD_TYPE } from '../src/projection.ts'
import { ACC_ARCHIVE_PROMPT_ADDENDUM, ACC_CONTEXT_BUDGET_PROMPT } from '../src/prompt.ts'
import { accFoldProjectionDefinition } from '../src/rebuild.ts'
import { extractSessionAccStats } from '../src/stats.ts'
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

describe('lossless tool archive & recall', () => {
  it('extracts archive briefs and call intents deterministically', () => {
    expect(extractArchiveBrief('step 1 ok\nError: ENOENT missing file\nstep 3')).toContain('Error: ENOENT missing file')
    expect(extractArchiveBrief('   first useful line   \nsecond line')).toBe('first useful line')
    const long = 'a'.repeat(120)
    expect([...extractArchiveBrief(long)].length).toBe(80)
    expect(extractArchiveBrief(long).endsWith('…')).toBe(true)

    expect(extractArchiveIntent('{"description":"跑鉴权单测","command":"pnpm test"}')).toBe('跑鉴权单测')
    expect(extractArchiveIntent('{"command":"pnpm -F auth test"}')).toBe('pnpm -F auth test')
    expect(extractArchiveIntent('{"url":"https://api.example.com/v1/users"}')).toBe('https://api.example.com/v1/users')
    expect(extractArchiveIntent('{}')).toBe('')
    expect(extractArchiveIntent('raw non-json arg')).toBe('raw non-json arg')
  })

  it('tokenizes ASCII identifiers, dotted/underscored subwords, and CJK 2-grams', () => {
    expect(tokenizeForSearch('Auth.spec.ts ECONNREFUSED')).toEqual(
      expect.arrayContaining(['auth.spec.ts', 'auth', 'spec', 'ts', 'econnrefused']),
    )
    expect(tokenizeForSearch('数据库连接超时')).toEqual(['数据', '据库', '库连', '连接', '接超', '超时'])
  })

  it('excludes read results from <acc-archives> while keeping them recallable', async () => {
    const session = createSession('archive-exclude-read')
    writeSystem(session)
    const fileOut = bigOutput('1: export const answer = 42\n', '2: // unique-read-marker-77\n')
    const bashOut = bigOutput('build ok\n', 'Warning: chunk size 600kb\n')
    const seqs = writeTurn(session, 1, {
      tools: [
        ['read', fileOut, '{"path":"src/answer.ts"}'],
        ['bash', bashOut, '{"command":"pnpm build"}'],
      ],
    })
    writeTurn(session, 2, { prompt: 'next', text: 'ok' })
    const fold = foldOf(session)
    const view = viewOf(session)
    const targets = new Set(seqs.results.map(seq => blockId(seq, 'tool')))
    const plan = planWrites(view, fold, view.blocks, targets, 'normal', false, 'summary body', { turn: fold.turn, step: fold.step }, 4_000, pricing, 'independent', true)

    expect(plan.data.archivedToolCount).toBe(2)
    expect(plan.data.archivedSeqs).toEqual([seqs.results[0], seqs.results[1]])

    commit(session, plan)
    const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
    const summaryText = summary?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    expect(summaryText).toContain('<acc-archives>')
    expect(summaryText).not.toContain(`seq=${seqs.results[0]} read`)
    expect(summaryText).toContain(`seq=${seqs.results[1]} bash`)
    expect(plan.data.archivedTombBytes).toBe(
      Buffer.byteLength(
        formatArchiveIndexLine({
          seq: seqs.results[1]!,
          toolName: 'bash',
          intent: 'pnpm build',
          rawBytes: Buffer.byteLength(bashOut, 'utf8'),
          brief: extractArchiveBrief(bashOut),
        }),
        'utf8',
      ),
    )

    const afterFold = foldOf(session)
    const recalled = await recallArchivedTool(session, afterFold, { queries: ['unique-read-marker-77'] })
    expect(recalled).toContain(`seq=${seqs.results[0]}`)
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
    expect(plan.data.archivedEntries).toBeUndefined()
    const summaryEvent = plan.inputs[0]
    expect(JSON.stringify(summaryEvent)).not.toContain('<acc-archives>')
    const stubEvent = plan.inputs.find(input => input[0] === 'tool/result')
    expect(JSON.stringify(stubEvent)).toContain(STUB_RESULT_TEXT)
  })

  it('indexes call intent and supports list, BM25 multi-query search, in-doc locate, and paged read', async () => {
    const session = createSession('archive-recall')
    writeSystem(session)
    const authLog = bigOutput(
      'auth test log',
      'Error: ECONNREFUSED 127.0.0.1:5432 数据库连接超时\nFAILED tests/auth.spec.ts\n',
    )
    const buildLog = bigOutput(
      'vite build log',
      'bundle completed with warning: chunk size exceeds 500kb\n',
    )
    const seqs = writeTurn(session, 1, {
      tools: [
        ['bash', authLog, '{"command":"pnpm test:auth"}'],
        ['bash', buildLog, '{"description":"打包前端产物","command":"pnpm build"}'],
        ['bash', 'short ok'],
      ],
    })
    writeTurn(session, 2, { prompt: 'next', text: 'ok' })
    const fold = foldOf(session)
    const view = viewOf(session)
    const targets = new Set(seqs.results.map(seq => blockId(seq, 'tool')))
    const plan = planWrites(view, fold, view.blocks, targets, 'normal', false, 'summary body', { turn: fold.turn, step: fold.step }, 4_000, pricing, 'independent', true)

    // 整组结果被压时 calling assistant 照常移除，不为墓碑锁死载体。
    expect(plan.data.stubbedResults).toEqual([])
    expect(plan.data.archivedToolCount).toBe(2)
    expect(plan.data.archivedSeqs).toEqual([seqs.results[0], seqs.results[1]])
    expect(plan.data.archivedEntries?.map(e => e.intent)).toEqual(['pnpm test:auth', '打包前端产物'])

    commit(session, plan)
    const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
    const summaryText = summary?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    expect(summaryText).toContain('<acc-archives>')
    expect(summaryText).toContain(`seq=${seqs.results[0]} bash`)
    expect(summaryText).toContain('[pnpm test:auth]')
    expect(summaryText).toContain('[打包前端产物]')

    const afterFold = foldOf(session)
    expect(afterFold.archivedSeqs).toEqual([seqs.results[0], seqs.results[1]])

    // 1) {} 列目录（最新在前，包含调用意图）。
    const listed = await recallArchivedTool(session, afterFold, {})
    expect(listed).toContain('2 total, newest first')
    expect(listed).toContain('[pnpm test:auth]')
    expect(listed).toContain('[打包前端产物]')
    expect(listed.indexOf(`seq=${seqs.results[1]}`)).toBeLessThan(listed.indexOf(`seq=${seqs.results[0]}`))

    // 2) { queries } 扩词 + 中文 2-gram + 元信息加权 BM25 检索。
    const searched = await recallArchivedTool(session, afterFold, {
      queries: ['connection refused', 'ECONNREFUSED', '连接超时'],
    })
    expect(searched).toContain(`seq=${seqs.results[0]}`)
    expect(searched).toContain('@offset=')
    expect(searched).not.toContain(`seq=${seqs.results[1]}`)

    const byIntent = await recallArchivedTool(session, afterFold, { queries: ['前端产物'] })
    expect(byIntent).toContain(`seq=${seqs.results[1]}`)

    // 3) { seq, queries } 单归档内定位。
    const located = await recallArchivedTool(session, afterFold, { seq: seqs.results[0]!, queries: ['5432'] })
    expect(located).toContain('@offset=')
    expect(located).toContain('5432')

    // 4) { seq, offset, limit } 分页无损精读。
    const first = await recallArchivedTool(session, afterFold, { seq: seqs.results[0]!, offset: 0, limit: 40 })
    expect(first).toContain('truncated; call recall_archived_tool')
    expect(first).toContain('auth test log')
    const full = await recallArchivedTool(session, afterFold, { seq: seqs.results[0]!, offset: 0, limit: 4_000 })
    expect(full).toContain(authLog)

    // 非白名单 seq 拒绝访问。
    await expect(recallArchivedTool(session, afterFold, { seq: seqs.results[2]! })).rejects.toMatchObject({
      code: 'ACC_ARCHIVE_NOT_FOUND',
    })

    // 兼容旧记录：只有 archivedSeqs 没有 archivedEntries 也能正常列目录与检索。
    const legacyFold = { ...afterFold, archivedEntries: [] }
    const legacyList = await recallArchivedTool(session, legacyFold, {})
    expect(legacyList).toContain(`seq=${seqs.results[0]}`)
  })

  it('upgrades stubbed large tool results into archived tombstones with seq and intent', async () => {
    const session = createSession('archive-stub')
    writeSystem(session)
    const large = bigOutput('api response', 'Error: rate limit 429\n')
    const seqs = writeTurn(session, 1, {
      tools: [
        ['fetch', large, '{"url":"https://api.example.com/jobs"}'],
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
      intent: 'https://api.example.com/jobs',
      rawBytes: Buffer.byteLength(large, 'utf8'),
      brief: 'Error: rate limit 429',
    })
    expect(stubMessage?.content).toEqual([{ type: 'text', text: expectedStub }])
    const summary = session.deriveMessages().find(message => message.source.kind === 'acc-summary')
    const summaryText = summary?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    expect(summaryText).not.toContain('<acc-archives>')

    const { rows } = extractSessionAccStats(session.header, await session.readEvents())
    expect(rows).toHaveLength(1)
    expect(rows[0]?.archivedToolCount).toBe(1)
    expect(rows[0]?.archivedRawBytes).toBe(Buffer.byteLength(large, 'utf8'))
    expect(rows[0]?.archivedTombBytes).toBe(Buffer.byteLength(expectedStub, 'utf8'))
  })

  it('exposes recall_archived_tool and prompt addendum only when enabled', async () => {
    const off = await mountAcc([], { config: { losslessToolArchive: false } })
    const offAgent = await off.agent('arch-off-agent')
    const offTools = off.ctx.tools.getAll(offAgent).map(tool => tool.name)
    expect(offTools).toContain('context_status')
    expect(offTools).toContain('compress_context')
    expect(offTools).not.toContain('recall_archived_tool')
    const offPrompt = await off.ctx.systemPrompt.assemble({ agent: offAgent, scope: offAgent })
    expect(offPrompt.sections.find(section => section.name === 'acc:context-budget')?.text).toBe(ACC_CONTEXT_BUDGET_PROMPT)

    const on = await mountAcc([], { config: { losslessToolArchive: true } })
    const onAgent = await on.agent('arch-on-agent')
    const onTools = on.ctx.tools.getAll(onAgent).map(tool => tool.name)
    expect(onTools).toContain('recall_archived_tool')
    const onPrompt = await on.ctx.systemPrompt.assemble({ agent: onAgent, scope: onAgent })
    expect(onPrompt.sections.find(section => section.name === 'acc:context-budget')?.text).toBe(
      `${ACC_CONTEXT_BUDGET_PROMPT}${ACC_ARCHIVE_PROMPT_ADDENDUM}`,
    )
  })

  it('bumps fold projection stateVersion to 5 and validates archivedEntries schema', () => {
    expect(accFoldProjectionDefinition.stateVersion).toBe(5)
    const init = accFoldProjectionDefinition.init()
    expect(init.archivedSeqs).toEqual([])
    expect(init.archivedEntries).toEqual([])
    const s = SessionSeq(12)
    expect(accFoldProjectionDefinition.stateSchema.parse({
      ...init,
      archivedSeqs: [s],
      archivedEntries: [{ seq: s, tool: 'bash', intent: 'pnpm test', rawBytes: 1024, brief: 'FAIL' }],
    }).archivedEntries).toEqual([{ seq: s, tool: 'bash', intent: 'pnpm test', rawBytes: 1024, brief: 'FAIL' }])
  })
})
