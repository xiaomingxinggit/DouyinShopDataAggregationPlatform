import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { sectionPlan } from '../compass/sources.mjs'
import { presetRange } from '../compass/report.mjs'
import { querySectionPage } from '../compass/section-page.mjs'
import { dateFields } from '../compass/page.mjs'

const origin = 'https://reports.invalid'
const name = '模拟店'
const opts = { origin, auto: true, expected: name, shopIds: { [name]: 'test' }, session: 'test-collector' }
const date = preset => dateFields({ ...presetRange(preset), preset })
const header = '<div id="compass-shop-header"><div class="ecom-dropdown-trigger"><span>模拟店</span></div></div>'
const trigger = "fetch('/ecomauth/loginv1/get_account_info')"

async function fixture(t, body, responder, wrongIdentity = false) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const requests = []
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/ecomauth/loginv1/get_account_info') {
      const changed = typeof wrongIdentity === 'function' ? wrongIdentity() : wrongIdentity
      return route.fulfill({ json: { st: 0, data: { account_name: name, account_id: changed ? 'wrong' : 'test' } } })
    }
    if (url.pathname.startsWith('/shop')) return route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + header + body,
    })
    requests.push([req.method(), url.pathname, Object.fromEntries(url.searchParams)])
    return route.fulfill({ json: responder(url, req) })
  })
  return { page, requests }
}

test('首页收支只读当前店的独立接口，避免归档经营数据与动态凭据', async t => {
  const plan = sectionPlan({ kind: 'income' })
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...date('实时'), operate_type: '0', token: 'PRIVATE', select_ad_cost: 'ad_costed_amt' })
  const body = `<h1>收支概况</h1>
    <div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active"><span>实时</span></div></div>
    <div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active"><span>全店</span></div></div>
    <script>${trigger};fetch('/compass_api/shop/common/homepage/core_index_v3');fetch('${path}?${params}')</script>`
  const { page } = await fixture(t, body, url => ({ st: 0, data: {
    module_data: { homepage_core_index: { compass_general_multi_index_card_value: {
      data: [{ income_amt: { index_value: { value: { value: 8100, unit: 3 } } }, cost_amt: { index_value: { value: { value: 0, unit: 3 } } } }],
    } } }, token: 'PRIVATE', url: 'https://example.com/PRIVATE', endpoint: url.pathname,
  } }))
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, JSON.stringify(result.error))
  assert.equal(result.shop, name)
  assert.equal(result.parts.length, 1)
  assert.equal(result.parts[0].path, path)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|core_index_v3\?/)
})

test('批次交付前登录身份已变，页头仍显示原店也不能返回本批数据', async t => {
  const plan = sectionPlan({ kind: 'income' })
  const params = new URLSearchParams({ ...date('实时'), operate_type: '0' })
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">实时</div></div>
    <div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">全店</div></div>
    <script>${trigger}.then(()=>fetch('${plan.sources[0].path}?${params}'))</script>`
  let changed = false
  const { page } = await fixture(t, body, () => {
    changed = true
    return { st: 0, data: [{ name: '另一店铺' }] }
  }, () => changed)
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, 'outside')
  assert.equal(result.parts, undefined)
  assert.equal(page.context()[Symbol.for(opts.session)], undefined)
})

test('视频达人榜切换到短视频带货榜，过滤不匹配类目与账号，按同一请求取齐分页', async t => {
  const plan = sectionPlan({ kind: 'creatorRank' })
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...date('近7天'), industry_id: '16', category_id: '1000000957,1000000961',
    page_no: '1', page_size: '2', rank_identity: 'video_author_rank_v2', content_type: '2', account_type: '0', msToken: 'PRIVATE' })
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">带货总榜</div>
    <button id="rank" class="aurora-tabs-tab">短视频带货榜</button></div>
    <div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <div class="aurora-cascader">鞋靴箱包 / 鞋靴 / 女鞋</div>
    <div class="tagList-x"><div class="tagItem-x activeItem-y">全部</div><div>自营账号</div></div>
    <script>${trigger}
      document.getElementById('rank').onclick = event => {
        if (!event.isTrusted) return
        event.target.classList.add('aurora-tabs-tab-active')
        const endpoint = '${path}?${params}'
        fetch(endpoint.replace('0961', '0962'))
        fetch(endpoint.replace('account_type=0', 'account_type=1'))
        fetch(endpoint)
      }
    </script>`
  const { page, requests } = await fixture(t, body, url => {
    const page_no = Number(url.searchParams.get('page_no'))
    const valid = url.searchParams.get('category_id')?.endsWith('0961') && url.searchParams.get('account_type') === '0'
    return { st: 0, data: (page_no === 1 ? [1, 2] : [3]).map(rank => ({
      row: { rank: { index_values: { value: { value: rank } } }, author_name: valid ? '商品达人' : '错误榜单' },
    })), page_result: { page_no, page_size: 2, total: 3 } }
  })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, JSON.stringify(result.error))
  assert.equal(result.parts.length, 2)
  assert.deepEqual(result.parts.map(part => part.page), [1, 2])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|错误榜单/)
  assert.equal(requests.filter(([,, q]) => q.page_no === '2').length, 1)
  assert.equal(requests.at(-1)[2].msToken, undefined)
})

