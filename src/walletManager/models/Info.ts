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
    electrumSyncing?: boolean
    electrumSyncingHistory?: boolean
    electrumHistoryProgress?: ElectrumHistoryProgress
    electrumServer?: string
  }
}
