import { labels } from './metrics.mjs'
import { rankingCategory, csvCell } from './ranking.mjs'
import { sectionPlan } from './sources.mjs'
import { sectionOptions, sections } from './sections.mjs'

// 在 Playwright 会话中清洗后才交给本地进程，地址、凭据和跳转按钮不属于统计数据。
export function cleanBusinessData(input) {
  const privateKey = /token|password|passwd|signature|authorization|cookie|^session|^secret|^headers?$|^_lid$|^trace|^log_id|^request_id|^device_id|phone|mobile_no|email|avatar|image_url|_url(s)?$|^url|link_url|jump_url|button_list|operation_btn|^tracking|^__proto__$|^prototype$|^constructor$/i
  function copy(value, depth) {
    if (depth > 45) throw new Error('sectionData')
    if (typeof value === 'string' && /(?:https?:\/\/|^\/\/|^data:(?:image|video)|^Bearer\s|^javascript:|(?:cookie|msToken|access_token|signature)\s*=)/i.test(value)) return
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(v => copy(v, depth + 1)).filter(v => v !== undefined)
    const result = {}
    for (const [key, item] of Object.entries(value)) {
      if (privateKey.test(key)) continue
      const clean = copy(item, depth + 1)
      if (clean !== undefined) result[key] = clean
    }
    return result
  }
  return copy(input, 0)
}

