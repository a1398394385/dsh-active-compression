/**
 * ACC 压缩插件的部署配置：档位线、预算、保护区与各类比例。
 *
 * @module
 */

import z from '@deepseek-ai/schemastery'
import {
  ACC_DEFAULT_INGRESS_OFFLOAD_TOKENS,
  ACC_DEFAULT_PARAMS,
  ACC_DEFAULT_PERCENT_PARAMS,
  ACC_DEFAULT_REFERENCE_WINDOW_CAP,
  ACC_IMAGE_DEFAULTS,
  ACC_MANIFEST_RENDER_BUDGET_MIN,
  effectiveReferenceWindow,
  tokenBudget,
  type AccParams,
  type TokenUnit,
} from './plan.ts'
import type { PricingRegion } from './pricing.ts'

/** Deployment configuration of the ACC compaction plugin; every field has a default. */
export interface Config {
  /** Whether to show per-session compression metrics in the right Session panel. */
  sessionPanelSection?: boolean
  /** 云端定价镜像区域与展示货币：`domestic`（Gitee / ￥）或 `overseas`（GitHub / $）。 */
  pricingRegion?: PricingRegion
  /** 仅组合层覆写：显式定价镜像 JSON URL（优先级最高）。 */
  pricingUrl?: string
  /** 仅组合层覆写：国内镜像 JSON URL。 */
  pricingUrlDomestic?: string
  /** 仅组合层覆写：海外镜像 JSON URL。 */
  pricingUrlOverseas?: string
  /** 仅组合层/测试覆写：自定义定价缓存根目录（省略时遵循 `$DSH_HOME` → `~/.dsh`）。 */
  pricingDshHome?: string
  /**
   * independent folds a thinking block on its own; with-tools keeps it until the tool pairs of
   * the same assistant message fold, for providers that reject a thinking block whose tool calls vanished.
   */
  thinkingMode?: 'independent' | 'with-tools'
  /** Activation line L1: the context total at or below which the tools refuse to compress. */
  l1?: number
  /** Unit of l1. */
  l1Unit?: TokenUnit
  /** Pressure line L2; crossing it starts step-based periodic and pressure checks between L2 and L3. */
  l2?: number
  /** Unit of l2. */
  l2Unit?: TokenUnit
  /** Ultimatum line L3; crossing it demands compression and starts forced rounds when a round ends without it. */
  l3?: number
  /** Unit of l3. */
  l3Unit?: TokenUnit
  /** Ceiling for the blocks a compression keeps verbatim. */
  target?: number
  /** Unit of target. */
  targetUnit?: TokenUnit
  /** Minimum fold for a compression to count as a success. */
  minCompress?: number
  /** Unit of minCompress. */
  minCompressUnit?: TokenUnit
  /** 是否在压缩折叠大段工具结果（≥512 字符）时写入无损回取索引/墓碑，并开放 `recall_archived_tool`；默认关闭。 */
  losslessToolArchive?: boolean
  /** Estimated token threshold for offloading oversized non-read tool outputs before the next model request; default 4000, 0 disables it. */
  ingressOffloadTokens?: number
  /** Hard ceiling of the summary budget. */
  summaryBudgetMax?: number
  /** Unit of summaryBudgetMax. */
  summaryBudgetMaxUnit?: TokenUnit
  /** 每轮 `context_status` 清单的渲染 token 预算；超出预算的较小块本轮豁免。低于 1024 会被钳到 1024。 */
  manifestRenderBudget?: number
  /** Divisor applied to the folded tokens to derive the summary token budget. */
  summaryDivisor?: number
  /** Minimum number of recent turns the protected tail keeps. */
  tailTurns?: number
  /** Minimum number of recent tokens the protected tail keeps. */
  tailTokens?: number
  /** Unit of tailTokens. */
  tailTokensUnit?: TokenUnit
  /** Additional most recent genuine user inputs the protected tail keeps. */
  tailUserMessages?: number
  /** Upper bound the compression zone may occupy. */
  zoneLimitRatio?: number
  /** Unit of zoneLimitRatio. */
  zoneLimitUnit?: TokenUnit
  /** 是否在模型请求前自动压缩超出预算的图片；默认开启。 */
  imageCompression?: boolean
  /** 发送给模型的图片长边像素上限；默认 1568px。 */
  imageMaxDimension?: number
  /** 单张请求图片的软压缩目标体积（KB）；超出时触发降质或转码，默认 200KB。 */
  imageTargetKB?: number
  /** 单张请求图片的硬上限体积（KB）；超出时继续缩小分辨率，默认 350KB。 */
  imageMaxKB?: number
  /** Upper bound (K tokens) used as the reference window for percent-based thresholds; 0 disables the cap, defaulting to 0. */
  referenceWindowCap?: number
  /** Space reserved for output. */
}

