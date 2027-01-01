export const networkRoute = (tor: boolean, port: number): Electron.ProxyConfig => tor
  ? { mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${port}`, proxyBypassRules: '<-loopback>' }
  : { mode: 'direct' }

export const savedTorEnabled = (state: any) => state?.Tor?.enabled !== false
