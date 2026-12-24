import { describe, expect, it } from 'vitest'
import {
  FORCED_COMPRESSION_INSTRUCTION,
  PENDING_STRONG_NOTE,
  STRONG_ZONE_INSTRUCTION,
  TIER_INSTRUCTIONS,
  formatContextTokens,
  renderContextReading,
  renderEphemeral,
  renderFirstCheckNotice,
  renderPeriodicCheckNotice,
  renderPressureNotice,
  renderStatus,
  statusRow,
  type AccStatusFields,
} from '../src/hint.ts'
import { paramsFor, resolveConfig } from '../src/config.ts'

const p = paramsFor(resolveConfig({}), undefined)

function fields(rest: Partial<AccStatusFields> = {}): AccStatusFields {
  return {
    tier: 'L1',
    method: 'normal',
    pendingStrong: false,
    zoneTokens: 100,
    activeTokens: 900,
    projectedTokens: 300,
    activeBlocks: 4,
    exemptBlocks: 0,
    manifestText: 'b1 | 50 | 2t | intent',
    ...rest,
  }
}

const ROW = '[compress-hint] tier=L1 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0'
const STATUS_ROW = '[context-status] tier=L1 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0'
const SUMMARY_BUDGET = `Summary budget: at most min((compressed + merged old summaries) / ${p.summaryDivisor}, ${p.summaryBudgetMax}) tokens (hard cap ${p.summaryBudgetMax} tokens).`
const POINTER = "Compression manifest: call the context_status tool to list this round's candidate blocks (short ids)."
const SUPPLIED_POINTER = 'Compression manifest: use the manifest supplied in the next message directly — do not call context_status again.'

describe('context reading and L2 check renderers', () => {
  it('formats decimal K tokens with half-up rounding and raw integers below 1000', () => {
    expect(formatContextTokens(0)).toBe('0')
    expect(formatContextTokens(999)).toBe('999')
    expect(formatContextTokens(1000)).toBe('1K')
    expect(formatContextTokens(1499)).toBe('1K')
    expect(formatContextTokens(1500)).toBe('2K')
    expect(formatContextTokens(144_000)).toBe('144K')
    expect(renderContextReading(144_000, 160_000)).toBe('[context: 144K/160K]')
  })

  it('renders first check, periodic check, and pressure warnings in English with the reading header', () => {
    expect(renderFirstCheckNotice(108_000, 160_000)).toBe([
      '[context: 108K/160K]',
      '[compression check]',
      'At the next settled boundary, check whether completed work can be compressed safely. Keep any evidence the current task still needs.',
    ].join('\n'))
    expect(renderPeriodicCheckNotice(128_000, 160_000)).toBe([
      '[context: 128K/160K]',
      '[compression check]',
      'Reassess completed work and redundant tool output. Compress only what is safe to summarize. Continue the current task if you still need the original details.',
    ].join('\n'))
    expect(renderPressureNotice(154_000, 160_000)).toBe([
      '[context: 154K/160K]',
      '[context pressure]',
      'You may reach mandatory compression soon. At the next safe boundary, prioritize compressing settled work. Preserve active evidence and finish required validation.',
    ].join('\n'))
  })
})

