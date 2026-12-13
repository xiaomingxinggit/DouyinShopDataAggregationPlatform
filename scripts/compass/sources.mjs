import { validateSection } from './sections.mjs'

// 路由、允许采集的接口及必要参数来自页面的实际请求。配置、身份、推广和写入接口不作为报表来源。
const routes = {
  income: '', trade: 'business-part', refund: 'refund-analysis', settlement: 'settlement-analysis',
  live: 'live-overview', review: 'live-review', host: 'host-analysis',
  video: 'video/overview', selfVideo: 'video/self', videoRank: 'chance/video-rank', creatorRank: 'chance/video-talent-rank',
  cards: 'merchandise-traffic', cardTraffic: 'traffic-analysis', shopCompare: 'race-contrast', itemCompare: 'product-contrast',
  goods: 'commodity/product-list', goodsTraffic: 'commodity/traffic-analysis', chance: 'chance/product-chance', goodsRank: 'chance/product-rank',
}

export const sectionPaths = Object.values(routes).map(path => path ? '/shop/' + path : '/shop')
const category = { industry_id: '16', category_id: '1000000957,1000000961' }

function source(path, title, options) {
  return { path: path.startsWith('/') ? path : '/compass_api/shop/' + path, title, method: 'GET', ...options }
}
const group = root => (path, title, options) => source(root + '/' + path, title, options)
const trade = group('common/trade')
const refund = group('trade/refund_analyse_v2')
const composition = group('mall/transaction_analysis')
const ad = group('common/trade/income_expense/ad_analysis')
const live = group('live/live_overview')
const liveAccount = value => indexOf(value, ['全部账号（自营和合作）', '自营账号', '合作账号'])
const review = group('/compass_api/content_live/shop/live_review')
const host = group('/compass_api/content_live/shop/streamer')
const video = group('video/overview')
const videoAccount = group('video/account_analysis')
const watch = group('mall/dd_search/after_watch')
const quadrant = group('/business_api/shop/video_analysis_collaborate')
const card = group('product_card/shelves_analysis')
const loss = group('mall/shelves_analysis')
const crowd = group('portrait/product_card_analysis')
const store = group('mall/competitor_analysis')
const competitive = group('product_card/competitive_product_analysis')
const flow = group('product/product_flow_analysis')
const chance = group('product/product_chance_market')
const season = group('/api/commop/business_chance_center/seasonal_calendar')

const metric = (config, options) => ({ config, ...options })
const required = { required: true }
const indexOf = (label, options) => String(options.indexOf(label))
const splitBy = (...keys) => ({ split: keys })

function videoBoard(f) {
  let { type } = f
  const opts = { ...required, rank: true }
  const account = { account_type: '1' }
  const ecom = f.ecom && f.ecom !== '全部' ? { is_ecom: f.ecom === '电商' ? '1' : '0' } : {}
  if (type === '看后搜视频榜') return source('mall/video_rank/after_watch', type,
    { ...opts, config: 'after_search_video_rank', fixed: ecom, platformScope: true,
      absent: f.ecom === '全部' ? ['is_ecom'] : [] })
  if (type.includes('图文')) {
    const rank_type = indexOf(type, ['', '图文直接成交榜', '引流直播间图文榜', '看后搜图文榜'])
    const cart_type = f.cart === '全部' ? '-1' : f.cart === '非挂车' ? '0' : '1'
    const fixed = { ...category, ...account, rank_type, cart_type }
    if (type === '图文直接成交榜') {
      fixed.ad_type = { 全部: '-1', 广告图文: '1', 非广告图文: '0' }[f.ad]
      fixed.price_band_id = f.price === '不限' ? '' : f.price
    }
    return source('video/artc_video/rank', type, { ...opts, fixed, graphic: true })
  }
  const ranking_type = indexOf(type, ['', '视频销量榜', '引流直播榜', '热门视频榜'])
  return source('video/video_rank/bring_good_flow_hot_v2', type, { ...opts,
    fixed: { ...category, ranking_type, ...type === '热门视频榜' ? {} : account, ...ecom } })
}

