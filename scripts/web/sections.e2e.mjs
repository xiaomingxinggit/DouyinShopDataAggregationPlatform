import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { offlineConsole } from './offline-console.mjs'
import { assertNoReportFiles } from './storage.e2e.mjs'
import { runCompass } from '../compass/task.mjs'
import { shopNames } from '../compass/shops.mjs'
import { sections, validateSection } from '../compass/sections.mjs'
import { sectionPlan } from '../compass/sources.mjs'
import { listReports } from '../compass/storage.mjs'

const temp = await mkdtemp(join(tmpdir(), 'compass-sections-web-'))
const errors = []
const visits = []
const gate = Promise.withResolvers()
let web, close
const tab = name => web.getByRole('tab', { name, exact: true })
const button = name => web.getByRole('button', { name, exact: true })
const select = key => web.locator('form select[name=' + key + ']')
const history = () => web.getByRole('table', { name: '历史报表' }).locator('tbody tr')
const options = key => select(key).locator('option').allTextContents()
const names = name => web.getByRole('tablist', { name, exact: true }).getByRole('tab').allTextContents()

function execute(query, log, token, signal) {
  return runCompass(query, {
    root: temp, log, token, signal,
    connect: collect => collect(async (target, _, input) => {
      visits.push({ target, input })
      if (query.kind === 'income') await gate.promise
      const sources = sectionPlan(input).sources
      const parts = sources.filter((v, i) => i < 2 || v.required).map(({ path, title }, i) => ({
        path, title, page: 1, pages: 1, variant: {},
        data: Array.from({ length: i ? 2 : 106 }, (_, j) => ({ name: '示例明细' + (j + 1), value: j })),
      }))
      return { from: input.period === '实时' ? '2026-01-09' : '2026-01-03', to: '2026-01-09', shop: target ?? shopNames[2], done: true, parts }
    }),
  })
}

async function fit(width, name) {
  await web.setViewportSize({ width, height: 920 })
  await web.evaluate(() => document.fonts.ready)
  const overflow = await web.evaluate(() => {
    const nodes = [document.documentElement, ...document.querySelectorAll('.workspace, .panel.config, .section-filters, dialog[open]')]
    return nodes.filter(node => node.scrollWidth > node.clientWidth + 1)
      .map(node => [node.className || node.tagName, node.scrollWidth, node.clientWidth])
  })
  assert.deepEqual(overflow, [], name + ' ' + width + 'px 布局溢出 ' + JSON.stringify(overflow))
  if (process.env.COMPASS_TEST_SCREENSHOTS) {
    await web.screenshot({ path: join(process.env.COMPASS_TEST_SCREENSHOTS, name + '-' + width + '.png') })
  }
}

async function checkMenus() {
  const navigation = {
    首页: ['经营概况', '收支概况'],
    交易: ['全店成交分析', '全店退款分析', '收支投放分析'],
    直播: ['直播概览及列表', '直播复盘', '主播分析'],
    短视频: ['视频概览', '自营视频', '视频榜单', '视频达人榜'],
    商品卡: ['商品卡列表', '流量分析', '行业与竞争'],
    商品: ['商品列表', '流量分析', '商品机会', '商品榜单'],
  }
  assert.deepEqual(await names('采集业务'), Object.keys(navigation))
  for (const [menu, pages] of Object.entries(navigation)) {
    await tab(menu).click()
    assert.deepEqual(await names(menu + '页面'), pages)
    for (const page of pages) {
      await tab(page).click()
      assert.ok(await button('执行任务').isEnabled(), menu + '/' + page)
      if (page === '行业与竞争') {
        assert.deepEqual(await names('行业与竞争类型'), ['商品榜单', '商家榜单', '竞店对比', '竞品对比'])
        await tab('竞店对比').click()
        await tab('竞品对比').click()
      }
    }
  }
}