const UNIT = z.union([z.const('fixed'), z.const('percent')])

/**
 * ACC 压缩配置的 schema。
 *
 * 每个字段都标 volatile()：@deepseek-ai/dsh-settings 只把 volatile 字段投影成配置表单，
 * 浏览器侧因此能读到并写回本条目在 cordis.patch.yml 里的配置。volatile 字段在 Loader
 * 归一化后是引用包装，apply 入口一次性解包（见 src/index.ts）。
 */
export const Config = z.object({
  sessionPanelSection: z.boolean().default(true).volatile(),
  pricingRegion: z.union([z.const('domestic'), z.const('overseas')]).default('domestic').volatile(),
  thinkingMode: z.union([z.const('independent'), z.const('with-tools')]).default('independent').volatile(),
  // 设置页的数字字段一律不设 schema 默认值：空值才能显示默认值提示，内置值由 resolveConfig 填充。
  l1: z.number().step(1).min(0).volatile(),
  l1Unit: UNIT.default('percent').volatile(),
  l2: z.number().step(1).min(0).volatile(),
  l2Unit: UNIT.default('percent').volatile(),
  l3: z.number().step(1).min(0).volatile(),
  l3Unit: UNIT.default('percent').volatile(),
  target: z.number().step(1).min(0).volatile(),
  targetUnit: UNIT.default('percent').volatile(),
  minCompress: z.number().step(1).min(0).volatile(),
  minCompressUnit: UNIT.default('percent').volatile(),
  summaryBudgetMax: z.number().step(1).min(1).volatile(),
  summaryBudgetMaxUnit: UNIT.default('percent').volatile(),
  referenceWindowCap: z.number().step(1).min(0).volatile(),
  losslessToolArchive: z.boolean().default(false).volatile(),
  ingressOffloadTokens: z.number().step(1).min(0).volatile(),
  manifestRenderBudget: z.number().step(1).min(0).volatile(),
  summaryDivisor: z.number().step(1).min(1).default(ACC_DEFAULT_PARAMS.summaryDivisor).volatile(),
  tailTurns: z.number().step(1).min(0).volatile(),
  tailTokens: z.number().step(1).min(0).volatile(),
  tailTokensUnit: UNIT.default('percent').volatile(),
  tailUserMessages: z.number().step(1).min(0).volatile(),
  zoneLimitRatio: z.number().min(0).volatile(),
  zoneLimitUnit: UNIT.default('percent').volatile(),
  imageCompression: z.boolean().default(ACC_IMAGE_DEFAULTS.enabled).volatile(),
  imageMaxDimension: z.number().step(1).min(1).volatile(),
  imageTargetKB: z.number().step(1).min(1).volatile(),
  imageMaxKB: z.number().step(1).min(1).volatile(),
})

