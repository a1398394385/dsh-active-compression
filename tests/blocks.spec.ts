import { describe, expect, it } from 'vitest'
import { createUserMessage, type ContentBlock, type Message, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { buildView, protectedEntryIndices, renderManifest, type AccBlock, type AccEntry, type AccPricing, type AccView } from '../src/blocks.ts'
import { createSession, foldOf, writeSystem, writeTurn } from './support.ts'

/** 可预测的计价：每个内容块 10 token，每个字符 1 token。 */
const counting: AccPricing = {
  message: (message: Message, content?: readonly ContentBlock[]) => (content ?? message.content).length * 10,
  text: (text: string) => text.length,
}

interface ViewParams {
  tailTurns: number
  tailTokens: number
  tailUserMessages: number
  thinkingMode: 'independent' | 'with-tools'
}

const LOOSE: ViewParams = { tailTurns: 99, tailTokens: 1_000_000, tailUserMessages: 0, thinkingMode: 'independent' }

function view(session: Session, params: Partial<ViewParams> = {}): AccView {
  return buildView(foldOf(session), session.deriveMessages(), counting, { ...LOOSE, ...params })
}

function numbers(blocks: readonly AccBlock[]): number[] {
  return blocks.map(block => block.number)
}

/** 保护区下标按升序比较：集合里的插入顺序是从尾向前的。 */
function sorted(indices: ReadonlySet<number>): number[] {
  return [...indices].sort((left, right) => left - right)
}

function summary(text: string): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'acc-summary', depth: 1, method: 'normal' } })
}

/** 三个已结束的 turn；第一个带 reasoning、text 与一个 tool 对。 */
function history(): Session {
  const session = createSession('blocks')
  writeSystem(session)
  writeTurn(session, 1, { prompt: 'first', reasoning: 'plan one', text: 'answer one', tools: [['read', 'result one']] })
  writeTurn(session, 2, { prompt: 'second', text: 'answer two' })
  writeTurn(session, 3, { prompt: 'third', text: 'answer three' })
  return session
}

function entriesOf(session: Session): AccEntry[] {
  return view(session).entries
}

