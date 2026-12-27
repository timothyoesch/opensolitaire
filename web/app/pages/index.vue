<script setup lang="ts">
import { findSolvableSeed } from '~/lib/klondike/findSeed'

const name = ref(savedName())
const draw = ref<1 | 3>(1)
const redeals = ref(-1)
const busy = ref(false)
const error = ref('')

async function create() {
  if (!name.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  saveName(name.value.trim())
  try {
    const settings = { draw: draw.value, maxRedeals: redeals.value }
    const seed = await findSolvableSeed(settings)
    const game = await createGame(seed, draw.value, redeals.value, name.value.trim())
    await navigateTo(`/g/${game.id}`)
  } catch (e) {
    error.value = (e as Error).message
    busy.value = false
  }
}
</script>

<template>
  <main class="panel">
    <AppLogo />

    <div class="hero">
      <div class="fan" aria-hidden="true">
        <span class="mini back" />
        <span class="mini">A<small>♠&#xFE0E;</small></span>
        <span class="mini red">K<small>♥&#xFE0E;</small></span>
      </div>
      <h1>Race your friends through the same deal</h1>
      <p class="muted">Everyone gets an identical, winnable game of solitaire. First to clear the board wins.</p>
    </div>

    <label class="field">
      <span>Your name</span>
      <input v-model="name" maxlength="24" placeholder="e.g. Alex" autocomplete="nickname" @keyup.enter="create" />
    </label>

    <div class="field">
      <span id="draw-label">Draw</span>
      <div class="seg" role="group" aria-labelledby="draw-label">
        <button :class="{ on: draw === 1 }" :aria-pressed="draw === 1" @click="draw = 1">1 card</button>
        <button :class="{ on: draw === 3 }" :aria-pressed="draw === 3" @click="draw = 3">3 cards</button>
      </div>
    </div>

    <div class="field">
      <span id="pass-label">Passes through the deck</span>
      <div class="seg" role="group" aria-labelledby="pass-label">
        <button :class="{ on: redeals === -1 }" :aria-pressed="redeals === -1" @click="redeals = -1">Unlimited</button>
        <button :class="{ on: redeals === 2 }" :aria-pressed="redeals === 2" @click="redeals = 2">3</button>
        <button :class="{ on: redeals === 0 }" :aria-pressed="redeals === 0" @click="redeals = 0">1</button>
      </div>
    </div>

    <div class="bottom">
      <button class="big" :disabled="busy || !name.trim()" @click="create">
        {{ busy ? 'Shuffling a winnable deal…' : 'Create game' }}
      </button>
      <p v-if="error" class="error">{{ error }}</p>
      <footer class="credit">Open source · every deal checked by a solver</footer>
    </div>
  </main>
</template>

<style scoped>
.hero {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 8px;
}
.hero h1 {
  font-size: clamp(30px, 8vw, 38px);
  font-weight: 700;
}
.hero p {
  margin: 0;
  font-size: 16px;
}
.fan {
  position: relative;
  height: 74px;
  margin-bottom: 6px;
}
.mini {
  position: absolute;
  top: 6px;
  width: 46px;
  height: 64px;
  border-radius: 7px;
  background: var(--card);
  color: var(--card-black);
  font: 700 17px/1 var(--font-head);
  padding: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  animation: fan 0.7s cubic-bezier(0.2, 0.8, 0.3, 1) both;
}
.mini small {
  font-size: 13px;
}
.mini.red {
  color: var(--card-red);
}
.mini.back {
  left: 0;
  transform: rotate(-10deg);
  border: 3px solid var(--card);
  background: repeating-radial-gradient(circle at 50% 50%, #ff8a65 0 3px, #e9714d 3px 6px);
}
.mini:nth-child(2) {
  left: 30px;
  transform: rotate(0deg);
  animation-delay: 0.08s;
}
.mini:nth-child(3) {
  left: 60px;
  transform: rotate(10deg);
  animation-delay: 0.16s;
}
@keyframes fan {
  from {
    transform: translateX(-30px) rotate(-10deg);
    opacity: 0;
  }
}
</style>