test('未授权登录、验证码、关闭页面分别停止、保留验证现场、终止', async t => {
  const plan = sectionPlan({ kind: 'income' })
  const { page } = await fixture(t, `<div id="captcha_container" style="width:80px;height:50px">请验证</div><script>${trigger}</script>`, () => ({}))
  const first = await querySectionPage(page, { ...opts, plan })
  assert.equal(first.error, 'verification')
  await page.close()
  assert.equal((await querySectionPage(page, { ...opts, plan, resume: true })).error, 'closed')
  const other = await fixture(t, '<script>' + trigger + '</script>', () => ({}), true)
  assert.equal((await querySectionPage(other.page, { ...opts, plan })).error, 'outside')
})

test('从更多选择大促活动，只保存所选活动 ID 对应的请求', async t => {
  const plan = sectionPlan({ kind: 'videoRank', period: '大促', filters: { campaign: '双11' } })
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...plan.sources[0].fixed, date_type: '100', page_no: '1', page_size: '20',
    begin_date: '2025/10/15 00:00:00', end_date: '2025/11/11 00:00:00' })
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">视频销量榜</div></div>
    <div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab">近7天</button><button>更多</button></div>
    <div class="aurora-cascader">鞋靴箱包 / 鞋靴 / 女鞋</div>
    <div class="tagList-x"><div class="activeItem-y">自营</div></div>
    <div class="aurora-dropdown"><button onclick="document.querySelector('.aurora-select-dropdown').hidden=false">大促</button></div>
    <div class="aurora-select-dropdown" hidden><button class="aurora-select-item-option">年终季</button>
    <button class="aurora-select-item-option" id="sale">2025双11大促<br>10/15-11/11</button></div>
    <script>${trigger};fetch('/compass_api/config_center/data_range_v2?data_type=video_rank');
    document.getElementById('sale').onclick=()=>{fetch('${path}?${params}&activity_id=111');fetch('${path}?${params}&activity_id=222')}</script>`
  const { page } = await fixture(t, body, url => url.pathname.endsWith('/data_range_v2')
    ? { st: 0, data: { activity_info: [{ project_name: '年终季', project_id: 222 }, { project_name: '2025双11大促', project_id: 111 }] } }
    : { st: 0, data: [{ rank: 1, label: url.searchParams.get('activity_id') }], page_result: { page_no: 1, page_size: 20, total: 1 } })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.equal(result.parts[0].data[0].label, '111')
  assert.equal(result.parts[0].campaign, '2025双11大促')
  assert.deepEqual([result.from, result.to], ['2025-10-15', '2025-11-11'])
})

for (const refresh of [true, false]) test('商品卡全选后' + (refresh ? '使用页面的新响应' : '未自动刷新时重放一次') + '，再次全选时不打开抽屉', async t => {
  const plan = sectionPlan({ kind: 'cards' })
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...date('近7天'), ...plan.sources[0].fixed })
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">近7天</div></div>
    <div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">全部</div></div>
    <button id="show">指标配置</button>
    <div class="cp-index-config-drawer" hidden>
      <div><label><input type="checkbox" id="all">全选</label>
      <div class="aurora-checkbox-group">
        <label><input type="checkbox" value="pay_amt" checked>金额</label>
        <label><input type="checkbox" value="pay_cnt" id="missing">件数</label>
        <label><input type="checkbox" value="blocked" disabled>当前店铺不可用</label>
      </div></div>
      <button id="save">确定</button>
    </div>
    <script>${trigger};
      const drawer = document.querySelector('.cp-index-config-drawer')
      const fetchList = () => fetch('${path}?${params}')
      fetch('/compass_api/config_center/shop/index_config?scene_identity=shop_product_card_list_index')
      fetchList()
      document.getElementById('show').onclick = () => { fetch('/test/open'); drawer.hidden = false }
      document.getElementById('all').onchange = e => { document.getElementById('missing').checked = e.target.checked }
      document.getElementById('save').onclick = async () => {
        if (!document.getElementById('missing').checked) return
        await fetch('/test/save')
        drawer.hidden = true
        if (${refresh}) fetchList()
      }
    </script>`
  const metrics = [{ index_code: 'pay_amt', index_name: '金额' }, { index_code: 'pay_cnt', index_name: '件数' }]
  let saved = 0
  const { page, requests } = await fixture(t, body, url => {
    if (url.pathname.endsWith('/index_config')) return { st: 0, data: {
      index_group_list: [{ index_list: [...metrics, { index_code: 'blocked', disabled: true }] }], selected_index_list: metrics.slice(0, saved ? 2 : 1),
    } }
    if (url.pathname === '/test/save') saved++
    return { st: 0, data: [{ pay_amt: 5, ...saved ? { pay_cnt: 2 } : {} }] }
  })
  for (let i = 0; i < 2; i++) {
    const result = await querySectionPage(page, { ...opts, plan })
    assert.equal(result.error, undefined, result.part)
    assert.equal(result.parts.length, 1)
    assert.equal(result.parts[0].data[0].pay_cnt, 2)
  }
  assert.equal(saved, 1)
  assert.equal(requests.filter(([, url]) => url === path).length, 3)
  assert.equal(requests.filter(([, path]) => path === '/test/open').length, 1)
})

