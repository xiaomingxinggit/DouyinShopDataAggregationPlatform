import { metricDisplay, metricFields } from './overview'
import { parseCompassProductPage, productHeadlineMetrics } from '../shared/compass-product-data.mjs'

export { productHeadlineMetrics }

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

export function productOverview(data: unknown): {
  rows: ProductRow[]
  page: { number?: number; size?: number; total?: number }
} {
  const { rows, page } = parseCompassProductPage(data)
  return {
    page,
    rows: rows.map(({ id, name, metrics }) => ({
      id, name,
      metrics: metrics.flatMap(({ key, label, measurement }) => {
        const display = metricDisplay(measurement)
        return display ? [{ key, label: label ?? metricLabels.get(key) ?? key, ...display }] : []
      }),
    })),
  }
}