function creatorBoard({ type }) {
  if (type === '带货总榜' || type === '成长榜') return source('mall/market/author_rank', type, {
    ...required, rank: true, fixed: { ...category, trade_grow_shop_rank_type: type === '成长榜' ? '3' : '0', operate_type: '0' },
  })
  const video = type === '短视频带货榜'
  return source('mall/market/common_rank', type, { ...required, rank: true, fixed: { ...category,
    account_type: '0', rank_identity: video ? 'video_author_rank_v2' : 'live_author_rank_v2', content_type: video ? '2' : '1' } })
}

function goodsBoard({ type, price, brand, carrier }) {
  const paths = {
    总榜: 'product/product_rank/market_hot_sale', 搜索榜: 'mall/product_rank/search',
    直播榜: 'product/product_rank/live_product', 商品卡榜: 'mall/product_rank/product_card_hot_v2',
    达人带货榜: 'product/product_rank/author_bring_good', 短视频榜: 'product/product_rank/video_bring_good',
    实时爆品挖掘榜: 'product/product_rank/realtime_hot_dig',
  }
  const opt = { ...required, rank: true }
  const band = price ? { price_bin: price } : {}
  if (!Object.hasOwn(paths, type)) return refund('rank_list', type,
    { ...opt, fixed: { rank_type: type === '退后购买榜' ? '3' : '2', ...band }, platformScope: true })
  const brand_type = { 不限: '-1', 知名品牌: '1', 非知名品牌: '0' }[brand]
  const content = type === '搜索榜' ? { content_type: indexOf(carrier, ['不限', '直播', '短视频', '商品卡', '图文']) } : {}
  return source(paths[type], type, { ...opt, fixed: { ...category, ...band, brand_type, ...content }, now: type === '实时爆品挖掘榜' })
}

function historicalProducts(f) {
  const all = f.scope === '全部' && f.carrier === '全部'
  return source('product/product/product_list', '商品列表', metric('shop_product_list#', {
    ...required, products: true,
    optionalFalse: all ? [] : ['only_drop_gmv', 'only_drop_product_show'],
    fixed: {
      key_word: f.keyword ?? '',
      sale_type: indexOf(f.scope, ['', '全部', '自营', '合作']),
      content_type: indexOf(f.carrier ?? '商品卡', ['', '全部', '直播', '短视频', '商品卡', '图文']),
      terminal_type: indexOf(f.terminal, ['全部', '抖音', '抖音极速版', '抖音商城APP', '红果短剧', '豆包', '其他']),
      only_abnormal: String(f.problem === '仅看不达标商品'),
      ...all ? {
        only_drop_gmv: String(f.problem === '仅看成交异常下降的商品'),
        only_drop_product_show: String(f.problem === '仅看流量异常下降的商品'),
      } : {},
      product_tab: indexOf(f.type, ['全部', '全店成交TOP20', '商品卡成交TOP20', '商品卡流量高转化低', '近7天上架', '关注商品', '', '投放商品']),
    },
  }))
}