describe('renderEphemeral', () => {
  it('renders the status row, the tier instruction, and the manifest pointer', () => {
    expect(renderEphemeral(fields(), p)).toBe([ROW, TIER_INSTRUCTIONS.L1(p), SUMMARY_BUDGET, POINTER].join('\n'))
    expect(renderEphemeral(fields({ tier: 'none' }), p)).toBe([
      '[compress-hint] tier=none compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0',
      POINTER,
    ].join('\n'))
  })

  it('places the context reading on top when budgetTokens > 0 and omits it when budgetTokens <= 0', () => {
    const withReading = renderEphemeral(fields({ tier: 'L3' }), p, false, { usedTokens: 162_000, budgetTokens: 160_000 })
    expect(withReading.startsWith('[context: 162K/160K]\n')).toBe(true)
    expect(withReading).toContain(SUPPLIED_POINTER)
    expect(withReading).not.toContain('Call context_status now')

    const noBudget = renderEphemeral(fields({ tier: 'L3' }), p, false, { usedTokens: 162_000, budgetTokens: 0 })
    expect(noBudget).not.toContain('[context:')
  })

  it('drops breakeven wording from L2 instruction and uses consistent L3 instruction', () => {
    expect(TIER_INSTRUCTIONS.L2(p)).toContain('keep must be at most 100000 tokens')
    expect(TIER_INSTRUCTIONS.L2(p)).not.toContain('breakeven')
    expect(TIER_INSTRUCTIONS.L3(p)).toContain('supplied manifest below')
    expect(TIER_INSTRUCTIONS.L3(p)).not.toContain('Call context_status now')
  })

  it('adds the strong and pending-strong notes only when they apply', () => {
    const strong = renderEphemeral(fields({ method: 'strong' }), p)
    expect(strong).toContain(STRONG_ZONE_INSTRUCTION)
    expect(strong).not.toContain(PENDING_STRONG_NOTE)
    const pending = renderEphemeral(fields({ pendingStrong: true }), p)
    expect(pending).toContain(PENDING_STRONG_NOTE)
    expect(pending).not.toContain(STRONG_ZONE_INSTRUCTION)
    expect(pending).toContain('compress=normal')
  })

  it('turns a forced round into the forced instruction with the supplied-manifest pointer', () => {
    expect(renderEphemeral(fields(), p, true)).toBe([
      '[compress-hint] tier=L1 compress=strong zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0',
      FORCED_COMPRESSION_INSTRUCTION,
      STRONG_ZONE_INSTRUCTION,
      SUMMARY_BUDGET,
      SUPPLIED_POINTER,
    ].join('\n'))
  })
})

describe('renderStatus', () => {
  it('renders the dashboard and the manifest with its column legend', () => {
    expect(renderStatus(fields(), p)).toBe([
      STATUS_ROW,
      TIER_INSTRUCTIONS.L1(p),
      SUMMARY_BUDGET,
      'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it; call context_status again for the next round:',
      'b1 | 50 | 2t | intent',
    ].join('\n'))
  })

  it('switches the manifest pointer to the forced wording for forced and L3 supplied manifests', () => {
    expect(renderStatus(fields(), p, true)).toBe([
      '[context-status] tier=L1 compress=strong zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0',
      FORCED_COMPRESSION_INSTRUCTION,
      STRONG_ZONE_INSTRUCTION,
      SUMMARY_BUDGET,
      'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it. Compress from this list now:',
      'b1 | 50 | 2t | intent',
    ].join('\n'))
    expect(renderStatus(fields({ tier: 'L3' }), p, false)).toContain('. Compress from this list now:')
  })
})

describe('statusRow breakeven gating (A20)', () => {
  it('shows breakeven only on active non-L3, non-forced [context-status] rows with no cold-cache or priceCliff tags', () => {
    expect(statusRow(fields({ tier: 'L1', breakevenTurns: 7 }), '[context-status]'))
      .toBe(`${STATUS_ROW} breakeven=7t`)
    expect(statusRow(fields({ tier: 'L2', breakevenTurns: 3 }), '[context-status]'))
      .toBe('[context-status] tier=L2 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0 breakeven=3t')
    expect(statusRow(fields({ tier: 'L1', breakevenTurns: 7 }), '[compress-hint]')).toBe(ROW)
    expect(statusRow(fields({ tier: 'L3', breakevenTurns: 18 }), '[context-status]'))
      .toBe('[context-status] tier=L3 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0')
    expect(statusRow(fields({ tier: 'L1', breakevenTurns: 18 }), '[context-status]', true))
      .toBe('[context-status] tier=L1 compress=strong zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 exemptBlocks=0')
  })
})
