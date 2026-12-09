/**
 * 设置页的配置字段元数据：分组、控件形态、枚举选项与文案键。
 *
 * @module
 */

import type { AccCompactionLocaleKey } from './locales.ts'

/** 设置页可编辑的部署配置字段。 */
export type AccConfigField =
  | 'thinkingMode'
  | 'l1'
  | 'l1Unit'
  | 'l2'
  | 'l2Unit'
  | 'l3'
  | 'l3Unit'
  | 'target'
  | 'targetUnit'
  | 'minCompress'
  | 'minCompressUnit'
  | 'summaryBudgetMax'
  | 'summaryBudgetMaxUnit'
  | 'tailTurns'
  | 'tailTokens'
  | 'tailTokensUnit'
  | 'tailUserMessages'
  | 'milestoneSteps'
  | 'zoneLimitRatio'
  | 'zoneLimitUnit'

interface AccFieldBase {
  readonly field: AccConfigField
  readonly labelKey: AccCompactionLocaleKey
  readonly hintKey: AccCompactionLocaleKey
}

/** 数字输入字段；token 类字段额外带一个单位切换字段。 */
export interface AccNumberField extends AccFieldBase {
  readonly kind: 'number'
  readonly unitField?: AccConfigField
}

/** 文本输入字段。 */
export interface AccTextField extends AccFieldBase {
  readonly kind: 'text'
}

/** 枚举字段，渲染为分段控件。 */
export interface AccChoiceField extends AccFieldBase {
  readonly kind: 'choice'
  readonly choices: readonly { readonly value: string; readonly labelKey: AccCompactionLocaleKey }[]
}

/** 一个字段的完整定义。 */
export type AccConfigFieldDef = AccNumberField | AccTextField | AccChoiceField

/** 配置区的一个分组。 */
export interface AccConfigGroupDef {
  readonly id: 'units' | 'budget' | 'tail' | 'guard'
  readonly titleKey: AccCompactionLocaleKey
  readonly fields: readonly AccConfigFieldDef[]
}

/** 配置区的分组与字段顺序。 */
export const ACC_CONFIG_GROUPS: readonly AccConfigGroupDef[] = [
  {
    id: 'units',
    titleKey: 'groupUnits',
    fields: [
      {
        field: 'thinkingMode',
        kind: 'choice',
        labelKey: 'fieldThinkingModeLabel',
        hintKey: 'fieldThinkingModeHint',
        choices: [
          { value: 'independent', labelKey: 'choiceThinkingIndependent' },
          { value: 'with-tools', labelKey: 'choiceThinkingWithTools' },
        ],
      },
      { field: 'l1', kind: 'number', unitField: 'l1Unit', labelKey: 'fieldL1Label', hintKey: 'fieldL1Hint' },
      { field: 'l2', kind: 'number', unitField: 'l2Unit', labelKey: 'fieldL2Label', hintKey: 'fieldL2Hint' },
      { field: 'l3', kind: 'number', unitField: 'l3Unit', labelKey: 'fieldL3Label', hintKey: 'fieldL3Hint' },
    ],
  },
  {
    id: 'budget',
    titleKey: 'groupBudget',
    fields: [
      { field: 'target', kind: 'number', unitField: 'targetUnit', labelKey: 'fieldTargetLabel', hintKey: 'fieldTargetHint' },
      { field: 'minCompress', kind: 'number', unitField: 'minCompressUnit', labelKey: 'fieldMinCompressLabel', hintKey: 'fieldMinCompressHint' },
      { field: 'summaryBudgetMax', kind: 'number', unitField: 'summaryBudgetMaxUnit', labelKey: 'fieldSummaryBudgetMaxLabel', hintKey: 'fieldSummaryBudgetMaxHint' },
    ],
  },
  {
    id: 'tail',
    titleKey: 'groupTail',
    fields: [
      { field: 'tailTurns', kind: 'number', labelKey: 'fieldTailTurnsLabel', hintKey: 'fieldTailTurnsHint' },
      { field: 'tailTokens', kind: 'number', unitField: 'tailTokensUnit', labelKey: 'fieldTailTokensLabel', hintKey: 'fieldTailTokensHint' },
      { field: 'tailUserMessages', kind: 'number', labelKey: 'fieldTailUserMessagesLabel', hintKey: 'fieldTailUserMessagesHint' },
    ],
  },
  {
    id: 'guard',
    titleKey: 'groupGuard',
    fields: [
      { field: 'milestoneSteps', kind: 'number', labelKey: 'fieldMilestoneStepsLabel', hintKey: 'fieldMilestoneStepsHint' },
      { field: 'zoneLimitRatio', kind: 'number', unitField: 'zoneLimitUnit', labelKey: 'fieldZoneLimitRatioLabel', hintKey: 'fieldZoneLimitRatioHint' },
    ],
  },
]

/** 单位字段的选项：% 或 K。 */
const UNIT_CHOICES = [
  { value: 'percent', labelKey: 'unitPercent' },
  { value: 'fixed', labelKey: 'unitKT' },
] as const

/**
 * 单位字段不单独成行，只作为 token 字段右侧按钮的编辑目标参与表单模型。
 * 它们必须进入 {@link ACC_CONFIG_FIELDS}，否则表单不会读取或保存它们。
 */
export const ACC_UNIT_FIELDS: readonly AccConfigFieldDef[] = (
  ['l1Unit', 'l2Unit', 'l3Unit', 'targetUnit', 'minCompressUnit', 'summaryBudgetMaxUnit', 'tailTokensUnit', 'zoneLimitUnit'] as const
).map(field => ({
  field,
  kind: 'choice' as const,
  labelKey: 'fieldUnitLabel' as const,
  hintKey: 'fieldUnitHint' as const,
  choices: UNIT_CHOICES,
}))

/** 全部字段，按渲染顺序展开；单位字段排在最后。 */
export const ACC_CONFIG_FIELDS: readonly AccConfigFieldDef[] = [
  ...ACC_CONFIG_GROUPS.flatMap(group => group.fields),
  ...ACC_UNIT_FIELDS,
]
