/**
 * 预览适配层：上游 client.js 原文不变，这里提供最小的 ctx、示例 projection 与样例数据。
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import './client.js'

const h = React.createElement
const { useMemo, useState } = React
const NS = 'proactive-compact'
const PROJECTION = 'proactiveCompact'

const DEFAULT_PROMPT_INSTRUCTION = 'Use summary as part of your normal workflow, not as a last resort: '
  + 'when a sub-phase ends or earlier history is mostly noise, save the details that must survive into the handoff, '
  + 'then call summary once — it compacts immediately, so stay in the same turn. '
  + 'Compact early rather than waiting for the context window to fill, and continue the task.'

const DATA_CALLS = [
  { callId: 'c-1', turn: 1, step: 4, status: 'compacted', shadowedItems: 14, shadowedTokens: 3596, handoff: '把已确认的方案写入文档，继续实现压缩器' },
  { callId: 'c-2', turn: 1, step: 9, status: 'unchanged', reason: 'no-range' },
  { callId: 'c-3', turn: 2, step: 2, status: 'compacted', shadowedItems: 41, shadowedTokens: 18652, focus: '保留接口签名和失败用例，不要把摘要当事实', handoff: '修完类型错误后重跑单测' },
  { callId: 'c-4', turn: 2, step: 8, status: 'unchanged', reason: 'busy' },
  { callId: 'c-5', turn: 3, step: 3, status: 'error', error: 'compaction backend unavailable' },
  { callId: 'c-6', turn: 3, step: 7, status: 'compacted', shadowedItems: 9, shadowedTokens: 2680 },
  { callId: 'c-7', turn: 4, step: 1, status: 'unknown', note: '未匹配到已知返回文本' },
  { callId: 'c-8', turn: 4, step: 2, status: 'unchanged', reason: 'no-range' },
  { callId: 'c-9', turn: 4, step: 4, status: 'compacted', shadowedItems: 22, shadowedTokens: 8420, handoff: '修完类型错误后重跑单测' },
  { callId: 'c-10', turn: 4, step: 5, status: 'pending' },
]

const EMPTY_VIEW = {
  totals: { calls: 0, compacted: 0, unchanged: 0, errors: 0 },
  calls: [],
}

const DATA_VIEW = {
  totals: { calls: DATA_CALLS.length, compacted: 4, unchanged: 3, errors: 1 },
  calls: DATA_CALLS,
}

/** 模拟 configForms 的 snapshot + 乐观写回；只实现本面板会用到的 set path。 */
function createForm() {
  let snapshot = {
    status: 'ready',
    writable: true,
    revision: 1,
    value: {
      summaryInstruction: '',
      promptInstruction: DEFAULT_PROMPT_INSTRUCTION,
      promptOrders: [500, 3100, 5000, 10200],
    },
  }
  const listeners = new Set()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot() {
      return snapshot
    },
    async mutate(ops, revision) {
      if (revision !== snapshot.revision) return false
      const value = structuredClone(snapshot.value)
      for (const op of ops) {
        if (op.op !== 'set') continue
        let target = value
        for (let index = 0; index < op.path.length - 1; index += 1) target = target[op.path[index]]
        target[op.path.at(-1)] = op.value
      }
      snapshot = { ...snapshot, value, revision: snapshot.revision + 1 }
      for (const listener of listeners) listener()
      return true
    },
  }
}

function createSessions(view) {
  const listState = {
    projectionsBySession: view === undefined
      ? {}
      : { 'demo-session': { values: { [PROJECTION]: view } } },
  }
  return {
    list: {
      subscribe() {
        return () => {}
      },
      getSnapshot() {
        return listState
      },
    },
    refreshProjections() {
      return Promise.resolve()
    },
  }
}

function createRemote(mode, view) {
  const result = mode === 'error'
    ? { ok: false, error: { code: 'unavailable' } }
    : { ok: true, value: { kind: 'sequenced', values: { [PROJECTION]: view } } }
  return {
    session: {
      projections: async () => result,
    },
  }
}

