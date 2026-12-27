<script setup lang="ts">
import type { RecordSubscription } from 'pocketbase'
import { findSolvableSeed } from '~/lib/klondike/findSeed'
import type { State } from '~/lib/klondike/rules'

const route = useRoute()
// PocketBase ids are 15 lowercase alphanumerics. Some share targets append the share text
// to the link ("…/g/abc123 Race me…"), so keep only the id part.
const rawId = String(route.params.id)
const id = rawId.match(/^[a-z0-9]{15}/)?.[0] ?? rawId
if (id !== rawId) history.replaceState(history.state, '', `/g/${id}`)
const pb = usePb()

const game = ref<GameRecord | null>(null)
const players = ref<PlayerRecord[]>([])
const meId = ref<string | null>(myPlayerId(id))
const name = ref(savedName())
const loadError = ref('')
const busy = ref(false)
const showResults = ref(false)
const copied = ref(false)
const now = ref(Date.now())
const host = isHost(id)
// spectating: people who chose "Just watch", and players who are done and asked to watch
const watcher = ref(localStorage.getItem(`spectator:${id}`) === '1')
const watching = ref(false)

const parseDate = (s: string) => (s ? Date.parse(s.replace(' ', 'T')) : NaN)

const me = computed(() => players.value.find((p) => p.id === meId.value))
const startedAt = computed(() => parseDate(game.value?.started_at ?? ''))
const phase = computed(() => {
  if (!game.value) return 'loading'
  if (game.value.status === 'lobby') return 'lobby'
  return now.value < startedAt.value ? 'countdown' : 'playing'
})
const countdown = computed(() => Math.ceil((startedAt.value - now.value) / 1000))
const myDone = computed(() => !!me.value && (!!me.value.finished_at || me.value.gave_up))
// Fairness: everyone has the same deal, so a board reveals what's under your own cards.
// Only spectators and players who are done may watch.
const spectating = computed(() => (!me.value && watcher.value) || (myDone.value && watching.value))
const others = computed(() => ranked.value.filter((p) => p.id !== meId.value))
const settings = computed(() => ({ draw: game.value!.draw, maxRedeals: game.value!.max_redeals }))

function finishMs(p: PlayerRecord) {
  return parseDate(p.finished_at) - startedAt.value
}
function fmt(ms: number) {
  if (!isFinite(ms) || ms < 0) ms = 0
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const myTime = computed(() => {
  if (phase.value !== 'playing') return 0
  if (me.value?.finished_at) return finishMs(me.value)
  return now.value - startedAt.value
})

const ranked = computed(() =>
  [...players.value].sort((a, b) => {
    const fa = a.finished_at ? finishMs(a) : Infinity
    const fb = b.finished_at ? finishMs(b) : Infinity
    if (fa !== fb) return fa - fb
    if (a.gave_up !== b.gave_up) return a.gave_up ? 1 : -1
    return b.foundation - a.foundation
  }),
)

const colorOf = (p: PlayerRecord) => avatarColor(Math.max(0, players.value.findIndex((x) => x.id === p.id)))
const placeOf = (p: PlayerRecord) => ranked.value.filter((x) => x.finished_at).findIndex((x) => x.id === p.id) + 1

// ---------- toasts: joins, finishes, give-ups of the others ----------
interface Toast {
  id: number
  player: PlayerRecord
  text: string
}
const toasts = ref<Toast[]>([])
let toastId = 0
function toast(player: PlayerRecord, text: string) {
  const t = { id: ++toastId, player, text }
  toasts.value = [...toasts.value, t].slice(-3)
  setTimeout(() => (toasts.value = toasts.value.filter((x) => x.id !== t.id)), 3500)
}
function announce(before: PlayerRecord | undefined, after: PlayerRecord) {
  if (after.id === meId.value || phase.value === 'loading') return
  if (!before) {
    if (phase.value !== 'lobby') toast(after, 'joined the race')
    return
  }
  if (!before.finished_at && after.finished_at) {
    const place = ranked.value.filter((x) => x.finished_at).length + 1
    toast(after, `finished ${ordinal(place)} in ${fmt(finishMs(after))}`)
  } else if (!before.gave_up && after.gave_up) toast(after, 'gave up')
}

function upsert(rec: PlayerRecord) {
  const i = players.value.findIndex((p) => p.id === rec.id)
  if (i >= 0) players.value[i] = rec
  else players.value.push(rec)
}

const unsubs: Array<() => Promise<void>> = []
let timer: ReturnType<typeof setInterval> | undefined

onMounted(async () => {
  timer = setInterval(() => (now.value = Date.now()), 250)
  try {
    game.value = await pb.collection('games').getOne<GameRecord>(id)
    const filter = pb.filter('game = {:id}', { id })
    players.value = await pb.collection('players').getFullList<PlayerRecord>({ filter, sort: 'created' })
    unsubs.push(
      await pb.collection('games').subscribe<GameRecord>(id, (e) => (game.value = e.record)),
      await pb.collection('players').subscribe<PlayerRecord>(
        '*',
        (e: RecordSubscription<PlayerRecord>) => {
          if (e.action === 'delete') players.value = players.value.filter((p) => p.id !== e.record.id)
          else {
            announce(players.value.find((p) => p.id === e.record.id), e.record)
            upsert(e.record)
          }
        },
        { filter },
      ),
    )
    if (meId.value && !players.value.some((p) => p.id === meId.value)) meId.value = null
    if (myDone.value) showResults.value = true
  } catch (e) {
    loadError.value = 'Game not found.'
  }
})
onBeforeUnmount(() => {
  clearInterval(timer)
  if (boardTimer) {
    clearTimeout(boardTimer)
    flushBoard()
  }
  unsubs.forEach((u) => u().catch(() => {}))
})

async function join() {
  const n = name.value.trim()
  if (!n) return
  saveName(n)
  busy.value = true
  try {
    const p = await pb.collection('players').create<PlayerRecord>({ game: id, name: n, foundation: 0 })
    upsert(p)
    setMyPlayerId(id, p.id)
    meId.value = p.id
  } finally {
    busy.value = false
  }
}

async function start() {
  await pb.collection('games').update(id, {
    status: 'playing',
    started_at: new Date(Date.now() + 3500).toISOString(),
  })
}

const inviteUrl = `${window.location.origin}/g/${id}`
const inviteInput = ref<HTMLInputElement>()

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteUrl)
  } catch {
    // clipboard API needs HTTPS; fall back to selecting the field and the legacy copy command
    inviteInput.value?.select()
    document.execCommand('copy')
  }
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}