for (const kind of ['goods', 'cards']) test(kind + ' 用真实搜索框查询，分页沿用关键字，排除默认列表和错词', async t => {
  const plan = sectionPlan({ kind, filters: { keyword: '短靴 36' } })
  const key = kind === 'goods' ? 'key_word' : 'search_word'
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...date('近7天'), page_no: '1', page_size: '1', product_tab: '0', only_abnormal: 'false',
    ...kind === 'goods' ? { sale_type: '1', terminal_type: '0', content_type: '1', only_drop_gmv: 'false', only_drop_product_show: 'false' }
      : { product_status: '0' } })
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <button class="aurora-tabs-tab aurora-tabs-tab-active">商品列表</button>
    <button class="aurora-tabs-tab aurora-tabs-tab-active">全部</button><button class="aurora-tabs-tab">品类列表</button>
    <input placeholder="可搜索商品名称/ID">
    <script>${trigger}
      const url='${path}?${params}'
      fetch(url)
      fetch('/compass_api/config_center/shop/index_config?scene_identity=shop_product_card_list_index')
      document.querySelector('input').onkeydown=event=>{
        if (!event.isTrusted || event.key!=='Enter') return
        fetch(url+'&${key}='+encodeURIComponent(event.target.value))
        fetch(url+'&${key}=old')
      }
    </script>`
  const { page } = await fixture(t, body, url => {
    const selected = [{ index_code: 'pay_amt' }]
    if (url.pathname.endsWith('/index_config')) return { st: 0, data: {
      index_group_list: [{ index_list: selected }], selected_index_list: selected,
    } }
    const page_no = Number(url.searchParams.get('page_no'))
    return { st: 0, page_result: { page_no, total: 2, page_size: 1 },
      data: [{ product_name: url.searchParams.get(key), product_id: String(page_no) }] }
  })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(p => p.data[0].product_name), ['短靴 36', '短靴 36'])
})

test('商品实时 TOP20 切换带竖线的页签，按结果中的商品编号核对载体明细', async t => {
  const plan = sectionPlan({ kind: 'goods', period: '实时', filters: { type: '全店成交TOP20', keyword: '短靴' } })
  const params = new URLSearchParams(date('实时'))
  const body = `<button class="aurora-tabs-tab aurora-tabs-tab-active">商品列表</button>
    <div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab" id="now">实时</button></div>
    <div id="live" hidden><button class="aurora-tabs-tab" id="top">全店 | 成交TOP20</button>
      <input placeholder="可搜索商品名称/ID"></div>
    <script>${trigger}
      const list='/compass_api/shop/common/homepage/product_list?${params}&page_no=1&page_size=10&product_rank_type='
      const content='/compass_api/shop/common/homepage/product_content_list?${params}&product_id='
      document.querySelector('#now').onclick=()=>{
        document.querySelector('#live').hidden=false
        fetch(list+'shop_all_product');fetch(content+'11')
      }
      let type='shop_all_product'
      document.querySelector('#top').onclick=()=>{type='shop_top_product';fetch(list+type)}
      document.querySelector('input').onkeydown=e=>{
        if(e.key==='Enter'){
          fetch(list+type+'&query_condition='+encodeURIComponent(e.target.value))
          fetch(content+'22');fetch(content+'33')
        }
      }
    </script>`
  const { page } = await fixture(t, body, url => {
    if (url.pathname.endsWith('/product_content_list')) return { st: 0, data: [{ product_id: url.searchParams.get('product_id') }] }
    const item = { id: { id_value: { value: { value_str: '22' } } }, name: { name_value: { value: { value_str: '短靴' } } } }
    return { st: 0, page_result: { page_no: 1, page_size: 10, total: 1 },
      data: [{ cell_info: { product_info: { product_info_children: { children: [{ cell_info: item }] } } } }] }
  })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(p => p.variant), [{}, { product_id: '22' }])
  assert.equal(result.parts[1].data[0].product_id, '22')
})

for (const switched of [false, true]) test('直播列表和数据概览' + (switched
  ? '同名账号的编号不一致时停止采集' : '都选择指定账号，只保存对应编号的响应'), async t => {
  const plan = sectionPlan({ kind: 'live', period: '近7天', filters: { author: '自营小店' } })
  const params = new URLSearchParams(date('近7天'))
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <button class="aurora-tabs-tab aurora-tabs-tab-active">直播间列表</button>
    <button class="aurora-tabs-tab" onclick="summary=true;input.value='';request('')">数据概览</button>
    <div class="aurora-select">全部账号（自营和合作）</div>
    <div class="aurora-select"><input type="search" placeholder="请选择账号"></div>
    <div class="aurora-select-dropdown" hidden><div class="aurora-select-item-option">自营小店</div></div>
    <script>${trigger}
      const base='/compass_api/shop/live/live_overview/'
      const input=document.querySelector('input')
      const dropdown=document.querySelector('.aurora-select-dropdown')
      let summary=false
      function request(id){
        const path=summary?'core_index?${params}&account_type=0':'live_room_detail_v2?${params}&a_type=-1'
        fetch(base+path+(id?'&author_id='+id:''))
      }
      request('')
      input.oninput=async ()=>{
        await fetch(base+'author_list_v2?account_type=0&keyword='+encodeURIComponent(input.value))
        dropdown.hidden=false
      }
      dropdown.onclick=()=>{dropdown.hidden=true;request('1234567890123456789');request('88');request('')}
    </script>`
  let lookups = 0
  const { page, requests } = await fixture(t, body, url => {
    if (url.pathname.endsWith('/author_list_v2')) return { st: 0, data: { module_data: { author_data: {
      compass_general_table_value: { data: [{ cell_info: { author_info: { author: {
        nick_name: '自营小店', author_id: switched && ++lookups === 2 ? '88' : '1234567890123456789', cover_url: 'PRIVATE' } } } }] },
    } } } }
    return { st: 0, data: [{ author: url.searchParams.get('author_id') }] }
  })
  const result = await querySectionPage(page, { ...opts, plan })
  if (switched) return assert.equal(result.error, 'sectionAuthor')
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(p => p.data[0].author), ['1234567890123456789', '1234567890123456789'])
  assert.equal(requests.filter(([, path, q]) => path.endsWith('/author_list_v2') && q.keyword === '自营小店').length, 2)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|author_list_v2/)
})

