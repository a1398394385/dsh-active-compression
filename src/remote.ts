/**
 * 面向浏览器设置页的 Typert Remote 服务：提供各 Preset 接管状态、一键开关与已有 ACC 压缩统计。
 * @module
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { resolveConfig, type ResolvedConfig } from './config.ts'
import {
  readPresetCompactionStatuses,
  setAllPresetsAccEnabled,
  setPresetAccEnabled as setOnePresetAccEnabled,
} from './preset-toggle.ts'
import { DEFAULT_USD_EXCHANGE_RATE, currencyOfPricingRegion } from './pricing.ts'
import { AccPricingStore } from './pricing-store.ts'
import { collectAccStats } from './stats.ts'
import type { AccOverviewSnapshot } from './types.ts'

/** 构造 Remote 服务时的可选运行时依赖注入。 */
export interface AccRemoteConfig {
  /** 读取最新已解析配置的回调；省略时回退默认配置。 */
  readonly readConfig?: () => ResolvedConfig
  /** 共享定价镜像存储；省略时仅做纯本地缓存只读兜底。 */
  readonly pricingStore?: AccPricingStore
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** ACC 控制与统计 Remote 服务。 */
    activeCompression: AccCompactionRemote
  }
}

/** 供设置页查询压缩统计与批量切换 Preset 内置压缩的 Host Remote 服务。 */
export class AccCompactionRemote extends TypertRemoteService {
  static inject = ['sessions', 'typert']

  private readonly readConfig: () => ResolvedConfig
  private readonly pricingStore: AccPricingStore

  constructor(ctx: Context, options: AccRemoteConfig = {}) {
    super(ctx, 'activeCompression', { namespace: 'activeCompression' })
    const defaultConfig = resolveConfig({})
    this.readConfig = options.readConfig ?? (() => defaultConfig)
    if (options.pricingStore !== undefined) {
      this.pricingStore = options.pricingStore
    } else {
      const store = new AccPricingStore({
        getSource: this.readConfig,
        disableNetworkSync: true,
        logger: ctx.logger,
      })
      this.pricingStore = store
      ctx.effect(() => () => { store.dispose() }, 'active-compression: remote pricing store')
    }
  }

  /**
   * 拉取全部可编辑 Preset 的接管状态及所有 `acc/compress` 统计记录。
   * @param signal - 浏览器请求取消信号。
   * @returns Preset 开关状态、全量汇总指标与明细行。
   */
  @Remote
  async overview(signal: AbortSignal): Promise<AccOverviewSnapshot> {
    signal.throwIfAborted()
    const currentConfig = this.readConfig()
    const { writable, presets } = readPresetCompactionStatuses(this.ctx)
    const pricingState = await this.pricingStore.readPricing(signal)
    const stats = await collectAccStats(this.ctx, signal, pricingState.lookup)
    const supportedPresets = presets.filter(preset => preset.unsupportedReason === undefined)
    return {
      writable,
      presets,
      allPresetsAccReady: supportedPresets.length > 0 && supportedPresets.every(preset => preset.accReady),
      ...stats,
      currency: currencyOfPricingRegion(currentConfig.pricingRegion),
      usdExchangeRate: pricingState.usdExchangeRate ?? DEFAULT_USD_EXCHANGE_RATE,
      pricingAvailable: pricingState.available,
      ...(pricingState.version === undefined ? {} : { pricingVersion: pricingState.version }),
    }
  }

  /**
   * 关闭或恢复可编辑 Preset 的内置自动压缩与 `/compact` 命令，并实时重载。
   * @param enabled - `true` 关闭内置压缩并隐藏 `/compact`；`false` 恢复原生配置。
   * @param entryId - 空串切换全部；否则只切换这个 Profile Loader 条目。
   * @param signal - 浏览器请求取消信号。
   * @returns 更新后的最新控制状态与统计快照。
   * @throws {RemoteError} `activeCompression/toggle-failed`：配置不可写、写入或重载失败。
   */
  @Remote
  async setPresetsAccEnabled(enabled: boolean, entryId: string, signal: AbortSignal): Promise<AccOverviewSnapshot> {
    signal.throwIfAborted()
    try {
      if (entryId === '') await setAllPresetsAccEnabled(this.ctx, enabled)
      else await setOnePresetAccEnabled(this.ctx, entryId, enabled)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      throw new RemoteError('activeCompression/toggle-failed', message, { message })
    }
    return await this.overview(signal)
  }
}
