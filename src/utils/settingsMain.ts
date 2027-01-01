import { BrowserWindow, clipboard, ipcMain, IpcMainEvent, shell } from 'electron'
import path from 'path'
import { pathToFileURL } from 'url'
import Log from 'electron-log'
import constants from './constants'
import { createRecoveryCopier } from './recoveryClipboard'

export function registerSettingsStorage (getWindow: () => BrowserWindow | null, entry: string, devUrl?: string) {
  // Keep the original electron-store file, key and atomic write implementation.
  const Store = require('electron-store')
  const store = new Store({ name: 'vuex' })
  const expected = new URL(devUrl || pathToFileURL(path.resolve(entry)).href)
  const trusted = (event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>) => {
    const win = getWindow()
    const frame = event.senderFrame
    if (!win || event.sender !== win.webContents || !frame || frame !== win.webContents.mainFrame) return false
    const url = new URL(frame.url)
    url.hash = ''
    return url.href === expected.href
  }
  const copyRecovery = createRecoveryCopier(clipboard)
  ipcMain.handle('wallet-copy-recovery-phrase', async (event, text) => {
    if (!trusted(event) || typeof text !== 'string' || !text) throw Error('Invalid copy request')
    await copyRecovery(text)
  })
  ipcMain.handle('wallet-copy-text', async (event, text, target) => {
    if (!trusted(event) || typeof text !== 'string' || (target !== undefined && target !== 'selection')) throw Error('Invalid copy request')
    const destination = target === 'selection' && process.platform === 'linux' ? clipboard.selection : clipboard
    await destination.writeText(text)
    return true
  })
  ipcMain.handle('wallet-open-link', (event, link) => {
    if (!trusted(event) || typeof link !== 'string') throw Error('Invalid link')
    const url = new URL(link)
    if (url.href !== constants.termsOfUse && ![constants.explorer, 'https://testnet.verge-blockchain.info'].includes(url.origin)) throw Error('Invalid link')
    return shell.openExternal(url.href)
  })
  ipcMain.on('wallet-settings-state', (event, operation, value) => {
    try {
      if (!trusted(event)) throw Error()
      if (operation === 'read') event.returnValue = { ok: true, value: store.get('state') }
      else if (operation === 'write' && value && typeof value === 'object' && !Array.isArray(value)) {
        store.set('state', value)
        event.returnValue = { ok: true }
      } else throw Error()
    } catch {
      Log.error('Wallet settings storage request failed')
      event.returnValue = { ok: false }
    }
  })
}
