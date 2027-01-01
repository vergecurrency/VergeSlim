import { ElectrumDiscoveryState, WalletConfigItem } from '../ManagerConfig'

// Consolidate only the obsolete PQ-only descriptor, never two normal wallets.
export async function mergeTestnetWallets (
  wallets: WalletConfigItem[], save: (wallet: WalletConfigItem) => Promise<void>,
  retire: (identifier: string) => Promise<void>
): Promise<WalletConfigItem[]> {
  const result = wallets.slice()
  for (const old of wallets.filter(w => w.backend === 'electrumx' && w.network === 'testnet' && w.pqTestnet)) {
    const words = (w: WalletConfigItem) => w.paperkey.normalize('NFKD').trim().split(/\s+/).join(' ')
    const existing = result.find(w => !w.pqTestnet && w.backend === old.backend && w.network === old.network &&
      words(w) === words(old) && (w.mnemonicPassphrase || '').normalize('NFKD') === (old.mnemonicPassphrase || '').normalize('NFKD'))
    const merged = { ...(existing || old) }
    delete merged.pqTestnet
    if (!existing) delete merged.electrumState
    const pqState: ElectrumDiscoveryState = { discoveredExternalCount: 0, discoveredChangeCount: 0, nextExternalIndex: 0, nextChangeIndex: 0 }
    for (const field of Object.keys(pqState) as Array<keyof ElectrumDiscoveryState>) {
      pqState[field] = Math.max(existing?.pqState?.[field] || 0, old.electrumState?.[field] || 0, old.pqState?.[field] || 0)
    }
    const lastUsed = Math.max(existing?.pqState?.lastUsedExternalIndex ?? -1, old.pqState?.lastUsedExternalIndex ?? -1, old.electrumState?.lastUsedExternalIndex ?? -1)
    if (lastUsed >= 0) pqState.lastUsedExternalIndex = lastUsed
    merged.pqState = pqState
    await save(merged)
    result[result.indexOf(existing || old)] = merged
    if (existing) {
      await retire(old.identifier)
      result.splice(result.indexOf(old), 1)
    }
  }
  return result
}
