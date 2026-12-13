import { useState } from 'react'
import { Icon } from './art'
import { ConnectionSettings } from './ConnectionSettings'
import { Dialog } from './Dialog'
import { playwrightExtensionUrl } from './runtime'
import { desktop, localWeb, tasks, type TokenSource } from './taskClient'

const scrollKey = 'compass:autoScroll'
const sections = { basic: '基本设置', connection: '连接设置', push: '推送配置' }
const icons = { basic: 'sliders', connection: 'key', push: 'bell' } as const
type Section = keyof typeof sections

export function useLogScroll() {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(scrollKey) !== 'false' } catch { return true }
  })
  const [temporary, setTemporary] = useState(false)
  function change(value: boolean) {
    setEnabled(value)
    try {
      localStorage.setItem(scrollKey, String(value))
      setTemporary(false)
    } catch {
      setTemporary(true)
    }
  }
  return { enabled, change, temporary }
}

export function SystemSettings({ source, update, scroll, close }: {
  source?: TokenSource
  update: (value: TokenSource) => void
  scroll: ReturnType<typeof useLogScroll>
  close: () => void
}) {
  const [active, select] = useState<Section>('basic')
  function item(key: Section) {
    return <button type="button" aria-current={active === key ? 'page' : undefined}
      aria-controls="settings-content" onClick={() => select(key)}>
      <Icon name={icons[key]} size={17}/>{sections[key]}
    </button>
  }

  return <Dialog title="系统设置" close={close}>
    <div className="settings-layout">
      <nav aria-label="设置分类">
        {item('basic')}
        <span>服务配置</span>
        {item('connection')}
        {item('push')}
      </nav>
      <section key={active} id="settings-content" aria-labelledby="settings-heading">
        <header className="settings-heading">
          <h3 id="settings-heading">{sections[active]}</h3>
          {active === 'connection' && <a href={playwrightExtensionUrl} target="_blank" rel="noopener noreferrer">
            安装 Playwright 扩展
          </a>}
        </header>
        {active === 'basic' && <>
          {tasks && <label className="scroll-preference">
            <span>自动滚动运行日志{scroll.temporary && <small role="status">偏好未保存，仅本次有效</small>}</span>
            <input type="checkbox" role="switch" aria-label="自动滚动运行日志"
              checked={scroll.enabled} onChange={e => scroll.change(e.target.checked)}/>
          </label>}
          <dl className="system-info">
            <dt>运行环境</dt><dd>{desktop ? '桌面端' : localWeb ? '本地 Web' : '静态 Web'}</dd>
            <dt>统计时区</dt><dd>北京时间（UTC+8）</dd>
            {tasks && <><dt>报表数据库</dt><dd>SQLite · <code>backend/data/compass.sqlite</code></dd></>}
          </dl>
        </>}
        {active === 'connection' && (localWeb
          ? <ConnectionSettings source={source} update={update} close={close}/>
          : <dl className="system-info">
            <dt>配对方式</dt><dd>{desktop ? '扩展手动确认 / 环境变量' : '命令行'}</dd>
          </dl>)}
      </section>
    </div>
  </Dialog>
}
