import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { commandFor, validateQuery } from './console.mjs'
import { shopNames } from './shops.mjs'
import { naturalRange } from './sections.mjs'

test('命令行帮助提供可直接运行的商品搜索和直播复盘筛选示例', () => {
  const help = execFileSync(process.execPath, ['index.mjs', '--help'], {
    cwd: import.meta.dirname, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const query of [
    { kind: 'goods', period: '实时', shop: shopNames[2], filters: { keyword: '短靴' } },
    { kind: 'review', shop: shopNames[2], filters: { author: shopNames[2], range: '不限' } },
  ]) assert.ok(help.includes(commandFor(query)))
  assert.match(help, /完整昵称/)
})

test('商品和商品卡按名称或长 ID 查询，留空不向命令附加搜索条件', () => {
  for (const kind of ['goods', 'cards']) {
    assert.doesNotMatch(commandFor({ kind }), /keyword=/)
    for (const keyword of ['短靴', '0123456789123456789', '【春季】女鞋 36-38']) {
      assert.equal(validateQuery({ kind, filters: { keyword } }).filters.keyword, keyword)
    }
    assert.match(commandFor({ kind, filters: { keyword: '女鞋 36' } }), /--filter "keyword=女鞋 36"/)
    assert.throws(() => validateQuery({ kind, filters: { author: '店铺' } }))
  }
})

test('账号按名称筛选，复盘支持本店商品与不限，两个页面各自保留默认值', () => {
  const author = '春季鞋铺'
  assert.equal(validateQuery({ kind: 'live', filters: { author } }).filters.account, '全部账号（自营和合作）')
  assert.equal(validateQuery({ kind: 'review', filters: { author } }).filters.range, '本店商品')
  assert.match(commandFor({ kind: 'review', filters: { author, range: '不限' } }), /--filter author=春季鞋铺/)
  assert.throws(() => validateQuery({ kind: 'videoRank', filters: { author } }))
})

test('搜索框拒绝超长、非文本及可改变复制命令含义的符号', () => {
  for (const [kind, key] of [['goods', 'keyword'], ['live', 'author']]) {
    for (const value of [' ', 'a'.repeat(65), 'a\nb', '"', '$(echo 1)', 'a&b', 'a;id', '`echo`', '%PATH%', '=', 22, {}]) {
      assert.throws(() => commandFor({ kind, filters: { [key]: value } }))
    }
  }
})

test('商品列表按罗盘联动售卖类型、载体、终端和异常筛选，实时仅保留在线范围', () => {
  const goods = (filters, period) => validateQuery({ kind: 'goods', filters, period })
  assert.equal(goods({ type: '商品卡成交TOP20', scope: '合作' }).filters.scope, '合作')
  assert.throws(() => goods({ type: '商品卡流量高转化低', terminal: '抖音' }))
  assert.throws(() => goods({ carrier: '直播', terminal: '抖音' }))
  assert.throws(() => goods({ scope: '自营', problem: '仅看成交异常下降的商品' }))
  assert.throws(() => goods({ carrier: '图文', problem: '仅看流量异常下降的商品' }))
  assert.equal(goods({ scope: '自营', problem: '仅看不达标商品' }).filters.problem, '仅看不达标商品')
  assert.deepEqual(goods({ keyword: '短靴' }, '实时').filters, { type: '全部', keyword: '短靴' })
  for (const filters of [{ type: '关注商品' }, { type: '商品卡流量高转化低' }, { terminal: '豆包' }]) {
    assert.throws(() => goods(filters, '实时'))
  }
})

test('按日、周、月选择已结束的自然周期，清空后使用罗盘最近完整周期', () => {
  assert.deepEqual(naturalRange('自然日', '2024-02-29'), { from: '2024-02-29', to: '2024-02-29' })
  assert.deepEqual(naturalRange('自然周', '2026-12-06'), { from: '2026-11-30', to: '2026-12-06' })
  assert.deepEqual(naturalRange('自然月', '2024-02'), { from: '2024-02-01', to: '2024-02-29' })
  assert.deepEqual(naturalRange('自然月', ''), {})
  const query = { kind: 'videoRank', period: '自然周', from: '2025-12-29', to: '2026-01-04' }
  assert.equal(validateQuery(query).from, query.from)
  assert.match(commandFor(query), /--from 2025-12-29 --to 2026-01-04/)
  assert.throws(() => validateQuery({ ...query, from: '2025-12-30' }))
  assert.throws(() => validateQuery({ ...query, from: '2025-12-28', to: '2026-01-03' }))
  assert.throws(() => validateQuery({ ...query, from: undefined }))
  assert.throws(() => validateQuery({ ...query, period: '自然月' }))
  assert.throws(() => validateQuery({ kind: 'cards', period: '自然周', filters: { type: '流量高转化低' } }))
  for (const period of ['实时', '近1天', '近30天', '自然日', '自然月']) {
    assert.throws(() => validateQuery({ kind: 'cards', period, filters: { type: '流量高转化低' } }))
  }
})

test('大促只接受有该选项的页面和安全的活动关键词，切换到普通周期时不能携带活动', () => {
  const input = { kind: 'trade', period: '大促', filters: { campaign: '双11' } }
  assert.equal(validateQuery(input).filters.campaign, '双11')
  assert.throws(() => validateQuery({ ...input, filters: { campaign: '测试;echo' } }))
  assert.throws(() => validateQuery({ ...input, kind: 'income' }))
  assert.throws(() => validateQuery({ ...input, period: '近7天' }))
  assert.equal(validateQuery({ kind: 'cards', period: '大促' }).filters.campaign, '最近一场')
})

test('直播仅保留概览及列表、复盘和主播分析，禁止提交已移除的任务', () => {
  for (const kind of ['live', 'review', 'host']) assert.equal(validateQuery({ kind }).kind, kind)
  for (const kind of ['schedule', 'liveCompare']) assert.throws(() => validateQuery({ kind }))
})

test('首页收支复用销售类型和日期，默认全店，支持三店和单店', () => {
  assert.deepEqual(validateQuery({ kind: 'income', period: '实时' }),
    { kind: 'income', period: '实时', filters: { scope: '全店' } })
  const input = { kind: 'income', period: '自定义', from: '2026-01-02', to: '2026-01-04',
    shop: shopNames[0], filters: { scope: '自营' } }
  assert.deepEqual(validateQuery(input), input)
  assert.throws(() => validateQuery({ ...input, to: '2026-02-03' }))
  assert.throws(() => validateQuery({ ...input, shop: '未授权店铺' }))
  assert.throws(() => validateQuery({ ...input, from: '2026-02-29' }))
  assert.throws(() => validateQuery({ ...input, filters: { scope: '其他' } }))
  assert.throws(() => validateQuery({ ...input, url: 'https://example.com' }))
  assert.match(commandFor(input), /--kind income .*--filter scope=自营/)
})

test('视频榜单默认视频销量榜与自营，达人榜默认短视频带货榜与全部，只采当前店', () => {
  const video = validateQuery({ kind: 'videoRank' })
  const creator = validateQuery({ kind: 'creatorRank' })
  assert.equal(video.filters.type, '视频销量榜')
  assert.equal(video.filters.account, '自营')
  assert.equal(creator.filters.type, '短视频带货榜')
  assert.equal(creator.filters.account, '全部')
  for (const query of [video, creator]) {
    assert.throws(() => validateQuery({ ...query, shop: shopNames[0] }))
    assert.throws(() => validateQuery({ ...query, filters: { category: '男鞋' } }))
    assert.throws(() => validateQuery({ ...query, filters: { account: '合作' } }))
  }
})

test('交易按页面的可用日期和筛选项校验，不能串用条件或插入命令参数', () => {
  assert.equal(validateQuery({ kind: 'trade' }).period, '近7天')
  assert.throws(() => validateQuery({ kind: 'refund', period: '实时' }))
  assert.throws(() => validateQuery({ kind: 'trade', filters: { type: '视频销量榜' } }))
  assert.throws(() => validateQuery({ kind: 'settlement', filters: { scope: '全店;echo' } }))
  assert.throws(() => validateQuery({ kind: '__proto__', period: '实时' }))
  assert.throws(() => validateQuery({ kind: 'trade', filters: ['自营'] }))
  assert.throws(() => validateQuery({ kind: 'trade', period: '实时', from: '2026-01-01' }))
})

test('退款时间口径只有金额、订单数，切换后不能带入支付口径的价格带或退款率', () => {
  const time = '按退款时间口径'
  assert.throws(() => validateQuery({ kind: 'refund', filters: { time, price: '30-69' } }))
  assert.throws(() => validateQuery({ kind: 'refund', filters: { time, trend: '退款率' } }))
  assert.equal(validateQuery({ kind: 'refund', filters: { time, trend: '退款订单数' } }).filters.trend, '退款订单数')
  assert.equal(validateQuery({ kind: 'refund', filters: { trend: '退款率' } }).filters.trend, '退款率')
  assert.equal(validateQuery({ kind: 'refund', filters: { time } }).filters.price, '不限')
  assert.equal(validateQuery({ kind: 'refund', filters: { price: '30-69' } }).filters.price, '30-69')
})

test('榜单切换后只接受该类型可见的筛选条件', () => {
  const popular = { kind: 'videoRank', filters: { type: '热门视频榜', ecom: '非电商' } }
  assert.deepEqual(validateQuery(popular).filters, popular.filters)
  assert.throws(() => validateQuery({ ...popular, filters: { ...popular.filters, account: '自营' } }))
  assert.throws(() => validateQuery({ kind: 'creatorRank', period: '实时', filters: { type: '成长榜' } }))
})

test('更多菜单中的自然周期与大促按页面和榜单类型限制', () => {
  for (const kind of ['live', 'video', 'selfVideo', 'videoRank', 'goodsRank', 'goodsTraffic']) {
    for (const period of ['自然日', '自然周', '自然月', '大促']) {
      assert.equal(validateQuery({ kind, period }).period, period)
    }
  }
  for (const kind of ['creatorRank', 'goodsRank']) {
    const filters = { type: kind === 'creatorRank' ? '成长榜' : '达人带货榜' }
    assert.equal(validateQuery({ kind, period: '自然周', filters }).period, '自然周')
    for (const period of ['自然月', '实时']) assert.throws(() => validateQuery({ kind, period, filters }))
  }
})

test('商品卡默认全量，流量分析默认两种视角，实时仅能看流量', () => {
  for (const type of ['全部', '成交TOP20', '流量高转化低', '近7天上架']) {
    assert.equal(validateQuery({ kind: 'cards', filters: { type } }).filters.type, type)
  }
  assert.equal(validateQuery({ kind: 'cards' }).filters.type, '全部')
  assert.equal(validateQuery({ kind: 'cardTraffic' }).filters.view, '全部')
  assert.throws(() => validateQuery({ kind: 'cardTraffic', period: '实时' }))
  const query = { kind: 'cardTraffic', period: '实时', filters: { view: '看流量' } }
  assert.deepEqual(validateQuery(query), query)
})
