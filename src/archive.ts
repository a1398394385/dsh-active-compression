/**
 * 可选无损工具结果归档与召回：复用 DSH 只追加会话日志（`session.readEvents`），
 * 提供带调用意图的目录、纯内存多词 BM25 检索（支持中英混排）与按 `seq` 分页精读。
 *
 * @module
 */

import type { ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { SessionLogOffset, SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { AccCompactionError } from './error.ts'
import type { AccArchiveMeta } from './projection.ts'
import type { AccFoldState } from './rebuild.ts'

/** 触发归档索引/墓碑的最小工具结果文本长度（字符数）。 */
export const ARCHIVE_MIN_CHARS = 512

/** `recall_archived_tool` 精读默认返回的最大字符数。 */
export const ARCHIVE_READ_DEFAULT_LIMIT = 16_000

/** `recall_archived_tool` 精读单次允许返回的最大字符数。 */
export const ARCHIVE_READ_MAX_LIMIT = 64_000

/** 目录模式最多展示的最近归档条数。 */
const ARCHIVE_LIST_MAX_ITEMS = 50

/** 跨归档搜索最多返回的归档条目数。 */
const ARCHIVE_SEARCH_MAX_DOCS = 10

/** 单条归档最多展示的命中片段数（跨归档搜索）。 */
const ARCHIVE_SEARCH_MAX_SNIPPETS_PER_DOC = 3

/** 单归档内定位最多展示的命中片段数。 */
const ARCHIVE_SEARCH_WITHIN_MAX_SNIPPETS = 5

/** 搜索输出总字符上限，避免高频词撑爆上下文。 */
const ARCHIVE_SEARCH_MAX_OUTPUT_CHARS = 8_000

/** 归档行内简短摘要与调用意图的最大字符数。 */
const BRIEF_MAX_CHARS = 80
const INTENT_MAX_CHARS = 80

/** BM25 标准超参数。 */
const BM25_K1 = 1.2
const BM25_B = 0.75

/** 优先提取错误、失败与退出码等不可再生诊断行。 */
const IMPORTANT_LINE = /\b(?:Error|ERROR|Traceback|ENOENT|EACCES|FAILED|FAIL|failed|panic|exception)\b|exit\s+code\s+[1-9]|退出码/i

/** 优先用于概括工具调用意图的 JSON 参数键。 */
const INTENT_KEYS = ['description', 'command', 'cmd', 'url', 'pattern', 'query', 'path', 'filePath', 'file_path', 'target'] as const

const ASCII_WORD_RE = /[a-z0-9_.-]+/g
const ASCII_SPLIT_RE = /[_.-]+/
const CJK_RUN_RE = /[\u3400-\u9fff]+/g

/** 一条被归档的原始工具结果元数据。 */
export interface AccArchiveEntry {
  /** 原始 `tool/result` 事件在会话日志中的 seq。 */
  seq: SessionSeq
  /** 调用该工具时使用的工具名；缺失时为 `tool`。 */
  toolName: string
  /** 紧凑的调用意图（命令/描述/URL/路径等）；无有效参数时为空串。 */
  intent: string
  /** 原始工具结果文本的 UTF-8 字节数。 */
  rawBytes: number
  /** 一行关键事实摘要。 */
  brief: string
}

/** 强压缩替换旧摘要时用于保活的历史归档汇总计数。 */
export interface PriorArchiveSummary {
  /** 本次压缩之前会话中已存在的归档条数。 */
  readonly priorCount: number
  /** 包含本次压缩新归档在内的会话总归档条数。 */
  readonly totalCount: number
}

/** `recall_archived_tool` 的调用参数。 */
export interface RecallArchiveArgs {
  /** 原始 `tool/result` 事件 seq；省略时执行目录列表或跨归档搜索。 */
  seq?: number
  /** 多词/同义词查询列表（推荐由模型扩展中英文近义词与报错码）。 */
  queries?: readonly string[]
  /** 精读时的起始字符偏移；默认 0。 */
  offset?: number
  /** 精读时的最大返回字符数；默认 16000，上限 64000。 */
  limit?: number
}

function truncateChars(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const chars = [...flat]
  return chars.length <= limit ? flat : `${chars.slice(0, limit - 1).join('')}…`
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
 * 从工具调用的原始 JSON 参数提取一行紧凑意图（优先 `description`/`command`/`url`/`pattern`/`path`）。
 * @param argumentsText - `tool-call` 的原始参数文本。
 * @returns 单行意图；无有效信息时返回空串。
 */
export function extractArchiveIntent(argumentsText?: string): string {
  if (argumentsText === undefined) return ''
  const trimmed = argumentsText.trim()
  if (trimmed === '' || trimmed === '{}') return ''
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>
      for (const key of INTENT_KEYS) {
        const value = record[key]
        if (typeof value === 'string' && value.trim() !== '') {
          return truncateChars(value, INTENT_MAX_CHARS)
        }
      }
      return ''
    }
  } catch {
    // 历史参数可能不是合法 JSON；直接退回截断文本作为意图预览。
  }
  return truncateChars(trimmed, INTENT_MAX_CHARS)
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
  return truncateChars(hit === '' ? first : hit, BRIEF_MAX_CHARS)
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

function formatArchiveLabel(entry: Pick<AccArchiveEntry, 'seq' | 'toolName' | 'intent' | 'rawBytes' | 'brief'>): string {
  const size = formatArchiveBytes(entry.rawBytes)
  const intent = entry.intent === '' ? '' : ` [${entry.intent}]`
  const brief = entry.brief === '' ? '' : ` — ${entry.brief}`
  return `seq=${entry.seq} ${entry.toolName} (${size})${intent}${brief}`
}

/**
 * 构造留存在残桩槽位中的轻量墓碑文本（仅在 calling assistant 节点本就留存时使用）。
 * @param entry - 归档元数据。
 * @returns 残桩墓碑文本。
 */
export function formatArchiveStub(entry: AccArchiveEntry): string {
  return `[Archived tool result: ${formatArchiveLabel(entry)}. Call recall_archived_tool(seq=${entry.seq}) for full output.]`
}

/**
 * 构造 `<acc-archives>` 索引段中的单行条目（用于 calling assistant 已整节点移除的归档）。
 * @param entry - 归档元数据。
 * @returns 单行索引文本。
 */
export function formatArchiveIndexLine(entry: AccArchiveEntry): string {
  return `- ${formatArchiveLabel(entry)}`
}

/**
 * 把本轮新归档的已移除工具结果渲染为 `<acc-archives>` 段；强压缩覆盖旧摘要时同步保活历史归档入口。
 * @param entries - 本轮被整节点移除且已归档的非 `read` 工具结果。
 * @param prior - 强压缩时传入的历史归档计数；不存在历史归档或普通压缩时省略。
 * @returns XML 索引段文本，或空串。
 */
export function renderArchiveSection(entries: readonly AccArchiveEntry[], prior?: PriorArchiveSummary): string {
  const priorCount = prior !== undefined && prior.priorCount > 0 ? prior.priorCount : 0
  if (entries.length === 0 && priorCount === 0) return ''
  if (entries.length === 0 && prior !== undefined && priorCount > 0) {
    return [
      '<acc-archives>',
      `Earlier archived tool results remain available (total=${prior.totalCount}; call recall_archived_tool({}) to list or recall_archived_tool({queries:[...]}) to search).`,
      '</acc-archives>',
    ].join('\n')
  }
  return [
    '<acc-archives>',
    'Archived tool results folded above (recall_archived_tool: {} list, {queries:[...]} search, {seq, offset, limit} read):',
    ...entries.map(formatArchiveIndexLine),
    ...(prior !== undefined && priorCount > 0
      ? [`Earlier archived tool results also remain available (${priorCount} earlier, ${prior.totalCount} total; call recall_archived_tool({}) or {queries:[...]}).`]
      : []),
    '</acc-archives>',
  ].join('\n')
}

/**
 * 面向中英混排技术日志的轻量切词器：英文保留完整标识符并拆分 `_`/`-`/`.` 子词，中文生成 2-gram。
 * @param text - 待切词文本。
 * @returns 小写词元列表（保留频次）。
 */
export function tokenizeForSearch(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  ASCII_WORD_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ASCII_WORD_RE.exec(lower)) !== null) {
    const word = match[0]
    if (word.length < 2) continue
    tokens.push(word)
    if (ASCII_SPLIT_RE.test(word)) {
      for (const part of word.split(ASCII_SPLIT_RE)) {
        if (part.length >= 2 && part !== word) tokens.push(part)
      }
    }
  }
  CJK_RUN_RE.lastIndex = 0
  while ((match = CJK_RUN_RE.exec(lower)) !== null) {
    const run = match[0]
    if (run.length === 1) {
      tokens.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.push(run.slice(i, i + 2))
      }
    }
  }
  return tokens
}

