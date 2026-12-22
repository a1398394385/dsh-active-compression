/**
 * 可选无损工具结果归档：复用 DSH 只追加会话日志（`session.readEvents`）按 `seq` 原样回取，
 * 不引入外部 SQLite 或 zstd 账本。
 *
 * @module
 */

import type { ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { SessionLogOffset, SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { AccCompactionError } from './error.ts'
import type { AccFoldState } from './rebuild.ts'

/** 触发墓碑/归档索引的最小工具结果文本长度（字符数）。 */
export const ARCHIVE_MIN_CHARS = 512

/** `read_archived_tool` 默认返回的最大字符数。 */
export const ARCHIVE_READ_DEFAULT_LIMIT = 16_000

/** `read_archived_tool` 单次允许返回的最大字符数。 */
export const ARCHIVE_READ_MAX_LIMIT = 64_000

/** 归档行内简短摘要的最大字符数。 */
const BRIEF_MAX_CHARS = 80

/** 优先提取错误、失败与退出码等不可再生诊断行。 */
const IMPORTANT_LINE = /\b(?:Error|ERROR|Traceback|ENOENT|EACCES|FAILED|FAIL|failed|panic|exception)\b|exit\s+code\s+[1-9]|退出码/i

/** 一条被归档的原始工具结果元数据。 */
export interface AccArchiveEntry {
  /** 原始 `tool/result` 事件在会话日志中的 seq。 */
  seq: SessionSeq
  /** 调用该工具时使用的工具名；缺失时为 `tool`。 */
  toolName: string
  /** 原始工具结果文本的 UTF-8 字节数。 */
  rawBytes: number
  /** 一行关键事实摘要。 */
  brief: string
}

/**
 * 提取工具结果消息中的纯文本内容，用于门槛判断与 UTF-8 体积统计。
 * @param message - 工具结果消息。
 * @returns 拼接后的文本。
 */
export function toolResultPlainText(message: ToolResultMessage): string {
  return message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

/**
 * 提取用于回取展示的工具结果内容；非文本块以占位标注保留顺序。
 * @param message - 工具结果消息。
 * @returns 完整可回取文本。
 */
function readableToolResultText(message: ToolResultMessage): string {
  return message.content
    .map(block => block.type === 'text' ? block.text : `[non-text block: ${block.type}]`)
    .join('\n')
}

/**
 * 从工具输出提取一行关键事实（错误/失败行优先，否则取首条非空行）。
 * @param text - 工具输出文本。
 * @returns 折叠空白后的短摘要。
 */
export function extractArchiveBrief(text: string): string {
  const lines = text.split(/\r?\n/)
  let first = ''
  let hit = ''
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (line === '') continue
    if (first === '') first = line
    if (IMPORTANT_LINE.test(line)) {
      hit = line
      break
    }
  }
  const chosen = hit === '' ? first : hit
  const chars = [...chosen]
  return chars.length <= BRIEF_MAX_CHARS ? chosen : `${chars.slice(0, BRIEF_MAX_CHARS - 1).join('')}…`
}

/**
 * 格式化人类与模型易读的字节数。
 * @param bytes - UTF-8 字节数。
 * @returns 紧凑字节字符串。
 */
export function formatArchiveBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  const kb = bytes / 1024
  return kb < 100 ? `${kb.toFixed(1)}KB` : `${Math.round(kb)}KB`
}

/**
 * 构造留存在残桩槽位中的轻量墓碑文本（仅在 calling assistant 节点本就留存时使用）。
 * @param entry - 归档元数据。
 * @returns 残桩墓碑文本。
 */
export function formatArchiveStub(entry: AccArchiveEntry): string {
  const size = formatArchiveBytes(entry.rawBytes)
  const brief = entry.brief === '' ? '' : ` — ${entry.brief}`
  return `[Archived tool result: seq=${entry.seq} ${entry.toolName} (${size})${brief}. Call read_archived_tool(seq=${entry.seq}) if you need the original output.]`
}

/**
 * 构造 `<acc-archives>` 索引段中的单行条目（用于 calling assistant 已整节点移除的归档）。
 * @param entry - 归档元数据。
 * @returns 单行索引文本。
 */
export function formatArchiveIndexLine(entry: AccArchiveEntry): string {
  const size = formatArchiveBytes(entry.rawBytes)
  const brief = entry.brief === '' ? '' : ` — ${entry.brief}`
  return `- seq=${entry.seq} ${entry.toolName} (${size})${brief}`
}

/**
 * 把本轮新归档的已移除工具结果渲染为 `<acc-archives>` 段；无条目时返回空串。
 * @param entries - 本轮被整节点移除且已归档的工具结果。
 * @returns XML 索引段文本，或空串。
 */
export function renderArchiveSection(entries: readonly AccArchiveEntry[]): string {
  if (entries.length === 0) return ''
  return [
    '<acc-archives>',
    'Archived tool results folded above (use read_archived_tool(seq) for exact original output when non-reproducible):',
    ...entries.map(formatArchiveIndexLine),
    '</acc-archives>',
  ].join('\n')
}

/**
 * 按原始事件 seq 无损读取当前会话中已归档的工具结果，支持字符切片分页。
 * @param session - 当前会话。
 * @param fold - 当前会话的 ACC 折叠状态（提供已归档 seq 白名单）。
 * @param seq - 原始 `tool/result` 事件 seq。
 * @param offset - 起始字符偏移；默认 0。
 * @param limit - 本次最大返回字符数；默认 16000，上限 64000。
 * @returns 带元信息头部的原始输出切片。
 * @throws {@link AccCompactionError} `ACC_ARCHIVE_NOT_FOUND`：seq 未归档或对应事件不是工具结果。
 */
export async function readArchivedTool(
  session: Session,
  fold: AccFoldState,
  seq: number,
  offset = 0,
  limit = ARCHIVE_READ_DEFAULT_LIMIT,
): Promise<string> {
  if (!Number.isInteger(seq) || seq < 0 || !fold.archivedSeqs.includes(SessionSeq(seq))) {
    throw new AccCompactionError(
      `Archived tool result seq=${seq} was not found in this session's archive list. Pass a seq from <acc-archives> or an archived stub.`,
      'ACC_ARCHIVE_NOT_FOUND',
    )
  }
  const events = await session.readEvents(SessionLogOffset(seq), SessionLogOffset(seq + 1))
  const event = events[0]
  if (event === undefined || event.type !== 'tool/result') {
    throw new AccCompactionError(
      `Session event seq=${seq} is unavailable or is not a tool/result.`,
      'ACC_ARCHIVE_NOT_FOUND',
    )
  }
  const text = readableToolResultText(event.data.message)
  const totalChars = text.length
  const rawBytes = Buffer.byteLength(text, 'utf8')
  const start = Math.max(0, Math.min(totalChars, Math.floor(offset)))
  const size = Math.max(1, Math.min(ARCHIVE_READ_MAX_LIMIT, Math.floor(limit)))
  const end = Math.min(totalChars, start + size)
  const slice = text.slice(start, end)
  const more = end < totalChars
    ? ` (truncated; call read_archived_tool(seq=${seq}, offset=${end}, limit=${size}) for the next chunk)`
    : ''
  const header = `[Archived tool result seq=${seq} callId=${event.data.message.toolCallId} chars=${totalChars} bytes=${rawBytes} range=${start}..${end}${more}]`
  return slice === '' ? `${header}\n(empty)` : `${header}\n${slice}`
}