/** 校验后的配置：token 类字段按各自的单位保存，换算延后到窗口可知时。 */
export interface ResolvedConfig {
  /** 是否在右侧会话面板中显示当前会话的压缩数据分栏。 */
  readonly sessionPanelSection: boolean
  /** 云端定价表镜像区域（`domestic` 展示人民币，`overseas` 展示美元）。 */
  readonly pricingRegion: PricingRegion
  /** 组合级云端定价覆写地址（仅 `cordis.yml` / Loader 传入时生效）。 */
  readonly pricingUrl?: string
  readonly pricingUrlDomestic?: string
  readonly pricingUrlOverseas?: string
  /** 仅组合层/测试覆写的定价缓存根目录。 */
  readonly pricingDshHome?: string
  readonly thinkingMode: 'independent' | 'with-tools'
  readonly lines: Readonly<Pick<AccParams, 'l1' | 'l2' | 'l3'>>
  readonly l1Unit: TokenUnit
  readonly l2Unit: TokenUnit
  readonly l3Unit: TokenUnit
  /** 保留上限的原始值。 */
  readonly target: number
  readonly targetUnit: TokenUnit
  /** 最小折叠量的原始值。 */
  readonly minCompress: number
  readonly minCompressUnit: TokenUnit
  /** 摘要预算上限的原始值。 */
  readonly summaryBudgetMax: number
  readonly summaryBudgetMaxUnit: TokenUnit
  /** 计算百分比档位时的参考窗口上限（千 token）；0 表示不限。 */
  readonly referenceWindowCap: number
  /** 是否开启可选无损工具归档（基于 DSH 会话日志按 seq 回取）。 */
  readonly losslessToolArchive: boolean
  /** 发送给模型前（`agent/pre-step`）对新落盘超大非只读工具结果入站截流的估算 token 阈值；0 表示关闭。 */
  readonly ingressOffloadTokens: number
  /** 每轮 `context_status` 清单的渲染 token 预算。 */
  readonly manifestRenderBudget: number
  readonly summaryDivisor: number
  readonly tailTurns: number
  /** 尾部 token 下限的原始值。 */
  readonly tailTokens: number
  readonly tailTokensUnit: TokenUnit
  readonly tailUserMessages: number
  readonly zoneLimitRatio: number
  readonly zoneLimitUnit: TokenUnit
  /** 是否开启发送前图片自动压缩。 */
  readonly imageCompression: boolean
  /** 请求图片的长边像素上限。 */
  readonly imageMaxDimension: number
  /** 请求图片的软压缩目标体积（KB）。 */
  readonly imageTargetKB: number
  /** 请求图片的硬上限体积（KB）。 */
  readonly imageMaxKB: number
}

/** 档位判定使用的完整参数：档位参数加上 thinking 块模式。 */
export type AccRuntimeParams = AccParams & Pick<ResolvedConfig, 'thinkingMode'>

/**
 * 解包 Cordis 给 volatile 字段套的引用包装；每次读取调用 `.get()` 以获取最新快照。
 * @param value - Loader 归一化后的配置值。
 * @returns 纯值配置。
 */
export function plainConfig<T>(value: T): T {
  if (Array.isArray(value)) return value.map(plainConfig) as T
  if (value !== null && typeof value === 'object') {
    if ('get' in value && typeof value.get === 'function') return plainConfig(value.get() as T)
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, plainConfig(child)])) as T
  }
  return value
}

/**
 * 构造按需配置解析入口：volatile 引用变化后无需重启插件，下一次读取即生效。
 * @param config - 插件入口收到的配置对象。
 * @returns 按需解包并解析配置的函数。
 */
export function liveConfigReader(config: Config): () => ResolvedConfig {
  return () => resolveConfig(plainConfig(config))
}

/**
 * 合并默认值；档位顺序留给 `paramsFor` 按窗口夹紧，允许乱序输入。
 * @param config - 部署提供的配置。
 * @returns 不可变的已解析配置。
 */
