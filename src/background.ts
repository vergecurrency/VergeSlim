import { app, protocol, nativeTheme, BrowserWindow, Menu, ipcMain, powerMonitor, net, screen, session } from 'electron'
import logger from 'electron-log'
import ElectronWindowState from 'electron-window-state'
import * as ElectronUtils from 'electron-util'
import path from 'path'
import fs from 'fs'
import { execFile } from 'child_process'
import Installer from '@/setup/installer'
import { dockTemplate } from '@/toolbar/menu'
import Tor from '@/http/tor'
import ExportImportManager from '@/walletManager/ExportImportManager'
import '@/utils/keytar/main'
import '@/utils/ipcMainEvents'
import { registerSettingsStorage } from '@/utils/settingsMain'
import { openSwapView, closeSwapView, positionSwapView, leaveSwapTab, setSwapDetached } from '@/utils/swapView'
import { networkRoute, savedTorEnabled } from '@/utils/networkRoute'
import * as Utils from '@/utils'
import { eventConstants } from '@/utils/constants'
import { applyNodeProxyState } from '@/utils/nodeProxy'
import {
  UNSTOPPABLE_DOMAINS_API_KEY,
  buildUnstoppableDomainLookupUrl,
  extractUnstoppableXvgAddress,
  looksLikeWeb3Domain,
  normalizeWeb3Domain
} from '@/utils/unstoppableDomains'

// Install Verge Slim components
Installer.install()

logger.transports.file.level = 'debug'

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let win: BrowserWindow | null = null
const TOR_SOCKS_PORT = 9999
let useTor = true
const TOR_HTTP_TUNNEL_PORT = 9998
const LEGACY_USER_DATA_DIRECTORY = path.join(app.getPath('appData'), 'MyVergies')
const TOR_BIN_PATH = path.join(app.getPath('appData'), 'MyVergies', 'bin', 'Tor')
const TOR_DATA_DIRECTORY = path.join(app.getPath('appData'), 'MyVergies', 'tor-data')
const TOR_BRIDGE_DATA_DIRECTORY = path.join(app.getPath('appData'), 'MyVergies', 'tor-data-bridges')
const TOR_DATA_LOCK_FILE = path.join(TOR_DATA_DIRECTORY, 'lock')
const TOR_BRIDGE_DATA_LOCK_FILE = path.join(TOR_BRIDGE_DATA_DIRECTORY, 'lock')
const TOR_PT_CONFIG_PATH = path.join(TOR_BIN_PATH, 'pluggable_transports', 'pt_config.json')
let torController: any = null
let torStartupPromise: Promise<void> | null = null
const MAIN_WINDOW_BASE_WIDTH = 1030
const MAIN_WINDOW_DEFAULT_WIDTH = Math.round(MAIN_WINDOW_BASE_WIDTH * 1.15)
const MAIN_WINDOW_DEFAULT_HEIGHT = 500
const MAIN_WINDOW_MIN_WIDTH = MAIN_WINDOW_DEFAULT_WIDTH
const MAIN_WINDOW_MIN_HEIGHT = 440
// Scheme must be registered before the app is ready
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { secure: true, standard: true } }])

const getWindowsWindowIconPath = () => {
  const iconPathCandidates = [
    path.join(process.resourcesPath, 'icon.png'),
    path.join(process.cwd(), 'dist_electron', 'icons', 'icon.png'),
    path.join(app.getAppPath(), 'dist_electron', 'icons', 'icon.png')
  ]

  return iconPathCandidates.find(iconPath => fs.existsSync(iconPath))
}

const getPersistedVuexStatePath = (baseDirectory: string) => path.join(baseDirectory, 'vuex.json')

const readPersistedVuexState = (filePath: string) => {
  try {
    if (!fs.existsSync(filePath)) {
      return null
    }

    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    logger.warn(`Failed to read persisted Vuex state from ${filePath}:`, error)
    return null
  }
}

const getStoredWalletReferenceCount = (persistedState: any) => {
  if (!persistedState || typeof persistedState !== 'object') {
    return 0
  }

  const rootState = persistedState.state || {}
  const walletIdentifiers = Array.isArray(rootState.WalletIdentifiers) ? rootState.WalletIdentifiers : []
  const walletNames = Array.isArray(rootState.WalletNames) ? rootState.WalletNames : []

  return walletIdentifiers.length + walletNames.length
}

