// SPDX-License-Identifier: MIT
// Copyright (c) 2026 ACC upstream author (帅麾 / a1398394385) and contributors.
import { describe, expect, it } from 'vitest'
import {
  freshShadowDiagnostic,
  observeFreshShadow,
  resetFreshShadow,
  shadowProxyTokens,
  shadowSearchOutline,
  shadowTerminalDuplicateLines,
} from '../src/fresh-shadow.ts'

describe('fresh shadow is read-only and default-off', () => {
  it('uses the documented Unicode-code-point/4 proxy and collapses only strict repeated non-empty lines', () => {
    expect(shadowProxyTokens('abcdefgh')).toBe(2)
    expect(shadowProxyTokens('')).toBe(1)
    const line = `progress 10% completed ${'x'.repeat(80)}`
    const raw = `start\n${line}\n${line}\n${line}\nend`
    const reduced = shadowTerminalDuplicateLines(raw)
    expect(reduced?.reducer).toBe('terminal-duplicate-lines')
    expect(reduced?.text).toContain(`${line}\n[ACC shadow: previous line repeated 3 times]`)
    expect(shadowTerminalDuplicateLines('a\nb\nc')).toBeNull()
  })

  it('outlines search hits while preserving every location, first body and risk line', () => {
    const raw = [
      'src/a.ts:10:ordinary body',
      'src/a.ts:11:another ordinary body',
      'src/a.ts:12:third ordinary body with some extra context',
      'src/a.ts:13:fourth ordinary body with some extra context',
      'src/b.ts:20:warning: possible issue',
      'src/b.ts:21:more ordinary body',
      'src/b.ts:22:more ordinary body two',
      'src/b.ts:23:more ordinary body three',
      'src/b.ts:24:more ordinary body four',
    ].join('\n')
    const reduced = shadowSearchOutline(raw)
    expect(reduced?.reducer).toBe('search-outline')
    expect(reduced!.text).toContain('src/a.ts: 10, 11, 12, 13')
    expect(reduced!.text).toContain('src/b.ts: 20, 21, 22, 23, 24')
    expect(reduced!.text).toContain('first: src/a.ts:10:ordinary body')
    expect(reduced!.text).toContain('risk: src/b.ts:20:warning: possible issue')
    expect(reduced!.text.length).toBeLessThan(raw.length)
  })

  it('never emits diagnostics while disabled, and skips errors/upstream truncation', () => {
    const session = {}
    resetFreshShadow(session)
    observeFreshShadow(session, { type: 'tool/call', data: { callId: 'c1', name: 'pwsh' } }, false)
    observeFreshShadow(session, { type: 'tool/result', data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'x\nx' }] } } }, false)
    expect(freshShadowDiagnostic(session)).toBeNull()

    observeFreshShadow(session, { type: 'tool/call', data: { callId: 'c2', name: 'pwsh' } }, true)
    observeFreshShadow(session, { type: 'tool/result', data: { message: { toolCallId: 'c2', isError: true, content: [{ type: 'text', text: 'boom' }] } } }, true)
    observeFreshShadow(session, { type: 'tool/call', data: { callId: 'c3', name: 'grep' } }, true)
    observeFreshShadow(session, { type: 'tool/result', data: { message: { toolCallId: 'c3', content: [{ type: 'text', text: 'Omitted 123 lines\nmore' }] } } }, true)
    const diagnostic = freshShadowDiagnostic(session)!
    expect(diagnostic).toContain('read-only, no surface writes')
    expect(diagnostic).toContain('"error-result":1')
    expect(diagnostic).toContain('"upstream-truncated":1')
  })

  it('evaluates a large terminal result in memory at both thresholds without mutating its content', () => {
    const session = {}
    resetFreshShadow(session)
    const raw = `${'progress 10% ok\n'.repeat(1_100)}done`
    const snapshot = raw
    observeFreshShadow(session, { type: 'tool/call', data: { callId: 'big', name: 'pwsh' } }, true)
    observeFreshShadow(session, { type: 'tool/result', data: { message: { toolCallId: 'big', content: [{ type: 'text', text: raw }] } } }, true)
    expect(raw).toBe(snapshot)
    const diagnostic = freshShadowDiagnostic(session)!
    expect(diagnostic).toContain('"threshold":4096')
    expect(diagnostic).toContain('"threshold":8192')
    expect(diagnostic).toContain('"terminal-duplicate-lines"')
    expect(diagnostic).toContain('"withinAbsolute":1')
  })
})
