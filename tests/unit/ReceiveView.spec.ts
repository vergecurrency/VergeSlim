import { shallowMount, createLocalVue } from '@vue/test-utils'
import ReceiveView from '@/views/Wallet/Receive/ReceiveView.vue'
import Buefy from 'buefy'
import VueRouter from 'vue-router'

const localVue = createLocalVue()
localVue.use(Buefy)
localVue.use(VueRouter)

test('should render correct contents', async () => {
  const address = 'DF7R7M5semP472WSvK6WPZkDM1h9ixTL6F'
  const wallet = {
    name: 'Main Account',
    amount: 123,
    color: 'blue',
    getAddress: () => {
      return new Promise(resolve => {
        resolve({ address })
      })
    },
    addresses: [
      {
        address: '1234',
        path: 'm/1/2/3',
        createdOn: 1234567890123
      }
    ],
    info: {
      balance: {
        byAddress: [
          {
            address: '1234',
            path: 'm/1/2/3',
            amount: 1234567890
          }
        ]
      }
    }
  }

  const wrapper = shallowMount(ReceiveView, {
    localVue,
    propsData: {
      wallet
    },
    mocks: {
      $i18n: {
        t: (key: string) => key
      },
      $electron: {
        remote: {
          app: {
            getLocale () {
              return 'en'
            }
          }
        }
      }
    }
  })

  await wrapper.vm.$nextTick()
  expect(wrapper.vm.$data.address).toBe(address)
  expect(wrapper.text()).toContain(address)
  expect(wrapper.findAllComponents({ name: 'BRadioButton' }).length).toBe(0)
})

test('selecting PQ on Receive ignores a late legacy address response', async () => {
  let finishLegacy!: (info: { address: string }) => void
  const wallet = {
    isTestnet: true,
    addresses: [],
    getAddress: jest.fn((pq: boolean) => pq ? Promise.resolve({ address: 'pq-address' }) : new Promise(resolve => { finishLegacy = resolve })),
    createAddress: jest.fn().mockResolvedValue({ address: 'next-pq-address' })
  }
  const wrapper = shallowMount(ReceiveView, {
    localVue, propsData: { wallet }, mocks: { $i18n: { t: (key: string) => key } }
  })
  wrapper.findAllComponents({ name: 'BRadioButton' }).at(1).vm.$emit('input', 'pq')
  await wrapper.vm.$nextTick()
  expect(wallet.getAddress).toHaveBeenLastCalledWith(true)
  finishLegacy({ address: 'stale-legacy-address' })
  await wrapper.vm.$nextTick()
  expect(wrapper.vm.$data.address).toBe('pq-address')
  await (wrapper.vm as any).getNewAddress()
  expect(wallet.createAddress).toHaveBeenCalledWith(true)
  expect(wrapper.vm.$data.address).toBe('next-pq-address')
})