const migrateLegacyWalletState = () => {
  const currentUserDataDirectory = app.getPath('userData')

  if (path.resolve(currentUserDataDirectory) === path.resolve(LEGACY_USER_DATA_DIRECTORY)) {
    return
  }

  const legacyVuexStatePath = getPersistedVuexStatePath(LEGACY_USER_DATA_DIRECTORY)
  const currentVuexStatePath = getPersistedVuexStatePath(currentUserDataDirectory)
  const legacyPersistedState = readPersistedVuexState(legacyVuexStatePath)

  if (!legacyPersistedState) {
    return
  }

  const legacyWalletReferenceCount = getStoredWalletReferenceCount(legacyPersistedState)

  if (legacyWalletReferenceCount === 0) {
    return
  }

  const currentPersistedState = readPersistedVuexState(currentVuexStatePath)
  const currentWalletReferenceCount = getStoredWalletReferenceCount(currentPersistedState)

  if (currentWalletReferenceCount > 0) {
    return
  }

  fs.mkdirSync(currentUserDataDirectory, { recursive: true })
  fs.copyFileSync(legacyVuexStatePath, currentVuexStatePath)
  logger.info(`Migrated wallet state from ${legacyVuexStatePath} to ${currentVuexStatePath}`)
}

const requestJsonForSession = (
  targetSession: Electron.Session,
  url: string,
  timeoutMs = 25000,
  headers: Record<string, string> = {}
) => new Promise((resolve, reject) => {
  const request = net.request({
    method: 'GET',
    session: targetSession,
    url
  })

  Object.entries(headers).forEach(([headerName, headerValue]) => {
    request.setHeader(headerName, headerValue)
  })

  const timeout = setTimeout(() => {
    request.abort()
    reject(new Error(`Timeout fetching ${url}`))
  }, timeoutMs)

  request.on('response', response => {
    let data = ''

    response.on('data', chunk => {
      data += chunk.toString()
    })

    response.on('end', () => {
      clearTimeout(timeout)
      if (response.statusCode < 200 || response.statusCode >= 300) {
        let errorMessage = `Failed to fetch ${url} with status ${response.statusCode}`

        try {
          const errorPayload = JSON.parse(data)
          if (errorPayload && typeof errorPayload.message === 'string') {
            errorMessage = `${errorMessage}: ${errorPayload.message}`
          }
        } catch (_error) {
          // Ignore non-JSON error bodies and keep the HTTP status error.
        }

        reject(new Error(errorMessage))
        return
      }

      try {
        resolve(JSON.parse(data))
      } catch (error) {
        reject(error)
      }
    })
  })

  request.on('error', error => {
    clearTimeout(timeout)
    reject(error)
  })
  request.end()
})

const getTorInfo = (controller: any, keyword: string) => new Promise<string>((resolve, reject) => {
  controller.getInfo(keyword, (error: Error | null, result: string) => {
    if (error) {
      reject(error)
      return
    }

    resolve(result)
  })
})

const getRawTorInfo = (controller: any, keyword: string) => new Promise<string>((resolve, reject) => {
  if (!controller || !controller.socket || !Array.isArray(controller._stack)) {
    reject(new Error('Tor controller is not ready'))
    return
  }

  controller._stack.unshift({
    method: 'RAWGETINFO',
    callback: (error: Error | null, lines: string[]) => {
      if (error) {
        reject(error)
        return
      }

      const prefix = `${keyword}=`
      const rawLine = lines.find(line => line.startsWith(prefix)) || lines[0] || ''
      resolve(rawLine.startsWith(prefix) ? rawLine.slice(prefix.length) : rawLine)
    }
  })
  controller.socket.write(`GETINFO ${keyword}\r\n`)
})

const getCountryName = (countryCode: string) => {
  if (!countryCode || countryCode === '??') {
    return 'Unknown'
  }

  try {
    // Prefer a readable country name, but fall back to the ISO code if unsupported.
    const DisplayNamesCtor = (Intl as any).DisplayNames
    if (!DisplayNamesCtor) {
      return countryCode
    }

    const displayNames = new DisplayNamesCtor(['en'], { type: 'region' })
    return displayNames.of(countryCode) || countryCode
  } catch (_error) {
    return countryCode
  }
}