// My record's updates go out one at a time: PocketBase saves whole records, so two updates
// in flight at once can overwrite each other (a late progress update erased finished_at).
let updates: Promise<unknown> = Promise.resolve()
function updateMe(data: Partial<PlayerRecord>) {
  const id = meId.value
  if (!id) return Promise.resolve()
  const run = updates.then(async () => upsert(await pb.collection('players').update<PlayerRecord>(id, data)))
  updates = run.catch(() => {})
  return run
}

// my board, shared (throttled) so others can watch it
let pendingBoard: State | null = null
let boardTimer: ReturnType<typeof setTimeout> | undefined
function onBoard(state: State) {
  pendingBoard = state
  boardTimer ??= setTimeout(flushBoard, 300)
}
function flushBoard() {
  boardTimer = undefined
  if (!pendingBoard) return
  const board = pendingBoard
  pendingBoard = null
  updateMe({ board })
}

function justWatch() {
  localStorage.setItem(`spectator:${id}`, '1')
  watcher.value = true
}
function stopWatching() {
  localStorage.removeItem(`spectator:${id}`)
  watcher.value = false
}
function watchOthers() {
  showResults.value = false
  watching.value = true
}
function statusOf(p: PlayerRecord) {
  if (p.finished_at) return `${ordinal(placeOf(p))} · ${fmt(finishMs(p))}`
  if (p.gave_up) return 'gave up'
  return `${p.foundation}/52`
}

function onProgress(count: number) {
  if (!meId.value || me.value?.foundation === count || count === 52) return // 52 is sent with the finish
  updateMe({ foundation: count })
}

async function onWon() {
  if (!meId.value || me.value?.finished_at) return
  showResults.value = true
  await updateMe({ foundation: 52, finished_at: new Date().toISOString() })
}

async function giveUp() {
  if (!meId.value || !confirm('Give up this round?')) return
  await updateMe({ gave_up: true })
  showResults.value = true
}

async function rematch() {
  if (!game.value) return
  if (game.value.next_game) return joinRematch()
  busy.value = true
  try {
    const seed = await findSolvableSeed(settings.value)
    const fresh = await pb.collection('games').getOne<GameRecord>(id)
    if (fresh.next_game) return joinRematch(fresh.next_game)
    const g = await createGame(seed, game.value.draw, game.value.max_redeals, me.value?.name ?? name.value)
    await pb.collection('games').update(id, { next_game: g.id })
    await navigateTo(`/g/${g.id}`)
  } finally {
    busy.value = false
  }
}

