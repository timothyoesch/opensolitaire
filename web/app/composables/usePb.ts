import type { State } from '~/lib/klondike/rules'
import PocketBase from 'pocketbase'

let pb: PocketBase | null = null

export interface GameRecord {
  id: string
  seed: number
  draw: 1 | 3
  max_redeals: number
  status: 'lobby' | 'playing'
  started_at: string
  next_game: string
}

export interface PlayerRecord {
  id: string
  game: string
  name: string
  foundation: number
  finished_at: string
  gave_up: boolean
  board?: State | null
}

export function usePb() {
  if (!pb) {
    const url = useRuntimeConfig().public.pbUrl || window.location.origin
    pb = new PocketBase(url)
    pb.autoCancellation(false)
  }
  return pb
}

export function savedName() {
  return localStorage.getItem('name') ?? ''
}
export function saveName(name: string) {
  localStorage.setItem('name', name)
}
export function myPlayerId(gameId: string) {
  return localStorage.getItem(`player:${gameId}`)
}
export function setMyPlayerId(gameId: string, playerId: string) {
  localStorage.setItem(`player:${gameId}`, playerId)
}
export function isHost(gameId: string) {
  return localStorage.getItem(`host:${gameId}`) === '1'
}

export async function createGame(seed: number, draw: 1 | 3, maxRedeals: number, hostName: string) {
  const pb = usePb()
  const game = await pb.collection('games').create<GameRecord>({ seed, draw, max_redeals: maxRedeals, status: 'lobby' })
  localStorage.setItem(`host:${game.id}`, '1')
  const player = await pb.collection('players').create<PlayerRecord>({ game: game.id, name: hostName, foundation: 0 })
  setMyPlayerId(game.id, player.id)
  return game
}

const AVATAR_COLORS = ['#ff8a65', '#8fd3b6', '#f2c66d', '#b7a6ff', '#7fc8f8', '#f5a3c7']
export const avatarColor = (index: number) => AVATAR_COLORS[index % AVATAR_COLORS.length]!

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0]!)
}
