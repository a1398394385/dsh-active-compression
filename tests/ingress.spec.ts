import { describe, expect, it, vi } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createToolResultMessage, type ContentBlock, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { recallArchivedTool } from '../src/archive.ts'
import {
  ACC_INGRESS_MAX_RETAIN_RATIO,
  ACC_INGRESS_MIN_NET_SAVINGS,
  ACC_INGRESS_PREVIEW_MARKER,
  INGRESS_EXCLUDED_TOOLS,
  alreadySpilledByHost,
  buildIngressBodyPreview,
  captureShellTerminalValue,
  extractTerminalMarkers,
  formatIngressPreview,
  isIngressPreviewText,
  offloadPendingIngressResults,
  resolveIngressArchiveEntry,
  type ShellTerminalValue,
} from '../src/ingress.ts'
import { pricing } from '../src/measure.ts'
import { ACC_COMPRESS_RECORD_TYPE, ACC_INGRESS_ARCHIVE_RECORD_TYPE, accIngressArchiveDataSchema } from '../src/projection.ts'
import { accFoldProjectionDefinition } from '../src/rebuild.ts'
import { createSession, foldOf, must, writeSystem, writeTurn } from './support.ts'

function makeExec(overrides: Partial<ToolExecution> = {}): Readonly<ToolExecution> {
  const callId = brandString<ToolCallId>('call-ingress-1')
  const controller = new AbortController()
  return {
    callId,
    rootCallId: callId,
    name: 'bash',
    arguments: { command: 'pnpm test' },
    signal: controller.signal,
    token: Symbol('exec') as ToolExecutionToken,
    ...overrides,
  }
}

function okResult(text: string, value: ToolExecutionResult['value'] = { kind: 'foreground', exitCode: 0 }): Readonly<ToolExecutionResult> {
  return {
    isError: false,
    value,
    content: [{ type: 'text', text }],
  }
}

function errResult(text: string): Readonly<ToolExecutionResult> {
  return {
    isError: true,
    error: { message: 'command failed' },
    content: [{ type: 'text', text }],
  }
}

function largeLines(count: number, prefix = 'log line', fill = 'payload'): string {
  return Array.from({ length: count }, (_, idx) => `${prefix} #${idx + 1}: ${fill}`).join('\n')
}

