import { useEffect, useRef, useState } from 'react'
import { captureTime, dateRange } from './overview'
import type { CaptureQuery } from './overview'

type Preview = {
  range: string
  query?: CaptureQuery
  captures: { shopId: string; eventId: string; shopName: string; recordedAt: string; metricCount: number }[]
  products?: { shopId: string; eventId: string; recordedAt: string; query?: CaptureQuery; pageNo?: number; productCount: number }[]
}
type PreviewResponse = { configured: boolean; preview: Preview | null }
type Delivery = { state: 'idle' | 'posting' | 'queued' | 'sent' | 'uncertain' | 'rejected'; message?: string }

const endpoint = '/api/compass/summary/manual'

export function ManualPush() {
  const dialog = useRef<HTMLDialogElement>(null)
  const previewRequest = useRef<AbortController | null>(null)
  const requestId = useRef('')
  const submitting = useRef(false)
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<PreviewResponse>()
  const [previewError, setPreviewError] = useState(false)
  const [delivery, setDelivery] = useState<Delivery>({ state: 'idle' })
  const preview = result?.preview
  const productsByShop = new Map(preview?.products?.map(product => [product.shopId, product]))

  function loadPreview() {
    previewRequest.current?.abort()
    const controller = new AbortController()
    previewRequest.current = controller
    setResult(undefined)
    setPreviewError(false)
    void fetch(endpoint, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json() as PreviewResponse
      if (!controller.signal.aborted) setResult(data)
    }).catch(() => {
      if (!controller.signal.aborted) setPreviewError(true)
    })
  }

  function show() {
    dialog.current?.showModal()
    setOpen(true)
    if (submitting.current || ['posting', 'queued', 'uncertain'].includes(delivery.state)) return
    requestId.current = ''
    setDelivery({ state: 'idle' })
    loadPreview()
  }

  function close() {
    previewRequest.current?.abort()
    setOpen(false)
  }

  async function send() {
    if (!preview || !result?.configured || submitting.current) return
    submitting.current = true
    const id = requestId.current || crypto.randomUUID()
    requestId.current = id
    setDelivery({ state: 'posting' })
    try {
      const captures = preview.captures.map(({ shopId, eventId }) => ({ shopId, eventId }))
      const products = preview.products?.map(({ shopId, eventId }) => ({ shopId, eventId }))
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Compass-Dashboard': '1' },
        body: JSON.stringify({ id, range: preview.range, captures, products }),
        signal: AbortSignal.timeout(12_000),
      })
      const payload = await response.json() as { status?: Delivery['state']; error?: string }
      if (response.ok && (payload.status === 'queued' || payload.status === 'sent')) {
        setDelivery({ state: payload.status })
      } else if ((response.status >= 400 && response.status < 500) || response.status === 503) {
        setDelivery({ state: 'rejected', message: payload.error || '无法提交推送，请重试。' })
      } else {
        throw new Error(`HTTP ${response.status}`)
      }
    } catch {
      setDelivery({ state: 'uncertain', message: '暂未确认提交结果，可重试同一笔推送。' })
    } finally {
      submitting.current = false
    }
  }

  useEffect(() => {
    if (!open || delivery.state !== 'queued') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function checkDelivery() {
      try {
        const response = await fetch(`${endpoint}?id=${requestId.current}`, { signal: controller.signal })
        if (response.ok && (await response.json() as { status?: string }).status === 'sent') {
          if (!controller.signal.aborted) setDelivery({ state: 'sent' })
          return
        }
      } catch {
        // The service may still be delivering the queued request.
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void checkDelivery(), 1_500)
    }
    timer = setTimeout(() => void checkDelivery(), 1_000)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [open, delivery.state])

  const pending = delivery.state === 'posting' || delivery.state === 'queued'
  const canSend = Boolean(result?.configured && preview && !pending && delivery.state !== 'sent')
  let message = delivery.message ?? ''
  if (previewError) message = '暂时无法读取推送归档。'
  else if (!result) message = '正在读取三店归档…'
  else if (!result.configured) message = '钉钉机器人尚未配置。'
  else if (!preview) message = '暂无同一周期的三店归档。'
  else if (delivery.state === 'posting') message = '正在提交推送…'
  else if (delivery.state === 'queued') message = '已加入发送队列，等待钉钉确认。'
  else if (delivery.state === 'sent') message = '钉钉已接受本次汇总。'

  return <>
    <button className="action" type="button" aria-haspopup="dialog" onClick={show}>手动推送钉钉</button>
    <dialog className="manual-push" ref={dialog} aria-labelledby="manual-push-title" onClose={close}>
      <header>
        <h2 id="manual-push-title">手动推送钉钉</h2>
        <form method="dialog"><button className="action">关闭</button></form>
      </header>
      {preview && <>
        <p className="manual-push-range">{dateRange(preview.query) || preview.range}</p>
        <ul className="manual-push-shops" aria-label="本次推送的店铺">
          {preview.captures.map(capture => {
            const product = productsByShop.get(capture.shopId)
            const productSummary = product ? [
              `商品 ${product.productCount} 件`,
              product.pageNo !== undefined ? `第 ${product.pageNo} 页` : '',
              dateRange(product.query),
              `采集于 ${captureTime(product.recordedAt)}`,
            ].filter(Boolean).join(' · ') : '暂无商品归档'
            return <li key={capture.shopId}>
              <strong>{capture.shopName}</strong>
              <div className="manual-push-shop-meta muted">
                <span>经营概况 {capture.metricCount} 项指标 · 采集于 {captureTime(capture.recordedAt)}</span>
                {preview.products !== undefined && <span>{productSummary}</span>}
              </div>
            </li>
          })}
        </ul>
      </>}
      <footer>
        <p role="status">{message}</p>
        {previewError || (result?.configured && !preview) ? <button className="action" type="button" onClick={loadPreview}>重新读取归档</button> :
          <button className="action" type="button" disabled={!canSend} onClick={() => void send()}>
            {delivery.state === 'uncertain' || delivery.state === 'rejected' ? '重试推送' : '推送到钉钉'}
          </button>}
      </footer>
    </dialog>
  </>
}