const requestJson = (
  window: BrowserWindow,
  url: string,
  timeoutMs = 25000,
  headers: Record<string, string> = {}
) => {
  return requestJsonForSession(window.webContents.session, url, timeoutMs, headers)
}

const resolveUnstoppableDomain = async (window: BrowserWindow, domainName: string) => {
  const normalizedDomain = normalizeWeb3Domain(domainName)

  if (!looksLikeWeb3Domain(normalizedDomain)) {
    throw new Error('INVALID_WEB3_DOMAIN')
  }

  try {
    const payload: any = await requestJson(
      window,
      buildUnstoppableDomainLookupUrl(normalizedDomain),
      20000,
      {
        Authorization: UNSTOPPABLE_DOMAINS_API_KEY,
        Accept: 'application/json'
      }
    )

    const address = extractUnstoppableXvgAddress(payload)

    if (!address) {
      throw new Error('UNSTOPPABLE_DOMAIN_MISSING_XVG_ADDRESS')
    }

    return {
      domain: normalizedDomain,
      address
    }
  } catch (error: any) {
    const message = error instanceof Error ? error.message : ''

    if (message.includes('status 404')) {
      throw new Error('UNSTOPPABLE_DOMAIN_NOT_FOUND')
    }

    if (message.includes('status 401') || message.includes('status 403')) {
      throw new Error('UNSTOPPABLE_AUTH_FAILED')
    }

    if (message.includes('Timeout fetching')) {
      throw new Error('UNSTOPPABLE_LOOKUP_TIMEOUT')
    }

    if (message === 'UNSTOPPABLE_DOMAIN_MISSING_XVG_ADDRESS') {
      throw error
    }

    logger.warn(`Unstoppable Domains lookup failed for ${normalizedDomain}:`, error)
    throw new Error('UNSTOPPABLE_LOOKUP_FAILED')
  }
}

const waitForTorCircuit = async (window: BrowserWindow, maxAttempts = 8, delayMs = 5000) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      logger.info(`Waiting for Tor circuit (${attempt}/${maxAttempts})`)
      const torCheckData: any = await requestJson(window, 'https://check.torproject.org/api/ip', 15000)
      if (torCheckData && torCheckData.IsTor === true && torCheckData.IP) {
        logger.info('Tor circuit is ready')
        return torCheckData.IP
      }
      logger.warn('Tor circuit check returned non-Tor result')
    } catch (error) {
      logger.warn('Tor circuit check failed:', error)
    }

    if (attempt < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }

  throw new Error('Tor circuit did not become ready in time')
}

const waitForTorBootstrap = async (controller: any, maxAttempts = 12, delayMs = 5000) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const bootstrapStatus = await getRawTorInfo(controller, 'status/bootstrap-phase')

      if (bootstrapStatus.includes('PROGRESS=100') || bootstrapStatus.includes('SUMMARY="Done"')) {
        logger.info('Tor bootstrap is complete')
        return
      }

      logger.info(`Waiting for Tor bootstrap (${attempt}/${maxAttempts}): ${bootstrapStatus}`)
    } catch (error) {
      logger.warn('Tor bootstrap status lookup failed:', error)
    }

    if (attempt < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }

  throw new Error('Tor bootstrap did not complete in time')
}

const getTorBinaryPath = () => {
  if (process.platform === 'darwin') {
    return path.join(TOR_BIN_PATH, 'tor.real')
  }

  return path.join(TOR_BIN_PATH, 'tor')
}

const getTorVersionEnv = () => {
  if (process.env.GRANAX_USE_SYSTEM_TOR && process.platform === 'linux') {
    return { ...process.env }
  }

  if (process.platform === 'linux') {
    return {
      ...process.env,
      LD_LIBRARY_PATH: TOR_BIN_PATH
    }
  }

  return { ...process.env }
}

const getTorVersion = () => new Promise((resolve) => {
  const torBinaryPath = getTorBinaryPath()

  execFile(torBinaryPath, ['--version'], { env: getTorVersionEnv() }, (error, stdout = '', stderr = '') => {
    if (error) {
      logger.warn('Failed to read Tor version:', error)
      resolve('Unknown')
      return
    }

    const output = `${stdout}\n${stderr}`
    const match = output.match(/Tor version\s+([0-9]+(?:\.[0-9]+){2,3})/i)
    resolve(match ? match[1] : 'Unknown')
  })
})

