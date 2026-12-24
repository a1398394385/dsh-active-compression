/**
 * 读取与切换各 Agent Preset 内置压缩和 `/compact` 命令的 Host 助手。
 *
 * 通过 `ctx.configEditor` 修改各 `@deepseek-ai/dsh-agent-preset` 条目下的 `plugins`：
 * 开启接管时将 `@deepseek-ai/dsh-compaction-basic` 的 `auto` 设为 `false`，并将
 * `@deepseek-ai/dsh-command-compact` 设为 `disabled: true`；恢复时优先从 `inherited`
 * 还原对应字段，使内置 preset 与基线一致并自动从 `cordis.patch.yml` 清理覆写行。
 *
 * @module
 */

import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-config-editor'
import type { ConfigEditor } from '@deepseek-ai/dsh-config-editor'
import type { Entry } from '@deepseek-ai/cordis-plugin-loader'
import type { AccPresetStatus } from './types.ts'

const AGENT_PRESET_PLUGIN = '@deepseek-ai/dsh-agent-preset'
const COMPACTION_BASIC_PLUGIN = '@deepseek-ai/dsh-compaction-basic'
const COMMAND_COMPACT_PLUGIN = '@deepseek-ai/dsh-command-compact'
const PTC_TOOL_REGISTRY_PLUGIN = '@deepseek-ai/dsh-tool-registry-ptc'
const AGENT_TOOL_PRESENTATION_PLUGIN = '@deepseek-ai/dsh-agent-tool-presentation'

type PlainRecord = Record<string, unknown>

function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function scanPresetPlugins(
  plugins: readonly unknown[],
  state: { autoCompactionDisabled: boolean; manualCompactHidden: boolean; ptcRoot: boolean },
): void {
  for (const item of plugins) {
    if (!isRecord(item) || item.disabled === true) continue
    if (item.group === true && Array.isArray(item.config)) {
      scanPresetPlugins(item.config, state)
      continue
    }
    if (item.name === PTC_TOOL_REGISTRY_PLUGIN) {
      state.ptcRoot = true
      continue
    }
    if (item.name === AGENT_TOOL_PRESENTATION_PLUGIN) {
      if (isRecord(item.config) && item.config.mode === 'ptc') state.ptcRoot = true
      continue
    }
    if (item.name === COMPACTION_BASIC_PLUGIN) {
      if (!isRecord(item.config) || item.config.auto !== false) state.autoCompactionDisabled = false
      continue
    }
    if (item.name === COMMAND_COMPACT_PLUGIN) {
      state.manualCompactHidden = false
    }
  }
}

/**
 * 从单条 `agent-preset` Loader 条目解析其压缩接管状态。
 * @param entryId - Profile Loader 条目 id。
 * @param config - 该条目的原始配置对象。
 * @returns 解析后的状态，若条目结构不是合法 preset 配置则返回 `undefined`。
 */
export function inspectPresetEntry(entryId: string, config: unknown): AccPresetStatus | undefined {
  if (!isRecord(config) || typeof config.id !== 'string' || !Array.isArray(config.plugins)) return undefined
  const state = { autoCompactionDisabled: true, manualCompactHidden: true, ptcRoot: false }
  scanPresetPlugins(config.plugins, state)
  return {
    entryId,
    presetId: config.id,
    ...(typeof config.name === 'string' && config.name !== '' ? { name: config.name } : {}),
    autoCompactionDisabled: state.autoCompactionDisabled,
    manualCompactHidden: state.manualCompactHidden,
    accReady: !state.ptcRoot && state.autoCompactionDisabled && state.manualCompactHidden,
    ...(state.ptcRoot ? { unsupportedReason: 'ptc' as const } : {}),
  }
}

function editablePresetEntries(editor: ConfigEditor): Entry[] {
  return editor.entries().filter(
    entry => entry.options.name === AGENT_PRESET_PLUGIN && entry.options.disabled !== true,
  )
}

/**
 * 读取当前 profile 中全部可编辑 Agent Preset 的压缩与 `/compact` 状态。
 * @param ctx - Host 插件上下文。
 * @returns 可写性标识与各 preset 状态列表。
 */
