import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { shopNames } from './shops.mjs'
import { databasePath, listReports, readReport, readReportFiles, readStoredReport, saveReport } from './storage.mjs'
import { parseReport } from './preview.mjs'
import { cleanBusinessData, sectionCsv, sectionTables } from './section-report.mjs'

const metric = value => ({ index_value: { value: { unit: 3, value } } })
const now = '2026-12-12T19:23:25.000Z'
const info = { from: '2026-12-13', to: '2026-12-13', fetchedAt: now, shop: shopNames[0] }
const part = {
  title: '收支概况', page: 1, pages: 1, variant: { operate_type: '0' },
  path: '/compass_api/shop/common/homepage/summary_core_index_v3',
  data: { module_data: { homepage_core_index: { compass_general_multi_index_card_value: {
    data: [{ income_amt: metric(1234), cost_amt: metric(0), refund_amt_rate: { index_value: { value: { unit: 4, value: 0.015 } } } }],
  } } } },
}
const sample = { ...info, kind: 'income', period: '实时', filters: { scope: '全店' }, parts: [part] }

test('提取收支金额、百分比、趋势和分区列，保留零和空值', () => {
  const report = parseReport(sample)
  assert.equal(report.kind, 'income')
  assert.equal(report.sectionCount, 1)
  assert.equal(report.rowCount, 3)
  const table = report.rows[0]
  assert.deepEqual(table.items.map(r => r[1]), ['12.34', '0.00', '1.50%'])
  assert.equal(table.items[0][0], '成交金额')
  const sections = sectionTables([{ ...part, data: { module_data: { chart: { compass_general_unify_chart_info: {
    axis_data: { income_amt: [{ x_str: '12-06', y: 100 }] },
    axis_config: [{ index_name: 'income_amt', index_display: '成交金额', index_unit: 3 }],
  } } } } }])
  assert.deepEqual(sections[0].items[0], ['12-06', '1.00'])
})

test('去掉链接、认证字段和埋点，保留字段值和可读名称', () => {
  assert.deepEqual(cleanBusinessData({ token: 'secret', cookie: 'secret', image_url: 'secret', fields: {
    product_id: '127', name: '测试商品', jump: 'https://example.com/detail?msToken=secret',
    access_token: 'secret', signature: 'secret', raw: 'Bearer abc', pay_cnt: 0, ok: false,
  } }), { fields: { product_id: '127', name: '测试商品', pay_cnt: 0, ok: false } })
})

test('图文榜展开作品和账号，空区间保留关联搜索词，导出不丢长编号和金额区间', () => {
  const id = '7098765432109876543'
  const fields = {
    arct_video: { graphic: { graphic_title: '短靴搭配', graphic_id: id, publish_time: 1796655982,
      author: { author_id: '1234567890123456', nick_name: '鞋店', short_id: 'shop01' } } },
    item_id: { value: { value_str: id } },
    related_query: { index_values: { extra_value: { lower: { unit: 6 }, upper: { unit: 6 } },
      value: { unit: 1, value_str: '冬季短靴' } } },
    search_pay_amt: { index_values: { extra_value: { lower: { unit: 3, value: 0 }, upper: { unit: 3, value: 12300 } },
      value: { unit: 6 } } },
    rank: { index_values: { value: { unit: 5, value: 1 } } },
  }
  const parts = [{ title: '看后搜图文榜', path: '/compass_api/shop/video/artc_video/rank', variant: {},
    data: { module_data: { GetArtcVideoRank: { compass_general_table_value: { data: [{ cell_info: fields }] } } } } }]
  const [table] = sectionTables(parts)
  const row = Object.fromEntries(table.columns.map((k, i) => [k, table.items[0][i]]))
  assert.equal(row['关联搜索词'], '冬季短靴')
  assert.equal(row['搜索成交金额'], '0.00 – 123.00')
  assert.equal(row['图文标题'], '短靴搭配')
  assert.equal(row['账号名称'], '鞋店')
  assert.equal(row['账号 ID'], '1234567890123456')
  assert.equal(row['抖音号'], 'shop01')
  assert.equal(row['图文 ID'], id)
  assert.equal(row['发布时间'], '2026-12-07 23:06:22')
  const csv = sectionCsv({ ...info, kind: 'videoRank', parts })
  assert.match(csv, /冬季短靴/)
  assert.equal(csv.split("'" + id).length, 2)
  assert.doesNotMatch(csv, /arct_video|related_query|item_id/)
})

