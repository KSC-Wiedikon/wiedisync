import { kscwApi } from '../../lib/api'

export type StreamState = 'stopped' | 'starting' | 'live' | 'waiting' | 'retrying'
export type Quality = '1080p' | '720p'

export interface StreamStatus {
  state: StreamState
  detail: string | null
  camera: 'test' | 'gopro' | 'connected' | null
  sound: boolean
  overlay: 'on' | 'loading' | 'unreachable' | 'lost' | 'off' | null
  overlaySource: string | null
  fps: number | null
  mbit: number | null
  since: number | null
  title: string | null
  quality: Quality | null
  autoTitle: boolean
  ytConnected: boolean
  game: { date: string | null; home: string | null; away: string | null } | null
}

export interface StreamGame {
  id: number
  date: string
  time: string | null
  home_team: string
  away_team: string
  team_name: string | null
  sport: 'volleyball' | 'basketball' | null
  league: string | null
  type: string | null
  canStart: boolean
}

export interface UpcomingGame {
  id: number
  date: string
  time: string | null
  home_team: string
  away_team: string
  team_name: string | null
  sport: 'volleyball' | 'basketball' | null
  livestream_url: string | null
  canSchedule: boolean
}

export interface LivestreamData {
  status: StreamStatus | null
  piError: { code: string; error: string } | null
  canControl: boolean
  games: StreamGame[]
  upcoming: UpcomingGame[]
}

export const fetchLivestream = () => kscwApi<LivestreamData>('/livestream')
export const startLivestream = (gameId: number, quality: Quality) =>
  kscwApi<{ ok: true }>('/livestream/start', { method: 'POST', body: { gameId, quality } })
export const stopLivestream = () => kscwApi<{ ok: true }>('/livestream/stop', { method: 'POST' })
export const reconnectScore = () => kscwApi<{ ok: true }>('/livestream/score', { method: 'POST' })
export const scheduleLivestream = (gameId: number, showOnWebsite: boolean) =>
  kscwApi<{ ok: true; livestream_url: string }>('/livestream/schedule', { method: 'POST', body: { gameId, showOnWebsite } })

export interface RtmpInfo {
  platform: string | null
  server: string | null
  serverAlt: string | null
  key: string
  piState: StreamState | null
}
/** The stream key — a secret. Kept only in component state while the section is open; never logged. */
export const fetchRtmp = () => kscwApi<RtmpInfo>('/livestream/rtmp')
