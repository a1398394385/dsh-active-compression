import { describe, expect, it } from 'vitest'
import {
  FORCED_COMPRESSION_INSTRUCTION,
  PENDING_STRONG_NOTE,
  STRONG_ZONE_INSTRUCTION,
  TIER_INSTRUCTIONS,
  renderEphemeral,
  renderMilestone,
  renderStatus,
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
    manifestText: 'b1 | 50 | 2t | intent',
    ...rest,
  }
}

const ROW = '[compress-hint] tier=L1 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4'
const STATUS_ROW = '[context-status] tier=L1 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4'
const POINTER = "Compression manifest: call the context_status tool to list this round's candidate blocks (short ids)."
const FORCED_POINTER = "Compression manifest: the context_status return above lists this round's candidate blocks (short ids) — compress from it now."

describe('renderEphemeral', () => {
  it('renders the status row, the tier instruction, and the manifest pointer', () => {
    expect(renderEphemeral(fields(), p)).toBe([ROW, TIER_INSTRUCTIONS.L1(p), POINTER].join('\n'))
    expect(renderEphemeral(fields({ tier: 'none' }), p)).toBe([
      '[compress-hint] tier=none compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4',
      POINTER,
    ].join('\n'))
  })

  it('carries the OMP L2 wording', () => {
    expect(renderEphemeral(fields({ tier: 'L2' }), p)).toContain(TIER_INSTRUCTIONS.L2(p))
    expect(TIER_INSTRUCTIONS.L2(p)).toContain('keep must be at most 100000 tokens')
    expect(TIER_INSTRUCTIONS.L2(p)).toContain('only 1–2 final steps left')
    expect(renderEphemeral(fields({ tier: 'L3' }), p)).toContain(TIER_INSTRUCTIONS.L3(p))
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

  it('turns a forced round into the forced instruction with the forced pointer', () => {
    expect(renderEphemeral(fields(), p, true)).toBe([
      '[compress-hint] tier=L1 compress=strong zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4',
      FORCED_COMPRESSION_INSTRUCTION,
      STRONG_ZONE_INSTRUCTION,
      FORCED_POINTER,
    ].join('\n'))
  })

  it('requires a confirmed session-specific checkpoint write in every tier and emergency wording', () => {
    const checkpoint = '.acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md'
    for (const tier of ['L1', 'L2', 'L3'] as const) {
      expect(TIER_INSTRUCTIONS[tier](p)).toContain(checkpoint)
      expect(TIER_INSTRUCTIONS[tier](p)).toMatch(/MUST|BEFORE|must/)
    }
    expect(FORCED_COMPRESSION_INSTRUCTION).toContain(checkpoint)
    expect(FORCED_COMPRESSION_INSTRUCTION).toContain('session checkpoint is missing or stale')
    expect(STRONG_ZONE_INSTRUCTION).toContain(checkpoint)
    expect(PENDING_STRONG_NOTE).toContain(checkpoint)
  })
})

describe('renderMilestone', () => {
  it('stamps the milestone at the end of the status row', () => {
    expect(renderMilestone(fields({ tier: 'L2' }), p, 3)).toBe([
      '[compress-hint] tier=L2 compress=normal zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4 milestone=3/10',
      TIER_INSTRUCTIONS.L2(p),
      POINTER,
    ].join('\n'))
  })
})

describe('renderStatus', () => {
  it('renders the dashboard and the manifest with its column legend', () => {
    expect(renderStatus(fields(), p)).toBe([
      STATUS_ROW,
      TIER_INSTRUCTIONS.L1(p),
      'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it; call context_status again for the next round:',
      'b1 | 50 | 2t | intent',
    ].join('\n'))
  })

  it('switches the manifest pointer to the forced wording', () => {
    expect(renderStatus(fields(), p, true)).toBe([
      '[context-status] tier=L1 compress=strong zone=100 tokens active=900 tokens projected=300 tokens activeBlocks=4',
      FORCED_COMPRESSION_INSTRUCTION,
      STRONG_ZONE_INSTRUCTION,
      'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it. Compress from this list now:',
      'b1 | 50 | 2t | intent',
    ].join('\n'))
  })
})
