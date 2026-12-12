import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { origin, recentDays } from './report.mjs'
import { labels } from './metrics.mjs'
import { checkedShop, dateFields, matchOverview, pageControls, queryPage } from './page.mjs'
import { matchRank, queryRankPage, rankTarget } from './rank-page.mjs'
import { decodeRankPage } from './rank-decode.mjs'
import { rankingTitles } from './ranking.mjs'
import { installPointer, movePointer } from './pointer.mjs'
import { installPopupCleanup } from './popups.mjs'
import { shopIds, shopNames } from './shops.mjs'

const cli = resolve(import.meta.dirname, '../../playwright-cli/playwright-cli.js')
const exec = promisify(execFile)

async function runCli(args, failure, cwd, token) {
  try {
    const env = { ...process.env, NO_UPDATE_NOTIFIER: '1' }
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
    delete env.PLAYWRIGHT_MCP_EXTENSION_TOKEN
    if (args.includes('attach')) {
      if (token) env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = token
      // 只让独立的令牌会话在意外断连时关闭全部标签，手动选择的标签归用户所有。
      env.PLAYWRIGHT_MCP_RESUME_SESSION = '0'
      env.PLAYWRIGHT_MCP_BACKGROUND = '0'
      env.PLAYWRIGHT_MCP_CLOSE_TABS_ON_DISCONNECT = env.PLAYWRIGHT_MCP_EXTENSION_TOKEN ? '1' : '0'
    }
    const { stdout } = await exec(process.execPath, [cli, ...args], {
      cwd, env, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 180000,
    })
    return JSON.parse(stdout)
  } catch {
    // CLI 错误可能包含浏览器详情、页面 URL 或原始响应。
    throw new Error(failure)
  }
}

// 每个 CLI 会话有独立的 BrowserContext。只在它的内存里暂存临时页与采集进度，
// 不向商家页面写入会话信息，也不按标签顺序寻找需要恢复的页面。
async function checkVerification(page, { session, cancel }) {
  const context = page.context()
  const key = Symbol.for(session)
  const pending = context[key]
  if (!pending || pending.shop.isClosed()) return { error: 'closed' }
  const { shop, auto } = pending
  if (cancel) {
    delete context[key]
    if (!auto) await shop.close()
    return { stopped: true }
  }

  // 短时观察可以响应「结束等待」，也使每次 CLI 调用都在会话超时之前返回。
  const verification = shop.locator('#captcha_container:visible')
  try {
    await verification.waitFor({ state: 'hidden', timeout: 2000 })
    return { waiting: false }
  } catch (error) {
    if (shop.isClosed()) return { error: 'closed' }
    if (error.name === 'TimeoutError') return { waiting: true }
    throw error
  }
}

const errors = {
  rankRoute: '无法从商品卡菜单打开指定榜单，请检查当前账号权限或页面入口',
  rankCategory: '未能选中三级类目「鞋靴箱包 / 鞋靴 / 女鞋」，已停止采集',
  rankPeriod: '未能确认榜单或快捷周期，请检查页面筛选条件',
  rankResponse: '未收到与所选榜单、三级类目和日期一致的有效响应，请检查页面及账号权限',
  rankData: '榜单数据结构、名次或分页异常，未保存不完整结果',
  panel: '罗盘经营概况未能打开「指标配置」面板，请检查页面是否已加载或有弹窗遮挡',
  configure: '无法确认罗盘指标配置中的 48 项，请检查页面是否改版或部分指标不可选',
  scope: '无法切换罗盘售卖类型，请检查页面状态',
  date: '无法在罗盘日期控件中选中指定周期或日期，请检查可选范围',
  response: '未收到对应日期和售卖类型的经营概况响应，请检查罗盘页面',
  incomplete: '罗盘返回的指标不足 48 项，请检查店铺的指标配置',
  login: '未进入电商罗盘，请先在 Chrome 登录抖店并检查店铺权限',
  outside: '当前店铺不在指定的三家店铺范围内，请切换到已授权的店铺后重试',
  denied: '未找到唯一匹配且可用的店铺授权，请检查店铺名称和账号权限',
  switch: '未能确认切换到目标店铺，请检查罗盘的「切换数据视角」',
  changed: '采集期间登录店铺发生变化，已丢弃本店结果，请勿在运行时手动切店',
  closed: '验证中的罗盘标签页已关闭或连接丢失，本批任务已停止',
}

