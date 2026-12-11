import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  captureTime, dateRange, headlineMetrics, knownMetrics, metricDisplay,
  metricFields, metricGroups, overviewMetrics,
} from './overview'
import type { CaptureQuery, MetricField } from './overview'
import { ManualPush } from './ManualPush'
import { ProductPage } from './ProductPage'
import type { ProductSnapshot } from './ProductPage'
import './style.css'

type Shop = { id: string; name: string }
type Snapshot = { shopId: string; recordedAt: string; data: unknown; query?: CaptureQuery }
type Capture = {
  id: string; shopId?: string; shopName?: string; recordedAt: string; transport: string
  method: string; host: string; path: string; status: number | null; data?: unknown
}
type Page = { shops?: Shop[]; latestCore?: Snapshot[]; latestProducts?: ProductSnapshot[]; events: Capture[]; nextBefore: string | null }
type PageResult = { key: string; data?: Page; error?: boolean }

const tabs = [
  { id: 'operation', label: '经营概况', path: '/api/compass/operation-status' },
  { id: 'products', label: '商品列表', path: '/api/compass/products' },
  { id: 'records', label: '采集归档', path: '/api/compass/events' },
] as const
type Tab = typeof tabs[number]
type CursorTrail = (string | null)[]
type ArchiveKind = '' | 'overview' | 'products'

function MetricList({ values, fields, compact = false }: {
  values: Record<string, unknown>; fields: readonly MetricField[]; compact?: boolean
}) {
  return <dl className={compact ? 'metric-detail' : 'metric-grid'}>
    {fields.map(([key, label]) => {
      const metric = metricDisplay(values[key])
      return <div key={key}>
        <dt>{label}{metric?.raw && <small>（接口原值）</small>}</dt>
        <dd>{metric?.text ?? '—'}</dd>
      </div>
    })}
  </dl>
}

function ShopCard({ name, snapshot, expanded, onToggle }: {
  name: string; snapshot?: Snapshot; expanded: boolean; onToggle: (expanded: boolean) => void
}) {
  const values = overviewMetrics(snapshot?.data)
  const recognized = metricFields.filter(([key]) => Object.hasOwn(values, key)).length
  const otherFields: MetricField[] = Object.keys(values).filter(key => !knownMetrics.has(key)).map(key => [key, key])
  return <article className="shop-card">
    <h3>{name}</h3>
    {snapshot ? <p className="muted">
      {dateRange(snapshot.query) && `${dateRange(snapshot.query)} · `}采集于 {captureTime(snapshot.recordedAt)}
    </p> : <p className="muted">等待采集经营概况</p>}
    <MetricList fields={headlineMetrics} values={values} />
    <details open={expanded} onToggle={event => onToggle(event.currentTarget.open)}>
      <summary>全部指标 <span className="metric-count">{recognized}/{metricFields.length}</span></summary>
      {metricGroups.map(([group, fields]) => <div className="metric-section" key={group}>
        <h4>{group}</h4>
        <MetricList compact fields={fields} values={values} />
      </div>)}
      {otherFields.length > 0 && <div className="metric-section">
        <h4>其他经营指标</h4>
        <MetricList compact fields={otherFields} values={values} />
      </div>}
    </details>
  </article>
}

function captureShop(event: Capture) {
  return event.shopName || event.shopId || '—'
}

function ArchiveTable({ events, busy, error, onInspect }: {
  events: Capture[]; busy: boolean; error: boolean; onInspect: (event: Capture) => void
}) {
  const columns = ['采集时间', '店铺', '通道', '方法', '接口', '状态', '响应']
  return <div className="scroller" role="region" aria-label="采集归档" tabIndex={0}>
    <table>
      <caption>采集归档</caption>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody aria-busy={busy}>
        {events.length === 0 && <tr><td colSpan={columns.length}>
          {busy ? '正在读取数据' : error ? '暂时无法读取数据' : '暂无采集归档'}
        </td></tr>}
        {events.map(event => <tr key={`${event.shopId ?? ''}:${event.id}`}>
          <td className="nowrap">{captureTime(event.recordedAt)}</td>
          <td className="shop-name">{captureShop(event)}</td>
          <td>{event.transport}</td>
          <td>{event.method}</td>
          <td className="route">{event.host}{event.path}</td>
          <td className="nowrap">{event.status ?? '—'}</td>
          <td>{Object.hasOwn(event, 'data')
            ? <button className="action show-json" type="button" onClick={() => onInspect(event)}>查看 JSON</button>
            : '—'}</td>
        </tr>)}
      </tbody>
    </table>
  </div>
}

