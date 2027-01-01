<template>
  <div>
    <navigation-header :back="{ name: 'wallets', params: { walletIdentifier: wallet.identifier, wallet }}" :title="wallet.isTestnet ? 'Receive testnet XVG' : $i18n.t('receive.receive')"/>

    <div class="box is-paddingless">
      <b-tabs v-model="activeTab" :animated="false">
        <b-tab-item :label="$i18n.t('receive.newAddress')">
          <div class="px-1 py-1">
            <form-section :title="$i18n.t('receive.newAddress')" no-divider>
              <form-box
                :title="$i18n.t('receive.yourReceiveAddress')"
                :description="$i18n.t('receive.qrCodeDesc')"
                :is-narrow="false"
                grouped
              >
                <b-field v-if="wallet.isTestnet" label="Address format">
                  <b-radio-button v-model="format" name="testnet-receive-format" native-value="legacy" @input="getAddress">Legacy</b-radio-button>
                  <b-radio-button v-model="format" name="testnet-receive-format" native-value="pq" @input="getAddress">Post-quantum (PQ)</b-radio-button>
                </b-field>
                <b-field v-if="address">
                  <b-notification :closable="false">
                    <span class="receive-address">{{ address }}</span>
                  </b-notification>
                </b-field>
                <div v-else style="margin-bottom: 12px">
                  <b-skeleton animated height="64"></b-skeleton>
                </div>
                <div class="buttons" :style="{ justifyContent: 'flex-end' }">
                  <a class="button is-primary" @click="getNewAddress" v-html="$i18n.t('receive.newAddress')"/>
                  <button type="button" class="button is-primary" :disabled="!address" @click="copy" v-html="$i18n.t('receive.copy')"/>
                </div>
              </form-box>

              <form-box
                :title="$i18n.t('receive.qrCode')"
                :description="$i18n.t('receive.qrCodeDesc')"
                grouped
              >
                <div v-if="address" class="qr-box has-shadow-dark">
                  <qrcode-vue :value="address" size="150" level="H"/>
                </div>
                <div v-else>
                  <b-skeleton animated height="150" width="150"></b-skeleton>
                </div>
              </form-box>
            </form-section>
          </div>
        </b-tab-item>

        <b-tab-item :label="$i18n.t('receive.addresses')">
          <div class="px-1 py-1">
            <form-section :title="$i18n.t('receive.addresses')" no-divider>
              <form-box
                :title="$i18n.t('receive.scanAddressesForBalance')"
                :description="$i18n.t('receive.scanAddressesForBalanceDesc')"
                type="is-info"
              >
                <b-button
                  type="is-info"
                  :label="$i18n.t('receive.scanAddressesForBalance')"
                  @click="scan"
                />
              </form-box>
            </form-section>

            <form-section :title="$i18n.t('receive.addressesWithBalance')">
              <div class="box is-paddingless is-clipped">

                <b-table v-if="addressesWithBalance.length > 0" :data="addressesWithBalance" narrowed>
                  <b-table-column field="address" label="Address" v-slot="{ row }" header-class="is-narrow">
                    <code>{{ row.address }}</code>
                  </b-table-column>

                  <b-table-column field="path" label="Path" sortable v-slot="{ row }">
                    {{ displayPath(row.path) }}
                  </b-table-column>

                  <b-table-column field="amount" label="Amount" sortable v-slot="{ row }">
                    {{ formatAmountFromSatoshis(row.amount, displayLocale) }}
                  </b-table-column>

                  <b-table-column header-class="is-narrow" v-slot="{ row }">
                    <b-button size="is-small" icon-left="ellipsis-v" @click="copyAddress(row)"/>
                  </b-table-column>
                </b-table>

                <div v-else class="p-5">
                  <span v-html="$i18n.t('receive.noAddressesWithBalance')" />
                </div>

              </div>
            </form-section>

            <form-section :title="$i18n.t('receive.unusedAddresses')">
              <div class="box is-paddingless is-clipped">

                <b-table v-if="unusedAddresses.length > 0" :data="unusedAddresses" narrowed>
                  <b-table-column field="address" label="Address" v-slot="{ row }" header-class="is-narrow">
                    <code>{{ row.address }}</code>
                  </b-table-column>

                  <b-table-column field="path" label="Path" sortable v-slot="{ row }">
                    {{ displayPath(row.path) }}
                  </b-table-column>

                  <b-table-column
                    field="createdOn"
                    label="Created on"
                    sortable
                    v-slot="{ row }"
                    cell-class="has-text-right"
                    header-class="has-text-right"
                  >
                    {{ row.createdOn }}
                  </b-table-column>

                  <b-table-column header-class="is-narrow" v-slot="{ row }">
                    <b-button size="is-small" icon-left="ellipsis-v" @click="copyAddress(row)"/>
                  </b-table-column>
                </b-table>

                <div v-else class="p-5">
                  <span v-html="$i18n.t('receive.noUnusedAddresses')" />
                </div>

              </div>
            </form-section>

          </div>
        </b-tab-item>
      </b-tabs>

    </div>

  </div>
