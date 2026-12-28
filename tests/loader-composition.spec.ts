/**
 * 真实 Loader 组合：`tests/fixtures/cordis.yml` 是 ACC 可用的装配形态。
 */

import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context, FiberState } from '@deepseek-ai/cordis'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { createTestAgent, mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { type SessionId } from '@deepseek-ai/dsh-session'
import { PROVIDER, ROUTE, WindowAdapter, bulk, textReply, toolReply, userMessage } from './support.ts'
import * as acc from '../src/index.ts'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** 夹具点名不到的模块不让加载：夹具必须点名它在 devDependencies 里有的包。 */
const modules = new Map<string, unknown>([
  ['@deepseek-ai/dsh-llm', LlmRuntime],
  ['@deepseek-ai/dsh-session-store', SessionStore],
  ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
  ['@deepseek-ai/dsh-agent', AgentRegistry],
  ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
  ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
  ['@deepseek-ai/dsh-tools', ToolRuntime],
  ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
  ['@deepseek-ai/dsh-token-meter', TokenMeter],
  ['@deepseek-ai/dsh-compaction-basic', BasicCompactionEngine],
  ['@deepseek-ai/dsh-compaction-tool-result-pruner', ToolResultPruner],
  ['dsh-active-compression', acc],
])

/** 夹具点名不到的模块不让加载。 */
async function importFixture(specifier: string): Promise<unknown> {
  const module = modules.get(specifier)
  if (module === undefined) throw new Error(`unexpected Loader import: ${specifier}`)
  return module
}

/** 夹具的全部行。 */
const FIXTURE = readFileSync(join(import.meta.dirname, 'fixtures', 'cordis.yml'), 'utf8').split('\n')

/** 写出一份 `cordis.yml`，再用 Loader 的 include 插件加载它。 */
async function loadYaml(lines: readonly string[]): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-active-compression-loader-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [...lines].join('\n'))

  context = new Context()
  context.baseUrl = pathToFileURL(root).href + '/'
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  context.loader.builtins.group = Group
  // 只换掉模块解析：夹具点名的包由本测试直接提供，不走 Node 的模块图。
  const internal = context.loader.internal
  if (internal === undefined) throw new Error('Loader exposes no internal module loader')
  context.loader.internal = new Proxy(internal, {
    // oxlint-disable-next-line typescript/no-unsafe-return -- 只转发 Node 内部加载器自己的属性，本测试不改写它们。
    get: (target, property) => property === 'import' ? importFixture : Reflect.get(target, property),
  })
  await context.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await context.loader.await()
  return context
}

