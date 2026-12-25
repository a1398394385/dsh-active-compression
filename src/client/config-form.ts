/**
 * 配置表单的客户端控制器：解析本条目在设置服务里的 namespace，驱动字段快照与一次原子保存。
 * @module
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldSpec,
  type SettingsFieldState,
  type SettingsFormActions,
  type SettingsFormScope,
  type SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ACC_CONFIG_FIELDS, type AccConfigField, type AccConfigFieldDef } from './config-fields.ts'

/** 配置表单的扩展动作：在标准单字段动作外支持一次原子批量修改与重置。 */
export interface AccConfigActions extends SettingsFormActions {
  /** 同步写入多个字段后一次性提交。 */
  editMany: (entries: ReadonlyArray<readonly [AccConfigField, string]>) => void
  /** 同步重置多个字段后一次性提交。 */
  resetMany: (fields: readonly AccConfigField[]) => void
}

/** 配置区渲染所需的全部状态。 */
export interface AccConfigView {
  /** 设置服务是否服务本条目：未挂载设置服务时为 `unavailable`。 */
  status: 'unavailable' | 'loading' | 'ready'
  /** 表单框架状态：可写性、脏状态与保存进度。 */
  shell: SettingsFormShell
  /** 每个字段的草稿与校验状态。 */
  fields: Record<AccConfigField, SettingsFieldState>
  /** 编辑、重置、保存与丢弃动作。 */
  actions: AccConfigActions
}

/** 本条目在 profile 里的候选 id：插件自带 patch 的条目 id，加 bundle 名兜底。 */
const ACC_ENTRY_KEYS = ['active-compression', 'dsh-active-compression'] as const

/** settings 服务投影出的 section；每个字段都可缺省，缺省表示未覆盖。 */
type AccConfigSection = Partial<Record<AccConfigField, unknown>>

interface NamespaceRow {
  readonly ns: string
}

interface MirrorSnapshot {
  readonly view?: { readonly namespaces: readonly NamespaceRow[] }
}

/** `ctx.configForms.describe()` 的最小结构面。 */
interface DescribeFace {
  getSnapshot(): MirrorSnapshot
  subscribe(listener: () => void): () => void
  ensure(): Promise<void>
}

/** `ctx.configForms` 的最小结构面；未挂载设置服务的部署里不存在。 */
export interface ConfigFormsFace {
  describe(): DescribeFace
  get(entryId: string): SettingsFormScope<AccConfigSection>
}

const NOOP_ACTIONS: AccConfigActions = {
  edit: () => {},
  resetField: () => {},
  save: () => {},
  discard: () => {},
  editMany: () => {},
  resetMany: () => {},
}

const SHELL_UNAVAILABLE: SettingsFormShell = {
  available: false,
  writable: false,
  dirty: false,
  invalid: false,
  saving: false,
  failed: false,
}

const EMPTY_FIELDS = Object.fromEntries(
  ACC_CONFIG_FIELDS.map(def => [def.field, { text: '', overridden: false, invalid: false }]),
) as Record<AccConfigField, SettingsFieldState>

/** 枚举字段的转换规格：草稿必须命中选项，否则阻塞保存而不是被静默改写。 */
function choiceSpec(def: AccConfigFieldDef & { kind: 'choice' }): SettingsFieldSpec {
  const allowed = new Set(def.choices.map(choice => choice.value))
  return {
    field: def.field,
    format: (value) => (typeof value === 'string' && allowed.has(value) ? value : ''),
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      return allowed.has(trimmed) ? { kind: 'set', value: trimmed } : undefined
    },
  }
}

/** 布尔字段的转换规格：以字符串 `"true"`/`"false"` 驱动分段控件，写回布尔值。 */
function booleanSpec(def: AccConfigFieldDef & { kind: 'boolean' }): SettingsFieldSpec {
  return {
    field: def.field,
    format: (value) => (typeof value === 'boolean' ? String(value) : ''),
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      if (trimmed === 'true') return { kind: 'set', value: true }
      if (trimmed === 'false') return { kind: 'set', value: false }
      return undefined
    },
  }
}

function specFor(def: AccConfigFieldDef): SettingsFieldSpec {
  if (def.kind === 'number') return settingsNumberField(def.field)
  if (def.kind === 'text') return settingsTextField(def.field)
  if (def.kind === 'boolean') return booleanSpec(def)
  return choiceSpec(def)
}