for (const duplicate of [false, true]) test('直播复盘' + (duplicate ? '拒绝同名账号' : '沿用匹配账号，切换商品范围并核对编号'), async t => {
  const plan = sectionPlan({ kind: 'review', filters: { author: '自营小店', range: '不限' } })
  const params = new URLSearchParams(date('近7天'))
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <div class="aurora-select">自营小店</div>
    <button class="aurora-select" onclick="document.querySelector('.aurora-select-dropdown').hidden=false">模拟店的商品</button>
    <div class="aurora-select-dropdown" hidden><button onclick="load(1,42);load(1,99)">不限</button></div>
    <script>${trigger}
      fetch('/compass_api/shop/live/live_review/account_list')
      function load(scope,id){fetch('/compass_api/content_live/shop/live_review/account_overview?${params}&data_range='+scope+'&author_id='+id)}
      load(0,42)
    </script>`
  const { page } = await fixture(t, body, url => url.pathname.endsWith('/account_list')
    ? { st: 0, data: { author_list: (duplicate ? ['42', '43'] : ['42']).map(author_id => ({ author_id, author_name: '自营小店' })) } }
    : { st: 0, data: [{ author: url.searchParams.get('author_id') }] })
  const result = await querySectionPage(page, { ...opts, plan })
  if (duplicate) return assert.equal(result.error, 'sectionAuthor')
  assert.equal(result.error, undefined, result.part)
  assert.equal(result.parts[0].data[0].author, '42')
})

test('竞店对比遍历展示指标，以接口的 index 和渠道拆分结果', async t => {
  const plan = sectionPlan({ kind: 'shopCompare' })
  const self = plan.sources[0].path
  const channel = plan.sources.find(v => v.title === '渠道对比').path
  const params = new URLSearchParams(date('近7天'))
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">近7天</div></div>
    <div class="tagList-X"><button class="activeItem-Y">商品点击人数</button>
    <button onclick="get('amt')">用户支付金额</button><button onclick="get('ratio')">点击成交转化率</button></div>
    <script>${trigger};fetch('${self}?${params}');
      function get(index) { fetch('${channel}?${params}&index='+index) }
      get('click')
    </script>`
  const { page } = await fixture(t, body, () => ({ st: 0, data: [{ id: 1 }] }))
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined)
  const channels = result.parts.filter(v => v.path === channel)
  assert.deepEqual(channels.map(v => v.variant.index).sort(), ['amt', 'click', 'ratio'])
})