function sourcesFor(kind, f, period) {
  const type = f.type
  const sale = indexOf(f.scope, [kind === 'settlement' ? '全部' : '全店', '自营', '合作'])
  const carrier = indexOf(f.carrier, ['不限', '直播', '短视频', '商品卡', '其他', '图文'])
  const channel = indexOf(f.ad, ['', '不限', '全域+乘方投放时段', '标准+品牌投放', '非投放时段'])
  const tradeFilter = { operate_type: sale, content_type: carrier, traffic_channel: channel }
  const byScope = f.view === '按自营/合作'
  switch (kind) {
    case 'income': {
      const fixed = f.scope === '全部类型' ? {} : { operate_type: sale }
      return [
        source('common/homepage/summary_core_index_v3', '收支概况', { ...required, fixed, ...splitBy('operate_type') }),
        source('common/homepage/core_trend_v3', '收支趋势', {
          fixed: { ...fixed, ignore_content: 'true' }, ...splitBy('operate_type', 'index_name'),
        }),
      ]
    }
    case 'trade': return [
      trade('core_index_v3', '成交概览', metric('trade_shop_trade_overview', { ...required, fixed: tradeFilter })),
      trade('core_trend_v3', '成交趋势', { fixed: tradeFilter, ...splitBy('trend_type', 'index_selected') }),
      trade('pie_chart_v3', '成交分布', { fixed: tradeFilter, ...splitBy('first_dim', 'second_dim') }),
      trade('content_account_analysis/index_card_v3', '载体与账号构成', {
        ...required, fixed: { view_dim_order: byScope ? '1' : '2' },
      }),
      trade('content_account_analysis/content_list_v3', '载体与账号明细', metric('trade_shop_transaction_analysis', {
        ...required, ...splitBy('view_content_type', 'content_type', 'operate_type'), overall: true,
        fixed: { view_dim_order: byScope ? '1' : '2',
          ...byScope || sale !== '0' ? { operate_type: sale } : {},
          ...!byScope || carrier !== '0' ? { content_type: carrier } : {} },
      })),
      trade('terminal_list_v2', '终端构成', metric('trade_shop_transaction_terminal', required)),
      composition('category_overview', '品类构成'), composition('product_overview', '商品构成'),
      composition('pricebin_overview', '价格带构成'), composition('portrait_overview', '人群构成'),
      composition('portrait_overview/trend', '首复购用户趋势'),
    ]
    case 'refund': {
      const time = { refund_time_type: f.time === '按支付时间口径' ? '0' : '1' }
      const trend_index_name = { 退款金额: 'refund_amt', 退款订单数: 'refund_cnt', 退款率: 'refund_ratio' }[f.trend]
      const stage = indexOf(f.stage, ['', '发货前退款', '未收货退款', '已收货退款', '已收货退货退款'])
      // 顶部概览不跟随下方三个明细的阶段选择。账号与直播间各自使用独立的载体范围。
      const head = { ...time, refund_stage_type: '-1', sale_type: sale, content_type: carrier }
      const detail = { ...head, refund_stage_type: stage }
      const byStage = { ...time, refund_stage_type: stage }
      const direction = { fixed: { ...time, refund_stage_type: '-1' } }
      return [
        refund('analyse_overview', '退款概览', { ...required, fixed: { ...head, trend_index_name } }),
        refund('real_time_overview', '实时退款', { independent: true }),
        refund('analyse', '退款分布', { fixed: head }), refund('compose_graphic', '退款构成', { fixed: time }),
        refund('carrier_index', '退款载体概览', { fixed: byStage }), refund('carrier_list', '退款载体明细', { fixed: head }),
        refund('product_rank_list', '退款商品', metric('GetTopRefundProductList',
          { fixed: detail, requiredForFilter: stage !== '-1' })),
        refund('reason_compose_list', '退款原因', metric('GetShopRefundReasonComposeList',
          { ...splitBy('search_reason_type'), fixed: detail })),
        refund('compose_list', '退款账号与直播间', metric('GetShopRefundComposeList', {
          ...splitBy('dimension'), fixed: head, byDimension: { ...byStage, sale_type: '0', content_type: '1' },
        })),
        refund('refund_direction/graphic', '退款去向', direction), refund('refund_direction/list', '去向明细', direction),
        refund('refund_direction/user_list', '退款后搜索词', direction),
        refund('rank_list', '同行与退后购买', { ...splitBy('rank_type'), fixed: { ...time, price_bin: f.price },
          requiredForFilter: f.price !== '不限' }),
      ]
    }
    case 'settlement': {
      const fixed = { ...tradeFilter, refund_type: f.time === '支付时间' ? '1' : '2' }
      const placement = { operate_type: sale, ad_view: f.view === '看店铺被投' ? '2' : '1' }
      return [
        trade('income_expense_index_v3', '收支分析', { ...required, fixed }),
        trade('income_expense/overview/index_card', '数据概览', { fixed: tradeFilter }),
        trade('income_expense_pie_chart_v3', '收支构成', { fixed }),
        trade('income_expense_trend_v3', '收支趋势', { fixed, ...splitBy('trend_type') }),
        ad('index_card', '投放分析', { fixed: placement, requiredForFilter: sale !== '0' || placement.ad_view !== '2' }),
        ad('item_list', '素材明细', metric('trade_income_expense_ad_analysis',
          { ...splitBy('content_type', 'material_type'), fixed: placement })),
        ad('item_rank', '投放榜单', { ...splitBy('content_type', 'material_type'), requiredForFilter: type === '效果榜',
          fixed: { ...category, ...placement, rank_type: type === '跑量榜' ? '1' : '0' } }),
      ]
    }
    case 'live': {
      const account_type = liveAccount(f.account)
      const author = f.author ? {} : { author_id: '' }
      const fixed = { account_type, ...author }
      return [
        live('live_room_detail_v2', '直播间列表', metric('live_overview_live_list',
          { ...required, fixed: { a_type: String(Number(account_type) - 1), ...author } })),
        ...period === '自定义' ? [] : [
          live('core_index', '直播数据概览', { ...required, fixed }),
          live('self_author_rank', '本店账号榜', { fixed }), live('peer_author_rank', '同行账号榜', { fixed }),
        ],
        ...f.author || account_type !== '0' ? [] : [
          live('last_live_room', '近一场直播', { independent: true, singlePage: true }),
          source('live/live_list/realtime', '实时直播间', { now: true }),
        ],
      ]
    }
    case 'review': return [
      review('account_overview', '账号概览', required), review('roi_info', '投放效率'),
      review('abnormal_overview', '异常波动'), review('formula_info', '直播指标拆解'),
      review('live_trend', '直播趋势', splitBy('index_code')), review('product_board_v2', '直播商品榜'),
      review('trend_analysis_table', '趋势分析明细', metric('inline')),
    ].map(s => ({ ...s, fixed: { data_range: f.range === '本店商品' ? '0' : '1' } }))
    case 'host': {
      const fixed = { data_range: f.range === '本店商品' ? '0' : '1' }
      return [
        host('live_calendar', '直播日历', { ...required, fixed }), host('unrecorded', '未记录场次', { fixed }),
        host('streamer_list', '主播列表'), host('compare_overview', '主播综合分析', { fixed }),
        source('live/host_analysis/calendar_room_list', '上播记录', { fixed }),
      ]
    }
    case 'video':
    case 'selfVideo': {
      const own = kind === 'selfVideo'
      const account = own ? videoAccount : video
      return [
        videoAccount('core_index', '核心数据', required), account('supply_data', '视频供给'),
        account('core_index_trend', '核心趋势', splitBy('index_selected')),
        account(own ? 'cart_distribution' : 'account_distribution', own ? '挂车构成' : '账号构成'),
        video('business_advices', '经营建议'), videoAccount('flow_source', '流量来源', metric('shop_video_flow_source')),
        own ? videoAccount('product_list', '带货商品', metric('self_employ_video_product_list'))
          : video('product_rank', '带货商品', metric('video_product_list')),
        video('video_list', '视频明细', metric('shop_video_ecom_list_self_employed', {
          ...required, fixed: { account_type: '1', cart_type: f.cart === '挂车' ? '1' : '0',
            ad_type: indexOf(f.ad, ['全部', '投放', '非投放']) },
        })),
        ...own ? [
          watch('benefit', '看后搜收益', { independent: true, topLevel: 'benefit' }),
          watch('video_cnt_v2', '看后搜视频数', { independent: true, topLevel: 'video_cnt' }),
          watch('shop_video_list', '自己发的看后搜视频', { independent: true }),
          watch('author_video_list', '非自己发的看后搜视频', { independent: true }),
          quadrant('detail_list', '象限明细', { fixed: { account_type: '1' } }),
          quadrant('quadrant_scatter', '视频象限图', { fixed: { account_type: '1' } }),
        ] : [
          video('author_rank', '达人列表'), video('top_videos', '同行参考', { fixed: {
            ranking_type: { 视频销量榜: '1', 引流直播榜: '2', 看后搜榜: '4' }[type],
          } }),
          source('mall/search_analysis/douyin_hotspot/rank_content_luopan', '抖音热点', { independent: true }),
        ],
      ]
    }
    case 'videoRank': return [videoBoard(f)]
    case 'creatorRank': return [creatorBoard(f)]
    case 'goodsRank': return [goodsBoard(f)]
    case 'cards': return [
      source('product_card/channel_product/channel_product_card_list', type, { ...required, products: true, config: 'shop_product_card_list_index',
        fixed: {
          search_word: f.keyword ?? '',
          product_tab: indexOf(type, ['全部', '成交TOP20', '', '流量高转化低', '近7天上架']),
          product_status: indexOf(f.status, ['全部', '在架', '已下架']), only_abnormal: String(f.problem !== '全部'),
        } }),
      ...f.keyword ? [] : [source('product_card/shop_diagnose/shop_negative_problem', '商品异常诊断', { independent: true })],
    ]
    case 'cardTraffic': return [
      ...f.view === '看人群' ? [] : [
        card('core_data', '流量核心数据', metric('shop_product_card_core_data', required)),
        card('core_data_trend', '流量变化趋势', splitBy('index_selected')),
        card('enter_source_v2', '流量来源', metric('shop_traffic_analysis_enter_source', splitBy('flow_split'))),
        loss('loss_direction', '流失去向'), loss('loss_direction_category', '流失类目'), loss('loss_direction_product', '流失商品'),
      ],
      ...f.view === '看流量' ? [] : [
        crowd('portrait_channel', '人群渠道'), crowd('portrait_basic_v2', '人群基础属性', required),
        crowd('portrait_order_v2', '购买偏好', required),
      ],
    ]
    case 'shopCompare': return [
      store('my_shop_data', '我的店铺', required), store('overview_comparison', '竞店对比'),
      store('overview_comparison_trend', '竞店趋势', splitBy('index')),
      store('channel_comparison', '渠道对比', splitBy('index')), store('channel_comparison_trend', '渠道趋势', splitBy('index', 'channel')),
      source('product_card/competitor_analysis/top_product_comparision', '热门商品对比', splitBy('index')),
      source('product_card/competitor_analysis/top_word_comparision', '热门词对比', splitBy('index')),
      crowd('store_crowd_compare', '竞店人群', splitBy('crowd_scope')),
    ]
    case 'itemCompare': return [
      competitive('competitive_product_list', '已选竞品', { independent: true }),
      competitive('overview_comparison', '竞品概览'), competitive('overview_trend_comparison', '趋势对比', splitBy('index')),
      competitive('channel_comparison', '渠道对比', splitBy('index')),
      competitive('channel_trend_comparison', '渠道趋势', splitBy('index', 'channel')),
      competitive('top_word_comparision', '热门词对比', splitBy('index')),
    ]
    case 'goods': return period === '实时' ? [
      source('common/homepage/product_list', '商品列表', { ...required, products: true, fixed: {
        product_rank_type: { 全部: 'shop_all_product', 全店成交TOP20: 'shop_top_product', 商品卡成交TOP20: 'card_top_product',
          近7天上架: 'shop_new_product', 投放商品: 'ad_costed_product' }[type],
        query_condition: f.keyword ?? '', date_type: '1',
      } }),
      source('common/homepage/product_content_list', '商品载体明细', { ...splitBy('product_id'), fixed: { date_type: '1' } }),
    ] : [
      historicalProducts(f),
      ...f.keyword ? [] : [source('product/category_overview/category_composition', '品类列表', splitBy('page_size'))],
    ]
    case 'goodsTraffic': return [
      flow('flow_overview_card', '流量概览', metric('product_flow_overview', required)),
      flow('flow_overview_trend', '流量趋势'), flow('flow_source_funnel', '来源漏斗'),
      flow('flow_source_detail_v2', '流量来源', metric('product_flow_source')),
      flow('flow_conversion_product_list_v2', '流量转化', metric('product_flow_conversion')),
      flow('flow_loss_card', '流失概览'), flow('flow_loss_category', '流失类目'), flow('flow_loss_product_list', '流失商品'),
    ]
    case 'chance': {
      const fixed = { first_cate_id: '1000000957' }
      const detail = { fixed: { industry_id: '16', first_category_id: '1000000957' }, ...splitBy('analysis_type', 'leaf_category_id') }
      const post = { method: 'POST', independent: true, ...splitBy('category_id', 'month') }
      return [
        ...['全部', '挖掘潜力类目'].includes(type) ? [
          chance('dig_cate_list', '潜力类目', { ...required, fixed, womenOnly: true }),
          chance('dig_cate_cards', '潜力类目概览', { fixed, womenOnly: true }),
        ] : [],
        ...['全部', '类目爆款分析'].includes(type) ? [
          chance('insight_analysis_drill_down', '爆款拆解', { ...detail, ...required }),
          chance('insight_property_list', '爆款属性', detail), chance('insight_sort_tab', '爆款排行', detail),
          chance('insight_analysis_detail', '爆款明细', detail),
        ] : [],
        ...['全部', '应季日历'].includes(type) ? [
          season('top_category', '女鞋应季类目', { ...post, ...required, womenOnly: true }),
          season('trade_trend', '应季趋势', post), season('hot_search_word', '应季热搜词', post),
          season('hot_sale_prod', '应季热卖商品', post),
        ] : [],
      ]
    }
  }
}