test('实时商品信息分别展示名称、ID 和金额，图表不挤进金额单元格', () => {
  const info = { id: { id_value: { value: { value_str: '1234567890123456789' } } },
    name: { name_value: { value: { value_str: '短靴' } } }, product_tag: { product_tag_value: { value: { value_str: '新品' } } } }
  const product = { cell_info: { product_info: { product_info_children: { children: [{ cell_info: info }] } },
    pay_amt: { pay_amt_chart: { chart: { axis_data: { pay_amt: [{ y: 12 }] } } },
      pay_amt_index_values: { index_values: { value: { unit: 3, value: 100 } } } } } }
  const [table] = sectionTables([{ ...part, data: [product] }])
  const row = Object.fromEntries(table.columns.map((k, i) => [k, table.items[0][i]]))
  assert.equal(row['商品名称'], '短靴')
  assert.equal(row['商品 ID'], '1234567890123456789')
  assert.equal(row['用户支付金额'], '1.00')
  assert.equal(row['商品标签'], '新品')
})

test('复盘按趋势点显示北京时间、金额、时长和可选的异常直播间', () => {
  const trend = (point_name, display_name, unit, value) => ({
    title: '直播趋势', path: '/compass_api/content_live/shop/live_review/live_trend', variant: { index_code: point_name },
    data: { index_trend: { unit: { [point_name]: unit }, trends: [
      { date_time: 1796518920, display_name, point_name, vertical: value, problem_room_info: {
        room_id: '1234567890123456789', room_title: '早场', end_time: 1796522520 } },
      { date_time: 1796605200, display_name, point_name, vertical: 0 },
    ] } },
  })
  const parts = [trend('pay_amt', 'GMV', 'price', 1234), trend('live_duration', '直播时长', 'time', 3600)]
  const [sales, duration] = sectionTables(parts)
  assert.equal(sales.items.length, 2)
  const column = (table, key) => table.items.map(row => row[table.columns.indexOf(key)])
  assert.deepEqual(column(sales, '时间'), ['2026-12-06 09:02:00', '2026-12-07 09:00:00'])
  assert.deepEqual(column(sales, 'GMV'), ['12.34', '0.00'])
  assert.deepEqual(column(sales, '异常直播间 ID'), ['1234567890123456789', ''])
  assert.deepEqual(column(duration, '直播时长（秒）'), ['3600', '0'])
  const csv = sectionCsv({ ...info, kind: 'review', filters: { author: '自营小店', range: '不限' }, parts })
  assert.match(csv, /早场/)
  assert.match(csv, /自营小店/)
  assert.match(csv, /不限/)
})

test('直播列表展开直播间和账号信息，保留长 ID 与起止时间', () => {
  const room = { live_room_title: '晚场', live_room_id: '1234567890123456789', live_status: 2,
    author: { nick_name: '鞋店', author_id: '9876543210123456' }, live_start_ts: 1796518920, live_end_ts: 1796522520 }
  const [table] = sectionTables([{ ...part, data: [{ cell_info: { room: { room }, live_start_ts: { value: { value_str: '1796518923' } } } }] }])
  const row = Object.fromEntries(table.columns.map((k, i) => [k, table.items[0][i]]))
  assert.equal(row['直播间标题'], '晚场')
  assert.equal(row['直播间 ID'], room.live_room_id)
  assert.equal(row['账号名称'], '鞋店')
  assert.equal(row['开播时间'], '2026-12-06 09:02:00')
  assert.equal(row['结束时间'], '2026-12-06 10:02:00')
})

