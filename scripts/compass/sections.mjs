import { recentDays } from './report.mjs'
import { selectShops } from './shops.mjs'

// Web、桌面与命令行使用同一份可选项。请求路由和采集步骤只由后端提供。
const daily = ['近1天', '近7天', '近30天']
const realtime = ['实时', ...daily]
const natural = ['自然日', '自然周', '自然月']
const tradeDates = [...realtime, ...natural, '大促', '自定义']
const weeks = ['近7天', '近30天', '自然周', '自然月', '自定义']
const rankDates = [...daily, ...natural, '大促']
const extended = ['实时', ...rankDates]
const creatorDates = [...daily, '自然日', '自然周', '大促']
const price = field('price', '价格带', ['不限', '0-30', '30-69', '69-100', '100-199', '199以上'])
const carrier = ['不限', '直播', '短视频', '商品卡', '图文', '其他']
const placement = ['不限', '全域+乘方投放时段', '标准+品牌投放', '非投放时段']
const scope = ['全店', '自营', '合作']
const promotion = ['全部', '投放', '非投放']

/** @param {string} key @param {string} label @param {string[]} options */
function field(key, label, options) {
  return { key, label, options }
}

const scopeFilter = field('scope', '售卖类型', scope)
const carrierFilter = field('carrier', '载体', carrier)
const adFilter = field('ad', '投放时段', placement)
const cartFilter = field('cart', '视频类型', ['挂车', '非挂车'])
const delivery = field('ad', '投放状态', promotion)
const source = field('source', '视频发布时间', ['不限', '近7天新发布视频', '历史发布视频'])
// 没有固定选项的字段可留空。只在执行任务时从当前店铺的罗盘页面查找。
const productSearch = field('keyword', '商品名称或 ID', [])
const authorSearch = field('author', '直播账号', [])

/** @param {string} title @param {string[]} periods @param {string} period
 * @param {ReturnType<typeof field>[]} [fields] */
