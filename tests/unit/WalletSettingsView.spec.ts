import { shallowMount } from '@vue/test-utils'
import RecoveryPhrase from '@/views/Wallet/Settings/RecoveryPhrase.vue'

function mountReveal (getWalletRecovery: jest.Mock) {
  return shallowMount(RecoveryPhrase, {
    propsData: { identifier: 'chosen' },
    stubs: { 'b-button': { template: '<button @click="$emit(\'click\')"><slot/></button>' } },
    mocks: { $walletManager: { getWalletRecovery } }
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
