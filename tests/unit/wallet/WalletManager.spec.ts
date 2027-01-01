import WalletManager from '@/walletManager/WalletManager'
import ManagerConfig, { WalletConfigItem } from '@/walletManager/ManagerConfig'
import ElectrumXWallet from '@/walletManager/ElectrumXWallet'
import Keytar from '@/utils/keytar'
// @ts-ignore
import Client from 'bitcore-wallet-client-xvg'

jest.mock('axios', () => ({
  get: jest.fn(() => Promise.resolve({ data: {} }))
}))

let walletManager: WalletManager
const STATIC_TEST_WALLETS: WalletConfigItem[] = [
  {
    identifier: '12344',
    name: 'myWallet',
    color: '0x0fafa2',
    coin: 'xvg',
    network: 'livenet',
    paperkey:
      'twin senior seminar earn sight rebel muscle festival table mind control fantasy luxury mobile girl',
    passphrase: 'walletpass',
    singleAddress: false,
    vwsApi: 'http://localhost:3000'
  }
]

beforeEach(async () => {
  jest.clearAllMocks()
  walletManager = new WalletManager()
  await walletManager.boot(new ManagerConfig(STATIC_TEST_WALLETS))
})

test('Wallet should be loaded after initialization', () => {
  expect(walletManager.getWallets()).toHaveLength(1)

  const { color } = walletManager.getWallet('12344') || {}
  expect(color).toBe('0x0fafa2')
})

test('recovery verifies the PIN before reading a wallet and uses backend-specific secrets', async () => {
  const config = { ...STATIC_TEST_WALLETS[0] }
  const read = jest.spyOn(Keytar, 'getCredentials').mockImplementation(async (service, id) => {
    if (service === Keytar.appService && id === 'application') return '1234'
    if (id !== config.identifier) throw new Error('Wrong wallet')
    return btoa(JSON.stringify(config))
  })
  try {
    expect(await walletManager.getWalletRecovery(config.identifier, 'wrong')).toBeNull()
    expect(read).not.toHaveBeenCalledWith(Keytar.walletService, config.identifier)
    const words = Array.from({ length: 24 }, (_, i) => 'word' + i)
    config.paperkey = words.slice(0, 12).join(' ')
    expect(await walletManager.getWalletRecovery(config.identifier, '1234')).toEqual({
      backend: 'vws', words: words.slice(0, 12), passphrase: config.passphrase
    })
    config.backend = 'electrumx'
    for (const size of [12, 18, 24]) {
      config.paperkey = words.slice(0, size).join(' ')
      expect(await walletManager.getWalletRecovery(config.identifier, '1234')).toEqual({
        backend: 'electrumx', words: words.slice(0, size), passphrase: ''
      })
    }
    config.mnemonicPassphrase = ' optional import phrase '
    expect((await walletManager.getWalletRecovery(config.identifier, '1234'))?.passphrase).toBe(config.mnemonicPassphrase)
  } finally { read.mockRestore() }
})

test('VWS wallet is still loaded when opening fails during startup', async () => {
  ;(Client.prototype.openWallet as jest.Mock).mockImplementationOnce((callback) => {
    callback(new Error('Copayer not found'))
  })

  const manager = new WalletManager()
  await manager.boot(new ManagerConfig(STATIC_TEST_WALLETS))

  expect(manager.getWallets()).toHaveLength(1)
  expect(manager.getWallet('12344')).toBeDefined()
})

test('defers ElectrumX startup to the sequential hydration pass', async () => {
  class TestManager extends WalletManager {
    protected startTicker (): void {}

    public hydrate (): Promise<void> {
      return this.fetchWallets()
    }
  }

  const manager = new TestManager()
  const config = {
    ...STATIC_TEST_WALLETS[0],
    backend: 'electrumx' as const,
    electrumServer: 'ssl://startup.test:50002'
  }
  let finishFirst!: () => void
  const firstSync = new Promise<void>(resolve => { finishFirst = resolve })
  const open = jest.spyOn(ElectrumXWallet.prototype, 'open')
  const sync = jest.spyOn(ElectrumXWallet.prototype, 'syncPeriodically')
    .mockReturnValueOnce(firstSync)
    .mockResolvedValue(undefined)

  try {
    await manager.boot(new ManagerConfig([config, { ...config, identifier: 'second' }]))
    expect(manager.getWallets()).toHaveLength(2)
    expect(open).not.toHaveBeenCalled()

    const hydration = manager.hydrate()
    expect(sync).toHaveBeenCalledTimes(1)
    finishFirst()
    await hydration
    expect(sync).toHaveBeenCalledTimes(2)
  } finally {
    finishFirst()
    open.mockRestore()
    sync.mockRestore()
  }
})

test('syncs testnet independently while keeping each network sequential', async () => {
  class TestManager extends WalletManager {
    public stopAndDrain () {
      this.stopTicker()
      return Promise.all([this.syncPromise, this.testnetSyncPromise])
    }
  }

  const manager = new TestManager()
  const config = {
    ...STATIC_TEST_WALLETS[0],
    backend: 'electrumx' as const,
    electrumServer: 'ssl://startup.test:50002'
  }
  const started: string[] = []
  let finish!: () => void
  const blocked = new Promise<void>(resolve => { finish = resolve })
  const sync = jest.spyOn(ElectrumXWallet.prototype, 'syncPeriodically')
    .mockImplementation(async function (this: ElectrumXWallet) {
      started.push(this.identifier)
      if (this.identifier.endsWith('-first')) await blocked
    })

  jest.useFakeTimers()
  try {
    await manager.boot(new ManagerConfig([
      { ...config, identifier: 'mainnet-first' },
      { ...config, identifier: 'mainnet-second' },
      { ...config, identifier: 'testnet-first', network: 'testnet' },
      { ...config, identifier: 'testnet-second', network: 'testnet' }
    ]))
    jest.advanceTimersByTime(30000)
    expect(started).toEqual(['testnet-first', 'mainnet-first'])

    finish()
    await manager.stopAndDrain()
    expect(started.slice(2).sort()).toEqual(['mainnet-second', 'testnet-second'])
  } finally {
    finish()
    await manager.stopAndDrain()
    sync.mockRestore()
    jest.useRealTimers()
  }
})
