import Info from '@/walletManager/models/Info'
import { ElectrumHistoryProgress } from '@/utils/electrumHistoryProgress'
import Balance, { BalanceAddress } from '@/walletManager/models/Balance'
import Tx from '@/walletManager/models/Tx'
import Log from 'electron-log'
import AddressInfo from '@/walletManager/models/AddressInfo'
import SendMaxInfo from '@/walletManager/models/SendMaxInfo'
import { TxProposal, TxProposalResponse, UnspentOutput } from '@/walletManager/models/TxProposal'
import { ElectrumDiscoveryState, WalletConfigItem } from '@/walletManager/ManagerConfig'
import ElectrumXClient, {
  ElectrumBalance,
  ElectrumHistoryEntry,
  ElectrumListUnspentEntry,
  ElectrumTransaction,
  ElectrumTransactionVin
} from '@/walletManager/electrumx/ElectrumXClient'
import {
  deriveElectrumAddressAt,
  createElectrumAccountPrivateKey,
  deriveElectrumPrivateKeyForPath
} from '@/walletManager/electrumx/derive'
import {
  ElectrumServerConfig,
  getDefaultElectrumServers,
  getTestnetElectrumServer,
  isOnionElectrumServer,
  isTestnetElectrumHost,
  normalizeElectrumServer,
  parseElectrumServer,
  serializeElectrumServer
} from '@/utils/electrumServers'
import { getTestnetOutputScript, signTestnetTransaction, TESTNET_GENESIS } from '@/walletManager/electrumx/testnet'
import { pqAccount, pqProof, withPqKey } from './electrumx/pq'
import constants from '@/utils/constants'
// @ts-ignore
import Bitcore from 'bitcore-lib'
// @ts-ignore
import WalletUtils from 'bitcore-wallet-client-xvg/lib/common/utils'

const ADDRESS_GAP_LIMIT = 20
const MAX_ADDRESS_SCAN = 200
const ADDRESS_SCAN_BATCH_SIZE = 6
const FULL_SYNC_INTERVAL_MS = 10 * 60 * 1000
const KEEPALIVE_INTERVAL_MS = 3 * 60 * 1000
const FALLBACK_FEE_PER_KB = constants.feePerKb
const MIN_TX_FEE = constants.feePerKb
const MAX_FEE_PER_KB = 1000000
const DUST_AMOUNT = 546
const ATOMIC_UNITS_PER_COIN = constants.satoshiDivider

export default class ElectrumXWallet {
  protected walletConfig: WalletConfigItem
  protected client: ElectrumXClient
  private readonly publicPqAddresses = new Map<string, AddressInfo>()
  protected hasScannedAddressSpace: boolean
  protected useTor: boolean
  protected transactionDetails: Map<string, ElectrumTransaction>
  protected pendingTransactionDetails = new Map<string, Promise<ElectrumTransaction>>()
  protected utxoCache: UnspentOutput[]
  protected configDirty: boolean
  protected refreshPromise: Promise<Info> | null
  protected txHistoryPromise: Promise<Tx[]> | null
  protected txClassificationPromise: Promise<void> | null
  protected classifiedTransactions = new Map<string, number>()
  protected classifiedAddressKey = ''
  protected subscribedAddresses: Set<string>
  protected subscriptionRefreshTimer: NodeJS.Timeout | null
  protected subscriptionStartTimer: NodeJS.Timeout | null
  protected nextFullSyncAt = 0
  protected nextKeepaliveAt = 0
  protected addressBalances = new Map<string, ElectrumBalance>()
  protected addressHistories = new Map<string, ElectrumHistoryEntry[]>()
  protected changedAddresses = new Set<string>()
  protected subscriptionSyncPromise: Promise<void> | null = null
  protected fallbackClient: ElectrumXClient | null = null
  protected serverPingPromise: Promise<void> | null = null
  public identifier: string
  public name?: string
  public color?: string
  public info?: Info
  public transactions: Tx[] = []
  public addresses: AddressInfo[] = []
  public txProposals: TxProposalResponse[] = []

  private getDiscovery (pq = false): ElectrumDiscoveryState {
    return (pq ? this.walletConfig.pqState : this.walletConfig.electrumState) ||
      { discoveredExternalCount: 0, discoveredChangeCount: 0, nextExternalIndex: 0, nextChangeIndex: 0 }
  }

  private notePqHistory (info: AddressInfo): void {
    if (!this.isTestnet || info.type !== 'PQ' || info.isChange) return
    const index = Number(info.path.split('/')[2])
    if (index > (this.getDiscovery(true).lastUsedExternalIndex ?? -1)) {
      this.updateElectrumState({ lastUsedExternalIndex: index }, true)
    }
  }

  constructor (walletConfig: WalletConfigItem, server: ElectrumServerConfig, useTor: boolean = true) {
    if (walletConfig.pqTestnet && walletConfig.network !== 'testnet') throw new Error('PQ wallets require testnet')
    if (walletConfig.pqTestnet) {
      walletConfig = { ...walletConfig, pqState: walletConfig.pqState || walletConfig.electrumState }
      delete walletConfig.pqTestnet
      delete walletConfig.electrumState
    }
    this.walletConfig = walletConfig
    this.identifier = walletConfig.identifier
    this.name = walletConfig.name
    this.color = walletConfig.color
    this.hasScannedAddressSpace = false
    this.useTor = useTor
    this.transactionDetails = new Map()
    this.utxoCache = []
    this.configDirty = false
    this.refreshPromise = null
    this.txHistoryPromise = null
    this.txClassificationPromise = null
    this.subscribedAddresses = new Set()
    this.subscriptionRefreshTimer = null
    this.subscriptionStartTimer = null
    const selectedServer = this.isTestnet ? getTestnetElectrumServer() : normalizeElectrumServer(server)
    if (this.isTestnet) {
      for (const state of [walletConfig.electrumState, walletConfig.pqState]) {
        if (state && [state.discoveredExternalCount, state.discoveredChangeCount, state.nextExternalIndex, state.nextChangeIndex]
          .some(n => !Number.isInteger(n) || n < 0 || n > MAX_ADDRESS_SCAN)) throw new Error('Invalid testnet address discovery state')
        if (state?.lastUsedExternalIndex !== undefined && (!Number.isInteger(state.lastUsedExternalIndex) ||
          state.lastUsedExternalIndex < -1 || state.lastUsedExternalIndex >= MAX_ADDRESS_SCAN)) throw new Error('Invalid testnet address discovery state')
      }
      walletConfig.electrumServer = serializeElectrumServer(selectedServer)
    } else if (isTestnetElectrumHost(selectedServer.host)) {
      throw new Error('The Verge testnet server cannot be used by a mainnet wallet')
    }
    this.client = this.isTestnet
      ? new ElectrumXClient(selectedServer, useTor, TESTNET_GENESIS, true)
      : new ElectrumXClient(selectedServer, useTor)
    this.info = {
      name: this.name || walletConfig.name,
      balance: {
        totalAmount: 0,
        lockedAmount: 0,
        totalConfirmedAmount: 0,
        lockedConfirmedAmount: 0,
        availableAmount: 0,
        availableConfirmedAmount: 0,
        byAddress: []
      },
      wallet: {
        backend: 'electrumx',
        coin: walletConfig.coin,
        network: walletConfig.network,
        singleAddress: walletConfig.singleAddress === true,
        supportsSending: true,
        electrumConnected: false,
        electrumSyncing: false,
        electrumServer: this.getElectrumServerLabel()
      }
    }
  }