function countTerms(tokens: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
  return counts
}

interface SearchSnippet {
  offset: number
  text: string
}

function extractMatchSnippets(
  text: string,
  rawQueries: readonly string[],
  queryTerms: readonly string[],
  maxSnippets: number,
): SearchSnippet[] {
  const lower = text.toLowerCase()
  const needles = [...new Set([
    ...rawQueries.map(q => q.toLowerCase()).filter(q => q.length >= 2),
    ...queryTerms.filter(t => t.length >= 2),
  ])].sort((a, b) => b.length - a.length)

  const hits: Array<{ start: number; end: number }> = []
  for (const needle of needles) {
    let from = 0
    let found = 0
    while (found < 6) {
      const idx = lower.indexOf(needle, from)
      if (idx === -1) break
      hits.push({ start: idx, end: idx + needle.length })
      from = idx + needle.length
      found += 1
    }
    if (hits.length >= 24) break
  }
  if (hits.length === 0) return []
  hits.sort((a, b) => a.start - b.start)

  const merged: Array<{ start: number; end: number }> = []
  for (const hit of hits) {
    const prev = merged.at(-1)
    if (prev !== undefined && hit.start - prev.end < 120) {
      prev.end = Math.max(prev.end, hit.end)
    } else {
      merged.push({ ...hit })
    }
  }

  return merged.slice(0, maxSnippets).map((window) => {
    const start = Math.max(0, window.start - 90)
    const end = Math.min(text.length, window.end + 90)
    const raw = text.slice(start, end).replace(/\s+/g, ' ').trim()
    const prefix = start > 0 ? '…' : ''
    const suffix = end < text.length ? '…' : ''
    return { offset: start, text: `${prefix}${raw}${suffix}` }
  })
}