export function sectionPlan(input) {
  const query = validateSection(input)
  const path = routes[query.kind]
  const plan = { ...query, path: path ? '/shop/' + path : '/shop', sources: sourcesFor(query.kind, query.filters, query.period) }
  // 候选账号只用于解析本店当前可选的编号，不能作为报表分区。
  if (query.filters.author) {
    plan.authorList = query.kind === 'live' ? live('author_list_v2', '直播账号', {
      fixed: { account_type: liveAccount(query.filters.account), keyword: query.filters.author },
    }) : source('live/live_review/account_list', '复盘账号')
  }
  return plan
}

// 以下函数同时运行在 Playwright 的临时会话中，保持无外部依赖。
export function productId(row) {
  const cell = row?.cell_info
  const product = cell?.product_info ?? cell?.product
  const detail = product?.product_info_children?.children?.[0]?.cell_info
  const id = product?.product_id_value?.value?.value_str ?? detail?.id?.id_value?.value?.value_str ?? row?.product_id
  if ((typeof id === 'string' || Number.isSafeInteger(id)) && /^\d+$/.test(id)) return String(id)
}

export function businessResponse(body, source) {
  if ((body?.st ?? body?.code) !== 0) throw new Error('sectionResponse')
  if (body.data != null && typeof body.data === 'object') return body
  if (body.data == null && source) {
    if (body.page_result?.total === 0) return { ...body, data: [] }
    if (source.topLevel === 'video_cnt' && body.video_cnt && typeof body.video_cnt === 'object') {
      return { ...body, data: body.video_cnt }
    }
    if (source.topLevel === 'benefit') {
      const data = Object.fromEntries(Object.entries(body).filter(([key]) =>
        !['msg', 'st', 'code', 'data', 'extra', 'attributes'].includes(key)))
      return { ...body, data }
    }
  }
  throw new Error('sectionResponse')
}

