// 独立无头 Chrome，仅替代 CLI 进程和罗盘站点。run-code 执行真实序列化后的采集逻辑。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { withChrome } from '../compass/chrome.mjs'
import { rankTarget } from '../compass/rank-page.mjs'
import { rankingCsv } from '../compass/ranking.mjs'
import { origin } from '../compass/report.mjs'
import { shopIds, shopNames } from '../compass/shops.mjs'
import { runCompass } from '../compass/task.mjs'
import { assertNoReportFiles, storedReports } from './storage.e2e.mjs'

const shop = shopNames[1]
const category = '鞋靴箱包 / 鞋靴 / 女鞋'

function dates({ from, to, dateType }) {
  const day = value => value.replaceAll('-', '/') + ' 00:00:00'
  return { begin_date: day(from), end_date: day(to), date_type: dateType }
}

function fixture(product, path, source, initialCategory) {
  const wrong = { ...source, category_id: source.category_id + ',123', fixture: 'PRIVATE-wrong' }
  const urls = [wrong, source].map(params => path + '?' + new URLSearchParams(params))
  const tabs = ['实时', '近1天', '近7天', '近30天'].map(name =>
    '<button class="aurora-tabs-tab' + (name === (product ? '实时' : '近7天') ? ' aurora-tabs-tab-active' : '') +
    '"><span>' + name + '</span></button>').join('')
  return `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
    <header id="compass-shop-header">
      <button class="ecom-dropdown-trigger"><span id="shop"></span></button>
      <button class="ecom-dropdown-trigger" id="menu">商品卡</button>
      <div hidden class="ecom-dropdown"><button>商家榜单</button><button>商品榜单</button></div>
    </header>
    <main hidden>
      <div class="aurora-tabs-tab aurora-tabs-tab-active"><span>${product ? '商品卡榜' : '总榜'}</span></div>
      <button class="aurora-cascader">${initialCategory}</button>
      <div id="dates">${tabs}</div>
      ${['鞋靴箱包', '鞋靴', '女鞋', '高跟鞋'].map(name =>
        '<div class="aurora-cascader-menu" hidden><button>' + name + '</button></div>').join('')}
    </main>
    <div class="ws-arrival-modal-root">
      <div class="ws-arrival-modal-mask" style="position:fixed;inset:0;z-index:1200;background:rgba(0,0,0,.45)"></div>
      <div class="ws-arrival-modal-wrap" style="position:fixed;inset:0;z-index:1200">
        <section class="ws-arrival-modal" role="dialog" aria-modal="true">
          <div class="ws-arrival-modal-content" style="width:420px;margin:15vh auto;background:white">
            <button class="ws-arrival-modal-close" aria-label="关闭弹窗">×</button>
            <h2>商品信息不一致请在7天内修改</h2><button>查看详情</button><button>知道了</button>
          </div>
        </section>
      </div>
    </div>
    <script>
      const get = url => fetch(url, { headers: { 'x-fixture': 'ui' } }).then(r => r.json())
      get('/ecomauth/loginv1/get_account_info?login_source=compass').then(({ data }) => {
        document.querySelector('#shop').textContent = data.account_name
      })
      async function loadRank() {
        // 先送达同一接口、同一周期但多了第四级的响应。
        for (const url of ${JSON.stringify(urls)}) await get(url)
      }
      const dropdown = document.querySelector('.ecom-dropdown')
      document.querySelector('#menu').onmouseenter = () => {
        if (document.querySelector('.ws-arrival-modal-mask, .ws-arrival-modal-wrap, .ws-arrival-modal')) {
          throw new Error('榜单入口前仍有商品信息弹窗或遮罩')
        }
        dropdown.hidden = false
      }
      dropdown.onclick = event => {
        const product = event.target.textContent === '商品榜单'
        history.pushState(null, '', '/shop/chance/merchandise-' + (product ? 'product' : 'shop') + '-rank')
        dropdown.hidden = true
        document.querySelector('main').hidden = false
        if (!product) loadRank()
      }
      const cascader = document.querySelector('.aurora-cascader')
      const levels = [...document.querySelectorAll('.aurora-cascader-menu')]
      cascader.onclick = () => { levels[0].hidden = false }
      levels.forEach((level, i) => {
        level.onmouseenter = () => {
          if (i !== 2) record('悬停' + level.textContent)
          if (levels[i + 1]) levels[i + 1].hidden = false
        }
      })
      levels[2].onclick = () => {
        cascader.textContent = '${category}'
        for (const level of levels) level.hidden = true
      }
      // 商品实时已选但命中缓存，进入页面、切类目和重复点击均不触发目标 GET。
      for (const button of document.querySelectorAll('#dates button')) button.onclick = () => {
        const active = document.querySelector('#dates .aurora-tabs-tab-active')
        if (active === button) return
        active.classList.remove('aurora-tabs-tab-active')
        button.classList.add('aurora-tabs-tab-active')
        if (button.textContent === '近1天' && cascader.textContent === '${category}') loadRank()
      }
      document.addEventListener('click', event => {
        const button = event.target.closest('button')
        if (button) record(event.isTrusted ? button.textContent : '非真实点击')
      }, true)
    </script>`
}

