import { ipcRenderer } from 'electron'

export const settingsStorage = {
  get (key: string) {
    if (key === 'test') return 'test'
    if (key !== 'state') throw new Error('Invalid settings key')
    return request('read')
  },
  set (key: string, value: any) {
    if (key === 'test') return
    if (key !== 'state') throw new Error('Invalid settings key')
    request('write', value)
  },
  delete (key: string) {
    // vuex-electron probes this key at startup; never delete the saved state.
    if (key !== 'test') throw new Error('Invalid settings key')
  }
}

function request (operation: string, value?: any) {
  const reply = ipcRenderer.sendSync('wallet-settings-state', operation, value)
  if (!reply || !reply.ok) throw new Error('Unable to ' + operation + ' wallet settings')
  return reply.value
}