async function joinRematch(next = game.value?.next_game) {
  if (!next) return
  if (!myPlayerId(next)) {
    const p = await pb.collection('players').create<PlayerRecord>({
      game: next,
      name: me.value?.name ?? name.value,
      foundation: 0,
    })
    setMyPlayerId(next, p.id)
  }
  await navigateTo(`/g/${next}`)
}

const passesLabel = computed(() => {
  const r = game.value?.max_redeals ?? -1
  return r < 0 ? 'Unlimited passes' : `${r + 1} pass${r ? 'es' : ''}`
})

const resultLine = computed(() => {
  const m = me.value
  if (!m) return ''
  if (m.gave_up) return 'You gave up this round. Better luck in the rematch!'
  if (!m.finished_at) return 'Still racing…'
  const place = placeOf(m)
  if (place === 1) {
    const second = ranked.value.find((p) => p.finished_at && p.id !== m.id)
    return second ? `You won, ${fmt(finishMs(second) - finishMs(m))} ahead of ${second.name}!` : 'You won! Waiting for the others…'
  }
  const first = ranked.value[0]!
  return `You came ${ordinal(place)}, ${fmt(finishMs(m) - finishMs(first))} behind ${first.name}.`
})

const CONFETTI = ['#ff8a65', '#8fd3b6', '#f2c66d', '#b7a6ff', '#fbf7ee']
function confettiStyle(n: number) {
  const r = (k: number) => ((Math.sin(n * 9301 + k * 49297) + 1) / 2) // stable pseudo-random per piece
  return {
    left: `${r(1) * 100}%`,
    background: CONFETTI[n % CONFETTI.length],
    animationDuration: `${2.2 + r(2) * 2}s`,
    animationDelay: `${r(3) * 0.8}s`,
    transform: `rotate(${r(4) * 360}deg)`,
  }
}
</script>

