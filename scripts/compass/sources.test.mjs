import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { sectionCapture } from './section-capture.mjs'
import { sections } from './sections.mjs'
import { sectionPlan, matchSource, sourcePeriod, configuredMetrics, pageInfo, reconcileRanking, businessResponse, splitOverall } from './sources.mjs'
import { origin } from './report.mjs'

test('看后搜使用顶层业务字段，商品卡空列表仅在明确总数为零时成立', () => {
  const self = sectionPlan({ kind: 'selfVideo' }).sources
  const benefit = self.find(s => s.title === '看后搜收益')
  const video = self.find(s => s.title === '看后搜视频数')
  const cards = sectionPlan({ kind: 'cards' }).sources[0]
  assert.deepEqual(businessResponse({ st: 0, msg: '' }, benefit).data, {})
  assert.deepEqual(businessResponse({ st: 0, video_cnt: { 0: 8, 1: 2 } }, video).data, { 0: 8, 1: 2 })
  const page_result = { page_no: 1, page_size: 10, total: 0 }
  assert.deepEqual(businessResponse({ st: 0, page_result }, cards).data, [])
  assert.throws(() => businessResponse({ st: -1, page_result }, cards))
  assert.throws(() => businessResponse({ st: 0, page_result: { ...page_result, total: 10 } }, cards))
  assert.throws(() => businessResponse({ st: 0 }, video))
  assert.throws(() => businessResponse({ st: 0, video_cnt: {} }, cards))
})

