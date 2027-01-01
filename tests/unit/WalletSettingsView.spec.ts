import { shallowMount } from '@vue/test-utils'
import RecoveryPhrase from '@/views/Wallet/Settings/RecoveryPhrase.vue'
import WalletSettings from '@/views/Wallet/Settings/SettingsView.vue'
import WalletCard from '@/components/WalletCard.vue'
import VwsStatus from '@/components/labels/VwsStatus.vue'

test.each(['vws', 'electrumx'])('settings header shows the live %s status', async backend => {
  const wallet = {
    name: 'Test wallet', color: 'blue', connectionStatus: 'connecting',
    getWalletConfig: () => ({ backend, electrumServer: 'ssl://example.test:50002' }),
    vwc: { request: { baseUrl: 'https://example.test' } },
    info: { wallet: { backend, electrumConnected: true } }
  }
  const wrapper = shallowMount(WalletSettings, {
    propsData: { wallet },
    stubs: { WalletCard, VwsStatus, Money: true, 'b-button': true, 'b-field': true, 'b-input': true, 'b-select': true, 'b-switch': true },
    mocks: { $i18n: { t: (key: string) => key } }
  })
  const card = wrapper.find('.wallet-settings-card')
  if (backend === 'electrumx') {
    expect(card.text()).toContain('ElectrumX connected')
    expect(card.text()).not.toContain('VWS API')
  } else {
    expect(card.text()).toContain('VWS API')
    expect(card.find('.is-connecting').text()).toBe('Connecting')
    await wrapper.setProps({ wallet: { ...wallet, connectionStatus: 'connected' } })
    expect(card.find('.is-connected').text()).toBe('Connected')
  }
  wrapper.destroy()
})

function mountReveal (getWalletRecovery: jest.Mock, invoke = jest.fn()) {
  return shallowMount(RecoveryPhrase, {
    propsData: { identifier: 'chosen' },
    stubs: { 'b-button': { template: '<button @click="$emit(\'click\')"><slot/></button>' } },
    mocks: { $walletManager: { getWalletRecovery }, $electron: { ipcRenderer: { invoke } } }
  })
}

test('recovery stays hidden until PIN succeeds and disappears on timeout', async () => {
  jest.useFakeTimers()
  const fetch = jest.fn().mockResolvedValueOnce(null).mockResolvedValue({
    backend: 'vws', words: ['fixtureword'], passphrase: '<em>fixture passphrase</em>'
  })
  const wrapper = mountReveal(fetch)
  try {
    await wrapper.find('button').trigger('click')
    expect(fetch).not.toHaveBeenCalled()
    await (wrapper.vm as any).reveal('wrong')
    expect(wrapper.text()).toContain('Incorrect PIN')
    expect(wrapper.html()).not.toContain('fixtureword')
    await (wrapper.vm as any).reveal('1234')
    expect(fetch).toHaveBeenLastCalledWith('chosen', '1234')
    expect(wrapper.text()).toContain('fixtureword')
    expect(wrapper.text()).toContain('<em>fixture passphrase</em>')
    expect(wrapper.find('em').exists()).toBe(false)
    jest.advanceTimersByTime(60000)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('fixture')
  } finally { wrapper.destroy(); jest.useRealTimers() }
})

test('window blur invalidates a pending reveal', async () => {
  let finish!: (result: object) => void
  const wrapper = mountReveal(jest.fn(() => new Promise(resolve => { finish = resolve })))
  await wrapper.find('button').trigger('click')
  const pending = (wrapper.vm as any).reveal('1234')
  window.dispatchEvent(new Event('blur'))
  finish({ backend: 'electrumx', words: ['fixtureword'], passphrase: '' })
  await pending
  expect(wrapper.vm.$data.recovery).toBeNull()
  wrapper.destroy()
})

test.each(['vws', 'electrumx'])('only explicitly revealed %s words can be copied', async backend => {
  const invoke = jest.fn().mockResolvedValue(undefined)
  const wrapper = mountReveal(jest.fn().mockResolvedValueOnce(null).mockResolvedValue({
    backend, words: ['first', 'second'], passphrase: 'separate'
  }), invoke)
  try {
    await wrapper.find('button').trigger('click')
    await (wrapper.vm as any).reveal('wrong')
    expect(wrapper.text()).not.toContain('Copy recovery phrase')
    await (wrapper.vm as any).copyPhrase()
    await (wrapper.vm as any).reveal('1234')
    expect(invoke).not.toHaveBeenCalled()
    const button = wrapper.findAll('button').wrappers.find(b => b.text() === 'Copy recovery phrase')
    await button!.trigger('click')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(invoke).toHaveBeenCalledWith('wallet-copy-recovery-phrase', 'first second')
    expect(wrapper.text()).toContain('Recovery words copied.')
    window.dispatchEvent(new Event('blur'))
    await (wrapper.vm as any).copyPhrase()
    expect(wrapper.text()).not.toContain('Copy recovery phrase')
    expect(invoke).toHaveBeenCalledTimes(1)
  } finally { wrapper.destroy() }
})
