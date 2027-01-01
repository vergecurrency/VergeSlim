<template>
  <content-view>
    <navigation-header slot="header" :title="$i18n.t('welcome.goToGithub')" :back="{ name: 'welcome' }">
      <button slot="right" class="button" type="button" :disabled="loading || failed || moving"
        :title="windowAction" :aria-label="windowAction" @click="moveSwap">
        <b-icon :icon="detached ? 'compress-alt' : 'external-link-alt'" size="is-small"/>
      </button>
    </navigation-header>
    <template slot="content-box">
      <section ref="host" class="swap-host">
        <p v-if="status" role="status">{{ status }}</p>
        <p v-else-if="detached" role="status">Swap is open in a separate window.</p>
        <button v-if="failed" class="button is-info mt-3" @click="openSwap">
          Retry
        </button>
      </section>
    </template>
  </content-view>
</template>

<script>
import ContentView from '@/components/layout/ContentView'
import NavigationHeader from '@/components/layout/NavigationHeader'
import { ipcRenderer } from 'electron'
import { eventConstants } from '@/utils/constants'

export default {
  name: 'TradeView',
  components: { ContentView, NavigationHeader },
  data: () => ({ loading: false, failed: false, status: '', detached: false, moving: false }),
  computed: {
    windowAction () { return this.detached ? 'Dock swap in Trade' : 'Pop out swap' }
  },
  mounted () {
    ipcRenderer.on(eventConstants.swapDetached, this.updateDetached)
    this.resizeObserver = new ResizeObserver(this.schedulePosition)
    this.resizeObserver.observe(this.$refs.host)
    this.overlayObserver = new MutationObserver(this.schedulePosition)
    this.overlayObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'open'] })
    window.addEventListener('resize', this.schedulePosition)
    document.addEventListener('scroll', this.schedulePosition, true)
    this.openSwap()
  },
  beforeDestroy () {
    ipcRenderer.removeListener(eventConstants.swapDetached, this.updateDetached)
    this.resizeObserver.disconnect()
    this.overlayObserver.disconnect()
    window.removeEventListener('resize', this.schedulePosition)
    document.removeEventListener('scroll', this.schedulePosition, true)
    cancelAnimationFrame(this.frame)
    ipcRenderer.send(eventConstants.closeSwap)
  },
  methods: {
    updateDetached (_event, value) { this.detached = value },
    async moveSwap () {
      this.moving = true
      try {
        this.detached = await ipcRenderer.invoke(eventConstants.setSwapDetached, !this.detached)
        this.status = ''
      } catch {
        this.status = 'Could not move the swap. Please try again.'
      } finally {
        this.moving = false
      }
    },
    bounds () {
      const hidden = { x: 0, y: 0, width: 0, height: 0 }
      const overlay = document.querySelectorAll('.modal.is-active, .dialog, .dropdown.is-active .dropdown-menu, [aria-modal="true"]')
      if (Array.from(overlay).some(el => el.getClientRects().length)) return hidden
      const rect = this.$refs.host.getBoundingClientRect()
      const clip = this.$refs.host.closest('.app-content-box').getBoundingClientRect()
      const x = Math.max(rect.left, clip.left, 0)
      const y = Math.max(rect.top, clip.top, 0)
      return {
        x,
        y,
        width: Math.max(0, Math.min(rect.right, clip.right, window.innerWidth) - x),
        height: Math.max(0, Math.min(rect.bottom, clip.bottom, window.innerHeight) - y)
      }
    },
    schedulePosition () {
      if (this.frame) return
      this.frame = requestAnimationFrame(() => {
        this.frame = null
        ipcRenderer.send(eventConstants.positionSwap, this.bounds())
      })
    },
    async openSwap () {
      if (this.loading) return
      this.loading = true
      this.failed = false
      const route = this.$store.getters.isTorEnabled ? 'over Tor' : 'directly'
      this.status = `Opening StealthEX ${route}...`
      try {
        this.failed = !await ipcRenderer.invoke(eventConstants.openSwap, this.bounds())
      } catch {
        this.failed = true
      } finally {
        this.loading = false
        this.status = this.failed ? `Could not load StealthEX ${route}.` : ''
      }
    }
  }
}
</script>

<style scoped>
.swap-host {
  width: 100%;
  height: max(320px, calc(100vh - 210px));
}
</style>
