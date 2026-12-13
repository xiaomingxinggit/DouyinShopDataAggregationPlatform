import { parseArgs } from 'node:util'
import { commandFor, overviewPresets, presetRange } from './console.mjs'
import { rankingPeriods, rankingTitles } from './ranking.mjs'
import { isSection, sections } from './sections.mjs'
import { shopNames } from './shops.mjs'
import { projectRoot, runCompass } from './task.mjs'
import { databasePath, reportDirectory } from './storage.mjs'

const usage = [
  '用法  npm run compass -- YYYY-MM-DD [YYYY-MM-DD] [--scope 全店|自营|合作] [--shop 店铺全名]',
  '经营概况快捷周期（' + overviewPresets.join('、') + '）无需附加日期，可指定 --scope 和 --shop。',
  'npm run compass -- --preset 实时',
  '经营概况默认采集全部三家，可单选 ' + shopNames.join('、'),
  '行业榜单使用当前登录账号采集一次，无需指定店铺。',
  rankingTitles.merchant + '（' + rankingPeriods.merchant.join('、') + '）',
  commandFor({ kind: 'merchant', period: '近7天' }),
  rankingTitles.product + '（' + rankingPeriods.product.join('、') + '）',
  commandFor({ kind: 'product', period: '实时' }),
  '其他板块  ' + Object.entries(sections).map(([kind, s]) => kind + '（' + s.title + '）').join('、'),
  commandFor({ kind: 'income', period: '近7天' }),
  commandFor({ kind: 'videoRank' }),
  '自然周期可省略起止日期，指定自然周时需从周一至周日，例如',
  'npm run compass -- --kind trade --period 自然周 --from 2026-11-30 --to 2026-12-06',
  'npm run compass -- --kind cards --period 近7天 --filter type=成交TOP20 --filter status=在架',
  '商品卡列表和商品列表支持 keyword 搜索名称或 ID。直播概览及列表和直播复盘支持 author 指定完整昵称。',
  commandFor({ kind: 'goods', period: '实时', shop: shopNames[2], filters: { keyword: '短靴' } }),
  commandFor({ kind: 'review', shop: shopNames[2], filters: { author: shopNames[2], range: '不限' } }),
  '自定义日期使用 --period 自定义 --from YYYY-MM-DD --to YYYY-MM-DD，可重复传 --filter 字段=值。',
  '从 SQLite 导出 JSON 和 CSV  npm run compass -- --export 报表编号',
].join('\n')

async function main() {
  let options
  try {
    options = parseArgs({
      allowPositionals: true,
      options: {
        scope: { type: 'string' }, shop: { type: 'string' }, help: { type: 'boolean', short: 'h' },
        kind: { type: 'string' }, period: { type: 'string' },
        from: { type: 'string' }, to: { type: 'string' }, filter: { type: 'string', multiple: true },
        preset: { type: 'string' }, export: { type: 'string' },
      },
    })
  } catch {
    throw new Error(usage)
  }
  if (options.values.help) return console.log(usage)
  const { values, positionals } = options
  if ('export' in values) {
    if (positionals.length || Object.keys(values).length !== 1) throw new Error(usage)
    return console.log(await reportDirectory(projectRoot, values.export))
  }
  if (isSection(values.kind)) {
    if (positionals.length) throw new Error(usage)
    const { filter = [], ...input } = values
    const filters = Object.create(null)
    for (const pair of filter) {
      const [key, value, ...extra] = pair.split('=')
      if (!key || !value || extra.length || key in filters) throw new Error('筛选项必须为不重复的 字段=值')
      filters[key] = value
    }
    await runCompass({ ...input, filters })
  } else if ('filter' in values || 'from' in values || 'to' in values) {
    throw new Error(usage)
  } else if ('kind' in values || 'period' in values) {
    if (positionals.length) throw new Error(usage)
    await runCompass(values)
  } else if ('preset' in values) {
    if (positionals.length) throw new Error(usage)
    await runCompass({ ...presetRange(values.preset), ...values })
  } else {
    if (positionals.length < 1 || positionals.length > 2) throw new Error(usage)
    const [from, to = from] = positionals
    await runCompass({ from, to, ...values })
  }
  console.log(databasePath(projectRoot))
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