export function readPresetCompactionStatuses(ctx: Context): { writable: boolean; presets: AccPresetStatus[] } {
  const editor = ctx.get('configEditor')
  if (editor === undefined) return { writable: false, presets: [] }
  const presets: AccPresetStatus[] = []
  for (const entry of editablePresetEntries(editor)) {
    const status = inspectPresetEntry(entry.options.id, entry.options.config)
    if (status !== undefined) presets.push(status)
  }
  return { writable: true, presets }
}

function matchInheritedItem(
  item: PlainRecord,
  index: number,
  inheritedList: readonly unknown[],
): PlainRecord | undefined {
  if (typeof item.id === 'string') {
    const byId = inheritedList.find(candidate => isRecord(candidate) && candidate.id === item.id)
    if (isRecord(byId)) return byId
  }
  const atIndex = inheritedList[index]
  if (isRecord(atIndex) && atIndex.name === item.name) return atIndex
  if (typeof item.name === 'string') {
    const byName = inheritedList.find(candidate => isRecord(candidate) && candidate.name === item.name)
    if (isRecord(byName)) return byName
  }
  return undefined
}

function patchPluginsForAcc(plugins: readonly unknown[]): unknown[] {
  return plugins.map((item) => {
    if (!isRecord(item)) return item
    if (item.group === true && Array.isArray(item.config)) {
      return { ...item, config: patchPluginsForAcc(item.config) }
    }
    if (item.name === COMPACTION_BASIC_PLUGIN) {
      const nextConfig: PlainRecord = isRecord(item.config) ? { ...item.config, auto: false } : { auto: false }
      return { ...item, config: nextConfig }
    }
    if (item.name === COMMAND_COMPACT_PLUGIN) {
      return { ...item, disabled: true }
    }
    return item
  })
}

function restoreCompactionBasic(item: PlainRecord, inherited: PlainRecord | undefined): PlainRecord {
  const next: PlainRecord = { ...item }
  if (inherited !== undefined) {
    if (isRecord(inherited.config) && 'auto' in inherited.config) {
      const nextConfig: PlainRecord = isRecord(item.config) ? { ...item.config } : {}
      nextConfig.auto = inherited.config.auto
      next.config = nextConfig
    } else if (isRecord(item.config)) {
      const nextConfig: PlainRecord = { ...item.config }
      delete nextConfig.auto
      if (Object.keys(nextConfig).length === 0 && !('config' in inherited)) {
        delete next.config
      } else {
        next.config = nextConfig
      }
    }
    return next
  }
  if (isRecord(item.config)) {
    const nextConfig: PlainRecord = { ...item.config }
    delete nextConfig.auto
    if (Object.keys(nextConfig).length === 0) delete next.config
    else next.config = nextConfig
  }
  return next
}

function restoreCommandCompact(item: PlainRecord, inherited: PlainRecord | undefined): PlainRecord {
  const next: PlainRecord = { ...item }
  if (inherited !== undefined && 'disabled' in inherited) {
    next.disabled = inherited.disabled
  } else {
    delete next.disabled
  }
  return next
}

function restorePluginsFromInherited(plugins: readonly unknown[], inheritedPlugins: readonly unknown[]): unknown[] {
  return plugins.map((item, index) => {
    if (!isRecord(item)) return item
    const inherited = matchInheritedItem(item, index, inheritedPlugins)
    if (item.group === true && Array.isArray(item.config)) {
      const inheritedChildren = inherited !== undefined && inherited.group === true && Array.isArray(inherited.config)
        ? inherited.config
        : []
      return { ...item, config: restorePluginsFromInherited(item.config, inheritedChildren) }
    }
    if (item.name === COMPACTION_BASIC_PLUGIN) return restoreCompactionBasic(item, inherited)
    if (item.name === COMMAND_COMPACT_PLUGIN) return restoreCommandCompact(item, inherited)
    return item
  })
}

/**
 * 在纯函数级别计算单条 preset 配置切换后的下一个配置对象。
 * @param current - 当前生效的 preset 配置。
 * @param inherited - 来自 bundle 层继承的基准配置（仅在 `enableAcc: false` 时用于还原）。
 * @param enableAcc - `true` 关闭内置自动压缩并隐藏 `/compact`；`false` 还原到继承配置。
 * @returns 变换后的配置对象；若当前配置不是合法 preset 配置则原样返回。
 */