test('退款时间、阶段和趋势切换后排除早先的支付口径、未限定阶段和其他趋势', async t => {
  const plan = sectionPlan({ kind: 'refund', filters: { time: '按退款时间口径', stage: '已收货退款', trend: '退款订单数' } })
  const base = '/compass_api/shop/trade/refund_analyse_v2/'
  const params = new URLSearchParams({ ...date('近7天'), sale_type: '0', content_type: '0' })
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <button class="aurora-select" onclick="openMenu(0)">按支付时间口径</button>
    <button class="aurora-select" onclick="openMenu(1)">全部退款阶段</button>
    <button class="aurora-select" onclick="openMenu(2)">退款金额</button>
    <div class="aurora-select-dropdown" hidden><button onclick="choose(0)">按退款时间口径</button></div>
    <div class="aurora-select-dropdown" hidden><button onclick="choose(1)">已收货退款</button></div>
    <div class="aurora-select-dropdown" hidden><button onclick="choose(2)">退款订单数</button></div>
    <script>${trigger}
      const menus=document.querySelectorAll('.aurora-select-dropdown')
      function openMenu(n){menus[n].hidden=false}
      function overview(time,trend){
        fetch('${base}analyse_overview?${params}&refund_stage_type=-1&refund_time_type='+time+'&trend_index_name='+trend)
      }
      function products(stage){
        fetch('${base}product_rank_list?${params}&refund_time_type=1&refund_stage_type='+stage)
      }
      overview(0,'refund_amt')
      fetch('${base}rank_list?${params}&price_bin=不限&refund_time_type=0&rank_type=2')
      function choose(n){
        menus[n].hidden=true
        if(n===0){overview(1,'refund_amt');products(-1)}
        if(n===1){products(3);products(-1)}
        if(n===2){overview(1,'refund_cnt');overview(0,'refund_cnt');overview(1,'refund_amt')}
      }
    </script>`
  const { page } = await fixture(t, body, url => ({ st: 0, data: [Object.fromEntries(url.searchParams)] }))
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(p => p.title), ['退款概览', '退款商品'])
  assert.equal(result.parts[0].data[0].trend_index_name, 'refund_cnt')
  assert.equal(result.parts[1].data[0].refund_stage_type, '3')
  assert.ok(result.parts.every(p => p.data[0].refund_time_type === '1'))
})

test('投放视角、结算口径和效果榜分别匹配其分区，切换后的首屏旧请求不能覆盖结果', async t => {
  const plan = sectionPlan({ kind: 'settlement', filters: { time: '退款时间', view: '看店铺绑定', type: '效果榜' } })
  const params = new URLSearchParams({ ...date('近7天'), operate_type: '0' })
  const path = name => plan.sources.find(s => s.title === name).path
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <div class="tagList-a"><button class="activeItem-b">不限</button><button>商品卡</button></div>
    <div class="tagList-b"><button class="activeItem-a">不限</button><button>非投放时段</button></div>
    <button class="aurora-select" onclick="document.querySelector('.aurora-select-dropdown').hidden=false">支付时间</button>
    <div class="aurora-select-dropdown" hidden><button onclick="this.parentElement.hidden=true;income(2)">退款时间</button></div>
    <button class="aurora-tabs-tab" onclick="ad(1);ad(2)">看店铺绑定</button>
    <div class="aurora-cascader">鞋靴箱包 / 鞋靴 / 女鞋</div>
    <div class="tagList-c"><button>跑量榜</button><button onclick="rank(0);rank(1)">效果榜</button></div>
    <script>${trigger}
      function income(type){fetch('${path('收支分析')}?${params}&content_type=0&traffic_channel=1&refund_type='+type)}
      function ad(view){fetch('${path('投放分析')}?${params}&ad_view='+view)}
      function rank(type){fetch('${path('投放榜单')}?${params}&industry_id=16&category_id=1000000957,1000000961&ad_view=1&rank_type='+type)}
      income(1);ad(2)
    </script>`
  const { page } = await fixture(t, body, url => ({ st: 0, data: [Object.fromEntries(url.searchParams)] }))
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(p => p.title), ['收支分析', '投放分析', '投放榜单'])
  const [income, ad, rank] = result.parts.map(p => p.data[0])
  assert.deepEqual([income.refund_type, ad.ad_view, rank.rank_type], ['2', '1', '0'])
})