const names = {
  ...labels, cost_amt: '支出金额', homepage_other_pay_amt: '其他金额', ad_costed_amt: '投放消耗（店铺被投）',
  real_commission: '达人佣金（预估口径）', shop_serv_amt: '平台佣金（预估口径）',
  ad_costed_expense_ratio_without_refund: '投放费比（剔除退款、店铺被投）',
  overall_ad_costed_expense_ratio_without_refund: '综合费比（剔除退款、店铺被投）',
  shop_targeted_efficiency_ratio_without_refund: '全店效率', ad_costed_efficiency_ratio_without_refund: '投放效率',
  product_name: '商品名称', product_id: '商品 ID', product: '商品', product_info: '商品信息', product_list: '商品列表',
  rank: '排名', shop: '店铺', shop_info: '店铺信息', shop_name: '店铺名称', shop_id: '店铺 ID', category_name: '类目名称',
  category_id: '类目 ID', author_name: '账号名称', account_name: '账号名称', author_info: '账号信息', author_id: '账号 ID',
  author_dimension: '账号', entity_info: '主体', video_info: '视频', title: '标题', name: '名称', desc: '名称', value: '数值',
  watch_cnt: '观看次数', watch_ucnt: '观看人数', like_cnt: '点赞次数', comment_cnt: '评论次数', share_cnt: '分享次数',
  live_duration: '直播时长', room_title: '直播间标题', room_id: '直播间 ID', start_time: '开始时间', end_time: '结束时间',
  age_dis: '年龄分布', sex_dis: '性别分布', province_dis: '省份分布', consumer_dis: '消费分布', channel_list: '渠道',
  last_value: '上期', last_period_change: '环比', out_period_ratio: '较上期', benchmark: '同行', new_rank: '新上榜',
  all: '全部', self_employed: '自营', bring_goods: '合作', live: '直播', video: '短视频', artc_video: '图文',
  product_card: '商品卡', other_content: '其他', total: '合计', info: '信息', trend: '趋势', date: '日期',
  order_freq: '购买频次', order_value: '购买金额', category_prefer: '类目偏好', industry_prefer: '行业偏好',
  repurchase_dis: '复购分布', total_value: '合计', change_value: '变化', price_bin: '价格带',
  index_data: '指标明细', day_list: '每日场次', watch_ucnt_per_hour: '单小时观看人数', pay_amt_per_hour: '单小时成交金额',
  pay_amt_board: '成交金额榜', new_pay_ucnt_board: '新客成交人数榜', gpm_board: '千次观看成交金额榜',
  refund_time_distribution_chart: '退款时间分布', refund_trend_chart: '退款趋势', total_refund: '全部退款',
  saling_refund: '发货前退款', ship_refund: '未收货退款', received_refund: '已收货退款', received_return_refund: '已收货退货退款',
  video_title: '标题', nick_name: '账号名称', video_id: '视频 ID', publish_time: '发布时间', author: '账号', fans_cnt: '粉丝数',
  graphic_title: '图文标题', graphic_id: '图文 ID', short_id: '抖音号', related_query: '关联搜索词',
  search_pay_amt: '搜索成交金额', search_pay_cnt: '搜索成交订单数', search_prod_show_cnt: '搜索商品曝光次数',
  live_pay_amt: '直播成交金额', live_watch_cnt: '直播间观看次数', item_id: '作品 ID',
  operate_type: '售卖类型', content_type: '载体', traffic_channel: '投放时段',
  duration: '时长', is_ad: '是否投放', is_ecom: '是否电商', tags: '标签', index: '序号', share_video_cnt: '分享次数',
  flow_index: '流量指数', click_index: '点击指数', show_index: '曝光指数', hot_index: '热度指数', order_index: '成交指数',
  category_info_list: '流失类目', cate_info: '品类', categories: '类目', category_name_path: '类目路径',
  property_name_list: '属性名称', drill_down_value: '分析项', index_name: '指标名称', index_value: '指标值',
  expired_product: '已失效竞品', selected_product: '已选竞品', x_list: '横轴', y_list: '纵轴',
  product_price: '商品价格', first_onshelf_date: '首次上架日期', diagnose_result: '诊断结果', boost_info: '推广信息',
  product_tag: '商品标签', product_publish_ts: '商品上架时间', stock_cnt: '库存', rank_num: '排名',
  content_gmv_ratio_tag: '载体成交占比标签', first_onshelf_tag: '首次上架标记', gmv_rank_tag: '成交排名标签',
  deposit_pay_cnt: '定金订单数', net_trans_amt: '净成交金额', per_customer_transaction: '客单价', receive_amt: '实收金额',
  pay_plat_cost_amt_without_refund: '平台补贴金额（剔除退款）', pay_qc_plat_coupon_amt_without_refund: '智能优惠券金额（剔除退款）',
  pay_refund_trans_ratio_1h: '1 小时退款率', real_refund_amt_1h: '1 小时退款金额', refund_cnt_1h: '1 小时退款订单数',
  product_click_show_ucnt_ratio: '商品曝光-点击转化率（人数）', fluctuation_analysis: '波动分析',
  index_display: '指标', change: '变化', excellent_compared: '与优秀值对比', excellent_value: '优秀值',
  ecom_live_cnt: '带货直播场次', new_pay_ucnt: '新客成交人数', diagnosis_scene: '诊断场景', is_diagnosis: '是否诊断',
  source: '来源', live_status: '直播状态', is_activity_room: '活动直播间', is_cross: '跨场标记',
  negative_factors_cnt: '负向因素数量', flow_video_traction: '视频引流', show_big_screen: '可查看大屏', show_detail: '可查看详情',
  channel_name: '渠道名称', sort: '排序', income_amt_trend: '成交金额趋势', trade_time: '成交时间',
  actual_value: '实际值', real_value: '实际值', value_ranges: '取值范围', values: '对比值', channel_display: '渠道名称',
  query_id: '搜索词 ID', query_word: '搜索词', channel: '渠道', subject_name: '对比对象', subject_id: '对比对象 ID',
  product_base_info: '商品信息', identity_base_info: '分类', author_base_info: '账号信息', video_base_info: '视频信息',
  pay_amt_ratio: '成交金额占比', pay_amt_trend: '成交金额趋势', pay_amt_incr: '成交金额增量',
  refund_cnt: '退款订单数', refund_ucnt: '退款人数', refund_amt_ratio: '退款金额占比',
  refund_amt_trend: '退款金额趋势', refund_cnt_trend: '退款订单数趋势', refund_ucnt_trend: '退款人数趋势',
  refund_amt_rate_trend: '退款率趋势', refund_amt_rate_benchmark_type_name: '退款率对比口径',
  refund_tags: '退款标签', competitor_product_list: '对比商品', improvement_suggestion_title: '改进建议',
  improvement_suggestion_content: '建议内容', room_name: '直播间名称', author_type: '账号类型',
  flow_out_ucnt: '流失人数', flow_source: '流量来源', brand_name: '品牌', brand_id: '品牌 ID',
  trade_index: '成交指数', rank_name: '榜单', rank_type: '榜单类型', trend_word: '趋势词',
  leaf_category_id: '末级类目 ID', second_category_id: '二级类目 ID', third_category_id: '三级类目 ID',
  product_show_pay_converse_uv_rate: '曝光成交转化率', product_click_pay_converse_uv_rate: '点击成交转化率',
  product_show_click_converse_uv_rate: '曝光点击率', product_click_pay_pv_ratio: '点击成交转化率（次数）',
  not_viewable_reason: '不可查看原因', is_addible: '可添加', is_comparable: '可对比',
  not_addible_reason: '不可添加原因', not_comparable_reason: '不可对比原因',
}
const variants = {
  operate_type: ['全店', '自营', '合作'], content_type: ['全部', '直播', '短视频', '商品卡', '其他', '图文'],
  material_type: ['直播整体', '直播间画面', '引流短视频'], trend_type: ['', '整体', '售卖类型', '载体', '投放时段'],
  analysis_type: ['', '属性', '价格带', '关键词'], search_reason_type: ['', '一级原因', '二级原因'],
  dimension: ['账号', '直播间'], flow_split: { channel: '按渠道', promote: '按投放时段' },
  rank_type: ['', '同行低退店铺', '同行低退商品', '退后购买商品'],
  crowd_scope: ['', '访问人群', '成交人群'],
  view_content_type: ['', '账号', '商品'],
}

