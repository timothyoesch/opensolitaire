<script setup lang="ts">
import {
  type Card,
  type Move,
  type Settings,
  type State,
  allFaceUp,
  applyMove,
  canDraw,
  canFound,
  canStack,
  cardName,
  clone,
  deal,
  foundationCount,
  isLegal,
  isRed,
  isWon,
  rankOf,
  suitOf,
  topOf,
} from '~/lib/klondike/rules'
import { solve } from '~/lib/klondike/solver'

const props = defineProps<{
  seed: number
  settings: Settings
  storageKey: string
  locked?: boolean
}>()
const emit = defineEmits<{ progress: [count: number]; won: [] }>()

type Src = { k: 'w' } | { k: 't'; col: number; idx: number } | { k: 'f'; suit: number }
interface Item {
  card: Card
  x: number
  y: number
  z: number
  faceUp: boolean
  src?: Src
  stock?: boolean
}

// U+FE0E forces the text (not emoji) presentation of the suit glyphs on iOS.
const SUITS = ['♣\uFE0E', '♦\uFE0E', '♥\uFE0E', '♠\uFE0E']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const face = (c: Card) => {
  const r = rankOf(c)
  return {
    rank: RANKS[r - 1],
    suit: SUITS[suitOf(c)],
    court: r > 10,
    center: r > 10 ? RANKS[r - 1] : SUITS[suitOf(c)],
    red: isRed(c),
  }
}

const saved = localStorage.getItem(props.storageKey)
const state = ref<State>(load())
const root = ref<HTMLElement>()
const size = reactive({ w: 360, h: 600 })
const autoRunning = ref(false)

function load(): State {
  if (saved) {
    try {
      return JSON.parse(saved) as State
    } catch {}
  }
  return deal(props.seed)
}

// ---------- deal animation: tableau cards leave the stock one by one ----------
const dealOrder = new Map<Card, number>()
if (!saved) {
  let n = 0
  for (let row = 0; row < 7; row++) {
    for (let col = row; col < 7; col++) {
      const c = state.value.tableau[col]!
      const all = [...c.down, ...c.up]
      dealOrder.set(all[row]!, n++)
    }
  }
}
const released = ref(saved ? Infinity : 0)

// ---------- geometry ----------
const geo = computed(() => {
  const pad = 8
  const byWidth = (size.w - pad * 2) / 7.45
  const byHeight = (size.h - pad * 2) / 7.2
  const cw = Math.max(30, Math.min(byWidth, byHeight, 112))
  const gap = (size.w - pad * 2 - cw * 7) / 6
  const ch = cw * 1.42
  const left = (i: number) => pad + i * (cw + gap)
  const tabY = pad + ch + Math.max(12, cw * 0.22)
  return { pad, cw, ch, gap, left, tabY }
})

const items = computed<Item[]>(() => {
  const s = state.value
  const { cw, ch, left, pad, tabY } = geo.value
  const out: Item[] = []

  s.stock.forEach((card, i) => out.push({ card, x: left(0), y: pad, z: 1 + i, faceUp: false, stock: true }))

  const fanStart = props.settings.draw === 3 ? Math.max(0, s.waste.length - 3) : s.waste.length
  s.waste.forEach((card, i) => {
    const fanIdx = Math.max(0, i - fanStart)
    out.push({
      card,
      x: left(1) + fanIdx * cw * 0.3,
      y: pad,
      z: 100 + i,
      faceUp: true,
      src: i === s.waste.length - 1 ? { k: 'w' } : undefined,
    })
  })

  s.found.forEach((n, suit) => {
    for (let r = 0; r < n; r++) {
      out.push({
        card: suit * 13 + r,
        x: left(3 + suit),
        y: pad,
        z: 200 + r,
        faceUp: true,
        src: r === n - 1 ? { k: 'f', suit } : undefined,
      })
    }
  })

  const avail = size.h - tabY - pad
  s.tableau.forEach((col, ci) => {
    let downOff = cw * 0.16
    let upOff = cw * 0.36
    const d = col.down.length
    const u = Math.max(col.up.length - 1, 0)
    const need = ch + d * downOff + u * upOff
    if (need > avail && d + u > 0) {
      const f = Math.max((avail - ch) / (d * downOff + u * upOff), 0.3)
      downOff *= f
      upOff *= f
    }
    let y = tabY
    col.down.forEach((card, i) => {
      out.push({ card, x: left(ci), y, z: 300 + i, faceUp: false })
      y += downOff
    })
    col.up.forEach((card, i) => {
      out.push({ card, x: left(ci), y, z: 300 + d + i, faceUp: true, src: { k: 't', col: ci, idx: i } })
      y += upOff
    })
  })

  // cards not dealt yet wait, face down, on the stock
  if (released.value !== Infinity) {
    for (const it of out) {
      const order = dealOrder.get(it.card)
      if (order !== undefined && order >= released.value) {
        it.x = left(0)
        it.y = pad
        it.faceUp = false
        it.z = 60 - order
      }
    }
  }
  return out
})