describe('real Loader composition', () => {
  it('loads the ACC fixture with an isolated compaction group', async () => {
    const loaded = await loadYaml(FIXTURE)
    const unloaded = [...loaded.loader.entries()]
      .filter(entry => entry.options.name !== 'cordis:group' && entry.fiber === undefined && !entry.disabled)
      .map(entry => entry.options.name)
    expect(unloaded).toEqual([])
    const group = [...loaded.loader.entries()].find(entry => entry.options.name === 'cordis:group')
    expect(group?.ctx.get('compaction')).toBeInstanceOf(BasicCompactionEngine)
    expect(group?.ctx.get('compaction')).toMatchObject({ config: { auto: false } })
    expect(group?.ctx.get('toolResultPruner')).toBeInstanceOf(ToolResultPruner)
    // 隔离组之外看不到这个关闭了自动链的压缩服务；会话服务等普通服务对组内仍然可见。
    expect(loaded.get('compaction')).toBeUndefined()
    expect(loaded.get('sessions')).toBeInstanceOf(SessionStore)
  })

  it('stays active in standby mode when the fixture leaves automatic compaction on', async () => {
    const loaded = await loadYaml(FIXTURE.map(line => line.trim() === 'auto: false' ? line.replace('false', 'true') : line))
    const entry = [...loaded.loader.entries()].find(candidate => candidate.options.name === 'dsh-active-compression')
    expect(entry).toBeDefined()
    expect(entry?.fiber?.state).toBe(2 /* FiberState.ACTIVE */)
    const group = [...loaded.loader.entries()].find(candidate => candidate.options.name === 'cordis:group')
    expect(group?.ctx.get('compaction')).toMatchObject({ config: { auto: true } })
  })

  it('hot-applies volatile threshold updates through Loader without restarting the fiber', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-active-compression-hot-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      '- id: compaction',
      '  name: cordis:group',
      '  group: true',
      '  isolate:',
      '    compaction: true',
      '  config:',
      '    - id: compaction-basic',
      '      name: "@deepseek-ai/dsh-compaction-basic"',
      '      config:',
      '        auto: false',
      '    - id: active-compression',
      '      name: dsh-active-compression',
      '      config:',
      '        l1Unit: fixed',
      '        l2Unit: fixed',
      '        l3Unit: fixed',
      '        l1: 50000',
      '        l2: 100000',
      '        l3: 200000',
      '        tailTurns: 0',
      '        tailTokens: 0',
      '        tailUserMessages: 0',
    ].join('\n'))

    context = new Context()
    await mountAgentLoopTestDependencies(context)
    await context.plugin(AgentLoop, {})
    await context.plugin(TokenMeter)
    context.llm.registerAdapter([PROVIDER], new WindowAdapter([
      toolReply('c1', 'context_status', {}),
      textReply('ok-1'),
      toolReply('c2', 'context_status', {}),
      textReply('ok-2'),
    ]))

    await context.plugin(Loader)
    context.loader.builtins.include = Include
    context.loader.builtins.group = Group
    const internal = context.loader.internal
    if (internal === undefined) throw new Error('Loader exposes no internal module loader')
    context.loader.internal = new Proxy(internal, {
      // oxlint-disable-next-line typescript/no-unsafe-return -- 只转发 Node 内部加载器自己的属性，本测试不改写它们。
      get: (target, property) => property === 'import' ? importFixture : Reflect.get(target, property),
    })
    await context.loader.create({
      name: 'cordis:include',
      config: { path: pathToFileURL(configPath).href },
    })
    await context.loader.await()

    const accEntry = [...context.loader.entries()].find(entry => entry.options.name === 'dsh-active-compression')
    if (accEntry?.fiber === undefined) throw new Error('fixture: active-compression fiber missing')
    const fiberBefore = accEntry.fiber

    const agent = await createTestAgent(context, brandString<SessionId>('loader-hot'), ROUTE)
    agent.followup(userMessage(bulk('PROMPT_A ', 200)))
    await agent.whenIdle()

    const firstResult = agent.session.snapshotEvents().find(event => event.type === 'tool/result')
    expect(firstResult?.type === 'tool/result' ? firstResult.data.error?.code : undefined).toBe('ACC_CONTEXT_TOO_SMALL')
    expect(agent.session.snapshotEvents().some(event => event.type === 'user/message'
      && event.data.source.kind === 'acc-hint'
      && event.data.content.some(block => block.type === 'text' && !/^\[context: \d+K?\/\d+K?\]$/.test(block.text)))).toBe(false)

    await accEntry.update({
      ...accEntry.options,
      config: {
        ...accEntry.options.config,
        l1: 0,
        l2: 1,
      },
    })
    expect(accEntry.fiber).toBe(fiberBefore)

    agent.followup(userMessage(bulk('PROMPT_B ', 200)))
    await agent.whenIdle()

    const results = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    const secondResult = results[1]
    expect(secondResult?.type).toBe('tool/result')
    if (secondResult?.type === 'tool/result') {
      expect(secondResult.data.error).toBeUndefined()
      const text = secondResult.data.message.content.map(block => block.type === 'text' ? block.text : '').join('')
      expect(text).toContain('tier=L2')
    }
    expect(agent.session.snapshotEvents().some(event => event.type === 'user/message'
      && event.data.source.kind === 'acc-hint'
      && event.data.content.some(block => block.type === 'text' && block.text.includes('[compression check]')))).toBe(true)
  })
})
