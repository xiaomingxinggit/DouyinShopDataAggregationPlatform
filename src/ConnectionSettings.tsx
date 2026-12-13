import { useRef, useState } from 'react'
import { connection, type TokenSource } from './taskClient'

const titles = { saved: '已保存 Token', environment: '使用环境变量', manual: '手动确认' }

export function ConnectionSettings({ source, update, close }: {
  source?: TokenSource
  update: (value: TokenSource) => void
  close: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function change(action: 'save' | 'clear') {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const next = await connection(action, action === 'save' ? input.current?.value : undefined)
      update(next)
      if (input.current) input.current.value = ''
      setMessage(action === 'save' ? '已保存' : '已清除')
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith('Token') ? e.message : '操作失败，请检查本地服务和 Windows 账户权限。')
    } finally {
      setConfirmClear(false)
      setBusy(false)
    }
  }

  return <form className="pairing" autoComplete="off" onSubmit={e => { e.preventDefault(); void change('save') }}>
    <div className="pairing-title">
      <label htmlFor="extension-token">Playwright 扩展 Token</label>
      <span className={'badge ' + (source === 'saved' || source === 'environment' ? 'success' : '')}>
        {source ? titles[source] : '状态未知'}
      </span>
    </div>
    <input id="extension-token" ref={input} type="password" autoComplete="new-password" required
      disabled={busy} maxLength={512} spellCheck={false}
      placeholder={source === 'saved' ? '粘贴新 Token' : '粘贴 Token'}
      onChange={() => { setError(''); setMessage(''); setConfirmClear(false) }}/>
    <div className="pairing-actions">
      {source === 'saved' && <button type="button" className="text-button" disabled={busy}
        onClick={() => confirmClear ? void change('clear') : setConfirmClear(true)}>
        {confirmClear ? '确认清除' : '清除 Token'}
      </button>}
      <button className="secondary" type="button" disabled={busy}
        onClick={() => confirmClear ? setConfirmClear(false) : close()}>{confirmClear ? '取消清除' : '完成'}</button>
      <button className="primary" type="submit" disabled={busy || confirmClear}>{busy ? '处理中…' : '保存设置'}</button>
    </div>
    <div className={error ? 'error' : 'notice'} role="status">
      {confirmClear ? '确认清除本地 Token？' : error || message}
    </div>
  </form>
}
