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
  // watch-only mode: shows someone else's board (view), no input, nothing saved
  spectate?: boolean
  view?: State | null
}>()
const emit = defineEmits<{ progress: [count: number]; won: []; board: [state: State] }>()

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

// ---------- state & history ----------
// Every position of the game is kept, so players can undo, redo and scrub through it.
// A new move from an earlier position drops the positions after it.
interface Saved {
  hist: State[]
  pos: number
}
const saved = props.spectate ? null : localStorage.getItem(props.storageKey)
const initial = load()
const hist = shallowRef<State[]>(initial.hist)
const pos = ref(initial.pos)
const state = computed(() => hist.value[pos.value]!)
const root = ref<HTMLElement>()
const size = reactive({ w: 360, h: 600 })
const autoRunning = ref(false)

function load(): Saved {
  if (saved) {
    try {
      const data = JSON.parse(saved)
      if (Array.isArray(data.hist) && data.hist[data.pos]) return data as Saved
      if (data.tableau) return { hist: [data as State], pos: 0 } // saved before history existed
    } catch {}
  }
  return { hist: [(props.spectate && props.view) || deal(props.seed)], pos: 0 }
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
const released = ref(saved || props.spectate ? Infinity : 0)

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
// A card in flight: its own duration (longer for longer trips) and a start delay (cards of
// a moving stack trail each other). Each flight ends on its own timer,
// so quick successive moves (auto-complete) don't cut earlier flights short.
interface Flight {
  dur: number // s
  delay: number // s
}
const flights = ref<Map<Card, Flight>>(new Map())
// set while a drop is applied: dropped cards start from where the pointer left them
let dropped: { cards: Set<Card>; dx: number; dy: number } | null = null

function markFlying(moves: Array<{ card: Card; from: [number, number]; to: [number, number] }>) {
  if (!moves.length) return
  const { cw } = geo.value
  // the stack's base card (highest on screen) leaves first, the rest trail behind it
  const order = [...moves].sort((a, b) => a.to[1] - b.to[1] || a.to[0] - b.to[0])
  const next = new Map(flights.value)
  order.forEach((m, i) => {
    const wasDropped = dropped?.cards.has(m.card)
    const fx = m.from[0] + (wasDropped ? dropped!.dx : 0)
    const fy = m.from[1] + (wasDropped ? dropped!.dy : 0)
    const dist = Math.hypot(m.to[0] - fx, m.to[1] - fy)
    const f: Flight = {
      dur: 0.2 + Math.min(dist / (cw * 8), 1) * 0.18,
      delay: moves.length > 1 ? i * 0.035 : 0,
    }
    next.set(m.card, f)
    setTimeout(
      () => {
        if (flights.value.get(m.card) !== f) return
        const after = new Map(flights.value)
        after.delete(m.card)
        flights.value = after
      },
      (f.dur + f.delay) * 1000 + 60,
    )
  })
  flights.value = next
}

// Rendered in a fixed order (by card id) so the DOM never reorders: a moved DOM node
// skips its CSS transition, which made animations only happen some of the time.
// Stacking comes from z-index alone.
const stableItems = computed(() => [...items.value].sort((a, b) => a.card - b.card))

function doMove(m: Move) {
  if (!isLegal(state.value, m, props.settings)) return false
  const ns = clone(state.value)
  applyMove(ns, m, props.settings)
  goTo(pos.value + 1, [...hist.value.slice(0, pos.value + 1), ns])
  return true
}

// Show another position of the history (or a new one): cards fly to their places.
function goTo(next: number, newHist = hist.value) {
  next = Math.max(0, Math.min(newHist.length - 1, next))
  if (next === pos.value && newHist === hist.value) return
  const before = foundationCount(state.value)
  const prevPos = new Map(items.value.map((it) => [it.card, [it.x, it.y] as [number, number]]))
  hist.value = newHist
  pos.value = next
  const ns = state.value
  // cards that change place fly above everything until they land
  markFlying(
    items.value
      .filter((it) => {
        const p = prevPos.get(it.card)
        return !p || p[0] !== it.x || p[1] !== it.y
      })
      .map((it) => ({ card: it.card, from: prevPos.get(it.card) ?? [it.x, it.y], to: [it.x, it.y] })),
  )
  if (props.spectate) return
  localStorage.setItem(props.storageKey, JSON.stringify({ hist: hist.value, pos: pos.value }))
  emit('board', ns)
  const after = foundationCount(ns)
  if (after !== before) emit('progress', after)
  if (isWon(ns)) emit('won')
}

const canUndo = computed(() => interactive.value && pos.value > 0)
const canRedo = computed(() => interactive.value && pos.value < hist.value.length - 1)
function undo() {
  if (canUndo.value) goTo(pos.value - 1)
}
function redo() {
  if (canRedo.value) goTo(pos.value + 1)
}
function scrub(e: Event) {
  if (interactive.value) goTo(Number((e.target as HTMLInputElement).value))
}
function onKey(e: KeyboardEvent) {
  if (!(e.metaKey || e.ctrlKey) || (e.target as HTMLElement).closest('input, textarea')) return
  const k = e.key.toLowerCase()
  if (k === 'z' && !e.shiftKey) undo()
  else if ((k === 'z' && e.shiftKey) || k === 'y') redo()
  else return
  e.preventDefault()
}

// someone else's board changed: animate to it
watch(
  () => props.view,
  (v) => {
    if (props.spectate && v) goTo(0, [v])
  },
)

const interactive = computed(
  () => !props.spectate && !props.locked && !autoRunning.value && !isWon(state.value) && released.value === Infinity,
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
  // card centre above the midpoint between the top row and the tableau = aiming at the top row
  if (cy < (pad + tabY) / 2 + ch / 2) {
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
  dropped = { cards: p.cards, dx: drag.dx, dy: drag.dy }
  const ok = !!d && !sameSpot && doMove(d.move)
  dropped = null
  if (d && !sameSpot && !ok) shake(p.cards)
}

function isDragged(card: Card) {
  return !!press.value?.moved && press.value.cards.has(card)
}

function cardStyle(it: Item) {
  const dragged = isDragged(it.card)
  const x = dragged ? it.x + drag.dx : it.x
  const y = dragged ? it.y + drag.dy : it.y
  const f = dragged ? undefined : flights.value.get(it.card)
  return {
    width: geo.value.cw + 'px',
    height: geo.value.ch + 'px',
    transform: `translate(${x}px, ${y}px)` + (dragged ? ' scale(1.06) rotate(-2deg)' : ''),
    zIndex: dragged ? 3000 + it.z : f ? 2000 + it.z : it.z,
    ...(f && {
      transitionDuration: `${f.dur}s`,
      transitionDelay: `${f.delay}s`,
    }),
  }
}

// ---------- auto-complete ----------
let autoTriedFor = ''
function maybeAutoComplete() {
  const s = state.value
  if (props.spectate || autoRunning.value || isWon(s) || !allFaceUp(s) || props.locked) return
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
  if (!props.spectate) {
    window.addEventListener('keydown', onKey)
    emit('progress', foundationCount(state.value))
    if (isWon(state.value)) emit('won')
  }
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
  window.removeEventListener('keydown', onKey)
  clearInterval(dealTimer)
  endPress()
})

const stockEmptyIcon = computed(() => (canDraw(state.value, props.settings) ? 'recycle' : 'none'))
</script>

<template>
  <div class="wrap">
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

  <div v-if="!spectate" class="controls">
    <button class="secondary icon" :disabled="!canUndo" aria-label="Undo" title="Undo (⌘Z)" @click="undo">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
    </button>
    <label class="history">
      <span class="sr-only">Move history</span>
      <input
        type="range"
        min="0"
        :max="hist.length - 1"
        :value="pos"
        :disabled="!interactive || hist.length < 2"
        :style="{ '--fill': (hist.length > 1 ? (pos / (hist.length - 1)) * 100 : 100) + '%' }"
        @input="scrub"
      />
      <span class="moves">{{ pos }}<span v-if="pos < hist.length - 1" class="of"> / {{ hist.length - 1 }}</span> moves</span>
    </label>
    <button class="secondary icon" :disabled="!canRedo" aria-label="Redo" title="Redo (⇧⌘Z)" @click="redo">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
    </button>
  </div>
  </div>
</template>

<style scoped>
.wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.controls {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px 10px;
}
.controls svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.history {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.history input {
  appearance: none;
  -webkit-appearance: none;
  height: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.history input::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right, var(--accent) var(--fill), rgba(255, 255, 255, 0.14) var(--fill));
}
.history input::-moz-range-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right, var(--accent) var(--fill), rgba(255, 255, 255, 0.14) var(--fill));
}
.history input::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 22px;
  height: 22px;
  margin-top: -8px;
  border-radius: 50%;
  background: var(--card);
  border: 3px solid var(--accent);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
}
.history input::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--card);
  border: 3px solid var(--accent);
}
.history input:disabled {
  opacity: 0.4;
  cursor: default;
}
.moves {
  font-size: 12px;
  color: var(--muted);
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.moves .of {
  opacity: 0.8;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.board {
  position: relative;
  width: 100%;
  flex: 1;
  min-height: 0;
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