async function checkFields() {
  await tab('交易').click()
  await tab('全店成交分析').click()
  await select('scope').selectOption('自营')
  await button('自定义').click()
  await web.getByLabel('开始日期').fill('2025-01-02')
  await web.getByLabel('结束日期').fill('2025-02-03')
  assert.ok(await button('执行任务').isDisabled())
  await web.getByLabel('结束日期').fill('2025-01-10')
  assert.ok(await button('执行任务').isEnabled())
  for (const width of [1258, 1024, 800, 375, 320]) await fit(width, 'trade')
  await web.setViewportSize({ width: 1258, height: 982 })
  await tab('全店退款分析').click()
  await select('price').selectOption('69-100')
  await select('trend').selectOption('退款率')
  await select('time').selectOption('按退款时间口径')
  assert.deepEqual(await options('trend'), ['退款金额', '退款订单数'])
  assert.equal(await select('trend').inputValue(), '退款金额')
  assert.equal(await select('price').inputValue(), '不限')
  assert.ok(await select('price').isDisabled())
  await select('time').selectOption('按支付时间口径')
  assert.ok((await options('trend')).includes('退款率'))
  assert.ok(await select('price').isEnabled())
  await tab('全店成交分析').click()
  await tab('商品').click()
  await tab('商品机会').click()
  await select('type').selectOption('应季日历')
  assert.equal(await button('日历默认月份').getAttribute('aria-pressed'), 'true')
  assert.equal(await select('carrier').count(), 0)
  assert.equal(await button('近7天').count(), 0)
  await select('type').selectOption('全部')
  assert.equal(await button('近7天').getAttribute('aria-pressed'), 'true')
  await tab('商品卡').click()
  await tab('商品卡列表').click()
  assert.deepEqual(await options('type'), ['全部', '成交TOP20', '流量高转化低', '近7天上架'])
  await select('type').selectOption('流量高转化低')
  await button('自然周').click()
  assert.equal(await select('type').inputValue(), '全部')
  assert.ok(!(await options('type')).includes('流量高转化低'))
  await web.getByLabel('选择周内日期').fill('2025-12-31')
  assert.ok(await web.getByText('2025-12-29 至 2026-01-04').isVisible())
  await button('清除').click()
  assert.equal(await web.getByLabel('选择周内日期').inputValue(), '')
  await button('自然月').click()
  await web.getByLabel('选择自然月').fill('2024-02')
  assert.ok(await web.getByText('2024-02-01 至 2024-02-29').isVisible())
  await button('大促').click()
  await web.getByLabel('大促活动').fill('双11')
  assert.ok(await button('执行任务').isEnabled())
  await button('近7天').click()
  assert.equal(await web.getByLabel('大促活动').count(), 0)
  await select('type').selectOption('近7天上架')
  await tab('流量分析').click()
  assert.deepEqual(await options('view'), ['全部', '看流量', '看人群'])
  assert.equal(await button('实时').count(), 0)
  await select('view').selectOption('看流量')
  await button('实时').click()
  assert.equal(await select('channel').count(), 0)
  await select('view').selectOption('看人群')
  assert.equal(await button('近7天').getAttribute('aria-pressed'), 'true')
  await select('channel').selectOption('搜索')
  await tab('商品卡列表').click()
  assert.equal(await select('type').inputValue(), '近7天上架')
  await tab('短视频').click()
  await tab('视频榜单').click()
  assert.equal(await select('type').inputValue(), '视频销量榜')
  assert.equal(await select('account').inputValue(), '自营')
  assert.ok(await select('account').isDisabled())
  assert.ok(await web.getByText('鞋靴箱包 / 鞋靴 / 女鞋', { exact: true }).isVisible())
  assert.equal(await web.locator('input[name=shop]').count(), 0)
  await select('type').selectOption('热门视频榜')
  assert.equal(await select('account').count(), 0)
  await select('ecom').selectOption('非电商')
  await tab('视频达人榜').click()
  assert.equal(await select('type').inputValue(), '短视频带货榜')
  assert.equal(await select('account').inputValue(), '全部')
  await button('实时').click()
  await select('type').selectOption('成长榜')
  assert.equal(await button('实时').count(), 0)
  await button('重置').click()
  await web.reload()
  await tab('视频榜单').click()
  assert.equal(await select('ecom').inputValue(), '非电商')
  await tab('交易').click()
  assert.equal(await select('scope').inputValue(), '自营')
  assert.equal(await web.getByLabel('结束日期').inputValue(), '2025-01-10')
  assert.deepEqual(visits, [])
}

