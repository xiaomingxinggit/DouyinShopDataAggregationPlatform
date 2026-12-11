import compassMetricGroups from '../shared/compass-metric-groups.json'

export type MetricField = readonly [key: string, label: string]

export const metricGroups = Object.entries(compassMetricGroups).map(([group, fields]) => [group, Object.entries(fields)] as const)
export const metricFields: readonly MetricField[] = metricGroups.flatMap(([, fields]) => fields)
export const knownMetrics = new Set(metricFields.map(([key]) => key))
export const headlineMetrics = ['income_amt', 'pay_cnt', 'pay_amt', 'settlement_amt_pay_time',
  'product_show_ucnt', 'product_click_ucnt', 'refund_amt_rate']
  .map(key => metricFields.find(([metric]) => metric === key)!)

export type CaptureQuery = {
  date_type?: string
  begin_date?: string
  end_date?: string
  operate_type?: string
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 20 })
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })
const dateScopes = new Map([
  ['1', '实时'], ['20', '近1天'], ['21', '近7天'], ['23', '近30天'], ['100', '活动周期'], ['999', '自定义'],
])

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

export function overviewMetrics(data: unknown): Record<string, unknown> {
  const record = asRecord(data)
  const modules = asRecord(record?.module_data)
  if (!modules) return record ?? {}
  for (const module of Object.values(modules)) {
    const card = asRecord(asRecord(module)?.compass_general_multi_index_card_value)
    if (!Array.isArray(card?.data)) continue
    const row = card.data.map(asRecord).find(item => item && Object.keys(item).length)
    if (row) return row
  }
  return {}
}

export function metricDisplay(metric: unknown) {
  const indexed = asRecord(asRecord(metric)?.index_value)
  const wrapped = indexed?.value ?? metric
  const measurement = asRecord(wrapped)
  const value = measurement?.value ?? wrapped
  const text = typeof value === 'string' ? value.trim() : ''
  const numeric = typeof value === 'number' ? value : text ? Number(text) : NaN
  if (Number.isFinite(numeric)) {
    const unit = String(measurement?.unit ?? '')
    if (unit === '3') return { text: currency.format(numeric / 100), raw: false }
    if (unit === '4') return { text: percentage.format(numeric), raw: false }
    if (unit === '5') return { text: number.format(numeric), raw: false }
    return { text: typeof value === 'number' ? number.format(numeric) : text, raw: true }
  }
  return text && !/^[-—]+$/.test(text) ? { text, raw: true } : null
}

export function captureTime(value: string) {
  const instant = Date.parse(value)
  return Number.isFinite(instant) ? time.format(instant) : '—'
}

export function dateRange(query?: CaptureQuery) {
  const display = (value?: string) => value?.replace(/^(\d{4})\/(\d{2})\/(\d{2}) 00:00:00$/, '$1-$2-$3')
  const start = display(query?.begin_date)
  const end = display(query?.end_date)
  const range = start && end && start !== end ? `${start} 至 ${end}` : start || end
  const scope = query?.date_type ? dateScopes.get(query.date_type) : undefined
  return [scope, range].filter(Boolean).join(' · ')
}
