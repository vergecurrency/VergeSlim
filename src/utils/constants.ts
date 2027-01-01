export const eventConstants = {
  openSwap: 'OPEN_SWAP',
  setSwapDetached: 'SET_SWAP_DETACHED',
  swapDetached: 'SWAP_DETACHED',
  positionSwap: 'POSITION_SWAP',
  closeSwap: 'CLOSE_SWAP',
  restartNetwork: 'RESTART_NETWORK',
  toggleTor: 'TOGGLE_TOR',
  toggledTor: 'TOR_TOGGLED',
  torStartupPhase: 'TOR_STARTUP_PHASE',
  torConnectionError: 'TOR_CONNECTION_ERROR',
  getTorNetworkInfo: 'GET_TOR_NETWORK_INFO',
  resolveUnstoppableDomain: 'RESOLVE_UNSTOPPABLE_DOMAIN',
  fitWindowToContent: 'FIT_WINDOW_TO_CONTENT',
  minimizeWindow: 'MINIMIZE_WINDOW',
  toggleMaximizeWindow: 'TOGGLE_MAXIMIZE_WINDOW',
  closeWindow: 'CLOSE_WINDOW'
}

export default {
  priceApi: 'https://api.vergecurrency.network/price/api/v1/price',
  coinGeckoPriceApi: 'https://api.coingecko.com/api/v3/simple/price',
  coinMarketCapPriceApi: 'https://pro-api.coinmarketcap.com/trial-pro-api/v1/cryptocurrency/listings/latest',
  ipApi: 'https://api.vergecurrency.network/price/api/v1/ip',
  vwsApi: 'https://api.vergecurrency.network/vws/api',
  bnApi: 'https://api.vergecurrency.network/node/api',
  explorer: 'https://verge-blockchain.info',
  termsOfUse: 'https://vergecurrency.com/wallets/terms',
  feePerKb: 100000,
  satoshiDivider: 1000000,
  decimalPerSatoshi: 6,
  defaultCurrencyCode: 'USD',
  paperKeyLength: 12
}
