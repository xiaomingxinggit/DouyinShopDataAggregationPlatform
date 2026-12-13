import { randomUUID } from 'node:crypto'
import { failureMessage, validateQuery } from '../../scripts/compass/console.mjs'
import { rankingTitles } from '../../scripts/compass/ranking.mjs'
import { sections } from '../../scripts/compass/sections.mjs'

/**
 * @param {(query: import('../../src/runtime').Query, log: (message: string, options?: {waitingForVerification?: boolean}) => void, signal: AbortSignal) => Promise<string>} execute
 * @param {(state: import('../../src/runtime').TaskState) => void} publish
 */
export function createRunner(execute, publish) {
  /** @type {import('../../src/runtime').TaskState} */
  let state = { status: 'idle', logs: [] }
  let controller

  function update(message, { status = 'running', reportId, waitingForVerification = false, stopped = false } = {}) {
    const waitId = waitingForVerification ? state.waitId ?? randomUUID() : undefined
    state = {
      ...state, status, reportId, waitingForVerification, waitId, stopped,
      logs: [...state.logs, { time: Date.now(), message }],
    }
    publish(state)
  }

  function stopWaiting(waitId) {
    if (!state.waitingForVerification || state.waitId !== waitId || controller.signal.aborted) return false
    controller.abort()
    // 等执行函数完成清理后再释放任务锁，旧页面的请求也不能停止下一次验证。
    update('已请求停止等待，正在清理连接…')
    return true
  }

  async function start(input) {
    if (state.status === 'running') throw new Error('任务正在运行，请等待完成')
    const query = validateQuery(input)
    controller = new AbortController()
    const { signal } = controller
    state = { status: 'running', query, logs: [] }
    if ('filters' in query) {
      const section = sections[query.kind]
      update('开始采集 ' + section.title + ' · ' + query.period + ' · ' +
        (section.single ? '当前授权店铺' : query.shop || '全部三店') + ' · ' + Object.values(query.filters).join(' / '))
    } else if ('kind' in query) {
      update('开始采集 ' + rankingTitles[query.kind] + ' · ' + query.period)
    } else {
      const range = query.from === query.to ? query.from : query.from + ' 至 ' + query.to
      const period = query.preset ? query.preset + ' · ' + range : range
      update('开始采集 ' + period + ' · ' + (query.shop || '全部三店') + ' · ' + (query.scope || '全部类型'))
    }
    try {
      const id = await execute(query, (message, options) => {
        if (controller?.signal !== signal) return
        update(message, { waitingForVerification: !signal.aborted && options?.waitingForVerification })
      }, signal)
      update('采集完成，报表已保存到 SQLite', { status: 'success', reportId: id })
    } catch (error) {
      update(failureMessage(error), { status: 'error', reportId: error.reportId, stopped: signal.aborted })
    } finally {
      if (controller?.signal === signal) controller = undefined
    }
  }

  return { start, stopWaiting, snapshot: () => state }
}
