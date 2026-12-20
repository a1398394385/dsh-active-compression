// SPDX-License-Identifier: MIT
/**
 * ACC 自动小刀（micro cut）：把靠后、受保护尾部之前的一小段旧对话替换为本地确定性提取卡。
 * 策略吸收自 dsh-live-compact-x 的成本守卫：限制刀长、增长门槛、净收益与缓存回本步数。
 *
 * Attribution: independently adapted from dsh-live-compact-x
 * https://github.com/Raysnows/dsh-live-compact-x (MIT), which is a fork of
 * dsh-live-compact https://github.com/Tranquillitatis-Lab/dsh-live-compact (MIT).
 * Copyright (c) 2026 MerkyorLynn
 * Copyright (c) 2026 Raysnows
 * Full license texts: THIRD_PARTY_NOTICES.md.
 */
import type { AccBlock, AccEntry, AccView } from './blocks.ts'

/** 小刀参数：8k–32k 刀长、至少 8k 净收益、最多 8 个模型请求回本、至少新增 30k 才再切。 */
export const MICRO_DEFAULTS = Object.freeze({
  chunkMinTokens: 8_000,
  chunkMaxTokens: 32_000,
  spanBandRatio: 0.06,
  minNetGain: 8_000,
  paybackSteps: 8,
  minGrowthTokens: 30_000,
  cacheHitPriceRatio: 0.1,
  cardMaxChars: 3_200,
})

/** 小刀候选：连续受保护尾部之前的旧条目区间。 */
export interface MicroCandidate {
  startIndex: number
  endIndex: number
  spanTokens: number
  prefixTokens: number
  blocks: AccBlock[]
  entries: AccEntry[]
}

/** 选择小刀长度：在 [8k,32k] 内跟随上下文规模，比例 6%。 */
export function microTargetTokens(conversationTokens: number): number {
  const dynamic = Math.round(Math.max(0, conversationTokens) * MICRO_DEFAULTS.spanBandRatio)
  return Math.max(MICRO_DEFAULTS.chunkMinTokens, Math.min(MICRO_DEFAULTS.chunkMaxTokens, dynamic))
}

/** 自动小刀在 L1 的约 45% 处开始（1M 窗口 l1=400k 时约 180k），不等到 L1。 */
export function microAboveTokens(l1: number): number {
  return Math.max(24_000, Math.round(Math.max(0, l1) * 0.45))
}

/**
 * 在最后一个摘要之后、受保护尾部之前找一段靠后的连续旧条目。
 * 辅助提示、ACC 摘要、无块节点和受保护条目不会进入区间。
 */
export function chooseMicroCandidate(view: AccView, protectedIndices: ReadonlySet<number>, conversationTokens: number): MicroCandidate | null {
  const target = microTargetTokens(conversationTokens)
  const runs: number[][] = []
  let run: number[] = []
  for (let index = view.zoneEdge + 1; index < view.entries.length; index++) {
    const entry = view.entries[index]!
    const eligible = !protectedIndices.has(index) && !entry.summary && !entry.node.stub && entry.blocks.length > 0
      && ((entry.message.role === 'assistant') || (entry.message.role === 'tool') || (entry.message.role === 'user' && entry.message.source.kind === 'user'))
    if (eligible) run.push(index)
    else if (run.length > 0) { runs.push(run); run = [] }
  }
  if (run.length > 0) runs.push(run)
  let prefix = 0
  const prefixAt = new Map<number, number>()
  for (let i = 0; i < view.entries.length; i++) { prefixAt.set(i, prefix); prefix += view.entries[i]!.tokens }
  for (let r = runs.length - 1; r >= 0; r--) {
    const indices = runs[r]!
    let best: { start: number; end: number; tokens: number } | null = null
    for (let end = indices.length - 1; end >= 0; end--) {
      let tokens = 0
      for (let start = end; start >= 0; start--) {
        tokens += view.entries[indices[start]!]!.tokens
        if (tokens > MICRO_DEFAULTS.chunkMaxTokens) break
        if (tokens >= MICRO_DEFAULTS.chunkMinTokens && tokens <= MICRO_DEFAULTS.chunkMaxTokens) {
          const score = Math.abs(tokens - target)
          if (best === null || score < Math.abs(best.tokens - target)) best = { start, end, tokens }
          if (tokens >= target) break
        }
      }
      if (best !== null && best.tokens >= target) break
    }
    if (best !== null) {
      const startIndex = indices[best.start]!
      const endIndex = indices[best.end]!
      const entries = view.entries.slice(startIndex, endIndex + 1)
      return {
        startIndex,
        endIndex,
        spanTokens: best.tokens,
        prefixTokens: prefixAt.get(startIndex) ?? 0,
        blocks: entries.flatMap(entry => entry.blocks),
        entries,
      }
    }
  }
  return null
}

