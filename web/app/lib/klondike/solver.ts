// Depth-first Klondike solver with the usual pruning tricks:
// - "safe" foundation moves are played automatically (no branching)
// - stock handling is collapsed into compound moves: "draw k times, then play the waste top"
// - tableau-to-tableau moves only when they uncover a card, empty a column for a king,
//   or expose a card that can go to the foundation
// - transposition table on a canonical state key
import {
  type Move,
  type Settings,
  type State,
  applyMove,
  canFound,
  canStack,
  clone,
  isRed,
  isWon,
  rankOf,
  topOf,
} from './rules.ts'

export type SolveResult = { result: 'win'; path: Move[] } | { result: 'lose' | 'unknown' }

interface Candidate {
  moves: Move[]
  score: number
}

function key(s: State, set: Settings): string {
  const cols = s.tableau.map((c) => c.down.join(',') + '|' + c.up.join(',')).sort()
  return (
    cols.join(';') +
    '#' +
    s.stock.join(',') +
    '/' +
    s.waste.join(',') +
    '/' +
    s.found.join(',') +
    (set.maxRedeals < 0 ? '' : '/' + s.redeals)
  )
}

// A foundation move that can never hurt: low cards, or cards no opposite-colour card could still need.
function isSafe(s: State, c: number) {
  const r = rankOf(c)
  if (r <= 2) return true
  const red = isRed(c)
  const opp = red ? [s.found[0]!, s.found[3]!] : [s.found[1]!, s.found[2]!]
  return opp[0]! >= r - 1 && opp[1]! >= r - 1
}

function safeMove(s: State): Move | null {
  const w = s.waste[s.waste.length - 1]
  if (w !== undefined && canFound(s, w) && isSafe(s, w)) return { t: 'w2f' }
  for (let i = 0; i < 7; i++) {
    const c = topOf(s.tableau[i]!)
    if (c !== undefined && canFound(s, c) && isSafe(s, c)) return { t: 't2f', from: i }
  }
  return null
}

function candidates(s: State, set: Settings): Candidate[] {
  const out: Candidate[] = []
  const firstEmpty = s.tableau.findIndex((c) => c.up.length === 0 && c.down.length === 0)

  // tableau -> foundation
  for (let i = 0; i < 7; i++) {
    const col = s.tableau[i]!
    const c = topOf(col)
    if (c !== undefined && canFound(s, c)) {
      out.push({ moves: [{ t: 't2f', from: i }], score: 100 + (col.up.length === 1 ? 20 + col.down.length : 0) })
    }
  }

  // waste -> foundation / tableau
  const w = s.waste[s.waste.length - 1]
  if (w !== undefined) {
    if (canFound(s, w)) out.push({ moves: [{ t: 'w2f' }], score: 90 })
    for (let j = 0; j < 7; j++) {
      const t = s.tableau[j]!
      if (t.up.length === 0 && j !== firstEmpty) continue
      if (canStack(w, topOf(t))) out.push({ moves: [{ t: 'w2t', to: j }], score: 40 })
    }
  }

  // tableau -> tableau
  for (let i = 0; i < 7; i++) {
    const src = s.tableau[i]!
    const len = src.up.length
    for (let n = 1; n <= len; n++) {
      const c = src.up[len - n]!
      let score: number
      if (n === len) {
        if (src.down.length > 0) score = 60 + src.down.length
        else if (rankOf(c) !== 13) score = 15 // empties the column
        else continue // king already at the base: pointless
      } else {
        const exposed = src.up[len - n - 1]!
        if (!canFound(s, exposed)) continue
        score = 45
      }
      for (let j = 0; j < 7; j++) {
        if (j === i) continue
        const t = s.tableau[j]!
        if (t.up.length === 0 && j !== firstEmpty) continue
        if (canStack(c, topOf(t))) out.push({ moves: [{ t: 't2t', from: i, n, to: j }], score })
      }
    }
  }

  // stock: draw k times, then play the waste top
  if (s.stock.length + s.waste.length > 0) {
    let stock = s.stock.slice()
    let waste = s.waste.slice()
    let redeals = s.redeals
    const total = stock.length + waste.length
    const maxSteps = Math.ceil(total / set.draw) * 2 + 4
    const draws: Move[] = []
    for (let step = 1; step <= maxSteps; step++) {
      if (stock.length === 0) {
        if (waste.length === 0 || (set.maxRedeals >= 0 && redeals >= set.maxRedeals)) break
        stock = waste.reverse()
        waste = []
        redeals++
      } else {
        const k = Math.min(set.draw, stock.length)
        for (let x = 0; x < k; x++) waste.push(stock.pop()!)
      }
      draws.push({ t: 'draw' })
      // back where we started: a full cycle, stop
      if (stock.length === s.stock.length && waste.length === s.waste.length) break
      const top = waste[waste.length - 1]
      if (top === undefined) continue
      const penalty = step * 0.5
      if (canFound(s, top)) out.push({ moves: [...draws, { t: 'w2f' }], score: 85 - penalty })
      for (let j = 0; j < 7; j++) {
        const t = s.tableau[j]!
        if (t.up.length === 0 && j !== firstEmpty) continue
        if (canStack(top, topOf(t))) out.push({ moves: [...draws, { t: 'w2t', to: j }], score: 35 - penalty })
      }
    }
  }

  // foundation -> tableau (rarely needed, lowest priority)
  for (let su = 0; su < 4; su++) {
    const n = s.found[su]!
    if (n < 3) continue
    const c = su * 13 + n - 1
    for (let j = 0; j < 7; j++) {
      const t = s.tableau[j]!
      if (t.up.length === 0) continue
      if (canStack(c, topOf(t))) out.push({ moves: [{ t: 'f2t', suit: su, to: j }], score: -10 })
    }
  }

  out.sort((a, b) => b.score - a.score)
  return out
}

class LimitReached extends Error {}

export function solve(start: State, set: Settings, nodeLimit = 150_000): SolveResult {
  const seen = new Set<string>()
  const path: Move[] = []
  let nodes = 0

  const search = (s: State): boolean => {
    if (isWon(s)) return true
    if (++nodes > nodeLimit) throw new LimitReached()
    const k = key(s, set)
    if (seen.has(k)) return false
    seen.add(k)

    const safe = safeMove(s)
    if (safe) {
      const ns = clone(s)
      applyMove(ns, safe, set)
      path.push(safe)
      if (search(ns)) return true
      path.pop()
      return false
    }

    for (const cand of candidates(s, set)) {
      const ns = clone(s)
      for (const m of cand.moves) applyMove(ns, m, set)
      path.push(...cand.moves)
      if (search(ns)) return true
      path.length -= cand.moves.length
    }
    return false
  }

  try {
    return search(clone(start)) ? { result: 'win', path: path.slice() } : { result: 'lose' }
  } catch (e) {
    if (e instanceof LimitReached) return { result: 'unknown' }
    throw e
  }
}