<template>
  <main v-if="loadError" class="panel">
    <AppLogo />
    <h1>{{ loadError }}</h1>
    <p class="muted">The link may be incomplete, or the game was removed.</p>
    <div class="bottom"><NuxtLink to="/" class="linkbtn">Start a new game</NuxtLink></div>
  </main>

  <main v-else-if="phase === 'loading'" class="panel"><AppLogo /><p class="muted">Loading…</p></main>

  <!-- not joined yet -->
  <main v-else-if="!me && !watcher" class="panel">
    <AppLogo />
    <div class="head">
      <h1>Join the race</h1>
      <div class="chips"><span class="chip">Draw {{ game!.draw }}</span><span class="chip">{{ passesLabel }}</span></div>
    </div>
    <ul v-if="players.length" class="plist">
      <li v-for="p in players" :key="p.id">
        <PlayerAvatar :name="p.name" :color="colorOf(p)" />
        <span class="pname">{{ p.name }}</span>
      </li>
    </ul>
    <p v-if="phase !== 'lobby'" class="muted">This game is already running. Your time counts from the start!</p>
    <label class="field">
      <span>Your name</span>
      <input v-model="name" maxlength="24" placeholder="e.g. Sam" autocomplete="nickname" @keyup.enter="join" />
    </label>
    <div class="bottom">
      <button class="big" :disabled="busy || !name.trim()" @click="join">Join</button>
      <button class="secondary" @click="justWatch">Just watch</button>
    </div>
  </main>

  <!-- lobby -->
  <main v-else-if="phase === 'lobby'" class="panel">
    <AppLogo />
    <div class="head">
      <h1>Waiting for players</h1>
      <div class="chips"><span class="chip">Draw {{ game!.draw }}</span><span class="chip">{{ passesLabel }}</span></div>
    </div>
    <div class="field">
      <label for="invite" class="label">Invite link</label>
      <div class="invite">
        <input id="invite" ref="inviteInput" :value="inviteUrl" readonly @focus="($event.target as HTMLInputElement).select()" />
        <button :class="{ done: copied }" @click="copyInvite">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <template v-if="copied"><path d="M5 12l5 5L20 7" /></template>
            <template v-else><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></template>
          </svg>
          {{ copied ? 'Copied' : 'Copy' }}
        </button>
      </div>
    </div>
    <div class="field">
      <span>Players · {{ players.length }}</span>
      <TransitionGroup tag="ul" name="pop" class="plist">
        <li v-for="p in players" :key="p.id">
          <PlayerAvatar :name="p.name" :color="colorOf(p)" />
          <span class="pname">{{ p.name }}</span>
          <span class="muted small">{{ p.id === meId ? (host ? 'Host · you' : 'You') : '' }}</span>
          <span class="online" aria-hidden="true" />
        </li>
      </TransitionGroup>
    </div>
    <div class="bottom">
      <button v-if="host" class="big" @click="start">Start game</button>
      <p v-else class="waiting">
        {{ me ? 'Waiting for the host to start…' : 'You’re watching. The boards appear when the host starts.' }}
      </p>
      <button v-if="!me" class="secondary" @click="stopWatching">Join the race instead</button>
      <p class="muted center">Everyone gets the same winnable deal.</p>
    </div>
  </main>

  <!-- game -->
  <div v-else class="game">
    <header class="hud">
      <div class="hud-top">
        <span class="clock">{{ fmt(myTime) }}</span>
        <span class="chip small-chip">Draw {{ game!.draw }}</span>
        <span v-if="spectating" class="chip small-chip watching">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
          Watching
        </span>
        <span style="flex: 1" />
        <button v-if="!me" class="secondary" @click="stopWatching">Join</button>
        <button v-else-if="!myDone" class="secondary icon" aria-label="Give up" title="Give up" @click="giveUp">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></svg>
        </button>
        <button v-else class="secondary" @click="showResults = true">Results</button>
      </div>
      <TransitionGroup v-if="!spectating" tag="div" name="race" class="racers">
        <div v-for="p in ranked" :key="p.id" class="racer" :class="{ me: p.id === meId, out: p.gave_up }">
          <PlayerAvatar :name="p.name" :color="colorOf(p)" :size="22" />
          <span class="rname">{{ p.name }}<template v-if="p.id === meId"> (you)</template></span>
          <span class="bar"><span :style="{ width: (p.foundation / 52) * 100 + '%', background: colorOf(p) }" /></span>
          <span class="rval">
            <template v-if="p.finished_at">{{ ordinal(placeOf(p)) }} · {{ fmt(finishMs(p)) }}</template>
            <template v-else-if="p.gave_up">gave up</template>
            <template v-else>{{ p.foundation }}<span class="of">/52</span></template>
          </span>
        </div>
      </TransitionGroup>
    </header>

    <div class="board-wrap">
      <SpectatorView
        v-if="spectating"
        :seed="game!.seed"
        :settings="settings"
        :players="others"
        :color-of="colorOf"
        :status-of="statusOf"
      />
      <GameBoard
        v-else
        :seed="game!.seed"
        :settings="settings"
        :storage-key="`board:${id}:${meId}`"
        :locked="phase !== 'playing' || myDone"
        @progress="onProgress"
        @won="onWon"
        @board="onBoard"
      />

      <div v-if="phase === 'countdown'" class="overlay soft">
        <div :key="countdown" class="count">{{ countdown }}</div>
      </div>

      <div v-if="showResults" class="overlay">
        <div v-if="me?.finished_at" class="confetti" aria-hidden="true">
          <i v-for="n in 36" :key="n" :style="confettiStyle(n)" />
        </div>
        <section class="results" aria-live="polite">
          <div class="rhead">
            <span class="kicker">{{ me?.finished_at ? 'Board cleared' : 'Results' }}</span>
            <h1 v-if="me?.finished_at" class="bigtime">{{ fmt(finishMs(me)) }}</h1>
            <p class="muted">{{ resultLine }}</p>
          </div>
          <ol class="plist">
            <li v-for="(p, i) in ranked" :key="p.id" :class="{ mine: p.id === meId }">
              <span class="rank">{{ i + 1 }}</span>
              <PlayerAvatar :name="p.name" :color="colorOf(p)" />
              <span class="pname">{{ p.name }}<template v-if="p.id === meId"> (you)</template></span>
              <span class="rtime">{{ p.finished_at ? fmt(finishMs(p)) : p.gave_up ? 'gave up' : `${p.foundation}/52` }}</span>
            </li>
          </ol>
          <div class="bottom">
            <button class="big" :disabled="busy" @click="rematch">
              {{ busy ? 'Shuffling…' : game?.next_game ? 'Join rematch' : 'Rematch' }}
            </button>
            <button v-if="others.some((p) => !p.finished_at && !p.gave_up)" class="secondary" @click="watchOthers">
              Watch the others
            </button>
            <button class="secondary" @click="showResults = false; watching = false">Look at my board</button>
          </div>
        </section>
      </div>

      <div class="toasts" role="status">
        <TransitionGroup name="toast">
          <div v-for="t in toasts" :key="t.id" class="toast">
            <PlayerAvatar :name="t.player.name" :color="colorOf(t.player)" :size="26" />
            <span><strong>{{ t.player.name }}</strong> {{ t.text }}</span>
          </div>
          <button v-if="game?.next_game && !showResults" key="rematch" class="toast action" @click="joinRematch()">
            Rematch ready · Join
          </button>
        </TransitionGroup>
      </div>
    </div>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.head h1 {
  font-size: 34px;
}
.chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.small {
  font-size: 13px;
}
.center {
  text-align: center;
  margin: 0;
  font-size: 13px;
}
.waiting {
  text-align: center;
  margin: 0;
  padding: 16px;
  border-radius: 16px;
  background: var(--surface);
  border: 1px dashed var(--line);
}
.linkbtn {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 56px;
  border-radius: 16px;
  background: var(--accent);
  color: var(--on-accent);
  font: 700 17px var(--font-head);
  text-decoration: none;
}
.invite {
  position: relative;
}
.invite input {
  padding-right: 110px;
  text-overflow: ellipsis;
}
.invite button {
  position: absolute;
  top: 6px;
  right: 6px;
  bottom: 6px;
  min-height: 0;
  padding: 0 16px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}