async function loadArchiveText(session: Session, seq: SessionSeq): Promise<{ text: string; callId: string; rawBytes: number } | null> {
  const events = await session.readEvents(SessionLogOffset(seq), SessionLogOffset(seq + 1))
  const event = events[0]
  if (event === undefined || event.type !== 'tool/result') return null
  const text = readableToolResultText(event.data.message)
  return { text, callId: event.data.message.toolCallId, rawBytes: Buffer.byteLength(text, 'utf8') }
}

function metaMapOf(fold: AccFoldState): Map<SessionSeq, AccArchiveMeta> {
  const map = new Map<SessionSeq, AccArchiveMeta>()
  for (const entry of fold.archivedEntries) map.set(entry.seq, entry)
  return map
}

async function resolveDisplayEntry(
  session: Session,
  seq: SessionSeq,
  meta: AccArchiveMeta | undefined,
): Promise<AccArchiveEntry | null> {
  if (meta !== undefined) {
    return {
      seq: meta.seq,
      toolName: meta.tool,
      intent: meta.intent ?? '',
      rawBytes: meta.rawBytes,
      brief: meta.brief ?? '',
    }
  }
  const loaded = await loadArchiveText(session, seq)
  if (loaded === null) return null
  return {
    seq,
    toolName: 'tool',
    intent: '',
    rawBytes: loaded.rawBytes,
    brief: extractArchiveBrief(loaded.text),
  }
}

async function listArchivedTools(session: Session, fold: AccFoldState): Promise<string> {
  if (fold.archivedSeqs.length === 0) {
    return '[Archived tool results: none in this session yet.]'
  }
  const metaMap = metaMapOf(fold)
  const ordered = [...fold.archivedSeqs].sort((a, b) => b - a)
  const shown = ordered.slice(0, ARCHIVE_LIST_MAX_ITEMS)
  const lines: string[] = []
  for (const seq of shown) {
    const entry = await resolveDisplayEntry(session, seq, metaMap.get(seq))
    if (entry !== null) lines.push(formatArchiveIndexLine(entry))
  }
  const omitted = ordered.length - shown.length
  const tail = omitted > 0 ? `\n(${omitted} older archived entries omitted; narrow down with queries=[...].)` : ''
  return [
    `[Archived tool results: ${ordered.length} total, newest first. Use queries=[...] to search or seq to read verbatim.]`,
    ...lines,
  ].join('\n') + tail
}

function buildQueryTerms(queries: readonly string[]): string[] {
  const terms = new Set<string>()
  for (const query of queries) {
    for (const token of tokenizeForSearch(query)) terms.add(token)
  }
  return [...terms]
}