function number(value, unit) {
  if (value == null) return ''
  if (typeof value !== 'number') return String(value)
  if (unit === 3 || unit === 'price') return (value / 100).toFixed(2)
  if (unit === 4 || unit === 'ratio') return (value * 100).toFixed(2) + '%'
  return String(value)
}

function beijingTime(seconds) {
  if (!/^\d{10}$/.test(seconds)) return seconds || ''
  return new Date(Number(seconds) * 1000 + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

function cell(item) {
  if (item == null) return ''
  if (typeof item !== 'object') return String(item)
  if (item.index_value || item.index_values) return cell(item.index_value ?? item.index_values)
  if (item.value_range?.length) return item.value_range.map(cell).filter(Boolean).join(' – ')
  if (item.extra_value?.lower || item.extra_value?.upper) {
    const range = [item.extra_value.lower, item.extra_value.upper].map(cell).filter(Boolean)
    if (range.length) return range.join(' – ')
  }
  if (item.value_str != null) return String(item.value_str)
  if (item.value != null) return typeof item.value === 'object' ? cell(item.value) : number(item.value, item.unit)
  if (item.unit != null) return ''
  if (item.common_str) return String(item.common_str)
  if (Array.isArray(item)) return item.map(cell).filter(Boolean).join('、')
  if (Array.isArray(item.children)) return item.children.map(child => cell(child?.cell_info ?? child)).filter(Boolean).join('、')
  if (item.chart?.axis_data) return Object.values(item.chart.axis_data).map(values =>
    Array.isArray(values) ? values.map(point => cell(point.y)).join('、') : '').join(' / ')
  const members = Object.entries(item).filter(([key]) =>
    !['cell_type', 'index_tip', 'index_uuid', 'unit', 'extra_value', 'children'].includes(key))
  if (members.length === 1) return cell(members[0][1])
  return members.map(([key, v]) => {
    const value = cell(v)
    return value ? (names[key] ?? key) + ' ' + value : ''
  }).filter(Boolean).join(' · ')
}

function labelFor(key, titles) {
  return key.split('#').map(part => {
    const id = part.replace(/_index_values$|_value$/, '')
    return titles[part] ?? names[part] ?? titles[id] ?? names[id] ?? part
  }).join(' · ')
}

function caption(part) {
  const details = Object.entries(part.variant ?? {}).map(([k, v]) => {
    if (k === 'page_size') return String(v) === '100' ? '子类目' : ''
    if (k === 'leaf_category_id' || k === 'category_id') return part.categoryName ?? String(v)
    if (k === 'month') return /^\d{1,2}$/.test(v) ? v + '月' : String(v)
    return variants[k]?.[String(v)] ?? part.labels?.[v] ?? names[v] ?? String(v)
  }).filter(Boolean)
  return [part.title, ...new Set(details), part.campaign].filter(Boolean).join(' · ')
}

function titleMap(data, labels) {
  const map = { ...labels }
  function add(items) {
    if (!Array.isArray(items)) return
    for (const item of items) {
      if (item?.index_name && typeof item.index_display === 'string' && item.index_display) map[item.index_name] = item.index_display
      add(item?.children?.children ?? item?.children)
    }
  }
  for (const items of [data?.basic_meta, data?.data_head, data?.axis_config]) add(items)
  return map
}

function tableRows(list, titles) {
  return list.map(item => {
    const row = item?.cell_info ?? item?.row ?? item
    if (row == null || typeof row !== 'object' || Array.isArray(row)) return { 内容: cell(row) }
    const values = {}
    function add(entries) {
      for (const [key, value] of Object.entries(entries)) {
        if (key === 'cell_type' || key === 'index_tip' || key === 'data_type' || key === 'is_viewable') continue
        if (['base_info', 'metrics', 'drill_down_detail'].includes(key) && value && typeof value === 'object') {
          add(value)
          continue
        }
        if (key === 'cate_info' && value?.cate_info_children?.children?.length === 1) {
          const category = value.cate_info_children.children[0]?.cell_info
          if (category) { add(category); continue }
        }
        if (key === 'product_info' && value?.product_info_children?.children?.length === 1) {
          const record = value.product_info_children.children[0]?.cell_info
          if (record) {
            const { name, id, product_tag, product_publish_ts, content_gmv_ratio_tag, first_onshelf_tag, gmv_rank_tag } = record
            const fields = { product_name: name, product_id: id, product_tag, product_publish_ts,
              content_gmv_ratio_tag, first_onshelf_tag, gmv_rank_tag }
            add(Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null)))
            continue
          }
        }
        if (key === 'video' && value?.video?.video_title) {
          const { video_title, author, video_id, publish_time, duration, is_ad, is_ecom } = value.video
          const fields = { video_title, video_id, nick_name: author?.nick_name, author_id: author?.author_id,
            publish_time, duration, is_ad, is_ecom }
          add(Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null)))
          continue
        }
        if ((key === 'arct_video' || key === 'artc_video') && value?.graphic) {
          const { graphic_title, graphic_id, author, publish_time } = value.graphic
          add({ graphic_title, graphic_id, nick_name: author?.nick_name, author_id: author?.author_id,
            short_id: author?.short_id, publish_time: beijingTime(publish_time) })
          continue
        }
        if (key === 'item_id' && cell(value) === (row.arct_video ?? row.artc_video)?.graphic?.graphic_id) continue
        if (key === 'room' && value?.room?.live_room_id) {
          const room = value.room
          add({ room_title: room.live_room_title, room_id: room.live_room_id, nick_name: room.author?.nick_name,
            author_id: room.author?.author_id, short_id: room.author?.short_id, live_status: room.live_status,
            开播时间: beijingTime(room.live_start_ts), end_time: beijingTime(room.live_end_ts) })
          continue
        }
        if (key === 'live_start_ts') {
          values['列表开播时间'] = beijingTime(cell(value))
          continue
        }
        if (key === 'entity_info' && (value?.author || value?.product)) {
          if (value.author) add({ nick_name: value.author.nick_name, author_id: value.author.author_id })
          if (value.product) add({ product: value.product })
          continue
        }
        if ((key === 'product_base_info' || key === 'product_info') && (value?.name || value?.id)) {
          add({ product_name: value.name ?? value.desc, product_id: value.id, product_price: value.price })
          continue
        }
        if (key === 'identity_base_info' && value?.name) {
          add({ 分类名称: value.name, 分类编号: value.code })
          continue
        }
        if (key === 'video_base_info' && value?.video_title) {
          add({ video_title: value.video_title, video_id: value.video_id, publish_time: value.publish_time })
          continue
        }
        if (key === 'author_base_info' && value?.author_nick_name) {
          add({ nick_name: value.author_nick_name, author_id: value.author_id })
          continue
        }
        if (['product', 'product_info', 'shop', 'author_info'].includes(key) && value && typeof value === 'object') {
          const fields = Object.entries(value).filter(([k]) => /(_name|_id|_price)(_value)?$/.test(k))
          if (fields.length) {
            add(Object.fromEntries(fields))
            continue
          }
        }
        const title = key === 'index' && typeof value === 'object' ? value?.index_display || '指标值' : labelFor(key, titles)
        values[Object.hasOwn(values, title) ? title + ' (' + key + ')' : title] = cell(value?.[key + '_index_values'] ?? value)
      }
    }
    add(row)
    return values
  })
}

