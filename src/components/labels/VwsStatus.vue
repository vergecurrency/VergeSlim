<template>
  <div class="wallet-vws-status">
    <span class="wallet-vws-status-label">VWS API</span>
    <span :class="['wallet-vws-status-value', 'is-' + status]">{{ label }}</span>
  </div>
</template>

<script>
export default {
  name: 'VwsStatus',
  props: {
    status: { type: String, default: 'connecting' }
  },
  computed: {
    label () {
      return { connected: 'Connected', disconnected: 'Disconnected' }[this.status] || 'Connecting'
    }
  }
}
</script>

<style scoped>
.wallet-vws-status {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin-top: 0.65rem;
  flex-wrap: wrap;
  font-size: 0.92rem;
}

.wallet-vws-status-label {
  color: var(--rv-text-soft);
  font-weight: 600;
}

.wallet-vws-status-value {
  font-weight: 700;
}

.wallet-vws-status-value.is-connected {
  color: #24dc8f;
  text-shadow: 0 0 12px rgba(36, 220, 143, 0.2);
}

.wallet-vws-status-value.is-disconnected {
  color: #ff5ba4;
  text-shadow: 0 0 12px rgba(255, 91, 164, 0.2);
}

.wallet-vws-status-value.is-connecting {
  color: #fff;
  background: linear-gradient(90deg, #53f3ff 0%, #ff2f92 42%, #ffd166 72%, #53f3ff 100%);
  background-size: 240% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: wallet-vws-status-gradient 1.6s linear infinite;
}

@keyframes wallet-vws-status-gradient {
  0% {
    background-position: 0% 50%;
  }

  100% {
    background-position: 240% 50%;
  }
}
</style>