// ---------- moves ----------
const flying = ref<Set<Card>>(new Set())
let flyingTimer: ReturnType<typeof setTimeout> | undefined
function markFlying(cards: Card[]) {
  flying.value = new Set(cards)
  clearTimeout(flyingTimer)
  flyingTimer = setTimeout(() => (flying.value = new Set()), 260) // a bit longer than the transition
}

// Rendered in a fixed order (by card id) so the DOM never reorders: a moved DOM node
// skips its CSS transition, which made animations only happen some of the time.
// Stacking comes from z-index alone.
const stableItems = computed(() => [...items.value].sort((a, b) => a.card - b.card))

function doMove(m: Move) {
  if (!isLegal(state.value, m, props.settings)) return false
  const before = foundationCount(state.value)
  const ns = clone(state.value)
  applyMove(ns, m, props.settings)
  const prevPos = new Map(items.value.map((it) => [it.card, `${it.x},${it.y}`]))
  state.value = ns
  // cards that change place fly above everything until they land
  markFlying(items.value.filter((it) => prevPos.get(it.card) !== `${it.x},${it.y}`).map((it) => it.card))
  localStorage.setItem(props.storageKey, JSON.stringify(ns))
  const after = foundationCount(ns)
  if (after !== before) emit('progress', after)
  if (isWon(ns)) emit('won')
  return true
}

const interactive = computed(
  () => !props.locked && !autoRunning.value && !isWon(state.value) && released.value === Infinity,
)

function tableauTargets(card: Card, exclude: number, allowEmpty: boolean): number[] {
  const s = state.value
  const nonEmpty: number[] = []
  let empty = -1
  s.tableau.forEach((col, j) => {
    if (j === exclude || !canStack(card, topOf(col))) return
    if (col.up.length) nonEmpty.push(j)
    else if (empty < 0 && allowEmpty) empty = j
  })
  return empty >= 0 ? [...nonEmpty, empty] : nonEmpty
}

function bestMove(src: Src): Move | null {
  const s = state.value
  if (src.k === 'w') {
    const c = s.waste[s.waste.length - 1]!
    if (canFound(s, c)) return { t: 'w2f' }
    const to = tableauTargets(c, -1, true)[0]
    return to === undefined ? null : { t: 'w2t', to }
  }
  if (src.k === 't') {
    const col = s.tableau[src.col]!
    const n = col.up.length - src.idx
    const c = col.up[src.idx]!
    if (n === 1 && canFound(s, c)) return { t: 't2f', from: src.col }
    const pointlessKing = src.idx === 0 && col.down.length === 0
    const to = tableauTargets(c, src.col, !pointlessKing)[0]
    return to === undefined ? null : { t: 't2t', from: src.col, n, to }
  }
  const to = tableauTargets(src.suit * 13 + s.found[src.suit]! - 1, -1, false)[0]
  return to === undefined ? null : { t: 'f2t', suit: src.suit, to }
}

