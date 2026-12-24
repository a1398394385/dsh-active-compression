/**
 * 轻量 `agent/pre-step` 入站截流：在下次模型请求前对新落盘的超大非只读工具结果就地替换为
 * 结构化或诊断预览，同时在只追加日志中保留原 `tool/result` 事件并登记轻量索引元数据，
 * 兼具无损按需回取能力、终端终态标记保真与外层策略兼容。
 *
 * @module
 */

import type { ToolResultMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import { extractArchiveBrief, extractArchiveIntent, formatArchiveBytes, type AccArchiveEntry } from './archive.ts'
import { ACC_TOOL_NAMES } from './blocks.ts'
import { createPricing, currentRoute } from './measure.ts'
import { ACC_INGRESS_ARCHIVE_RECORD_TYPE } from './projection.ts'
import { toolResultErrorOf, type AccFoldState, type AccNode, type ToolResultRest } from './rebuild.ts'

/** 入站预览尾注标记前缀，用于识别并防止对已截流结果重入。 */
export const ACC_INGRESS_PREVIEW_MARKER = '[ACC ingress preview:'

/** 单次入站截流要求的最少净省 token 数，避免为微弱收益切碎正文。 */
export const ACC_INGRESS_MIN_NET_SAVINGS = 500

/** 预览文本相对原文的最大保留比例上限。 */
export const ACC_INGRESS_MAX_RETAIN_RATIO = 0.85

/** 豁免入站截流的工具名集合（ACC 自身工具、文件读取、编辑与作业控制）。 */
export const INGRESS_EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  'context_status',
  'compress_context',
  'recall_archived_tool',
  'read',
  'read_file',
  'view',
  'fs_read',
  'str_replace_editor',
  'write',
  'edit',
  'todo_write',
  'job_kill',
  'job_list',
])

const SHELL_TOOLS: ReadonlySet<string> = new Set(['bash', 'pwsh', 'shell'])

// 将 panic: 移出词边界外，确保 `panic: runtime` 这类冒号后跟空格的行也能命中。
const DIAGNOSTIC_LINE_RE = /\b(?:Error|ERROR|Exception|FAIL(?:ED)?|fatal|Traceback|ENOENT|EACCES|TS\d+|HTTP [45]\d\d)\b|\bpanic:|exit\s+code\s+[1-9]|退出码/i

