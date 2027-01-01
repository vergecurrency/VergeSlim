<template>
  <div>
    <navigation-header :title="$i18n.t('settings.settings')" />
    <div class="box">

      <form-section :title="$i18n.t('settings.settings')" no-divider>
        <form-box
          :title="$i18n.t('settings.language')"
          description="Language, Taal, Idioma, Sprache, Langue, Língua, linguaggio, язык, 語言, 언어, لغة"
          :is-narrow="false"
        >
          <b-select v-model="language" expanded icon="globe">
            <option v-for="(langName, lang) in langs" :key="`Lang${lang}`" :value="lang">
              {{ langName }}
            </option>
          </b-select>
        </form-box>

        <form-box
          :title="$i18n.t('settings.currency')"
          :description="$i18n.t('settings.currencyDetails')"
          :is-narrow="false"
        >
          <b-select v-model="currency" expanded icon="money-bill">
            <option v-for="(currencyName, currency) in currencies" :key="`Currency${currency}`" :value="currency">
              {{ currency }} - {{ currencyName }}
            </option>
          </b-select>
        </form-box>
      </form-section>

      <form-section :title="$i18n.t('settings.security')">
        <form-box
          :title="$i18n.t('settings.pin')"
          :description="$i18n.t('settings.pinDetails')"
          type="is-warning"
        >
          <b-button v-html="$i18n.t('settings.changePin')" type="is-light" @click="changePin"/>
        </form-box>
      </form-section>

      <form-section :title="$i18n.t('settings.connection')">
        <form-box
          :title="$i18n.t('settings.walletService')"
          :description="$i18n.t('settings.walletServiceDetails')"
          :is-narrow="false"
          type="is-info"
        >
          <router-link
            class="button is-primary is-cta"
            :to="{ name: 'settings.wallet-service' }"
            v-html="$i18n.t('settings.manageWalletService')"
          />
        </form-box>

        <form-box
          title="ElectrumX"
          description="Manage the ElectrumX servers used for mobile-compatible restore wallets."
          :is-narrow="false"
          type="is-info"
        >
          <router-link
            class="button is-primary is-cta"
            :to="{ name: 'settings.electrumx' }"
          >
            Manage ElectrumX servers
          </router-link>
        </form-box>
      </form-section>

      <form-section title="Verge testnet">
        <form-box
          title="Testnet wallet"
          description="Use an existing 18-word ElectrumX wallet to create a separate wallet for testnet XVG."
          :is-narrow="false"
        >
          <div v-if="testnetSources.length" class="buttons">
            <b-select v-model="testnetSource" placeholder="Choose an ElectrumX wallet" icon="wallet">
              <option v-for="wallet in testnetSources" :key="wallet.identifier" :value="wallet.identifier">
                {{ wallet.name }}
              </option>
            </b-select>
            <b-button
              type="is-primary"
              icon-left="plus"
              :disabled="!testnetSource || creatingTestnet"
              :loading="creatingTestnet"
              @click="createTestnetWallet"
            >
              Create testnet wallet
            </b-button>
          </div>
          <p v-else class="has-text-grey">No eligible ElectrumX wallets.</p>
        </form-box>
      </form-section>

    </div>

    <version-block/>
  </div>
</template>

<script>
import { mapActions, mapGetters } from 'vuex'
import { localeNames } from '@/locale/locales'
import currencies from '@/utils/currencies'
import NavigationHeader from '@/components/layout/NavigationHeader'
import FormBox from '@/components/layout/FormBox'
import FormSection from '@/components/layout/FormSection'
import ChangePinModal from '@/views/Settings/ChangePinModal'
import VersionBlock from '@/components/VersionBlock'

export default {
  name: 'settings-view',

  components: { FormBox, VersionBlock, FormSection, NavigationHeader },

  data () {
    return {
      langs: localeNames,
      currencies: currencies,
      testnetSource: null,
      creatingTestnet: false
    }
  },

  computed: {
    testnetSources () {
      return this.$walletManager.getTestnetWalletSources()
    },
    language: {
      get () {
        return this.currentLanguageCode()
      },
      set (value) {
        this.updateLanguage(value)
        this.$i18n.locale = value
      }
    },
    currency: {
      get () {
        return this.currentCurrencyCode()
      },
      set (value) {
        this.updateCurrency(value)
        this.$root.loadData()
      }
    }
  },

  methods: {
    ...mapGetters(['currentCurrencyCode', 'currentLanguageCode']),
    ...mapActions(['addWalletIdentifier', 'updateCurrency', 'updateLanguage']),

    async createTestnetWallet () {
      if (!this.testnetSource || this.creatingTestnet) return
      this.creatingTestnet = true
      try {
        if (!this.isAuthenticated && !await this.$authManager.showAuthenticationModal()) return
        const wallet = await this.$walletManager.createTestnetWallet(this.testnetSource)
        await this.addWalletIdentifier(wallet.identifier)
        await this.$router.push({ name: 'wallets', params: { walletIdentifier: wallet.identifier, wallet } })
      } catch (error) {
        this.$buefy.toast.open({ message: error.message || String(error), type: 'is-danger' })
      } finally {
        this.creatingTestnet = false
      }
    },

    changePin () {
      this.$buefy.modal.open({
        component: ChangePinModal,
        parent: this,
        canCancel: ['escape', 'outside'],
        hasModalCard: true,
        trapFocus: true
      })
    }
  }
}
</script>
