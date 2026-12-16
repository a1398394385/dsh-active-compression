/**
 * 请求侧图片预算钳制：包装 `ctx.attachments.readImageRequest`，收紧模型请求图片的
 * 最大边长与字节目标，复用宿主编码梯与缓存而不修改落盘原图。
 *
 * @module
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentStore, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import type { ResolvedConfig } from './config.ts'

/** 单张请求图片的钳制策略（字节单位）。 */
export interface ImageClampPolicy {
  readonly maxDimension: number
  readonly targetBytes: number
  readonly maxBytes: number
}

/**
 * 从已解析插件配置提取字节级图片钳制策略。
 * @param config - 已解析配置中的图片参数。
 * @returns 字节级钳制策略。
 */
export function imageClampPolicyOf(
  config: Pick<ResolvedConfig, 'imageMaxDimension' | 'imageTargetKB' | 'imageMaxKB'>,
): ImageClampPolicy {
  const maxDimension = Math.max(1, Math.floor(config.imageMaxDimension))
  const maxBytes = Math.max(1, Math.floor(config.imageMaxKB * 1024))
  const targetBytes = Math.max(1, Math.min(Math.floor(config.imageTargetKB * 1024), maxBytes))
  return { maxDimension, targetBytes, maxBytes }
}

/**
 * 按策略收紧适配器请求的尺寸与字节目标；绝不放大超出原目标，且始终满足
 * `1 <= imageTargetBytes <= maxImageBytes`。
 * @param target - 模型适配器生成的原始请求目标。
 * @param policy - 钳制策略。
 * @returns 钳制后的请求目标。
 */
export function clampImageRequestTarget(
  target: ImageRequestTarget,
  policy: ImageClampPolicy,
): ImageRequestTarget {
  const maxImageBytes = Math.max(1, Math.min(target.maxImageBytes, policy.maxBytes))
  const imageTargetBytes = Math.max(1, Math.min(target.imageTargetBytes, policy.targetBytes, maxImageBytes))
  return {
    width: Math.max(1, Math.min(target.width, policy.maxDimension)),
    height: Math.max(1, Math.min(target.height, policy.maxDimension)),
    maxImageBytes,
    imageTargetBytes,
  }
}

/**
 * 在当前 `ctx.attachments` 实例上安装请求图片钳制包装；作用域销毁时原样恢复。
 * @param ctx - 已注入 `attachments` 的插件子上下文。
 * @param policy - 钳制策略。
 */
export function installImageRequestClamp(ctx: Context, policy: ImageClampPolicy): void {
  const store = ctx.get('attachments') as AttachmentStore | undefined
  if (store === undefined) return
  const hasOwn = Object.prototype.hasOwnProperty.call(store, 'readImageRequest')
  const original = hasOwn
    ? (Object.getOwnPropertyDescriptor(store, 'readImageRequest')!.value as AttachmentStore['readImageRequest'])
    : store.readImageRequest
  const wrapped: AttachmentStore['readImageRequest'] = (ref, target, signal) =>
    original.call(store, ref, clampImageRequestTarget(target, policy), signal)
  store.readImageRequest = wrapped
  ctx.effect(() => () => {
    // 通过属性描述符比对底层函数引用，避免 Cordis 服务代理在读取方法时产生新包装导致误判。
    if (Object.getOwnPropertyDescriptor(store, 'readImageRequest')?.value !== wrapped) return
    if (hasOwn) {
      store.readImageRequest = original
    } else {
      delete (store as Partial<AttachmentStore>).readImageRequest
    }
  }, 'active-compression: image-request-clamp')
}