async function checkTask() {
  await tab('首页').click()
  await tab('收支概况').click()
  await button('使用指南').click()
  const guide = web.getByRole('dialog', { name: '使用指南' })
  assert.doesNotMatch(await guide.innerText(), /48 项|指标配置/)
  await web.keyboard.press('Escape')
  await web.getByRole('radio', { name: shopNames[1], exact: true }).check()
  await button('近7天').click()
  await select('scope').selectOption('合作')
  await button('执行任务').click()
  await web.getByRole('status').filter({ hasText: '运行中' }).waitFor()
  assert.ok(await select('scope').isDisabled())
  await tab('交易').click()
  assert.ok(await web.locator('button[type=submit]').isDisabled())
  assert.match(await web.getByRole('log').innerText(), /等待执行任务/)
  await tab('首页').click()
  gate.resolve()
  await history().first().waitFor()
  assert.equal(await history().count(), 1)
  assert.deepEqual(visits, [{ target: shopNames[1], input: {
    shop: shopNames[1], kind: 'income', period: '近7天', filters: { scope: '合作' },
  } }])
  const open = history().getByRole('button', { name: '查看报表' })
  await open.click()
  const dialog = web.getByRole('dialog', { name: '收支概况报表' })
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /售卖类型 · 合作/)
  assert.equal(await dialog.locator('tbody tr').count(), 50)
  await button('下一页').click()
  assert.match(await dialog.getByRole('status').innerText(), /2 \/ 3/)
  await dialog.getByRole('searchbox').fill('示例明细106')
  assert.equal(await dialog.locator('tbody tr').count(), 1)
  assert.match(await dialog.getByRole('status').innerText(), /1 \/ 1/)
  await dialog.getByRole('combobox').selectOption({ index: 1 })
  assert.equal(await dialog.locator('tbody tr').count(), 2)
  assert.equal(await dialog.getByRole('searchbox').inputValue(), '')
  for (const width of [1258, 375]) await fit(width, 'report')
  await web.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await open.evaluate(node => node === document.activeElement))
  await web.setViewportSize({ width: 1258, height: 982 })
  const download = web.waitForEvent('download')
  await history().getByRole('button', { name: '下载 CSV' }).click()
  const csv = await readFile(await (await download).path(), 'utf8')
  assert.match(csv, /示例明细106/)
  assert.match(csv, /收支趋势/)
  const downloadJson = web.waitForEvent('download')
  await history().getByRole('button', { name: '下载 JSON' }).click()
  const file = await downloadJson
  const report = JSON.parse(await readFile(await file.path(), 'utf8'))
  assert.equal(report.kind, 'income')
  assert.equal(report.filters.scope, '合作')
  assert.equal(report.parts.length, 2)
  assert.equal(report.parts[0].data.length, 106)
  await web.locator('input[type=file]').setInputFiles(await file.path())
  await dialog.waitFor()
  assert.match(await dialog.getByRole('status').innerText(), /106 行/)
  await web.keyboard.press('Escape')
  await tab('短视频').click()
  await tab('视频达人榜').click()
  await button('执行任务').click()
  await history().first().waitFor()
  assert.equal(visits.length, 2)
  assert.equal(visits[1].target, undefined)
  assert.equal(visits[1].input.filters.type, '短视频带货榜')
  assert.equal((await listReports(temp, 'creatorRank')).length, 1)
  assert.equal((await listReports(temp, 'income')).length, 1)
  assertNoReportFiles(temp)
}