  public get isTestnet (): boolean {
    return this.walletConfig.network === 'testnet'
  }

  private withPqAccount<T> (use: (account: Buffer) => T): T {
    if (!this.isTestnet) throw new Error('PQ addresses require testnet')
    const account = pqAccount(this.walletConfig.paperkey, this.walletConfig.mnemonicPassphrase || '')
    try { return use(account) } finally { account.fill(0) }
  }

  public async create (): Promise<Info> {
    return this.open()
  }

  public async open (): Promise<Info> {
    return this.refreshWalletState()
  }

  public async status (): Promise<Info> {
    if (this.isSyncingTransactions() && this.info?.wallet.electrumConnected) {
      return this.info
    }

    return this.refreshWalletState()
  }

  public async syncPeriodically (): Promise<void> {
    if (this.subscriptionSyncPromise || this.subscriptionRefreshTimer || this.isSyncingTransactions()) {
      return
    }

    if (Date.now() >= this.nextFullSyncAt || !this.client.isConnected() || !this.info?.wallet.electrumConnected) {
      const client = this.client
      if (this.refreshPromise) {
        await this.refreshPromise
      } else if (this.addressBalances.size === 0 || !this.info?.wallet.electrumConnected || !client.isConnected() || this.nextFullSyncAt !== 0) {
        await this.refreshWalletState()
      }
      await this.fetchTxHistory()
      await this.txClassificationPromise
      if (this.client === client) {
        this.nextFullSyncAt = Date.now() + FULL_SYNC_INTERVAL_MS
      }
      return
    }

    if (Date.now() >= this.nextKeepaliveAt) {
      try {
        const client = this.client
        await this.pingElectrumServer()
        this.nextKeepaliveAt = Date.now() + KEEPALIVE_INTERVAL_MS
        if (this.client !== client) {
          await this.syncPeriodically()
        }
      } catch (error) {
        this.setElectrumConnectionState(false)
        throw error
      }
    }
  }

  public async fetchBalance (): Promise<Balance> {
    if (!this.info) {
      await this.refreshWalletState()
    }

    return this.info!.balance
  }

  public async scan (): Promise<boolean> {
    this.hasScannedAddressSpace = false
    this.transactionDetails.clear()
    this.classifiedTransactions.clear()
    this.utxoCache = []
    this.markConfigDirty()
    await this.refreshWalletState()
    await this.fetchTxHistory()
    return true
  }

  public async fetchTxHistory (useAddressCache = false): Promise<Tx[]> {
    if (this.txHistoryPromise) {
      return this.txHistoryPromise
    }

    if (this.txClassificationPromise) {
      await this.txClassificationPromise
      return this.fetchTxHistory(useAddressCache)
    }

    this.txHistoryPromise = this.fetchTxHistoryInternal(useAddressCache)
      .finally(() => {
        this.txHistoryPromise = null
        if (this.info?.wallet.electrumConnected && !this.txClassificationPromise) {
          this.setElectrumConnectionState(true, false)
        }
      })

    return this.txHistoryPromise
  }

  public getTxHistory (): Tx[] {
    return this.transactions
  }

  public async getTxProposals (): Promise<TxProposalResponse[]> {
    this.txProposals = []
    return this.txProposals
  }