.invite button.done {
  background: #8fd3b6;
}
.plist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.plist li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--surface);
  border: 1px solid var(--line);
}
.pname {
  font-weight: 600;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.online {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ok);
}
.pop-enter-active {
  animation: pop 0.45s cubic-bezier(0.2, 0.8, 0.3, 1);
}

/* game */
.game {
  height: 100dvh;
  display: flex;
  flex-direction: column;
  max-width: 900px;
  margin: 0 auto;
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
}
.hud {
  padding: 12px 10px 6px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hud-top {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}
.clock {
  font: 700 26px/1 var(--font-head);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}
.small-chip.watching {
  gap: 6px;
  color: var(--accent);
  border-color: var(--accent);
}
.small-chip {
  font-size: 12px;
  padding: 3px 10px;
  color: var(--muted);
}
.racers {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: 6px 16px;
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--surface);
  border: 1px solid var(--line);
}
.racer {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.racer.out {
  opacity: 0.5;
}
.race-move {
  transition: transform 0.4s ease;
}
.rname {
  width: 92px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.racer.me .rname {
  font-weight: 700;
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
.rval {
  min-width: 44px;
  text-align: right;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.of {
  color: var(--muted);
  font-weight: 400;
}
.board-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
}
.overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 22, 17, 0.82);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  z-index: 5000;
  overflow: hidden;
}
.overlay.soft {
  background: rgba(8, 22, 17, 0.35);
  backdrop-filter: none;
}
.count {
  font: 800 120px/1 var(--font-head);
  color: var(--accent);
  text-shadow: 0 6px 30px rgba(0, 0, 0, 0.4);
  animation: count 0.9s cubic-bezier(0.2, 0.8, 0.3, 1) both;
}
@keyframes count {
  from {
    transform: scale(1.8);
    opacity: 0;
  }
  40% {
    opacity: 1;
  }
}
.results {
  position: relative;
  width: min(100% - 32px, 420px);
  max-height: 100%;
  overflow-y: auto;
  padding: 28px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 22px;
  animation: pop 0.45s cubic-bezier(0.2, 0.8, 0.3, 1);
}
.rhead {
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rhead p {
  margin: 0;
  font-size: 16px;
}
.kicker {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--accent);
}
.bigtime {
  font-size: 64px;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.04em;
}
.results li.mine {
  border: 2px solid var(--accent);
}
.rank {
  width: 18px;
  font: 700 16px var(--font-head);
  color: var(--muted);
}
.rtime {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.confetti i {
  position: absolute;
  top: -20px;
  width: 8px;
  height: 14px;
  border-radius: 2px;
  animation: fall linear forwards;
}
@keyframes fall {
  to {
    transform: translateY(110vh) rotate(720deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .confetti {
    display: none;
  }
}
.toasts {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  z-index: 6000;
  pointer-events: none;
}
.toast {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 16px 7px 7px;
  border-radius: 999px;
  background: var(--text);
  color: #0d201a;
  font-size: 14px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
  pointer-events: auto;
}
.toast.action {
  padding: 0 20px;
  min-height: 44px;
  background: var(--accent);
  color: var(--on-accent);
}
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(12px) scale(0.95);
}
</style>
