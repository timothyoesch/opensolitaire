<script setup lang="ts">
const props = defineProps<{ name: string; color: string; size?: number }>()
const initial = computed(() => (props.name.trim()[0] ?? '?').toUpperCase())
</script>

<template>
  <span
    class="avatar"
    aria-hidden="true"
    :style="{ background: color, width: (size ?? 32) + 'px', height: (size ?? 32) + 'px', fontSize: (size ?? 32) * 0.45 + 'px' }"
    >{{ initial }}</span
  >
</template>

<style scoped>
.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #14201b;
  font-family: var(--font-head);
  font-weight: 700;
  line-height: 1;
  flex-shrink: 0;
}
</style>