describe('buildView', () => {
  it('splits nodes into numbered blocks and prices a tool pair as call plus result', () => {
    const result = view(history())
    expect(result.blocks.map(block => [block.number, block.ref.part, block.tokens])).toEqual([
      [1, 'user', 10],
      [2, 'reasoning', 10],
      [3, 'text', 10],
      [4, 'tool', 20],
      [5, 'user', 10],
      [7, 'text', 10],
      [8, 'user', 10],
      [10, 'text', 10],
    ])
    expect(result.blocks[3]).toMatchObject({ callId: 'call-1-0', intent: 'read: {}' })
    expect(result.blocks[0]?.intent).toBe('first')
    expect(result.entries.map(entry => [entry.node.role, entry.tokens, entry.summary])).toEqual([
      ['system', 10, false],
      ['user', 10, false],
      ['assistant', 30, false],
      ['tool', 10, false],
      ['user', 10, false],
      ['assistant', 10, false],
      ['user', 10, false],
      ['assistant', 10, false],
    ])
    expect(result).toMatchObject({ zoneEdge: -1, zoneTokens: 0 })
    expect(result.lastSummary).toBeUndefined()
  })

  it('never lists ACC tool calls or results as candidates', () => {
    const session = createSession('blocks-acc')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'kept'], ['context_status', 'dashboard']] })
    writeTurn(session, 2, { prompt: 'two', text: 'again', tools: [['compress_context', '{"ok":true}']] })
    expect(foldOf(session).accCallIds).toEqual(['call-1-1', 'call-2-0'])
    const result = view(session)
    // 块视图照旧持有全部块（tokens 与计数要算它们），但 ACC 工具永不进候选/清单。
    expect(result.blocks.filter(block => block.ref.part === 'tool').map(block => block.intent.split(':')[0]))
      .toEqual(['read', 'context_status', 'compress_context'])
    const open = view(session, { tailTurns: 0, tailTokens: 0 })
    expect(open.candidates.filter(block => block.ref.part === 'tool').map(block => block.intent)).toEqual(['read: {}'])
  })

  it('prices a tool result without its call by the result alone', () => {
    const session = createSession('orphan')
    writeTurn(session, 1, { prompt: 'one', text: 'say', tools: [['read', 'the result text']] })
    const orphan = view(session).blocks.find(block => block.ref.part === 'tool')
    if (orphan === undefined) throw new Error('fixture: no tool block')
    expect(orphan).toMatchObject({ tokens: 20, intent: 'read: {}' })
    // 把调用方消息改成不含该调用，模拟源视图里的配对缺口。
    const messages = session.deriveMessages().map(message => message.role === 'assistant'
      ? { ...message, content: message.content.filter(block => block.type !== 'tool-call') }
      : message)
    const broken = buildView(foldOf(session), messages, counting, LOOSE)
    expect(broken.blocks.find(block => block.ref.part === 'tool')).toMatchObject({ tokens: 10, intent: 'the result text' })
  })

  it('walks backwards block by block, stopping as soon as either limit is exceeded', () => {
    const session = history()
    const byTurns = view(session, { tailTurns: 2 })
    expect(sorted(byTurns.protectedIndices)).toEqual([3, 4, 5, 6, 7])
    expect(numbers(byTurns.candidates)).toEqual([1, 2, 3])
    expect(numbers(byTurns.protectedBlocks)).toEqual([4, 5, 7, 8, 10])

    // 逐条累计到 30 token，超过 20 token 预算就停在 turn 2 的 user 块。
    const byTokens = view(session, { tailTurns: 2, tailTokens: 20 })
    expect(sorted(byTokens.protectedIndices)).toEqual([5, 6, 7])
    expect(numbers(byTokens.candidates)).toEqual([1, 2, 3, 4, 5])
    expect(numbers(byTokens.protectedBlocks)).toEqual([7, 8, 10])

    // 预算更小：第一块就已超过，只保护最后一条。
    const tiny = view(session, { tailTurns: 2, tailTokens: 1 })
    expect(sorted(tiny.protectedIndices)).toEqual([7])
    expect(numbers(tiny.candidates)).toEqual([1, 2, 3, 4, 5, 7, 8])
  })

  it('stops mid-turn instead of letting the whole previous turn swallow the candidates', () => {
    // 两个 turn、tailTurns=4 的会话：旧实现会把整个 turn 1 也吞进保护区，候选归零。
    const session = createSession('tail-block-walk')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'first', reasoning: 'plan one', text: 'answer one', tools: [['read', 'result one']] })
    writeTurn(session, 2, { prompt: 'second', text: 'answer two' })
    const result = view(session, { tailTurns: 4, tailTokens: 40 })
    expect(sorted(result.protectedIndices)).toEqual([2, 3, 4, 5])
    expect(numbers(result.candidates)).toEqual([1])
  })

  it('also protects the latest real user prompts outside the protected tail', () => {
    const session = history()
    const result = view(session, { tailTurns: 1, tailUserMessages: 2 })
    expect(sorted(result.protectedIndices)).toEqual([4, 5, 6, 7])
    expect(numbers(result.candidates)).toEqual([1, 2, 3, 4])
    expect(numbers(result.protectedBlocks)).toEqual([5, 7, 8, 10])
  })

  it('keeps everything before the last summary out of the candidates', () => {
    const session = createSession('zone')
    writeSystem(session)
    writeTurn(session, 1, { prompt: 'first', text: 'answer one' })
    session.append('user/message', summary('a summary'), { surfaceOp: 'append' })
    writeTurn(session, 2, { prompt: 'second', text: 'answer two' })
    writeTurn(session, 3, { prompt: 'third', text: 'answer three' })
    const result = view(session, { tailTurns: 1 })
    expect(result.zoneEdge).toBe(3)
    expect(result.zoneTokens).toBe(10)
    expect(result.lastSummary).toMatchObject({ summary: true, blocks: [] })
    expect(numbers(result.candidates)).toEqual([4])
  })

  it('keeps reasoning of a tool-calling message out of the manifest in with-tools mode', () => {
    const session = history()
    const result = view(session, { tailTurns: 1, thinkingMode: 'with-tools' })
    expect(numbers(result.blocks)).toEqual([1, 2, 3, 4, 5, 7, 8, 10])
    expect(numbers(result.candidates)).toEqual([1, 3, 4, 5])
    const second = buildView(foldOf(session), session.deriveMessages(), counting, { ...LOOSE, tailTurns: 1, thinkingMode: 'independent' })
    expect(numbers(second.candidates)).toEqual([1, 2, 3, 4, 5])
  })

  it('throws when the folded nodes and the derived messages disagree', () => {
    const session = history()
    expect(() => buildView(foldOf(session), session.deriveMessages().slice(1), counting, LOOSE))
      .toThrow(/folded surface has 8 message nodes but the session derives 7 messages/)
    expect(entriesOf(session)).toHaveLength(8)
  })

  it('uses the model-written tool description as the tool block intent', () => {
    const session = createSession('tool-intent')
    writeTurn(session, 1, {
      prompt: 'work',
      tools: [
        ['bash', 'ok', '{"command":"pnpm test","description":"Run the test suite"}'],
        ['read', 'text', '{"file_path":"src/a.ts"}'],
        ['glob', 'paths', '{"pattern":"*.ts","description":"   "}'],
        ['grep', 'matches', 'not json'],
      ],
    })
    const intents = view(session).blocks.filter(block => block.ref.part === 'tool').map(block => block.intent)
    expect(intents).toEqual([
      'bash: Run the test suite',
      'read: {"file_path":"src/a.ts"}',
      'glob: {"pattern":"*.ts","description":" "}',
      'grep: not json',
    ])
  })

  it('folds intents to one clipped line', () => {
    const session = createSession('intent')
    writeTurn(session, 1, { prompt: `  ${'word '.repeat(40)}\n\n tail  `, text: 'x'.repeat(101) })
    const [prompt, text] = view(session).blocks
    expect(prompt?.intent).toBe(`${'word '.repeat(19)}word…`)
    expect(text?.intent).toBe(`${'x'.repeat(99)}…`)
  })
})