function clickStock() {
  if (!interactive.value) return
  doMove({ t: 'draw' })
}

// ---------- feedback: shake on an illegal move ----------
const shaking = ref<Set<Card>>(new Set())
function shake(cards: Iterable<Card>) {
  shaking.value = new Set(cards)
  setTimeout(() => (shaking.value = new Set()), 420)
}

// ---------- drag & tap ----------
interface Press {
  src: Src
  cards: Set<Card>
  x0: number
  y0: number
  grabX: number // pointer offset inside the grabbed card
  grabY: number
  moved: boolean
}
const press = ref<Press | null>(null)
const drag = reactive({ dx: 0, dy: 0, x: 0, y: 0 })

function draggedCards(src: Src): Card[] {
  const s = state.value
  if (src.k === 'w') return [s.waste[s.waste.length - 1]!]
  if (src.k === 'f') return [src.suit * 13 + s.found[src.suit]! - 1]
  return s.tableau[src.col]!.up.slice(src.idx)
}

function rootRect() {
  return root.value!.getBoundingClientRect()
}

function onPointerDown(e: PointerEvent, item: Item) {
  if (item.stock) return
  if (!interactive.value || !item.src || e.button > 0) return
  e.preventDefault()
  const r = rootRect()
  press.value = {
    src: item.src,
    cards: new Set(draggedCards(item.src)),
    x0: e.clientX,
    y0: e.clientY,
    grabX: e.clientX - r.left - item.x,
    grabY: e.clientY - r.top - item.y,
    moved: false,
  }
  drag.dx = 0
  drag.dy = 0
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', endPress)
}

function onPointerMove(e: PointerEvent) {
  const p = press.value
  if (!p) return
  drag.dx = e.clientX - p.x0
  drag.dy = e.clientY - p.y0
  drag.x = e.clientX
  drag.y = e.clientY
  if (!p.moved && Math.hypot(drag.dx, drag.dy) > 8) p.moved = true
}

function endPress() {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', endPress)
  press.value = null
}

// The move a drop at the current drag position would make (legal or not), and where to glow.
function dropMove(p: Press, clientX: number, clientY: number): { move: Move; glow: { x: number; y: number } } | null {
  const { cw, ch, gap, pad, tabY, left } = geo.value
  const r = rootRect()
  const cx = clientX - r.left - p.grabX + cw / 2
  const cy = clientY - r.top - p.grabY + ch / 2
  const col = Math.max(0, Math.min(6, Math.floor((cx - pad + gap / 2) / (cw + gap))))
  const s = state.value
  const src = p.src
  if (cy < tabY - gap) {
    if (col < 3) return null
    const card = [...p.cards][0]!
    const glow = { x: left(3 + suitOf(card)), y: pad }
    if (src.k === 'w') return { move: { t: 'w2f' }, glow }
    if (src.k === 't' && src.idx === s.tableau[src.col]!.up.length - 1) return { move: { t: 't2f', from: src.col }, glow }
    return null
  }
  const target = items.value.filter((it) => it.x === left(col) && it.y >= tabY).pop()
  const glow = { x: left(col), y: target && !p.cards.has(target.card) ? target.y : tabY }
  if (src.k === 'w') return { move: { t: 'w2t', to: col }, glow }
  if (src.k === 'f') return { move: { t: 'f2t', suit: src.suit, to: col }, glow }
  return { move: { t: 't2t', from: src.col, n: s.tableau[src.col]!.up.length - src.idx, to: col }, glow }
}

const glow = computed(() => {
  const p = press.value
  if (!p?.moved) return null
  const d = dropMove(p, drag.x, drag.y)
  if (!d || !isLegal(state.value, d.move, props.settings)) return null
  return d.glow
})