test('类目爆款遍历女鞋子类，不接受未带女鞋子类 ID 的首屏请求', async t => {
  const plan = sectionPlan({ kind: 'chance', filters: { type: '类目爆款分析' } })
  const path = plan.sources[0].path
  const params = new URLSearchParams({ ...date('近7天'), ...plan.sources[0].fixed, analysis_type: '3' })
  const body = `<div class="aurora-tabs-nav-list"><div class="aurora-tabs-tab aurora-tabs-tab-active">近7天</div></div>
    <div class="aurora-tabs-tab aurora-tabs-tab-active">类目爆款分析</div>
    <div class="tagList-q"><button class="activeItem-x">全店</button></div>
    <button class="aurora-cascader" onclick="document.getElementById('levels').hidden=false">鞋靴箱包 / 鞋靴 / 女鞋 / 拖鞋</button>
    <div id="levels" hidden>
      <div class="aurora-cascader-menu"><button>鞋靴箱包</button></div>
      <div class="aurora-cascader-menu"><button>鞋靴</button></div>
      <div class="aurora-cascader-menu"><button>女鞋</button></div>
      <div class="aurora-cascader-menu">
        <button class="aurora-cascader-menu-item" onclick="pick(1,this)">拖鞋</button>
        <button class="aurora-cascader-menu-item" onclick="pick(2,this)">单鞋</button>
        <button class="aurora-cascader-menu-item aurora-cascader-menu-item-disabled" disabled>已停用</button>
      </div>
    </div>
    <script>${trigger};fetch('/compass_api/config_center/category/cate_list');
    const endpoint='${path}?${params}'
    function pick(id,el) {
      document.querySelector('.aurora-cascader').textContent='鞋靴箱包 / 鞋靴 / 女鞋 / '+el.textContent
      document.getElementById('levels').hidden=true
      fetch(endpoint+'&leaf_category_id='+id)
    }
    fetch(endpoint);fetch(endpoint+'&leaf_category_id=1');fetch(endpoint+'&leaf_category_id=9')
    </script>`
  const women = { cate_id: '1000000961', cate_name: '女鞋', children: ['拖鞋', '单鞋', '已停用'].map((cate_name, i) =>
    ({ cate_name, cate_id: String(i + 1) })) }
  const { page } = await fixture(t, body, url => url.pathname.endsWith('/cate_list')
    ? { st: 0, data: { cate_list: [{ cate_id: '16', children: [{ cate_id: '1000000957', children: [women] }] }] } }
    : { st: 0, data: [{ name: url.searchParams.get('leaf_category_id') }] })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(result.parts.map(v => [v.categoryName, v.data[0].name]), [['拖鞋', '1'], ['单鞋', '2']])
})