export function matchSource(sources, origin, address, method) {
  const url = new URL(address)
  if (url.origin !== origin || url.username || url.password) return
  const q = url.searchParams
  const source = sources.find(s => s.method === method && url.pathname === s.path)
  if (!source || q.has('page_no') && q.get('page_no') !== '1') return
  if (source.absent?.some(key => q.has(key))) return
  if (source.optionalFalse?.some(key => q.has(key) && (q.getAll(key).length !== 1 || q.get(key) !== 'false'))) return
  for (const key of ['date_type', 'begin_date', 'end_date', 'start_ts', 'end_ts', 'activity_id',
    'page_no', 'page_size', 'index_selected', 'product_id', 'author_id']) {
    if (q.getAll(key).length > 1) return
  }
  const dimension = source.byDimension && q.has('dimension')
  if (dimension && (q.getAll('dimension').length !== 1 || !['0', '1'].includes(q.get('dimension')))) return
  for (const [key, value] of Object.entries(dimension ? source.byDimension : source.fixed ?? {})) {
    // 不限条件有时不出现在地址中，有时为一个空参数。两者都不允许带上旧值。
    if (value === '' && !q.has(key)) continue
    if (q.getAll(key).length !== 1 || q.get(key) !== value) return
  }
  return source
}

export function sourcePeriod(q, plan, now = Date.now()) {
  const day = ts => new Date(ts + 8 * 3600000).toISOString().slice(0, 10)
  const parse = value => {
    if (/^\d{10}$/.test(value)) return day(Number(value) * 1000)
    const text = String(value ?? '').slice(0, 10).replaceAll('/', '-')
    return /^\d{4}-\d\d-\d\d$/.test(text) && Number.isFinite(Date.parse(text)) &&
      new Date(text).toISOString().slice(0, 10) === text ? text : undefined
  }
  const from = parse(q.begin_date ?? q.start_ts)
  const to = parse(q.end_date ?? q.end_ts)
  if (![q.begin_date, q.end_date, q.start_ts, q.end_ts, q.date_type].some(v => v !== undefined)) return undefined
  if (!from || !to || from > to) return null
  const span = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
  const type = { 实时: 1, 近1天: 20, 近7天: 21, 近30天: 23, 自然日: 2, 自然周: 3, 自然月: 4, 大促: 100, 自定义: 999 }[plan.period]
  const customLive = type === 999 && plan.kind === 'live' && q.date_type === '24'
  if (type && q.date_type && Number(q.date_type) !== type && !customLive) return null
  if (type === 100 && (!/^\d+$/.test(q.activity_id) || plan.campaignId && q.activity_id !== plan.campaignId)) return null
  if (type === 999) return from === plan.from && to === plan.to ? { from, to } : null
  if (type === 1 && (to !== day(now) || span !== 1)) return null
  if ([20, 21, 23].includes(type)) {
    if (span !== ({ 20: 1, 21: 7, 23: 30 })[type] ||
        to < day(now - 3 * 86400000) || to >= day(now)) return null
  }
  if (type === 2 && span !== 1 || type === 3 && (span !== 7 || new Date(from).getUTCDay() !== 1) ||
      type === 4 && (!from.endsWith('-01') || from.slice(0, 7) !== to.slice(0, 7) ||
        new Date(Date.parse(to) + 86400000).getUTCDate() !== 1)) return null
  if ([2, 3, 4].includes(type) && plan.from && (plan.from !== from || plan.to !== to)) return null
  return { from, to }
}