const getMainWindowOrThrow = () => {
  if (!win || win.isDestroyed()) {
    throw new Error('Main window is not available')
  }

  return win
}

const notifyTorStartupError = (error: Error) => {
  if (!win || win.isDestroyed()) {
    return
  }

  setTimeout(() => {
    if (win && !win.isDestroyed()) {
      win.webContents.send(eventConstants.torConnectionError, error)
    }
  }, 1000)
}

const notifyTorStartupPhase = (phase: string) => {
  if (!win || win.isDestroyed()) {
    return
  }

  win.webContents.send(eventConstants.torStartupPhase, { phase })
}

const stopTorController = () => {
  if (torController && torController.process && !torController.process.killed) {
    torController.process.kill()
  }

  torController = null
}

const clearStaleTorLock = () => {
  return clearStaleLockFile(TOR_DATA_LOCK_FILE)
}

const clearStaleTorBridgeLock = () => {
  return clearStaleLockFile(TOR_BRIDGE_DATA_LOCK_FILE)
}

const clearStaleLockFile = (lockFile: string) => {
  if (!fs.existsSync(lockFile)) {
    return false
  }

  try {
    fs.unlinkSync(lockFile)
    logger.warn(`Removed stale Tor data lock: ${lockFile}`)
    return true
  } catch (error) {
    logger.warn('Failed to remove stale Tor data lock:', error)
    return false
  }
}

const readLyrebirdPtConfig = () => {
  try {
    if (!fs.existsSync(TOR_PT_CONFIG_PATH)) {
      logger.warn(`Lyrebird transport config not found: ${TOR_PT_CONFIG_PATH}`)
      return null
    }

    return JSON.parse(fs.readFileSync(TOR_PT_CONFIG_PATH, 'utf8'))
  } catch (error) {
    logger.warn('Failed to read Lyrebird transport config:', error)
    return null
  }
}

const getEnvironmentBridgeLines = () => {
  const bridgeLines = process.env.VERGESLIM_TOR_BRIDGES || ''

  return bridgeLines
    .split(/\r?\n|;;/)
    .map(bridgeLine => bridgeLine.trim())
    .filter(Boolean)
}

const stripTorrcKeyword = (line: string, keyword: string) => {
  const normalizedLine = String(line || '').trim()
  const prefix = `${keyword} `

  return normalizedLine.startsWith(prefix)
    ? normalizedLine.slice(prefix.length)
    : normalizedLine
}

const getLyrebirdTransportOptions = () => {
  const ptConfig = readLyrebirdPtConfig()
  if (!ptConfig || typeof ptConfig !== 'object') {
    return []
  }

  const requestedBridgeType = process.env.VERGESLIM_TOR_BRIDGE_TYPE || ptConfig.recommendedDefault || 'obfs4'
  const environmentBridgeLines = getEnvironmentBridgeLines()
  const bridgeLines = environmentBridgeLines.length > 0
    ? environmentBridgeLines
    : ((ptConfig.bridges && ptConfig.bridges[requestedBridgeType]) || [])

  if (!Array.isArray(bridgeLines) || bridgeLines.length === 0) {
    logger.warn(`No Lyrebird bridge lines configured for bridge type: ${requestedBridgeType}`)
    return []
  }

  const firstBridgeTransport = stripTorrcKeyword(String(bridgeLines[0] || ''), 'Bridge').split(/\s+/)[0]
  const pluginKey = firstBridgeTransport === 'snowflake' ? 'snowflake' : 'lyrebird'
  const lyrebirdPluginConfig = ptConfig.pluggableTransports && ptConfig.pluggableTransports[pluginKey]
  if (!lyrebirdPluginConfig) {
    logger.warn(`Lyrebird ClientTransportPlugin config is missing for ${pluginKey}`)
    return []
  }

  const transportPath = './Tor/pluggable_transports/'
  const transportPlugin = stripTorrcKeyword(
    String(lyrebirdPluginConfig).replace(/\$\{pt_path\}/g, transportPath),
    'ClientTransportPlugin'
  )

  logger.info(`Starting Tor with Lyrebird bridges: type=${requestedBridgeType}, count=${bridgeLines.length}`)

  return [
    {
      ClientTransportPlugin: transportPlugin,
      UseBridges: '1'
    },
    ...bridgeLines.map(bridgeLine => ({
      Bridge: stripTorrcKeyword(bridgeLine, 'Bridge')
    }))
  ]
}