async function searchArchivedTools(
  session: Session,
  fold: AccFoldState,
  queries: readonly string[],
): Promise<string> {
  if (fold.archivedSeqs.length === 0) {
    return '[Archived tool search: no archived tool results in this session yet.]'
  }
  const queryTerms = buildQueryTerms(queries)
  const lowerPhrases = queries.map(q => q.toLowerCase()).filter(q => q.length >= 2)
  if (queryTerms.length === 0 && lowerPhrases.length === 0) {
    return '[Archived tool search: provide non-empty keywords or phrases in queries.]'
  }

  const metaMap = metaMapOf(fold)
  interface LoadedDoc {
    entry: AccArchiveEntry
    text: string
    metaText: string
    bodyCounts: Map<string, number>
    metaCounts: Map<string, number>
    bodyLen: number
  }

  const docs: LoadedDoc[] = []
  for (const seq of fold.archivedSeqs) {
    const loaded = await loadArchiveText(session, seq)
    if (loaded === null) continue
    const meta = metaMap.get(seq)
    const entry: AccArchiveEntry = {
      seq,
      toolName: meta?.tool ?? 'tool',
      intent: meta?.intent ?? '',
      rawBytes: meta?.rawBytes ?? loaded.rawBytes,
      brief: meta?.brief ?? extractArchiveBrief(loaded.text),
    }
    const metaText = `${entry.toolName} ${entry.intent} ${entry.brief}`
    const bodyTokens = tokenizeForSearch(loaded.text)
    const metaTokens = tokenizeForSearch(metaText)
    docs.push({
      entry,
      text: loaded.text,
      metaText,
      bodyCounts: countTerms(bodyTokens),
      metaCounts: countTerms(metaTokens),
      bodyLen: Math.max(1, bodyTokens.length),
    })
  }
  if (docs.length === 0) {
    return '[Archived tool search: no readable archived tool results found.]'
  }

  const avgBodyLen = docs.reduce((sum, doc) => sum + doc.bodyLen, 0) / docs.length
  const docFreq = new Map<string, number>()
  for (const term of queryTerms) {
    let df = 0
    for (const doc of docs) {
      if (doc.bodyCounts.has(term) || doc.metaCounts.has(term)) df += 1
    }
    docFreq.set(term, df)
  }

  const scored: Array<{ doc: LoadedDoc; score: number }> = []
  for (const doc of docs) {
    let score = 0
    const bodyLower = doc.text.toLowerCase()
    const metaLower = doc.metaText.toLowerCase()
    for (const term of queryTerms) {
      const df = docFreq.get(term) ?? 0
      if (df === 0) continue
      const tf = (doc.bodyCounts.get(term) ?? 0) + (doc.metaCounts.get(term) ?? 0) * 3
      if (tf === 0) continue
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))
      const denom = tf + BM25_K1 * (1 - BM25_B + BM25_B * (doc.bodyLen / avgBodyLen))
      score += idf * ((tf * (BM25_K1 + 1)) / denom)
    }
    // 完整短语字面命中显著加权，使精确报错码/命令名排在局部拆词前面。
    for (const phrase of lowerPhrases) {
      if (metaLower.includes(phrase)) score += 4
      if (bodyLower.includes(phrase)) score += 2
    }
    if (score > 0) scored.push({ doc, score })
  }

  if (scored.length === 0) {
    return `[Archived tool search: 0 matches across ${docs.length} archived results for ${JSON.stringify(queries)}. Try shorter English/code keywords, or call recall_archived_tool() to browse the index.]`
  }

  scored.sort((a, b) => b.score - a.score || b.doc.entry.seq - a.doc.entry.seq)
  const top = scored.slice(0, ARCHIVE_SEARCH_MAX_DOCS)
  const blocks: string[] = [
    `[Archived tool search: ${scored.length} matching docs (showing top ${top.length}) for ${JSON.stringify(queries)}. Use recall_archived_tool(seq, offset, limit) for verbatim output.]`,
  ]
  let totalChars = blocks[0]!.length
  for (const { doc, score } of top) {
    const snippets = extractMatchSnippets(doc.text, queries, queryTerms, ARCHIVE_SEARCH_MAX_SNIPPETS_PER_DOC)
    const sectionLines = [`- ${formatArchiveLabel(doc.entry)} [score=${score.toFixed(2)}]`]
    for (const snippet of snippets) {
      sectionLines.push(`  @offset=${snippet.offset}: ${snippet.text}`)
    }
    const block = sectionLines.join('\n')
    if (totalChars + block.length + 1 > ARCHIVE_SEARCH_MAX_OUTPUT_CHARS && blocks.length > 1) {
      blocks.push('(output truncated; narrow queries or inspect a specific seq)')
      break
    }
    blocks.push(block)
    totalChars += block.length + 1
  }
  return blocks.join('\n')
}