describe('protectedEntryIndices', () => {
  it('walks one block at a time and stops after the limit is exceeded', () => {
    expect(protectedEntryIndices([], LOOSE).size).toBe(0)
    const entries = entriesOf(history())
    // 两个限制都为 0：纳入最后一条即超过。
    expect(sorted(protectedEntryIndices(entries, { tailTurns: 0, tailTokens: 0, tailUserMessages: 0 }))).toEqual([7])
    expect(sorted(protectedEntryIndices(entries, { tailTurns: 9, tailTokens: 30, tailUserMessages: 0 }))).toEqual([4, 5, 6, 7])
  })

  it('counts only real user prompts toward the user-prompt protection', () => {
    const session = history()
    session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'hint' }], source: { kind: 'acc-hint' } }), { surfaceOp: 'append' })
    session.append('user/message', summary('a summary'), { surfaceOp: 'append' })
    // 连续尾段只含最后一条；提示（8）与摘要（9）都不是真实用户输入。
    const indices = protectedEntryIndices(entriesOf(session), { tailTurns: 0, tailTokens: 1_000_000, tailUserMessages: 2 })
    expect(sorted(indices)).toEqual([4, 6, 9])
  })
})

describe('renderManifest', () => {
  const block = (number: number, tokens: number, intent = 'intent'): AccBlock => ({
    ref: { seq: SessionSeq(number), part: 'user' },
    number,
    tokens,
    age: 0,
    intent,
  })

  it('lists the largest blocks first with a stable order', () => {
    const ranked = renderManifest([block(1, 10), block(2, 30), block(3, 30), block(4, 20)], counting, 10_000)
    expect(ranked).toEqual({
      text: 'b2 | 30 | 0t | intent\nb3 | 30 | 0t | intent\nb4 | 20 | 0t | intent\nb1 | 10 | 0t | intent',
      numbers: [2, 3, 4, 1],
      exempt: 0,
    })
    expect(renderManifest([], counting, 10_000)).toEqual({ text: '', numbers: [], exempt: 0 })
  })

  it('exempts every block that does not fit, including the first when the budget is too small', () => {
    // 每行 19 个字符即 19 token：预算 40 放得下前两行，放不下第三行。
    const ranked = renderManifest([block(1, 10, 'short'), block(2, 30, 'short'), block(3, 30, 'short'), block(4, 20, 'short')], counting, 40)
    expect(ranked.text).toBe('b2 | 30 | 0t | short\nb3 | 30 | 0t | short')
    expect(ranked.numbers).toEqual([2, 3])
    expect(ranked.exempt).toBe(2)
    // 预算连首行都放不下时清单为空，不挤占超额的文本。
    expect(renderManifest([block(9, 1, 'intent')], counting, 1)).toEqual({ text: '', numbers: [], exempt: 1 })
  })
})
