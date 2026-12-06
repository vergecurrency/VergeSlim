import { mount, shallowMount, createLocalVue } from '@vue/test-utils'
import Buefy from 'buefy'
import WalletPreferences from '@/views/Wallet/Create/WalletPreferences.vue'
import WalletSetupView from '@/views/Wallet/Create/WalletSetupView.vue'
import { getDefaultElectrumServers } from '@/utils/electrumServers'

const localVue = createLocalVue()
localVue.use(Buefy)

const store = {
  getters: {
    currentElectrumServer: getDefaultElectrumServers()[0],
    currentVwsApi: 'https://example.com'
  },
  dispatch: jest.fn()
}
const i18n = { t: (key: string) => key }

test('explains why a wallet name blocks the next step and accepts a valid name', async () => {
  const wrapper = mount(WalletPreferences, {
    localVue,
    stubs: ['wallet-card'],
    propsData: { value: { name: 'XVG', color: 'retrowave', backend: 'electrumx' } },
    mocks: {
      $store: store,
      $i18n: i18n,
      $walletManager: { getWallets: () => [{ name: 'My Wallet' }] }
    }
  })
  const submit = wrapper.find('button[type="submit"]')
  expect((submit.element as HTMLButtonElement).disabled).toBe(true)
  expect(wrapper.text()).toContain('5 to 15 characters')

  await wrapper.setData({ name: 'My Wallet' })
  expect((submit.element as HTMLButtonElement).disabled).toBe(true)
  expect(wrapper.text()).toContain('A wallet with this name already exists')

  await wrapper.setData({ name: 'Verge Wallet' })
  expect((submit.element as HTMLButtonElement).disabled).toBe(false)
  await wrapper.find('form').trigger('submit')
  expect(wrapper.emitted('next')).toHaveLength(1)
  wrapper.destroy()
})

test('allows wallet creation to be retried after the server rejects it', async () => {
  const created = { identifier: 'new-wallet' }
  const addWallet = jest.fn()
    .mockRejectedValueOnce(new Error('excessive resource usage'))
    .mockResolvedValueOnce(created)
  const alert = jest.fn()
  const wrapper = shallowMount(WalletSetupView, {
    localVue,
    mocks: {
      $store: store,
      $i18n: i18n,
      $walletManager: { addWallet },
      $buefy: { dialog: { alert } }
    }
  })
  const vm = wrapper.vm as any
  await vm.createWallet()
  expect(vm.creatingWallet).toBe(false)
  expect(alert).toHaveBeenCalledTimes(1)

  await vm.createWallet()
  expect(vm.createdWallet).toEqual(created)
  expect(addWallet).toHaveBeenCalledTimes(2)
  wrapper.destroy()
})