for (const resume of [false, true]) test((resume ? '分页验证回来后' : '普通分页继续前') +
  '重新核对店铺编号，拒绝旧页同名但身份已变的连接', async t => {
  const plan = sectionPlan({ kind: 'income' })
  const { page } = await fixture(t, '<script>' + trigger + '</script>', () => ({}), true)
  await page.goto(origin + plan.path)
  const key = Symbol.for(opts.session)
  page.context()[key] = { shop: page, auto: true, expected: name, kind: plan.kind, queue: [], outgoing: [],
    date: { from: '2026-07-03', to: '2026-07-03' } }
  const result = await querySectionPage(page, { ...opts, plan, resume, next: true })
  assert.equal(result.error, 'outside')
  assert.equal(page.context()[key], undefined)
})

test('应季日历只读取女鞋类目，按原月份和时间口径重放 POST，不发送动态字段', async t => {
  const plan = sectionPlan({ kind: 'chance', filters: { type: '应季日历' } })
  const top = plan.sources[0].path
  const list = plan.sources.find(v => v.title === '应季热搜词').path
  const body = `<div class="aurora-tabs-tab aurora-tabs-tab-active">应季日历</div>
    <button class="listItemTitle-a" onclick="get(1)">单鞋</button>
    <button class="listItemTitle-a" onclick="get(9)">其他类目</button>
    <script>${trigger};
      function send(path,data) {
        return fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,_lid:'PRIVATE'})})
      }
      send('${top}',{month:12,scene:1})
      function get(category_id) {send('${list}', {month:12,category_id,days_type:2,page:{current:1,page_size:2}})}
      get(9)
    </script>`
  let replay
  const { page } = await fixture(t, body, (url, req) => {
    if (url.pathname === top) return { code: 0, data: { month: 12, categories: [
      { category_id_path: ['1000000957','1000000961','1'], category_name_path: ['鞋靴','女鞋','单鞋'] },
      { category_id_path: ['1000000957','1000000969','9'], category_name_path: ['鞋靴','其他类目'] },
    ] } }
    const post = req.postDataJSON()
    if (post.page.current === 2) replay = post
    return { code: 0, data: post.page.current === 1 ? [{ v: 1 }, { v: 2 }] : [{ v: 3 }], total: 3, data_biz_month: 12 }
  })
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.deepEqual(replay, { month: 12, category_id: 1, days_type: 2, page: { current: 2, page_size: 2 } })
  assert.doesNotMatch(JSON.stringify(result), /其他类目|PRIVATE/)
  assert.equal(result.parts.length, 3)
  assert.equal(result.parts[1].variant.month, '12')
  assert.equal(plan.period, '日历默认月份')
})