const ensureTorStarted = () => {
  if (!torStartupPromise) {
    const startTor = (useLyrebirdBridges = false) => startUpTorOnPort(TOR_SOCKS_PORT, useLyrebirdBridges)
      .then(async port => {
        await waitForTorBootstrap(torController)
        logger.info(`TorSocks listening on ${port}${useLyrebirdBridges ? ' via Lyrebird bridges' : ''}!`)
      })

    notifyTorStartupPhase('loading')

    torStartupPromise = startTor()
      .catch(async (error: Error) => {
        const isLockStartupFailure = error.message.includes('Tor exited with code 1')

        if (isLockStartupFailure && clearStaleTorLock()) {
          logger.warn('Retrying Tor startup after clearing stale data lock')
          return startTor()
        }

        throw error
      })
      .catch(async (error: Error) => {
        logger.warn(`Direct Tor startup failed; retrying with Lyrebird bridges: ${error.message}`)
        stopTorController()
        notifyTorStartupPhase('bridging')

        return startTor(true)
          .catch(async (bridgeError: Error) => {
            const isLockStartupFailure = bridgeError.message.includes('Tor exited with code 1')

            if (isLockStartupFailure && clearStaleTorBridgeLock()) {
              logger.warn('Retrying Lyrebird Tor startup after clearing stale data lock')
              return startTor(true)
            }

            throw bridgeError
          })
      })
      .catch(async (error: Error) => {
        logger.error(error)
        torStartupPromise = null
        notifyTorStartupError(error)

        throw error
      })
  }

  return torStartupPromise
}