function Dashboard() {
  const [active, setActive] = useState<Tab>(tabs[0])
  const [selected, setSelected] = useState('')
  const [shops, setShops] = useState<Shop[]>([])
  const [connected, setConnected] = useState<boolean | null>(null)
  const [archiveTrail, setArchiveTrail] = useState<CursorTrail>([null])
  const [archiveKind, setArchiveKind] = useState<ArchiveKind>('')
  const [result, setResult] = useState<PageResult>()
  const [loading, setLoading] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [requestVersion, setRequestVersion] = useState(0)
  const [focused, setFocused] = useState(false)
  const [inspected, setInspected] = useState<Capture>()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const dialog = useRef<HTMLDialogElement>(null)
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([])

  const isArchive = active.id === 'records'
  const isProducts = active.id === 'products'
  const before = isArchive ? archiveTrail.at(-1) : null
  const kind = isArchive ? archiveKind : ''
  const pageKey = JSON.stringify([active.id, selected, before, kind])
  const current = result?.key === pageKey ? result : undefined
  const data = current?.data
  const busy = loading || !current
  const canPageBack = !busy && archiveTrail.length > 1
  const nextBefore = data?.nextBefore
  const canPageForward = !busy && Boolean(nextBefore)
  const visibleShops = selected ? shops.filter(shop => shop.id === selected) : shops
  const recent = new Map(data?.latestCore?.map(snapshot => [snapshot.shopId, snapshot]))

  useEffect(() => {
    const stream = new EventSource('/api/compass/stream')
    stream.addEventListener('status', event => {
      const status = JSON.parse(event.data) as { shops?: Shop[] }
      if (Array.isArray(status.shops)) setShops(status.shops)
      setConnected(true)
      setDirty(true)
    })
    stream.addEventListener('error', () => setConnected(false))
    return () => stream.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams()
    if (!isProducts) query.set('limit', isArchive ? '50' : '1')
    if (selected) query.set('shopId', selected)
    if (before) query.set('before', before)
    if (kind) query.set('kind', kind)
    setLoading(true)
    const url = query.size ? `${active.path}?${query}` : active.path
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json() as Page
      if (controller.signal.aborted) return
      if (Array.isArray(payload.shops)) setShops(payload.shops)
      setResult({ key: pageKey, data: payload })
    }).catch(() => {
      if (controller.signal.aborted) return
      setResult(previous => ({ key: pageKey, data: previous?.key === pageKey ? previous.data : undefined, error: true }))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [active.path, before, isArchive, isProducts, kind, pageKey, requestVersion, selected])

  useEffect(() => {
    if (!dirty || busy || focused || inspected || (isArchive && archiveTrail.length > 1)) return
    const timer = setTimeout(() => {
      setDirty(false)
      setRequestVersion(version => version + 1)
    }, 150)
    return () => clearTimeout(timer)
  }, [archiveTrail.length, busy, dirty, focused, inspected, isArchive])

  useEffect(() => {
    if (inspected && !dialog.current?.open) dialog.current?.showModal()
  }, [inspected])

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    tabButtons.current[next]?.focus()
    setActive(tabs[next])
  }

  const connectionLabel = connected === null ? '正在连接本机采集服务' : connected === false
    ? '正在重连本机采集服务' : shops.length ? `本机采集服务已连接，已登记 ${shops.length} 家店铺` : '本机采集服务已连接'

  return <>
    <main>
      <header>
        <h1>罗盘采集总控</h1>
        <div className="header-actions">
          <ManualPush />
          <a className="action" href="/compass_collector.user.js">安装采集脚本</a>
          <a className="action" href="/compass_collector.user.js" target="_blank" rel="noopener">更新油猴脚本</a>
        </div>
      </header>
      <div className="tabs" role="tablist" aria-label="总控页面">
        {tabs.map((tab, index) => <button key={tab.id} id={`${tab.id}-tab`} role="tab" type="button"
          aria-controls={`${tab.id}-panel`} aria-selected={active.id === tab.id} tabIndex={active.id === tab.id ? 0 : -1}
          ref={button => { tabButtons.current[index] = button }} onClick={() => setActive(tab)}
          onKeyDown={event => moveTab(event, index)}>{tab.label}</button>)}
      </div>
      <div className="toolbar">
        <div className="toolbar-filters">
          <div className="toolbar-filter">
            <label htmlFor="shop-filter">店铺</label>
            <select id="shop-filter" value={selected} onChange={event => {
              setSelected(event.target.value)
              setArchiveTrail([null])
            }}>
              <option value="">全部店铺</option>
              {shops.map(shop => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
            </select>
          </div>
          {isArchive && <div className="toolbar-filter">
            <label htmlFor="archive-kind">归档类型</label>
            <select id="archive-kind" value={archiveKind} onChange={event => {
              setArchiveKind(event.currentTarget.value as ArchiveKind)
              setArchiveTrail([null])
            }}>
              <option value="">全部</option>
              <option value="overview">经营概况</option>
              <option value="products">商品列表</option>
            </select>
          </div>}
        </div>
        <p role="status">{connectionLabel}</p>
      </div>
      {tabs.map(tab => <section key={tab.id} id={`${tab.id}-panel`} role="tabpanel" aria-labelledby={`${tab.id}-tab`}
        hidden={tab.id !== active.id} onFocus={() => setFocused(true)} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
        }}>
        {tab.id === active.id && (isProducts ? <ProductPage shops={visibleShops} snapshots={data?.latestProducts}
          busy={busy} error={Boolean(current?.error)} onRetry={() => setRequestVersion(version => version + 1)} /> : isArchive ? <>
          <p className="muted archive-note">包含此前保留的采集记录。</p>
          <ArchiveTable events={data?.events ?? []} busy={busy}
            error={Boolean(current?.error)} onInspect={setInspected} />
          <footer aria-label="采集归档翻页">
            <p role="status">{current?.error ? '暂时无法读取数据' : archiveTrail.length > 1 ? `第 ${archiveTrail.length} 页` : ''}</p>
            <div className="paging">
              {current?.error && <button className="action" type="button" disabled={busy}
                onClick={() => setRequestVersion(version => version + 1)}>重试</button>}
              <button className="action" type="button" aria-disabled={!canPageBack}
                onClick={() => { if (canPageBack) setArchiveTrail(archiveTrail.slice(0, -1)) }}>较新</button>
              <button className="action" type="button" aria-disabled={!canPageForward}
                onClick={() => { if (canPageForward && nextBefore) setArchiveTrail([...archiveTrail, nextBefore]) }}>较早</button>
            </div>
          </footer>
          <dialog ref={dialog} aria-labelledby="response-title" onClose={() => setInspected(undefined)}>
            <header>
              <h2 id="response-title">{inspected ? `${captureShop(inspected)} · ${inspected.host}${inspected.path}` : '接口响应'}</h2>
              <form method="dialog"><button className="action">关闭</button></form>
            </header>
            <pre tabIndex={0}>{inspected ? JSON.stringify(inspected.data, null, 2) : ''}</pre>
          </dialog>
        </> : <>
          <h2 className="section-heading">经营概况</h2>
          {current?.error && <p role="status">暂时无法读取经营概况</p>}
          <div className="shop-grid" id="shop-grid">
            {visibleShops.map(shop => <ShopCard key={shop.id} name={shop.name} snapshot={recent.get(shop.id)}
              expanded={expanded.has(shop.id)} onToggle={open => setExpanded(previous => {
                if (previous.has(shop.id) === open) return previous
                const next = new Set(previous)
                if (open) next.add(shop.id)
                else next.delete(shop.id)
                return next
              })} />)}
            {visibleShops.length === 0 && !current?.error && <p className="muted">等待店铺上报经营概况</p>}
          </div>
        </>)}
      </section>)}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<Dashboard />)
