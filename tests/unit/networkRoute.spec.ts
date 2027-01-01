import { networkRoute, savedTorEnabled } from '@/utils/networkRoute'

describe('wallet and swap routing', () => {
  it('defaults to Tor unless the stored preference explicitly disables it', () => {
    for (const settings of [undefined, {}, { Tor: {} }, { Tor: { enabled: 'false' } }, { Tor: { enabled: true } }]) {
      expect(savedTorEnabled(settings)).toBe(true)
    }
    expect(savedTorEnabled({ Tor: { enabled: false } })).toBe(false)
  })
  it('uses a fixed SOCKS proxy without a DIRECT fallback, or explicitly selects direct', () => {
    expect(networkRoute(true, 9999)).toEqual({
      mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:9999', proxyBypassRules: '<-loopback>'
    })
    expect(networkRoute(false, 9999)).toEqual({ mode: 'direct' })
  })
})