const registerIpcHandlers = () => {
  ipcMain.handle(eventConstants.restartNetwork, event => {
    const contents = getMainWindowOrThrow().webContents
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame) throw new Error('Invalid sender')
    // A process restart also tears down existing Electrum sockets and Node HTTP agents.
    const portable = process.env.PORTABLE_EXECUTABLE_FILE
    app.relaunch(portable ? { execPath: portable, args: process.argv.slice(1) } : {})
    app.quit()
  })
  const fromWallet = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
  ipcMain.on(eventConstants.positionSwap, (event, bounds) => {
    if (fromWallet(event)) positionSwapView(bounds)
  })
  ipcMain.on(eventConstants.closeSwap, event => {
    if (fromWallet(event)) leaveSwapTab()
  })
  ipcMain.handle(eventConstants.setSwapDetached, (event, detached) => {
    return fromWallet(event) && typeof detached === 'boolean' && setSwapDetached(detached)
  })
  ipcMain.handle(eventConstants.openSwap, async (event, bounds) => {
    const parent = getMainWindowOrThrow()
    if (event.sender !== parent.webContents || event.senderFrame !== parent.webContents.mainFrame) return false
    try {
      await openSwapView(parent, useTor, TOR_SOCKS_PORT, ensureTorStarted, bounds)
      return true
    } catch (error) {
      logger.warn(`Could not open StealthEX (${useTor ? 'Tor' : 'direct'}):`, error)
      return false
    }
  })

  ipcMain.handle(eventConstants.toggleTor, async (_event, arg: any) => {
    logger.info(`Tor toggle requested: activate=${arg.activate}`)

    const window = getMainWindowOrThrow()
    const shouldActivateTor = arg.activate === true

    if (shouldActivateTor !== useTor) throw new Error('Network mode changed; restart required')
    if (shouldActivateTor) {
      await ensureTorStarted()
      await waitForTorCircuit(window)
    }

    logger.info(`Tor toggle applied: activate=${arg.activate}`)

    return { success: true }
  })

  ipcMain.handle(eventConstants.getTorNetworkInfo, async () => {
    if (!useTor) throw new Error('Tor is disabled')
    try {
      const window = getMainWindowOrThrow()

      await ensureTorStarted()

      const torVersion = await getTorVersion()
      const torIp = await waitForTorCircuit(window)
      let countryCode = 'Unknown'

      try {
        countryCode = (await getTorInfo(torController, `ip-to-country/${torIp}`)).trim().toUpperCase()
      } catch (countryError) {
        const message = countryError instanceof Error ? countryError.message : String(countryError)
        logger.debug(`Tor country lookup unavailable; continuing with verified Tor IP only: ${message}`)
      }

      return {
        ip: torIp || 'Unknown',
        country_name: getCountryName(countryCode),
        country_code: countryCode || 'Unknown',
        torVersion
      }
    } catch (error) {
      logger.warn('Tor network info lookup failed, returning unknown values:', error)
      return {
        ip: 'Unknown',
        country_name: 'Unknown',
        country_code: 'Unknown',
        torVersion: await getTorVersion()
      }
    }
  })

  ipcMain.handle(eventConstants.resolveUnstoppableDomain, async (_event, arg: any) => {
    try {
      const window = getMainWindowOrThrow()
      const domain = arg && typeof arg.domain === 'string' ? arg.domain : ''
      const result = await resolveUnstoppableDomain(window, domain)

      return {
        success: true,
        ...result
      }
    } catch (error: any) {
      logger.warn('Unstoppable Domains IPC resolution failed:', error)

      return {
        success: false,
        error: error instanceof Error ? error.message : 'UNSTOPPABLE_LOOKUP_FAILED'
      }
    }
  })

  ipcMain.handle(eventConstants.fitWindowToContent, async (_event, arg: any) => {
    const window = getMainWindowOrThrow()
    const requestedHeight = Number(arg && arg.height)

    if (!Number.isFinite(requestedHeight) || requestedHeight <= 0) {
      return { success: false, error: 'INVALID_HEIGHT' }
    }

    const currentContentWidth = window.getContentSize()[0]
    const display = screen.getDisplayMatching(window.getBounds())
    const maxContentHeight = Math.max(
      MAIN_WINDOW_MIN_HEIGHT,
      display.workAreaSize.height - 32
    )
    const targetHeight = Math.max(
      MAIN_WINDOW_MIN_HEIGHT,
      Math.min(Math.ceil(requestedHeight), maxContentHeight)
    )

    window.setMinimumSize(MAIN_WINDOW_MIN_WIDTH, MAIN_WINDOW_MIN_HEIGHT)
    window.setContentSize(currentContentWidth, targetHeight)

    return { success: true, height: targetHeight }
  })

  ipcMain.handle(eventConstants.minimizeWindow, async () => {
    const window = getMainWindowOrThrow()
    window.minimize()
    return { success: true }
  })

  ipcMain.handle(eventConstants.toggleMaximizeWindow, async () => {
    const window = getMainWindowOrThrow()

    if (window.isMaximized()) {
      window.unmaximize()
      return { success: true, maximized: false }
    }

    window.maximize()
    return { success: true, maximized: true }
  })

  ipcMain.handle(eventConstants.closeWindow, async () => {
    const window = getMainWindowOrThrow()
    window.close()
    return { success: true }
  })
}

