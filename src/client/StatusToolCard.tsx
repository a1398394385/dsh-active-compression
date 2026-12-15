/**
 * context_status 的对话行：普通工具行外观，摘要显示活跃块数与上下文占用。
 * @module
 */

import {
  DisclosureRow,
  IconSearchOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { NS } from './locales.ts'
import { formatCompactTokens } from './token-format.ts'
import css from './StatusToolCard.module.css'

/** 状态行中本行要读的字段；activeBlocks 只在较新的记录里存在。 */
const STATUS_RE = /\[context-status\] tier=(\S+) compress=(\S+) zone=(\d+) tokens active=(\d+) tokens projected=(\d+) tokens(?: activeBlocks=(\d+))?/

/** 行摘要的两种形态：记录里有活跃块数时带上它。 */
interface StatusFacts {
  activeTokens: number
  activeBlocks: number | null
}

/** 折叠行的完整 props。 */
export type StatusToolCardProps = ToolCallViewProps & PropsLocale<typeof NS>

/**
 * 从状态面板文本里读出占用与活跃块数。
 * @param text - 已记录的结果正文。
 * @returns 读到的字段；没有状态行时为 null。
 */
function parseStatus(text: string): StatusFacts | null {
  const matched = STATUS_RE.exec(text)
  if (matched === null) return null
  const activeTokens = Number(matched[4])
  const activeBlocks = matched[6] === undefined ? null : Number(matched[6])
  return { activeTokens, activeBlocks }
}

/**
 * 把结果里的文本块拼成正文。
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
 * 渲染一次 context_status 调用的行。
 * @param props - 工具阶段与语言函数。
 * @returns 一行摘要，展开后是完整状态面板。
 */
export function StatusToolCard(props: StatusToolCardProps) {
  const { phase, useDisclosure, t } = props
  const { expanded, toggle } = useDisclosure()

  let output: string | null = null
  let summary: string | null = null
  let failed = false
  if (phase === 'result') {
    output = resultText(props.block.content)
    if (props.block.isError) {
      failed = true
      summary = output.trim().split('\n')[0] ?? ''
    } else {
      const facts = parseStatus(output)
      summary = facts === null
        ? t('statusTitle')
        : facts.activeBlocks === null
          ? t('statusSummaryUsage', { tokens: formatCompactTokens(facts.activeTokens) })
          : t('statusSummary', {
            blocks: facts.activeBlocks,
            tokens: formatCompactTokens(facts.activeTokens),
          })
    }
  }

  return (
    <div className={css.root} data-tool="context_status">
      <DisclosureRow
        icon={<IconSearchOutlineRegular size={14} />}
        title={t('statusTitle')}
        open={expanded}
        expandable={output !== null}
        onToggle={toggle}
        running={phase !== 'result'}
        expandOnRowClick
        keepContentWhenOpen
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        collapsedContent={summary === null ? undefined : (
          <>
            <span className={css.sep} aria-hidden />
            <span className={failed ? css.errorSummary : css.summary}>{summary}</span>
          </>
        )}
      >
        <pre className={css.body}>{output}</pre>
      </DisclosureRow>
    </div>
  )
}
