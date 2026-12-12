import { labels } from './metrics.mjs'
import { shopNames } from './shops.mjs'

export const origin = 'https://compass.jinritemai.com'
const scopes = { 全店: 0, 自营: 1, 合作: 2 }
const keys = Object.keys(labels)
const lengths = { 实时: 1, 近1天: 1, 近7天: 7, 近30天: 30 }
/** @typedef {keyof typeof lengths} OverviewPreset */
export const overviewPresets = /** @type {readonly OverviewPreset[]} */ (Object.keys(lengths))

/** 截止到北京时间昨天，按自然日包含首尾。 */
export function recentDays(days, now = Date.now()) {
  const date = n => new Date(now + 8 * 3600000 - n * 86400000).toISOString().slice(0, 10)
  return { from: date(days), to: date(1) }
}

export function presetDays(preset) {
  if (!overviewPresets.includes(preset)) throw new Error('经营概况快捷周期只能是' + overviewPresets.join('、'))
  return lengths[preset]
}

export function presetRange(preset, now = Date.now()) {
  return recentDays(presetDays(preset), preset === '实时' ? now + 86400000 : now)
}

function parseDate(day) {
  const timestamp = Date.parse(day + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== day) {
    throw new Error('请使用有效日期，格式为 YYYY-MM-DD')
  }
  return timestamp
}

export function buildRequests(from, to = from, scope, preset) {
  const start = parseDate(from)
  const end = parseDate(to)
  if (start > end || end - start >= 31 * 86400000) {
    throw new Error('结束日期不能早于开始日期，含首尾最多连续 31 天')
  }
  if (preset !== undefined) {
    const range = presetRange(preset)
    if (from !== range.from || to !== range.to) throw new Error('日期与所选快捷周期不符，请重新选择')
  } else if (to > recentDays(1).to) throw new Error('自定义日期最晚可选择北京时间昨天')
  if (scope !== undefined && !Object.hasOwn(scopes, scope)) {
    throw new Error('销售类型只能是全店、自营或合作')
  }

  // UI 操作与响应筛选条件。请求和参数由罗盘页面生成。
  return (scope === undefined ? Object.keys(scopes) : [scope]).map(name => ({
    from, to, scope: name, operateType: String(scopes[name]), ...(preset === undefined ? {} : { preset }),
  }))
}

function formatMetric(key, cell) {
  if (!cell) throw new Error('接口缺少指标 ' + key)
  const field = cell.index_value?.value
  // 罗盘用 unit 6 且不带数值表示本期暂无数据，如实时的 7 日结算金额。
  if (field?.unit === 6 && field.value == null) return ''
  if (!field || ![3, 4, 5].includes(field.unit)) throw new Error('指标结构或单位异常 ' + key)
  const { unit, value } = field
  if (value == null) return ''
  if (!Number.isFinite(value)) throw new Error('指标数值格式异常 ' + key)
  if (unit === 3) return (value / 100).toFixed(2)
  if (unit === 4) return (value * 100).toFixed(2) + '%'
  return String(value)
}

// 未记录页面选择的旧报表仍须包含完整指标。
function metricKeys(selectedKeys) {
  if (selectedKeys === undefined) return keys
  if (!Array.isArray(selectedKeys) || selectedKeys.some(key => typeof key !== 'string')) {
    throw new Error('已选指标列表无效')
  }
  const selected = new Set(selectedKeys)
  const known = keys.filter(key => selected.has(key))
  if (!known.length) throw new Error('页面未选择可识别的经营概况指标')
  return known
}

/** @param {{status: number, body: string, selectedKeys?: string[]}} result */
export function readMetrics({ status, body, selectedKeys }) {
  if (status !== 200) throw new Error('罗盘返回 HTTP ' + status + '，请检查登录状态与权限')
  let response
  try {
    response = JSON.parse(body)
  } catch {
    throw new Error('罗盘未返回 JSON，请检查 Chrome 中的抖店登录状态')
  }
  if (response?.st !== 0) {
    const code = Number.isInteger(response?.st) ? response.st : '未知'
    throw new Error('罗盘查询失败，状态码 ' + code + '，请检查登录状态、日期与权限')
  }
  const card = response.data?.module_data?.homepage_core_index?.compass_general_multi_index_card_value
  if (!Array.isArray(card?.data) || card.data.length !== 1) throw new Error('经营概况数据为空或结构已变化')
  const row = card.data[0]
  const values = Object.fromEntries(metricKeys(selectedKeys).map(key => [key, formatMetric(key, row?.[key])]))
  return { response, values }
}

// 店铺序号会写入历史目录名，保留既有顺序。旧报表没有店铺和序号后缀。
function shopNumber(shop) {
  if (shop === undefined) return 0
  const index = shopNames.indexOf(shop)
  if (index < 0) throw new Error('报表店铺无效')
  return index + 1
}

/** @param {{from: string, to: string, fetchedAt: string, shop?: string}} metadata */
export function reportId({ from, to, fetchedAt, shop }) {
  const period = from === to ? from : from + '_' + to
  const number = shopNumber(shop)
  return period + '_' + fetchedAt.replaceAll(':', '-') + (number ? '_' + number : '')
}

// 各销售类型的页面配置可不同，未选择的项留空，已选项缺失则拒绝整份报表。
export function reportRows(reports) {
  const selections = reports.map(report => new Set(metricKeys(report.selectedKeys)))
  const union = keys.filter(key => selections.some(selection => selection.has(key)))
  return union.map(key => ({
    key,
    label: labels[key],
    values: reports.map((report, i) => {
      if (!selections[i].has(key)) return ''
      const value = report.values?.[key]
      if (value === '') return ''
      if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?%?$/.test(value) || !Number.isFinite(parseFloat(value))) {
        throw new Error('报表指标缺失或格式异常')
      }
      return value
    }),
  }))
}

/** @param {string} [shop] */
export function toCsv(reports, shop) {
  const header = ['指标', '字段', ...reports.map(r => r.scope)]
  const rows = reportRows(reports).map(({ key, label, values }) => [label, key, ...values])
  if (shopNumber(shop)) {
    header.unshift('店铺')
    for (const row of rows) row.unshift(shop)
  }
  return '\uFEFF' + [header, ...rows].map(row => row.join(',')).join('\r\n') + '\r\n'
}
