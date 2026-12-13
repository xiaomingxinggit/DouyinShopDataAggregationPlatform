import { join, resolve } from 'node:path'
import { withChrome } from './chrome.mjs'
import { failureMessage, validateQuery } from './console.mjs'
import { rankingCategory, rankingTitles } from './ranking.mjs'
import { buildRequests, readMetrics } from './report.mjs'
import { selectShops, shopNames } from './shops.mjs'
import { sections } from './sections.mjs'
import { saveReport } from './storage.mjs'

export const projectRoot = resolve(import.meta.dirname, '../..')

async function saveOverview(root, { from, to, shop, preset }, requests, responses, log) {
  const reports = requests.map(({ scope }, i) => {
    if (!responses?.[i]) throw new Error(scope + '缺少响应')
    try {
      const { request, selectedKeys } = responses[i]
      return { scope, request, selectedKeys, ...readMetrics(responses[i]) }
    } catch (error) {
      throw new Error(scope + '查询失败，' + error.message)
    }
  })

  const actualFrom = responses[0].from ?? from
  const actualTo = responses[0].to ?? to
  if (responses.some(item => (item.from ?? from) !== actualFrom || (item.to ?? to) !== actualTo)) {
    throw new Error('各销售类型的实际日期不一致，请稍后重新采集')
  }
  if (actualTo !== to) log('罗盘最近更新至 ' + actualTo + '，按实际日期归档')
  const metadata = { from: actualFrom, to: actualTo, shop, preset, fetchedAt: new Date().toISOString() }
  const id = await saveReport(root, { ...metadata, reports })
  for (const { scope, values } of reports) {
    const missing = Object.values(values).filter(value => value === '').length
    log(scope + ' ' + Object.keys(values).length + ' 项，空值 ' + missing + ' 项')
  }
  return id
}

async function runRanking(query, root, connect, options) {
  let id
  try {
    await connect(async visit => {
      options.log('正在采集 ' + rankingTitles[query.kind] + ' · ' + query.period + ' · ' + rankingCategory)
      const result = await visit(undefined, [], query)
      const { shop, from, to, rows, columns } = result ?? {}
      id = await saveReport(root, {
        ...query, category: rankingCategory, shop, from, to, columns, rows, fetchedAt: new Date().toISOString(),
      })
      options.log('已保存榜单 ' + rows.length + ' 条 · ' + id)
    }, { ...options, ranking: true })
  } catch (error) {
    throw Object.assign(new Error(failureMessage(error)), { reportId: id })
  }
  return id
}

export async function runCompass(input, {
  root = projectRoot, log = message => console.log(message), connect = withChrome, token, signal,
} = {}) {
  const query = validateQuery(input)
  const options = { cwd: join(root, 'output/playwright'), log, token, signal }
  const section = 'filters' in query && sections[query.kind]
  if ('kind' in query && !section) return runRanking(query, root, connect, options)
  const { from, to, scope, shop, preset } = query
  const shops = section?.single ? [undefined] : selectShops(shop)
  const requests = section ? [] : buildRequests(from, to, scope, preset)
  const failures = []
  let lastId
  let saved = 0
  try {
    await connect(async visit => {
      for (const [index, name] of shops.entries()) {
        const label = name ?? '当前授权店铺'
        const progress = message => log(`[${index + 1}/${shops.length}] ${label} ${message}`)
        progress(section ? '正在采集' + section.title + ' · ' + query.period : '正在采集…')
        try {
          if (section) {
            const result = await visit(name, [], query)
            if (!shopNames.includes(result?.shop) || name && result.shop !== name) throw new Error('报表与目标店铺不符')
            lastId = await saveReport(root, { ...query, ...result, fetchedAt: new Date().toISOString() })
            progress('已采集 ' + result.parts.length + ' 页 · ' + result.from + (result.to === result.from ? '' : ' 至 ' + result.to))
          } else {
            const responses = await visit(name, requests)
            lastId = await saveOverview(root, { from, to, shop: name, preset }, requests, responses, progress)
          }
          saved++
          progress('已保存到 SQLite · ' + lastId)
        } catch (error) {
          // 用户主动结束整批等待，保留之前的报表，不将当前店标成采集失败。
          if (signal?.aborted) throw error
          const reason = '采集失败，' + failureMessage(error)
          progress(reason)
          failures.push(label + ' ' + reason)
          if (error.fatal === true) {
            const skipped = shops.slice(index + 1)
            if (skipped.length) failures.push('任务已中止，未采集 ' + skipped.join('、'))
            break
          }
        }
      }
    }, { ...options, preload: preset === '实时' ? requests[0] : undefined })
  } catch (error) {
    // 恢复原店或断开连接失败时，保留已经写好的报表和单店错误。
    failures.push(failureMessage(error))
  }
  if (failures.length) {
    const message = '已保存 ' + saved + '/' + shops.length + ' 家店铺的报表。' + failures.join('。')
    throw Object.assign(new Error(message), { reportId: lastId })
  }
  return lastId
}
