// Run with Electron after build:main. Uses no wallet state or signing keys.
const { app, BrowserWindow } = require('electron')
const assert = require('assert').strict
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vergeslim-swap-'))
app.setPath('userData', profile)
const { openSwapView, leaveSwapTab, positionSwapView, setSwapDetached } = require('../dist_electron/bundled/utils/swapView')
let torProcess
process.on('exit', () => torProcess?.kill())
const timeout = setTimeout(() => app.exit(1), 180000)
const testPort = 19999
function startTestTor () {
  const torBin = path.resolve('public/bin/Tor/tor.exe')
  const torrc = path.join(profile, 'torrc')
  fs.writeFileSync(torrc, '')
  torProcess = spawn(torBin, ['-f', torrc, '--DataDirectory', path.join(profile, 'tor'), '--SocksPort', String(testPort)], { windowsHide: true })
  return new Promise((resolve, reject) => {
    torProcess.once('error', reject)
    torProcess.once('exit', code => reject(new Error('Test Tor exited: ' + code)))
    torProcess.stdout.setEncoding('utf8')
    let log = ''
    torProcess.stdout.on('data', chunk => {
      log = (log + chunk).slice(-4000)
      if (log.includes('Bootstrapped 100%')) resolve()
    })
  })
}
app.whenReady().then(async () => {
  const parent = new BrowserWindow({ show: false })
  const unreachable = async () => { throw new Error('Tor unavailable') }
  const bounds = { x: 20, y: 50, width: 500, height: 400 }
  const originalViews = parent.contentView.children.length
  await assert.rejects(openSwapView(parent, true, 9999, unreachable, bounds), /Tor unavailable/)
  assert.equal(parent.contentView.children.length, originalViews)
  assert.equal(parent.getChildWindows().length, 0)
  console.log('Unavailable Tor: swap window did not open')
  for (const tor of [false, true]) {
    await openSwapView(parent, tor, testPort, tor ? startTestTor : unreachable, bounds)
    assert.equal(parent.getChildWindows().length, 0)
    assert.equal(parent.contentView.children.length, originalViews + 1)
    const child = parent.contentView.children.at(-1)
    assert.deepEqual(child.getBounds(), bounds)
    const contents = child.webContents
    assert.equal(new URL(contents.getURL()).origin, 'https://stealthex.io')
    const route = await contents.session.resolveProxy(contents.getURL())
    assert.equal(route, tor ? 'SOCKS5 127.0.0.1:' + testPort : 'DIRECT')
    const rendered = await contents.executeJavaScript(`(async () => {
      for (let i = 0; i < 25; i++) {
        if (document.querySelector('input') && document.querySelector('button')) return true
        await new Promise(resolve => setTimeout(resolve, 400))
      }
      return false
    })()`)
    assert.ok(rendered, 'Swap controls missing via ' + route)
    console.log('StealthEX rendered through ' + route)
    positionSwapView({ ...bounds, height: 0 })
    assert.equal(child.getVisible(), false)
    positionSwapView(bounds)
    assert.equal(child.getVisible(), true)
    await contents.executeJavaScript('window.__swapSmokeMarker = 42')
    assert.equal(setSwapDetached(true), true)
    const popup = parent.getChildWindows()[0]
    assert.ok(popup.contentView.children.includes(child))
    leaveSwapTab()
    await openSwapView(parent, tor, testPort, unreachable, bounds)
    assert.equal(parent.getChildWindows().length, 1)
    if (tor) popup.close()
    else assert.equal(setSwapDetached(false), false)
    assert.ok(parent.contentView.children.includes(child))
    assert.equal(await contents.executeJavaScript('window.__swapSmokeMarker'), 42)
    assert.equal(await contents.session.resolveProxy(contents.getURL()), route)
    assert.equal(setSwapDetached(true), true)
    leaveSwapTab()
    parent.getChildWindows()[0].close()
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(contents.isDestroyed())
    console.log('Pop-out, tab return, docking and cleanup passed via ' + route)
    assert.equal(parent.contentView.children.length, originalViews)
  }
  clearTimeout(timeout)
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
