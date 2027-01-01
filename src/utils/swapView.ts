import { BaseWindow, BrowserWindow, Rectangle, session, WebContentsView } from 'electron'
import { eventConstants } from './constants'
import { networkRoute } from './networkRoute'

const widgetUrl = 'https://stealthex.io/widget/1c5c64de-0ac0-4b79-a393-e447de460c42/'
interface Swap {
  parent: BrowserWindow
  bounds: Rectangle
  view?: WebContentsView
  popout?: BaseWindow
  inTab: boolean
}
let active: Swap | undefined

export function closeSwapView () {
  const swap = active
  active = undefined
  if (swap?.view) {
    const owner = swap.popout || swap.parent
    if (!owner.isDestroyed()) owner.contentView.removeChildView(swap.view)
    if (!swap.view.webContents.isDestroyed()) swap.view.webContents.close()
    if (swap.popout && !swap.popout.isDestroyed()) swap.popout.destroy()
  }
}

export function leaveSwapTab () {
  if (active?.popout) active.inTab = false
  else closeSwapView()
}

export function setSwapDetached (detached: boolean) {
  const swap = active
  const view = swap?.view
  if (!swap || !view || !swap.inTab || swap.parent.isDestroyed()) return false
  if (!detached) {
    swap.popout?.close()
    return false
  }
  if (swap.popout) return true
  const popup = new BaseWindow({
    parent: swap.parent, title: 'Trade XVG - VergeSlim', width: 680, height: 740,
    minWidth: 360, minHeight: 360, show: false, autoHideMenuBar: true
  })
  swap.popout = popup
  swap.parent.contentView.removeChildView(view)
  popup.contentView.addChildView(view)
  const fit = () => {
    const [width, height] = popup.getContentSize()
    view.setBounds({ x: 0, y: 0, width, height })
  }
  fit()
  view.setVisible(true)
  popup.on('resize', fit)
  popup.on('close', () => {
    if (active !== swap) return
    popup.contentView.removeChildView(view)
    swap.popout = undefined
    if (!swap.inTab || swap.parent.isDestroyed()) {
      closeSwapView()
      return
    }
    swap.parent.contentView.addChildView(view)
    positionSwapView(swap.bounds)
    swap.parent.webContents.send(eventConstants.swapDetached, false)
  })
  popup.show()
  view.webContents.focus()
  return true
}

export function positionSwapView (bounds: Rectangle) {
  if (!active) return
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return
  active.bounds = bounds
  const { view, parent } = active
  if (!view || parent.isDestroyed() || active.popout) return
  const scale = parent.webContents.getZoomFactor()
  const [w, h] = parent.getContentSize()
  const x = Math.max(0, Math.round(bounds.x * scale))
  const y = Math.max(0, Math.round(bounds.y * scale))
  const width = Math.min(w - x, Math.round(bounds.width * scale))
  const height = Math.min(h - y, Math.round(bounds.height * scale))
  view.setVisible(width > 0 && height > 0)
  if (width > 0 && height > 0) view.setBounds({ x, y, width, height })
}

export async function openSwapView (parent: BrowserWindow, tor: boolean, port: number, ensureTorStarted: () => Promise<void>, bounds: Rectangle) {
  if (active?.parent === parent && active.popout) {
    active.inTab = true
    positionSwapView(bounds)
    parent.webContents.send(eventConstants.swapDetached, true)
    return
  }
  closeSwapView()
  const swap: Swap = { parent, inTab: true, bounds: { x: 0, y: 0, width: 0, height: 0 } }
  active = swap
  positionSwapView(bounds)
  if (tor) await ensureTorStarted()
  if (active !== swap) return
  const isolated = session.fromPartition(tor ? 'swap-tor' : 'swap-direct')
  await isolated.setProxy(networkRoute(tor, port))
  if (await isolated.resolveProxy(widgetUrl) !== (tor ? `SOCKS5 127.0.0.1:${port}` : 'DIRECT')) {
    throw new Error('Unexpected swap network route')
  }

  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolated.setPermissionCheckHandler(() => false)
  // Apply the same transport rules to redirects, child frames and subresources.
  isolated.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    const allowed = details.resourceType === 'mainFrame'
      ? url.origin === new URL(widgetUrl).origin
      : ['https:', 'wss:', 'data:', 'blob:', 'about:'].includes(url.protocol)
    callback({ cancel: !allowed })
  })
  if (active !== swap || parent.isDestroyed()) return
  const child = new WebContentsView({
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  swap.view = child
  child.setVisible(false)
  child.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    await child.webContents.loadURL(widgetUrl)
    if (active !== swap || parent.isDestroyed()) return
    parent.contentView.addChildView(child)
    positionSwapView(swap.bounds)
  } catch (error) {
    if (active !== swap) return
    closeSwapView()
    throw error
  }
}