const form = createForm()
const dictionaries = {}
let Panel = null
let tabType = null

const fakeCtx = {
  effect(execute) {
    execute()
  },
  locale: {
    register(namespace, copy) {
      dictionaries[namespace] = copy
    },
    bind(namespace) {
      return key => dictionaries[namespace].zh[key] ?? key
    },
  },
  sidebarRightTabs: {
    register(definition) {
      tabType = definition
      return () => {}
    },
  },
  slots: {
    inject(_name, callback) {
      return callback()
    },
    register(_options, component) {
      Panel = component
      return () => {}
    },
  },
  sessions: createSessions(DATA_VIEW),
  remote: createRemote('data', DATA_VIEW),
  configForms: { get: () => form },
}

const plugin = window.__proactiveCompactDefinition.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`未预期的 require: ${specifier}`)
})

plugin.apply(fakeCtx)

if (Panel === null) throw new Error('client.js 没有注册 sidebar.right.pane.tab 组件')
if (tabType === null) throw new Error('client.js 没有注册右侧栏 tab 类型')

const pageQuery = new URLSearchParams(location.search)
const startMode = ['data', 'empty', 'error'].includes(pageQuery.get('mode')) ? pageQuery.get('mode') : 'data'
const startLang = pageQuery.get('lang') === 'en' ? 'en' : 'zh'

function App() {
  const [mode, setMode] = useState(startMode)
  const [lang, setLang] = useState(startLang)

  const t = useMemo(() => {
    const copy = dictionaries[NS]
    return key => copy[lang]?.[key] ?? copy.zh[key] ?? key
  }, [lang])

  const view = mode === 'error' ? undefined : mode === 'empty' ? EMPTY_VIEW : DATA_VIEW
  const sessions = useMemo(() => createSessions(view), [mode])
  const remote = useMemo(() => createRemote(mode, view), [mode])

  return h('main', { className: 'page' },
    h('header', { className: 'head' },
      h('p', { className: 'kicker' }, 'sparkjokerben/dsh-proactive-compact · v0.2.6'),
      h('h1', null, '右侧栏 tab · 源码直用预览'),
      h('p', { className: 'lede' },
        '面板内容由上游 client.js 的 DebugPanel 直接渲染；这里只模拟 DSH 的 ctx（locale、slots、configForms）与一份示例 projection 数据。'),
    ),
    h('div', { className: 'controls' },
      h('div', { className: 'seg', role: 'group', 'aria-label': '数据状态' },
        [['data', '有数据'], ['empty', '空会话'], ['error', '读取失败']].map(([value, label]) => h('button', {
          key: value,
          type: 'button',
          className: `seg-btn${mode === value ? ' active' : ''}`,
          'aria-pressed': mode === value,
          onClick: () => setMode(value),
        }, label))),
      h('button', {
        type: 'button',
        className: 'lang',
        onClick: () => setLang(lang === 'zh' ? 'en' : 'zh'),
      }, lang === 'zh' ? '中文' : 'English'),
    ),
    h('div', { className: 'sidebar-frame' },
      h('div', { className: 'tabstrip' },
        h('span', { className: 'tab' },
          t('tab.title'),
          h('span', { className: 'tab-close', 'aria-hidden': true }, '×')),
        h('span', { className: 'add', 'aria-hidden': true }, '+')),
      h('div', { className: 'panel-body' },
        h(Panel, {
          key: `${mode}-${lang}`,
          t,
          sessionId: 'demo-session',
          useProjection: mode === 'error' ? undefined : key => key === PROJECTION ? view : undefined,
          sessions,
          remote,
          form,
        })),
    ),
    h('p', { className: 'foot' },
      'client.js 为上游原文（未改）；壳、主题与数据为本地预览。'),
  )
}

createRoot(document.getElementById('root')).render(h(App))