function rankData(product, total, pageSize, pageNo, valid) {
  const page_result = { page_no: pageNo, page_size: pageSize, total }
  const start = (pageNo - 1) * pageSize
  const ranks = Array.from({ length: Math.min(total - start, pageSize) }, (_, i) => start + i + 1)
  const name = rank => valid ? (product ? '商品' : '商家') + rank : 'PRIVATE-干扰数据'
  if (product) {
    return { page_result, data_head: [{ index_display: '用户支付金额', index_name: 'pay_amt' }],
      card_list: ranks.map(rank => ({
        rank, product_info: { name: name(rank), id: String(1000 + rank), price_bin: '¥20-¥30' },
        shop_info: { shop_name: '鞋店', shop_id: '33' }, promote: { unit: 'nan' },
        pay_amt: { value_range: [{ unit: 'price', value: rank * 100 }, { unit: 'price', value: rank * 200 }] },
      })) }
  }
  const data = ranks.map(rank => ({ cell_info: {
    is_self: { value: { unit: 5, value: 0 } }, rank: { index_values: { value: { unit: 5, value: rank } } },
    shop: { shop: { shop_name: name(rank), shop_id: String(1000 + rank) } },
    pay_amt: { index_values: { value: { unit: 3, value: rank * 100 } } },
  } }))
  data.unshift({ cell_info: { is_self: { value: { unit: 5, value: 1 } } } })
  return { module_data: { search_shop_rank: { compass_general_table_value: { page_result, data } } } }
}

