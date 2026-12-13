import { rankingCategory } from '../scripts/compass/ranking.mjs'
import { naturalRange, sectionOptions } from '../scripts/compass/sections.mjs'
import { shopNames } from '../scripts/compass/shops.mjs'
import type { SectionQuery } from './runtime'

export function ShopFields({ shop, disabled, change }: {
  shop?: string
  disabled: boolean
  change: (shop?: string) => void
}) {
  return <fieldset disabled={disabled}>
    <legend>采集店铺</legend>
    <div className="shops">
      {[undefined, ...shopNames].map(name => <label key={name ?? 'all'}>
        <input type="radio" name="shop" value={name ?? ''} checked={shop === name}
          onChange={() => change(name)}/>
        {name ?? `全部 ${shopNames.length} 家店`}
      </label>)}
    </div>
  </fieldset>
}

export function SectionFields({ query, disabled, yesterday, change }: {
  query: SectionQuery
  disabled: boolean
  yesterday: string
  change: (value: SectionQuery) => void
}) {
  const { kind, period, filters } = query
  const config = sectionOptions(kind, filters, period)
  const platform = ['退后购买榜', '同行低退榜', '看后搜视频榜'].includes(filters.type)
  const search = (key: string, value: string) => {
    const next = { ...filters }
    if (value) next[key] = value
    else delete next[key]
    change({ ...query, filters: next })
  }
  const set = (next: Partial<SectionQuery>) => {
    const { from, to, ...current } = query
    const requested = next.period ?? period
    const newConfig = sectionOptions(kind, next.filters ?? filters, requested)
    const value = newConfig.periods.includes(requested) ? requested : newConfig.period
    const dates = value === '自定义'
      ? { from: next.from ?? from ?? yesterday, to: next.to ?? to ?? yesterday }
      : value === period && value.startsWith('自然') && from ? { from, to } : {}
    change({ ...current, ...next, filters: newConfig.filters, period: value,
      ...dates })
  }
  return <>
    {config.single
      ? <dl className="ranking-info">
          <dt>行业类目</dt><dd>{platform ? '平台默认范围' : rankingCategory}</dd>
          <dt>采集店铺</dt><dd>当前登录店铺</dd>
        </dl>
      : <ShopFields shop={query.shop} disabled={disabled} change={shop => set({ shop })}/>}
    <fieldset disabled={disabled}>
      <legend>统计周期</legend>
      <div className="presets section-periods">
        {config.periods.map(name => <button key={name} type="button"
          onClick={() => set({ period: name })} aria-pressed={name === period}>{name}</button>)}
      </div>
      {period === '自定义' && <div className="dates">
        <input aria-label="开始日期" type="date" required max={yesterday} value={query.from ?? ''}
          onChange={e => set({ from: e.target.value })}/>
        <span>至</span>
        <input aria-label="结束日期" type="date" required max={yesterday} value={query.to ?? ''}
          onChange={e => set({ to: e.target.value })}/>
      </div>}
      {period.startsWith('自然') && <div className="dates natural-date">
        <input aria-label={period === '自然周' ? '选择周内日期' : '选择' + period}
          type={period === '自然月' ? 'month' : 'date'}
          max={period === '自然月' ? yesterday.slice(0, 7) : yesterday}
          value={query.from?.slice(0, period === '自然月' ? 7 : 10) ?? ''}
          onChange={event => {
            const { from, to, ...rest } = query
            change({ ...rest, ...naturalRange(period, event.target.value) })
          }}/>
        {query.from
          ? <><span>{query.to !== query.from ? query.from + ' 至 ' + query.to : ''}</span>
              <button type="button" className="text-button" onClick={() => {
                const { from, to, ...rest } = query
                change(rest)
              }}>清除</button></>
          : <span>最近可用的完整{period}</span>}
      </div>}
    </fieldset>
    {!!config.fields.length && <fieldset disabled={disabled} className="section-filters" aria-label="筛选条件">
      {config.fields.map(({ key, label, options }) =>
        <label key={key} className={config.fields.length === 1 ? 'wide' : undefined}>
          <span>{label}</span>
          {!options.length ? <input type="search" name={key} autoComplete="off"
            placeholder={key === 'author' ? '完整昵称，可留空' : '按名称或 ID 搜索，可留空'}
            value={filters[key] ?? ''} onChange={event => search(key, event.target.value)}/>
          : key === 'campaign' ? <input type="search" name={key} maxLength={32} placeholder="最近一场，可填活动关键词"
            value={filters[key] === '最近一场' ? '' : filters[key]}
            onChange={event => change({ ...query, filters: { ...filters, campaign: event.target.value || '最近一场' } })}/>
          : <select value={filters[key]} name={key} disabled={options.length === 1}
            onChange={event => set({ filters: { ...filters, [key]: event.target.value } })}>
            {options.map(value => <option key={value} value={value}>{value}</option>)}
          </select>}
        </label>)}
    </fieldset>}
  </>
}
