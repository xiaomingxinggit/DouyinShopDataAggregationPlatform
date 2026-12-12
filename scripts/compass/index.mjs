import { parseArgs } from 'node:util'
import { commandFor, overviewPresets, presetRange } from './console.mjs'
import { rankingPeriods, rankingTitles } from './ranking.mjs'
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
  if ('kind' in values || 'period' in values) {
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