describe('ingress offload preview & filtering', () => {
  it('builds structured previews for JSON arrays, JSON objects, and NDJSON when not an error', () => {
    const arr = Array.from({ length: 120 }, (_, i) => ({ id: i, name: `item-${i}`, detail: 'x'.repeat(30) }))
    const arrPreview = buildIngressBodyPreview(JSON.stringify(arr), false)
    expect(arrPreview).toContain('JSON array (120 items)')
    expect(arrPreview).toContain('First: {"id":0,"name":"item-0"')
    expect(arrPreview).toContain('Last: {"id":119,"name":"item-119"')

    // 长度超过 600 chars 的单条数组元素会被截断。
    const hugeItem = { id: 0, payload: 'a'.repeat(800) }
    const hugeArrPreview = buildIngressBodyPreview(JSON.stringify([hugeItem]), false)
    expect(hugeArrPreview).toContain('JSON array (1 items)')
    expect(hugeArrPreview).not.toContain('\nLast:')
    const firstLine = hugeArrPreview.split('\n')[1]!
    expect(firstLine.length).toBeLessThanOrEqual('First: '.length + 600)
    expect(firstLine.endsWith('…')).toBe(true)

    // 超过 32 个键的 JSON 对象：最多列 32 个键且 keys 行不超过预算。
    const bigObj: Record<string, unknown> = {}
    for (let i = 0; i < 40; i++) bigObj[`field_name_${i}`] = i
    bigObj.blob = 'z'.repeat(1500)
    const objPreview = buildIngressBodyPreview(JSON.stringify(bigObj, null, 2), false)
    expect(objPreview).toContain('JSON object (41 keys):')
    expect(objPreview).toContain('(+9 more)')
    expect(objPreview).toContain('\nSample: ')
    const keysLine = objPreview.split('\n')[0]!
    expect(keysLine.length).toBeLessThanOrEqual('JSON object (41 keys): '.length + 500)

    // NDJSON：首尾均抽样为对象并汇总键名。
    const ndjsonLines = Array.from({ length: 40 }, (_, i) =>
      JSON.stringify({ idx: i, level: i % 2 === 0 ? 'info' : 'warn', msg: `entry-${i}` }),
    ).join('\n')
    const ndjsonPreview = buildIngressBodyPreview(ndjsonLines, false)
    expect(ndjsonPreview).toContain('NDJSON (40 records) keys: idx, level, msg')
    expect(ndjsonPreview).toContain('First: {"idx":0,')
    expect(ndjsonPreview).toContain('Last: {"idx":39,')

    // 混杂 NDJSON：100 行中第 50 行为报错行其余为 JSON 对象时，回退首尾摘录并标注 [first error @ line 50]。
    const mixedLines = Array.from({ length: 100 }, (_, i) =>
      i === 49
        ? 'Error: ENOENT missing manifest /tmp/manifest.json'
        : JSON.stringify({ idx: i, status: 'ok' }),
    ).join('\n')
    const mixedPreview = buildIngressBodyPreview(mixedLines, false)
    expect(mixedPreview).not.toContain('NDJSON (100 records)')
    expect(mixedPreview).toContain('[first error @ line 50] Error: ENOENT missing manifest /tmp/manifest.json')
    expect(mixedPreview).toContain('[... omitted lines 26–70 ...]')

    // 超过 NDJSON_MAX_LINES (5000) 时直接走首尾摘录。
    const hugeNdjson = Array.from({ length: 5_005 }, (_, i) => JSON.stringify({ i })).join('\n')
    const hugeNdjsonPreview = buildIngressBodyPreview(hugeNdjson, false)
    expect(hugeNdjsonPreview).not.toContain('NDJSON (')
    expect(hugeNdjsonPreview).toContain('[... omitted lines')
  })

  it('skips JSON folding on error results and preserves head, tail, and first error line', () => {
    const errorJson = JSON.stringify({ ok: false, error: 'Error: EACCES permission denied', pad: 'x'.repeat(2500) })
    const preview = buildIngressBodyPreview(errorJson, true)
    expect(preview).not.toContain('JSON object (')
    expect(preview).toContain('[... omitted lines 1–1 (edges clipped) ...]')

    // 中间出现首条错误行时精确定位并补充 `[first error @ line N]`。
    const lines = Array.from({ length: 80 }, (_, i) => {
      if (i === 39) return 'step 40 failed: ENOENT no such file /tmp/missing.txt'
      if (i === 55) return 'Error: secondary failure later'
      return `step ${i + 1}: ok`
    })
    const logPreview = buildIngressBodyPreview(lines.join('\n'), false)
    expect(logPreview).toContain('[first error @ line 40] step 40 failed: ENOENT no such file /tmp/missing.txt')
    expect(logPreview).not.toContain('[first error @ line 56]')
    expect(logPreview).toContain('[... omitted lines 26–50 ...]')
  })

  it('avoids duplicating an error line already intact in head or tail, but emits when truncated out', () => {
    // 1) 错误行完整落在头部前 25 行时，不重复追加 `[first error @ line ...]`。
    const headHit = Array.from({ length: 70 }, (_, i) => i === 2 ? 'Error: early failure' : `line ${i + 1}`)
    const headPreview = buildIngressBodyPreview(headHit.join('\n'), false)
    expect(headPreview).not.toContain('[first error @ line')
    expect(headPreview).toContain('Error: early failure')

    // 2) 错误行完整落在尾部后 30 行时，不重复追加 `[first error @ line ...]`。
    const tailHit = Array.from({ length: 70 }, (_, i) => i === 60 ? 'TypeError: bad tail' : `line ${i + 1}`)
    const tailPreview = buildIngressBodyPreview(tailHit.join('\n'), false)
    expect(tailPreview).not.toContain('[first error @ line')
    expect(tailPreview).toContain('TypeError: bad tail')

    // 3) 错误行位于第 1 行但被头部 1400 字符硬截断在命中点之前时，仍补充首错误定位行。
    const longFirstLine = `${'a'.repeat(1450)} panic: out of memory ${'b'.repeat(2000)}`
    const truncatedPreview = buildIngressBodyPreview(longFirstLine, false)
    expect(truncatedPreview).toContain('[first error @ line 1]')
    expect(truncatedPreview).toContain('panic: out of memory')
    expect(truncatedPreview).toContain('[... omitted lines 1–1 (edges clipped) ...]')

    // 4) 若长行的命中点已经保留在头部截断前缀内，不重复追加。
    const keptInHead = `fatal: immediate failure ${'a'.repeat(3500)}`
    const keptPreview = buildIngressBodyPreview(keptInHead, false)
    expect(keptPreview).not.toContain('[first error @ line 1]')
  })

  it('reports accurate omitted line range with edges clipped when long head lines truncate before 25 lines', () => {
    const lines = Array.from({ length: 60 }, (_, i) =>
      i < 3 ? `head-${i + 1}:${'x'.repeat(500)}` : `line-${i + 1}`,
    )
    const preview = buildIngressBodyPreview(lines.join('\n'), false)
    expect(preview).toContain('[... omitted lines 3–30 (edges clipped) ...]')
    expect(preview).not.toContain('26–30')
  })

  it('extracts terminal markers faithfully per DSH renderResult contract without reordering stdout', () => {
    const raw = 'stdout line 1\nstdout line 2\n[sandbox: seatbelt]\n[exit code: 2]\n\n'
    const extracted = extractTerminalMarkers('bash', okResult(raw, { kind: 'foreground', exitCode: 2, sandbox: { denied: true, mode: 'read-only' } }), raw)
    expect(extracted.body).toBe('stdout line 1\nstdout line 2')
    expect(extracted.markers).toEqual(['[sandbox: seatbelt]', '[exit code: 2]'])

    // 输出文本里没有 `[exit code:` 但 foreground result.value 带非零 exitCode 时自动补到末尾。
    const noMarker = 'build failed cleanly'
    const inferred = extractTerminalMarkers('pwsh', okResult(noMarker, { kind: 'foreground', exitCode: 3 }), noMarker)
    expect(inferred.body).toBe('build failed cleanly')
    expect(inferred.markers).toEqual(['[exit code: 3]'])

    // exitCode === 0 或非 shell 工具不补退出码；isError 为 true 时也不补。
    expect(extractTerminalMarkers('bash', okResult(noMarker, { kind: 'foreground', exitCode: 0 }), noMarker).markers).toEqual([])
    expect(extractTerminalMarkers('web_fetch', okResult(noMarker, { kind: 'foreground', exitCode: 1 }), noMarker).markers).toEqual([])
    expect(extractTerminalMarkers('bash', errResult(noMarker), noMarker).markers).toEqual([])

    // 1) 结构化 signal 结果且 stdout 末行恰好含字面 [exit code: 7]：只剥离信号标记，绝不剥离或重排字面退出码。
    const signalWithLiteralExit = 'stdout\n[exit code: 7]\n[killed by signal: SIGTERM]'
    const signalExtracted = extractTerminalMarkers(
      'bash',
      okResult(signalWithLiteralExit, { kind: 'foreground', exitCode: null, signal: 'SIGTERM' }),
      signalWithLiteralExit,
    )
    expect(signalExtracted.body).toBe('stdout\n[exit code: 7]')
    expect(signalExtracted.markers).toEqual(['[killed by signal: SIGTERM]'])

    // 2) 无结构化 result.value 时同样互斥剥离主终态，绝不把 stdout 中字面 [exit code: 7] 移到信号后面。
    const unstructuredSignal = extractTerminalMarkers('custom_runner', { isError: false, content: [{ type: 'text', text: signalWithLiteralExit }] }, signalWithLiteralExit)
    expect(unstructuredSignal.body).toBe('stdout\n[exit code: 7]')
    expect(unstructuredSignal.markers).toEqual(['[killed by signal: SIGTERM]'])

    // 3) exitCode === 0 但 stdout 末行含字面 [exit code: 7]：保留在正文，不误剥。
    const zeroWithLiteralExit = 'stdout\n[exit code: 7]'
    const zeroExtracted = extractTerminalMarkers('bash', okResult(zeroWithLiteralExit, { kind: 'foreground', exitCode: 0 }), zeroWithLiteralExit)
    expect(zeroExtracted.body).toBe(zeroWithLiteralExit)
    expect(zeroExtracted.markers).toEqual([])

    // 4) 后台提升 shell 与其它终态标记。
    const promotedRaw = 'partial\n[still running after 5000ms; moved to background job job-9]'
    expect(extractTerminalMarkers('bash', okResult(promotedRaw, { kind: 'promoted', jobId: 'job-9', timeoutMs: 5000 }), promotedRaw)).toEqual({
      body: 'partial',
      markers: ['[still running after 5000ms; moved to background job job-9]'],
    })

    const timeoutRaw = 'partial\n[timed out after 3000ms]\n[killed by signal: SIGTERM]'
    const timeoutExtracted = extractTerminalMarkers(
      'shell',
      okResult(timeoutRaw, { kind: 'foreground', exitCode: null, signal: 'SIGTERM', timedOut: true, timeoutMs: 3000 }),
      timeoutRaw,
    )
    expect(timeoutExtracted.body).toBe('partial')
    expect(timeoutExtracted.markers).toEqual(['[timed out after 3000ms]', '[killed by signal: SIGTERM]'])
    const unstructuredTimeout = extractTerminalMarkers('custom_tool', { isError: false, content: [{ type: 'text', text: timeoutRaw }] }, timeoutRaw)
    expect(unstructuredTimeout).toEqual({ body: 'partial', markers: ['[timed out after 3000ms]', '[killed by signal: SIGTERM]'] })

    // 5) 超时但无信号（exitCode: null, signal: null, timedOut: true）：必须保留 [exit code: null] 在 [timed out] 之后。
    const timedOutNullExitRaw = 'partial\n[timed out after 5000ms]\n[exit code: null]'
    const capturedNullExit = captureShellTerminalValue(
      'bash',
      okResult(timedOutNullExitRaw, { kind: 'foreground', exitCode: null, signal: null, timedOut: true, timeoutMs: 5000 }),
    )
    expect(capturedNullExit).toEqual({
      kind: 'foreground',
      exitCode: null,
      signal: null,
      timedOut: true,
      timeoutMs: 5000,
      sandboxDenied: false,
    })
    expect(extractTerminalMarkers('bash', { isError: false, shellValue: capturedNullExit }, timedOutNullExitRaw)).toEqual({
      body: 'partial',
      markers: ['[timed out after 5000ms]', '[exit code: null]'],
    })
    expect(extractTerminalMarkers('custom_tool', { isError: false }, timedOutNullExitRaw)).toEqual({
      body: 'partial',
      markers: ['[timed out after 5000ms]', '[exit code: null]'],
    })
  })

  it('detects host-spilled outputs and existing ingress previews', () => {
    expect(alreadySpilledByHost('see Full formatted result stored at: /tmp/x.txt')).toBe(true)
    expect(alreadySpilledByHost('tail\n[output truncated; 120KB omitted]')).toBe(true)
    expect(alreadySpilledByHost('tail\n[some output was dropped from memory]')).toBe(true)
    expect(alreadySpilledByHost('Full output saved to: /tmp/out.log\nUse read to inspect')).toBe(true)
    expect(alreadySpilledByHost('... read this file directly for omitted lines.')).toBe(true)
    const preview = formatIngressPreview({
      bodyPreview: 'head',
      lineCount: 100,
      rawBytes: 20_000,
      originalTokens: 5_000,
      previewTokens: 200,
      seq: SessionSeq(12),
      markers: ['[exit code: 1]'],
    })
    expect(isIngressPreviewText(preview)).toBe(true)
    expect(preview).toContain('seq=12')
    expect(preview).toContain('recall_archived_tool({"seq":12')
    expect(alreadySpilledByHost(preview)).toBe(true)
    expect(preview.endsWith('[exit code: 1]')).toBe(true)
    expect(alreadySpilledByHost('plain normal output')).toBe(false)
    expect(resolveIngressArchiveEntry(foldOf(createSession('empty-resolve')), { ingressArchiveSeq: null }, preview)).toBeNull()
  })
})