function onPointerUp(e: PointerEvent) {
  const p = press.value
  if (!p) return
  endPress()
  if (!p.moved) {
    const m = bestMove(p.src)
    if (!m || !doMove(m)) shake(p.cards)
    return
  }
  const d = dropMove(p, e.clientX, e.clientY)
  const sameSpot = d?.move.t === 't2t' && p.src.k === 't' && d.move.to === p.src.col
  if (d && !sameSpot && !doMove(d.move)) shake(p.cards)
}

function isDragged(card: Card) {
  return !!press.value?.moved && press.value.cards.has(card)
}

function cardStyle(it: Item) {
  const dragged = isDragged(it.card)
  const x = dragged ? it.x + drag.dx : it.x
  const y = dragged ? it.y + drag.dy : it.y
  return {
    width: geo.value.cw + 'px',
    height: geo.value.ch + 'px',
    transform: `translate(${x}px, ${y}px)` + (dragged ? ' scale(1.06) rotate(-2deg)' : ''),
    zIndex: dragged ? 3000 + it.z : flying.value.has(it.card) ? 2000 + it.z : it.z,
  }
}

// ---------- auto-complete ----------
let autoTriedFor = ''
function maybeAutoComplete() {
  const s = state.value
  if (autoRunning.value || isWon(s) || !allFaceUp(s) || props.locked) return
  const k = JSON.stringify(s)
  if (k === autoTriedFor) return
  autoTriedFor = k
  const r = solve(s, props.settings, 40_000)
  if (r.result !== 'win') return
  autoRunning.value = true
  const path = r.path.slice()
  const step = () => {
    const m = path.shift()
    if (!m || !doMove(m)) {
      autoRunning.value = false
      return
    }
    setTimeout(step, m.t === 'draw' ? 40 : 90)
  }
  setTimeout(step, 250)
}
watch(state, maybeAutoComplete, { immediate: true })
watch(
  () => props.locked,
  () => {
    autoTriedFor = ''
    maybeAutoComplete()
  },
)

// ---------- lifecycle ----------
let ro: ResizeObserver | undefined
let dealTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  ro = new ResizeObserver(([entry]) => {
    size.w = entry!.contentRect.width
    size.h = entry!.contentRect.height
  })
  ro.observe(root.value!)
  emit('progress', foundationCount(state.value))
  if (isWon(state.value)) emit('won')
  if (released.value !== Infinity) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    setTimeout(() => {
      dealTimer = setInterval(
        () => {
          released.value++
          if (reduce || released.value >= 28) {
            clearInterval(dealTimer)
            released.value = Infinity
          }
        },
        reduce ? 0 : 45,
      )
    }, 250)
  }
})
onBeforeUnmount(() => {
  ro?.disconnect()
  clearInterval(dealTimer)
  endPress()
})

const stockEmptyIcon = computed(() => (canDraw(state.value, props.settings) ? 'recycle' : 'none'))
</script>