// 同一张图可能跨年，横轴只有月日。按同名刻度出现的次序对齐各条曲线。
function timeRows(series) {
  const points = new Map()
  for (const { title, entries, unit } of series) {
    if (!Array.isArray(entries)) continue
    const occurrences = new Map()
    for (const point of entries) {
      const x = point.x_str ?? String(point.x_timestamp ?? point.x ?? '')
      const n = occurrences.get(x) ?? 0
      occurrences.set(x, n + 1)
      const key = JSON.stringify([x, n])
      const row = points.get(key) ?? { 时间: x }
      row[title] = number(point.y, unit)
      points.set(key, row)
    }
  }
  return [...points.values()]
}

function readTable(data, titles, add, suffix = '') {
  const map = titleMap(data, titles)
  if (Array.isArray(data?.index_trend?.trends)) {
    const { trends, unit } = data.index_trend
    return add(trends.map(point => {
      const format = unit?.[point.point_name]
      const title = point.display_name || labelFor(point.point_name ?? 'value', map)
      const room = point.problem_room_info
      return {
        时间: beijingTime(point.date_time) || point.horizontal,
        [format === 'time' ? title + '（秒）' : title]: number(point.vertical, format),
        ...room && { 异常直播间: room.room_title, '异常直播间 ID': room.room_id, 结束时间: beijingTime(room.end_time) },
      }
    }), suffix)
  }
  if (data?.module_data) {
    const modules = Object.entries(data.module_data)
    for (const [name, value] of modules) {
      for (const child of Object.values(value ?? {})) {
        if (child && typeof child === 'object') readTable(child, map, add, modules.length > 1 ? labelFor(name, map) : '')
      }
    }
    return
  }
  if (data?.axis_data && !Array.isArray(data.axis_data)) {
    const rows = timeRows(Object.entries(data.axis_data).map(([key, entries]) => ({
      title: labelFor(key, map), entries, unit: data.axis_config?.find?.(item => item.index_name === key)?.index_unit,
    })))
    if (rows.length) return add(rows, suffix)
  }
  const series = data?.data?.data_result
  if (Array.isArray(series?.value) && series.value.every(point => point?.x != null && point.y && typeof point.y === 'object')) {
    return add(series.value.map(point => ({
      时间: point.x,
      ...Object.fromEntries(Object.entries(point.y).map(([key, value]) =>
        [series.display?.[key] || labelFor(key, map), number(value, series.unit?.[key])])),
    })), suffix)
  }
  const list = Array.isArray(data) ? data : data?.data ?? data?.card_list ?? data?.data_result ??
    data?.room_list ?? data?.info_list
  if (Array.isArray(list)) {
    if (list.length && list.every(v => Array.isArray(v?.data_row))) {
      const rows = list.flatMap((card, i) => {
        const shop = card.shop_info ?? data.data_head?.[i]
        const subject_name = card.product_info?.name ?? shop?.shop_name
        const subject_id = card.product_info?.id ?? shop?.shop_id
        return tableRows(card.data_row.map(row => ({ subject_name, subject_id, ...row })), titleMap(card, map))
      })
      return add(rows, suffix)
    }
    if (list.length && list.every(v => v?.multi_trends)) {
      for (const item of list) {
        const rows = timeRows(Object.entries(item.multi_trends).map(([key, line]) => {
          const attr = item.attributes?.find?.(v => v.index_name === key)
          const title = line.display || attr?.index_display || labelFor(key, map)
          return { title: title.replace('用户用户', '用户'), entries: line.trends, unit: line.unit }
        }))
        add(rows, suffix)
      }
      return
    }
    if (list.length === 1) {
      const fields = list[0]?.cell_info
      const chart = fields?.trend_col?.trend_col_chart?.chart
      if (chart?.axis_data) return readTable(chart, map, add, suffix)
      const detail = fields?.drill_down_info?.info_list?.children
      if (Array.isArray(detail)) return add(tableRows(detail, map), suffix)
    }
    if (list.length === 1 && Object.values(list[0] ?? {}).some(v => v?.index_value)) {
      const rows = []
      for (const [key, value] of Object.entries(list[0])) {
        const metric = value?.index_value
        rows.push({ 指标: labelFor(key, map), 本期: cell(metric ?? value), 上期: cell(metric?.last_value),
          较上期: cell(metric?.out_period_ratio ?? metric?.last_period_change), 同行: cell(metric?.benchmark), 字段: key })
        for (const [id, extra] of Object.entries(value?.extension ?? {})) {
          rows.push({ 指标: labelFor(id, map), 本期: cell(extra), 字段: id })
        }
      }
      return add(rows, suffix)
    }
    return add(tableRows(list, map), suffix)
  }
  if (Array.isArray(data?.index_head)) {
    return add(data.index_head.map(item => ({
      指标: item.index?.index_display ?? item.index_display ?? '', 本期: cell(item.index?.value ?? item.value),
      变化: cell(item.index?.change_value), 同行: cell(item.benchmark?.value), 水位: cell(item.tag),
    })), suffix)
  }
  const values = []
  for (const [k, v] of Object.entries(data ?? {})) {
    if (Array.isArray(v)) add(tableRows(v, map), labelFor(k, map))
    else if (k !== 'page_result') values.push({ 指标: labelFor(k, map), 内容: cell(v) })
  }
  if (values.length) add(values, suffix)
}

