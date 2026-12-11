const metricGroups = require('../../../shared/compass-metric-groups.json')

const textBudget = 3950
const groups = Object.entries(metricGroups).map(([group, fields]) => [group, Object.entries(fields)])
const knownMetrics = new Set(groups.flatMap(([, fields]) => fields.map(([key]) => key)))
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 20 })
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
const points = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const captureTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai' })

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function readCompassMetrics(payload) {
  const body = asRecord(asRecord(payload)?.data) ?? asRecord(payload)
  const modules = asRecord(body?.module_data)
  if (!modules) return body ?? {}

  const cards = [modules.homepage_core_index, ...Object.values(modules)]
  for (const module of cards) {
    const rows = module?.compass_general_multi_index_card_value?.data
    if (!Array.isArray(rows)) continue
    const row = rows.find(item => asRecord(item) && Object.keys(item).length)
    if (row) return row
  }
  return {}
}

function inline(text) {
  return text.replace(/\s+/g, ' ').trim()
}

function measurementText(measurement, difference = false) {
  const wrapped = asRecord(measurement)
  const value = wrapped ? wrapped.value : measurement
  const text = typeof value === 'string' ? inline(value) : ''
  const numeric = typeof value === 'number' ? value : text ? Number(text) : NaN
  if (!Number.isFinite(numeric)) return text && !/^[-—]+$/.test(text) ? text : ''

  const sign = difference && numeric > 0 ? '+' : ''
  const unit = String(wrapped?.unit ?? '')
  if (unit === '3') return `${sign}${currency.format(numeric / 100)}`
  if (unit === '4') return difference ? `${sign}${points.format(numeric * 100)}百分点` : percentage.format(numeric)
  return `${sign}${wrapped || typeof value === 'number' ? number.format(numeric) : text}`
}

function metricLine(label, metric, withComparison) {
  const values = asRecord(asRecord(metric)?.index_value)
  const current = measurementText(values?.value ?? metric)
  const change = withComparison && current && measurementText(values?.last_period_change, true)
  return `${label} ${current || '—'}${change ? ` (${change})` : ''}`
}

function formatShop({ shop, event }, withComparison) {
  const metrics = readCompassMetrics(event.data)
  const lines = [`【${inline(shop.name)}】`]
  const time = Date.parse(event.recordedAt)
  const returned = [...knownMetrics].filter(key => Object.hasOwn(metrics, key)).length
  const detail = [Number.isFinite(time) ? `采集于 ${captureTime.format(time)}` : '',
    returned < knownMetrics.size ? `罗盘返回 ${returned}/${knownMetrics.size} 项指标` : ''].filter(Boolean)
  if (detail.length) lines.push(detail.join(' · '))

  for (const [group, fields] of groups) {
    const included = fields.filter(([key]) => Object.hasOwn(metrics, key))
    if (included.length) lines.push(group, ...included.map(([key, label]) => metricLine(label, metrics[key], withComparison)))
  }
  const other = Object.entries(metrics).filter(([key, value]) => !knownMetrics.has(key)
    && (typeof value === 'number' || typeof value === 'string' || value?.index_value || value?.unit != null))
  if (other.length) lines.push('其他指标', ...other.map(([key, metric]) => metricLine(inline(key), metric, withComparison)))
  return lines.join('\n')
}

function formatCompassSummary(range, captures) {
  const date = value => value?.replace(/^(\d{4})[/-](\d{2})[/-](\d{2})(?:[ T]00:00:00)?$/, '$1-$2-$3')
  const query = captures[0]?.event.query
  const period = [...new Set([date(query?.begin_date), date(query?.end_date)].filter(Boolean))].join(' 至 ')
  function render(withComparison) {
    const note = withComparison ? '数值后的括号为较上期变化，— 为罗盘未提供数值' : '本期指标，— 为罗盘未提供数值'
    const heading = ['罗盘经营数据汇总', [range, period].filter(Boolean).join(' · '), note].filter(Boolean).join('\n')
    return [heading, ...captures.map(capture => formatShop(capture, withComparison))].join('\n\n')
  }
  const full = render(true)
  if (full.length <= textBudget) return full

  const compact = render(false)
  if (compact.length > 4000) throw new RangeError('钉钉单条消息无法容纳本次完整经营数据。')
  return compact
}

module.exports = { formatCompassSummary, readCompassMetrics }
