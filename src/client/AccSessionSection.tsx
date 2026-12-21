/**
 * 右侧会话面板的 ACC 压缩统计分栏与标题栏总数角标。
 * 注册在 `conversation.session.panel.section` 与 `conversation.session.panel.section.actions`。
 * @module dsh-active-compression/client/AccSessionSection
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextPressureProjection } from '@deepseek-ai/dsh-token-meter/client'
import type { AccCompressionStatRow } from '../types.ts'
import {
  formatPanelBytes,
  formatPanelStamp,
  formatPanelTokens,
  hasMeasuredDrop,
  measuredAfterTokens,
  readContextPressure,
  reductionPercent,
  rowsForSession,
  summarizePanelRows,
  type AccPanelFeed,
  type AccPanelFeedState,
} from './acc-panel-store.ts'
import type { AccConfigView } from './config-form.ts'
import { NS } from './locales.ts'
import { formatSignedCost, isNegativeDisplayCost } from './token-format.ts'
import css from './AccSessionSection.module.css'

/** 默认最多展示的压缩明细条数；超出时折叠并提供展开按钮。 */
const COLLAPSED_ROWS = 4

/** 注入给会话面板分栏及标题角标的共享读接口。 */
export interface AccSessionPanelInjected {
  readonly feed: AccPanelFeed
  readonly configStore: SnapshotStore<AccConfigView>
}

export type AccSessionSectionProps =
  PropsRuntime<'conversation.session.panel.section'>
  & PropsLocale<typeof NS>
  & InjectFace<AccSessionPanelInjected>

export type AccSessionBadgeProps =
  PropsRuntime<'conversation.session.panel.section.actions'>
  & PropsLocale<typeof NS>
  & InjectFace<AccSessionPanelInjected>

function readSectionEnabled(config: AccConfigView): boolean {
  return config.fields.sessionPanelSection?.text !== 'false'
}

function usePanelSubscription(feed: AccPanelFeed, configStore: SnapshotStore<AccConfigView>): {
  state: AccPanelFeedState
  enabled: boolean
} {
  const [state, setState] = useState<AccPanelFeedState>(() => feed.store.getSnapshot())
  const [enabled, setEnabled] = useState<boolean>(() => readSectionEnabled(configStore.getSnapshot()))

  useEffect(() => {
    setState(feed.store.getSnapshot())
    setEnabled(readSectionEnabled(configStore.getSnapshot()))
    const unsubFeed = feed.store.subscribe(() => { setState(feed.store.getSnapshot()) })
    const unsubConfig = configStore.subscribe(() => { setEnabled(readSectionEnabled(configStore.getSnapshot())) })
    return () => {
      unsubFeed()
      unsubConfig()
    }
  }, [feed, configStore])

  return { state, enabled }
}

function readPressureSafe(useProjection: AccSessionSectionProps['useProjection']): ContextPressureProjection | undefined {
  try {
    return useProjection('contextPressure') as ContextPressureProjection | undefined
  } catch {
    return undefined
  }
}

function RefreshGlyph({ spinning }: { spinning: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? css.spin : undefined}
      aria-hidden="true"
    >
      <path d="M13.2 8a5.2 5.2 0 1 1-1.4-3.5" />
      <path d="M13.4 2.8v2.6h-2.6" />
    </svg>
  )
}

