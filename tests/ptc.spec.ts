import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { expect, it } from 'vitest'
import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { defineTool, type ToolRegistry } from '@deepseek-ai/dsh-tools'
import { runtimeOf } from '../src/runtime.ts'
import { bulk, foldOf, mountAcc, resultText, textReply, toolReply, type Script } from './support.ts'

async function mountPtc(script: Script, escalate = false) {
  const h = await mountAcc([
    ...(escalate ? [] : [toolReply('old', 'run_code', {
      description: '旧结果',
      code: "inspect('ORIGINAL_OUTPUT'.repeat(60))",
    })]),
    textReply('旧回答'), textReply('保留'), ...script,
  ], {
    config: {
      l1Unit: 'fixed', l2Unit: 'fixed', l3Unit: 'fixed',
      tailTokensUnit: 'fixed', minCompressUnit: 'fixed', targetUnit: 'fixed',
      l1: 0, l2: escalate ? 2 : 100_000, l3: escalate ? 3 : 200_000,
      tailTurns: 1, tailTokens: 1, tailUserMessages: 0, minCompress: 1, losslessToolArchive: true,
    },
    before: async (ctx) => {
      await ctx.plugin(FsLocal)
      await ctx.plugin(WorkingDirectory)
      await ctx.plugin(Subprocess)
      await ctx.plugin(Sandbox)
      await ctx.plugin(SandboxPolicy, { mode: 'read-only' })
      await ctx.plugin(NodePtcRuntime, { stopGraceMs: 100, graceMs: 100 })
      ctx.tools.register(defineTool({
        name: 'echo',
        description: '回显',
        parameters: { text: { type: 'string', required: true } },
        output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
        async execute(args) { return args.text },
      }))
    },
  })
  const agent = await h.agent('ptc')
  new PtcToolRegistry(agent.ctx, { name: 'run_code', host: 'bound' }).mountRoot()
  await h.say(agent, bulk('旧消息', 3000))
  await h.say(agent, '尾部')
  return { ...h, agent, results: () => agent.session.snapshotEvents().flatMap(event =>
    event.type === 'tool/result' ? [resultText(event.data.message)] : []) }
}

it('在真实 PTC 程序内读取清单和归档目录', async () => {
  const h = await mountPtc([
    toolReply('status', 'run_code', { description: '查询', code: 'inspect(await tools.context_status({}), await tools.recall_archived_tool({}))' }),
    textReply('完成'),
  ])
  await h.say(h.agent, '查询')
  expect(h.results().at(-1)).toContain('[context-status]')
})

it('在同一个程序内按顺序和并行混用普通工具与压缩', async () => {
  const h = await mountPtc([
    toolReply('mix', 'run_code', { description: '混合调用', code: `
      await tools.context_status({})
      inspect(await tools.echo({text: 'before'}))
      inspect(await Promise.all([
        tools.echo({text: 'parallel'}),
        tools.compress_context({keep: [], summary: 'PTC_SUMMARY'}),
        tools.echo({text: 'after'})
      ]))
      inspect(await tools.echo({text: 'last'}))
    ` }),
    textReply('完成'),
  ])
  await h.say(h.agent, '压缩')
  expect(h.results().at(-1)).toMatch(/before[\s\S]*parallel[\s\S]*after[\s\S]*last/)
  expect(JSON.stringify(h.agent.session.deriveMessages())).toContain('PTC_SUMMARY')
})

it.each([
  ['抛错', /AFTER_COMMIT/],
  ['超时', /timeout|timed out/i],
  ['取消', /aborted/i],
] as const)('压缩提交后%s，下一步确认提交并回读归档', async (failure, expected) => {
  const h = await mountPtc([
    toolReply('fail', 'run_code', { description: '压缩后失败', timeoutMs: failure === '超时' ? 500 : 5000,
      code: `
        await tools.context_status({})
        await tools.compress_context({keep: [], summary: 'COMMITTED'})
        ${failure === '抛错' ? 'throw new Error("AFTER_COMMIT")' : 'await new Promise(() => {})'}
      ` }),
    options => toolReply('recall', 'run_code', { description: '回读',
      code: `inspect(await tools.recall_archived_tool({seq: ${foldOf(h.agent.session).archivedSeqs[0]}}))` })(options),
    textReply('完成'),
  ])
  if (failure === '取消') {
    h.ctx.on('tools/result', (exec) => {
      if (exec.name === 'compress_context') h.agent.cancel({ kind: 'user' })
    })
  }
  await h.say(h.agent, '执行')
  if (failure === '取消') await h.say(h.agent, '继续')
  expect(h.results()[1]).toMatch(expected)
  expect(h.results()[2]).toContain('ORIGINAL_OUTPUT')
  const messages = JSON.stringify(h.agent.session.deriveMessages())
  expect(messages).toContain('COMMITTED')
  expect(messages).toContain('Compression already committed')
  expect(foldOf(h.agent.session).broken).toBe(false)
})