export function configuredMetrics(config, selected) {
  const keys = selected ? selected.split(',').filter(Boolean) : []
  const labels = {}
  const seen = new Set(keys)
  function walk(groups) {
    for (const g of groups ?? []) {
      for (const item of g.index_list ?? g.metric_list ?? g.list ?? []) {
        const id = item.index_code ?? item.metric_code ?? item.index_name
        const title = item.metric_name ?? item.index_display ?? item.index_name
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,100}$/.test(id ?? '') || id === 'constructor') continue
        if (!seen.has(id) && (item.disabled || item.is_disabled || item.selectable === false)) continue
        if (typeof title === 'string' && title.length < 100) labels[id] = title
        seen.add(id)
      }
      walk(g.index_group_list ?? g.metric_group_list)
    }
  }
  walk(config?.index_group_list ?? config?.metric_group_list ?? config?.index_groups)
  if (seen.size > 250) throw new Error('sectionConfig')
  return { keys: [...seen], changed: keys.length < seen.size, labels }
}

// 罗盘有外层分页、业务表分页、模块内分页。部分榜单带有一行「我的排名」或汇总行。
export function pageInfo(body, pageNo, postPage, source) {
  const tables = Object.values(body?.data?.module_data ?? {}).flatMap(v => Object.values(v ?? {}))
  const table = tables.find(t => t?.page_result) ?? body?.data
  let page = body?.page_result ?? table?.page_result
  if (!page && postPage && Number.isSafeInteger(body?.total)) {
    page = { page_no: postPage.current, page_size: postPage.page_size, total: body.total }
  }
  if (!page) return
  const { page_no: no, page_size: size, total } = page
  const rows = Array.isArray(table) ? table : table?.data ?? table?.card_list ?? table?.data_result ??
    table?.room_list ?? table?.info_list
  if (!total && (!no || !size)) {
    if (source?.products && (total !== 0 || !Array.isArray(rows) || rows.length)) throw new Error('sectionPage')
    return
  }
  if (!Number.isSafeInteger(total) || total < 0 || no !== pageNo || !Number.isSafeInteger(size) || size <= 0 ||
      size > 5000 || (total && (pageNo - 1) * size >= total)) throw new Error('sectionPage')
  const count = Array.isArray(rows) ? rows.length : undefined
  if (count != null && count < Math.min(size, total - (pageNo - 1) * size)) throw new Error('sectionPage')
  const complete = pageNo === 1 && count === total && !source?.rank && !source?.overall
  const pages = complete ? 1 : Math.max(1, Math.ceil(total / size))
  if (pages > 3000) throw new Error('sectionPage')
  return { total, size, pages }
}

