export const productHeadlineMetrics = [
  { key: 'pay_amt', label: '用户支付金额' },
  { key: 'pay_cnt', label: '成交订单数' },
  { key: 'product_show_ucnt', label: '商品曝光人数' },
  { key: 'product_click_ucnt', label: '商品点击人数' },
]

function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

function text(value) {
  if (typeof value === 'string') return value.trim()
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function productField(info, key) {
  const value = record(info?.[`${key}_value`])?.value
  const measurement = record(value)
  return text(measurement ? measurement.value ?? measurement.value_str : value)
}

function currentMeasurement(holder) {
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

function pageCount(value, minimum) {
  const numeric = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof numeric === 'number' && Number.isSafeInteger(numeric) && numeric >= minimum ? numeric : undefined
}

export function parseCompassProductPage(data) {
  const result = record(data)
  const responseLabels = new Map()
  if (Array.isArray(result?.meta)) {
    for (const item of result.meta) {
      const metadata = record(item)
      const key = text(metadata?.index_name)
      const label = text(metadata?.index_display)
      if (key && label) responseLabels.set(key, label)
    }
  }

  const rows = []
  if (Array.isArray(result?.data)) {
    for (const item of result.data) {
      const cell = record(record(item)?.cell_info)
      if (!cell) continue
      const info = record(cell.product_info)
      const metrics = []
      for (const [key, holder] of Object.entries(cell)) {
        if (key === 'product_info') continue
        const measurement = currentMeasurement(holder)
        if (measurement !== undefined) metrics.push({ key, label: responseLabels.get(key), measurement })
      }
      rows.push({ id: productField(info, 'product_id'), name: productField(info, 'product_name'), metrics })
    }
  }

  const page = record(result?.page_result)
  return { rows, page: { number: pageCount(page?.page_no, 1), size: pageCount(page?.page_size, 1), total: pageCount(page?.total, 0) } }
}
