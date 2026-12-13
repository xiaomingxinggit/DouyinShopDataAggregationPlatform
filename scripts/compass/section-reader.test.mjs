import assert from 'node:assert/strict'
import test from 'node:test'
import { readSectionBatch } from './section-reader.mjs'
import { sectionPlan } from './sources.mjs'

const origin = 'https://fixture.invalid'
function body(page, total, id = page) {
  return { st: 0, data: { data: [{ id, pay_amt: 10, token: 'PRIVATE' }],
    page_result: { page_no: page, page_size: 1, total } } }
}
function setup(total, callback = page => body(page, total)) {
  const source = { title: '商品构成', path: '/compass_api/shop/mall/transaction_analysis/product_overview', method: 'GET' }
  const q = { page_size: '1', page_no: '1', index_selected: 'pay_amt', msToken: 'PRIVATE' }
  const item = { source, address: origin + source.path + '?' + new URLSearchParams(q), q, variant: {}, body: body(1, total) }
  const state = { expected: '模拟店', queue: [item], children: new Map(), date: {}, warnings: [], checked: 0, supplemented: 0 }
  const seen = []
  const shop = { evaluate: async (_, { address }) => {
    const { searchParams: params } = new URL(address)
    assert.ok(!params.has('msToken'))
    const page = Number(params.get('page_no'))
    seen.push(page)
    return JSON.stringify(callback(page, params))
  } }
  return { item, state, seen, next: (check = () => {}) => readSectionBatch(shop, origin, state, check) }
}

test('单次最多十二页，后续批次沿用同一组完整指标，只统计一次', async () => {
  const { item, seen, next, state } = setup(15, (page, params) => {
    assert.equal(params.get('index_selected'), 'pay_amt,order_cnt')
    return body(page, 15)
  })
  item.metrics = { changed: true, keys: ['pay_amt', 'order_cnt'], labels: {} }
  const first = await next()
  assert.equal(first.done, false)
  assert.equal(first.parts.length, 12)
  assert.equal(first.progress.page, 13)
  state.outgoing = undefined
  const last = await next()
  assert.equal(last.done, true)
  assert.equal(last.parts.length, 3)
  assert.equal(last.supplemented, 2)
  assert.deepEqual(seen, Array.from({ length: 15 }, (_, i) => i + 1))
  assert.doesNotMatch(JSON.stringify([first, last]), /PRIVATE|msToken/)
})

test('页码变化但业务行重复、总条数变化、重放失败时不接受残缺报表', async () => {
  await assert.rejects(setup(2, page => body(page, 2, 1)).next(), /sectionPage/)
  await assert.rejects(setup(2, page => body(page, 3)).next(), /sectionPage/)
  await assert.rejects(setup(2, () => ({ st: 3, data: [] })).next(), /sectionResponse/)
})

test('实时商品翻页时名次或金额变化仍能识别重复商品，不能把错页计入总条数', async () => {
  const [source] = sectionPlan({ kind: 'goods', period: '实时' }).sources
  const response = (page, id) => ({ st: 0, page_result: { page_no: page, page_size: 1, total: 3 },
    data: [{ cell_info: { rank_num: page, product_info: { product_info_children: { children: [
      { cell_info: { id: { id_value: { value: { value_str: id } } } } },
    ] } } } }] })
  const fixture = setup(3, page => response(page, page === 3 ? '1234567890123456789' : '1234567890123456788'))
  Object.assign(fixture.item, { source, address: origin + source.path + '?page_no=1&page_size=1',
    body: response(1, '1234567890123456789') })
  await assert.rejects(fixture.next(), /sectionPage/)
})

test('仅一页的商品响应也要核对条数和商品编号，明确的空表可以保存', async () => {
  for (const options of [{ kind: 'goods' }, { kind: 'goods', period: '实时' }, { kind: 'cards' }]) {
    const [source] = sectionPlan(options).sources
    const read = (total, data) => {
      const fixture = setup(1)
      Object.assign(fixture.item, { source, body: { st: 0, page_result: { page_no: 1, page_size: 10, total }, data } })
      return fixture.next()
    }
    const product = { product_id: '0123456789012345678' }
    assert.equal((await read(0, [])).parts[0].total, 0)
    assert.equal((await read(1, [product])).parts[0].total, 1)
    await assert.rejects(read(0, [product]), /sectionPage/)
    await assert.rejects(read(1, [product, { product_id: '2' }]), /sectionPage/)
    await assert.rejects(read(2, [product, product]), /sectionPage/)
    await assert.rejects(read(1, [{}]), /sectionPage/)
  }
})