/** @returns {{title:string,from?:string,to?:string,columns:string[],items:string[][]}[]} */
export function sectionTables(parts) {
  const tables = new Map()
  for (const part of parts) {
    let found = false
    function add(entries, suffix = '') {
      found = true
      const title = [caption(part), suffix].filter(Boolean).join(' · ')
      const key = JSON.stringify([part.path, part.variant, suffix, part.from, part.to])
      const table = tables.get(key) ?? { title, from: part.from, to: part.to, fields: new Set(), entries: [] }
      for (const entry of entries) {
        for (const key of Object.keys(entry)) table.fields.add(key)
        table.entries.push(entry)
      }
      tables.set(key, table)
    }
    readTable(part.data, part.labels, add)
    if (part.ownRanking?.length) add(tableRows(part.ownRanking, part.labels ?? {}), '本店排名')
    if (part.overall) add(tableRows([part.overall], part.labels ?? {}), '汇总')
    if (!found) add([])
  }
  return [...tables.values()].map(({ title, from, to, fields, entries }) => {
    const first = ['排名', '图文标题', '直播间标题', '直播间 ID', '商品名称', '商品 ID', '账号名称', '店铺名称', '标题', '商品信息', '主体']
    const columns = [...first.filter(k => fields.has(k)), ...[...fields].filter(k => !first.includes(k))]
    return { title, from, to, columns, items: entries.map(entry => columns.map(k => String(entry[k] ?? ''))) }
  })
}

