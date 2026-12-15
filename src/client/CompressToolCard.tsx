/**
 * compress_context 的对话折叠行：居中的阶段分隔行显示压缩账，模型写过摘要时可展开。
 * 折叠形态对齐 oh-my-pi-desktop 的压缩阶段行（chat/ToolRow.tsx 的 CompressPhase）。
 * @module
 */

import { useMemo } from 'react'
import {
  IconChevronRightOutlineRegular,
  MarkdownText,
  TextShimmer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { NS } from './locales.ts'
import { formatCompactTokens } from './token-format.ts'
import css from './CompressToolCard.module.css'

/** 结果 JSON 中本行要读的字段（runtime.ts 的 compressContext 返回值）。 */
interface CompressOutcome {
  ok: boolean
  method?: string
  compressed?: { blocks: number; tokens: number }
}

/** 折叠行的完整 props。 */
export type CompressToolCardProps = ToolCallViewProps & PropsLocale<typeof NS>

/**
 * 解析压缩结果的 JSON 文本。
 * @param text - 已记录的结果正文。
 * @returns 结果对象；非 JSON（截断或异常结果）时为 null。
 */
function parseOutcome(text: string): CompressOutcome | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return null
    return parsed as CompressOutcome
  } catch {
    return null
  }
}

/**
 * 取出这次调用里模型写的摘要正文。
 * @param argsRaw - 已记录的参数 JSON。
 * @returns 摘要正文；没有可展开内容时为 null。
 */
function parseSummary(argsRaw: string | undefined): string | null {
  if (argsRaw === undefined) return null
  try {
    const parsed: unknown = JSON.parse(argsRaw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const summary = (parsed as { summary?: unknown }).summary
    return typeof summary === 'string' && summary.trim() !== '' ? summary : null
  } catch {
    return null
  }
}

/**
 * 把已记录结果里的文本块拼成正文。
 * @param content - 结果内容块。
 * @returns 以换行连接的全部文本。
 */
function resultText(content: readonly { type: string }[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && 'text' in block && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * 无摘要可展开时的居中阶段行：两侧细线夹住一行文字。
 * @param props - 文案与运行态。
 * @returns 阶段分隔行。
 */
function PhaseLine({ label, running }: { label: string; running?: boolean | undefined }) {
  return (
    <div className={css.plain}>
      <span className={css.line} aria-hidden />
      <TextShimmer className={css.label} active={running}>{label}</TextShimmer>
      <span className={css.line} aria-hidden />
    </div>
  )
}

/**
 * 渲染一次 compress_context 调用的阶段行。
 * @param props - 工具阶段、参数与语言函数。
 * @returns 运行/失败行，或带摘要展开的阶段行。
 */
export function CompressToolCard(props: CompressToolCardProps) {
  const { phase, useDisclosure, t } = props
  const { expanded, toggle } = useDisclosure()
  const labels = useMemo(() => ({
    code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') },
    footnotes: t('markdownFootnotes'),
  }), [t])

  if (phase !== 'result') return <PhaseLine label={t('compressTitle')} running />

  const { block } = props
  const text = resultText(block.content)
  if (block.isError) {
    return <p className={css.error} role="alert">{'✗ ' + t('compressFailed', { error: text.trim() })}</p>
  }

  const outcome = parseOutcome(text)
  const summary = parseSummary(block.call?.argsRaw)
  const label = outcome?.ok === true && outcome.compressed !== undefined
    ? t(outcome.method === 'strong' ? 'compressStrongFolded' : 'compressFolded', {
      count: outcome.compressed.blocks,
      tokens: formatCompactTokens(outcome.compressed.tokens),
    })
    : t('compressTitle')

  if (summary === null) return <PhaseLine label={label} />

  return (
    <div className={expanded ? css.summary + ' ' + css.open : css.summary} data-tool="compress_context">
      <div className={css.phase}>
        <span className={css.line} aria-hidden />
        <button type="button" className={css.trigger} aria-expanded={expanded} onClick={toggle}>
          <TextShimmer className={css.label}>{label}</TextShimmer>
          <span className={expanded ? css.chevron + ' ' + css.chevronOpen : css.chevron} aria-hidden>
            <IconChevronRightOutlineRegular size={12} />
          </span>
        </button>
        <span className={css.line} aria-hidden />
      </div>
      {expanded ? (
        <div className={css.body} role="region" aria-label={t('compressSummary')}>
          <MarkdownText text={summary} labels={labels} variant="compact" />
        </div>
      ) : null}
    </div>
  )
}
