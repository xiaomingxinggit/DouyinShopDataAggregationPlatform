import { rankingCategory, rankingPeriods, rankingTitles } from '../scripts/compass/ranking.mjs'
import type { RankingQuery } from './runtime'

export function Tabs<T extends string>({ label, panel, names, active, select }: {
  label: string
  panel: string
  names: Record<T, string>
  active: T
  select: (value: T) => void
}) {
  const keys = Object.keys(names) as T[]
  return <div className="tabs" role="tablist" aria-label={label}>
    {keys.map((key, index) => <button type="button" key={key} role="tab" id={key + '-tab'}
      aria-controls={panel} aria-selected={active === key} tabIndex={active === key ? 0 : -1}
      onClick={() => select(key)} onKeyDown={event => {
        let next
        if (event.key === 'ArrowLeft') next = (index + keys.length - 1) % keys.length
        else if (event.key === 'ArrowRight') next = (index + 1) % keys.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = keys.length - 1
        else return
        event.preventDefault()
        select(keys[next])
        document.getElementById(keys[next] + '-tab')?.focus()
      }}>{names[key]}</button>)}
  </div>
}

export function RankingFields({ query, disabled, change }: {
  query: RankingQuery
  disabled: boolean
  change: (value: RankingQuery) => void
}) {
  const { kind } = query
  return <>
    <dl className="ranking-info">
      <dt>行业类目</dt><dd>{rankingCategory}</dd>
      <dt>榜单类型</dt><dd>{rankingTitles[kind]} TOP200</dd>
      <dt>其他筛选</dt><dd>沿用罗盘默认设置</dd>
    </dl>
    <fieldset disabled={disabled}>
      <legend>统计周期</legend>
      <div className="scopes periods">
        {rankingPeriods[kind].map(period => <label key={period}>
          <input type="radio" name="period" value={period} checked={query.period === period}
            onChange={() => change({ kind, period })}/>
          <span>{period}</span>
        </label>)}
      </div>
    </fieldset>
    <p className="ranking-note">仅用当前账号采集本榜单一次，不切换店铺。</p>
  </>
}
