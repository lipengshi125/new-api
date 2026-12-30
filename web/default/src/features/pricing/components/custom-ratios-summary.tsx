/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'

import { groupTaskMultipliers, type TaskExprPricing } from '../lib/task-expr'
import type { PricingModel } from '../types'

type MultiplierGroup = {
  name: string
  // charge 为 true 时 ratio 存的是固定加价（美元），展示为 +$x
  rows: Array<{ value: string; ratio: number; charge?: boolean }>
}

/**
 * 模型广场列表中的参数倍率简表：按参数名分组，
 * 每个参数值一行「参数值 ×倍率 备注」。
 */
function MultiplierGroupsSummary(props: {
  groups: MultiplierGroup[]
  notes?: Record<string, Record<string, string>>
}) {
  const { t } = useTranslation()
  if (props.groups.length === 0) return null

  return (
    <div className='border-border/30 mt-1.5 space-y-1 border-t pt-1'>
      <div className='text-muted-foreground/70 text-[9px] font-semibold tracking-wide uppercase'>
        {t('Parameter Multipliers')}
      </div>
      {props.groups.map((group) => (
        <div key={group.name} className='space-y-0.5'>
          <div className='text-foreground/80 font-mono text-[10px] font-semibold break-all'>
            {group.name}
          </div>
          {group.rows.map((row) => (
            <div
              key={row.value}
              className='grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-1.5 pl-2 text-[10px]'
            >
              <span className='text-muted-foreground font-mono break-all'>
                {row.value}
              </span>
              <span className='font-mono font-semibold text-purple-600 dark:text-purple-400'>
                {row.charge ? '+' : '×'}
                {Number(row.ratio.toFixed(4))}
              </span>
              <span className='text-muted-foreground/80 wrap-break-word'>
                {props.notes?.[group.name]?.[row.value]}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** 自定义倍率参数（按次/按秒计费模型） */
export function CustomRatiosSummary(props: { model: PricingModel }) {
  const ratios = props.model.custom_ratios ?? {}
  const charges = props.model.custom_charges ?? {}

  const toGroups = (
    source: Record<string, Record<string, number>>,
    charge: boolean
  ): MultiplierGroup[] =>
    Object.entries(source).map(([name, valueMap]) => ({
      name,
      rows: Object.entries(valueMap)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([value, ratio]) => ({ value, ratio, charge })),
    }))

  const groups = [...toGroups(ratios, false), ...toGroups(charges, true)]
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter((group) => group.rows.length > 0)

  return (
    <MultiplierGroupsSummary
      groups={groups}
      notes={props.model.custom_ratio_notes}
    />
  )
}

/** 表达式中的参数条件倍率（任务表达式计费模型） */
export function TaskMultipliersSummary(props: {
  model: PricingModel
  pricing: TaskExprPricing
}) {
  return (
    <MultiplierGroupsSummary
      groups={groupTaskMultipliers(props.pricing.multipliers)}
      notes={props.model.custom_ratio_notes}
    />
  )
}

/** 表达式中「路径有元素时」生效的倍率（任务表达式计费模型） */
export function TaskItemMultipliersSummary(props: {
  pricing: TaskExprPricing
}) {
  const { t } = useTranslation()
  if (props.pricing.itemMultipliers.length === 0) return null

  return (
    <div className='border-border/30 mt-1.5 space-y-1 border-t pt-1'>
      <div className='text-muted-foreground/70 text-[9px] font-semibold tracking-wide uppercase'>
        {t('Multipliers when items are present')}
      </div>
      {props.pricing.itemMultipliers.map((multiplier) => (
        <div
          key={multiplier.path}
          className='grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-1.5 pl-2 text-[10px]'
        >
          <span className='text-muted-foreground font-mono break-all'>
            {multiplier.path}
          </span>
          <span className='font-mono font-semibold text-purple-600 dark:text-purple-400'>
            ×{Number(multiplier.ratio.toFixed(4))}
          </span>
        </div>
      ))}
      <div className='text-muted-foreground/80 pl-2 text-[9px]'>
        {t('Applied once when the path has at least one item, not per item.')}
      </div>
    </div>
  )
}

/** 表达式中的按个数加价（任务表达式计费模型） */
export function TaskItemChargesSummary(props: {
  pricing: TaskExprPricing
}) {
  const { t } = useTranslation()
  if (Object.keys(props.pricing.itemCharges).length === 0) return null

  return (
    <div className='border-border/30 mt-1.5 space-y-1 border-t pt-1'>
      <div className='text-muted-foreground/70 text-[9px] font-semibold tracking-wide uppercase'>
        {t('Per-item Charges')}
      </div>
      {Object.entries(props.pricing.itemCharges)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, usd]) => (
          <div
            key={path}
            className='grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-1.5 pl-2 text-[10px]'
          >
            <span className='text-muted-foreground font-mono break-all'>
              {path}
            </span>
            <span className='font-mono font-semibold text-blue-600 dark:text-blue-400'>
              +{Number(usd.toFixed(4))}
            </span>
          </div>
        ))}
    </div>
  )
}