async function runFlow(t, query, initialCategory = category) {
  const product = query.kind === 'product'
  const total = product ? 21 : 200
  const pageSize = product ? 10 : 20
  const path = '/compass_api/shop/mall/' + (product ? 'product_rank/product_card_hot_v2' : 'market/shop_rank')
  const target = rankTarget(query)
  const source = {
    industry_id: '16', page_size: String(pageSize), page_no: '1', activity_id: '', fixture: 'PRIVATE-source',
    ...dates(product ? rankTarget({ kind: 'product', period: '近1天' }) : target),
    ...product ? {
      category_id: '1000000957,1000000961', brand_type: '-1', sort_field: 'pay_amt', is_asc: 'false',
      price_bin: '不限', search_info: '', rank_data_type: '1', top_myshop: 'false',
    } : {
      category_id: '1000000961', content_type: '3', rank_type: '0', brand_type: '0',
      is_activity: 'false', pay_amt_lower: '-1', pay_amt_upper: '-1',
    },
  }
  const temp = await mkdtemp(join(tmpdir(), 'compass-rank-flow-'))
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 3 }))
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const original = await context.newPage()
  const actions = [], requests = [], logs = [], problems = []
  let temporary, detached = false
  context.on('page', page => {
    if (temporary) problems.push('重复创建临时页')
    temporary = page
    page.on('pageerror', error => problems.push(error.message))
  })
  await context.exposeBinding('record', (_, action) => actions.push(action))
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const ok = data => route.fulfill({ json: { st: 0, data } })
    try {
      assert.equal(url.origin, origin)
      assert.equal(req.method(), 'GET')
      assert.ok(req.frame().page() === temporary, '采集必须在同一临时标签页')
      if (url.pathname === '/shop') {
        requests.push('进入罗盘')
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture(product, path, source, initialCategory) })
      }
      if (url.pathname === '/ecomauth/loginv1/get_account_info') {
        requests.push('核对店铺')
        return ok({ account_id: shopIds[shop], account_name: shop })
      }
      assert.equal(url.pathname, path, '不应切换店铺或访问其他接口')
      const q = url.searchParams
      const ui = req.headers()['x-fixture'] === 'ui'
      const wrong = q.get('category_id') !== source.category_id
      const page = Number(q.get('page_no'))
      if (ui) requests.push(wrong ? '干扰' : '页面首屏')
      else {
        requests.push(page)
        const expected = { ...source, ...dates(target), page_no: String(page) }
        assert.deepEqual([...q].sort(), Object.entries(expected).sort(), '仅能替换目标日期、日期类型及页码')
      }
      return ok(rankData(product, total, pageSize, page, !wrong && !(product && ui)))
    } catch (error) {
      problems.push(error.message)
      await route.abort()
    }
  })

  async function runCli(args) {
    if (args.includes('attach')) return {}
    if (args.includes('detach')) {
      assert.ok(!args.includes('--close-tabs'))
      assert.ok(temporary?.isClosed(), '未释放临时标签页')
      assert.equal(original.url(), 'about:blank')
      assert.ok(!original.isClosed())
      detached = true
      return {}
    }
    assert.ok(args.includes('run-code'))
    const result = await Function('return ' + args.at(-1))()(original)
    for (const page of context.pages()) {
      for (const event of ['request', 'response']) assert.equal(page.listenerCount(event), 0)
    }
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
    return result
  }

  const id = await runCompass(query, { root: temp, token: '', log: line => logs.push(line),
    connect: (collect, options) => withChrome(collect, { ...options, run: runCli }) })
    .catch(error => { throw new Error([error.message, ...problems, ...actions].join(' / ')) })
  assert.deepEqual(problems, [])
  assert.equal(detached, true)
  const select = initialCategory === category ? [] : [initialCategory, '悬停鞋靴箱包', '悬停鞋靴', '女鞋']
  assert.deepEqual(actions, product ? ['商品榜单', ...select, '近1天'] : ['商家榜单'])
  assert.deepEqual(requests, ['进入罗盘', '核对店铺', '干扰', '页面首屏',
    ...product ? [1, 2, 3] : [2, 3, 4, 5, 6, 7, 8, 9, 10]])
  const stored = storedReports(temp)
  assert.deepEqual(stored.map(row => row.id), [id])
  assertNoReportFiles(temp)
  const json = stored[0].report_json
  const report = JSON.parse(json)
  assert.doesNotMatch([json, rankingCsv(report), ...logs].join(' '), /PRIVATE/)
  assert.deepEqual([report.shop, report.category, report.period, report.from, report.to, report.rowCount],
    [shop, category, query.period, target.from, target.to, total])
  assert.deepEqual(report.rows.map(row => [row.label, row.values[0]]),
    Array.from({ length: total }, (_, i) => [String(i + 1), (product ? '商品' : '商家') + (i + 1)]))
}

test('商家榜默认近7天及三级女鞋，无额外点击，原样翻页到第200名', t =>
  runFlow(t, { kind: 'merchant', period: '近7天' }))
test('商品榜只选到第三级，实时缓存未发请求时用近1天请求补采实时榜', t =>
  runFlow(t, { kind: 'product', period: '实时' }, '鞋靴箱包 / 鞋靴 / 男鞋'))
test('商品榜已选三级女鞋，实时缓存未发请求时也不展开类目', t =>
  runFlow(t, { kind: 'product', period: '实时' }))
