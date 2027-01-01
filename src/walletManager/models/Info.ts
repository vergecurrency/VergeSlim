import Balance from '@/walletManager/models/Balance'
import { ElectrumHistoryProgress } from '@/utils/electrumHistoryProgress'

export default interface Info {
  name: string
  balance: Balance
  wallet: {
    backend?: 'vws' | 'electrumx'
    coin: string
    network: string
    singleAddress: boolean
    supportsSending?: boolean
    electrumConnected?: boolean
    electrumWaiting?: boolean
    electrumStartupStage?: 'Finding wallet addresses' | 'Checking address balances'
    electrumSyncing?: boolean
    electrumSyncingHistory?: boolean
    electrumHistoryProgress?: ElectrumHistoryProgress
    electrumServer?: string
  }
}
