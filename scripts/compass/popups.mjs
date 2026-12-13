// 在采集临时页内执行。切店可能重载文档，也可能只往同一个页面追加弹窗。
export function installPopupCleanup(scope) {
  const origin = typeof scope === 'string' ? scope : scope.origin
  const paths = typeof scope === 'string' ? ['/shop', '/shop/chance/merchandise-shop-rank', '/shop/chance/merchandise-product-rank'] : [scope.path]
  if (window !== window.top || location.origin !== origin) return
  const installed = Symbol.for('compass-popup-cleanup' + (scope.path ?? ''))
  if (window[installed]) return
  const modal = '[role="dialog"][aria-modal="true"]'
  const protectedControls = '#captcha_container, #compass-shop-header, [class*="roleList"], .cp-index-config-drawer,' +
    ' form, input, textarea, select, iframe, [contenteditable="true"]'

  function coversPage(node) {
    if (node?.tagName !== 'DIV') return false
    const style = getComputedStyle(node)
    if (!['fixed', 'absolute'].includes(style.position) || style.visibility === 'hidden') return false
    const rect = node.getBoundingClientRect()
    return rect.left <= 2 && rect.top <= 2 && rect.right >= document.documentElement.clientWidth - 2 &&
      rect.bottom >= document.documentElement.clientHeight - 2
  }

  function isBackdrop(node) {
    if (!coversPage(node) || node.childElementCount || node.textContent.trim()) return false
    const style = getComputedStyle(node)
    return /mask|backdrop/i.test(node.className) || style.backdropFilter !== 'none' ||
      (style.backgroundColor.startsWith('rgba(') && !style.backgroundColor.endsWith(', 0)'))
  }

  function clearNotices() {
    if (!paths.includes(location.pathname)) return
    for (const dialog of document.querySelectorAll(modal)) {
      if (!dialog.checkVisibility({ visibilityProperty: true }) || !dialog.querySelector('button[aria-label*="关闭"]') ||
          dialog.closest(protectedControls) || dialog.querySelector(protectedControls + ', ' + modal)) continue
      const text = dialog.textContent.replace(/\s/g, '')
      const heading = dialog.querySelector('h1,h2,h3,[role="heading"],[class*="modal-title"]')?.textContent.trim()
      if (/登录|验证码|安全验证|切换数据视角|请选择店铺|指标配置|是否|确认|确定|[?？]/.test(text)) continue
      const sample = dialog.matches('div.aurora-qc-modal, section.ws-arrival-modal')
      if (!sample && !/(通知|公告|提醒)$/.test(heading ?? '') &&
          !/低效计划清理通知|商品信息不一致请在\d+天内修改/.test(text)) continue

      // 只沿着通知独占的容器向上找遮罩。独立的背景层必须属于同一弹窗，保留相邻业务节点。
      let layer = dialog
      while (!coversPage(layer) && layer.parentElement?.tagName === 'DIV' &&
             layer.parentElement.childElementCount === 1) layer = layer.parentElement
      const portal = layer.parentElement
      const mask = portal?.tagName === 'DIV' && portal.childElementCount === 2
        ? (layer.previousElementSibling ?? layer.nextElementSibling) : null
      if (isBackdrop(mask)) {
        if (coversPage(portal)) portal.remove()
        else {
          mask.remove()
          layer.remove()
        }
      } else if (coversPage(layer)) layer.remove()
    }
  }

  window[installed] = true
  new MutationObserver(clearNotices).observe(document, {
    subtree: true, childList: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-modal', 'role', 'aria-label'],
  })
  clearNotices()
}