test('每个采集页面都有固定只读来源，排除未授权的页面与操作', () => {
  for (const kind of Object.keys(sections)) {
    const { path, sources } = sectionPlan({ kind })
    assert.match(path, /^\/shop(?:\/[a-z/-]+)?$/)
    assert.doesNotMatch(path, /cooperate|graphic-analysis/)
    assert.ok(sources.length > 0)
    for (const source of sources) {
      assert.match(source.path, /^\/(compass_api|business_api|api\/commop)\/[A-Za-z_0-9/]+$/)
      assert.doesNotMatch(source.path, /create|delete|update|edit|send|save|export|download|token|user_info/i)
      if (source.method !== 'GET') assert.match(source.path, /\/seasonal_calendar\//)
    }
  }
  const { sources } = sectionPlan({ kind: 'income' })
  const path = '/compass_api/shop/common/homepage/summary_core_index_v3'
  assert.ok(matchSource(sources, origin, origin + path + '?operate_type=0', 'GET'))
  for (const value of ['https://example.com' + path + '?operate_type=0', origin + path + '/x', origin + '/shop',
    origin + path, origin + path + '?operate_type=0&page_no=2']) {
    assert.equal(matchSource(sources, origin, value, 'GET'), undefined)
  }
  assert.equal(matchSource(sources, origin, origin + path + '?operate_type=0', 'POST'), undefined)
  assert.throws(() => sectionPlan({ kind: 'graphic' }))
})

test('视频榜单按实际类型和三级女鞋类目核对请求，达人榜单必须为全部账号', () => {
  const { sources } = sectionPlan({ kind: 'videoRank' })
  const first = origin + '/compass_api/shop/video/video_rank/bring_good_flow_hot_v2?ranking_type=1&account_type=1&industry_id=16&category_id=1000000957,1000000961&page_no=1&page_size=20&date_type=21'
  assert.ok(matchSource(sources, origin, first, 'GET'))
  for (const value of [first.replace('account_type=1', 'account_type=2'), first.replace('0961', '0962'),
    first + '&account_type=1', first.replace('ranking_type=1', 'ranking_type=2')]) {
    assert.equal(matchSource(sources, origin, value, 'GET'), undefined)
  }
  const creator = sectionPlan({ kind: 'creatorRank' })
  const rank = origin + '/compass_api/shop/mall/market/common_rank?industry_id=16&category_id=1000000957,1000000961&rank_identity=video_author_rank_v2&content_type=2&account_type=0&page_no=1&page_size=20&date_type=21'
  assert.ok(matchSource(creator.sources, origin, rank, 'GET'))
  assert.equal(matchSource(creator.sources, origin, rank.replace('account_type=0', 'account_type=1'), 'GET'), undefined)
})

test('商品卡按真实 product_tab 和商品状态识别四种列表', () => {
  for (const [type, value] of Object.entries({ 全部: 0, 成交TOP20: 1, 流量高转化低: 3, 近7天上架: 4 })) {
    const { sources } = sectionPlan({ kind: 'cards', filters: { type, status: '在架' } })
    const address = origin + '/compass_api/shop/product_card/channel_product/channel_product_card_list?product_status=1&only_abnormal=false&product_tab=' + value
    assert.ok(matchSource(sources, origin, address, 'GET'))
    assert.equal(matchSource(sources, origin, address.replace('product_status=1', 'product_status=0'), 'GET'), undefined)
  }
})

test('图文直接成交榜的广告和价格带都需匹配，不限价格时拒绝旧价格带', () => {
  const type = '图文直接成交榜'
  const get = filters => sectionPlan({ kind: 'videoRank', filters: { type, ...filters } }).sources
  const url = origin + '/compass_api/shop/video/artc_video/rank?industry_id=16&category_id=1000000957,1000000961&rank_type=1&cart_type=1&account_type=1'
  assert.ok(matchSource(get({}), origin, url + '&ad_type=-1', 'GET'))
  assert.equal(matchSource(get({}), origin, url + '&ad_type=-1&price_band_id=0-30', 'GET'), undefined)
  for (const [ad, code] of [['广告图文', '1'], ['非广告图文', '0']]) {
    const sources = get({ ad, price: '30-69' })
    const correct = url + '&ad_type=' + code + '&price_band_id=30-69'
    assert.ok(matchSource(sources, origin, correct, 'GET'))
    for (const invalid of [correct.replace('30-69', '0-30'), url + '&ad_type=-1&price_band_id=30-69', url]) {
      assert.equal(matchSource(sources, origin, invalid, 'GET'), undefined)
    }
  }
})

test('商品卡和商品列表分别校验搜索参数，阻止旧关键词、漏传和重复传参', () => {
  for (const [kind, key, params] of [
    ['cards', 'search_word', 'product_status=0&only_abnormal=false&product_tab=0'],
    ['goods', 'key_word', 'product_tab=0&sale_type=1&terminal_type=0&content_type=1&only_abnormal=false&only_drop_gmv=false&only_drop_product_show=false'],
  ]) {
    const keyword = '短靴 36'
    const sources = sectionPlan({ kind, filters: { keyword } }).sources
    const base = origin + sources[0].path + '?' + params
    const url = base + '&' + new URLSearchParams({ [key]: keyword })
    assert.ok(matchSource(sources, origin, url, 'GET'))
    for (const wrong of [base, base + '&' + key + '=鞋', url + '&' + key + '=']) {
      assert.equal(matchSource(sources, origin, wrong, 'GET'), undefined)
    }
    assert.equal(matchSource(sectionPlan({ kind }).sources, origin, url, 'GET'), undefined)
  }
})

test('商品列表只接收实际选中的售卖类型、终端、载体和异常问题', () => {
  const matches = (filters, params) => {
    const { sources } = sectionPlan({ kind: 'goods', filters })
    return !!matchSource(sources, origin, origin + '/compass_api/shop/product/product/product_list?' + params, 'GET')
  }
  const own = { scope: '自营', carrier: '图文' }
  const url = 'product_tab=0&sale_type=2&content_type=5&terminal_type=0&only_abnormal=false'
  assert.ok(matches(own, url))
  assert.ok(matches(own, url + '&only_drop_gmv=false&only_drop_product_show=false'))
  assert.ok(!matches(own, url + '&only_drop_gmv=true'))
  assert.ok(!matches(own, url + '&only_drop_product_show=true'))
  assert.ok(!matches(own, url + '&only_drop_product_show=false&only_drop_product_show=true'))
  assert.ok(!matches(own, url.replace('sale_type=2', 'sale_type=1')))
  assert.ok(!matches(own, url.replace('content_type=5', 'content_type=1')))
  const condition = { terminal: '豆包', problem: '仅看流量异常下降的商品' }
  const limited = 'product_tab=0&sale_type=1&terminal_type=5&content_type=1&only_abnormal=false&only_drop_gmv=false&only_drop_product_show=true'
  assert.ok(matches(condition, limited))
  assert.ok(!matches(condition, limited.replace('terminal_type=5', 'terminal_type=0')))
  assert.ok(!matches(condition, limited.replace('show=true', 'show=false')))
})

test('商品实时列表按实际榜型和搜索词匹配，不复用历史接口', () => {
  for (const [type, code] of Object.entries({ 全部: 'shop_all_product', 全店成交TOP20: 'shop_top_product',
    商品卡成交TOP20: 'card_top_product', 近7天上架: 'shop_new_product', 投放商品: 'ad_costed_product' })) {
    const { sources } = sectionPlan({ kind: 'goods', period: '实时', filters: { type, keyword: '短靴' } })
    const url = origin + '/compass_api/shop/common/homepage/product_list?date_type=1&query_condition=短靴&product_rank_type=' + code
    assert.ok(matchSource(sources, origin, url, 'GET'))
    for (const invalid of [url.replace('短靴', '靴子'), url.replace(code, 'other'), url.replace('common/homepage', 'product/product')]) {
      assert.equal(matchSource(sources, origin, invalid, 'GET'), undefined)
    }
  }
})

test('商品榜按品牌和搜索榜载体匹配，图文使用榜单的 4，拒绝默认条件', () => {
  for (const [brand, brand_type] of [['不限', '-1'], ['知名品牌', '1'], ['非知名品牌', '0']]) {
    for (const [content, carrier] of ['不限', '直播', '短视频', '商品卡', '图文'].entries()) {
      const [source] = sectionPlan({ kind: 'goodsRank', filters: { type: '搜索榜', brand, carrier } }).sources
      const params = { industry_id: '16', category_id: '1000000957,1000000961', price_bin: '不限', brand_type, content_type: String(content) }
      const match = extra => matchSource([source], origin, origin + source.path + '?' + new URLSearchParams({ ...params, ...extra }), 'GET')
      assert.ok(match({}))
      assert.equal(match({ brand_type: '2' }), undefined)
      assert.equal(match({ content_type: '5' }), undefined)
      if (content) assert.equal(match({ content_type: '0' }), undefined)
    }
    for (const type of ['总榜', '直播榜', '商品卡榜', '达人带货榜', '短视频榜', '实时爆品挖掘榜']) {
      const [source] = sectionPlan({ kind: 'goodsRank', filters: { type, brand } }).sources
      assert.equal(source.fixed.brand_type, brand_type)
      assert.equal(source.fixed.content_type, undefined)
    }
  }
})

test('主播日历和统计按本店商品或不限区分，请求主播名册时不附加范围', () => {
  for (const range of ['本店商品', '不限']) {
    for (const source of sectionPlan({ kind: 'host', filters: { range } }).sources) {
      const base = origin + source.path
      if (source.title === '主播列表') assert.ok(matchSource([source], origin, base, 'GET'))
      else {
        const match = mode => matchSource([source], origin, base + '?data_range=' + mode, 'GET')
        assert.ok(match(range === '本店商品' ? '0' : '1'))
        assert.equal(match(range === '本店商品' ? '1' : '0'), undefined)
      }
    }
  }
})

test('直播间与概览使用各自的账号类型枚举，复盘区分本店和不限', () => {
  const match = (s, params) => matchSource([s], origin, origin + s.path + '?' + params, 'GET')
  for (const [account, list, core] of [['全部账号（自营和合作）', '-1', '0'], ['自营账号', '0', '1'], ['合作账号', '1', '2']]) {
    const [rooms, summary] = sectionPlan({ kind: 'live', filters: { account } }).sources
    assert.ok(match(rooms, 'a_type=' + list))
    assert.ok(match(summary, 'account_type=' + core))
    assert.equal(match(rooms, 'a_type=' + core), undefined)
    assert.equal(match(summary, 'account_type=' + list), undefined)
    assert.equal(match(rooms, 'a_type=' + list + '&author_id=123'), undefined)
  }
  for (const s of sectionPlan({ kind: 'review', filters: { range: '不限' } }).sources) {
    assert.ok(match(s, 'data_range=1&author_id=123'))
    assert.equal(match(s, 'data_range=0&author_id=123'), undefined)
  }
})

test('有日期的主表缺少时间参数时拒绝归档，不能用采集日冒充统计日期', () => {
  for (const input of [{ kind: 'goods' }, { kind: 'cards' }, { kind: 'review' }, { kind: 'live' },
    { kind: 'videoRank', filters: { type: '看后搜图文榜' } }]) {
    const plan = sectionPlan({ ...input, period: '近7天' })
    const capture = sectionCapture(new EventEmitter(), plan, origin)
    for (const source of plan.sources.filter(s => s.required)) {
      capture.events.push({ source, q: { ...source.fixed, author_id: '1' }, body: { data: [] } })
    }
    assert.throws(() => capture.chosen(), /sectionMissing/)
  }
  assert.equal(sourcePeriod({ begin_date: 'invalid', end_date: 'invalid' }, { period: '近7天' }), null)
})

test('默认直播复盘按目标日期最后一次账号概览锁定编号，剔除其他账号分区', () => {
  const plan = sectionPlan({ kind: 'review', period: '自然周' })
  const capture = sectionCapture(new EventEmitter(), plan, origin)
  const q = { begin_date: '2026-01-05', end_date: '2026-01-11', date_type: '3', data_range: '0' }
  for (const [index, id] of [[0, '44'], [1, '42'], [0, '42'], [1, '44'], [2, '44']]) {
    capture.events.push({ source: plan.sources[index], order: capture.events.length, q: { ...q, author_id: id },
      body: { data: [{ id }] } })
  }
  assert.deepEqual(capture.chosen().queue.map(v => v.body.data[0].id), ['42', '42'])
})

test('账号候选未返回完整列表时不能仅凭第一页判定唯一昵称', async () => {
  for (const kind of ['review', 'live']) {
    const plan = sectionPlan({ kind, filters: { author: '模拟店' } })
    const bus = new EventEmitter()
    const capture = sectionCapture(bus, plan, origin, async () => {})
    const params = new URLSearchParams(plan.authorList.fixed)
    const req = { method: () => 'GET', url: () => origin + plan.authorList.path + '?' + params }
    const author = { author_id: '42', nick_name: '模拟店', author_name: '模拟店' }
    const page_result = { page_no: 1, page_size: 1, total: 2 }
    const body = kind === 'review' ? { st: 0, page_result, data: { author_list: [author] } } :
      { st: 0, data: { module_data: { author_data: { compass_general_table_value: { page_result,
        data: [{ cell_info: { author_info: { author } } }] } } } } }
    bus.emit('request', req)
    bus.emit('response', { request: () => req, ok: () => true, text: async () => JSON.stringify(body) })
    await assert.rejects(capture.confirmAuthor(), /sectionAuthor/)
    capture.stop()
  }
})

test('成交明细只接收选中构成顺序、载体与账号的请求，不保存切换中的旧值', () => {
  const plan = sectionPlan({ kind: 'trade', filters: { carrier: '图文', scope: '自营' } })
  const detail = plan.sources.find(s => s.title === '载体与账号明细')
  const expected = origin + detail.path + '?view_dim_order=1&operate_type=1&content_type=5'
  assert.ok(matchSource(plan.sources, origin, expected, 'GET'))
  for (const wrong of [expected.replace('order=1', 'order=2'), expected.replace('type=1', 'type=0'),
    expected.replace('type=5', 'type=1')]) assert.equal(matchSource(plan.sources, origin, wrong, 'GET'), undefined)
  const other = sectionPlan({ kind: 'trade', filters: { view: '按直播/短视频/商品卡等' } })
  const combined = origin + detail.path + '?view_dim_order=2&operate_type=2&content_type=0'
  assert.ok(matchSource(other.sources, origin, combined, 'GET'))
  assert.equal(matchSource(other.sources, origin, combined.replace('content_type=0', 'content_type=1'), 'GET'), undefined)
})

test('退款分区分别核对时间、售卖类型、载体、趋势和阶段，排除已隐藏的支付口径数据', () => {
  const filters = { time: '按退款时间口径', scope: '自营', carrier: '图文', stage: '已收货退款', trend: '退款订单数' }
  const plan = sectionPlan({ kind: 'refund', filters })
  const match = (title, q) => {
    const source = plan.sources.find(s => s.title === title)
    return matchSource(plan.sources, origin, origin + source.path + '?' + new URLSearchParams(q), 'GET')
  }
  const head = { refund_time_type: '1', sale_type: '1', content_type: '5', refund_stage_type: '-1' }
  const overview = { ...head, trend_index_name: 'refund_cnt' }
  assert.equal(sectionPlan({ kind: 'refund', filters: { trend: '退款率' } }).sources[0].fixed.trend_index_name, 'refund_ratio')
  assert.ok(match('退款概览', overview))
  for (const patch of [{ refund_time_type: '0' }, { sale_type: '0' }, { content_type: '0' }, { trend_index_name: 'refund_amt' }]) {
    assert.equal(match('退款概览', { ...overview, ...patch }), undefined)
  }
  assert.ok(match('退款分布', head))
  for (const title of ['退款商品', '退款原因']) {
    assert.ok(match(title, { ...head, refund_stage_type: '3' }))
    assert.equal(match(title, head), undefined)
  }
  assert.ok(match('退款账号与直播间', { ...head, dimension: '1', sale_type: '0', content_type: '1', refund_stage_type: '3' }))
  assert.ok(match('退款账号与直播间', head))
  assert.equal(match('退款账号与直播间', { ...head, sale_type: '0' }), undefined)
  assert.equal(match('退款账号与直播间', { ...head, dimension: '1' }), undefined)
  for (const title of ['退款去向', '去向明细', '退款后搜索词', '同行与退后购买']) {
    assert.equal(match(title, { refund_time_type: '0', refund_stage_type: '-1', price_bin: '不限' }), undefined)
  }
  for (const [index, stage] of ['全部退款阶段', '发货前退款', '未收货退款', '已收货退款', '已收货退货退款'].entries()) {
    const { sources } = sectionPlan({ kind: 'refund', filters: { stage, trend: '退款订单数' } })
    assert.equal(sources.find(s => s.title === '退款商品').fixed.refund_stage_type, index ? String(index) : '-1')
    assert.equal(sources[0].fixed.trend_index_name, 'refund_cnt')
  }
})

test('收支分析按账号、载体、投放时段及结算口径核对，广告模块另按账号与投放视角核对', () => {
  const filters = { scope: '合作', carrier: '图文', ad: '非投放时段', time: '退款时间', view: '看店铺绑定', type: '效果榜' }
  const plan = sectionPlan({ kind: 'settlement', filters })
  const match = (source, params) => matchSource(plan.sources, origin, origin + source.path + '?' + new URLSearchParams(params), 'GET')
  for (const source of plan.sources) {
    if (source.path.includes('/ad_analysis/')) {
      const expected = { operate_type: '2', ad_view: '1', ...source.title === '投放榜单'
        ? { industry_id: '16', category_id: '1000000957,1000000961', rank_type: '0' } : {} }
      assert.ok(match(source, expected))
      assert.equal(match(source, { ...expected, ad_view: '2' }), undefined)
      assert.equal(match(source, { ...expected, operate_type: '0' }), undefined)
    } else {
      const expected = { operate_type: '2', content_type: '5', traffic_channel: '4',
        ...source.title === '数据概览' ? {} : { refund_type: '2' } }
      assert.ok(match(source, expected))
      for (const patch of [{ operate_type: '0' }, { content_type: '0' }, { traffic_channel: '1' }]) {
        assert.equal(match(source, { ...expected, ...patch }), undefined)
      }
      if (expected.refund_type) assert.equal(match(source, { ...expected, refund_type: '1' }), undefined)
    }
  }
})

test('退款阶段、投放视角或榜单切换时，只有概览返回不能当作筛选已生效', () => {
  for (const input of [{ kind: 'refund', filters: { stage: '未收货退款' } },
    { kind: 'settlement', filters: { view: '看店铺绑定' } }, { kind: 'settlement', filters: { type: '效果榜' } }]) {
    const plan = sectionPlan({ ...input, period: '自然周' })
    const capture = sectionCapture(new EventEmitter(), plan, origin)
    const source = plan.sources[0]
    const q = { ...source.fixed, begin_date: '2026-01-05', end_date: '2026-01-11', date_type: '3' }
    capture.events.push({ source, q, body: { data: [] } })
    assert.throws(() => capture.chosen(), /sectionMissing/)
  }
})

test('视频明细校验挂车和投放类型，避免取到切换前的默认列表', () => {
  for (const kind of ['selfVideo', 'video']) {
    const { sources } = sectionPlan({ kind, filters: { cart: '非挂车', ad: '投放' } })
    const video = sources.find(s => s.title === '视频明细')
    const url = origin + video.path + '?account_type=1&cart_type=0&ad_type=1'
    assert.ok(matchSource(sources, origin, url, 'GET'))
    for (const key of ['cart_type=0', 'ad_type=1', 'account_type=1']) {
      assert.equal(matchSource(sources, origin, url.replace(key, key.slice(0,-1) + '2'), 'GET'), undefined)
    }
  }
})

test('按请求中的真实日期归档，拒绝错位周期和错误范围', () => {
  const now = Date.parse('2026-12-13T03:00:00+08:00')
  const q = { date_type: '21', begin_date: '2026/12/05 00:00:00', end_date: '2026/12/11 00:00:00' }
  const plan = sectionPlan({ kind: 'trade', period: '近7天' })
  assert.deepEqual(sourcePeriod(q, plan, now), { from: '2026-12-05', to: '2026-12-11' })
  assert.equal(sourcePeriod({ ...q, date_type: '20' }, plan, now), null)
  assert.equal(sourcePeriod({ ...q, begin_date: '2026/12/04 00:00:00' }, plan, now), null)
  assert.equal(sourcePeriod(q, plan, now + 86400000 * 45), null)
})

test('指定自然周时精确核对首尾，活动日期要求正确的活动 ID，直播自定义兼容 24 编码', () => {
  const q = { date_type: '3', begin_date: '2026/11/30 00:00:00', end_date: '2026/12/06 00:00:00' }
  const range = { from: '2026-11-30', to: '2026-12-06' }
  assert.deepEqual(sourcePeriod(q, { period: '自然周', ...range }), range)
  assert.equal(sourcePeriod(q, { period: '自然周', from: '2026-11-23', to: '2026-11-29' }), null)
  assert.deepEqual(sourcePeriod({ ...q, date_type: '24' }, { period: '自定义', kind: 'live', ...range }), range)
  assert.equal(sourcePeriod({ ...q, date_type: '24' }, { period: '自定义', kind: 'trade', ...range }), null)
  const event = { period: '大促', campaignId: '123' }
  assert.deepEqual(sourcePeriod({ ...q, date_type: '100', activity_id: '123' }, event), range)
  assert.equal(sourcePeriod({ ...q, date_type: '100', activity_id: '124' }, event), null)
  assert.equal(sourcePeriod({ ...q, date_type: '100' }, event), null)
})

test('区分指标已全选、缺少可选项和分组嵌套，排除禁用的未选项', () => {
  const group = { index_group_list: [{ index_group_list: [{ index_list: [
    { index_code: 'pay_amt', index_name: '用户支付金额' }, { index_code: 'pay_cnt', index_name: '成交订单数' },
    { index_code: 'private', index_name: '不可用', disabled: true },
  ] }] }] }
  const plan = configuredMetrics(group, 'pay_amt')
  assert.equal(plan.changed, true)
  assert.deepEqual(plan.keys, ['pay_amt', 'pay_cnt'])
  assert.equal(configuredMetrics(group, 'pay_amt,pay_cnt').changed, false)
  assert.deepEqual(configuredMetrics({ metric_group_list: [{ metric_list: [{ metric_code: 'cost', metric_name: '消耗' }] }] }, 'cost').labels, { cost: '消耗' })
})

test('分页支持嵌套表格和独立列表，防止页码错乱、数量缺口', () => {
  const page_result = { page_no: 1, page_size: 2, total: 3 }
  const body = { data: { module_data: { result: { compass_general_table_value: { page_result, data: [{}, {}] } } } } }
  assert.deepEqual(pageInfo(body, 1), { total: 3, size: 2, pages: 2 })
  assert.throws(() => pageInfo(body, 2))
  assert.throws(() => pageInfo({ data: [{}], page_result }, 1))
  assert.deepEqual(pageInfo({ data: { card_list: [{}], page_result: { ...page_result, page_no: 2 } } }, 2),
    { total: 3, size: 2, pages: 2 })
})

test('载体与账号每一页附带的 overall 仅保留一次，不能误删普通账号', () => {
  const row = author_id => ({ cell_info: { entity_info: { author: { author_id } } } })
  const table = { data: [row('overall'), row('1'), row('2')] }
  const data = { module_data: { detail: { compass_general_table_value: table } } }
  const info = { size: 2, total: 3, pages: 2 }
  assert.deepEqual(splitOverall(data, 1, info), row('overall'))
  assert.deepEqual(table.data, [row('1'), row('2')])
  table.data = [row('overall'), row('3')]
  assert.equal(splitOverall(data, 2, info), undefined)
  assert.deepEqual(table.data, [row('3')])
  table.data = [row('1'), row('2'), row('3')]
  assert.throws(() => splitOverall(data, 1, info))
})

test('视频榜每页的本店定位行不计入名次，清理后仍需保证连续', () => {
  const row = n => ({ cell_info: { is_my_rank: { index_values: { value: { value: n ? 0 : 1 } } },
    rank: { index_values: { value: { value: n } } } } })
  const table = { data: [row(0), row(3), row(4)] }
  const data = { module_data: { video_bring_goods_rank: { compass_general_table_value: table } } }
  const page = { size: 2, total: 4 }
  assert.equal(reconcileRanking(data, 2, page).length, 1)
  assert.deepEqual(table.data, [row(3), row(4)])
  table.data = [row(0), row(3), row(3)]
  assert.throws(() => reconcileRanking(data, 2, page))
  const talent = [{ row: { rank_info: { rank_info: { rank_no: 9 } } } }]
  assert.throws(() => reconcileRanking(talent, 1, { size: 20, total: 1 }))
})

test('榜单或载体明细含汇总行时，即便首屏长度等于总数也必须取尾页', () => {
  const data = [{}, {}, {}]
  const page_result = { page_no: 1, page_size: 2, total: 3 }
  assert.equal(pageInfo({ data, page_result }, 1, undefined, { rank: true }).pages, 2)
  assert.equal(pageInfo({ data, page_result }, 1, undefined, { overall: true }).pages, 2)
  assert.equal(pageInfo({ data, page_result }, 1).pages, 1)
})

test('退款同行和商品榜的价格带、视频榜的挂车条件不能混入默认请求', () => {
  for (const kind of ['refund', 'goodsRank']) {
    const plan = sectionPlan({ kind, filters: { price: '69-100' } })
    const source = plan.sources.find(s => s.title === '同行与退后购买' || s.rank)
    const url = origin + source.path + '?' + new URLSearchParams({ ...source.fixed, rank_type: '2', price_bin: '69-100' })
    assert.ok(matchSource(plan.sources, origin, url, 'GET'))
    assert.equal(matchSource(plan.sources, origin, url.replace('69-100', '不限'), 'GET'), undefined)
  }
  const plan = sectionPlan({ kind: 'videoRank', filters: { type: '引流直播间图文榜', cart: '挂车' } })
  const source = plan.sources[0]
  const url = origin + source.path + '?' + new URLSearchParams({ ...source.fixed, cart_type: '1' })
  assert.ok(matchSource(plan.sources, origin, url, 'GET'))
  assert.equal(matchSource(plan.sources, origin, url.replace('cart_type=1', 'cart_type=-1'), 'GET'), undefined)
})
