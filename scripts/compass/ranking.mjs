export const rankingCategory = '鞋靴箱包 / 鞋靴 / 女鞋'
export const rankingTitles = { merchant: '商家总榜 · 商品卡', product: '商品卡榜' }
export const rankingPeriods = /** @type {const} */ ({
  merchant: ['近1天', '近7天', '近30天'],
  product: ['实时', '近1天', '近7天', '近30天'],
})

export function validateRanking(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => key !== 'kind' && key !== 'period')) {
    throw new Error('行业榜单只支持榜单类型和周期，请勿指定店铺、自定义日期或其他参数')
  }
  const { kind, period } = input
  if (kind !== 'merchant' && kind !== 'product') throw new Error('请选择商家榜或商品榜')
  if (!rankingPeriods[kind].includes(period)) {
    throw new Error(rankingTitles[kind] + '的周期只能是' + rankingPeriods[kind].join('、'))
  }
  return { kind, period }
}

/**
 * 只从已校验日期与店名的报表中提取可见榜单字段。
 * @returns {{kind: 'merchant' | 'product', period: string, category: string, shop: string, from: string, to: string, fetchedAt: string, columns: string[], rowCount: number, rows: {label: string, values: string[]}[]}}
 */
export function parseRanking(data) {
  const { kind, period } = validateRanking({ kind: data.kind, period: data.period })
  const { shop, from, to, fetchedAt, category, columns, rows, rowCount } = data
  if (!shop || category !== rankingCategory) throw new Error('榜单店铺或类目无效')
  const days = { 实时: 1, 近1天: 1, 近7天: 7, 近30天: 30 }[period]
  if (Date.parse(to) - Date.parse(from) !== (days - 1) * 86400000) throw new Error('榜单日期与周期不符')
  if (!Array.isArray(columns) || !columns.length || new Set(columns).size !== columns.length ||
      columns.some(name => typeof name !== 'string' || !name.trim() || ['排名', '名次'].includes(name.trim()))) {
    throw new Error('榜单列名缺失或重复')
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 200 ||
      (rowCount !== undefined && rowCount !== rows.length)) throw new Error('榜单条数无效')
  const entries = rows.map((row, i) => {
    if (row?.label !== String(i + 1)) throw new Error('榜单排名缺失或不连续')
    if (!Array.isArray(row.values) || row.values.length !== columns.length ||
        row.values.some(value => typeof value !== 'string')) throw new Error('榜单列数或内容异常')
    return { label: row.label, values: row.values }
  })
  return { kind, period, category, shop, from, to, fetchedAt, columns, rowCount: entries.length, rows: entries }
}

// 可见的商品名、店名等来自页面。防止表格软件把文本当成公式执行。
export function csvCell(value) {
  const text = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]|^\d{16,}$/u.test(value) ? "'" + value : value
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function rankingCsv({ columns, rows }) {
  const table = [['排名', ...columns], ...rows.map(({ label, values }) => [label, ...values])]
  return '\uFEFF' + table.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