function section(title, periods, period, fields = [], single = false) {
  return { title, periods, period, fields, single }
}
export const sections = {
  income: section('收支概况', [...realtime, '自定义'], '实时', [
    field('scope', '售卖类型', [...scope, '全部类型']),
  ]),
  trade: section('全店成交分析', tradeDates, '近7天', [
    scopeFilter, carrierFilter, adFilter,
    field('view', '构成顺序', ['按自营/合作', '按直播/短视频/商品卡等']),
  ]),
  refund: section('全店退款分析', [...rankDates, '自定义'], '近7天', [
    field('time', '统计口径', ['按支付时间口径', '按退款时间口径']),
    scopeFilter, carrierFilter,
    field('stage', '退款阶段', ['全部退款阶段', '发货前退款', '未收货退款', '已收货退款', '已收货退货退款']),
    field('trend', '数据趋势', ['退款金额', '退款订单数', '退款率']),
    field('price', '退款榜价格带', price.options.slice(0, -1)),
  ]),
  settlement: section('收支投放分析', tradeDates, '近7天', [
    field('scope', '账号', ['全部', '自营', '合作']), carrierFilter, adFilter,
    field('time', '结算口径', ['支付时间', '退款时间']),
    field('view', '投放视角', ['看店铺被投', '看店铺绑定']),
    field('type', '投放榜单', ['跑量榜', '效果榜']),
  ]),
  live: section('直播概览及列表', tradeDates, '实时', [
    field('account', '账号类型', ['全部账号（自营和合作）', '自营账号', '合作账号']),
    authorSearch,
  ]),
  review: section('直播复盘', [...weeks.slice(0, -1), '大促', '自定义'], '近7天', [
    field('range', '商品数据范围', ['本店商品', '不限']), authorSearch,
  ]),
  host: section('主播分析', weeks, '近7天', [
    field('range', '商品数据范围', ['不限', '本店商品']),
  ]),
  video: section('视频概览', extended, '近7天', [
    field('flow', '流量来源', ['自营挂车', '自营非挂车', '合作挂车', '合作非挂车']),
    field('product', '带货商品', ['全部', '自营', '合作']),
    field('type', '同行参考', ['视频销量榜', '引流直播榜', '看后搜榜']),
    source, cartFilter, delivery,
  ]),
  selfVideo: section('自营视频', extended, '近7天', [
    field('flow', '流量来源', ['挂车视频', '非挂车视频']),
    source, cartFilter, delivery,
  ]),
  videoRank: section('视频榜单', rankDates, '近7天', [
    field('type', '榜单类型', ['视频销量榜', '引流直播榜', '热门视频榜', '看后搜视频榜', '图文直接成交榜', '引流直播间图文榜', '看后搜图文榜']),
    field('account', '账号类型', ['自营']),
    field('ecom', '视频类型', ['电商', '非电商']),
    field('cart', '挂车类型', ['全部', '挂车', '非挂车']),
    field('ad', '投放类型', ['全部', '广告图文', '非广告图文']), price,
  ], true),
  creatorRank: section('视频达人榜', ['实时', ...creatorDates], '近7天', [
    field('type', '榜单类型', ['短视频带货榜', '带货总榜', '直播带货榜', '成长榜']),
    field('account', '账号类型', ['全部']),
  ], true),
  cards: section('商品卡列表', extended, '近7天', [
    field('type', '商品范围', ['全部', '成交TOP20', '流量高转化低', '近7天上架']),
    field('status', '商品状态', ['全部', '在架', '已下架']),
    field('problem', '异常问题', ['全部', '仅展示有异常问题商品']),
    productSearch,
  ]),
  cardTraffic: section('商品卡流量分析', tradeDates, '近7天', [
    field('view', '分析视角', ['全部', '看流量', '看人群']),
    field('channel', '流量来源', ['全部', '猜你喜欢', '搜索', '购物车', '橱窗', '频道及活动页面', '店铺页', '其他', '购后页面', '收藏列表', '我的足迹', '消息', '分享']),
    field('crowd', '人群类型', ['商品点击人群', '成交人群', '未成交人群']),
    field('buyer', '购买状态', ['全部', '未购买过用户', '历史购买过用户', '首购用户']),
  ]),
  shopCompare: section('竞店对比', [...daily, ...natural], '近7天'),
  itemCompare: section('竞品对比', [...daily, ...natural], '近7天'),
  goods: section('商品列表', extended, '近7天', [
    field('type', '商品范围', ['全部', '全店成交TOP20', '商品卡成交TOP20', '商品卡流量高转化低', '近7天上架', '投放商品', '关注商品']),
    field('scope', '售卖类型', ['全部', '自营', '合作']),
    field('carrier', '载体', ['全部', '直播', '短视频', '商品卡', '图文']),
    field('terminal', '终端', ['全部', '抖音', '抖音极速版', '抖音商城APP', '红果短剧', '豆包', '其他']),
    field('problem', '异常筛选', ['全部', '仅看成交异常下降的商品', '仅看流量异常下降的商品', '仅看不达标商品']),
    productSearch,
  ]),
  goodsTraffic: section('商品流量分析', extended, '近7天', [
    field('source', '流量来源', ['全部', '自营直播', '自营商品卡', '自营短视频', '合作达人']),
    field('conversion', '流量转化', ['全部', '自营直播', '自营商品卡', '自营短视频', '合作达人']),
  ]),
  chance: section('商品机会', daily, '近7天', [
    field('type', '机会类型', ['全部', '挖掘潜力类目', '类目爆款分析', '应季日历']),
    field('carrier', '载体', ['全店', '商品卡', '视频', '直播']),
  ], true),
  goodsRank: section('商品榜单', extended, '近7天', [
    field('type', '榜单类型', ['总榜', '搜索榜', '直播榜', '商品卡榜', '达人带货榜', '短视频榜', '实时爆品挖掘榜', '退后购买榜', '同行低退榜']),
    field('brand', '品牌类型', ['不限', '知名品牌', '非知名品牌']),
    field('carrier', '载体', ['不限', '直播', '短视频', '商品卡', '图文']),
    price,
  ], true),
}

