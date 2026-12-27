// Klondike rules. Cards are numbers 0..51: suit = floor(c / 13), rank = c % 13 + 1.
// Suits: 0 clubs, 1 diamonds, 2 hearts, 3 spades.

export type Card = number

export interface Column {
  down: Card[]
  up: Card[]
}

export interface State {
  tableau: Column[]
  stock: Card[] // top = last element
  waste: Card[] // top = last element
  found: number[] // cards on the foundation, per suit
  redeals: number // times the waste was turned back into the stock
}

export interface Settings {
  draw: 1 | 3
  maxRedeals: number // -1 = unlimited
}

export type Move =
  | { t: 'draw' } // draw from stock, or recycle the waste when the stock is empty
  | { t: 'w2f' }
  | { t: 'w2t'; to: number }
  | { t: 't2f'; from: number }
  | { t: 't2t'; from: number; n: number; to: number }
  | { t: 'f2t'; suit: number; to: number }

const SUITS = ['C', 'D', 'H', 'S']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

export const suitOf = (c: Card) => (c / 13) | 0
export const rankOf = (c: Card) => (c % 13) + 1
export const isRed = (c: Card) => {
  const s = suitOf(c)
  return s === 1 || s === 2
}
export const cardName = (c: Card) => RANKS[rankOf(c) - 1] + SUITS[suitOf(c)]
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠']

// Deterministic PRNG so every player gets the same deal from the same seed.
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function deal(seed: number): State {
  const rnd = mulberry32(seed)
  const deck = Array.from({ length: 52 }, (_, i) => i)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  const tableau: Column[] = Array.from({ length: 7 }, () => ({ down: [], up: [] }))
  for (let row = 0; row < 7; row++) {
    for (let col = row; col < 7; col++) {
      const c = deck.pop()!
      if (col === row) tableau[col]!.up.push(c)
      else tableau[col]!.down.push(c)
    }
  }
  return { tableau, stock: deck, waste: [], found: [0, 0, 0, 0], redeals: 0 }
}

export function clone(s: State): State {
  return {
    tableau: s.tableau.map((c) => ({ down: c.down.slice(), up: c.up.slice() })),
    stock: s.stock.slice(),
    waste: s.waste.slice(),
    found: s.found.slice(),
    redeals: s.redeals,
  }
}

export const canFound = (s: State, c: Card) => s.found[suitOf(c)] === rankOf(c) - 1

export function canStack(c: Card, target: Card | undefined) {
  if (target === undefined) return rankOf(c) === 13
  return rankOf(target) === rankOf(c) + 1 && isRed(target) !== isRed(c)
}

export const topOf = (col: Column): Card | undefined => col.up[col.up.length - 1]

export function canDraw(s: State, set: Settings) {
  if (s.stock.length > 0) return true
  return s.waste.length > 0 && (set.maxRedeals < 0 || s.redeals < set.maxRedeals)
}

export function isLegal(s: State, m: Move, set: Settings): boolean {
  switch (m.t) {
    case 'draw':
      return canDraw(s, set)
    case 'w2f': {
      const c = s.waste[s.waste.length - 1]
      return c !== undefined && canFound(s, c)
    }
    case 'w2t': {
      const c = s.waste[s.waste.length - 1]
      return c !== undefined && m.to >= 0 && m.to < 7 && canStack(c, topOf(s.tableau[m.to]!))
    }
    case 't2f': {
      const c = topOf(s.tableau[m.from]!)
      return c !== undefined && canFound(s, c)
    }
    case 't2t': {
      if (m.from === m.to) return false
      const src = s.tableau[m.from]!
      if (m.n < 1 || m.n > src.up.length) return false
      return canStack(src.up[src.up.length - m.n]!, topOf(s.tableau[m.to]!))
    }
    case 'f2t': {
      const n = s.found[m.suit]!
      if (n === 0) return false
      return canStack(m.suit * 13 + n - 1, topOf(s.tableau[m.to]!))
    }
  }
}

function flip(col: Column) {
  if (col.up.length === 0 && col.down.length > 0) col.up.push(col.down.pop()!)
}

// Mutates s. Caller must ensure the move is legal.
export function applyMove(s: State, m: Move, set: Settings): void {
  switch (m.t) {
    case 'draw': {
      if (s.stock.length === 0) {
        s.stock = s.waste.reverse()
        s.waste = []
        s.redeals++
      } else {
        const k = Math.min(set.draw, s.stock.length)
        for (let i = 0; i < k; i++) s.waste.push(s.stock.pop()!)
      }
      return
    }
    case 'w2f': {
      const c = s.waste.pop()!
      s.found[suitOf(c)]!++
      return
    }
    case 'w2t':
      s.tableau[m.to]!.up.push(s.waste.pop()!)
      return
    case 't2f': {
      const col = s.tableau[m.from]!
      const c = col.up.pop()!
      s.found[suitOf(c)]!++
      flip(col)
      return
    }
    case 't2t': {
      const src = s.tableau[m.from]!
      const moved = src.up.splice(src.up.length - m.n, m.n)
      s.tableau[m.to]!.up.push(...moved)
      flip(src)
      return
    }
    case 'f2t': {
      const n = s.found[m.suit]!
      s.tableau[m.to]!.up.push(m.suit * 13 + n - 1)
      s.found[m.suit] = n - 1
      return
    }
  }
}

export const foundationCount = (s: State) => s.found.reduce((a, b) => a + b, 0)
export const isWon = (s: State) => foundationCount(s) === 52
export const allFaceUp = (s: State) => s.tableau.every((c) => c.down.length === 0)
