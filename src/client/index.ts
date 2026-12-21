/**
 * 浏览器端插件入口：挂载 ACC Typert Remote 并向设置页注册独立控制与统计分区。
 * @module dsh-active-compression/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import remote from 'dsh-active-compression/remote'
import type { AccOverviewSnapshot } from '../types.ts'
import { AccSettingsSection, type AccOverviewState, type AccSettingsInjected } from './AccSettingsSection.tsx'
import {
  AccSessionBadge,
  AccSessionSection,
  type AccSessionPanelInjected,
} from './AccSessionSection.tsx'
import { createAccPanelFeed } from './acc-panel-store.ts'
import { CompressToolCard } from './CompressToolCard.tsx'
import { StatusToolCard } from './StatusToolCard.tsx'
import { attachConfigForm, createAccConfigStore, type ConfigFormsFace } from './config-form.ts'
import { dictionaries, NS, type AccCompactionLocaleKey } from './locales.ts'

export { dictionaries, NS, type AccCompactionLocaleKey } from './locales.ts'
export { AccSettingsSection, type AccOverviewState, type AccSettingsInjected, type AccSettingsSectionProps } from './AccSettingsSection.tsx'
export {
  AccSessionBadge,
  AccSessionSection,
  type AccSessionBadgeProps,
  type AccSessionPanelInjected,
  type AccSessionSectionProps,
} from './AccSessionSection.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    activeCompression: AccCompactionLocaleKey
  }
}

/** 挂载该浏览器插件所需的前端服务。 */
export const inject = ['remote', 'slots', 'locale']

/**
 * 挂载 ACC 统计与设置页面。
 * @param ctx - 浏览器端 Cordis 上下文。
 * @returns 清理函数：卸载 UI 分区与 Remote 定义。
 */
export async function apply(
  ctx: Context,
): Promise<() => Promise<void>> {
  const lifetime = new AbortController()
  let activeRequest: Promise<void> | undefined
  const isDisposed = (): boolean => lifetime.signal.aborted || ctx.fiber.uid === null

  ctx.on('internal/plugin', (fiber) => {
    if (fiber === ctx.fiber && fiber.uid === null) lifetime.abort()
  })
  ctx.effect(() => async () => {
    lifetime.abort()
    await activeRequest
  }, 'active-compression: client lifetime')

  const unmountRemote = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.activeCompression', 'slots', 'locale'], (child) => {
    child.effect(() => child.locale.register(NS, dictionaries), 'active-compression: locale')
    const store = createSnapshotStore<AccOverviewState>({
      loading: false,
      toggling: false,
      error: null,
      snapshot: null,
    })
    const configStore = createAccConfigStore()
    const panelFeed = createAccPanelFeed()
    panelFeed.setRemote(child.remote.activeCompression)
    panelFeed.start()
    child.effect(() => () => {
      panelFeed.setRemote(null)
      panelFeed.dispose()
    }, 'active-compression: panel feed')

    // 设置服务是可选的：没有它的部署里配置区保持「未挂载」提示，统计与 Preset 开关照常工作。
    child.inject(['configForms'], (formCtx) => {
      const forms = formCtx.get('configForms') as unknown as ConfigFormsFace
      formCtx.effect(() => attachConfigForm(configStore, forms), 'active-compression: config form')
    })

    const runAction = async (
      flag: 'loading' | 'toggling',
      errorKey: 'loadFailed' | 'toggleFailed',
      invoke: () => Promise<RemoteResult<AccOverviewSnapshot>>,
    ): Promise<void> => {
      if (isDisposed() || store.getSnapshot()[flag]) return
      store.set({ ...store.getSnapshot(), [flag]: true, error: null })
      const task = (async () => {
        try {
          const result = await invoke()
          if (isDisposed()) return
          if (!result.ok) {
            const message = child.locale.bind(NS)(errorKey, { message: result.error.message })
            store.set({ ...store.getSnapshot(), [flag]: false, error: message })
            return
          }
          store.set({ ...store.getSnapshot(), [flag]: false, error: null, snapshot: result.value })
        } catch (error: unknown) {
          if (isDisposed()) return
          const raw = error instanceof Error ? error.message : String(error)
          const message = child.locale.bind(NS)(errorKey, { message: raw })
          store.set({ ...store.getSnapshot(), [flag]: false, error: message })
        }
      })()
      activeRequest = task
      await task
    }

    const load = (): Promise<void> => runAction(
      'loading',
      'loadFailed',
      () => child.remote.activeCompression.overview(lifetime.signal),
    )

    const toggleAllPresets = (enableAcc: boolean): Promise<void> => runAction(
      'toggling',
      'toggleFailed',
      () => child.remote.activeCompression.setPresetsAccEnabled(enableAcc, '', lifetime.signal),
    )

    const togglePreset = (entryId: string, enableAcc: boolean): Promise<void> => runAction(
      'toggling',
      'toggleFailed',
      () => child.remote.activeCompression.setPresetsAccEnabled(enableAcc, entryId, lifetime.signal),
    )

    let committedPricingRegion: string | undefined
    const unsubPricingSync = configStore.subscribe(() => {
      const view = configStore.getSnapshot()
      if (view.status !== 'ready' || view.shell.dirty || view.shell.saving) return
      const nextRegion = view.fields.pricingRegion.text
      if (committedPricingRegion === undefined) {
        committedPricingRegion = nextRegion
        return
      }
      if (nextRegion !== committedPricingRegion) {
        committedPricingRegion = nextRegion
        void panelFeed.refresh(true)
        if (store.getSnapshot().snapshot !== null) void load()
      }
    })
    child.effect(() => unsubPricingSync, 'active-compression: pricing region sync')

    child.on('connection/reset', () => {
      void load()
      void panelFeed.refresh(true)
    })

    const injected = (): AccSettingsInjected => ({
      hooks: { accOverview: store, accConfig: configStore },
      load,
      toggleAllPresets,
      togglePreset,
    })

    const panelInjected = (): AccSessionPanelInjected => ({
      feed: panelFeed,
      configStore,
    })

    child.slots.inject('tool.call.toolview', () => [
      child.slots.register({
        name: 'tool.call.toolview',
        key: 'compress_context',
        locale: NS,
      }, CompressToolCard),
      child.slots.register({
        name: 'tool.call.toolview',
        key: 'context_status',
        locale: NS,
      }, StatusToolCard),
    ])

    child.slots.inject('settings.section', () => child.slots.register({
      name: 'settings.section',
      id: 'active-compression',
      order: 25,
      label: () => child.locale.bind(NS)('nav'),
      locale: NS,
      inject: injected,
    }, AccSettingsSection))

    child.slots.inject('conversation.session.panel.section', () => child.slots.register({
      name: 'conversation.session.panel.section',
      id: 'active-compression',
      order: 50,
      label: () => child.locale.bind(NS)('panelSectionTitle'),
      locale: NS,
      inject: panelInjected,
    }, AccSessionSection))

    child.slots.inject('conversation.session.panel.section.actions', () => child.slots.register({
      name: 'conversation.session.panel.section.actions',
      key: 'active-compression',
      locale: NS,
      inject: panelInjected,
    }, AccSessionBadge))
  })

  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await unmountRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}