/** @typedef {keyof typeof sections} SectionKind */
/** @typedef {{kind: SectionKind, period: string, filters: Record<string,string>, shop?: string, from?: string, to?: string}} SectionQuery */

/** @returns {value is SectionKind} */
export function isSection(value) {
  return typeof value === 'string' && Object.hasOwn(sections, value)
}

/** @param {SectionKind} kind @param {Record<string, string>} [selected] @param {string} [period] */
export function sectionOptions(kind, selected = {}, period) {
  const config = sections[kind]
  const type = selected.type ?? config.fields.find(f => f.key === 'type')?.options[0]
  let { periods, fields } = config
  if (kind === 'refund' && selected.time === '按退款时间口径') {
    fields = fields.map(f => {
      if (f.key === 'price') return field(f.key, f.label, ['不限'])
      if (f.key === 'trend') return field(f.key, f.label, ['退款金额', '退款订单数'])
      return f
    })
  }
  if (kind === 'videoRank') {
    const extra = {
      视频销量榜: ['account'], 引流直播榜: ['account', 'ecom'], 热门视频榜: ['ecom'], 看后搜视频榜: ['ecom'],
      图文直接成交榜: ['account', 'ad', 'price'], 引流直播间图文榜: ['account', 'cart'], 看后搜图文榜: ['account', 'cart'],
    }
    fields = fields.filter(f => f.key === 'type' || extra[type]?.includes(f.key)).map(f =>
      type === '看后搜视频榜' && f.key === 'ecom' ? field('ecom', f.label, ['全部', ...f.options]) : f)
  }
  if (kind === 'creatorRank' && type === '成长榜') periods = creatorDates
  if (kind === 'cards' && (period ?? config.period) !== '近7天') {
    fields = fields.map(f => f.key === 'type' ? field(f.key, f.label, f.options.filter(v => v !== '流量高转化低')) : f)
  }
  if (kind === 'cardTraffic') {
    const audience = ['近7天', '近30天', '自然周', '自然月']
    if (selected.view === '看流量') fields = fields.filter(f => f.key === 'view')
    else periods = audience
  }
  if (kind === 'goodsRank') {
    const limited = ['退后购买榜', '同行低退榜'].includes(type)
    if (type === '搜索榜' || limited) periods = rankDates
    if (['达人带货榜', '直播榜'].includes(type)) periods = creatorDates
    if (type === '实时爆品挖掘榜') periods = ['实时']
    fields = fields.filter(f => f.key === 'type' || (f.key === 'carrier' && type === '搜索榜') ||
      (f.key === 'brand' && !limited) || (f.key === 'price' && type !== '实时爆品挖掘榜')).map(f =>
      limited && f.key === 'price' ? field('price', f.label, f.options.slice(0, -1)) : f)
  }
  if (kind === 'chance' && type === '应季日历') {
    periods = ['日历默认月份']
    fields = fields.filter(f => f.key === 'type')
  }
  if (kind === 'goods' && period === '实时') {
    fields = fields.filter(f => ['type', 'keyword'].includes(f.key)).map(f => f.key === 'type'
      ? field(f.key, f.label, ['全部', '全店成交TOP20', '商品卡成交TOP20', '近7天上架', '投放商品']) : f)
  } else if (kind === 'goods') {
    const card = ['商品卡成交TOP20', '商品卡流量高转化低'].includes(type)
    const otherCarrier = card || selected.carrier && selected.carrier !== '全部'
    const limited = otherCarrier || selected.scope && selected.scope !== '全部'
    fields = fields.filter(f => !card || f.key !== 'carrier').map(f => {
      if (f.key === 'terminal' && otherCarrier ||
          f.key === 'carrier' && !otherCarrier && selected.terminal && selected.terminal !== '全部') {
        return field(f.key, f.label, ['全部'])
      }
      if (f.key === 'problem' && limited) return field(f.key, f.label, ['全部', '仅看不达标商品'])
      return f
    })
  }
  if (period === '大促' && periods.includes(period)) {
    const name = selected.campaign
    const allowed = typeof name === 'string' && /^[a-zA-Z0-9\u4e00-\u9fff]{1,32}$/u.test(name)
    fields = [...fields, field('campaign', '大促活动', allowed ? ['最近一场', name] : ['最近一场'])]
  }
  const filters = Object.fromEntries(fields.filter(f => f.options.length || selected[f.key] !== undefined)
    .map(({ key, options }) => [key, !options.length || options.includes(selected[key]) ? selected[key] : options[0]]))
  return { ...config, fields, periods, filters, period: periods.includes(config.period) ? config.period : periods[0] }
}