/** 从小刀候选里抽取本地确定性卡片正文：优先保留用户约束、报错、路径、命令、数字事实与待办。 */
export function buildMicroCard(entries: readonly AccEntry[]): string {
  const candidates: { i: number; line: string; score: number }[] = []
  let seq = 0
  const add = (role: string, text: string) => {
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim().replace(/\s+/g, ' ')
      if (line.length < 12 || line.length > 360) continue
      let score = 1
      if (/必须|不要|不能|只能|约束|决定|保留|放弃|下一步|待办|风险|TODO|MUST|must|should/.test(line)) score += 5
      if (/Error|error|失败|异常|Traceback|exit code|退出码|ENOENT|EACCES/.test(line)) score += 4
      if (/[A-Za-z]:\\|\/[A-Za-z0-9._-]+\/|[\w.-]+\.(?:ts|js|mjs|json|md|ps1|py)/.test(line)) score += 2.5
      if (/`[^`]+`|\b(?:npm|pnpm|node|git|pwsh)\b/.test(line)) score += 2
      if (/\b\d+(?:\.\d+)?(?:%|k|m|s|ms)?\b/.test(line)) score += 1.5
      if (line.length > 240) score *= 0.7
      candidates.push({ i: seq++, line: `[${role}] ${line}`, score })
      if (candidates.length > 1800) return
    }
  }
  for (const entry of entries) {
    const message = entry.message
    if (message.role === 'user') add('user', message.content.map(b => b.type === 'text' ? b.text : '').join(' '))
    else if (message.role === 'assistant') add('assistant', message.content.map(b => b.type === 'text' ? b.text : '').join(' '))
    else if (message.role === 'tool') add('tool', message.content.map(b => b.type === 'text' ? b.text : '').join('\n'))
  }
  const seen = new Set<string>()
  const ranked = candidates.sort((a, b) => b.score - a.score || b.i - a.i)
  const picked: typeof candidates = []
  let used = 0
  const header = '[ACC 小刀自动提取卡] 无模型调用的有损局部摘要；仅保留高价值原文行，原始消息仍可通过会话日志/后续墓碑追溯。'
  const footer = '[/ACC 小刀自动提取卡]'
  used = header.length + footer.length + 2
  for (const c of ranked) {
    const key = c.line.slice(0, 180)
    if (seen.has(key)) continue
    if (used + c.line.length + 1 > MICRO_DEFAULTS.cardMaxChars) continue
    seen.add(key)
    picked.push(c)
    used += c.line.length + 1
  }
  picked.sort((a, b) => a.i - b.i)
  return [header, ...picked.map(p => p.line), footer].join('\n')
}

/** 缓存经济学守卫结果。 */
export interface MicroPolicyResult {
  allow: boolean
  reason: string
  netGain: number
  rewriteTokens: number
  payback: number | null
}

/** 只按事实计算：刀长是否值得、缓存回本是否在 8 步内、自上次小刀是否新增 30k。 */
export function evaluateMicroEconomics(input: {
  conversationTokens: number
  spanTokens: number
  cardTokens: number
  prefixTokens: number
  lastMicroConversationTokens?: number | null
}): MicroPolicyResult {
  const netGain = input.spanTokens - input.cardTokens
  const rewriteTokens = Math.max(0, input.conversationTokens - input.prefixTokens - input.spanTokens) + Math.max(0, input.cardTokens)
  const payback = netGain > 0 ? rewriteTokens / (netGain * MICRO_DEFAULTS.cacheHitPriceRatio) : null
  const last = input.lastMicroConversationTokens
  if (last !== null && last !== undefined && input.conversationTokens - last < MICRO_DEFAULTS.minGrowthTokens) {
    return { allow: false, reason: 'growth', netGain, rewriteTokens, payback }
  }
  if (netGain < MICRO_DEFAULTS.minNetGain) return { allow: false, reason: 'net-gain', netGain, rewriteTokens, payback }
  if (payback === null || payback > MICRO_DEFAULTS.paybackSteps) return { allow: false, reason: 'payback', netGain, rewriteTokens, payback }
  return { allow: true, reason: 'ok', netGain, rewriteTokens, payback }
}
