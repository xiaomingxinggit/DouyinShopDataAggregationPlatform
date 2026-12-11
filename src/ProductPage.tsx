import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { captureTime, dateRange } from './overview'
import type { CaptureQuery } from './overview'
import { productHeadlineMetrics, productOverview } from './product'
import type { ProductRow } from './product'

export type ProductSnapshot = {
  shopId: string
  recordedAt: string
  query?: CaptureQuery & { page_no?: string }
  data: unknown
}

type ProductSelection = { shop: string; row: ProductRow }

function ShopProducts({ name, snapshot, busy, error, onInspect }: {
  name: string; snapshot?: ProductSnapshot; busy: boolean; error: boolean; onInspect: (row: ProductRow) => void
}) {
  const title = useId()
  const products = useMemo(() => snapshot ? productOverview(snapshot.data) : undefined, [snapshot])
  const page = products?.page
  const pageNumber = page?.number ?? snapshot?.query?.page_no
  const rows = products?.rows ?? []
  const summary = [dateRange(snapshot?.query), snapshot && `采集于 ${captureTime(snapshot.recordedAt)}`,
    pageNumber !== undefined && `第 ${pageNumber} 页`, `本页 ${rows.length} 件`, page?.total !== undefined && `罗盘返回共 ${page.total} 件`]
    .filter(Boolean).join(' · ')

  return <article className="shop-card products-shop">
    <h3 id={title}>{name}</h3>
    {snapshot ? <>
      <p className="muted">{summary}</p>
      {rows.length > 0 ? <div className="scroller" role="region" aria-labelledby={title} tabIndex={0}>
        <table className="product-table" aria-labelledby={title}>
          <thead><tr>
            <th scope="col">商品</th>
            {productHeadlineMetrics.map(metric => <th scope="col" key={metric.key}>{metric.label}</th>)}
            <th scope="col">明细</th>
          </tr></thead>
          <tbody>
            {rows.map((row, index) => <tr key={`${row.id}:${index}`}>
              <th scope="row" className="product-identity">
                {row.name || '未返回商品名称'}
                {row.id && <small className="muted">ID {row.id}</small>}
              </th>
              {productHeadlineMetrics.map(metric => {
                const value = row.metrics.find(item => item.key === metric.key)
                return <td key={metric.key} className="product-value">
                  {value?.text ?? '—'}{value?.raw && <small>接口原值</small>}
                </td>
              })}
              <td><button className="action show-json" type="button" aria-haspopup="dialog" onClick={() => onInspect(row)}>
                查看指标
              </button></td>
            </tr>)}
          </tbody>
        </table>
      </div> : <p className="muted product-empty">本页没有商品</p>}
    </> : <p className="muted">{busy ? '正在读取商品回包' : error ? '暂无可显示的商品回包' : '等待采集商品列表'}</p>}
  </article>
}

export function ProductPage({ shops, snapshots, busy, error, onRetry }: {
  shops: { id: string; name: string }[]; snapshots?: ProductSnapshot[]; busy: boolean; error: boolean; onRetry: () => void
}) {
  const [selected, setSelected] = useState<ProductSelection>()
  const dialog = useRef<HTMLDialogElement>(null)
  const recent = new Map(snapshots?.map(snapshot => [snapshot.shopId, snapshot]))

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal()
  }, [selected])

  return <>
    <h2 className="section-heading">商品列表</h2>
    {error && <div className="products-retry">
      <p role="status">暂时无法读取商品列表</p>
      <button className="action" type="button" disabled={busy} onClick={onRetry}>重试</button>
    </div>}
    <div className="products-grid" aria-busy={busy}>
      {shops.map(shop => <ShopProducts key={shop.id} name={shop.name} snapshot={recent.get(shop.id)} busy={busy} error={error}
        onInspect={row => setSelected({ shop: shop.name, row })} />)}
      {shops.length === 0 && !error && <p className="muted">{busy ? '正在读取商品列表' : '等待店铺上报商品列表'}</p>}
    </div>
    <dialog className="product-metrics-dialog" ref={dialog} aria-labelledby="product-metrics-title" onClose={() => setSelected(undefined)}>
      <header>
        <h2 id="product-metrics-title">{selected?.row.name || '商品指标'}</h2>
        <form method="dialog"><button className="action">关闭</button></form>
      </header>
      {selected && <>
        <p className="muted product-metric-context">{selected.shop}{selected.row.id && ` · ID ${selected.row.id}`}</p>
        <div className="product-metric-scroll" role="region" aria-label="商品全部指标" tabIndex={0}>
          {selected.row.metrics.length > 0 ? <dl className="metric-detail">
            {selected.row.metrics.map(metric => <div key={metric.key}>
              <dt>{metric.label}{metric.raw && <small>（接口原值）</small>}</dt>
              <dd>{metric.text}</dd>
            </div>)}
          </dl> : <p className="muted">该商品回包未包含指标</p>}
        </div>
      </>}
    </dialog>
  </>
}