describe('offloadPendingIngressResults & fold projection', () => {
  it('skips excluded tools, mixed non-text content, disabled threshold, broken fold, and sub-threshold outputs', () => {
    const huge = largeLines(400, 'line', 'x'.repeat(60))

    for (const toolName of INGRESS_EXCLUDED_TOOLS) {
      const session = createSession(`skip-${toolName}`)
      writeSystem(session)
      writeTurn(session, 1, { prompt: 'go', tools: [[toolName, huge]] })
      const count = offloadPendingIngressResults({ session, getFold: () => foldOf(session), minTokens: 500 })
      expect(count).toBe(0)
      expect(foldOf(session).archivedSeqs).toEqual([])
    }

    // 混合含图片块的结果跳过，绝不打乱图文顺序。
    const mixedSession = createSession('skip-mixed')
    writeSystem(mixedSession)
    mixedSession.append('assistant/message', {
      turn: 1,
      step: 1,
      stream: [],
      message: {
        role: 'assistant',
        content: [{ type: 'tool-call', id: brandString<ToolCallId>('c-mix'), name: 'bash', arguments: '{}' }],
        source: { provider: 'acc-test', model: 'acc-mock' },
      },
    }, { surfaceOp: 'append' })
    const imageBlock: ContentBlock = {
      type: 'image',
      attachment: {
        attachmentId: brandString<AttachmentId>('att-img-1'),
        mediaType: 'image/png',
        bytes: 256,
        width: 64,
        height: 64,
      },
    }
    mixedSession.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: brandString<ToolCallId>('c-mix'),
        content: [{ type: 'text', text: huge }, imageBlock, { type: 'text', text: 'after' }],
        isError: false,
      }),
    }, { surfaceOp: 'append' })
    expect(offloadPendingIngressResults({ session: mixedSession, getFold: () => foldOf(mixedSession), minTokens: 500 })).toBe(0)
    expect(foldOf(mixedSession).archivedSeqs).toEqual([])

    // minTokens <= 0 与不完整/已写坏状态跳过。
    const s1 = createSession('skip-other')
    writeSystem(s1)
    writeTurn(s1, 1, { prompt: 'go', tools: [['bash', huge]] })
    expect(offloadPendingIngressResults({ session: s1, getFold: () => foldOf(s1), minTokens: 0 })).toBe(0)
    expect(offloadPendingIngressResults({ session: s1, getFold: () => ({ ...foldOf(s1), expect: 1 }), minTokens: 500 })).toBe(0)
    expect(offloadPendingIngressResults({ session: s1, getFold: () => ({ ...foldOf(s1), broken: true }), minTokens: 500 })).toBe(0)

    // 低于阈值或净省不足 500 时跳过。
    const s2 = createSession('skip-small')
    writeSystem(s2)
    writeTurn(s2, 1, { prompt: 'go', tools: [['bash', 'short output']] })
    expect(offloadPendingIngressResults({ session: s2, getFold: () => foldOf(s2), minTokens: 500 })).toBe(0)

    const marginal = largeLines(20, 'line', 'y'.repeat(30))
    const s3 = createSession('skip-marginal')
    writeSystem(s3)
    writeTurn(s3, 1, { prompt: 'go', tools: [['bash', marginal]] })
    expect(offloadPendingIngressResults({ session: s3, getFold: () => foldOf(s3), minTokens: 100 })).toBe(0)
    expect(ACC_INGRESS_MIN_NET_SAVINGS).toBe(500)
    expect(ACC_INGRESS_MAX_RETAIN_RATIO).toBe(0.85)
    expect(foldOf(s3).archivedSeqs).toEqual([])
  })

  it('replaces oversized tool/result in place on surface, keeps exact previewTokens, and handles reused/special callIds', () => {
    const session = createSession('ingress-offload')
    writeSystem(session)

    const bodyLines = Array.from({ length: 220 }, (_, i) =>
      i === 99
        ? 'Error: TS2345 Argument of type string is not assignable to number'
        : `compile step ${i + 1}: ${'module-output-'.repeat(6)}`,
    )
    const fullText1 = `${bodyLines.join('\n')}\n[exit code: 1]`
    const fullText2 = `${Array.from({ length: 200 }, (_, i) => `round2 line #${i + 1}: ${'second-payload-'.repeat(5)}`).join('\n')}\n[timed out after 5000ms]\n[exit code: null]`

    // 第 1 轮：特殊 callId '__proto__'，验证不依赖对象键映射。
    const t1 = writeTurn(session, 1, {
      prompt: 'run build',
      tools: [['bash', fullText1, '{"description":"Run TypeScript build","command":"pnpm typecheck"}', '__proto__']],
    })
    const origSeq1 = must(t1.results[0])
    const shellTerminals = new Map<SessionSeq, ShellTerminalValue>([
      [origSeq1, { kind: 'foreground', exitCode: 1, signal: null, timedOut: false, sandboxDenied: false }],
    ])
    const count1 = offloadPendingIngressResults({
      session,
      getFold: () => foldOf(session),
      minTokens: 1_000,
      shellTerminals,
    })
    expect(count1).toBe(1)

    const afterFold1 = foldOf(session)
    expect(afterFold1.broken).toBe(false)
    expect(afterFold1.archivedSeqs).toEqual([origSeq1])
    expect(afterFold1.archivedEntries).toEqual([{
      seq: origSeq1,
      tool: 'bash',
      intent: 'Run TypeScript build',
      rawBytes: Buffer.byteLength(fullText1, 'utf8'),
      brief: 'Error: TS2345 Argument of type string is not assignable to number',
    }])

    const previewMsg1 = session.deriveMessages().findLast(m => m.role === 'tool')!
    const previewText1 = previewMsg1.content[0]?.type === 'text' ? previewMsg1.content[0].text : ''
    expect(previewText1).toContain(ACC_INGRESS_PREVIEW_MARKER)
    expect(previewText1).toContain(`seq=${origSeq1}`)
    expect(previewText1).toContain('[first error @ line 100] Error: TS2345')
    expect(previewText1.endsWith('[exit code: 1]')).toBe(true)

    const recordEvent1 = session.snapshotEvents().findLast(e => pluginRecordOf(e)?.type === ACC_INGRESS_ARCHIVE_RECORD_TYPE)!
    const replaceEvent1 = session.snapshotEvents().findLast(e => e.type === 'tool/result')!
    expect(recordEvent1.seq).toBeLessThan(replaceEvent1.seq)
    const parsedRecord1 = accIngressArchiveDataSchema.parse(pluginRecordOf(recordEvent1)?.data)
    expect(parsedRecord1.origSeq).toBe(origSeq1)
    expect(parsedRecord1.previewTokens).toBe(pricing.text(previewText1))
    expect(previewText1).toContain(`~${parsedRecord1.originalTokens}→${parsedRecord1.previewTokens} tokens`)
    expect(afterFold1.nodes.find(n => n.seq === replaceEvent1.seq)?.ingressArchiveSeq).toBe(origSeq1)

    // 第 2 轮：再次复用同一个 callId '__proto__'，或带空格 callId ' spaced '，互不覆盖且各自锚定唯一 origSeq。
    const t2 = writeTurn(session, 2, {
      prompt: 'run again',
      tools: [['bash', fullText2, '{"command":"pnpm test:slow"}', '__proto__']],
    })
    const origSeq2 = must(t2.results[0])
    expect(origSeq2).not.toBe(origSeq1)
    shellTerminals.set(origSeq2, { kind: 'foreground', exitCode: null, signal: null, timedOut: true, timeoutMs: 5000, sandboxDenied: false })
    const count2 = offloadPendingIngressResults({
      session,
      getFold: () => foldOf(session),
      minTokens: 1_000,
      shellTerminals,
    })
    expect(count2).toBe(1)

    const afterFold2 = foldOf(session)
    expect(afterFold2.archivedSeqs).toEqual([origSeq1, origSeq2])
    const serialized: unknown = JSON.parse(JSON.stringify(afterFold2))
    expect(accFoldProjectionDefinition.stateSchema.parse(serialized)).toEqual(afterFold2)
    const previewMsg2 = session.deriveMessages().findLast(m => m.role === 'tool')!
    const previewText2 = previewMsg2.content[0]?.type === 'text' ? previewMsg2.content[0].text : ''
    expect(previewText2).toContain(`seq=${origSeq2}`)
    expect(previewText2.endsWith('[timed out after 5000ms]\n[exit code: null]')).toBe(true)

    // 验证重放/二次应用不会重复入列。
    const deduped = accFoldProjectionDefinition.apply(afterFold2, recordEvent1)
    expect(deduped.archivedSeqs).toEqual([origSeq1, origSeq2])
    expect(deduped.archivedEntries).toHaveLength(2)
  })

  it('commits archive declaration before surface replace so write failures never leave dead-link previews', async () => {
    const huge = largeLines(220, 'step', 'module-payload-'.repeat(6))

    // 0) 正常提交顺序：先记录 ACC_INGRESS_ARCHIVE_RECORD_TYPE，再提交 tool/result replace。
    const sOrder = createSession('ingress-order')
    writeSystem(sOrder)
    const tOrder = writeTurn(sOrder, 1, { prompt: 'go', tools: [['bash', huge]] })
    const orderOrigSeq = must(tOrder.results[0])
    const prevLogLen = sOrder.snapshotEvents().length
    expect(offloadPendingIngressResults({ session: sOrder, getFold: () => foldOf(sOrder), minTokens: 300 })).toBe(1)
    const appendedTypes = sOrder.snapshotEvents().slice(prevLogLen).map(e => e.type)
    expect(appendedTypes).toEqual([ACC_INGRESS_ARCHIVE_RECORD_TYPE, 'tool/result'])
    expect(foldOf(sOrder).nodes.find(n => n.ingressArchiveSeq === orderOrigSeq)?.ingressArchiveSeq).toBe(orderOrigSeq)

    // 1) 第 1 次写入（appendPluginRecord）失败：尚未调用 tool/result replace，surface 完整保留原文。
    const s1 = createSession('ingress-fail-record')
    writeSystem(s1)
    writeTurn(s1, 1, { prompt: 'go', tools: [['bash', huge]] })
    const warn1 = vi.fn()
    const replaceSpy1 = vi.spyOn(s1, 'append')
    const origDataAppend = ArraySessionData.prototype.append
    const dataSpy = vi.spyOn(ArraySessionData.prototype, 'append').mockImplementation(function (this: ArraySessionData, events: readonly SessionEvent[]) {
      if (events.some(e => e.type === ACC_INGRESS_ARCHIVE_RECORD_TYPE)) throw new Error('disk full on record')
      return origDataAppend.call(this, events)
    })
    try {
      expect(offloadPendingIngressResults({ session: s1, getFold: () => foldOf(s1), minTokens: 300, logger: { warn: warn1 } })).toBe(0)
    } finally {
      dataSpy.mockRestore()
    }
    expect(warn1).toHaveBeenCalledOnce()
    expect(replaceSpy1).not.toHaveBeenCalled()
    expect(s1.deriveMessages().findLast(m => m.role === 'tool')?.content).toEqual([{ type: 'text', text: huge }])

    // 2) 第 1 次写入成功但第 2 次写入（tool/result replace）失败：surface 保留原文且白名单可正常读回，零死链。
    const s2 = createSession('ingress-fail-replace')
    writeSystem(s2)
    const t2 = writeTurn(s2, 1, { prompt: 'go', tools: [['bash', huge]] })
    const origSeq = must(t2.results[0])
    const warn2 = vi.fn()
    const origAppend2 = s2.append.bind(s2)
    vi.spyOn(s2, 'append').mockImplementation(((...args: unknown[]) => {
      if (args[0] === 'tool/result') throw new Error('replace rejected')
      return origAppend2(...args as Parameters<typeof s2.append>)
    }) as typeof s2.append)
    expect(offloadPendingIngressResults({ session: s2, getFold: () => foldOf(s2), minTokens: 300, logger: { warn: warn2 } })).toBe(0)
    expect(warn2).toHaveBeenCalledOnce()
    const fold2 = foldOf(s2)
    expect(fold2.archivedSeqs).toEqual([origSeq])
    expect(s2.deriveMessages().findLast(m => m.role === 'tool')?.content).toEqual([{ type: 'text', text: huge }])
    expect(await recallArchivedTool(s2, fold2, { seq: origSeq, offset: 0, limit: 64_000 })).toContain(huge)
  })

  it('keeps stateVersion 11 and handles invalid, broken, and interleaved ingress records safely', () => {
    expect(accFoldProjectionDefinition.stateVersion).toBe(11)
    const { apply, init } = accFoldProjectionDefinition

    // 非法数据结构静默忽略，不标 broken。
    const badEvent: SessionEvent = JSON.parse(JSON.stringify({
      type: ACC_INGRESS_ARCHIVE_RECORD_TYPE,
      seq: 1,
      time: 0,
      ignorable: true,
      data: { bad: true },
    }))
    const initial = init()
    expect(apply(initial, badEvent)).toBe(initial)

    // 已损坏状态保持粘滞。
    const broken = { ...initial, broken: true }
    expect(apply(broken, badEvent)).toBe(broken)

    // 落在未闭合压缩写入组内部时按破坏写入组处理。
    const session = createSession('ingress-interleaved')
    writeTurn(session, 1, { prompt: 'hi', text: 'ok' })
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, {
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
    })
    appendPluginRecord(session, ACC_INGRESS_ARCHIVE_RECORD_TYPE, {
      origSeq: SessionSeq(0),
      tool: 'bash',
      rawBytes: 100,
      originalTokens: 30,
      previewTokens: 10,
    })
    expect(foldOf(session)).toMatchObject({ expect: 0, broken: true })
  })
})
