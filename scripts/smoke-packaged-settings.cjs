// Launch with Electron, not Node. Only the packaged renderer and settings
// handler run; the real wallet main process, Tor and keychain never start.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('assert').strict
const fs = require('fs')
const os = require('os')
const path = require('path')

const archive = path.resolve(process.argv[2])
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vergeslim-settings-'))
app.setPath('userData', profile)
const filename = path.join(profile, 'vuex.json')
fs.writeFileSync(filename, JSON.stringify({ state: { Language: { code: 'nl' } }, sentinel: true }))
const bundled = path.join(archive, 'dist_electron', 'bundled')
const entry = path.join(bundled, 'index.html')
let window
app.on('window-all-closed', () => {})
const timeout = setTimeout(() => { console.error('Settings smoke test timed out'); app.exit(1) }, 40000)

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  ipcMain.on('get-version', event => { event.returnValue = 'test' })
  ipcMain.handle('get-password', () => 'fixture')
  const { eventConstants } = require(path.join(bundled, 'utils', 'constants'))
  ipcMain.handle(eventConstants.fitWindowToContent, () => ({ success: true }))
  ipcMain.handle(eventConstants.toggleTor, () => new Promise(() => {}))
  let swapBounds
  let closed = false
  let detached = false
  ipcMain.handle(eventConstants.setSwapDetached, (_event, value) => { detached = value; return value })
  ipcMain.handle(eventConstants.openSwap, (_event, bounds) => { swapBounds = bounds; return true })
  ipcMain.on(eventConstants.positionSwap, (_event, bounds) => { swapBounds = bounds })
  ipcMain.on(eventConstants.closeSwap, () => { closed = true })
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (check()) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('Timed out waiting for Trade layout')
  }
  require(path.join(bundled, 'utils', 'settingsMain')).registerSettingsStorage(() => window, entry)
  for (const expected of ['nl', 'en']) {
    window = new BrowserWindow({ width: 1184, height: 500, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } })
    window.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message) })
    await window.loadFile(entry)
    const evaluate = js => window.webContents.executeJavaScript(js)
    const desktop = 'document.querySelector("#app").__vue__.$electron'
    if (expected === 'nl') {
      await evaluate('document.querySelector("#app").__vue__.$router.push({ name: "trade" }).then(() => true)')
      await until(() => swapBounds?.height > 0)
      const nav = await evaluate('document.querySelector(".quick-nav").getBoundingClientRect().bottom')
      assert.ok(swapBounds.y >= nav && swapBounds.width > 0)
      await evaluate('document.querySelector("[aria-label=\\"Pop out swap\\"]").click()')
      await until(() => detached)
      await evaluate('document.querySelector("[aria-label=\\"Dock swap in Trade\\"]").click()')
      await until(() => !detached)
      await evaluate('document.body.appendChild(Object.assign(document.createElement("div"), { className: "modal is-active", id: "fixture-modal" })); true')
      await until(() => swapBounds.height === 0)
      await evaluate('document.querySelector("#fixture-modal").remove()')
      await until(() => swapBounds.height > 0)
      await evaluate('document.querySelector("#app").__vue__.$router.push({ name: "welcome" }).then(() => true)')
      await until(() => closed)
      console.log('PASS: Trade fits below navigation, hides for dialogs, and closes on tab exit')
      const { clipboard } = require('electron')
      const write = clipboard.writeText
      let copied
      try {
        clipboard.writeText = text => { copied = text }
        assert.equal(await evaluate(desktop + '.clipboard.writeText("fixture-txid")'), true)
        assert.equal(copied, 'fixture-txid')
      } finally { clipboard.writeText = write }
      assert.equal(await evaluate(desktop + '.shell.openExternal("file:///invalid").then(() => false, () => true)'), true)
    }
    assert.equal(await evaluate('document.querySelector("#app").__vue__.$store.getters.currentLanguageCode'), expected)
    assert.ok(await evaluate('document.querySelector("#app").innerText.trim().length > 0'))
    await evaluate('document.querySelector("#app").__vue__.$store.dispatch("updateLanguage", "en")')
    const disk = JSON.parse(fs.readFileSync(filename, 'utf8'))
    assert.equal(disk.state.Language.code, 'en')
    assert.equal(disk.sentinel, true)
    window.destroy()
  }
  console.log('PASS: packaged UI mounted twice; legacy settings read and mutation persisted. Electron', process.versions.electron)
  clearTimeout(timeout)
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