function HistoryEntry({
  row,
  currency,
  usdExchangeRate,
  t,
}: {
  row: AccCompressionStatRow
  currency: 'CNY' | 'USD'
  usdExchangeRate: number
  t: AccSessionSectionProps['t']
}) {
  const strong = row.method === 'strong'
  const measured = hasMeasuredDrop(row)
  const after = measuredAfterTokens(row)
  const pct = reductionPercent(row)
  const saved = Math.max(0, row.savedTokens)
  const tombCount = Math.max(0, Math.round(row.archivedToolCount ?? 0))
  const hasNetCost = typeof row.netSavedCost === 'number' && Number.isFinite(row.netSavedCost)
  const isNegCost = isNegativeDisplayCost(row.netSavedCost, currency, usdExchangeRate)

  return (
    <div className={css.entry} data-acc-panel-entry={row.id} data-method={row.method}>
      <div className={css.entryTop}>
        <div className={css.tags}>
          <span className={css.tag}>{t(strong ? 'methodStrong' : 'methodNormal')}</span>
          {row.forced && <span className={`${css.tag} ${css.tagForced}`}>{t('tagForced')}</span>}
          {tombCount > 0 && (
            <span className={`${css.tag} ${css.tagTomb}`}>
              {t('panelTagTomb', { count: tombCount })}
            </span>
          )}
          {row.degradedAppend && <span className={`${css.tag} ${css.tagDegraded}`}>{t('tagDegraded')}</span>}
        </div>
        <span className={css.time}>{formatPanelStamp(row.timestamp)}</span>
      </div>

      <div className={css.entryMain}>
        <div className={css.rangeGroup} title={measured ? t('panelRangeMeasuredHint') : undefined}>
          <span>
            <b>{formatPanelTokens(row.tokensBefore)}</b>
            {' → '}
            <b>{formatPanelTokens(after)}</b>
          </span>
          {measured && (
            <span className={css.measuredDrop} title={t('panelSavedMeasuredHint')}>
              {'↓' + formatPanelTokens(row.promptDropTokens)}
            </span>
          )}
        </div>
        <span
          className={css.saved}
          title={t(measured ? 'panelSavedMeasuredHint' : 'panelSavedEstimateHint')}
        >
          {measured ? null : `≈−${formatPanelTokens(saved)}`}
          {pct !== null && (
            <span className={css.savedPct}>{`−${pct.toFixed(1)}%`}</span>
          )}
        </span>
      </div>

      <div className={css.meta}>
        <span>{`${t('panelMetaFolded')} ${row.compressedCount} ${t('panelUnitBlock')}`}</span>
        <span>{`${t('panelMetaKept')} ${row.keptCount} ${t('panelUnitBlock')}`}</span>
        <span>{`${t('panelMetaSummary')} ${formatPanelTokens(row.summaryTokens)} ${t('panelUnitToken')}`}</span>
        {row.pageFaults > 0 && <span>{t('panelMetaFaults', { n: row.pageFaults })}</span>}
        {hasNetCost && (
          <span className={isNegCost ? css.metaNegative : css.metaPositive}>
            {t('panelMetaNetCost', { cost: formatSignedCost(row.netSavedCost, currency, usdExchangeRate) })}
          </span>
        )}
        {row.prefixRetention !== null && (
          <span className={`${css.metaCache} ${row.prefixRetention >= 0.9 ? css.metaCacheGood : ''}`}>
            {t('panelMetaCache', { percent: `${(row.prefixRetention * 100).toFixed(1)}%` })}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * 渲染分栏标题右侧的压缩总次数灰角标；分栏隐藏时同步返回 `null`。
 * @param props - 标准会话 props 与注入状态。
 * @returns 总数徽章或 `null`。
 */
export function AccSessionBadge({ sessionId, feed, configStore, t }: AccSessionBadgeProps): ReactNode {
  const { state, enabled } = usePanelSubscription(feed, configStore)
  if (!enabled) return null
  const rows = rowsForSession(state.rows, sessionId)
  if (rows.length === 0) return null
  return (
    <span className={css.badge} data-acc-panel-badge="">
      <span aria-hidden="true">{rows.length}</span>
      <span className={css.srOnly}>{t('panelSectionCountTitle', { count: rows.length })}</span>
    </span>
  )
}

/**
 * 渲染右侧会话面板中的 ACC 压缩数据分栏。
 * 本会话尚无压缩记录或开关关闭时返回 `null`，由官方面板自动隐藏标题与分栏。
 * @param props - 标准会话 props 与注入状态。
 * @returns 分栏正文或 `null`。
 */
export function AccSessionSection({
  sessionId,
  useProjection,
  feed,
  configStore,
  t,
}: AccSessionSectionProps): ReactNode {
  const { state, enabled } = usePanelSubscription(feed, configStore)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    setExpanded(false)
  }, [sessionId])

  if (!enabled) return null

  const sessionRows = rowsForSession(state.rows, sessionId)
  if (sessionRows.length === 0) {
    if (state.status === 'error') {
      return (
        <div className={css.root} data-acc-session-panel="">
          <div className={css.errorBox} role="status">
            <span>{t('panelLoadError')}</span>
            <button type="button" className={css.retryBtn} onClick={() => { void feed.refresh(true) }}>
              {t('panelRetry')}
            </button>
          </div>
        </div>
      )
    }
    return null
  }

  const summary = summarizePanelRows(sessionRows)
  const pressure = readContextPressure(readPressureSafe(useProjection))
  const negTokens = summary.netSavedTokens < 0
  const negCost = isNegativeDisplayCost(summary.netSavedCost, state.currency, state.usdExchangeRate)

  const visibleRows = expanded ? sessionRows : sessionRows.slice(0, COLLAPSED_ROWS)
  const hiddenCount = sessionRows.length - visibleRows.length

  return (
    <div className={css.root} data-acc-session-panel="">
      {pressure !== null && (
        <div className={css.pressure}>
          <div className={css.pressureLine}>
            <span className={css.pressureLabel}>{t('panelContextLabel')}</span>
            <span className={css.pressureValue}>
              {`${formatPanelTokens(pressure.used)} / ${formatPanelTokens(pressure.window)} · ${pressure.percent}%`}
            </span>
          </div>
          <div className={css.meter} aria-hidden="true">
            <div className={css.meterFill} style={{ width: `${pressure.percent}%` }} />
          </div>
        </div>
      )}

      <div className={css.hero}>
        <div className={css.heroMetrics}>
          <div className={css.heroMetric} title={t('panelHeroTokenHint')}>
            <span className={css.heroLabel}>{t('panelHeroTokenSave')}</span>
            <div className={`${css.heroValue} ${negTokens ? css.heroValueWarn : ''}`}>
              {formatPanelTokens(summary.netSavedTokens)}
              <small className={css.unit}>{t('panelUnitToken')}</small>
            </div>
          </div>
          <div
            className={css.heroMetric}
            title={summary.netSavedCost === null ? t('panelHeroCostUnavailable') : t('panelHeroCostHint')}
          >
            <span className={css.heroLabel}>{t('panelHeroCostSave')}</span>
            <div
              className={`${css.heroValue} ${
                summary.netSavedCost === null
                  ? css.heroValueMuted
                  : negCost
                    ? css.heroValueWarn
                    : ''
              }`}
            >
              {formatSignedCost(summary.netSavedCost, state.currency, state.usdExchangeRate)}
            </div>
          </div>
        </div>
        <div className={css.heroRight}>
          {summary.forced > 0 && (
            <button
              type="button"
              className={css.forceBadge}
              aria-label={t('panelForceTip', { count: summary.forced })}
            >
              !
              <span className={css.forceTip} role="tooltip">
                {t('panelForceTip', { count: summary.forced })}
              </span>
            </button>
          )}
          <button
            type="button"
            className={css.refreshBtn}
            aria-label={t('panelRefresh')}
            title={t('panelRefresh')}
            disabled={state.refreshing}
            onClick={() => { void feed.refresh(true) }}
          >
            <RefreshGlyph spinning={state.refreshing} />
          </button>
        </div>
      </div>

      <div className={css.kpis}>
        <div className={css.kpi}>
          <span className={css.kpiValue}>{String(summary.normal)}</span>
          <span className={css.kpiLabel}>{t('panelKpiNormal')}</span>
        </div>
        <div className={css.kpi}>
          <span className={css.kpiValue}>{String(summary.strong)}</span>
          <span className={css.kpiLabel}>{t('panelKpiStrong')}</span>
        </div>
        <div className={css.kpi}>
          <span className={css.kpiValue}>
            {formatPanelTokens(summary.averageSummaryTokens)}
            <small className={css.unit}>{t('panelUnitToken')}</small>
          </span>
          <span className={css.kpiLabel}>{t('panelKpiSummary')}</span>
        </div>
      </div>

      {summary.archivedTools > 0 && (
        <div className={css.tomb}>
          <span className={css.tombTitle}>{t('panelTombTitle', { count: summary.archivedTools })}</span>
          <div className={css.tombDetail}>
            <span>
              {t('panelTombDetail', {
                raw: formatPanelBytes(summary.archivedRawBytes),
                tomb: formatPanelBytes(summary.archivedTombBytes),
              })}
            </span>
            {summary.archivedRawBytes > summary.archivedTombBytes && (
              <span className={css.tombSave}>
                {t('panelTombSave', {
                  size: formatPanelBytes(summary.archivedRawBytes - summary.archivedTombBytes),
                })}
              </span>
            )}
          </div>
        </div>
      )}

      <div className={css.list}>
        {visibleRows.map(row => (
          <HistoryEntry
            key={row.id}
            row={row}
            currency={state.currency}
            usdExchangeRate={state.usdExchangeRate}
            t={t}
          />
        ))}
      </div>

      {sessionRows.length > COLLAPSED_ROWS && (
        <button
          type="button"
          className={css.foldBtn}
          onClick={() => { setExpanded(prev => !prev) }}
        >
          {expanded ? t('panelShowLess') : t('panelShowMore', { n: hiddenCount })}
        </button>
      )}
    </div>
  )
}