for (const [type, rank] of [['引流直播间图文榜', '2'], ['看后搜图文榜', '3']]) {
  test(type + '切换到自营，只保留本榜单及女鞋对应的数据', async t => {
    const plan = sectionPlan({ kind: 'videoRank', filters: { type } })
    const path = plan.sources[0].path
    const params = new URLSearchParams({ ...date('近7天'), page_no: '1', page_size: '10',
      industry_id: '16', category_id: '1000000957,1000000961', rank_type: rank, cart_type: '-1' })
    const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
      <div class="aurora-cascader">鞋靴箱包 / 鞋靴 / 女鞋</div>
      <button class="aurora-tabs-tab" id="show">${type}</button>
      <div id="options" hidden>
        <div class="tagList-a"><button class="activeItem-a">全部</button><button id="own">自营</button><button>合作</button></div>
        <div class="tagList-b"><button class="activeItem-b">全部</button><button>挂车</button><button>非挂车</button></div>
      </div>
      <script>${trigger}
        const url='${path}?${params}&account_type='
        document.querySelector('#show').onclick=e=>{
          e.target.classList.add('aurora-tabs-tab-active')
          document.querySelector('#options').hidden=false
          fetch(url+'0')
        }
        document.querySelector('#own').onclick=e=>{
          if(!e.isTrusted)return
          fetch(url+'1')
          fetch(url.replace('0961','0962')+'1')
          fetch(url.replace('rank_type=${rank}','rank_type=1')+'1')
          fetch(url+'0')
        }
      </script>`
    const { page, requests } = await fixture(t, body, url => ({ st: 0, page_result: { page_no: 1, page_size: 10, total: 1 },
      data: [{ rank: 1, graphic_id: '7654321098765432100', ...Object.fromEntries(url.searchParams) }] }))
    const result = await querySectionPage(page, { ...opts, plan })
    assert.equal(result.error, undefined, result.part)
    assert.equal(requests.length, 5)
    assert.equal(result.parts.length, 1)
    const [row] = result.parts[0].data
    assert.deepEqual([row.rank_type, row.category_id, row.account_type], [rank, '1000000957,1000000961', '1'])
  })
}

test('重进已选的看后搜视频榜没有行业控件，保留平台范围并拒绝电商子集', async t => {
  const plan = sectionPlan({ kind: 'videoRank', filters: { type: '看后搜视频榜' } })
  const params = new URLSearchParams({ ...date('近7天'), page_no: '1', page_size: '20', rank_data_type: '1' })
  const endpoint = plan.sources[0].path + '?' + params
  const body = `<div class="aurora-tabs-nav-list"><button class="aurora-tabs-tab aurora-tabs-tab-active">近7天</button></div>
    <button class="aurora-tabs-tab aurora-tabs-tab-active">看后搜视频榜</button>
    <div class="tagList-a"><button class="activeItem-a">全部</button><button>电商</button><button>非电商</button></div>
    <script>${trigger};fetch('${endpoint}');fetch('${endpoint}&is_ecom=1')</script>`
  const { page } = await fixture(t, body, url => ({ st: 0,
    page_result: { page_no: 1, page_size: 20, total: 1 }, data: [{ rank: 1, scope: url.searchParams.get('is_ecom') ?? '全部' }] }))
  const result = await querySectionPage(page, { ...opts, plan })
  assert.equal(result.error, undefined, result.part)
  assert.equal(result.parts[0].data[0].scope, '全部')
  assert.match(result.warnings[0], /平台范围/)
})
