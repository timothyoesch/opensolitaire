<script setup lang="ts">
import type { Settings } from '~/lib/klondike/rules'

const props = defineProps<{
  seed: number
  settings: Settings
  players: PlayerRecord[] // in ranking order, without the viewer
  colorOf: (p: PlayerRecord) => string
  statusOf: (p: PlayerRecord) => string
}>()

// Everyone is shown by default (players who join later too); chips hide or show a board.
const hidden = ref<Set<string>>(new Set())
const visible = computed(() => props.players.filter((p) => !hidden.value.has(p.id)))

function toggle(id: string) {
  const next = new Set(hidden.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  hidden.value = next
}
</script>

<template>
  <div class="spect">
    <div class="pick" role="group" aria-label="Players to watch">
      <button
        v-for="p in players"
        :key="p.id"
        class="pchip"
        :class="{ on: !hidden.has(p.id) }"
        :aria-pressed="!hidden.has(p.id)"
        @click="toggle(p.id)"
      >
        <PlayerAvatar :name="p.name" :color="colorOf(p)" :size="22" />
        <span class="pname">{{ p.name }}</span>
        <span class="st">{{ statusOf(p) }}</span>
      </button>
    </div>

    <div v-if="!players.length" class="empty muted">Nobody else is playing yet.</div>
    <div v-else-if="!visible.length" class="empty muted">Pick someone above to watch their board.</div>
    <div v-else class="grid" :class="{ single: visible.length === 1 }">
      <section v-for="p in visible" :key="p.id" class="tile" :aria-label="`${p.name}'s board`">
        <header>
          <PlayerAvatar :name="p.name" :color="colorOf(p)" :size="24" />
          <span class="pname">{{ p.name }}</span>
          <span class="bar"><span :style="{ width: (p.foundation / 52) * 100 + '%', background: colorOf(p) }" /></span>
          <span class="st">{{ statusOf(p) }}</span>
        </header>
        <div class="tb">
          <GameBoard :seed="seed" :settings="settings" storage-key="" spectate :view="p.board" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.spect {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pick {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 0 10px 2px;
  scrollbar-width: none;
}
.pchip {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 12px 0 6px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--text);
  font-weight: 500;
  opacity: 0.6;
}
.pchip.on {
  opacity: 1;
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.st {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px;
}
.grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  grid-auto-rows: minmax(400px, 1fr);
  gap: 10px;
  padding: 0 10px 10px;
}
.grid.single {
  grid-auto-rows: 1fr;
}
.tile {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-radius: 16px;
  background: rgba(0, 0, 0, 0.18);
  border: 1px solid var(--line);
  overflow: hidden;
}
.tile header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  font-size: 14px;
}
.pname {
  font-weight: 600;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bar {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  transition: width 0.4s ease;
}
.tb {
  flex: 1;
  min-height: 0;
}
</style>