export async function withChrome(collect, {
  cwd = resolve(import.meta.dirname, '../../output/playwright'), log = () => {},
  token = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN, run = runCli, signal, ranking = false, preload,
} = {}) {
  await mkdir(cwd, { recursive: true })
  const session = 'compass-' + randomUUID().slice(0, 12)
  const auto = Boolean(token)
  let original
  let active
  let interrupted = false

  function execute(fn, options) {
    const shared = [checkedShop, pageControls, installPointer, movePointer, installPopupCleanup, dateFields]
    const helpers = fn === queryPage ? [...shared, matchOverview, recentDays].join('\n')
      : fn === queryRankPage ? [...shared, matchRank, decodeRankPage].join('\n') : ''
    const code = 'async page => {\n' + helpers + '\nreturn (' + fn.toString() + ')(page,' + JSON.stringify(options) + ')\n}'
    return run(['-s=' + session, '--raw', 'run-code', code],
      '访问罗盘失败，请检查 Chrome 扩展连接、抖店登录状态和网络后重试', cwd)
  }

  async function collectRanking(input) {
    const now = Date.now()
    const target = rankTarget(input, now)
    const alternate = rankTarget({ kind: target.kind, period: target.period === '近1天' ? '近7天' : '近1天' }, now)
    const rows = []
    const ids = new Set()
    let first
    for (let pageNo = 1; pageNo <= (first ? Math.ceil(first.total / first.pageSize) : 1); pageNo++) {
      const args = { session, origin, auto, shopIds, target, alternate, pageNo }
      let part = await execute(queryRankPage, args)
      while (part?.error === 'verification') {
        await waitForClear(rankingTitles[target.kind])
        part = await execute(queryRankPage, { ...args, resume: true })
      }
      if (part?.error) throw new Error('第 ' + pageNo + ' 页，' + (errors[part.error] || errors.rankResponse))
      if (!shopNames.includes(part?.shop) || (first && first.shop !== part.shop)) throw new Error(errors.changed)
      if (pageNo === 1) log(part.replayed
        ? '目标周期未触发请求，已通过同榜单「' + alternate.period + '」请求读取「' + target.period + '」'
        : '已收到页面「' + target.period + '」的榜单响应')
      first ??= part
      if (part.total !== first.total || part.pageSize !== first.pageSize || !Array.isArray(part.rows) ||
          JSON.stringify(part.columns) !== JSON.stringify(first.columns)) throw new Error(errors.rankData)
      for (const row of part.rows) {
        const id = row.values[1]
        if (!id || ids.has(id)) throw new Error('榜单出现重复条目，未保存本次结果，请稍后重新采集')
        ids.add(id)
        rows.push(row)
      }
      log('第 ' + pageNo + '/' + Math.ceil(first.total / first.pageSize) + ' 页 · 已采集 ' + rows.length + '/' + first.total + ' 条')
    }
    if (rows.length !== first.total) throw new Error(errors.rankData)
    return { shop: first.shop, from: target.from, to: target.to, columns: first.columns, rows }
  }

  async function waitForClear(target) {
    const label = target ? target + ' · ' : ''
    log(label + '检测到滑块验证码，采集已暂停。验证提示消失后自动继续。', { waitingForVerification: true })
    try {
      while (!signal?.aborted) {
        const result = await execute(checkVerification, { session })
        if (signal?.aborted) break
        if (typeof result?.waiting !== 'boolean') throw new Error(errors.closed)
        if (!result.waiting) {
          log(label + '滑块验证码提示已消失，正在重新核对店铺…')
          return
        }
      }
      throw new Error('已结束等待，本批任务已停止')
    } catch (error) {
      // 验证期间只释放本任务的临时页，不再切换店铺。
      interrupted = true
      if (!auto) await execute(checkVerification, { session, cancel: true }).catch(() => {})
      throw Object.assign(error, { fatal: true })
    }
  }

  async function visit(target, requests = []) {
    const args = { session, origin, auto, shopIds, target, expected: active, requests, metrics: labels,
      preload: auto && !target ? preload : undefined }
    // 若 CLI 在点击后断开，下一步必须重新获取当前身份。
    active = undefined
    let result = await execute(queryPage, args)
    while (result?.error === 'verification') {
      await waitForClear(target)
      result = await execute(queryPage, { ...args, resume: true })
    }
    if (result?.error === 'denied') active = args.expected
    if (result?.error || !shopNames.includes(result?.shop) ||
        (target && (result.shop !== target || !Array.isArray(result.responses)))) {
      interrupted = !['denied', 'switch', 'panel', 'configure', 'scope', 'date', 'response', 'incomplete'].includes(result?.error)
      const message = errors[result?.error] || errors.login
      throw Object.assign(new Error(message), { fatal: interrupted })
    }
    active = result.shop
    if (requests.length) log(active + (result.configured ? ' · 已补选并保存 48 项指标' : ' · 已核对 48 项指标'))
    result.responses?.forEach((item, i) => {
      if (item.fallback) log(active + ' · ' + requests[i].scope + ' 未触发目标请求，已用「' + item.fallback + '」补取目标周期')
    })
    return result.responses
  }

  let failure
  try {
    log(auto ? '正在自动配对 Chrome 扩展…' : '请在 Chrome 的 Playwright 扩展页确认连接。')
    await run(['--json', 'attach', '--extension=chrome', '--session=' + session, '--no-tab-group', '--idle-timeout=180000'],
      auto ? 'Chrome 自动配对失败，请检查 Playwright 扩展和 Token 是否有效'
        : '连接 Chrome 失败，请检查仓库 CLI 依赖、Playwright 扩展或连接确认页', cwd, token)
    log('已连接 Chrome，正在前台自动采集，核对当前店铺…')
    if (ranking) return await collect((_shop, _requests, input) => collectRanking(input))
    await visit()
    original = active
    log('当前店铺 · ' + original)
    return await collect(visit)
  } catch (error) {
    failure = error
    throw error
  } finally {
    const issues = []
    if (ranking && !auto && !interrupted) {
      try {
        await execute(checkVerification, { session, cancel: true })
      } catch {
        issues.push('无法关闭本次榜单的临时标签页，请检查 Chrome')
      }
    }
    if (original && !interrupted && active !== original) {
      try {
        log('正在恢复原店 · ' + original)
        await visit(original)
      } catch (error) {
        if (error.fatal) issues.push(error.message)
        issues.push('未能恢复原店 ' + original + '，请在罗盘确认当前店铺')
      }
    }
    const detach = ['-s=' + session, '--json', 'detach']
    if (auto) detach.push('--close-tabs')
    try {
      await run(detach, '无法清理临时会话 ' + session + '，请检查 Chrome 中的 Playwright 连接', cwd)
    } catch (error) {
      issues.push(error.message)
    }
    if (issues.length) {
      if (failure) failure.message += '。' + issues.join('。')
      else throw new Error(issues.join('。'))
    }
  }
}