test('趋势图和商品卡的嵌套时间序列逐日展示，空值与零分开', () => {
  const chart = { axis_config: [{ index_name: 'a', index_display: '点击人数' }],
    axis_data: { a: [{ x_str: '12月10日', y: 0 }, { x_str: '12月11日', y: 8 }] } }
  const [flow] = sectionTables([{ ...part, data: [{ cell_info: { trend_col: { trend_col_chart: { chart } } } }] }])
  assert.deepEqual(flow.columns, ['时间', '点击人数'])
  assert.deepEqual(flow.items, [['12月10日', '0'], ['12月11日', '8']])
  const series = { display: { a: '单价', b: '访客' }, unit: { a: 'price' },
    value: [{ x: '第一天', y: { a: 123, b: 0 } }, { x: '第二天', y: { a: 0 } }] }
  const [card] = sectionTables([{ ...part, data: { data: { data_result: series } } }])
  assert.deepEqual(card.columns, ['时间', '单价', '访客'])
  assert.deepEqual(card.items, [['第一天', '1.23', '0'], ['第二天', '0.00', '']])
})

test('商品机会的嵌套拆解逐条输出，商品品类、账号和视频标题可搜索', () => {
  const entry = value_str => ({ cell_type: 1, value: { unit: 1, value_str } })
  const children = ['颜色', '款式'].map(v => ({ cell_info: { drill_down_detail: { drill_down_value: entry(v) } } }))
  const [insight] = sectionTables([{ ...part, data: [{ cell_info: { drill_down_info: { info_list: { children } } } }] }])
  assert.deepEqual(insight.items, [['颜色'], ['款式']])
  const [list] = sectionTables([{ ...part, data: [{ cell_info: {
    cate_info: { cate_info_children: { children: [{ cell_info: { category_name: { category_name_value: entry('女鞋') } } }] } },
    video: { cell_type: 1, video: { video_title: '测试标题', author: { nick_name: '测试账号', author_id: '123' } } },
  } }] }])
  const record = Object.fromEntries(list.columns.map((name, i) => [name, list.items[0][i]]))
  assert.equal(record['类目名称'], '女鞋')
  assert.equal(record['标题'], '测试标题')
  assert.equal(record['账号名称'], '测试账号')
})

test('不能把缺页、重复页、未知来源或空集合归档为成功报告', () => {
  for (const parts of [[], [part, part], [{ ...part, pages: 2 }], [{ ...part, page: 2 }],
    [{ ...part, path: '/compass_api/shop/edit' }], [{ ...part, data: undefined }]]) {
    assert.throws(() => parseReport({ ...sample, parts }))
  }
})

test('旧直播报表保留当时归档的独立分区，不为旧复盘补写未记录的筛选', () => {
  const livePart = (title, endpoint) => ({ ...part, title, variant: {}, data: [],
    path: '/compass_api/shop/live/live_overview/' + endpoint })
  const old = { ...info, kind: 'live', period: '近7天', filters: { account: '自营账号' },
    parts: [livePart('直播间列表', 'live_room_detail_v2'), livePart('直播数据概览', 'core_index'),
      livePart('近一场直播', 'last_live_room')] }
  assert.equal(parseReport(old).sectionCount, 3)
  assert.throws(() => parseReport({ ...old, filters: { ...old.filters, author: '某个账号' } }))
  const review = { ...info, kind: 'review', period: '近7天', filters: {}, parts: [
    { ...part, title: '账号概览', variant: {}, path: '/compass_api/content_live/shop/live_review/account_overview', data: [] },
  ] }
  assert.deepEqual(parseReport(review).filters, {})
})

test('可回看联动规则收紧前的商品和退款报表，保留原选项并拒绝未知值', () => {
  for (const [kind, title, path, filters, key] of [
    ['goods', '商品列表', 'product/product/product_list', { carrier: '直播', terminal: '抖音', problem: '仅看流量异常下降的商品' }, 'terminal'],
    ['refund', '退款概览', 'trade/refund_analyse_v2/analyse_overview', { time: '按退款时间口径', trend: '退款率', price: '30-69' }, 'price'],
  ]) {
    const record = { ...info, kind, period: '近7天', filters, parts: [
      { ...part, title, variant: {}, path: '/compass_api/shop/' + path, data: [] },
    ] }
    const report = parseReport(record)
    for (const [field, value] of Object.entries(filters)) assert.equal(report.filters[field], value)
    assert.throws(() => parseReport({ ...record, filters: { ...filters, [key]: '未知条件' } }))
    assert.throws(() => parseReport({ ...record, filters: { ...filters, extra: '不支持的参数' } }))
  }
})

