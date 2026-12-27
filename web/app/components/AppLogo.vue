<script setup lang="ts">
withDefaults(defineProps<{ size?: number; wordmark?: boolean }>(), { size: 26, wordmark: true })
</script>

<template>
  <NuxtLink to="/" class="logo" aria-label="OpenSolitaire home">
    <svg :width="size" :height="size" viewBox="0 0 26 26" aria-hidden="true">
      <rect x="3" y="5" width="13" height="18" rx="2.5" fill="none" stroke="#b8c7bf" stroke-width="1.6" transform="rotate(-12 9 14)" />
      <rect x="9" y="3" width="13" height="18" rx="2.5" fill="#ff8a65" />
    </svg>
    <span v-if="wordmark">OpenSolitaire</span>
  </NuxtLink>
</template>

<style scoped>
.logo {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--text);
  text-decoration: none;
  font: 700 17px/1 var(--font-head);
  letter-spacing: -0.01em;
}
</style>
