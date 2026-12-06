<template>
  <content-view
    :title="$i18n.t(restore ? 'createWallet.restoreExistingWallet' : 'createWallet.createNewWallet')"
    :back="{ name: 'wallets.create' }"
  >

    <template slot="section">
      <b-steps
        v-model="activeStep"
        size="is-small"
        :animated="false"
        :has-navigation="false"
      >

        <br/>

        <b-step-item :label="$i18n.t('createWallet.preferences')" :clickable="false">
          <wallet-preferences v-model="wallet" @next="next" :restore="restore"/>
        </b-step-item>

        <b-step-item :label="$i18n.t('createWallet.paperKey')" :clickable="false">
          <paper-key v-model="wallet" @next="next" :restore="restore"/>
        </b-step-item>

        <b-step-item v-if="!skipLegacyPassphraseStep" :label="$i18n.t('createWallet.passPhrase')" :clickable="false">
          <pass-phrase v-model="wallet" @next="next"/>
        </b-step-item>

        <b-step-item :label="$i18n.t('createWallet.createWallet')" :clickable="false">
          <create
            :wallet="createdWallet || wallet"
            :restore="restore"
            :done="createdWallet !== null"
            :creating="creatingWallet"
            @create-wallet="createWallet"
            @next="walletCreated"
            @update-wallet="wallet = $event"
          />
        </b-step-item>

      </b-steps>
    </template>

  </content-view>
</template>

<script>
import ContentView from '@/components/layout/ContentView'
import WalletPreferences from '@/views/Wallet/Create/WalletPreferences'
import PaperKey from '@/views/Wallet/Create/PaperKey'
import PassPhrase from '@/views/Wallet/Create/PassPhrase'
import Create from '@/views/Wallet/Create/Create'
import { mapGetters } from 'vuex'
import { getDefaultVwsApiUrl, resolveVwsApiUrl } from '@/utils/vwsApi'
import { serializeElectrumServer } from '@/utils/electrumServers'

export default {
  name: 'WalletSetupView',
  components: { Create, PassPhrase, PaperKey, WalletPreferences, ContentView },
  data () {
    return {
      activeStep: 0,
      creatingWallet: false,
      wallet: {
        name: '',
        color: 'retrowave',
        backend: 'electrumx',
        coin: 'xvg',
        network: 'livenet',
        paperkey: '',
        passphrase: '',
        mnemonicPassphrase: '',
        singleAddress: true,
        vwsApi: getDefaultVwsApiUrl(),
        electrumServer: '',
        info: {
          balance: {
            totalAmount: 12300000000
          }
        }
      },
      createdWallet: null
    }
  },
  props: {
    restore: {
      type: Boolean,
      default: false
    }
  },
  computed: {
    ...mapGetters(['currentElectrumServer', 'currentVwsApi']),
    skipLegacyPassphraseStep () {
      return this.wallet.backend === 'electrumx'
    }
  },
  created () {
    this.wallet.vwsApi = resolveVwsApiUrl(this.currentVwsApi)
    this.wallet.electrumServer = serializeElectrumServer(this.currentElectrumServer)
  },
  methods: {
    next () {
      if (this.skipLegacyPassphraseStep && this.activeStep === 1) {
        this.wallet.passphrase = ''
        this.activeStep += 2
        return
      }

      this.activeStep++
    },

    createWallet () {
      if (this.creatingWallet || this.createdWallet) return

      this.creatingWallet = true
      return this.$walletManager.addWallet(this.wallet).then(wallet => {
        this.$store.dispatch('addWalletIdentifier', wallet.identifier)

        this.createdWallet = wallet
      }).catch(error => {
        if (this.$authManager && this.$authManager.showKeychainAccessError && error && error.isKeytarAccessError) {
          this.$authManager.showKeychainAccessError(error, 'Could Not Save Wallet')

          return
        }

        this.$buefy.dialog.alert({
          message: error.toString()
        })
      }).finally(() => {
        this.creatingWallet = false
      })
    },

    walletCreated (event) {
      this.$router.push({ name: event.route, params: { walletIdentifier: this.wallet.identifier, wallet: this.createdWallet } })
    }
  }
}
</script>