// 历史记录只兼容旧表单曾提供的枚举组合。新任务始终由 sectionPlan 按当前联动规则校验。
function archivedPlan(query) {
  const { kind, filters, period } = query
  const keys = kind === 'refund' ? ['price', 'trend'] : kind === 'goods' && period !== '实时' ? ['terminal', 'problem'] : []
  if (!keys.length || !filters || typeof filters !== 'object' || Array.isArray(filters)) return sectionPlan(query)
  const current = sectionOptions(kind, filters, period).filters
  const accepted = { ...filters }
  const previous = {}
  for (const key of keys) {
    if (current[key] !== filters[key] && sections[kind].fields.find(f => f.key === key).options.includes(filters[key])) {
      previous[key] = filters[key]
      accepted[key] = current[key]
    }
  }
  const plan = sectionPlan({ ...query, filters: accepted })
  Object.assign(plan.filters, previous)
  return plan
}

export function parseSectionReport(data) {
  const { kind, period, shop, filters, from, to, fetchedAt, parts } = data
  const plan = archivedPlan({ kind, period, filters, ...period === '自定义' ? { from, to } : {} })
  if (!shop || !Array.isArray(parts) || !parts.length || parts.length > 12000) throw new Error('分区报表不完整')
  // 旧直播报表可能附带全店的独立分区。只在回读未指定昵称的记录时兼容，必需分区仍按原查询校验。
  const allowed = kind === 'live' && !plan.filters.author ? sectionPlan({ kind }).sources : plan.sources
  const groups = new Map()
  const required = new Set(plan.sources.filter(s => s.required).map(s => s.path))
  const validDay = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day
  for (const part of parts) {
    const source = allowed.find(v => v.path === part?.path)
    if (!source || !part.data || typeof part.data !== 'object' ||
        part.title !== source.title || (part.method && part.method !== source.method) ||
        !part.variant || typeof part.variant !== 'object' || Array.isArray(part.variant) ||
        Object.entries(part.variant).some(([key, value]) => !source.split?.includes(key) ||
          typeof value !== 'string' || !/^[\w.\-,#:\u4e00-\u9fff]{1,120}$/u.test(value)) ||
        !Number.isSafeInteger(part.pages) || part.pages < 1 || part.pages > 3000) throw new Error('报表来源或结构异常')
    if (part.from !== undefined || part.to !== undefined) {
      if (!validDay(part.from) || !validDay(part.to) || part.from > part.to ||
          !source.independent && (part.from !== from || part.to !== to)) throw new Error('分区日期与报表不符')
    }
    required.delete(source.path)
    const key = JSON.stringify([part.path, part.variant])
    const group = groups.get(key) ?? { next: 1, pages: part.pages, from: part.from, to: part.to }
    if (part.page !== group.next || part.pages !== group.pages || part.from !== group.from || part.to !== group.to) {
      throw new Error('报表分页或日期不一致')
    }
    group.next++
    groups.set(key, group)
  }
  if (required.size) throw new Error('报表缺少必要分区')
  if ([...groups.values()].some(group => group.next !== group.pages + 1)) throw new Error('报表分页缺失')
  const rows = sectionTables(parts)
  if (!rows.length) throw new Error('报表缺少分区')
  const rowCount = rows.reduce((sum, v) => sum + v.items.length, 0)
  const platformScope = plan.sources.some(s => s.platformScope)
  return {
    kind: plan.kind, format: /** @type {const} */ ('sections'), shop, from, to, fetchedAt, period: plan.period,
    filters: kind === 'review' && !filters?.range && !filters?.author ? {} : plan.filters,
    rows, rowCount, sectionCount: rows.length,
    ...(sections[plan.kind].single ? { category: platformScope ? '平台默认范围' : rankingCategory } : {}),
    ...(data.warnings?.length ? { warnings: data.warnings.filter(s => typeof s === 'string').slice(0, 32) } : {}),
  }
}

export function sectionCsv(data) {
  const lines = []
  const conditions = sections[data.kind].fields.filter(f => data.filters?.[f.key] &&
    (!f.options.length || data.kind === 'review' && f.key === 'range'))
  for (const table of sectionTables(data.parts)) {
    const common = [data.shop, table.from ?? data.from, table.to ?? data.to, sections[data.kind].title, table.title,
      ...conditions.map(f => data.filters[f.key])]
    lines.push(['店铺', '开始日期', '结束日期', '分析页面', '分区', ...conditions.map(f => f.label), ...table.columns].map(csvCell).join(','))
    for (const values of table.items) lines.push([...common, ...values].map(csvCell).join(','))
    lines.push('')
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