function loadingView(): AccConfigView {
  return { status: 'loading', shell: SHELL_UNAVAILABLE, fields: EMPTY_FIELDS, actions: NOOP_ACTIONS }
}

function unavailableView(): AccConfigView {
  return { status: 'unavailable', shell: SHELL_UNAVAILABLE, fields: EMPTY_FIELDS, actions: NOOP_ACTIONS }
}

/**
 * 创建配置区的快照存储。
 * @returns 初始为未挂载状态的存储，等待 {@link attachConfigForm} 接管。
 */
export function createAccConfigStore(): SnapshotStore<AccConfigView> {
  return createSnapshotStore<AccConfigView>(unavailableView())
}

/** 数字/文本输入自动保存前的防抖延迟（毫秒）。 */
const AUTO_SAVE_DEBOUNCE_MS = 500

const FIELD_KIND_BY_NAME = new Map<AccConfigField, AccConfigFieldDef['kind']>(
  ACC_CONFIG_FIELDS.map(def => [def.field, def.kind]),
)

/**
 * 把设置服务接到配置区：解析 namespace，成功后由 `SettingsFormModel` 提供草稿与自动写入。
 * 开关、枚举、单位切换与恢复继承值立即提交；数字与文本输入在校验合法后防抖提交。
 * @param store - 配置区的快照存储。
 * @param forms - 设置服务暴露的共享表单。
 * @returns 解绑函数，撤销订阅并释放表单模型。
 */
export function attachConfigForm(store: SnapshotStore<AccConfigView>, forms: ConfigFormsFace): () => void {
  const mirror = forms.describe()
  let model: SettingsFormModel<AccConfigSection> | undefined
  let modelStore: SnapshotStore<AccConfigView> | undefined
  let unsubscribeModel: (() => void) | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let queuedSave = false

  const clearSaveTimer = (): void => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
  }

  const commit = (): void => {
    clearSaveTimer()
    if (model === undefined) return
    const shell = model.shell()
    if (!shell.available || !shell.writable || !shell.dirty || shell.invalid) {
      queuedSave = false
      return
    }
    if (shell.saving) {
      queuedSave = true
      return
    }
    queuedSave = false
    model.actions().save()
  }

  const scheduleCommit = (): void => {
    clearSaveTimer()
    saveTimer = setTimeout(commit, AUTO_SAVE_DEBOUNCE_MS)
  }

  const resolve = (): void => {
    const mirrorView = mirror.getSnapshot().view
    if (mirrorView === undefined) {
      store.set(loadingView())
      return
    }
    const served = ACC_ENTRY_KEYS.find(key => mirrorView.namespaces.some(row => row.ns === key))
    if (served === undefined) {
      store.set(unavailableView())
      return
    }
    if (model !== undefined) return
    const created = new SettingsFormModel<AccConfigSection>(forms.get(served), ACC_CONFIG_FIELDS.map(specFor))
    model = created
    const rawActions = created.actions()
    const autoActions: AccConfigActions = {
      ...rawActions,
      edit: (field, value) => {
        rawActions.edit(field, value)
        const kind = FIELD_KIND_BY_NAME.get(field as AccConfigField)
        if (kind === 'boolean' || kind === 'choice') commit()
        else scheduleCommit()
      },
      resetField: (field) => {
        rawActions.resetField(field)
        commit()
      },
      editMany: (entries) => {
        for (const [field, value] of entries) rawActions.edit(field, value)
        commit()
      },
      resetMany: (fields) => {
        for (const field of fields) rawActions.resetField(field)
        commit()
      },
    }
    modelStore = created.bind(() => ({
      status: 'ready' as const,
      shell: created.shell(),
      fields: Object.fromEntries(
        ACC_CONFIG_FIELDS.map(def => [def.field, created.field(def.field)]),
      ) as Record<AccConfigField, SettingsFieldState>,
      actions: autoActions,
    }))
    unsubscribeModel = modelStore.subscribe(() => {
      const next = modelStore?.getSnapshot()
      if (next !== undefined) store.set(next)
      if (queuedSave && next !== undefined && !next.shell.saving) commit()
    })
    store.set(modelStore.getSnapshot())
  }

  const unsubscribeMirror = mirror.subscribe(resolve)
  resolve()
  void mirror.ensure().then(resolve, () => { store.set(unavailableView()) })

  return () => {
    clearSaveTimer()
    queuedSave = false
    unsubscribeMirror()
    unsubscribeModel?.()
    model?.dispose()
    model = undefined
    modelStore = undefined
  }
}