async function searchWithinArchivedTool(
  session: Session,
  fold: AccFoldState,
  seq: number,
  queries: readonly string[],
): Promise<string> {
  if (!Number.isInteger(seq) || seq < 0 || !fold.archivedSeqs.includes(SessionSeq(seq))) {
    throw new AccCompactionError(
      `Archived tool result seq=${seq} was not found in this session's archive list. Call recall_archived_tool() to list valid seqs.`,
      'ACC_ARCHIVE_NOT_FOUND',
    )
  }
  const loaded = await loadArchiveText(session, SessionSeq(seq))
  if (loaded === null) {
    throw new AccCompactionError(`Session event seq=${seq} is unavailable or is not a valid archived tool result.`, 'ACC_ARCHIVE_NOT_FOUND')
  }
  const queryTerms = buildQueryTerms(queries)
  const snippets = extractMatchSnippets(loaded.text, queries, queryTerms, ARCHIVE_SEARCH_WITHIN_MAX_SNIPPETS)
  if (snippets.length === 0) {
    return `[Archived tool seq=${seq} search: 0 matches for ${JSON.stringify(queries)}. Call recall_archived_tool(seq=${seq}, offset=0) to read from the start.]`
  }
  return [
    `[Archived tool seq=${seq} search: ${snippets.length} snippets (chars=${loaded.text.length}) for ${JSON.stringify(queries)}.]`,
    ...snippets.map(snippet => `@offset=${snippet.offset}: ${snippet.text}`),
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
      `Archived tool result seq=${seq} was not found in this session's archive list. Pass a seq from <acc-archives>, an archived stub, or recall_archived_tool().`,
      'ACC_ARCHIVE_NOT_FOUND',
    )
  }
  const loaded = await loadArchiveText(session, SessionSeq(seq))
  if (loaded === null) {
    throw new AccCompactionError(
      `Session event seq=${seq} is unavailable or is not a valid archived tool result.`,
      'ACC_ARCHIVE_NOT_FOUND',
    )
  }
  const totalChars = loaded.text.length
  const start = Math.max(0, Math.min(totalChars, Math.floor(offset)))
  const size = Math.max(1, Math.min(ARCHIVE_READ_MAX_LIMIT, Math.floor(limit)))
  const end = Math.min(totalChars, start + size)
  const slice = loaded.text.slice(start, end)
  const more = end < totalChars
    ? ` (truncated; call recall_archived_tool(seq=${seq}, offset=${end}, limit=${size}) for the next chunk)`
    : ''
  const header = `[Archived tool result seq=${seq} callId=${loaded.callId} chars=${totalChars} bytes=${loaded.rawBytes} range=${start}..${end}${more}]`
  return slice === '' ? `${header}\n(empty)` : `${header}\n${slice}`
}

/**
 * `recall_archived_tool` 统一入口：
 * - `{}`：列出归档目录；
 * - `{ queries }`：跨全部归档执行纯内存 BM25 + 字符 2-gram 检索；
 * - `{ seq, queries }`：在单条归档内定位匹配片段与偏移；
 * - `{ seq, offset?, limit? }`：按字符切片无损精读。
 * @param session - 当前会话。
 * @param fold - 当前会话折叠状态。
 * @param args - 调用参数。
 * @returns 目录、命中片段或原文切片。
 */
export async function recallArchivedTool(
  session: Session,
  fold: AccFoldState,
  args: RecallArchiveArgs,
): Promise<string> {
  const queries = (args.queries ?? []).map(q => q.trim()).filter(q => q !== '')
  if (args.seq === undefined) {
    return queries.length === 0
      ? listArchivedTools(session, fold)
      : searchArchivedTools(session, fold, queries)
  }
  return queries.length === 0
    ? readArchivedTool(session, fold, args.seq, args.offset, args.limit)
    : searchWithinArchivedTool(session, fold, args.seq, queries)
}
