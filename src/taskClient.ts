import type { DesktopRuntime, Query, Report, Summary, TaskState } from './runtime'

type TaskClient = Pick<DesktopRuntime, 'start' | 'onChange' | 'listReports' | 'readReport'> & {
  stopWaiting?(waitId: string): Promise<void>
}

async function request(action: string, data: unknown) {
  const response = await fetch('/api/compass/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!response.ok) throw new Error(action === 'token' && response.status === 400
    ? 'Token 格式无效，请从 Playwright 扩展重新复制。' : '任务服务请求失败')
  return response
}

const web: TaskClient = {
  async start(query: Query) {
    await request('start', query)
  },
  async stopWaiting(waitId) {
    await request('stop-waiting', { waitId })
  },
  onChange(listener) {
    // 连接和重连时，服务端都会先返回当前任务的完整状态。
    const events = new EventSource('/api/compass/events')
    events.onmessage = event => listener(JSON.parse(event.data) as TaskState)
    events.onerror = () => listener({
      status: 'error', logs: [{ time: Date.now(), message: '本地服务已断开，请确认 npm run dev 正在运行。' }],
    })
    return () => events.close()
  },
  async listReports(kind): Promise<Summary[]> {
    return (await request('list', { kind })).json()
  },
  async readReport(id: string): Promise<Report> {
    return (await request('report', { id })).json()
  },
}

export const desktop = window.desktopRuntime
export const tasks: TaskClient | undefined = desktop ?? (import.meta.env.DEV ? web : undefined)
export const localWeb = tasks === web
export type TokenSource = 'manual' | 'environment' | 'saved'

export async function connection(action: 'status' | 'save' | 'clear', token?: string): Promise<TokenSource> {
  const response = await request('token', { action, token })
  return (await response.json()).source
}

export async function downloadReport(id: string, format: 'csv' | 'json', shop?: string) {
  const response = await request(format, { id })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await response.blob())
  link.download = (shop ? shop + '_' : '') + id + '.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
