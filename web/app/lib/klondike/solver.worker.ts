// Finds a random seed whose deal the solver can prove winnable with the given settings.
import { deal, type Settings } from './rules.ts'
import { solve } from './solver.ts'

self.onmessage = (e: MessageEvent<{ settings: Settings }>) => {
  const { settings } = e.data
  for (let tries = 1; tries <= 400; tries++) {
    const seed = (Math.random() * 2 ** 31) | 0
    if (solve(deal(seed), settings).result === 'win') {
      self.postMessage({ seed, tries })
      return
    }
  }
  self.postMessage({ error: 'Could not find a winnable deal, try other settings.' })
}