it('强制轮只放行压缩，提交后同一程序仍不能调用普通工具', async () => {
  const h = await mountPtc([
    textReply('继续'),
    toolReply('first', 'run_code', { description: '普通调用', code: "inspect(await tools.echo({text:'first'}))" }),
    toolReply('forced', 'run_code', { description: '强制压缩', code: `
      inspect(await tools.compress_context({keep: [], summary: 'STRONG'}))
      inspect(await tools.echo({text:'forbidden'}))
    ` }),
    toolReply('next', 'run_code', { description: '恢复', code: "inspect(await tools.echo({text:'next'}))" }),
    textReply('完成'),
  ], true)
  await h.say(h.agent, '继续')
  await h.say(h.agent, '现在')
  expect(h.results()[0]).toContain('Level-3 forced round')
  expect(h.results()[1]).toContain('"forced":true')
  expect(h.results()[1]).toContain('Level-3 forced round')
  expect(h.results()[2]).toContain('next')
})

it('限制压缩工具时不向 PTC 程序提供半套 ACC', async () => {
  const h = await mountPtc([
    toolReply('limited', 'run_code', { description: '检查', code: "inspect([typeof tools.context_status, typeof tools.compress_context])" }),
    textReply('完成'),
  ])
  h.agent.ctx.tools.restrict({ deny: ['compress_context'] })
  await h.say(h.agent, '检查')
  expect(h.results().at(-1)).not.toContain('function')
  expect(h.results().at(-1)).toContain('undefined')
})

it('并行提交同一清单时只有第一次写入摘要', async () => {
  const h = await mountPtc([
    toolReply('twice', 'run_code', { description: '并行提交', code: `
      await tools.context_status({})
      const results = await Promise.allSettled(['FIRST_ONLY', 'DUPLICATE'].map(summary =>
        tools.compress_context({keep: [], summary})))
      inspect(results.map(result => result.status))
    ` }),
    textReply('完成'),
  ])
  await h.say(h.agent, '并行')
  expect(h.results().at(-1)).toMatch(/fulfilled[\s\S]*rejected/)
  const summaries = h.agent.session.deriveMessages().filter(message =>
    message.role === 'user' && message.source.kind === 'acc-summary')
  expect(summaries).toHaveLength(1)
  expect(JSON.stringify(summaries)).toContain('FIRST_ONLY')
})

it('强制轮的空程序不算成功，下一次仍须压缩', async () => {
  const h = await mountPtc([
    textReply('继续'),
    toolReply('empty', 'run_code', { description: '空程序', code: 'inspect(2)' }),
    toolReply('retry', 'run_code', { description: '重试', code: `
      inspect(await tools.compress_context({keep: [], summary: 'RETRY'}))
    ` }),
    textReply('完成'),
  ], true)
  await h.say(h.agent, '继续')
  await h.say(h.agent, '现在')
  expect(h.results()[1]).toContain('"forced":true')
  expect(h.results()[1]).toContain('"countedAsSuccess":true')
})

it('宿主包装 run_code 后仍能使用 PTC 压缩工具', async () => {
  const h = await mountPtc([
    toolReply('wrapped', 'run_code', { description: '查询', code: 'inspect(await tools.context_status({}))' }),
    textReply('完成'),
  ])
  let root: Pick<ToolRegistry, 'get' | 'getAll'>
  const origin = h.agent.ctx.tools.get('run_code', h.agent)!
  const wrapped = { ...origin, origin }
  h.agent.ctx.tools.setHosts({
    register() { throw new Error('宿主仅包装根工具') },
    include(source) {
      root = source
      return () => {}
    },
    get(name, scope) {
      return root.get(name, scope) === origin ? wrapped : undefined
    },
    getAll(scope) { return root.getAll(scope).map(tool => tool === origin ? wrapped : tool) },
  })
  await h.say(h.agent, '查询')
  expect(h.results().at(-1)).toContain('[context-status]')
})

it('之前的刷新标记不会让未提交压缩的失败程序收到恢复提示', async () => {
  const h = await mountPtc([
    toolReply('fail', 'run_code', { description: '失败', code: 'throw new Error("NO_COMMIT")' }),
    textReply('完成'),
  ])
  runtimeOf(h.agent.session).fallback = false
  h.ctx.tools.guard((exec) => {
    if (exec.name === 'run_code') runtimeOf(h.agent.session).pendingPostCompressRefresh = 'minor'
    return undefined
  })
  await h.say(h.agent, '执行')
  expect(h.results().at(-1)).toContain('NO_COMMIT')
  expect(JSON.stringify(h.agent.session.deriveMessages())).not.toContain('Compression already committed')
})