const HEAD_MAX_LINES = 25
const HEAD_MAX_CHARS = 1_400
const TAIL_MAX_LINES = 30
const TAIL_MAX_CHARS = 1_600
const ERROR_SNIPPET_MAX_CHARS = 500
const JSON_ARRAY_SAMPLE_MAX_CHARS = 600
const JSON_OBJECT_MAX_KEYS = 32
const JSON_OBJECT_KEYS_MAX_CHARS = 500
const JSON_OBJECT_SAMPLE_MAX_CHARS = 1_200
const NDJSON_MAX_BYTES = 512_000
const NDJSON_MAX_LINES = 5_000
const NDJSON_RECORD_MAX_CHARS = 700

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clipText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`
}

function formatJsonSample(value: unknown, maxChars: number): string {
  const serialized = JSON.stringify(value) ?? 'null'
  return clipText(serialized, maxChars)
}

function formatKeysPreview(keys: readonly string[]): string {
  const limit = Math.min(keys.length, JSON_OBJECT_MAX_KEYS)
  let preview = ''
  let shown = 0
  for (let i = 0; i < limit; i++) {
    const key = keys[i]!
    const candidate = preview === '' ? key : `${preview}, ${key}`
    const remaining = keys.length - (i + 1)
    const suffix = remaining > 0 ? `, … (+${remaining} more)` : ''
    if (candidate.length + suffix.length > JSON_OBJECT_KEYS_MAX_CHARS) {
      if (preview === '') {
        const keyBudget = Math.max(1, JSON_OBJECT_KEYS_MAX_CHARS - suffix.length)
        return `${clipText(key, keyBudget)}${suffix}`
      }
      return `${preview}, … (+${keys.length - shown} more)`
    }
    preview = candidate
    shown += 1
  }
  if (shown < keys.length) {
    const suffix = `, … (+${keys.length - shown} more)`
    return preview.length + suffix.length <= JSON_OBJECT_KEYS_MAX_CHARS
      ? `${preview}${suffix}`
      : `${preview.slice(0, Math.max(0, JSON_OBJECT_KEYS_MAX_CHARS - suffix.length))}${suffix}`
  }
  return preview
}

function tryBuildStructuredPreview(body: string): string | null {
  if (/^\s*\[/.test(body)) {
    try {
      const parsed: unknown = JSON.parse(body)
      if (Array.isArray(parsed)) {
        const lines = [`JSON array (${parsed.length} items)`]
        if (parsed.length > 0) lines.push(`First: ${formatJsonSample(parsed[0], JSON_ARRAY_SAMPLE_MAX_CHARS)}`)
        if (parsed.length > 1) lines.push(`Last: ${formatJsonSample(parsed[parsed.length - 1], JSON_ARRAY_SAMPLE_MAX_CHARS)}`)
        return lines.join('\n')
      }
    } catch {
      // 非完整 JSON 数组时继续尝试后续结构或跌回首尾摘录。
    }
  }

  if (/^\s*\{/.test(body)) {
    try {
      const parsed: unknown = JSON.parse(body)
      if (isPlainRecord(parsed)) {
        const allKeys = Object.keys(parsed)
        if (allKeys.length > 0) {
          return `JSON object (${allKeys.length} keys): ${formatKeysPreview(allKeys)}\nSample: ${body.trimStart().slice(0, JSON_OBJECT_SAMPLE_MAX_CHARS)}`
        }
      }
    } catch {
      // 可能是多行 NDJSON，交由下方逐行检测处理。
    }
  }

  if (Buffer.byteLength(body, 'utf8') <= NDJSON_MAX_BYTES) {
    const nonEmptyLines = body.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
    if (nonEmptyLines.length >= 2 && nonEmptyLines.length <= NDJSON_MAX_LINES) {
      const keys: string[] = []
      const seen = new Set<string>()
      let validNdjson = true
      for (let i = 0; i < nonEmptyLines.length; i += 1) {
        const line = nonEmptyLines[i]!
        // 中间行命中诊断报错时回退到首尾摘录，避免 NDJSON 摘要掩盖 [first error @ line N]。
        if (i > 0 && i < nonEmptyLines.length - 1 && DIAGNOSTIC_LINE_RE.test(line)) {
          return null
        }
        if (!line.startsWith('{')) {
          validNdjson = false
          break
        }
        try {
          const parsed: unknown = JSON.parse(line)
          if (!isPlainRecord(parsed)) {
            validNdjson = false
            break
          }
          for (const key of Object.keys(parsed)) {
            if (!seen.has(key)) {
              seen.add(key)
              keys.push(key)
            }
          }
        } catch {
          validNdjson = false
          break
        }
      }
      if (validNdjson) {
        return [
          `NDJSON (${nonEmptyLines.length} records) keys: ${formatKeysPreview(keys)}`,
          `First: ${clipText(nonEmptyLines[0]!, NDJSON_RECORD_MAX_CHARS)}`,
          `Last: ${clipText(nonEmptyLines[nonEmptyLines.length - 1]!, NDJSON_RECORD_MAX_CHARS)}`,
        ].join('\n')
      }
    }
  }

  return null
}

function extractErrorSnippet(line: string, matchIndex: number): string {
  if (line.length <= ERROR_SNIPPET_MAX_CHARS) return line
  const start = Math.max(0, Math.min(line.length - (ERROR_SNIPPET_MAX_CHARS - 2), matchIndex - 120))
  const windowSize = start > 0 ? ERROR_SNIPPET_MAX_CHARS - 2 : ERROR_SNIPPET_MAX_CHARS - 1
  const end = Math.min(line.length, start + windowSize)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < line.length ? '…' : ''
  return `${prefix}${line.slice(start, end)}${suffix}`
}

/**
 * 检测文本是否已包含 ACC 入站预览标记，避免重复截流。
 * @param text - 待检测文本。
 * @returns 是否为入站截流生成的预览文本。
 */
export function isIngressPreviewText(text: string): boolean {
  return text.includes(ACC_INGRESS_PREVIEW_MARKER)
}

/**
 * 通过折叠节点上的 `ingressArchiveSeq` 指针解析当前工具结果对应的入站归档元数据；
 * 仅当节点由 ACC 入站截流替换生成且正文仍为入站预览时返回，$O(1)$ 防伪造且免疫跨步复用同 `callId`。
 * @param fold - 当前会话的 ACC 折叠状态。
 * @param node - 当前 `tool/result` surface 节点。
 * @param plain - 当前工具结果的纯文本。
 * @param fallbackCall - 可选的调用方工具名与意图兜底。
 * @returns 对应的入站归档元数据，未命中或已被替换时返回 `null`。
 */
export function resolveIngressArchiveEntry(
  fold: AccFoldState,
  node: Pick<AccNode, 'ingressArchiveSeq'>,
  plain: string,
  fallbackCall?: { readonly name: string; readonly intent: string },
): AccArchiveEntry | null {
  const seq = node.ingressArchiveSeq
  if (seq === null || !isIngressPreviewText(plain)) return null
  const meta = fold.archivedEntries.find(entry => entry.seq === seq)
  return {
    seq,
    toolName: meta?.tool ?? fallbackCall?.name ?? 'tool',
    intent: meta?.intent ?? fallbackCall?.intent ?? '',
    rawBytes: meta?.rawBytes ?? Buffer.byteLength(plain, 'utf8'),
    brief: meta?.brief ?? extractArchiveBrief(plain),
  }
}

/** 从 `tools/result` 捕获的 shell 终态结构化快照，用于在 `agent/pre-step` 精准剥离终态标记。 */
export type ShellTerminalValue =
  | {
      readonly kind: 'foreground'
      readonly exitCode: number | null
      readonly signal: string | null
      readonly stopped?: string | undefined
      readonly timedOut: boolean
      readonly timeoutMs?: number | undefined
      readonly sandboxDenied: boolean
    }
  | { readonly kind: 'promoted' }

function extractShellTerminalFromRaw(
  toolName: string,
  isError: boolean,
  value: unknown,
): ShellTerminalValue | undefined {
  if (isError || !SHELL_TOOLS.has(toolName) || !isPlainRecord(value)) return undefined
  if (value.kind === 'promoted') return { kind: 'promoted' }
  if (value.kind !== 'foreground') return undefined
  const exitCode = typeof value.exitCode === 'number' && Number.isSafeInteger(value.exitCode)
    ? value.exitCode
    : null
  const signal = typeof value.signal === 'string' && value.signal !== '' ? value.signal : null
  const stopped = typeof value.stopped === 'string' ? value.stopped : undefined
  const timedOut = value.timedOut === true
  const timeoutMs = typeof value.timeoutMs === 'number' && Number.isFinite(value.timeoutMs)
    ? value.timeoutMs
    : undefined
  const sandboxDenied = isPlainRecord(value.sandbox) && value.sandbox.denied === true
  return {
    kind: 'foreground',
    exitCode,
    signal,
    ...(stopped === undefined ? {} : { stopped }),
    timedOut,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    sandboxDenied,
  }
}

/**
 * 从 `tools/result` 权威工具结果提取 shell 终态结构化快照。
 * @param toolName - 执行的工具名。
 * @param result - 权威工具执行结果。
 * @returns 结构化终态快照；非成功 shell 结果或非已知形态时返回 `undefined`。
 */
export function captureShellTerminalValue(
  toolName: string,
  result: Readonly<ToolExecutionResult>,
): ShellTerminalValue | undefined {
  return extractShellTerminalFromRaw(toolName, result.isError, result.value)
}

/**
 * 检测工具输出是否已被 DSH 宿主、工具自身截断或本模块截流过。
 * @param text - 工具输出文本。
 * @returns 是否应跳过入站截流。
 */
export function alreadySpilledByHost(text: string): boolean {
  return /Full formatted result stored at:/i.test(text)
    || /\[(?:output truncated|some output was dropped from memory)(?:;|\])/i.test(text)
    || /Full output saved to:|read this file directly for omitted lines\./i.test(text)
    || isIngressPreviewText(text)
}

/**
 * 从工具输出末尾严格按 DSH `renderResult` 契约逆序剥离终态标记行，禁止重排标记或误剥 stdout 字面内容。
 * @param toolName - 执行的工具名。
 * @param options - 错误标志与可选结构化终态信息（可直接传 `ToolExecutionResult` 或预捕获的 `shellValue`）。
 * @param text - 拼接后的纯文本输出。
 * @returns 剥离终态标记后的正文与按原序保留的终态标记列表。
 */
export function extractTerminalMarkers(
  toolName: string,
  options: { readonly isError: boolean; readonly value?: unknown; readonly shellValue?: ShellTerminalValue | undefined },
  text: string,
): { body: string; markers: string[] } {
  const lines = text.split('\n')
  let end = lines.length
  while (end > 0 && lines[end - 1]!.trim() === '') {
    end -= 1
  }
  const tailLine = (): string | undefined => {
    if (end <= 0) return undefined
    const line = lines[end - 1]!.replace(/\r$/, '')
    return line.length <= 256 && line.startsWith('[') && line.endsWith(']') ? line : undefined
  }

  const shellValue = options.shellValue ?? extractShellTerminalFromRaw(toolName, options.isError, options.value)
  if (shellValue !== undefined) {
    if (shellValue.kind === 'foreground') {
      const reversedMarkers: string[] = []
      let stripped = false

      if (shellValue.signal !== null) {
        const expected = `[killed by signal: ${shellValue.signal}]`
        if (tailLine() === expected) {
          end -= 1
          stripped = true
        }
        reversedMarkers.push(expected)
      } else if (shellValue.exitCode === null || shellValue.exitCode !== 0) {
        const expected = `[exit code: ${shellValue.exitCode}]`
        if (tailLine() === expected) {
          end -= 1
          stripped = true
        }
        reversedMarkers.push(expected)
      }

      if (shellValue.stopped !== undefined) {
        const expected = `[stopped: ${shellValue.stopped}]`
        if (tailLine() === expected) {
          reversedMarkers.push(expected)
          end -= 1
          stripped = true
        }
      }

      if (shellValue.timedOut && shellValue.timeoutMs !== undefined) {
        const expected = `[timed out after ${shellValue.timeoutMs}ms]`
        if (tailLine() === expected) {
          reversedMarkers.push(expected)
          end -= 1
          stripped = true
        }
      }

      if (shellValue.sandboxDenied) {
        for (let count = 0; count < 2; count += 1) {
          const line = tailLine()
          if (line !== undefined && line.startsWith('[sandbox: ')) {
            reversedMarkers.push(line)
            end -= 1
            stripped = true
          } else {
            break
          }
        }
      }

      const body = stripped ? lines.slice(0, end).join('\n') : text
      return { body, markers: reversedMarkers.reverse() }
    }

    const line = tailLine()
    if (line !== undefined && /^\[still running after \d+ms; moved to background job .+\]$/.test(line)) {
      end -= 1
      return { body: lines.slice(0, end).join('\n'), markers: [line] }
    }
    return { body: text, markers: [] }
  }

  const reversedMarkers: string[] = []
  const primary = tailLine()
  if (
    primary !== undefined
    && (
      /^\[killed by signal: [^\]]+\]$/.test(primary)
      || /^\[exit code: (?:-?\d+|null)\]$/.test(primary)
      || /^\[still running after \d+ms; moved to background job [^\]]+\]$/.test(primary)
    )
  ) {
    reversedMarkers.push(primary)
    end -= 1
  }

  const stopped = tailLine()
  if (stopped !== undefined && /^\[stopped: [^\]]+\]$/.test(stopped)) {
    reversedMarkers.push(stopped)
    end -= 1
  }

  const timedOut = tailLine()
  if (timedOut !== undefined && /^\[timed out after \d+ms\]$/.test(timedOut)) {
    reversedMarkers.push(timedOut)
    end -= 1
  }

  const sandbox = tailLine()
  if (sandbox !== undefined && /^\[sandbox: [^\]]+\]$/.test(sandbox)) {
    reversedMarkers.push(sandbox)
    end -= 1
  }

  const body = reversedMarkers.length > 0 ? lines.slice(0, end).join('\n') : text
  return { body, markers: reversedMarkers.reverse() }
}

/**
 * 为工具正文构造入站预览：成功结果优先结构化抽样，否则保留首尾与未在首尾出现过的首条错误行。
 * @param body - 已剥离终态标记的正文。
 * @param isError - 工具调用是否失败。
 * @returns 紧凑正文预览。
 */
export function buildIngressBodyPreview(body: string, isError: boolean): string {
  if (!isError) {
    const structured = tryBuildStructuredPreview(body)
    if (structured !== null) return structured
  }

  const lines = body.split('\n')
  const headMaxLines = Math.min(HEAD_MAX_LINES, lines.length)
  let head = ''
  let headCompleteCount = 0
  let headTruncatedIdx = -1
  let headTruncatedKept = 0
  for (let i = 0; i < headMaxLines; i++) {
    const line = lines[i]!
    const sep = i === 0 ? '' : '\n'
    if (head.length + sep.length + line.length <= HEAD_MAX_CHARS) {
      head += sep + line
      headCompleteCount = i + 1
    } else {
      const remaining = HEAD_MAX_CHARS - head.length - sep.length
      if (remaining > 0) {
        head += sep + line.slice(0, remaining)
        headTruncatedIdx = i
        headTruncatedKept = remaining
      }
      break
    }
  }

  const tailStart = Math.max(0, lines.length - TAIL_MAX_LINES)
  let tail = ''
  let tailCompleteStart = lines.length
  let tailTruncatedIdx = -1
  let tailTruncatedStartOffset = 0
  for (let i = lines.length - 1; i >= tailStart; i--) {
    const line = lines[i]!
    const sep = i === lines.length - 1 ? '' : '\n'
    if (tail.length + sep.length + line.length <= TAIL_MAX_CHARS) {
      tail = line + sep + tail
      tailCompleteStart = i
    } else {
      const remaining = TAIL_MAX_CHARS - tail.length - sep.length
      if (remaining > 0) {
        const startOffset = line.length - remaining
        tail = line.slice(startOffset) + sep + tail
        tailTruncatedIdx = i
        tailTruncatedStartOffset = startOffset
      }
      break
    }
  }

  if (headCompleteCount >= tailCompleteStart) {
    return body
  }

  let errorIdx = -1
  let errorMatch: RegExpExecArray | null = null
  for (let i = 0; i < lines.length; i++) {
    const match = DIAGNOSTIC_LINE_RE.exec(lines[i]!)
    if (match !== null) {
      errorIdx = i
      errorMatch = match
      break
    }
  }

  let firstErrorLine: string | null = null
  if (errorIdx >= 0 && errorMatch !== null) {
    const matchStart = errorMatch.index
    const matchEnd = matchStart + errorMatch[0].length
    const inHead = errorIdx < headCompleteCount
      || (errorIdx === headTruncatedIdx && matchEnd <= headTruncatedKept)
    const inTail = errorIdx >= tailCompleteStart
      || (errorIdx === tailTruncatedIdx && matchStart >= tailTruncatedStartOffset)
    if (!inHead && !inTail) {
      firstErrorLine = `[first error @ line ${errorIdx + 1}] ${extractErrorSnippet(lines[errorIdx]!, matchStart)}`
    }
  }

  const omittedStart = headCompleteCount + 1
  const omittedEnd = tailCompleteStart
  const edgesClipped = headTruncatedIdx !== -1 || tailTruncatedIdx !== -1
  const omittedMarker = omittedStart <= omittedEnd
    ? `[... omitted lines ${omittedStart}–${omittedEnd}${edgesClipped ? ' (edges clipped)' : ''} ...]`
    : '[... middle omitted ...]'

  return [
    head,
    ...(firstErrorLine === null ? [] : [firstErrorLine]),
    omittedMarker,
    tail,
  ].join('\n')
}

/**
 * 拼装带入站预览尾注与终端终态标记的完整替代文本（以原始事件 `seq` 锚定归档）。
 * @param options - 预览正文、体积与估算 token 统计、原始 `tool/result` 事件 seq 与终态标记。
 * @returns 替代原文本块的预览字符串。
 */
export function formatIngressPreview(options: {
  bodyPreview: string
  lineCount: number
  rawBytes: number
  originalTokens: number
  previewTokens: number
  seq: SessionSeq
  markers: readonly string[]
}): string {
  const saved = Math.max(0, options.originalTokens - options.previewTokens)
  const searchCall = `recall_archived_tool(${JSON.stringify({ seq: options.seq, queries: ['...'] })})`
  const readCall = `recall_archived_tool(${JSON.stringify({ seq: options.seq, offset: 0 })})`
  const notice = `${ACC_INGRESS_PREVIEW_MARKER} ${options.lineCount} lines, ${formatArchiveBytes(options.rawBytes)}, ~${options.originalTokens}→${options.previewTokens} tokens (saved ~${saved}). Full verbatim output archived at seq=${options.seq} — call ${searchCall} to search or ${readCall} to read.]`
  const parts = options.bodyPreview === '' ? [notice] : [options.bodyPreview, notice]
  if (options.markers.length > 0) parts.push(options.markers.join('\n'))
  return parts.join('\n')
}

/** `offloadPendingIngressResults` 的入参。 */
export interface IngressOffloadRunOptions {
  readonly session: Session
  readonly getFold: () => AccFoldState
  readonly minTokens: number
  readonly model?: string | undefined
  readonly shellTerminals?: Map<SessionSeq, ShellTerminalValue> | undefined
  readonly logger?: { warn(message: string): void } | undefined
}

interface PendingIngressCandidate {
  readonly origSeq: SessionSeq
  readonly rest: ToolResultRest
  readonly message: ToolResultMessage
  readonly toolName: string
  readonly argumentsText: string
}

/**
 * 在发送下一轮模型请求前（`agent/pre-step`），对最后一条 `assistant/message` 之后尚未发给模型的
 * 新大体积纯文本 `tool/result` 节点原地执行 `surfaceOp: replace` 截流并写入轻量归档索引。
 * @param options - 会话、折叠态读取器、阈值、可选模型、预捕获 shell 终态与日志器。
 * @returns 本次实际替换归档的工具结果条数。
 */
export function offloadPendingIngressResults(options: IngressOffloadRunOptions): number {
  if (options.minTokens <= 0) return 0
  const initialFold = options.getFold()
  if (initialFold.broken || initialFold.expect > 0) return 0

  const liveNodes = initialFold.nodes.filter(node => !node.empty)
  const messages = options.session.deriveMessages()
  if (liveNodes.length !== messages.length) return 0

  let lastAssistantIdx = -1
  for (let i = liveNodes.length - 1; i >= 0; i -= 1) {
    if (liveNodes[i]!.role === 'assistant') {
      lastAssistantIdx = i
      break
    }
  }
  if (lastAssistantIdx === -1) return 0

  const assistantMsg = messages[lastAssistantIdx]
  if (assistantMsg === undefined || assistantMsg.role !== 'assistant') return 0
  const callsById = new Map<string, Array<{ name: string; arguments: string }>>()
  for (const block of assistantMsg.content) {
    if (block.type === 'tool-call') {
      let queue = callsById.get(block.id)
      if (queue === undefined) {
        queue = []
        callsById.set(block.id, queue)
      }
      queue.push({ name: block.name, arguments: block.arguments })
    }
  }

  const accCallIds = new Set(initialFold.accCallIds)
  const candidates: PendingIngressCandidate[] = []
  for (let i = lastAssistantIdx + 1; i < liveNodes.length; i += 1) {
    const node = liveNodes[i]!
    const message = messages[i]!
    if (node.role !== 'tool' || message.role !== 'tool' || node.stub || node.ingressArchiveSeq !== null || node.result === null) {
      continue
    }
    const call = callsById.get(message.toolCallId)?.shift()
    if (call === undefined || INGRESS_EXCLUDED_TOOLS.has(call.name) || ACC_TOOL_NAMES.has(call.name) || accCallIds.has(message.toolCallId)) {
      options.shellTerminals?.delete(node.seq)
      continue
    }
    candidates.push({
      origSeq: node.seq,
      rest: node.result,
      message,
      toolName: call.name,
      argumentsText: call.arguments,
    })
  }
  if (candidates.length === 0) return 0

  const activePricing = createPricing(options.model ?? currentRoute(options.session)?.model)
  let offloadedCount = 0

  for (const cand of candidates) {
    const shellValue = options.shellTerminals?.get(cand.origSeq)
    options.shellTerminals?.delete(cand.origSeq)

    const curFold = options.getFold()
    if (curFold.broken || curFold.expect > 0) break

    // 混合含图片或其他非文本块时直接放行，避免破坏图文顺序或丢失附件位置。
    if (cand.message.content.length === 0 || cand.message.content.some(block => block.type !== 'text')) continue
    const text = cand.message.content.map(block => block.type === 'text' ? block.text : '').join('\n')
    if (text === '' || alreadySpilledByHost(text)) continue

    const rawBytes = Buffer.byteLength(text, 'utf8')
    // UTF-8 字节数加上文本块结构开销（BLOCK_OVERHEAD = 4）构成精确 token 上界，可先以低开销过滤短文本。
    if (rawBytes + 4 <= options.minTokens) continue

    const originalTokens = activePricing.text(text)
    if (originalTokens <= options.minTokens) continue

    const isError = cand.message.isError === true || cand.rest.error !== null
    const { body, markers } = extractTerminalMarkers(cand.toolName, { isError, shellValue }, text)
    const bodyPreview = buildIngressBodyPreview(body, isError)
    const lineCount = text.split('\n').length

    const render = (tokens: number): string => formatIngressPreview({
      bodyPreview,
      lineCount,
      rawBytes,
      originalTokens,
      previewTokens: tokens,
      seq: cand.origSeq,
      markers,
    })
    let previewTokens = 0
    let previewText = ''
    for (let pass = 0; pass < 3; pass += 1) {
      previewText = render(previewTokens)
      const measured = activePricing.text(previewText)
      if (measured === previewTokens) break
      previewTokens = measured
    }
    previewTokens = activePricing.text(previewText)

    if (
      previewTokens >= originalTokens
      || originalTokens - previewTokens < ACC_INGRESS_MIN_NET_SAVINGS
      || previewTokens > Math.floor(originalTokens * ACC_INGRESS_MAX_RETAIN_RATIO)
    ) {
      continue
    }

    const intent = extractArchiveIntent(cand.argumentsText)
    const brief = extractArchiveBrief(body)
    try {
      // 先提交只追加归档声明再替换表面节点，避免替换成功但白名单未登记的死链窗口。
      if (!curFold.ingressArchiveOrigSeqs.includes(cand.origSeq)) {
        appendPluginRecord(options.session, ACC_INGRESS_ARCHIVE_RECORD_TYPE, {
          origSeq: cand.origSeq,
          tool: cand.toolName,
          ...(intent === '' ? {} : { intent }),
          rawBytes,
          ...(brief === '' ? {} : { brief }),
          originalTokens,
          previewTokens,
        })
      }
      const rest = cand.rest
      options.session.append('tool/result', {
        turn: rest.turn,
        step: rest.step,
        ...(rest.error === null ? {} : { error: toolResultErrorOf(rest.error) }),
        ...(rest.meta === null ? {} : { meta: rest.meta }),
        message: deepFreeze({ ...cand.message, content: [{ type: 'text', text: previewText }] }),
      }, {
        surfaceOp: { op: 'replace', startSeq: cand.origSeq, endSeq: cand.origSeq },
        sourceEventSeqs: [cand.origSeq],
      })
      offloadedCount += 1
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error)
      // 入站截流只作空间优化，失败时保留原始工具结果在 surface，绝不丢弃输出。
      options.logger?.warn(`active-compression: ingress offload failed for ${cand.toolName}: ${detail}`)
    }
  }

  return offloadedCount
}
