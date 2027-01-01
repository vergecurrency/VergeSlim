const labels = {
  addresses: 'Checking addresses',
  transactions: 'Fetching transactions',
  details: 'Checking transaction details',
  retrying: 'Retrying details on alternate server'
}

export interface ElectrumHistoryProgress {
  stage: keyof typeof labels
  completed: number
  total: number
}

export function formatHistoryProgress ({ stage, completed, total }: ElectrumHistoryProgress) {
  return `${labels[stage]} (${completed}/${total})`
}
