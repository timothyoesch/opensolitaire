// Deals N seeds per setting, solves them, and replays every solution through the rules
// to prove the solver and the rules agree. Run: node scripts/solver-check.ts
import { applyMove, clone, deal, isLegal, isWon, type Settings } from '../app/lib/klondike/rules.ts'
import { solve } from '../app/lib/klondike/solver.ts'

const N = Number(process.argv[2] ?? 40)
const configs: Settings[] = [
  { draw: 1, maxRedeals: -1 },
  { draw: 3, maxRedeals: -1 },
  { draw: 1, maxRedeals: 0 },
  { draw: 3, maxRedeals: 2 },
]
for (const set of configs) {
  const counts = { win: 0, lose: 0, unknown: 0 }
  let ms = 0, worst = 0
  for (let seed = 1; seed <= N; seed++) {
    const t = performance.now()
    const r = solve(deal(seed), set)
    const dt = performance.now() - t
    ms += dt; worst = Math.max(worst, dt)
    counts[r.result]++
    if (r.result === 'win') {
      const s = clone(deal(seed))
      for (const m of r.path) {
        if (!isLegal(s, m, set)) throw new Error(`illegal move in solution seed=${seed} ${JSON.stringify(m)}`)
        applyMove(s, m, set)
      }
      if (!isWon(s)) throw new Error(`solution does not win seed=${seed}`)
    }
  }
  console.log(JSON.stringify(set), counts, `avg ${(ms / N).toFixed(0)}ms worst ${worst.toFixed(0)}ms`)
}