</template>

<script>
import NavigationHeader from '@/components/layout/NavigationHeader'
import AddressCopyModal from '@/views/Wallet/Receive/AddressCopyModal'
import FormSection from '@/components/layout/FormSection'
import FormBox from '@/components/layout/FormBox'
import QrcodeVue from 'qrcode.vue'
import Log from 'electron-log'
import moment from 'moment'

export default {
  name: 'receive-view',

  components: { FormBox, FormSection, NavigationHeader, QrcodeVue },

  data () {
    return {
      activeTab: 0,
      format: 'legacy',
      addressRequest: 0,
      address: null
    }
  },

  props: {
    wallet: {
      type: Object,
      required: true
    }
  },

  computed: {
    displayLocale () {
      return navigator.language
    },

    unusedAddresses () {
      return this.wallet.addresses.map(address => ({
        ...address,
        createdOn: moment(address.createdOn * 1000).locale(this.displayLocale).format('lll')
      }))
    },

    addressesWithBalance () {
      return this.wallet && this.wallet.info && this.wallet.info.balance
        ? this.wallet.info.balance.byAddress
        : []
    }
  },

  watch: {
    wallet () {
      this.format = 'legacy'
      this.getAddress()
    }
  },

  created () {
    this.getAddress()
  },

  methods: {
    displayPath (path) { return path.startsWith('pq:') ? path : path.replace('m/', 'xpub/') },

    scan () {
      this.wallet.scan().then(scanStarted => {
        this.$buefy.dialog.alert({
          message: this.$i18n.t('receive.addressScanRequested'),
          icon: 'info',
          hasIcon: true
        })

        Log.info('wallet address scan requested')
      }).catch(e => {
        this.$buefy.dialog.alert({
          message: e.message
        })

        Log.error('wallet address scan failed', e)
      })
    },

    getAddress () { return this.loadReceiveAddress(false) },
    getNewAddress () { return this.loadReceiveAddress(true) },

    async loadReceiveAddress (allocate) {
      const request = ++this.addressRequest
      this.address = null
      try {
        const method = allocate ? 'createAddress' : 'getAddress'
        const info = this.wallet.isTestnet ? await this.wallet[method](this.format === 'pq') : await this.wallet[method]()
        if (request === this.addressRequest) this.address = info.address
      } catch (error) {
        if (request === this.addressRequest) this.$buefy.dialog.alert({ message: error.message })
      }
    },

    copy () {
      if (!this.address) return
      this.$electron.clipboard.writeText(this.address)

      if (process.platform === 'linux') {
        this.$electron.clipboard.writeText(this.address, 'selection')
      }

      this.$buefy.toast.open({
        message: this.$i18n.t('receive.addressCopied'),
        type: 'is-success'
      })

      Log.info('copied wallet address')
    },

    async copyAddress (row) {
      if (!this.isAuthenticated && !await this.$authManager.showAuthenticationModal()) {
        return
      }

      const address = { ...row }
      if (this.wallet.isTestnet && row.path.startsWith('pq:')) {
        const info = this.wallet.addresses.find(entry => entry.address === row.address)
        address.publicKey = info && info.publicKeys[0]
      } else {
        const key = this.wallet.isTestnet
          ? this.wallet.getAddressPrivateKey(row.path)
          : (await this.$walletManager.getDerivedXPrivKey(this.wallet)).derive(row.path).privateKey
        address.publicKey = key.publicKey.toString()
        address.privateKey = key.toWIF()
      }

      this.$buefy.modal.open({
        component: AddressCopyModal,
        parent: this,
        hasModalCard: true,
        canCancel: ['escape', 'outside'],
        props: {
          address
        }
      })
    }
  }
}
</script>

<style scoped>
  .receive-address { overflow-wrap: anywhere; }
  .qr-box {
    width: 150px;
    height: 150px;
    overflow: hidden;
    border-radius: 5px;
  }
</style>
