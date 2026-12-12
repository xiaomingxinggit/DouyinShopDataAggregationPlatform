// 用样本的角色、类名及关闭按钮重建通知。所有页面均由本地路由返回。
import assert from 'node:assert/strict'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { pageControls } from '../compass/page.mjs'
import { origin } from '../compass/report.mjs'

const qc = `<div role="dialog" aria-modal="true" class="aurora-qc-modal">
  <div class="aurora-qc-modal-container"><h2>低效计划清理通知</h2>
  <button class="aurora-qc-modal-close" aria-label="关闭"></button><button>去删除</button></div></div>`
const shop = `<section role="dialog" aria-modal="true" class="ws-arrival-modal">
  <div class="ws-arrival-modal-content"><h2>商品信息不一致请在7天内修改</h2>
  <button class="ws-arrival-modal-close" aria-label="关闭弹窗"></button>
  <button>查看详情</button><button>知道了</button></div></section>`
const backdrop = '<div class="screen ws-arrival-modal-mask"></div>'
const html = `<!doctype html><meta charset="utf-8"><style>
  .screen{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1200}
  [role=dialog]{background:white;width:480px;margin:auto}
  </style><main><button id="task">采集</button></main>
  <script>window.actions = [];document.addEventListener('click', e => actions.push(e.target.id))</script>
  <div class="screen" id="first">${qc}</div>`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(2500)
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: html }))
  const controls = pageControls(page, origin, () => 'test')
  await controls.activate()
  await page.goto(origin + '/shop')
  const insert = markup => page.evaluate(markup => document.body.insertAdjacentHTML('beforeend', markup), markup)
  const removed = selector => page.locator(selector).first().waitFor({ state: 'detached' })
  await removed('#first')
  await controls.activate()
  await insert(`<div id="portal">${backdrop}<div class="screen">${shop}</div></div>`)
  await removed('#portal .screen')
  // 页面改文案或遮罩没有类名时，也能依靠通知结构及背景样式判断。
  const next = shop.replace('商品信息不一致请在7天内修改', '经营工具有新功能')
  await insert(`<div id="repeat" class="screen"><div style="position:fixed;inset:0;background:rgba(0,0,0,.45)"></div>
    <div class="screen">${next}</div></div>`)
  await removed('#repeat')
  await page.locator('#task').click()
  assert.deepEqual(await page.evaluate(() => window.actions), ['task'])

  // 表单、业务确认、验证码和无关遮罩均不得移除。已隐藏的通知在显示后才清理。
  const protect = ['<input type="password">', '<div id="captcha_container">滑块验证</div>',
    '<div class="roleList-test">请选择店铺</div>', '<div class="cp-index-config-drawer">指标配置</div>']
  for (const child of protect) await insert('<div class="screen keep">' + qc.replace('<h2>', child + '<h2>') + '</div>')
  await insert('<div class="screen keep">' + qc.replace('低效计划清理通知', '确定删除计划吗？') + '</div>')
  await insert('<div class="screen keep">' + shop.replace('商品信息不一致请在7天内修改', '确认提交更改？') + '</div>')
  await insert('<div class="screen keep"></div><div class="screen" hidden id="late">' + shop + '</div>')
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  assert.equal(await page.locator('#late section').count(), 1)
  await page.locator('#late').evaluate(element => { element.hidden = false })
  await removed('#late')
  assert.equal(await page.locator('.keep').count(), protect.length + 3)
  assert.equal(await page.locator('.keep [role=dialog]').count(), protect.length + 2)
  await assert.rejects(controls.ready(), /verification/)
  await page.goto(origin + '/shop/chance/merchandise-product-rank')
  await removed('#first')
  await page.goto('https://unrelated.invalid/shop')
  assert.equal(await page.locator('#first [role=dialog]').count(), 1)
  console.log('通知遮罩、分离遮罩、延迟重现、榜单重载、验证与业务控件保护均通过')
} finally {
  await browser.close()
}