async function checkAllSections() {
  const areas = { 首页: ['income'], 交易: ['trade', 'refund', 'settlement'], 直播: ['live', 'review', 'host'],
    短视频: ['video', 'selfVideo', 'videoRank', 'creatorRank'],
    商品卡: ['cards', 'cardTraffic', 'shopCompare', 'itemCompare'], 商品: ['goods', 'goodsTraffic', 'chance', 'goodsRank'] }
  assert.deepEqual(Object.values(areas).flat().sort(), Object.keys(sections).sort())
  for (const [name, kinds] of Object.entries(areas)) {
    await tab(name).click()
    for (const kind of kinds) {
      if (['income', 'creatorRank'].includes(kind)) continue
      if (kind === 'shopCompare') await tab('行业与竞争').click()
      const meta = sections[kind]
      const title = ['cardTraffic', 'goodsTraffic'].includes(kind) ? '流量分析' : meta.title
      await tab(title).click()
      await button('重置').click()
      const begin = visits.length
      await button('执行任务').click()
      await history().first().waitFor()
      const rows = visits.slice(begin)
      const expected = validateSection({ kind })
      assert.deepEqual(rows.map(v => v.target), meta.single ? [undefined] : shopNames, meta.title)
      for (const { input } of rows) assert.deepEqual(input, expected, meta.title)
      assert.equal(await history().count(), rows.length, meta.title)
      assert.equal((await listReports(temp, kind)).length, rows.length)
      await history().first().getByRole('button', { name: '查看报表' }).click()
      await web.getByRole('dialog', { name: meta.title + '报表', exact: true }).waitFor()
      await web.keyboard.press('Escape')
    }
  }
  assertNoReportFiles(temp)
}

async function checkSearchFilters() {
  await tab('商品').click()
  await tab('商品列表').click()
  await button('重置').click()
  const search = web.getByRole('searchbox', { name: '商品名称或 ID' })
  assert.equal(await search.count(), 1)
  await search.fill('短靴 36')
  await select('carrier').selectOption('图文')
  assert.ok(await select('terminal').isDisabled())
  assert.deepEqual(await options('problem'), ['全部', '仅看不达标商品'])
  await button('实时').click()
  assert.deepEqual(await options('type'), ['全部', '全店成交TOP20', '商品卡成交TOP20', '近7天上架', '投放商品'])
  assert.equal(await select('scope').count(), 0)
  assert.equal(await search.inputValue(), '短靴 36')
  await search.fill('$(echo)')
  assert.ok(await button('执行任务').isDisabled())
  assert.ok(await button('复制命令').isDisabled())
  assert.match(await web.getByRole('alert').filter({ hasText: '商品名称' }).innerText(), /64/)
  await search.fill('短靴 36')
  await tab('商品卡').click()
  await tab('商品卡列表').click()
  assert.equal(await search.inputValue(), '')
  await search.fill('0123456789123456789')
  await web.reload()
  assert.equal(await search.inputValue(), '0123456789123456789')
  await button('重置').click()
  assert.equal(await search.inputValue(), '')
  await tab('直播').click()
  await tab('直播复盘').click()
  const author = web.getByRole('searchbox', { name: '直播账号' })
  await author.fill('自营小店')
  await select('range').selectOption('不限')
  await tab('直播概览及列表').click()
  assert.equal(await author.inputValue(), '')
  await tab('直播复盘').click()
  assert.equal(await author.inputValue(), '自营小店')
  await web.getByRole('radio', { name: shopNames[0], exact: true }).check()
  await button('执行任务').click()
  const review = history().filter({ hasText: '自营小店' })
  await review.waitFor()
  assert.match(await review.innerText(), /不限/)
  await tab('商品').click()
  assert.equal(await search.inputValue(), '短靴 36')
  await button('近7天').click()
  await web.getByRole('radio', { name: shopNames[0], exact: true }).check()
  for (const w of [1258, 375, 320]) await fit(w, 'product-filter')
  await web.setViewportSize({ width: 1258, height: 920 })
  await search.press('Enter')
  const row = history().filter({ hasText: '短靴 36' })
  await row.waitFor()
  assert.equal(visits.at(-1).input.filters.keyword, '短靴 36')
  await row.getByRole('button', { name: '查看报表' }).click()
  const dialog = web.getByRole('dialog', { name: '商品列表报表' })
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /商品名称或 ID · 短靴 36/)
  await web.keyboard.press('Escape')
}

try {
  const app = await offlineConsole(temp, execute, errors)
  web = app.web
  close = app.close
  await tab('首页').waitFor()
  await checkMenus()
  await checkFields()
  await checkTask()
  await checkAllSections()
  await checkSearchFilters()
  assert.deepEqual(errors, [])
  console.log('六个菜单、筛选联动、单店与榜单、任务互斥、SQLite 历史、分区搜索分页和导出已验证')
} finally {
  gate.resolve()
  await close?.()
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