test('首复购趋势按指标编号和时间点对齐，跨年的同名日期保留两次', () => {
  const attributes = [{ index_name: '1', index_display: '首购用户用户支付金额' }, { index_name: '0', index_display: '复购用户用户支付金额' }]
  const series = values => ({ unit: 3, display: '', trends: values.map((y, i) => ({ x: i === 1 ? '10/09' : '10/08', y })) })
  const data = [{ attributes, multi_trends: { 0: series([500, 0, 320]), 1: series([50, 40, 10]) } }]
  const [table] = sectionTables([{ ...part, data }])
  assert.deepEqual(table.columns, ['时间', '复购用户支付金额', '首购用户支付金额'])
  assert.deepEqual(table.items, [['10/08', '5.00', '0.50'], ['10/09', '0.00', '0.40'], ['10/08', '3.20', '0.10']])
})

test('竞店与竞品的商品、热门词分行展示，保留对比对象、指标和商品编号', () => {
  const item = (id, name) => ({ product_info: { id, name, price: { unit: 'price', value: 1099 } },
    index: { index_display: '商品点击人数', value: { value: 10 } }, real_value: { value: { value: 0 } } })
  const list = [
    { shop_info: { shop_name: '模拟店' }, data_row: [item('23', '短靴'), item('24', '长靴')] },
    { product_info: { id: '32', name: '对比商品' }, data_row: [{ query_word: '女鞋', query_id: '2' }] },
  ]
  const [table] = sectionTables([{ ...part, data: { card_list: list } }])
  assert.equal(table.items.length, 3)
  const [first, , keyword] = table.items.map(row => Object.fromEntries(table.columns.map((v, i) => [v, row[i]])))
  assert.equal(first['对比对象'], '模拟店')
  assert.equal(first['商品 ID'], '23')
  assert.equal(first['商品名称'], '短靴')
  assert.equal(first['商品价格'], '10.99')
  assert.equal(first['商品点击人数'], '10')
  assert.equal(first['实际值'], '0')
  assert.equal(keyword['对比对象'], '对比商品')
  assert.equal(keyword['搜索词'], '女鞋')
})


test('本店定位行与榜单分开显示，不丢失也不占用榜单名次', () => {
  const tables = sectionTables([{ ...part, title: '视频销量榜', variant: {}, data: [{ rank: 1 }],
    ownRanking: [{ shop_name: '模拟店', rank: 99 }] }])
  assert.equal(tables.length, 2)
  assert.equal(tables[0].items.length, 1)
  assert.match(tables[1].title, /本店排名/)
  assert.ok(tables[1].items.flat().includes('模拟店'))
})


test('拒绝遗漏主表、混入其他日期的主数据以及伪造的分区标题', () => {
  const trend = { ...part, title: '收支趋势', path: '/compass_api/shop/common/homepage/core_trend_v3' }
  for (const parts of [[trend], [{ ...part, title: '其他页面' }],
    [{ ...part, from: '2026-12-10', to: '2026-12-10' }],
    [{ ...part, from: '2026-12-12' }], [{ ...part, variant: { link: 'https://example.com' } }]]) {
    assert.throws(() => parseReport({ ...sample, parts }))
  }
  assert.equal(parseReport({ ...sample, parts: [part, trend] }).sectionCount, 2)
})

test('新报表与旧表共存，按板块读摘要，查看完整数据和 CSV，损坏内容隔离', async () => {
  const root = await mkdtemp(join(tmpdir(), 'compass-section-'))
  try {
    const id = await saveReport(root, sample)
    const [info] = await listReports(root, 'income')
    assert.equal(info.id, id)
    assert.equal('rows' in info, false)
    assert.equal('parts' in info, false)
    assert.equal((await listReports(root)).length, 1)
    assert.deepEqual(await listReports(root, 'overview'), [])
    assert.deepEqual((await readReport(root, id)).rows, parseReport(sample).rows)
    assert.equal((await readStoredReport(root, id)).parts[0].path, part.path)
    assert.match((await readReportFiles(root, id)).csv, /成交金额.*12\.34/)
    const db = new DatabaseSync(databasePath(root))
    db.exec("UPDATE compass_sections SET payload = X'01'")
    db.close()
    assert.deepEqual(await listReports(root, 'income'), [])
    await assert.rejects(readReport(root, id), /报表/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
