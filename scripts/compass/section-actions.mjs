// 与罗盘界面对应的读操作，所有定位均限制到当前页面的具体控件组。
export async function driveSection(shop, plan, controls, capture, check, progress) {
  const { click, point, ready, visible, dayCell, issue } = controls
  const { kind, period, filters: f } = plan
  const find = (root, name) => root.getByText(name, { exact: true }).filter({ visible: true })
  const nav = shop.locator('.aurora-tabs-nav-list:visible')
  const groups = shop.locator('[class*="tagList-"]:visible')
  const radios = shop.locator('.aurora-radio-group:visible')
  const selects = shop.locator('.aurora-select:visible')
  const active = '.aurora-tabs-tab-active,.aurora-radio-button-wrapper-checked,.aurora-radio-wrapper-checked,[class*="activeItem-"]'
  const settle = capture.settle
  const groupWith = (root, name) => root.filter({ has: shop.getByText(name, { exact: true }) })

  async function choose(root, value, optional = false) {
    if (!value) return
    const option = find(root, value).first()
    if (optional && !await option.count()) return
    progress(value)
    if (!await option.count()) {
      await option.waitFor({ state: 'visible', timeout: 6500 }).catch(() => {})
      await ready()
      if (!await option.count()) issue('sectionFilter')
    }
    if (await option.evaluate((e, selected) => Boolean(e.closest(selected)), active)) return
    await click(option)
    await settle(320)
  }
  const tab = (value, optional = false) => choose(shop.locator('.aurora-tabs-tab:visible'), value, optional)
  const tag = (anchor, value, n = 0, optional = false) => choose(groupWith(groups, anchor).nth(n), value, optional)
  const radio = (anchor, value, n = 0, optional = false) => choose(groupWith(radios, anchor).nth(n), value, optional)

  async function select(box, option, cascade) {
    progress(option)
    if (!await box.isVisible()) issue('sectionFilter')
    if ((await box.innerText()).trim() === option) return
    await click(box)
    const dropdown = shop.locator('.aurora-select-dropdown:visible').last()
    await visible(dropdown)
    const parent = cascade ? dropdown.locator('.aurora-cascader-menu:visible').first() : dropdown
    await click(find(parent, option).first())
    if (cascade) {
      const all = find(dropdown, '不限账号').first()
      if (await all.isVisible()) await click(all)
    }
    if (await dropdown.isVisible()) await shop.keyboard.press('Escape')
    await settle(420)
  }

  async function scope(group, value, n = 0) {
    if (value === '全部' || value === '全店') return
    await select(shop.locator('.aurora-cascader:visible').filter({ hasText: group }).nth(n), value, true)
  }

  async function searchProduct() {
    if (!f.keyword) return
    progress('商品名称或 ID')
    const input = shop.getByPlaceholder('可搜索商品名称/ID', { exact: true }).filter({ visible: true })
    await visible(input.first())
    if (await input.count() !== 1) issue('sectionFilter')
    await point(input)
    await input.fill(f.keyword)
    await check()
    await input.press('Enter')
    await settle(750)
  }

  async function selectAuthor() {
    if (kind === 'live' && f.account !== '全部账号（自营和合作）') await select(selects.first(), f.account)
    if (!f.author) return
    progress('直播账号')
    const box = selects.nth(kind === 'live' ? 1 : 0)
    await visible(box)
    if (kind === 'review' && (await box.innerText()).trim() === f.author) return capture.confirmAuthor()
    await click(box)
    const input = box.locator('input[type=search]')
    if (!await input.isEditable()) issue('sectionAuthor')
    await input.fill(f.author)
    await capture.confirmAuthor()
    const options = shop.locator('.aurora-select-dropdown:visible .aurora-select-item-option:visible')
    const names = (await options.allInnerTexts()).map(v => v.trim())
    const index = names.indexOf(f.author)
    if (index < 0 || index !== names.lastIndexOf(f.author)) issue('sectionAuthor')
    await click(options.nth(index))
    await settle(600)
  }

  async function date(n = 0, optional = false) {
    const bar = nav.filter({ has: shop.getByText(/^(实时|近1天|近7天|近30天|自然月)$/) }).nth(n)
    if (optional && !await bar.isVisible()) return
    progress(period)
    const target = find(bar, period).first()
    const natural = period.startsWith('自然')
    if (!natural && period !== '自定义' && period !== '大促') {
      if (optional && !await target.isVisible()) return
      await choose(bar, period)
      return
    }
    if (!await target.isVisible()) {
      const more = find(bar, '更多').first()
      if (!await more.isVisible()) {
        if (optional) return
        issue('date')
      }
      await point(more)
      await more.hover({ timeout: 8000 })
      const choice = find(shop.locator('.aurora-dropdown:visible'), period).first()
      await click(choice)
    } else await click(target)
    if (period === '大促') {
      const choices = shop.locator('.aurora-select-dropdown:visible .aurora-select-item-option:visible')
      await visible(choices.first())
      const names = (await choices.allInnerTexts()).map(text => text.split('\n')[0].trim())
      const wanted = f.campaign === '最近一场' ? names[0] : f.campaign
      const matches = names.filter(v => v.includes(wanted))
      const name = names.includes(wanted) ? wanted : matches.length === 1 && matches[0]
      if (!name) issue('campaign')
      capture.selectCampaign(name)
      await click(choices.nth(names.indexOf(name)))
    } else if (period === '自定义') {
      await click(await dayCell(plan.from))
      await click(await dayCell(plan.to))
    } else if (plan.to && period !== '自然月') {
      await click(await dayCell(plan.to))
    } else {
      const panel = shop.locator('.aurora-picker-panel:visible').first()
      await visible(panel)
      const now = new Date(Date.now() + 8 * 3600000)
      const today = now.toISOString().slice(0, 10)
      const month = period === '自然月'
      const cells = panel.locator('td.aurora-picker-cell-in-view[title]:not(.aurora-picker-cell-disabled)')
      let value
      for (let i = 0; i < (plan.to ? 12 : 3); i++) {
        const available = await cells.evaluateAll(list => list.map(e => e.title))
        value = plan.to ? available.find(d => d === plan.to.slice(0, 7)) :
          available.filter(d => month ? d < today.slice(0, 7) :
            d < today && (period !== '自然周' || new Date(d).getUTCDay() === 0)).at(-1)
        if (value) break
        if (plan.to && available.length && plan.to.slice(0, 7) >= available[0]) issue('date')
        const back = panel.locator('.aurora-picker-header-' + (month ? 'super-' : '') + 'prev-btn:visible').first()
        await click(back)
      }
      if (!value) issue('date')
      await click(cells.and(shop.locator('[title="' + value + '"]')).first())
    }
    if (await shop.locator('.aurora-picker-panel:visible').count()) await shop.keyboard.press('Escape')
    await settle()
  }

  async function category(depth = 3) {
    progress('核对女鞋类目')
    const boxes = shop.locator('.aurora-cascader:visible')
    const box = kind === 'settlement' ? boxes.last() : boxes.first()
    await visible(box)
    const chain = ['鞋靴箱包', '鞋靴', '女鞋'].slice(0, depth)
    const correct = async () => {
      const parts = (await box.innerText()).split('/').map(x => x.trim())
      return chain.every((v, i) => v === parts[i]) && (parts.length === depth || kind === 'chance')
    }
    if (await correct()) return
    await click(box)
    const menus = shop.locator('.aurora-cascader-menu:visible')
    for (const [i, name] of chain.entries()) {
      const item = find(menus.nth(i), name).first()
      await visible(item)
      await click(item)
    }
    if (kind === 'chance' && depth === 3 && await menus.nth(3).count()) {
      const first = menus.nth(3).locator('.aurora-cascader-menu-item:not(.aurora-cascader-menu-item-disabled)').first()
      await click(first)
    }
    if (await menus.count()) await shop.keyboard.press('Escape')
    await settle()
    if (!await correct()) issue('rankCategory')
  }

  // 仅这些使用服务端配置的页面需要点确定。其他页面使用只读请求中的 index_selected。
  async function configure(scene, n = 0) {
    const started = Date.now()
    const current = () => [...capture.configs].filter(([name]) => name.includes(scene))
      .sort((a, b) => b[1].order - a[1].order)[0]
    if (!current()) await settle(350, () => current() || Date.now() - started > 6000)
    const entry = current()
    if (!entry) issue('sectionConfig')
    const config = entry[1].data
    const ids = new Set()
    function add(all) {
      for (const group of all ?? []) {
        for (const row of group.index_list ?? []) {
          if (!row.disabled && !row.is_disabled && row.selectable !== false) ids.add(row.index_code)
        }
        add(group.index_group_list)
      }
    }
    add(config.index_group_list)
    const selected = new Set(config.selected_index_list?.map(v => v.index_code))
    if (ids.size && [...ids].every(key => selected.has(key))) return
    progress('核对指标配置')
    await check()
    await click(find(shop, '指标配置').nth(n))
    const drawer = shop.locator('.cp-index-config-drawer:visible')
    const boxes = drawer.locator('.aurora-checkbox-group')
    await visible(boxes.first())
    const keys = await boxes.locator('input[type=checkbox]:not(:disabled),input[type=checkbox]:checked')
      .evaluateAll(list => list.map(n => n.value))
    if (!ids.size || keys.length > 120 || keys.length !== new Set(keys).size || ![...ids].every(k => keys.includes(k)) ||
        keys.some(k => !ids.has(k) && !selected.has(k))) issue('sectionConfig')
    let changed = false
    for (let i = 0; i < await boxes.count(); i++) {
      const group = boxes.nth(i)
      const missing = group.locator('input:not(:checked):not(:disabled)')
      if (!await missing.count()) continue
      const toggle = group.locator('..').locator('input[type=checkbox]').first()
      if (!await toggle.evaluate(el => !el.closest('.aurora-checkbox-group') && !el.checked && !el.disabled)) issue('sectionConfig')
      await click(toggle.locator('xpath=ancestor::label[1]'))
      await missing.first().waitFor({ state: 'detached', timeout: 4500 })
      changed = true
    }
    if (await boxes.locator('input:not(:checked):not(:disabled)').count()) issue('sectionConfig')
    await check()
    if (changed) capture.changing(entry[0])
    await click(find(drawer, changed ? '确定' : '取消').first())
    await drawer.waitFor({ state: 'hidden', timeout: 15000 })
    await settle(850)
  }

  async function scroll() {
    await ready()
    await shop.evaluate(() => {
      const root = document.scrollingElement
      const scrollers = [root, ...document.querySelectorAll('main,div')].filter(node =>
        node.clientHeight > 320 && node.clientWidth > innerWidth * .52 && node.scrollHeight > node.clientHeight + 20 &&
        (node === root || /auto|scroll/.test(getComputedStyle(node).overflowY)) && !node.classList.contains('aurora-table-body'))
      for (const node of scrollers) node.scrollTop = node.scrollHeight
    })
    await settle(680)
  }
  async function enable(name) {
    const toggle = find(shop, name).first().locator('..').locator('[role=switch]').first()
    if (await toggle.isVisible() && await toggle.getAttribute('aria-checked') !== 'true') {
      await click(toggle)
      await settle()
    }
  }

  async function compare() {
    const metrics = kind === 'shopCompare'
      ? ['商品点击人数', '用户支付金额', '点击成交转化率']
      : ['曝光人数', '点击人数', '点击率', '用户支付金额', '点击-成交转化率']
    const choices = groupWith(groups, '用户支付金额')
    for (const mode of ['表格对比', '趋势对比']) {
      if (mode === '趋势对比') {
        if (!await groupWith(radios, '表格对比').count()) break
        for (let n = 0; n < 2; n++) await radio('表格对比', mode, n, true)
      }
      for (let i = 0; i < await choices.count(); i++) {
        for (const name of metrics) await choose(choices.nth(i), name, true)
      }
    }
    if (kind === 'shopCompare') await radio('成交人群', '访问人群', 0, true)
  }

  async function tradeDetails() {
    await tab('载体/账号构成', true)
    await radio('按自营/合作', f.view, 0, f.view === '按自营/合作')
    const panel = groupWith(shop.locator('[class*="innerContainer-"]:visible'), '按自营/合作').first()
    if (!await panel.isVisible()) return
    const accounts = f.view === '按自营/合作'
    const first = accounts ? f.scope : f.carrier
    const second = accounts ? f.carrier : f.scope
    const primary = panel.locator('.aurora-data-card-title-text:visible')
    const secondary = panel.locator('[class*="secondaryCardHeaderTitle-"]:visible')
    const all = label => label === '不限' || label === '全店'
    async function open(card, name, required) {
      progress('载体与账号 · ' + name)
      if (!await card.isVisible()) issue('sectionFilter')
      const cursor = await card.evaluate(node => getComputedStyle(node).cursor)
      if (cursor === 'not-allowed') {
        if (required) issue('sectionFilter')
        return
      }
      if (cursor !== 'pointer') return
      const start = capture.events.length
      await click(card)
      await settle(650, () => capture.events.slice(start).some(item => item.path.endsWith('/content_list_v3')) ||
        card === main && !all(second))
    }
    const mainLabel = all(first) ? '全部' : first
    const main = primary.filter({ hasText: new RegExp('^' + mainLabel) }).first()
    await open(main, mainLabel, true)
    if (!all(second)) {
      await open(secondary.filter({ hasText: new RegExp('^' + second) }).first(), second, true)
      return
    }
    const choices = accounts ? ['直播', '短视频', '商品卡', '图文', '其他'] : ['自营', '合作']
    for (const name of choices) {
      const card = secondary.filter({ hasText: new RegExp('^' + name) }).first()
      if (await card.isVisible()) await open(card, name, false)
    }
  }

  async function ranking() {
    if (plan.sources[0].platformScope && await shop.locator('.aurora-cascader:visible').count()) await category()
    await tab(f.type)
    if (!plan.sources[0].platformScope) await category()
    if (kind === 'creatorRank') await tag('自营账号', '全部')
    if (kind === 'videoRank') {
      if (f.account) await tag('自营', '自营')
      if (f.ecom) await tag('非电商', f.ecom)
      if (f.ad) await tag('广告图文', f.ad)
      if (f.cart) await tag('挂车', f.cart)
      if (f.price && f.price !== '不限') await tag('0-30', f.price)
    }
    if (kind === 'goodsRank') {
      if (f.brand) await tag('知名品牌', f.brand)
      if (f.carrier) await tag('短视频', f.carrier)
      if (f.price && f.price !== '不限') await tag('0-30', f.price)
    }
    if (!plan.sources[0].now) await date()
    if (!plan.sources[0].platformScope) await category()
    if (!await find(shop.locator('.aurora-tabs-tab-active:visible'), f.type).count()) issue('rankPeriod')
  }

  async function market() {
    const has = name => f.type === '全部' || f.type === name
    if (has('挖掘潜力类目')) {
      await tab('挖掘潜力类目')
      await category(2)
      await date()
      await tag('全店', f.carrier)
    }
    if (has('类目爆款分析') || has('挖掘潜力类目') && !capture.children.size) {
      await tab('类目爆款分析')
      await category()
      if (has('类目爆款分析')) {
        await date()
        await tag('全店', f.carrier)
        await womenLeaves()
      }
    }
    if (has('应季日历')) {
      await tab('应季日历')
      await settle(850)
      const body = capture.events.findLast(x => x.path.endsWith('/top_category') && x.body)?.body
      const categories = body?.data?.categories
      if (!Array.isArray(categories)) issue('sectionMissing')
      const list = shop.locator('[class*="listItemTitle-"]:visible')
      for (const [i, item] of categories.entries()) {
        if (item.category_id_path?.slice(0, 2).join(',') !== '1000000957,1000000961') continue
        const id = String(item.category_id_path.at(-1))
        const name = item.category_name_path.at(-1)
        if (await list.count() !== categories.length || (await list.nth(i).innerText()).trim() !== name) issue('rankCategory')
        capture.children.set(id, name)
        await click(list.nth(i))
        await settle()
      }
    }
  }

  // 爆款分析要求选到第四级，只采集配置树和级联菜单均确认属于女鞋的可选项。
  async function womenLeaves() {
    const box = shop.locator('.aurora-cascader:visible').first()
    const menus = shop.locator('.aurora-cascader-menu:visible')
    const menu = menus.nth(3)
    const entries = menu.locator('.aurora-cascader-menu-item:not(.aurora-cascader-menu-item-disabled)')
    async function open() {
      await click(box)
      await visible(menus.first())
      if (!await menu.isVisible()) {
        for (const [i, name] of ['鞋靴箱包', '鞋靴', '女鞋'].entries()) {
          await click(find(menus.nth(i), name).first())
        }
      }
      await visible(entries.first())
    }
    await open()
    const names = (await entries.allInnerTexts()).map(name => name.trim())
    const leaves = [...capture.children].filter(([, name]) => names.includes(name))
    if (!leaves.length) issue('rankCategory')
    for (const [id, name] of leaves) {
      const current = (await box.innerText()).split('/').at(-1).trim()
      if (current === name) continue
      progress('女鞋 · ' + name)
      if (!await menu.isVisible()) await open()
      const start = capture.events.length
      await click(find(menu, name).first())
      await settle(620, () => capture.events.slice(start).some(x =>
        x.q.leaf_category_id === id && x.path.endsWith('/insight_analysis_drill_down')))
      if ((await box.innerText()).split('/').at(-1).trim() !== name) issue('rankCategory')
    }
    if (await menu.isVisible()) await shop.keyboard.press('Escape')
  }

  async function traffic() {
    if (f.view !== '看人群') {
      await tab('看流量')
      await date()
      await configure('shop_product_card_core_data')
      await enable('趋势分析')
      await tab('流量来源')
      await configure('shop_traffic_analysis_enter_source_promote', 1)
      await radio('按投放时段拆分', '按渠道拆分')
      await configure('shop_traffic_analysis_enter_source_ad', 1)
      await tab('流失去向', true)
    }
    if (f.view !== '看流量') {
      await tab('看人群')
      await date()
      await tag('猜你喜欢', f.channel)
      await tag('商品点击人群', f.crowd)
      await tag('未购买过用户', f.buyer)
      await radio('基础属性', '基础属性')
      await radio('基础属性', '购买偏好')
    }
  }

  async function videos() {
    const own = kind === 'selfVideo'
    if (own) {
      if (f.flow !== '挂车视频') {
        await select(selects.filter({ hasText: /^挂车视频$/ }).first(), f.flow)
      }
      await tab('看后搜', true)
      await date(1, true)
      await tab('非自己发的看后搜视频', true)
      await tab('视频明细', true)
      await tab('象限图', true)
      await tab('列表', true)
    } else {
      await tab(f.type, true)
      if (f.flow !== '自营挂车') await select(selects.filter({ hasText: '自营挂车' }).first(), f.flow)
      if (f.product !== '全部') await select(selects.filter({ hasText: /^全部$/ }).first(), f.product)
    }
    if (f.source !== '不限') await select(selects.filter({ hasText: /^不限$/ }).first(), f.source)
    await tag('挂车', f.cart, 0, f.cart === '挂车')
    await tag('非投放', f.ad, 0, f.ad === '全部')
  }

  if (plan.sources[0].rank) return ranking()
  if (kind === 'chance') return market()
  if (kind === 'cardTraffic') return traffic()
  if (kind === 'live') await tab('直播间列表')
  if (kind === 'goods') await tab('商品列表')
  await date()
  switch (kind) {
    case 'income': {
      const scopes = f.scope === '全部类型' ? ['全店', '自营', '合作'] : [f.scope]
      for (const value of scopes) await tab(value)
      break
    }
    case 'trade':
      await tag('全店', f.scope)
      await tag('商品卡', f.carrier)
      await tag('非投放时段', f.ad)
      for (const mode of ['看售卖类型', '看载体', '看投放时段']) await tab(mode, true)
      await tradeDetails()
      for (const target of ['终端构成', '品类构成', '商品构成', '价格带构成', '人群构成']) await tab(target, true)
      await scroll()
      break
    case 'refund':
      if (f.time !== '按支付时间口径') await select(selects.first(), f.time)
      if (f.scope !== '全店') {
        for (let i = 2; i >= 0; i--) await scope('不限账号', f.scope, i)
      }
      if (f.carrier !== '不限') {
        await select(selects.filter({ hasText: '不限载体' }).first(), f.carrier)
        for (let i = 0; i < 2; i++) await choose(groupWith(nav, '全店').nth(i), f.carrier)
      }
      if (f.stage !== '全部退款阶段') {
        const boxes = selects.filter({ hasText: '全部退款阶段' })
        for (let i = await boxes.count() - 1; i >= 0; i--) await select(boxes.nth(i), f.stage)
      }
      if (f.trend !== '退款金额') await select(selects.filter({ hasText: '退款金额' }).first(), f.trend)
      for (const mode of ['同行低退商品', '同行低退店铺', '退后购买商品']) {
        if (!await find(shop.locator('.aurora-tabs-tab:visible'), mode).count()) continue
        await tab(mode)
        if (f.price !== '不限') await tag('0-30', f.price)
      }
      for (const mode of ['退款原因', '二级原因', '退款载体', '看直播间', '退款去向']) await tab(mode, true)
      await scroll()
      break
    case 'settlement':
      await date(1, true)
      if (f.scope !== '全部') for (let i = 1; i >= 0; i--) await scope('不限账号', f.scope, i)
      await tag('商品卡', f.carrier)
      await tag('非投放时段', f.ad)
      if (f.time !== '支付时间') await select(selects.filter({ hasText: '支付时间' }).first(), f.time)
      for (const mode of ['看售卖类型', '看载体', '看投放时段']) await tab(mode, true)
      await tab(f.view, f.view === '看店铺被投')
      if (await groupWith(groups, '跑量榜').count()) await category()
      await tag('跑量榜', f.type, 0, f.type === '跑量榜')
      for (const mode of ['看费比', '直播间画面', '引流短视频']) await tab(mode, true)
      await scroll()
      break
    case 'live':
      await selectAuthor()
      if (period !== '自定义') {
        await tab('数据概览')
        await date()
        await selectAuthor()
      }
      break
    case 'review':
      await selectAuthor()
      await select(selects.nth(1), f.range === '不限' ? '不限' : plan.shop + '的商品')
      for (const mode of ['成交人数', 'GMV', '直播时长', '单小时观看人数', '单小时GMV']) await radio('观看人数', mode, 0, true)
      break
    case 'host':
      await select(selects.first(), f.range === '本店商品' ? plan.shop + '的商品' : '不限')
      await radio('按日期', '按场次', 0, true)
      break
    case 'shopCompare': case 'itemCompare':
      await compare()
      break
    case 'video': case 'selfVideo':
      await videos()
      break
    case 'cards':
      await tab(f.type)
      if (f.status !== '全部') await select(selects.last(), f.status)
      if (f.problem !== '全部') await choose(shop, f.problem)
      await configure('shop_product_card_list_index')
      await searchProduct()
      break
    case 'goods':
      await tab(period === '实时' ? f.type.replace('成交TOP20', ' | 成交TOP20') : f.type)
      if (f.scope && f.scope !== '全部') await radio('自营', f.scope)
      if (f.carrier && f.carrier !== '全部') await radio('直播', f.carrier)
      if (f.terminal && f.terminal !== '全部') await select(selects.last(), f.terminal)
      if (f.problem && f.problem !== '全部') await choose(shop, f.problem)
      await searchProduct()
      if (period !== '实时' && !f.keyword) {
        await tab('品类列表')
        await date()
      }
      break
    case 'goodsTraffic':
      await radio('自营直播', f.source, 0)
      await radio('自营直播', f.conversion, 1)
      break
  }
}
