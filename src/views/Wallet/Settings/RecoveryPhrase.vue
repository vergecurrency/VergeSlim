<template>
  <div class="wallet-recovery">
    <b-button v-if="!opened" type="is-primary" @click="opened = true">Show recovery phrase</b-button>
    <template v-else>
      <p v-if="!recovery">Enter your app PIN to reveal this wallet's recovery phrase.</p>
      <pin-input v-if="!recovery && !busy" :key="attempt" @submit="reveal"/>
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="recovery">
        <p><strong>{{ recovery.backend === 'vws' ? 'Legacy VWS' : 'ElectrumX' }} &middot; {{ recovery.words.length }} words</strong></p>
        <ol class="recovery-words"><li v-for="(word, index) in recovery.words" :key="index">{{ word }}</li></ol>
        <template v-if="recovery.backend === 'vws' || recovery.passphrase">
          <strong>{{ recovery.backend === 'vws' ? 'Required VWS passphrase (13th word)' : 'BIP39 passphrase used at import' }}</strong>
          <p class="recovery-passphrase">{{ recovery.passphrase || 'Passphrase unavailable. The words alone cannot restore this VWS wallet.' }}</p>
        </template>
        <p>Only the recovery words are copied. Clipboard history or other apps may keep a copy.</p>
        <b-button icon-left="copy" @click="copyPhrase">Copy recovery phrase</b-button>
        <span role="status">{{ copyStatus }}</span>
      </template>
      <b-button @click="hide">{{ recovery ? 'Hide recovery phrase' : 'Cancel' }}</b-button>
    </template>
  </div>
</template>

<script>
import PinInput from '@/components/PinInput'

export default {
  name: 'RecoveryPhrase',
  components: { PinInput },
  props: { identifier: { type: String, required: true } },
  data () {
    return { opened: false, busy: false, recovery: null, error: '', copyStatus: '', attempt: 0 }
  },
  watch: {
    isAuthenticated (authenticated) { if (!authenticated) this.hide() },
    identifier () { this.hide() }
  },
  mounted () {
    window.addEventListener('blur', this.hide)
    document.addEventListener('visibilitychange', this.visibilityChanged)
  },
  beforeDestroy () {
    this.hide()
    window.removeEventListener('blur', this.hide)
    document.removeEventListener('visibilitychange', this.visibilityChanged)
  },
  deactivated () { this.hide() },
  methods: {
    visibilityChanged () { if (document.hidden) this.hide() },
    async copyPhrase () {
      if (!this.opened || !this.recovery) return
      const attempt = this.attempt
      try {
        await this.$electron.ipcRenderer.invoke('wallet-copy-recovery-phrase', this.recovery.words.join(' '))
        if (this.attempt === attempt) this.copyStatus = 'Recovery words copied.'
      } catch {
        if (this.attempt === attempt) this.copyStatus = 'Could not copy recovery words.'
      }
    },
    hide () {
      clearTimeout(this.hideTimer)
      this.attempt++
      this.opened = false
      this.busy = false
      this.recovery = null
      this.copyStatus = ''
      this.error = ''
    },
    async reveal (pin) {
      if (!this.opened || this.busy || this.recovery) return
      const attempt = ++this.attempt
      const identifier = this.identifier
      const active = () => this.opened && this.attempt === attempt && this.identifier === identifier
      this.busy = true
      this.error = ''
      try {
        const recovery = await this.$walletManager.getWalletRecovery(identifier, pin)
        if (!active()) return
        if (!recovery) {
          this.error = 'Incorrect PIN.'
          return
        }
        this.recovery = recovery
        this.hideTimer = setTimeout(this.hide, 60000)
      } catch {
        if (active()) this.error = 'Could not read recovery information for this wallet.'
      } finally {
        if (active()) this.busy = false
      }
    }
  }
}
</script>

<style scoped>
.recovery-words { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); padding-left: 2rem; list-style: decimal; margin: 1rem 0; gap: .25rem 1.5rem; }
.recovery-passphrase { white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 1rem; }
</style>