  public async createTxProposal (proposal: TxProposal): Promise<TxProposalResponse> {
    const outputs = proposal.outputs || []

    if (outputs.length !== 1) {
      throw new Error('Only single-recipient sends are currently supported.')
    }

    const output = outputs[0]
    const amount = Number(output.amount || 0)

    if (this.isTestnet) {
      getTestnetOutputScript(output.toAddress)
    } else if (!Bitcore.Address.isValid(output.toAddress, 'livenet')) {
      throw new Error('INVALID_ADDRESS: Invalid address')
    }

    if (!Number.isFinite(amount) || amount <= 0 || (this.isTestnet && !Number.isSafeInteger(amount))) {
      throw new Error('The transaction amount must be greater than zero.')
    }

    const utxos = await this.fetchSpendableUtxos(proposal.excludeUnconfirmedUtxos !== true)
    const feePerKb = await this.resolveFeePerKb(proposal.feePerKb)
    const selected = this.selectInputsForAmount(utxos, amount, feePerKb)
    const totalInputs = selected.reduce((sum, input) => sum + input.satoshis, 0)
    const hasPqInput = selected.some(input => input.path.startsWith('pq:'))
    const changeAddress = await this.getNextChangeAddress(hasPqInput)

    let fee = this.calculateFee(selected, 2, feePerKb)
    let changeAmount = totalInputs - amount - fee

    if (changeAmount <= DUST_AMOUNT) {
      fee = totalInputs - amount
      changeAmount = 0
    }

    const txp: TxProposalResponse & Record<string, any> = {
      createdOn: Math.floor(Date.now() / 1000),
      timestamp: Math.floor(Date.now() / 1000),
      coin: this.walletConfig.coin,
      id: `electrumx-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
      network: this.walletConfig.network,
      message: proposal.message || '',
      inputs: selected,
      fee,
      status: 'pending',
      creatorId: this.identifier,
      walletN: 1,
      walletM: 1,
      outputs: [{
        toAddress: output.toAddress,
        amount,
        message: output.message || ''
      }] as any,
      amount,
      changeAddress,
      walletId: this.identifier,
      requiredSignatures: 1,
      version: 3,
      excludeUnconfirmedUtxos: proposal.excludeUnconfirmedUtxos === true,
      addressType: changeAddress.type,
      requiredRejections: 1,
      outputOrder: changeAmount > DUST_AMOUNT ? [0, 1] : [0],
      inputPaths: selected.map(input => input.path),
      toAddress: output.toAddress
    }

    return txp
  }

  public async publishTxProposal (proposal: TxProposalResponse): Promise<TxProposalResponse> {
    return {
      ...proposal,
      status: 'pending'
    }
  }

  public async signTxProposal (proposal: TxProposalResponse, _passphrase: string): Promise<TxProposalResponse> {
    if (this.isTestnet && (proposal.network !== 'testnet' || proposal.walletId !== this.identifier)) {
      throw new Error('Transaction proposal belongs to another wallet or network')
    }
    if (this.isTestnet) {
      const signed = signTestnetTransaction(
        proposal,
        path => this.getAddressPrivateKey(path),
        path => {
          const match = /^(pq:)?m\/([01])\/(0|[1-9]\d*)$/.exec(path)
          if (!match || +match[3] >= MAX_ADDRESS_SCAN) throw new Error('Invalid testnet wallet path')
          return this.buildAddressInfo(match[2] === '1' ? 1 : 0, +match[3], Boolean(match[1])).address
        },
        (path, digest) => this.withPqAccount(account => withPqKey(account, path.slice(3), key => pqProof(key, digest)))
      )
      return { ...proposal, ...signed, status: 'accepted' }
    }

    const tx = WalletUtils.buildTx(proposal as any)
    const privateKeys = proposal.inputs.map(input => {
      const derived = deriveElectrumPrivateKeyForPath(
        this.walletConfig.paperkey,
        this.walletConfig.mnemonicPassphrase || '',
        input.path
      )

      return derived.privateKey
    })

    tx.sign(privateKeys)

    return {
      ...proposal,
      rawTxUnsigned: tx.uncheckedSerialize(),
      rawTx: tx.serialize({
        disableSmallFees: true,
        disableLargeFees: true,
        disableDustOutputs: true
      }),
      txid: tx.id,
      status: 'accepted'
    } as TxProposalResponse
  }

  public async broadcastTxProposal (proposal: TxProposalResponse): Promise<TxProposalResponse> {
    if (this.isTestnet && (proposal.network !== 'testnet' || proposal.walletId !== this.identifier)) {
      throw new Error('Transaction proposal belongs to another wallet or network')
    }
    const rawTx = (proposal as Record<string, any>).rawTx

    if (!rawTx) {
      throw new Error('Signed transaction payload missing.')
    }

    const txid = await this.client.broadcastTransaction(String(rawTx))

    this.transactionDetails.delete(txid)
    this.utxoCache = []
    this.hasScannedAddressSpace = false
    this.nextFullSyncAt = 0

    return {
      ...proposal,
      txid,
      status: 'broadcasted'
    } as TxProposalResponse
  }

  public async removeTxProposal (_proposal: TxProposalResponse): Promise<TxProposalResponse[]> {
    return []
  }

  public async createAddress (pq = false): Promise<AddressInfo> {
    if (this.walletConfig.singleAddress) return this.getAddress(pq)
    const state = this.getDiscovery(pq)
    const current = state.nextExternalIndex
    const index = this.isTestnet ? current + 1 : current
    if (this.isTestnet && index >= MAX_ADDRESS_SCAN) throw new Error('The testnet wallet has reached its receive address limit.')
    if (pq && index > (state.lastUsedExternalIndex ?? -1) + ADDRESS_GAP_LIMIT) {
      throw new Error('Use an existing PQ receive address before creating another so your seed can recover all addresses.')
    }
    const address = this.buildAddressInfo(0, index, pq)
    this.updateElectrumState({ discoveredExternalCount: current + 1, nextExternalIndex: current + 1 }, pq)
    if (!this.addresses.some(entry => entry.address === address.address)) this.addresses.unshift(address)
    if (!this.isTestnet || this.client.isConnected()) this.subscribeToAddressChanges([address])
    return address
  }

  public async getMainAddresses (_options: object): Promise<AddressInfo[]> {
    if (!this.addresses.length && !this.isTestnet) await this.refreshWalletState()
    return this.addresses.filter(address => !address.isChange)
  }

  public async getAddress (pq = false): Promise<AddressInfo> {
    if (pq && !this.isTestnet) throw new Error('PQ addresses require testnet')
    if (this.isTestnet || this.walletConfig.singleAddress) {
      const index = this.walletConfig.singleAddress ? 0 : this.getDiscovery(pq).nextExternalIndex
      if (this.isTestnet && index >= MAX_ADDRESS_SCAN) throw new Error('The testnet wallet has reached its receive address limit.')
      const address = this.buildAddressInfo(0, index, pq)
      if (!this.addresses.some(entry => entry.address === address.address)) this.addresses.unshift(address)
      if (this.client.isConnected()) this.subscribeToAddressChanges([address])
      return address
    }
    const mainAddresses = await this.getMainAddresses({})
    return mainAddresses.find(address => address.path === `m/0/${this.getDiscovery().nextExternalIndex}`) || this.createAddress()
  }

  public async getSendMaxInfo (_returnInputs: boolean = false): Promise<SendMaxInfo> {
    const utxos = await this.fetchSpendableUtxos(true)
    const feePerKb = await this.resolveFeePerKb()
    const inputs = [...utxos].sort((left, right) => right.satoshis - left.satoshis)
    const totalAmount = inputs.reduce((sum, input) => sum + input.satoshis, 0)
    const fee = this.calculateFee(inputs, 1, feePerKb)
    const amount = Math.max(totalAmount - fee, 0)

    return {
      size: this.estimateTxSize(inputs, 1),
      amount,
      fee,
      feePerKb,
      inputs,
      utxosBelowFee: 0,
      amountBelowFee: 0,
      utxosAboveMaxSize: 0,
      amountAboveMaxSize: 0
    }
  }

  public setName (name: string): void {
    this.name = name
    this.walletConfig.name = name
  }

  public setColor (color: string): void {
    this.color = color
    this.walletConfig.color = color
  }

  public setSingleAddress (singleAddress: boolean): void {
    this.walletConfig.singleAddress = singleAddress === true
    this.hasScannedAddressSpace = false

    if (this.info && this.info.wallet) {
      this.info.wallet.singleAddress = this.walletConfig.singleAddress === true
    }

    this.markConfigDirty()
  }

  public async setElectrumServer (server: ElectrumServerConfig): Promise<void> {
    if (this.isTestnet || isTestnetElectrumHost(server.host)) {
      throw new Error('The mainnet ElectrumX setting cannot change the testnet server')
    }
    const selectedServer = serializeElectrumServer(server)
    if (serializeElectrumServer(this.client.getServer()) === selectedServer) {
      if (this.walletConfig.electrumServer !== selectedServer) {
        this.walletConfig.electrumServer = selectedServer
        this.markConfigDirty()
      }
      return
    }

    this.close()
    await Promise.allSettled([this.refreshPromise, this.txHistoryPromise, this.subscriptionSyncPromise, this.serverPingPromise])
    await this.txClassificationPromise
    this.client = new ElectrumXClient(server, this.useTor)
    this.hasScannedAddressSpace = false
    this.classifiedTransactions.clear()
    this.transactionDetails.clear()
    this.walletConfig.electrumServer = selectedServer
    this.setElectrumConnectionState(false)
    this.markConfigDirty()
  }

  public close (): void {
    this.publicPqAddresses.clear()
    this.fallbackClient?.close()
    this.fallbackClient = null
    this.client.close()
    this.resetSubscriptions()
  }

  protected resetSubscriptions (): void {
    this.subscribedAddresses.clear()
    this.changedAddresses.clear()
    this.addressBalances.clear()
    this.addressHistories.clear()
    this.nextFullSyncAt = 0
    this.nextKeepaliveAt = 0
    this.clearSubscriptionStartTimer()
    if (this.subscriptionRefreshTimer) {
      clearTimeout(this.subscriptionRefreshTimer)
      this.subscriptionRefreshTimer = null
    }
  }

  public getExportConfig (): object {
    return {
      ...(this.walletConfig.pqState ? { pqState: this.walletConfig.pqState } : {}),
      name: this.name,
      color: this.color,
      backend: 'electrumx',
      coin: this.walletConfig.coin,
      network: this.walletConfig.network,
      paperkey: this.walletConfig.paperkey,
      mnemonicPassphrase: this.walletConfig.mnemonicPassphrase || '',
      singleAddress: this.walletConfig.singleAddress === true,
      electrumServer: this.walletConfig.electrumServer,
      electrumState: this.getElectrumDiscoveryState()
    }
  }

  public getWalletConfig (): WalletConfigItem {
    return {
      ...this.walletConfig,
      name: this.name || this.walletConfig.name,
      color: this.color || this.walletConfig.color,
      backend: 'electrumx',
      singleAddress: this.walletConfig.singleAddress === true,
      electrumServer: this.walletConfig.electrumServer || serializeElectrumServer(this.client.getServer()),
      electrumState: this.getElectrumDiscoveryState()
    }
  }

  public hasPendingConfigChanges (): boolean {
    return this.configDirty
  }

  public acknowledgeConfigPersisted (): void {
    this.configDirty = false
  }

  public getAccountPrivateKey () {
    return createElectrumAccountPrivateKey(this.walletConfig.paperkey, this.walletConfig.mnemonicPassphrase || '', this.walletConfig.network)
  }

  public getAddressPrivateKey (path: string) {
    if (path.startsWith('pq:')) throw new Error('PQ keys do not use WIF')
    return deriveElectrumPrivateKeyForPath(
      this.walletConfig.paperkey, this.walletConfig.mnemonicPassphrase || '', path, this.walletConfig.network
    ).privateKey
  }

  protected async refreshWalletState (useAddressCache = false): Promise<Info> {
    if (this.refreshPromise) {
      return this.refreshPromise
    }

    this.refreshPromise = this.refreshWalletStateInternal(useAddressCache)
      .finally(() => {
        this.refreshPromise = null
      })

    return this.refreshPromise
  }

  protected pingElectrumServer (): Promise<void> {
    if (!this.serverPingPromise) {
      this.serverPingPromise = this.pingWithFailover().finally(() => {
        this.serverPingPromise = null
      })
    }
    return this.serverPingPromise
  }

  protected async pingWithFailover (): Promise<void> {
    const client = this.client
    try {
      await client.ping()
      return
    } catch (error) {
      const current = serializeElectrumServer(client.getServer())
      const servers = getDefaultElectrumServers()
      if (this.isTestnet || client.isClosed() || !servers.some(server => serializeElectrumServer(server) === current)) {
        throw error
      }

      const failures = [`${client.getServer().host} (${String(error)})`]
      for (const fallback of servers) {
        if (serializeElectrumServer(fallback) === current || (!this.useTor && isOnionElectrumServer(fallback))) {
          continue
        }

        const candidate = new ElectrumXClient(fallback, this.useTor)
        this.fallbackClient = candidate
        try {
          await candidate.ping()
        } catch (fallbackError) {
          candidate.close()
          if (client.isClosed()) {
            throw error
          }
          failures.push(`${fallback.host} (${String(fallbackError)})`)
          continue
        } finally {
          if (this.fallbackClient === candidate) {
            this.fallbackClient = null
          }
        }

        if (client.isClosed()) {
          candidate.close()
          throw error
        }
        client.close()
        this.resetSubscriptions()
        this.client = candidate
        this.setElectrumConnectionState(true, true)
        Log.info(`ElectrumX switched from ${client.getServer().host} to ${fallback.host}`)
        return
      }

      throw new Error(`ElectrumX unavailable on ${failures.join(', ')}`)
    }
  }

  protected async refreshWalletStateInternal (useAddressCache: boolean): Promise<Info> {
    try {
      if (this.isTestnet && !this.client.isConnected()) {
        this.setElectrumConnectionState(false, true)
      }
      if (!useAddressCache || !this.client.isConnected()) {
        await this.pingElectrumServer()
        this.nextKeepaliveAt = Date.now() + KEEPALIVE_INTERVAL_MS
      }
      this.setElectrumConnectionState(true, true)

      const activeAddresses = await this.ensureAddressSpace()

      const balanceByAddress = await Promise.all(activeAddresses.map(async address => {
        const cached = useAddressCache && this.addressBalances.get(address.address)
        const balance = cached || await this.client.getBalance(address.address)
        this.addressBalances.set(address.address, balance)
        return {
          address,
          amount: Number(balance.confirmed || 0) + Number(balance.unconfirmed || 0),
          confirmed: Number(balance.confirmed || 0),
          unconfirmed: Number(balance.unconfirmed || 0)
        }
      }))

      const byAddress: BalanceAddress[] = balanceByAddress
        .filter(entry => entry.amount > 0)
        .map(entry => ({
          address: entry.address.address,
          path: entry.address.path,
          amount: entry.amount
        }))

      const totalAmount = balanceByAddress.reduce((sum, entry) => sum + entry.amount, 0)
      const totalConfirmedAmount = balanceByAddress.reduce((sum, entry) => sum + entry.confirmed, 0)
      const availableConfirmedAmount = totalConfirmedAmount
      const availableAmount = totalAmount

      this.addresses = activeAddresses

      this.info = {
        name: this.name || this.walletConfig.name,
        balance: {
          totalAmount,
          lockedAmount: 0,
          totalConfirmedAmount,
          lockedConfirmedAmount: 0,
          availableAmount,
          availableConfirmedAmount,
          byAddress
        },
        wallet: {
          backend: 'electrumx',
          coin: this.walletConfig.coin,
          network: this.walletConfig.network,
          singleAddress: this.walletConfig.singleAddress === true,
          supportsSending: true,
          electrumConnected: true,
          electrumSyncing: this.isSyncingTransactions(),
          electrumSyncingHistory: this.isSyncingTransactions(),
          electrumHistoryProgress: this.info?.wallet.electrumHistoryProgress,
          electrumServer: this.getElectrumServerLabel()
        }
      }

      this.scheduleAddressSubscriptions(activeAddresses)
      return this.info
    } catch (error) {
      this.setElectrumConnectionState(false)
      throw error
    }
  }

  protected async fetchTxHistoryInternal (useAddressCache: boolean): Promise<Tx[]> {
    this.setElectrumConnectionState(this.info?.wallet.electrumConnected === true, true, true)

    const walletAddresses = await this.ensureAddressSpace()
    const addressByValue = new Map(walletAddresses.map(address => [address.address, address]))
    const walletAddressSet = new Set(walletAddresses.map(address => address.address))
    const historyMap = new Map<string, ElectrumHistoryEntry>()

    let addressesChecked = 0
    this.setHistoryProgress('addresses', 0, walletAddresses.length)
    const historyResults = await Promise.all(walletAddresses.map(async info => {
      const { address } = info
      const cached = useAddressCache && this.addressHistories.get(address)
      const history = cached || await this.client.getHistory(address)
      this.addressHistories.set(address, history)
      if (history.length) this.notePqHistory(info)
      this.setHistoryProgress('addresses', ++addressesChecked, walletAddresses.length)
      return history
    }))

    for (const history of historyResults) {
      for (const entry of history) {
        const current = historyMap.get(entry.txHash)

        if (!current || current.height < entry.height) {
          historyMap.set(entry.txHash, entry)
        }
      }
    }

    const addressKey = [...walletAddressSet].sort().join(',')
    if (addressKey !== this.classifiedAddressKey) {
      this.classifiedAddressKey = addressKey
      this.classifiedTransactions.clear()
    }

    const displayed = new Map(this.transactions.filter(transaction => historyMap.has(transaction.txid)).map(transaction => [transaction.txid, transaction]))
    const transactionDetailsByHash = new Map<string, ElectrumTransaction>()

    for (const [txid, height] of this.classifiedTransactions) {
      const entry = historyMap.get(txid)
      if (!entry || entry.height !== height) {
        this.classifiedTransactions.delete(txid)
        this.transactionDetails.delete(txid)
      }
    }

    this.transactions = Array.from(displayed.values())

    const historyEntries = Array.from(historyMap.values())
      .filter(entry => !this.classifiedTransactions.has(entry.txHash))
      .sort((left, right) => {
        if (left.height === right.height) {
          return left.txHash.localeCompare(right.txHash)
        }

        if (left.height <= 0) {
          return -1
        }

        if (right.height <= 0) {
          return 1
        }

        return right.height - left.height
      })

    let requestsFinished = 0
    this.setHistoryProgress('transactions', 0, historyEntries.length)
    await Promise.all(historyEntries.map(async entry => {
      try {
        const transactionDetails = await this.getTransactionDetails(entry.txHash)
        transactionDetailsByHash.set(entry.txHash, transactionDetails)
        const provisionalTransaction = this.buildProvisionalTransaction(entry, transactionDetails, walletAddressSet, addressByValue)

        if (provisionalTransaction && !displayed.has(entry.txHash)) {
          displayed.set(entry.txHash, provisionalTransaction)
          this.transactions = Array.from(displayed.values()).sort((left, right) => right.time - left.time)
        }
      } catch (error) {
        Log.warn(`Unable to load ElectrumX transaction ${entry.txHash}: ${String(error)}`)
      } finally {
        this.setHistoryProgress('transactions', ++requestsFinished, historyEntries.length)
      }
    }))

    if (historyEntries.length > 0) {
      this.startTransactionClassification(historyEntries, walletAddressSet, addressByValue, transactionDetailsByHash)
    }
    this.scheduleAddressSubscriptions(walletAddresses)

    return this.transactions
  }

  protected startTransactionClassification (
    historyEntries: ElectrumHistoryEntry[],
    walletAddressSet: Set<string>,
    addressByValue: Map<string, AddressInfo>,
    transactionDetailsByHash: Map<string, ElectrumTransaction>
  ): void {
    if (this.txClassificationPromise) {
      return
    }

    this.txClassificationPromise = this.classifyTransactions(historyEntries, walletAddressSet, addressByValue, transactionDetailsByHash)
      .catch(error => {
        Log.warn(`Unable to complete ElectrumX transaction classification: ${String(error)}`)
      })
      .finally(() => {
        this.txClassificationPromise = null
        if (this.info?.wallet.electrumConnected && !this.txHistoryPromise) {
          this.setElectrumConnectionState(true, false)
        }
      })
  }

  protected async classifyTransactions (
    historyEntries: ElectrumHistoryEntry[],
    walletAddressSet: Set<string>,
    addressByValue: Map<string, AddressInfo>,
    transactionDetailsByHash: Map<string, ElectrumTransaction>
  ): Promise<void> {
    let completed = 0
    const total = historyEntries.length
    this.setHistoryProgress('details', completed, total)
    Log.info(`ElectrumX wallet "${this.name}" checking details for ${total} transactions`)

    for (const entry of historyEntries) {
      try {
        const transaction = await this.buildTransaction(
          entry,
          walletAddressSet,
          addressByValue,
          transactionDetailsByHash.get(entry.txHash)
        )

        const existingTransactions = this.transactions.filter(existing => existing.txid !== entry.txHash)

        if (transaction) {
          existingTransactions.push(transaction)
        }

        this.transactions = existingTransactions.sort((left, right) => right.time - left.time)
        this.classifiedTransactions.set(entry.txHash, entry.height)
      } catch (error) {
        Log.warn(`Unable to classify ElectrumX transaction ${entry.txHash}: ${String(error)}`)
      } finally {
        this.setHistoryProgress('details', ++completed, total)
      }
    }
    Log.info(`ElectrumX wallet "${this.name}" finished checking transaction details`)
  }

  protected setHistoryProgress (stage: ElectrumHistoryProgress['stage'], completed: number, total: number): void {
    if (total && this.info?.wallet.electrumSyncingHistory) {
      this.info = {
        ...this.info,
        wallet: { ...this.info.wallet, electrumHistoryProgress: { stage, completed, total } }
      }
    }
  }

  protected isSyncingTransactions (): boolean {
    return Boolean(this.txHistoryPromise || this.txClassificationPromise)
  }

  protected setElectrumConnectionState (connected: boolean, syncing: boolean = false, syncingHistory: boolean = false): void {
    const currentBalance = this.info?.balance || {
      totalAmount: 0,
      lockedAmount: 0,
      totalConfirmedAmount: 0,
      lockedConfirmedAmount: 0,
      availableAmount: 0,
      availableConfirmedAmount: 0,
      byAddress: []
    }

    this.info = {
      name: this.name || this.walletConfig.name,
      balance: currentBalance,
      wallet: {
        backend: 'electrumx',
        coin: this.walletConfig.coin,
        network: this.walletConfig.network,
        singleAddress: this.walletConfig.singleAddress === true,
        supportsSending: true,
        electrumConnected: connected,
        electrumSyncing: syncing,
        electrumSyncingHistory: connected && syncingHistory,
        electrumServer: this.getElectrumServerLabel()
      }
    }
  }

  protected getElectrumServerLabel (): string {
    const server = this.client.getServer()
    const protocolLabel = server.protocol === 'ssl' ? 'SSL' : 'TCP'
    return `${server.host}:${server.port} (${protocolLabel})`
  }

  protected async ensureAddressSpace (): Promise<AddressInfo[]> {
    let activeAddresses = this.addresses

    if (!this.hasScannedAddressSpace || activeAddresses.length === 0) {
      activeAddresses = []
      for (const pq of this.isTestnet ? [false, true] : [false]) {
        for (const change of [0, 1] as const) {
          activeAddresses.push(...await this.discoverAddresses(change, pq))
        }
        const state = this.getDiscovery(pq)
        if (!this.isTestnet || state.nextExternalIndex < MAX_ADDRESS_SCAN) activeAddresses.push(this.buildAddressInfo(0, state.nextExternalIndex, pq))
        if (!this.isTestnet || state.nextChangeIndex < MAX_ADDRESS_SCAN) activeAddresses.push(this.buildAddressInfo(1, state.nextChangeIndex, pq))
      }
      // Receive can allocate another address while discovery awaits the server.
      if (this.isTestnet) activeAddresses = [...new Map([...this.addresses, ...activeAddresses].map(a => [a.address, a])).values()]
      this.addresses = activeAddresses
      this.hasScannedAddressSpace = true
    }

    return activeAddresses
  }

  protected scheduleAddressSubscriptions (addresses: AddressInfo[]): void {
    this.clearSubscriptionStartTimer()

    this.subscriptionStartTimer = setTimeout(() => {
      this.subscriptionStartTimer = null
      this.subscribeToAddressChanges(addresses)
    }, 3000)
  }

  protected clearSubscriptionStartTimer (): void {
    if (this.subscriptionStartTimer) {
      clearTimeout(this.subscriptionStartTimer)
      this.subscriptionStartTimer = null
    }
  }

  protected subscribeToAddressChanges (addresses: AddressInfo[]): void {
    const client = this.client
    addresses.forEach((address, index) => {
      if (this.subscribedAddresses.has(address.address)) {
        return
      }

      this.subscribedAddresses.add(address.address)
      setTimeout(() => {
        if (this.client !== client || client.isClosed()) {
          return
        }

        client.subscribeAddress(address.address, changedAddress => {
          this.handleSubscribedAddressChange(changedAddress)
        }).catch(error => {
          if (this.client === client) {
            this.subscribedAddresses.delete(address.address)
            Log.warn(`Unable to subscribe ElectrumX address: ${String(error)}`)
          }
        })
      }, index * 150)
    })
  }

  protected handleSubscribedAddressChange (address: string): void {
    this.changedAddresses.add(address)
    this.scheduleSubscriptionRefresh()
  }

  protected scheduleSubscriptionRefresh (): void {
    if (this.subscriptionRefreshTimer || this.subscriptionSyncPromise || this.changedAddresses.size === 0) {
      return
    }

    this.subscriptionRefreshTimer = setTimeout(() => {
      this.subscriptionRefreshTimer = null
      this.subscriptionSyncPromise = this.refreshChangedAddresses()
        .catch(error => {
          this.nextFullSyncAt = Date.now()
          Log.warn(`Unable to refresh ElectrumX wallet after subscription update: ${String(error)}`)
        })
        .finally(() => {
          this.subscriptionSyncPromise = null
          this.scheduleSubscriptionRefresh()
        })
    }, 1000)
  }

  protected async refreshChangedAddresses (): Promise<void> {
    await Promise.allSettled([this.refreshPromise, this.txHistoryPromise])
    await this.txClassificationPromise
    if (this.changedAddresses.size === 0) {
      return
    }

    for (const address of this.changedAddresses) {
      this.addressBalances.delete(address)
      this.addressHistories.delete(address)
    }
    this.changedAddresses.clear()
    await this.refreshWalletState(true)
    await this.fetchTxHistory(true)
  }

  protected async discoverAddresses (change: 0 | 1, pq = false): Promise<AddressInfo[]> {
    const state = this.getDiscovery(pq)
    const previousCount = change === 0 ? state.discoveredExternalCount : state.discoveredChangeCount
    const persistedCount = this.isTestnet ? Math.min(previousCount, MAX_ADDRESS_SCAN) : previousCount
    const discovered: AddressInfo[] = Array.from({ length: persistedCount }, (_, discoveredIndex) => (
      this.buildAddressInfo(change, discoveredIndex, pq)
    ))
    let consecutiveUnused = 0
    let index = persistedCount

    while (consecutiveUnused < ADDRESS_GAP_LIMIT && index < MAX_ADDRESS_SCAN) {
      const remaining = MAX_ADDRESS_SCAN - index
      const batchSize = Math.min(ADDRESS_SCAN_BATCH_SIZE, remaining)
      const batch = Array.from({ length: batchSize }, (_, offset) => {
        const addressIndex = index + offset
        const addressInfo = this.buildAddressInfo(change, addressIndex, pq)

        return this.client.getHistory(addressInfo.address).then(history => ({
          addressInfo,
          history
        }))
      })

      const batchResults = await Promise.all(batch)

      for (const result of batchResults) {
        if (result.history.length > 0) {
          this.notePqHistory(result.addressInfo)
          if (this.isTestnet) {
            while (discovered.length < index) {
              discovered.push(this.buildAddressInfo(change, discovered.length, pq))
            }
          }
          discovered.push(result.addressInfo)
          consecutiveUnused = 0
        } else {
          consecutiveUnused++
        }

        index++

        if (consecutiveUnused >= ADDRESS_GAP_LIMIT || index >= MAX_ADDRESS_SCAN) {
          break
        }
      }
    }

    if (change === 0) {
      // A receive address may have been allocated while discovery awaited the server.
      if (this.isTestnet) {
        while (discovered.length < this.getDiscovery(pq).nextExternalIndex) {
          discovered.push(this.buildAddressInfo(change, discovered.length, pq))
        }
      }
      this.updateElectrumState({ discoveredExternalCount: discovered.length, nextExternalIndex: discovered.length }, pq)
    } else {
      this.updateElectrumState({ discoveredChangeCount: discovered.length, nextChangeIndex: discovered.length }, pq)
    }

    return discovered
  }

  protected async fetchSpendableUtxos (includeUnconfirmed: boolean): Promise<UnspentOutput[]> {
    const addresses = await this.ensureAddressSpace()
    const mainAddresses = addresses.filter(address => !address.isChange)
    const changeAddresses = addresses.filter(address => address.isChange)
    const spendableAddresses = [...mainAddresses, ...changeAddresses]
    const utxoEntries = await Promise.all(spendableAddresses.map(async address => {
      const entries = await this.client.listUnspent(address.address)
      return entries.map(entry => this.mapUtxoEntry(address, entry))
    }))

    const utxos = utxoEntries
      .flat()
      .filter(utxo => includeUnconfirmed || utxo.confirmations > 0)
      .sort((left, right) => right.satoshis - left.satoshis)

    this.utxoCache = utxos

    return utxos
  }

  protected mapUtxoEntry (address: AddressInfo, entry: ElectrumListUnspentEntry): UnspentOutput {
    return {
      address: address.address,
      confirmations: entry.height > 0 ? 1 : 0,
      satoshis: Number(entry.value || 0),
      scriptPubKey: this.isTestnet ? getTestnetOutputScript(address.address).toString('hex') : Bitcore.Script.buildPublicKeyHashOut(address.address).toHex(),
      txid: entry.txHash,
      txID: entry.txHash,
      vout: entry.vout,
      publicKeys: address.publicKeys,
      path: address.path,
      locked: false
    }
  }

  protected async resolveFeePerKb (requestedFeePerKb?: number): Promise<number> {
    if (requestedFeePerKb && requestedFeePerKb > 0) {
      return requestedFeePerKb
    }

    try {
      const estimatedCoinsPerKb = await this.client.estimateFee(1)

      if (estimatedCoinsPerKb > 0) {
        const atomicFee = Math.round(estimatedCoinsPerKb * constants.satoshiDivider)
        return Math.min(Math.max(atomicFee, 1), MAX_FEE_PER_KB)
      }
    } catch (error) {
      // Fall back to the wallet default below.
    }

    return FALLBACK_FEE_PER_KB
  }

  protected selectInputsForAmount (utxos: UnspentOutput[], amount: number, feePerKb: number): UnspentOutput[] {
    const selected: UnspentOutput[] = []
    let total = 0

    for (const utxo of utxos) {
      selected.push(utxo)
      total += utxo.satoshis

      let fee = this.calculateFee(selected, 2, feePerKb)
      let change = total - amount - fee

      if (change <= DUST_AMOUNT) {
        fee = this.calculateFee(selected, 1, feePerKb)
        change = total - amount - fee
      }

      if (change >= 0) {
        return selected
      }
    }

    throw new Error('Insufficient funds.')
  }

  protected estimateTxSize (inputs: UnspentOutput[], outputsCount: number): number {
    const inputsCount = inputs.length
    const pqInputs = this.isTestnet ? inputs.filter(input => input.path.startsWith('pq:')).length : 0
    if (pqInputs) return 20 + pqInputs * 3800 + (inputsCount - pqInputs) * 149 + outputsCount * 44
    if (this.isTestnet) {
      // A PQ multisig destination can be 10 bytes larger than P2PKH change.
      return 12 + (inputsCount < 253 ? 1 : 3) + 1 + (inputsCount * 149) + (outputsCount * 34) + 10
    }
    return 10 + (inputsCount * 148) + (outputsCount * 34)
  }

  protected calculateFee (inputs: UnspentOutput[], outputsCount: number, feePerKb: number): number {
    const size = this.estimateTxSize(inputs, outputsCount)
    return Math.max(Math.ceil((size * feePerKb) / 1000), MIN_TX_FEE, 1)
  }

  protected async getNextChangeAddress (pq = false): Promise<AddressInfo> {
    await this.ensureAddressSpace()
    for (const address of this.addresses.filter(entry => entry.isChange && (entry.type === 'PQ') === pq)) {
      if (!(await this.client.getHistory(address.address)).length) return address
    }
    const index = this.getDiscovery(pq).nextChangeIndex
    if (this.isTestnet && index >= MAX_ADDRESS_SCAN) throw new Error('The testnet wallet has reached its change address limit.')
    const address = this.buildAddressInfo(1, index, pq)
    this.updateElectrumState({ nextChangeIndex: index + 1 }, pq)
    this.addresses.push(address)
    return address
  }

  protected async buildTransaction (
    entry: ElectrumHistoryEntry,
    walletAddressSet: Set<string>,
    addressByValue: Map<string, AddressInfo>,
    transactionDetails?: ElectrumTransaction
  ): Promise<Tx | null> {
    const transaction = transactionDetails || await this.getTransactionDetails(entry.txHash)
    const outputBreakdown = this.getTransactionOutputBreakdown(transaction, walletAddressSet)
    const inputBreakdown = await this.getTransactionInputBreakdown(transaction, walletAddressSet)
    const confirmations = Number(transaction.confirmations || (entry.height > 0 ? 1 : 0))
    const isOutgoing = inputBreakdown.walletInputValue > 0
    const action = this.resolveTransactionAction(isOutgoing, outputBreakdown.externalValue, confirmations)
    const amount = this.resolveTransactionAmount(action, outputBreakdown, inputBreakdown)
    const time = Number(transaction.blocktime || transaction.time || Math.floor(Date.now() / 1000))

    if (amount <= 0 && action !== 'moved') {
      return null
    }

    return {
      id: transaction.txid,
      txid: transaction.txid,
      confirmations,
      blockheight: entry.height,
      fees: inputBreakdown.fee,
      time,
      size: Number(transaction.size || 0),
      action,
      amount,
      outputs: this.resolveDisplayOutputs(action, outputBreakdown, addressByValue),
      createdOn: time
    }
  }

  protected buildProvisionalTransaction (
    entry: ElectrumHistoryEntry,
    transaction: ElectrumTransaction,
    walletAddressSet: Set<string>,
    addressByValue: Map<string, AddressInfo>
  ): Tx | null {
    const outputBreakdown = this.getTransactionOutputBreakdown(transaction, walletAddressSet)
    const confirmations = Number(transaction.confirmations || (entry.height > 0 ? 1 : 0))
    const action = confirmations > 0 ? 'received' : 'receiving'
    const amount = outputBreakdown.walletValue
    const time = Number(transaction.blocktime || transaction.time || Math.floor(Date.now() / 1000))

    if (amount <= 0) {
      return null
    }

    return {
      id: transaction.txid,
      txid: transaction.txid,
      confirmations,
      blockheight: entry.height,
      fees: 0,
      time,
      size: Number(transaction.size || 0),
      action,
      amount,
      outputs: this.resolveDisplayOutputs(action, outputBreakdown, addressByValue),
      createdOn: time
    }
  }

  protected async getTransactionDetails (txid: string): Promise<ElectrumTransaction> {
    const cached = this.transactionDetails.get(txid)

    if (cached) {
      return cached
    }

    const pending = this.pendingTransactionDetails.get(txid)
    if (pending) {
      return pending
    }

    const request = this.client.getTransaction(txid, true).then(result => {
      if (typeof result === 'string') {
        throw new Error(`ElectrumX returned non-verbose transaction data for ${txid}`)
      }

      this.transactionDetails.set(txid, result)
      return result
    }).finally(() => {
      this.pendingTransactionDetails.delete(txid)
    })
    this.pendingTransactionDetails.set(txid, request)
    return request
  }

  protected getTransactionOutputBreakdown (transaction: ElectrumTransaction, walletAddressSet: Set<string>) {
    const walletOutputs: Array<{ address: string, amount: number }> = []
    const externalOutputs: Array<{ address: string, amount: number }> = []
    let walletValue = 0
    let externalValue = 0

    for (const output of transaction.vout || []) {
      const addresses = output.scriptPubKey?.addresses || []
      const address = output.scriptPubKey?.address || addresses[0] || 'false'
      const amount = this.normalizeTransactionValue(output.value)

      if (walletAddressSet.has(address)) {
        walletValue += amount
        walletOutputs.push({ address, amount })
      } else {
        externalValue += amount
        externalOutputs.push({ address, amount })
      }
    }

    return {
      walletOutputs,
      externalOutputs,
      walletValue,
      externalValue
    }
  }

  protected async getTransactionInputBreakdown (transaction: ElectrumTransaction, walletAddressSet: Set<string>) {
    const previousOutputs = await Promise.all((transaction.vin || []).map(input => this.resolvePreviousOutput(input)))
    let totalInputValue = 0
    let walletInputValue = 0

    for (const previousOutput of previousOutputs) {
      if (!previousOutput) {
        continue
      }

      totalInputValue += previousOutput.amount

      if (walletAddressSet.has(previousOutput.address)) {
        walletInputValue += previousOutput.amount
      }
    }

    const totalOutputValue = (transaction.vout || []).reduce((sum, output) => sum + Number(output.value || 0), 0)
    const fee = totalInputValue > 0 ? Math.max(totalInputValue - totalOutputValue, 0) : 0

    return {
      totalInputValue,
      walletInputValue,
      fee
    }
  }

  protected async resolvePreviousOutput (input: ElectrumTransactionVin): Promise<{ address: string, amount: number } | null> {
    if (!input.txid || input.vout === undefined || input.vout === null) {
      return null
    }

    const previousTransaction = await this.getTransactionDetails(input.txid)
    const previousOutput = (previousTransaction.vout || []).find(output => Number(output.n) === Number(input.vout))

    if (!previousOutput) {
      return null
    }

    const addresses = previousOutput.scriptPubKey?.addresses || []
    const address = previousOutput.scriptPubKey?.address || addresses[0] || 'false'

    return {
      address,
      amount: this.normalizeTransactionValue(previousOutput.value)
    }
  }

  protected resolveTransactionAction (isOutgoing: boolean, externalValue: number, confirmations: number): string {
    if (isOutgoing) {
      if (externalValue > 0) {
        return confirmations > 0 ? 'sent' : 'sending'
      }

      return 'moved'
    }

    return confirmations > 0 ? 'received' : 'receiving'
  }

  protected resolveTransactionAmount (
    action: string,
    outputBreakdown: {
      walletValue: number
      externalValue: number
    },
    inputBreakdown: {
      walletInputValue: number
      fee: number
    }
  ): number {
    switch (action) {
      case 'sent':
      case 'sending':
        return outputBreakdown.externalValue
      case 'moved':
        return Math.max(outputBreakdown.walletValue - inputBreakdown.walletInputValue + inputBreakdown.fee, 0)
      case 'received':
      case 'receiving':
      default:
        return outputBreakdown.walletValue
    }
  }

  protected resolveDisplayOutputs (
    action: string,
    outputBreakdown: {
      walletOutputs: Array<{ address: string, amount: number }>
      externalOutputs: Array<{ address: string, amount: number }>
    },
    addressByValue: Map<string, AddressInfo>
  ): any[] {
    const sourceOutputs = action === 'sent' || action === 'sending'
      ? outputBreakdown.externalOutputs
      : outputBreakdown.walletOutputs

    if (sourceOutputs.length === 0) {
      return [{
        address: 'false',
        amount: 0
      }]
    }

    return sourceOutputs.map(output => ({
      address: output.address,
      amount: output.amount,
      path: addressByValue.get(output.address)?.path
    }))
  }

  protected buildAddressInfo (change: 0 | 1, index: number, pq = false): AddressInfo {
    const path = `m/${change}/${index}`
    const cached = pq && this.publicPqAddresses.get(path)
    if (cached) return cached
    const derived = pq ? this.withPqAccount(account => withPqKey(account, path, (key, address) => ({
      address, path: 'pq:' + path, isChange: change === 1, publicKeys: [Buffer.from(key.publicKey).toString('hex')]
    }))) : deriveElectrumAddressAt(
      this.walletConfig.paperkey,
      this.walletConfig.mnemonicPassphrase || '',
      change,
      index,
      this.walletConfig.network
    )

    const info = {
      address: derived.address,
      coin: this.walletConfig.coin,
      createdOn: Math.floor(Date.now() / 1000),
      isChange: derived.isChange,
      network: this.walletConfig.network,
      path: derived.path,
      publicKeys: derived.publicKeys,
      type: pq ? 'PQ' : 'P2PKH',
      version: '1.0.0',
      walletId: this.identifier
    }
    if (pq) this.publicPqAddresses.set(path, info)
    return info
  }

  protected getElectrumDiscoveryState (): ElectrumDiscoveryState {
    return { ...this.getDiscovery() }
  }

  protected updateElectrumState (patch: Partial<ElectrumDiscoveryState>, pq = false): void {
    const state = this.getDiscovery(pq)
    const updated = { ...state, ...patch }
    if (JSON.stringify(state) !== JSON.stringify(updated)) {
      this.walletConfig[pq ? 'pqState' : 'electrumState'] = updated
      this.markConfigDirty()
    }
  }

  protected markConfigDirty (): void {
    this.configDirty = true
  }

  protected normalizeTransactionValue (value: number | string | undefined): number {
    if (value === undefined || value === null) {
      return 0
    }

    const numericValue = Number(value)

    if (!Number.isFinite(numericValue)) {
      return 0
    }

    return Math.round(numericValue * ATOMIC_UNITS_PER_COIN)
  }

  public static resolveServerConfig (walletConfig: WalletConfigItem): ElectrumServerConfig {
    if (walletConfig.network === 'testnet') {
      return getTestnetElectrumServer()
    }
    const parsed = parseElectrumServer(walletConfig.electrumServer)
    if (!parsed) {
      throw new Error('Invalid ElectrumX server configuration for wallet')
    }

    return parsed
  }
}