/** @returns {{ from?: string, to?: string }} */
export function naturalRange(period, value) {
  if (!value) return {}
  const day = period === '自然月' ? value.slice(0, 7) + '-01' : value
  const start = new Date(day + 'T00:00:00Z')
  if (!Number.isFinite(start.getTime())) return {}
  if (period === '自然周') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7)
  const end = new Date(start)
  if (period === '自然周') end.setUTCDate(end.getUTCDate() + 6)
  if (period === '自然月') end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }
}

/** @returns {SectionQuery} */
export function validateSection(input) {
  const { kind, period, shop, from, to, filters = {} } = input
  if (!isSection(kind) || !filters || typeof filters !== 'object' || Array.isArray(filters) ||
      Object.keys(input).some(k => !['kind', 'period', 'shop', 'from', 'to', 'filters'].includes(k))) {
    throw new Error('采集条件无效')
  }
  const config = sectionOptions(kind, filters, period)
  if (Object.keys(filters).some(key => !Object.hasOwn(config.filters, key) || filters[key] !== config.filters[key])) {
    throw new Error(config.title + '的筛选条件无效')
  }
  for (const { key, label, options } of config.fields) {
    if (options.length || !Object.hasOwn(filters, key)) continue
    const value = filters[key]
    // 文本还会进入可复制的命令，排除引号、换行、变量展开和命令分隔符。
    if (typeof value !== 'string' || !value.trim() || value.length > 64 ||
        !/^[\p{L}\p{M}\p{N}\p{So} ._·【】（）()，、：+#@-]+$/u.test(value)) {
      throw new Error(label + '请填写 1 至 64 个字，支持中英文、数字、空格和常用标点')
    }
    config.filters[key] = value.trim()
  }
  if (config.single && shop !== undefined) throw new Error('行业榜单只用当前授权店铺采集一次')
  selectShops(shop)
  const value = period === undefined ? config.period : period
  if (!config.periods.includes(value)) throw new Error(config.title + '不支持该统计周期')
  const custom = value === '自定义' || value.startsWith('自然') && (from !== undefined || to !== undefined)
  if (custom) {
    const valid = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v
    if (!valid(from) || !valid(to) || from > to || to > recentDays(1).to || Date.parse(to) - Date.parse(from) >= 31 * 86400000) {
      throw new Error('请选择有效的历史日期，含首尾最多连续 31 天')
    }
    if (value.startsWith('自然')) {
      const range = naturalRange(value, from)
      if (range.from !== from || range.to !== to) throw new Error('请选择完整的' + value)
    }
  } else if (from !== undefined || to !== undefined) throw new Error('仅自定义和自然周期可指定日期')
  return { kind, period: value, filters: config.filters, ...(shop ? { shop } : {}), ...(custom ? { from, to } : {}) }
}
