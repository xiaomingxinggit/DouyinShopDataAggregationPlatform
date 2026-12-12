// 仅提取报表列，不透传原始响应、图片、链接或服务端错误。
export function decodeRankPage(kind, body, pageNo, pageSize) {
  if (kind !== 'merchant' && kind !== 'product') throw new Error('榜单类型无效')
  if (body?.st !== 0) throw new Error('罗盘未成功返回榜单')
  const product = kind === 'product'
  const table = product ? body.data : body.data?.module_data?.search_shop_rank?.compass_general_table_value
  const page = table?.page_result
  const total = page?.total
  const offset = (pageNo - 1) * pageSize
  if (!Number.isSafeInteger(pageNo) || pageNo < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 ||
      page?.page_no !== pageNo || page.page_size !== pageSize ||
      !Number.isSafeInteger(total) || total > 200 || total <= offset) {
    throw new Error('榜单分页信息异常')
  }

  function text(value, optional = false) {
    const result = typeof value === 'string' ? value.trim() : ''
    if ((!optional && !result) || /:\/\/|^\/\/|data:image\//i.test(result)) {
      throw new Error('榜单字段缺失或异常')
    }
    return result
  }

  function format(item) {
    const value = item?.value
    if (!Number.isFinite(value)) return ''
    switch (item.unit) {
      case 'price': case 3: return '¥' + value / 100
      case 'ratio': case 4: return Number((value * 100).toFixed(8)) + '%'
      case 'number': case 5: return String(value)
      default: return ''
    }
  }

  function metric(cell) {
    const index = cell?.index_values
    const { lower, upper } = index?.extra_value ?? {}
    const range = cell?.value_range ?? [lower, upper]
    if (!Array.isArray(range)) throw new Error('榜单指标格式异常')
    return range.map(format).filter(Boolean).join('-') || format(index?.value)
  }

  function change(first, item) {
    if (first) return '新上榜'
    const value = format(item)
    return value && item.value > 0 ? '+' + value : value
  }

  const merchantMetrics = [
    ['pay_amt', '用户支付金额'], ['pay_cnt', '成交订单数'], ['product_show_ucnt', '商品曝光人数'],
    ['pay_user_unit_price', '客单价'], ['product_click_ucnt', '商品点击人数'], ['pay_ucnt', '成交人数'],
  ]
  const head = table.data_head
  if (product && (!Array.isArray(head) || !head.length)) throw new Error('商品榜指标表头缺失')
  const metrics = product ? head.map(item => [text(item?.index_name), text(item?.index_display)]) : merchantMetrics
  const labels = metrics.map(([, label]) => label)
  const columns = product
    ? ['商品名称', '商品ID', '店铺名称', '店铺ID', '价格带', '排名变化', ...labels]
    : ['店铺名称', '店铺ID', '排名变化', ...labels, 'TOP成交商品', 'TOP成交商品ID']
  if (new Set(columns).size !== columns.length || new Set(metrics.map(([key]) => key)).size !== metrics.length ||
      columns.includes('排名') || columns.includes('名次')) throw new Error('榜单列名重复或异常')

  const list = product ? table.card_list : table.data
  if (!Array.isArray(list)) throw new Error('榜单列表缺失')
  const entries = product ? list : list.map(row => row?.cell_info).filter(cell => cell?.is_self?.value?.value !== 1)
  if (entries.length !== Math.min(pageSize, total - offset)) throw new Error('榜单分页条数不符')
  const ids = new Set()
  const rows = entries.map((entry, i) => {
    const rank = entry?.rank?.index_values
    const position = product ? entry?.rank : rank?.value?.value
    if (position !== offset + i + 1) throw new Error('榜单排名缺失或不连续')
    const shop = product ? entry.shop_info : entry.shop?.shop
    const info = entry.product_info
    const id = text(product ? info?.id : shop?.shop_id)
    if (ids.has(id)) throw new Error('榜单出现重复 ID')
    ids.add(id)
    const values = metrics.map(([key]) => metric(entry[key]))
    if (product) {
      values.unshift(text(info?.name), id, text(shop?.shop_name), text(shop?.shop_id),
        text(info.price_bin, true), change(entry.newly_on_ranking, entry.promote))
    } else {
      values.unshift(text(shop?.shop_name), id,
        change(rank.extra_value?.first_on_rank?.value === 1, rank.last_period_change))
      const products = entry.product_list?.product_list ?? []
      if (!Array.isArray(products)) throw new Error('榜单成交商品格式异常')
      values.push(products.map(item => text(item?.product_name)).join('、'),
        products.map(item => text(item?.product_id)).join('、'))
    }
    return { label: String(position), values }
  })
  return { columns, rows, total }
}
