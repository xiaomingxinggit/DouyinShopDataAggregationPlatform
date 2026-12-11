import { metricDisplay, metricFields } from './overview'

export type ProductMetric = {
  key: string
  label: string
  text: string
  raw: boolean
}

export type ProductRow = {
  id: string
  name: string
  metrics: ProductMetric[]
}

export const productHeadlineMetrics: readonly Pick<ProductMetric, 'key' | 'label'>[] = [
  { key: 'pay_amt', label: '用户支付金额' },
  { key: 'pay_cnt', label: '成交订单数' },
  { key: 'product_show_ucnt', label: '商品曝光人数' },
  { key: 'product_click_ucnt', label: '商品点击人数' },
]

const metricLabels = new Map<string, string>([
  ...metricFields,
  ...productHeadlineMetrics.map(({ key, label }) => [key, label] as const),
  ['trans_amt', '成交金额'],
  ['receive_amt', '结算金额'],
  ['pay_amt_exclude_refund', '退款后用户支付金额（支付时间）'],
  ['pay_cnt_exclude_refund', '退款后成交订单数（支付时间）'],
  ['settle_amt', '商品结算金额（结算时间）'],
  ['net_trans_amt', '净成交金额'],
  ['pay_refund_success_amt', '退款金额（支付时间）'],
  ['pay_refund_success_order_cnt', '退款订单数（支付时间）'],
  ['pay_refund_ratio', '退款率（支付时间）'],
  ['product_show_click_converse_uv_rate', '曝光点击率（人数）'],
  ['product_click_pay_converse_uv_rate', '点击支付率（人数）'],
  ['product_show_pay_converse_uv_rate', '曝光支付率（人数）'],
  ['first_onshelf_date', '上架时间'],
])

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function productField(info: Record<string, unknown> | undefined, key: string): string {
  const value = record(info?.[`${key}_value`])?.value
  const measurement = record(value)
  return text(measurement ? measurement.value ?? measurement.value_str : value)
}

function currentMeasurement(holder: unknown) {
  const cell = record(holder)
  if (!cell) return undefined
  const indices = record(cell.index_values)
    ?? Object.values(cell).map(item => record(record(item)?.index_values)).find(Boolean)
  const value = indices?.value
  const measurement = record(value)
  if (measurement && measurement.value == null) {
    return { value: measurement.value_str, unit: measurement.unit }
  }
  return value
}

function pageCount(value: unknown, minimum: number): number | undefined {
  const numeric = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof numeric === 'number' && Number.isSafeInteger(numeric) && numeric >= minimum ? numeric : undefined
}

export function productOverview(data: unknown): {
  rows: ProductRow[]
  page: { number?: number; size?: number; total?: number }
} {
  const result = record(data)
  const responseLabels = new Map<string, string>()
  if (Array.isArray(result?.meta)) {
    for (const item of result.meta) {
      const metadata = record(item)
      const key = text(metadata?.index_name)
      const label = text(metadata?.index_display)
      if (key && label) responseLabels.set(key, label)
    }
  }

  const rows: ProductRow[] = []
  if (Array.isArray(result?.data)) {
    for (const item of result.data) {
      const cell = record(record(item)?.cell_info)
      if (!cell) continue
      const info = record(cell.product_info)
      const metrics: ProductMetric[] = []
      for (const [key, holder] of Object.entries(cell)) {
        if (key === 'product_info') continue
        const display = metricDisplay(currentMeasurement(holder))
        if (display) metrics.push({ key, label: responseLabels.get(key) ?? metricLabels.get(key) ?? key, ...display })
      }
      rows.push({ id: productField(info, 'product_id'), name: productField(info, 'product_name'), metrics })
    }
  }

  const page = record(result?.page_result)
  return { rows, page: { number: pageCount(page?.page_no, 1), size: pageCount(page?.page_size, 1), total: pageCount(page?.total, 0) } }
}