test('图文榜按作品编号跨页去重，移除本店定位行后再检查，拒绝连续名次掩盖的重复', async () => {
  for (const type of ['引流直播间图文榜', '看后搜图文榜', '图文直接成交榜']) {
    const [source] = sectionPlan({ kind: 'videoRank', filters: { type } }).sources
    const response = (page, id) => {
      const row = { cell_info: { rank: page, arct_video: { graphic: { graphic_id: String(id) } } } }
      const mine = { cell_info: { ...row.cell_info, is_my_rank: { value: { value: 1 } } } }
      return { st: 0, data: { module_data: { GetArtcVideoRank: { compass_general_table_value: {
        page_result: { page_no: page, page_size: 1, total: 3 }, data: [mine, row],
      } } } } }
    }
    const read = duplicate => {
      const fixture = setup(3, page => response(page, duplicate && page === 3 ? 1 : page))
      Object.assign(fixture.item, { source, address: origin + source.path + '?page_no=1&page_size=1', body: response(1, 1) })
      return fixture.next()
    }
    assert.equal((await read(false)).parts[0].ownRanking.length, 1)
    await assert.rejects(read(true), /sectionPage/)
  }
})

test('商品卡和历史商品分页保留长 ID，跨批次和验证恢复后仍检查重复、缺失和多余商品', async () => {
  for (const kind of ['cards', 'goods']) {
    const [source] = sectionPlan({ kind }).sources
    const cell = kind === 'cards' ? 'product' : 'product_info'
    const response = (page, id = page) => ({ st: 0, page_result: { page_no: page, page_size: 1, total: 13 },
      data: [{ cell_info: { [cell]: { product_id_value: { value: { value_str: String(1234567890123456700n + BigInt(id)) } } } } }] })
    for (const last of ['valid', 'duplicate', 'missing', 'extra']) {
      const fixture = setup(13, page => {
        if (page !== 13) return response(page)
        const body = response(page, last === 'duplicate' ? 1 : page)
        if (last === 'missing') body.data[0] = {}
        if (last === 'extra') body.data.push(...response(page, 14).data)
        return body
      })
      Object.assign(fixture.item, { source, address: origin + source.path + '?page_no=1&page_size=1', body: response(1) })
      const first = await fixture.next()
      assert.equal(first.parts.length, 12)
      fixture.state.outgoing = undefined
      if (last === 'valid') {
        let checks = 0
        await assert.rejects(fixture.next(() => {
          if (++checks === 4) throw new Error('verification')
        }), /verification/)
        const result = await fixture.next()
        assert.equal(result.done, true)
        assert.deepEqual(result.parts.map(p => p.page), [13])
      } else await assert.rejects(fixture.next(), /sectionPage/)
    }
  }
})

test('验证发生在批次中间时保留已读取结果，恢复后不重复上传', async () => {
  const { next, state, seen } = setup(4)
  await assert.rejects(next(() => {
    if (state.outgoing.length === 2) throw new Error('verification')
  }), /verification/)
  assert.equal(state.outgoing.length, 2)
  const result = await next()
  assert.deepEqual(result.parts.map(part => part.page), [1, 2, 3, 4])
  assert.deepEqual(seen, [2, 3, 4])
})

test('实时爆品是动态记录，保留原名次并锁定首屏时间戳，拒绝跨快照拼页', async () => {
  const real = (page, timestamp) => ({ st: 0, data: {
    data_result: [{ rank: page === 1 ? 194 : 72, product_id: String(page) }],
    page_result: { page_no: page, page_size: 1, total: 2 }, timestamp,
  } })
  function sample(timestamp) {
    const fixture = setup(2, (page, params) => {
      assert.equal(params.get('timestamp'), '1797103835')
      return real(page, timestamp)
    })
    fixture.item.source.rank = fixture.item.source.now = true
    fixture.item.address += '&timestamp=0'
    fixture.item.body = real(1, 1797103835)
    return fixture.next()
  }
  const result = await sample(1797103835)
  assert.deepEqual(result.parts.map(p => p.data.data_result[0].rank), [194, 72])
  await assert.rejects(sample(1797103836), /sectionPage/)
})