// 载体明细每页带一条整体汇总，账号、商品两种表的主键不同。
export function splitOverall(data, page, info) {
  const table = Object.values(data?.module_data ?? {}).find(m => m?.compass_general_table_value)?.compass_general_table_value
  if (!info || !Array.isArray(table?.data)) return
  const expected = Math.min(info.size, info.total - (page - 1) * info.size)
  const index = table.data.findIndex(row => {
    const info = row?.cell_info?.entity_info
    return info?.author?.author_id === 'overall' || info?.product?.product_id === 'overall'
  })
  const summary = index >= 0 ? table.data.splice(index, 1)[0] : undefined
  if (table.data.length !== expected) throw new Error('sectionPage')
  if (page === 1) return summary
}

// 视频榜每页可能额外带有一条「我的排名」，用业务标记识别，不能按位置盲删首行。
export function reconcileRanking(data, page, info, stream = false, graphicIds) {
  if (!info) throw new Error('sectionPage')
  const table = Object.values(data?.module_data ?? {}).find(m => m.compass_general_table_value)?.compass_general_table_value
  const list = table?.data ?? data?.data_result ?? data?.card_list ?? data
  if (!Array.isArray(list)) throw new Error('sectionPage')
  const offset = (page - 1) * info.size
  const count = Math.min(info.size, info.total - offset)
  const mine = []
  const value = item => item?.index_values?.value?.value ?? item?.value?.value
  if (list.length > count) {
    for (let i = list.length - 1; i >= 0; i--) {
      const row = list[i]?.cell_info
      if (value(row?.is_my_rank) === 1 || value(row?.is_self) === 1) mine.push(...list.splice(i, 1))
    }
  }
  if (list.length !== count) throw new Error('sectionPage')
  // 实时爆品按上榜动态排列，rank 是商品原名次。翻页使用同一时间戳，不对名次重新编号。
  if (stream) {
    if (list.some(item => !item?.product_id || !Number.isInteger(item.rank))) throw new Error('sectionPage')
    return mine
  }
  for (const [i, item] of list.entries()) {
    const row = item?.cell_info ?? item?.row ?? item
    if (graphicIds) {
      const id = (row?.arct_video ?? row?.artc_video)?.graphic?.graphic_id ?? row?.graphic_id ?? row?.item_id?.value?.value_str
      if (!(typeof id === 'string' || Number.isSafeInteger(id)) || !/^\d+$/.test(id) || graphicIds.has(String(id))) {
        throw new Error('sectionPage')
      }
      graphicIds.add(String(id))
    }
    const rank = value(row?.index) ?? value(row?.rank) ?? row?.rank_info?.rank_info?.rank_no ??
      (typeof row?.rank === 'number' ? row.rank : undefined)
    if (rank !== undefined && rank !== offset + i + 1) throw new Error('sectionPage')
    if (rank === undefined) row.rank = offset + i + 1
  }
  return mine
}
