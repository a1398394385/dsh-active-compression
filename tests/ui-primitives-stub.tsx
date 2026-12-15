import { useEffect, useRef, type ReactNode } from 'react'

export interface ButtonProps {
  children?: ReactNode
  disabled?: boolean
  onClick?: () => void
  size?: string
  variant?: string
}

export function Button({ children, disabled, onClick }: ButtonProps) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

export interface TagProps {
  children?: ReactNode
  tone?: string
}

export function Tag({ children }: TagProps) {
  return <span>{children}</span>
}

export interface SegmentedControlOption {
  value: string
  label: string
}

export function SegmentedControl({ id, value, options, onChange, label, disabled }: {
  id: string
  value: string
  options: readonly SegmentedControlOption[]
  onChange: (next: string) => void
  label: string
  disabled?: boolean
}) {
  return (
    <div id={id} role="tablist" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          disabled={disabled}
          onClick={() => { if (option.value !== value) onChange(option.value) }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export interface SettingsFormLabels {
  unavailable: string
  readOnly: string
  saveFailed: string
  save: string
  saving: string
}

export interface SettingsFormShellLike {
  available: boolean
  writable: boolean
  dirty: boolean
  invalid: boolean
  saving: boolean
  failed: boolean
}

export function SettingsForm({ labels, state, onSave, onDiscard, children }: {
  labels: SettingsFormLabels
  state: SettingsFormShellLike
  onSave: () => void
  onDiscard: () => void
  children: ReactNode
}) {
  const discard = useRef(onDiscard)
  discard.current = onDiscard
  useEffect(() => () => { discard.current() }, [])
  if (!state.available) return <p role="status">{labels.unavailable}</p>
  return (
    <div>
      {state.writable ? null : <p role="status">{labels.readOnly}</p>}
      {children}
      <div>
        {state.failed ? <p role="status">{labels.saveFailed}</p> : null}
        <button
          type="button"
          disabled={!state.dirty || state.invalid || state.saving}
          onClick={onSave}
        >
          {state.saving ? labels.saving : labels.save}
        </button>
      </div>
    </div>
  )
}

export interface SettingsFieldStateLike {
  text: string
  overridden: boolean
  invalid: boolean
}

export function SettingsValueField({ id, label, hint, text, overridden, invalid, overriddenLabel, resetLabel, invalidLabel, disabled, onEdit, onReset }: {
  id: string
  label: string
  hint?: string
  text: string
  overridden: boolean
  invalid: boolean
  overriddenLabel: string
  resetLabel: string
  invalidLabel: string
  disabled: boolean
  onEdit: (text: string) => void
  onReset: () => void
}) {
  return (
    <div>
      <div>
        <label htmlFor={id}>{label}</label>
        {overridden ? (
          <span>
            <span>{overriddenLabel}</span>
            <button type="button" disabled={disabled} onClick={onReset}>{resetLabel}</button>
          </span>
        ) : null}
      </div>
      <input
        id={id}
        aria-invalid={invalid}
        value={text}
        disabled={disabled}
        onChange={(event) => { onEdit(event.target.value) }}
      />
      {invalid
        ? <p>{invalidLabel}</p>
        : hint === undefined ? null : <p>{hint}</p>}
    </div>
  )
}

export type SettingsFieldWriteLike = { kind: 'set'; value: unknown } | { kind: 'clear' }

export interface SettingsFieldSpecLike {
  field: string
  format: (value: unknown) => string
  parse: (text: string) => SettingsFieldWriteLike | undefined
}

export function settingsNumberField(field: string): SettingsFieldSpecLike {
  return {
    field,
    format: (value) => (typeof value === 'number' ? String(value) : ''),
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) ? { kind: 'set', value: parsed } : undefined
    },
  }
}

export function settingsTextField(field: string): SettingsFieldSpecLike {
  return {
    field,
    format: (value) => (typeof value === 'string' ? value : ''),
    parse: (text) => (text === '' ? { kind: 'clear' } : { kind: 'set', value: text }),
  }
}

interface ScopeSnapshotLike {
  status: 'loading' | 'ready' | 'unavailable'
  value: unknown
  user: unknown
  writable: boolean
  revision: number | undefined
}

interface ScopeLike {
  getSnapshot(): ScopeSnapshotLike
  subscribe(listener: () => void): () => void
  mutate(ops: unknown[], expectedRevision?: number): Promise<boolean>
}

/** 共享表单模型的最小等价实现：暂存草稿、按字段校验、保存时一次提交。 */
export class SettingsFormModel<T> {
  private readonly scope: ScopeLike
  private readonly specs: Map<string, SettingsFieldSpecLike>
  private readonly staged = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private saving = false
  private failed = false

  constructor(scope: ScopeLike, specs: SettingsFieldSpecLike[]) {
    this.scope = scope
    this.specs = new Map(specs.map(spec => [spec.field, spec]))
    this.scope.subscribe(() => { this.emit() })
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  field(field: string): SettingsFieldStateLike {
    const snapshot = this.scope.getSnapshot()
    const spec = this.specs.get(field)
    const staged = this.staged.get(field)
    const value = (snapshot.value as Record<string, unknown> | undefined)?.[field]
    const user = snapshot.user as Record<string, unknown> | undefined
    const text = staged ?? (spec === undefined ? '' : spec.format(value))
    const write = spec?.parse(text)
    return {
      text,
      invalid: write === undefined,
      overridden: staged === undefined ? user !== undefined && field in user : write?.kind === 'set',
    }
  }

  shell(): SettingsFormShellLike {
    const snapshot = this.scope.getSnapshot()
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      dirty: this.staged.size > 0,
      invalid: [...this.specs.keys()].some(field => this.field(field).invalid),
      saving: this.saving,
      failed: this.failed,
    }
  }

  actions() {
    return {
      edit: (field: string, text: string) => {
        this.staged.set(field, text)
        this.failed = false
        this.emit()
      },
      resetField: (field: string) => {
        this.staged.set(field, '')
        this.failed = false
        this.emit()
      },
      save: () => { void this.save() },
      discard: () => {
        if (this.staged.size === 0) return
        this.staged.clear()
        this.emit()
      },
    }
  }

  async save(): Promise<void> {
    if (this.saving || this.staged.size === 0) return
    const ops: unknown[] = []
    for (const [field, text] of this.staged) {
      const write = this.specs.get(field)?.parse(text)
      if (write === undefined) continue
      ops.push(write.kind === 'set' ? { op: 'set', path: [field], value: write.value } : { op: 'unset', path: [field] })
    }
    this.saving = true
    this.emit()
    const ok = await this.scope.mutate(ops, this.scope.getSnapshot().revision)
    this.saving = false
    this.failed = !ok
    if (ok) this.staged.clear()
    this.emit()
  }

  bind<S>(project: () => S) {
    let current = project()
    const listeners = new Set<() => void>()
    const refresh = (): void => {
      current = project()
      for (const listener of listeners) listener()
    }
    this.listeners.add(refresh)
    return {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }
  }

  dispose(): void {
    this.listeners.clear()
  }
}

export function TextShimmer({ children, active }: { children?: ReactNode; active?: boolean }) {
  return <span data-shimmer={active === true ? 'on' : 'off'}>{children}</span>
}

export function MarkdownText({ text, variant }: { text: string; variant?: string }) {
  return <div data-markdown={variant ?? 'body'}>{text}</div>
}

export interface MenuItem {
  id: string
  label: string
}

export function Menu({ open, items, selectedId, onSelect, anchor }: {
  open: boolean
  onClose?: () => void
  items: readonly MenuItem[]
  selectedId?: string
  onSelect?: (id: string) => void
  align?: string
  portal?: boolean
  anchor?: ReactNode
}) {
  return (
    <div>
      {anchor}
      {open && items.map(item => (
        <button key={item.id} type="button" aria-selected={item.id === selectedId} onClick={() => onSelect?.(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  )
}

export function IconChevronDownOutlineRegular() {
  return <span aria-hidden>⌄</span>
}

export function IconChevronRightOutlineRegular() {
  return <span aria-hidden>›</span>
}

export function IconSearchOutlineRegular() {
  return <span aria-hidden>⌕</span>
}

export function DisclosureRow({ icon, title, open, expandable, onToggle, running, collapsedContent, children }: {
  icon?: ReactNode
  title: string
  open: boolean
  expandable: boolean
  onToggle: () => void
  running?: boolean
  collapsedContent?: ReactNode
  children?: ReactNode
}) {
  return (
    <div data-row="" data-open={open ? 'true' : 'false'} data-running={running === true ? 'true' : 'false'}>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        {icon}{title}
      </button>
      {collapsedContent}
      {open ? children : null}
    </div>
  )
}