function createWindow () {
  Menu.setApplicationMenu(null)

  if (process.platform === 'darwin') {
    app.dock?.setMenu(Menu.buildFromTemplate(dockTemplate))
  }

  const mainWindowState = ElectronWindowState({
    defaultWidth: MAIN_WINDOW_DEFAULT_WIDTH,
    defaultHeight: MAIN_WINDOW_DEFAULT_HEIGHT
  })
  const windowIcon = Utils.isWinOSEnvironment() ? getWindowsWindowIconPath() : null

  // Create the browser window.
  win = new BrowserWindow({
    x: mainWindowState.x,
    y: mainWindowState.y,
    height: mainWindowState.height,
    width: mainWindowState.width,
    title: 'Verge Slim',
    minHeight: MAIN_WINDOW_MIN_HEIGHT,
    minWidth: MAIN_WINDOW_MIN_WIDTH,
    show: true,
    frame: !Utils.isWinOSEnvironment(),
    useContentSize: true,
    autoHideMenuBar: true,
    ...(windowIcon
      ? { icon: windowIcon }
      : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1c1f' : '#e0e0e0',
    titleBarStyle: 'hidden',
    trafficLightPosition: {
      x: 12,
      y: 36
    },
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  })

  win.setMenuBarVisibility(false)
  win.on('closed', closeSwapView)
  win.webContents.on('render-process-gone', closeSwapView)
  win.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) closeSwapView()
  })
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  win.removeMenu()

  mainWindowState.manage(win)

  if (!app.isPackaged && process.env.WEBPACK_DEV_SERVER_URL) {
  // Load the url of the dev server if in development mode
    win!.loadURL(process.env.WEBPACK_DEV_SERVER_URL as string)
    if (!process.env.IS_TEST) {
      win!.webContents.openDevTools()
    }
  } else {
    // Load the index.html when not in development
    win!.loadFile(path.join(__dirname, 'index.html'))
  }

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logger.error(`Renderer failed to load: code=${errorCode} description=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`)
  })

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    logger.warn(`Renderer console [${level}] ${sourceId}:${line} ${message}`)
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error(`Renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`)
  })

  if (Utils.isMacOSEnvironment()) {
    let forceQuit = false

    app.on('before-quit', () => {
      forceQuit = true
    })

    win.on('close', event => {
      if (!forceQuit) {
        event.preventDefault()

        win!.hide()
      }
    })
  }

  win.on('closed', () => {
    win = null
  })

  win.once('ready-to-show', () => {
    win!.show()
  })

  powerMonitor.on('lock-screen', () => {
    win!.webContents.send('user-idle')
  })

  setInterval(() => {
    if (powerMonitor.getSystemIdleTime() >= 60) {
      win!.webContents.send('user-idle')
    }
  }, 1000)

  // Register export save dialog events
  ExportImportManager.registerEvents(win)

  return win
}

// Quit when all windows are closed.
app.on('window-all-closed', () => {
  // On macOS it is common for applications and their menu bar
  // to stay active until the user quits explicitly with Cmd + Q
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  // On macOS it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (!win || win.isDestroyed()) {
    createWindow()
  } else {
    win.show()
  }
})

const startUpTorOnPort = (port: number, useLyrebirdBridges = false) => {
  return new Promise((resolve, reject) => {
    const bridgeTransportOptions = useLyrebirdBridges ? getLyrebirdTransportOptions() : []
    if (useLyrebirdBridges && bridgeTransportOptions.length === 0) {
      reject(new Error('Lyrebird bridge configuration is unavailable'))
      return
    }

    const torrcOptions = [
      {
        DataDirectory: useLyrebirdBridges ? TOR_BRIDGE_DATA_DIRECTORY : TOR_DATA_DIRECTORY,
        SocksPort: `${port}`,
        HTTPTunnelPort: `${TOR_HTTP_TUNNEL_PORT}`
      },
      ...bridgeTransportOptions
    ]

    const tor = Tor({}, torrcOptions)

    torController = tor

    tor.on('ready', async () => {
      tor.setConfig('SocksPort', `${port}`, () => {
        tor.getConfig('SocksPort', (_: any, result: any) => {
          resolve(result)
        })
      })
    })

    tor.on('error', (err: Error) => {
      reject(err)
    })
  })
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', async () => {
  ElectronUtils.enforceMacOSAppLocation()
  migrateLegacyWalletState()
  useTor = savedTorEnabled(readPersistedVuexState(getPersistedVuexStatePath(app.getPath('userData')))?.state)
  applyNodeProxyState(useTor)
  const route = networkRoute(useTor, TOR_SOCKS_PORT)
  if (useTor && !app.isPackaged && process.env.WEBPACK_DEV_SERVER_URL) {
    route.proxyBypassRules = 'localhost;127.0.0.1'
  }
  await session.defaultSession.setProxy(route)
  registerSettingsStorage(() => win, path.join(__dirname, 'index.html'), !app.isPackaged ? process.env.WEBPACK_DEV_SERVER_URL : undefined)

  registerIpcHandlers()
  createWindow()
})

// Exit cleanly on request from parent process in development mode.
if (Utils.isDevelopmentEnvironment()) {
  if (Utils.isWinOSEnvironment()) {
    process.on('message', data => {
      if (data === 'graceful-exit') {
        app.quit()
      }
    })
  } else {
    process.on('SIGTERM', () => {
      app.quit()
    })
  }
}
