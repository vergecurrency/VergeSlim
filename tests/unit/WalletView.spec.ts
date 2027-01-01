import { shallowMount, createLocalVue } from '@vue/test-utils'
import WalletView from '@/views/Wallet/WalletView.vue'
import VwsStatus from '@/components/labels/VwsStatus.vue'
import Buefy from 'buefy'
import VueRouter from 'vue-router'

const localVue = createLocalVue()
localVue.use(Buefy)
localVue.use(VueRouter)

test('should render correct contents', () => {
  const wallet = {
    name: 'Main Account',
    color: 'blue',
    connectionStatus: 'connected',
    info: {
      wallet: {
        coin: 'test'
      },
      balance: {
        totalAmount: 123000000,
        byAddress: []
      }
    },
    txProposals: []
  }

  const wrapper = shallowMount(WalletView, {
    stubs: { VwsStatus },
    localVue,
    propsData: {
      wallet
    },
    mocks: {
      $i18n: {
        t (key: string) {
          return key
        }
      }
    }
  })

  expect(wrapper.text()).toContain(wallet.name)
  expect(wrapper.text()).toContain('VWS API')
  expect(wrapper.text()).toContain('Connected')
  expect(wrapper.find('.wallet-vws-status-value').classes()).toContain('is-connected')
})

test('can reveal per-address balances', async () => {
  const wallet = {
    name: 'Main Account',
    color: 'blue',
    connectionStatus: 'connected',
    info: {
      wallet: {
        coin: 'test'
      },
      balance: {
        totalAmount: 123000000,
        byAddress: [
          {
            address: 'D8tF73Fd56BgsGGxe9ZQP4v3amU4cMxyMT',
            path: 'm/0/0',
            amount: 23000000
          }
        ]
      }
    },
    txProposals: []
  }

  const wrapper = shallowMount(WalletView, {
    localVue,
    propsData: {
      wallet
    },
    mocks: {
      $i18n: {
        t (key: string) {
          return key
        }
      },
      $electron: {
        remote: {
          app: {
            getLocale: () => 'en'
          }
        }
      }
    }
  })

  expect(wrapper.text()).not.toContain('D8tF73Fd56BgsGGxe9ZQP4v3amU4cMxyMT')

  await wrapper.setData({ showAddressBalances: true })

  expect(wrapper.text()).toContain('D8tF73Fd56BgsGGxe9ZQP4v3amU4cMxyMT')
  expect(wrapper.text()).toContain('xpub/0/0')
})

test('shows known ElectrumX transaction ids without invented payment amounts', async () => {
  const wallet = {
    name: 'History test', color: 'blue', txProposals: [], transactions: [],
    pendingHistoryIds: ['fixture-txid'],
    info: { wallet: { backend: 'electrumx', coin: 'test', electrumConnected: true, electrumSyncingHistory: true } }
  }
  const wrapper = shallowMount(WalletView, {
    localVue, propsData: { wallet }, mocks: { $i18n: { t: (key: string) => key } }
  })
  expect(wrapper.find('.wallet-history-preview').text()).toContain('fixture-txid')
  expect(wrapper.text()).toContain('Loading details')
  expect(wrapper.text()).not.toContain('wallet.noTransactions')
  await wrapper.setProps({ wallet: { ...wallet, info: { wallet: { ...wallet.info.wallet, electrumSyncingHistory: false } } } })
  expect(wrapper.text()).toContain('history incomplete')
  expect(wrapper.text()).toContain('Details unavailable')
})

test('renders disconnected vws api status', () => {
  const wallet = {
    name: 'Main Account',
    color: 'blue',
    connectionStatus: 'disconnected',
    info: {
      wallet: {
        coin: 'test'
      },
      balance: {
        totalAmount: 123000000,
        byAddress: []
      }
    },
    txProposals: []
  }

  const wrapper = shallowMount(WalletView, {
    stubs: { VwsStatus },
    localVue,
    propsData: {
      wallet
    },
    mocks: {
      $i18n: {
        t (key: string) {
          return key
        }
      }
    }
  })

  expect(wrapper.text()).toContain('VWS API')
  expect(wrapper.text()).toContain('Disconnected')
  expect(wrapper.find('.wallet-vws-status-value').classes()).toContain('is-disconnected')
})

test('keeps vws api status off electrumx wallets', () => {
  const wallet = {
    name: 'Main Account',
    color: 'blue',
    connectionStatus: 'connected',
    info: {
      wallet: {
        backend: 'electrumx',
        coin: 'test',
        electrumConnected: true,
        electrumServer: 'electrum.example:50002'
      },
      balance: {
        totalAmount: 123000000,
        byAddress: []
      }
    },
    txProposals: []
  }

  const wrapper = shallowMount(WalletView, {
    localVue,
    propsData: {
      wallet
    },
    mocks: {
      $i18n: {
        t (key: string) {
          return key
        }
      }
    }
  })

  expect(wrapper.text()).not.toContain('VWS API')
  expect(wrapper.text()).toContain('ElectrumX connected')
})