<template>
  <div
    ref="root"
    class="board"
    :class="{ locked: !interactive }"
    :style="{ '--cw': geo.cw + 'px' }"
  >
    <!-- slots -->
    <button
      class="slot stock-slot"
      :aria-label="stockEmptyIcon === 'recycle' ? 'Turn the waste over' : 'No more passes'"
      :style="{ left: geo.left(0) + 'px', top: geo.pad + 'px', width: geo.cw + 'px', height: geo.ch + 'px' }"
      @click="clickStock"
    >
      <svg v-if="stockEmptyIcon === 'recycle'" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 11a8 8 0 1 0-2.3 5.6" />
        <path d="M20 4v7h-7" />
      </svg>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
    <div
      v-for="s in 4"
      :key="'f' + s"
      class="slot"
      :style="{ left: geo.left(2 + s) + 'px', top: geo.pad + 'px', width: geo.cw + 'px', height: geo.ch + 'px' }"
    >
      <span class="slot-suit">{{ SUITS[s - 1] }}</span>
    </div>
    <div
      v-for="c in 7"
      :key="'t' + c"
      class="slot"
      :style="{ left: geo.left(c - 1) + 'px', top: geo.tabY + 'px', width: geo.cw + 'px', height: geo.ch + 'px' }"
    />

    <div
      v-if="glow"
      class="glow"
      :style="{
        transform: `translate(${glow.x}px, ${glow.y}px)`,
        width: geo.cw + 'px',
        height: geo.ch + 'px',
      }"
    />

    <!-- cards -->
    <div
      v-for="it in stableItems"
      :key="it.card"
      class="card"
      :data-card="it.faceUp ? cardName(it.card) : undefined"
      :class="{ dragging: isDragged(it.card), grabbable: !!it.src && interactive }"
      :style="cardStyle(it)"
      @pointerdown="onPointerDown($event, it)"
      @click="it.stock ? clickStock() : undefined"
    >
      <div class="inner" :class="{ shake: shaking.has(it.card) }">
        <div v-if="it.faceUp" class="face" :class="{ red: face(it.card).red }">
          <div class="idx">
            <span class="r">{{ face(it.card).rank }}</span><span class="s">{{ face(it.card).suit }}</span>
          </div>
          <div class="pip" :class="{ court: face(it.card).court }">{{ face(it.card).center }}</div>
        </div>
        <div v-else class="back" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.board {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  --radius: calc(var(--cw) * 0.14);
}
.slot {
  position: absolute;
  border: 1.5px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
  background: transparent;
  padding: 0;
  min-height: 0;
}
.slot-suit {
  font-size: calc(var(--cw) * 0.38);
  opacity: 0.45;
}
.stock-slot svg {
  width: 38%;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.7;
}
.glow {
  position: absolute;
  left: 0;
  top: 0;
  border-radius: var(--radius);
  box-shadow:
    0 0 0 2px var(--accent),
    0 0 18px var(--accent);
  z-index: 900;
  pointer-events: none;
}
.card {
  position: absolute;
  left: 0;
  top: 0;
  touch-action: none;
  will-change: transform;
  transition:
    transform 0.2s cubic-bezier(0.2, 0.8, 0.3, 1),
    box-shadow 0.2s;
  border-radius: var(--radius);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}
.card.grabbable {
  cursor: grab;
}
.card.dragging {
  transition: box-shadow 0.2s;
  pointer-events: none;
  cursor: grabbing;
  box-shadow: 0 14px 28px rgba(0, 0, 0, 0.45);
}
.inner {
  position: absolute;
  inset: 0;
  border-radius: var(--radius);
  overflow: hidden;
}
.inner.shake {
  animation: shake 0.4s ease-in-out;
}
@keyframes shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20%,
  60% {
    transform: translateX(-4px);
  }
  40%,
  80% {
    transform: translateX(4px);
  }
}
.face {
  position: absolute;
  inset: 0;
  background: var(--card);
  color: var(--card-black);
  font-family: var(--font-head);
}
.face.red {
  color: var(--card-red);
}
.idx {
  position: absolute;
  left: 8%;
  top: 4%;
  display: flex;
  align-items: baseline;
  gap: 1px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.04em;
}
.idx .r {
  font-size: calc(var(--cw) * 0.32);
}
.idx .s {
  font-size: calc(var(--cw) * 0.25);
}
.pip {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 9%;
  text-align: center;
  line-height: 1;
  font-size: calc(var(--cw) * 0.5);
}
.pip.court {
  font-weight: 800;
  font-size: calc(var(--cw) * 0.54);
  letter-spacing: -0.04em;
}
.back {
  position: absolute;
  inset: 0;
  border-radius: var(--radius);
  border: calc(var(--cw) * 0.06) solid var(--card);
  background:
    radial-gradient(circle at 50% 50%, var(--card) 0 calc(var(--cw) * 0.06), transparent calc(var(--cw) * 0.07)),
    repeating-radial-gradient(circle at 50% 50%, #ff8a65 0 3px, #e9714d 3px 6px);
}
</style>