export function transformPresetConfig(
  current: PlainRecord,
  inherited: PlainRecord,
  enableAcc: boolean,
): PlainRecord {
  if (!Array.isArray(current.plugins)) return current
  const plugins = enableAcc
    ? patchPluginsForAcc(current.plugins)
    : restorePluginsFromInherited(current.plugins, Array.isArray(inherited.plugins) ? inherited.plugins : [])
  return { ...current, plugins }
}

async function applyPresetToggle(
  ctx: Context,
  editor: ConfigEditor,
  entries: readonly Entry[],
  enableAcc: boolean,
): Promise<AccPresetStatus[]> {
  const inheritedByEntryId = new Map<string, PlainRecord>()
  if (!enableAcc) {
    for (const row of editor.configuration()) {
      inheritedByEntryId.set(row.entry.options.id, row.inherited)
    }
  }
  for (const entry of entries) {
    const current = isRecord(entry.options.config) ? entry.options.config : {}
    const inherited = inheritedByEntryId.get(entry.options.id) ?? {}
    const preview = transformPresetConfig(current, inherited, enableAcc)
    if (isDeepStrictEqual(preview, current)) continue
    await editor.edit(entry, (latestCurrent, latestInherited) => transformPresetConfig(latestCurrent, latestInherited, enableAcc))
  }
  return readPresetCompactionStatuses(ctx).presets
}

/**
 * 批量切换全部可编辑 Agent Preset 的内置压缩与 `/compact` 命令，并写入 `cordis.patch.yml`。
 * @param ctx - Host 插件上下文。
 * @param enableAcc - `true` 关闭内置压缩与 `/compact`；`false` 恢复原生配置。
 * @returns 变更后全部 preset 的最新状态。
 * @throws {Error} 当部署未挂载 `configEditor` 或没有可编辑的 preset 时抛出。
 */
export async function setAllPresetsAccEnabled(ctx: Context, enableAcc: boolean): Promise<AccPresetStatus[]> {
  const editor = ctx.get('configEditor')
  if (editor === undefined) {
    throw new Error('active-compression: configuration editor is unavailable in this deployment')
  }
  const entries = editablePresetEntries(editor)
  if (entries.length === 0) {
    throw new Error('active-compression: no editable agent preset entries found in this profile')
  }
  if (!enableAcc) {
    return await applyPresetToggle(ctx, editor, entries, false)
  }
  // 仅接管兼容直接调用 ACC 工具的预设；PTC 预设不能关掉原生压缩，否则会失去所有压缩兜底。
  const supported = entries.filter(
    entry => inspectPresetEntry(entry.options.id, entry.options.config)?.unsupportedReason === undefined,
  )
  if (supported.length === 0) {
    throw new Error('active-compression: no ACC-compatible agent preset entries found in this profile')
  }
  return await applyPresetToggle(ctx, editor, supported, true)
}

/**
 * 只切换一个可编辑 Agent Preset 的内置压缩与 `/compact` 命令。
 * @param ctx - Host 插件上下文。
 * @param entryId - Profile Loader 中的 preset 条目 id。
 * @param enableAcc - `true` 关闭内置压缩与 `/compact`；`false` 恢复原生配置。
 * @returns 变更后全部 preset 的最新状态。
 * @throws {Error} 当部署未挂载 `configEditor`、找不到该条目或目标为不可接管的 PTC 预设时抛出。
 */
export async function setPresetAccEnabled(ctx: Context, entryId: string, enableAcc: boolean): Promise<AccPresetStatus[]> {
  const editor = ctx.get('configEditor')
  if (editor === undefined) {
    throw new Error('active-compression: configuration editor is unavailable in this deployment')
  }
  const entry = editablePresetEntries(editor).find(candidate => candidate.options.id === entryId)
  if (entry === undefined) {
    throw new Error(`active-compression: no editable agent preset entry "${entryId}" in this profile`)
  }
  if (enableAcc && inspectPresetEntry(entry.options.id, entry.options.config)?.unsupportedReason === 'ptc') {
    throw new Error(`active-compression: preset "${entryId}" uses a PTC tool registry that cannot call compress_context directly`)
  }
  return await applyPresetToggle(ctx, editor, [entry], enableAcc)
}
