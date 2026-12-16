/**
 * 请求侧图片压缩钳制的单元测试与真实插件宿主集成测试。
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentStore, type AttachmentId, type ImageAttachmentRef, type ImageRequestTarget, type ImageVariantId, type RequestImageAttachment } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { clampImageRequestTarget, imageClampPolicyOf, installImageRequestClamp } from '../src/image-clamp.ts'
import { resolveConfig } from '../src/config.ts'
import { ACC_IMAGE_DEFAULTS } from '../src/plan.ts'
import { mountAcc } from './support.ts'

class MockAttachmentStore extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 50 * 1024 * 1024,
    maxImagesPerMessage: 20,
    maxMessageImageBytes: 200 * 1024 * 1024,
    maxImagePixels: 64_000_000,
    maxImageDimension: 65_535,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
  }

  readonly calls: Array<{ ref: ImageAttachmentRef; target: ImageRequestTarget; signal: AbortSignal | undefined }> = []
  private readonly marker = 'bound-store'

  override async validateImage(): Promise<void> {}
  override async saveImage(): Promise<ImageAttachmentRef> {
    throw new Error('unused')
  }
  override async readImage(): Promise<never> {
    throw new Error('unused')
  }

  override async readImageRequest(
    ref: ImageAttachmentRef,
    target: ImageRequestTarget,
    signal?: AbortSignal,
  ): Promise<RequestImageAttachment> {
    if (this.marker !== 'bound-store') throw new Error('lost this binding')
    this.calls.push({ ref, target, signal })
    return {
      variantId: brandString<ImageVariantId>('sha256:mock'),
      attachment: ref,
      data: new Uint8Array([1, 2, 3]),
      mediaType: 'image/webp',
      bytes: 3,
      width: Math.min(ref.width, target.width),
      height: Math.min(ref.height, target.height),
      depth: 'uchar',
      space: 'srgb',
      hasAlpha: false,
    }
  }
}

const SAMPLE_REF: ImageAttachmentRef = {
  attachmentId: brandString<AttachmentId>('sha256:sample'),
  mediaType: 'image/png',
  bytes: 1_200_000,
  width: 2400,
  height: 1800,
}

describe('clampImageRequestTarget', () => {
  it('clamps adapter dimensions and byte budgets using resolved config defaults', () => {
    const policy = imageClampPolicyOf(resolveConfig({}))
    expect(policy).toEqual({
      maxDimension: ACC_IMAGE_DEFAULTS.maxDimension,
      targetBytes: ACC_IMAGE_DEFAULTS.targetKB * 1024,
      maxBytes: ACC_IMAGE_DEFAULTS.maxKB * 1024,
    })

    const clamped = clampImageRequestTarget(
      { width: 2000, height: 2000, maxImageBytes: 786_432, imageTargetBytes: 786_432 },
      policy,
    )
    expect(clamped).toEqual({
      width: 1568,
      height: 1568,
      maxImageBytes: 350 * 1024,
      imageTargetBytes: 200 * 1024,
    })
  })

  it('never enlarges tighter adapter targets and enforces targetBytes <= maxImageBytes', () => {
    const policy = imageClampPolicyOf({
      imageMaxDimension: 1568,
      imageTargetKB: 500,
      imageMaxKB: 300,
    })
    expect(policy.targetBytes).toBe(300 * 1024)

    const clamped = clampImageRequestTarget(
      { width: 800, height: 600, maxImageBytes: 100 * 1024, imageTargetBytes: 100 * 1024 },
      policy,
    )
    expect(clamped).toEqual({
      width: 800,
      height: 600,
      maxImageBytes: 100 * 1024,
      imageTargetBytes: 100 * 1024,
    })
  })
})

describe('installImageRequestClamp & plugin wiring', () => {
  it('wraps ctx.attachments.readImageRequest when ACC loads and restores on dispose', async () => {
    let store!: MockAttachmentStore
    const harness = await mountAcc([], {
      config: { imageMaxDimension: 1280, imageTargetKB: 150, imageMaxKB: 250 },
      before: async (ctx) => {
        store = new MockAttachmentStore(ctx)
      },
    })

    const controller = new AbortController()
    const result = await harness.ctx.attachments.readImageRequest(
      SAMPLE_REF,
      { width: 4096, height: 4096, maxImageBytes: 2 * 1024 * 1024, imageTargetBytes: 2 * 1024 * 1024 },
      controller.signal,
    )
    expect(result.width).toBe(1280)
    expect(result.height).toBe(1280)
    expect(store.calls).toHaveLength(1)
    expect(store.calls[0]?.target).toEqual({
      width: 1280,
      height: 1280,
      maxImageBytes: 250 * 1024,
      imageTargetBytes: 150 * 1024,
    })
    expect(store.calls[0]?.signal).toBe(controller.signal)

    await harness.ctx.fiber.dispose()
    expect(Object.prototype.hasOwnProperty.call(store, 'readImageRequest')).toBe(false)
    expect(store.readImageRequest).toBe(MockAttachmentStore.prototype.readImageRequest)
  })

  it('also wraps attachments registered after ACC loads and skips wrapping when disabled', async () => {
    const harness = await mountAcc([])
    const lateStore = new MockAttachmentStore(harness.ctx)
    await new Promise(resolve => setTimeout(resolve, 0))

    await harness.ctx.attachments.readImageRequest(
      SAMPLE_REF,
      { width: 2000, height: 2000, maxImageBytes: 800_000, imageTargetBytes: 800_000 },
    )
    expect(lateStore.calls[0]?.target).toEqual({
      width: 1568,
      height: 1568,
      maxImageBytes: 350 * 1024,
      imageTargetBytes: 200 * 1024,
    })
    await harness.ctx.fiber.dispose()

    let disabledStore!: MockAttachmentStore
    const disabledHarness = await mountAcc([], {
      config: { imageCompression: false },
      before: async (ctx) => {
        disabledStore = new MockAttachmentStore(ctx)
      },
    })
    await disabledHarness.ctx.attachments.readImageRequest(
      SAMPLE_REF,
      { width: 2000, height: 2000, maxImageBytes: 800_000, imageTargetBytes: 800_000 },
    )
    expect(disabledStore.calls[0]?.target).toEqual({
      width: 2000,
      height: 2000,
      maxImageBytes: 800_000,
      imageTargetBytes: 800_000,
    })
    await disabledHarness.ctx.fiber.dispose()
  })

  it('restores an own-property readImageRequest when the plugin fiber disposes', async () => {
    const ctx = new Context()
    const ownSpy = vi.fn(MockAttachmentStore.prototype.readImageRequest)
    const store = new MockAttachmentStore(ctx)
    store.readImageRequest = ownSpy

    const fiber = await ctx.plugin((child) => {
      installImageRequestClamp(child, { maxDimension: 1024, targetBytes: 100_000, maxBytes: 200_000 })
    })
    expect(store.readImageRequest).not.toBe(ownSpy)
    await fiber.dispose()
    expect(store.readImageRequest).toBe(ownSpy)
    await ctx.fiber.dispose()
  })
})