export function resolveConfig(config: Config = {}): ResolvedConfig {
  const defaults = ACC_DEFAULT_PERCENT_PARAMS
  const lines = {
    l1: config.l1 ?? defaults.l1,
    l2: config.l2 ?? defaults.l2,
    l3: config.l3 ?? defaults.l3,
  }
  return Object.freeze({
    sessionPanelSection: config.sessionPanelSection ?? true,
    pricingRegion: config.pricingRegion ?? 'domestic',
    ...(typeof config.pricingUrl === 'string' && config.pricingUrl !== '' ? { pricingUrl: config.pricingUrl } : {}),
    ...(typeof config.pricingUrlDomestic === 'string' && config.pricingUrlDomestic !== ''
      ? { pricingUrlDomestic: config.pricingUrlDomestic }
      : {}),
    ...(typeof config.pricingUrlOverseas === 'string' && config.pricingUrlOverseas !== ''
      ? { pricingUrlOverseas: config.pricingUrlOverseas }
      : {}),
    ...(typeof config.pricingDshHome === 'string' && config.pricingDshHome !== ''
      ? { pricingDshHome: config.pricingDshHome }
      : {}),
    thinkingMode: config.thinkingMode ?? 'independent',
    lines: Object.freeze(lines),
    l1Unit: config.l1Unit ?? 'percent',
    l2Unit: config.l2Unit ?? 'percent',
    l3Unit: config.l3Unit ?? 'percent',
    target: config.target ?? defaults.target,
    targetUnit: config.targetUnit ?? 'percent',
    minCompress: config.minCompress ?? defaults.minCompress,
    minCompressUnit: config.minCompressUnit ?? 'percent',
    summaryBudgetMax: config.summaryBudgetMax ?? defaults.summaryBudgetMax,
    summaryBudgetMaxUnit: config.summaryBudgetMaxUnit ?? 'percent',
    referenceWindowCap: config.referenceWindowCap ?? ACC_DEFAULT_REFERENCE_WINDOW_CAP,
    losslessToolArchive: config.losslessToolArchive ?? false,
    ingressOffloadTokens: config.ingressOffloadTokens ?? ACC_DEFAULT_INGRESS_OFFLOAD_TOKENS,
    manifestRenderBudget: Math.max(ACC_MANIFEST_RENDER_BUDGET_MIN, config.manifestRenderBudget ?? defaults.manifestRenderBudget),
    summaryDivisor: config.summaryDivisor ?? ACC_DEFAULT_PARAMS.summaryDivisor,
    tailTurns: config.tailTurns ?? ACC_DEFAULT_PARAMS.tailTurns,
    tailTokens: config.tailTokens ?? defaults.tailTokens,
    tailTokensUnit: config.tailTokensUnit ?? 'percent',
    tailUserMessages: config.tailUserMessages ?? ACC_DEFAULT_PARAMS.tailUserMessages,
    zoneLimitRatio: config.zoneLimitRatio ?? defaults.zoneLimitRatio,
    zoneLimitUnit: config.zoneLimitUnit ?? defaults.zoneLimitUnit,
    imageCompression: config.imageCompression ?? ACC_IMAGE_DEFAULTS.enabled,
    imageMaxDimension: config.imageMaxDimension ?? ACC_IMAGE_DEFAULTS.maxDimension,
    imageTargetKB: config.imageTargetKB ?? ACC_IMAGE_DEFAULTS.targetKB,
    imageMaxKB: config.imageMaxKB ?? ACC_IMAGE_DEFAULTS.maxKB,
  })
}

/**
 * 把已解析配置与当前模型的上下文窗口合成为档位判定参数。
 * @param config - 已解析配置。
 * @param contextWindow - 当前模型的上下文窗口；未知时传 undefined。
 * @returns 本轮判定使用的完整参数。
 */
export function paramsFor(config: ResolvedConfig, contextWindow: number | undefined): AccRuntimeParams {
  const refWindow = effectiveReferenceWindow(contextWindow, config.referenceWindowCap)
  // l3 的 80% 安全护栏必须看模型真实窗口，否则 1M 模型封顶后无法通过 fixed 超过 320K，小窗 fixed 超配也仍须被真实窗口夹紧。
  const hardCap = contextWindow !== undefined && Number.isFinite(contextWindow) && contextWindow > 0
    ? Math.floor(contextWindow * 0.8)
    : Number.POSITIVE_INFINITY
  const l3 = Math.min(
    tokenBudget(config.lines.l3, config.l3Unit, refWindow, ACC_DEFAULT_PARAMS.l3),
    hardCap,
  )
  const l2 = Math.min(tokenBudget(config.lines.l2, config.l2Unit, refWindow, ACC_DEFAULT_PARAMS.l2), l3)
  const l1 = Math.min(tokenBudget(config.lines.l1, config.l1Unit, refWindow, ACC_DEFAULT_PARAMS.l1), l2)
  return {
    ...config,
    l1,
    l2,
    l3,
    target: tokenBudget(config.target, config.targetUnit, refWindow, ACC_DEFAULT_PARAMS.target),
    minCompress: tokenBudget(config.minCompress, config.minCompressUnit, refWindow, ACC_DEFAULT_PARAMS.minCompress),
    summaryBudgetMax: tokenBudget(config.summaryBudgetMax, config.summaryBudgetMaxUnit, refWindow, ACC_DEFAULT_PARAMS.summaryBudgetMax),
    tailTokens: tokenBudget(config.tailTokens, config.tailTokensUnit, refWindow, ACC_DEFAULT_PARAMS.tailTokens),
  }
}
