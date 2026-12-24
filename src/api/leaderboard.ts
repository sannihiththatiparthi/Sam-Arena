export type GameMode = 'solo' | 'team';
export type LeaderboardScope = 'regional' | 'worldwide';
export type RegionCode = 'AP-South' | 'US-East' | 'EU-West';

export interface RunMetadata {
  preset?: string;
  map_seed?: number;
  map_id?: string;
  director_pressure?: string;
  director_intensity?: number;
  rush_ratio?: number;
  accuracy?: number;
  ttk?: number;
  damage_taken?: number;
  kills?: number;
  crits?: number;
  revives?: number;
  bosses?: number;
  adaptive_tier?: number;
}

export interface LeaderboardRun {
  id: string;
  handle: string;
  arena_id: string;
  mode: GameMode;
  scope: LeaderboardScope;
  region: RegionCode;
  team_members: string[];
  score: number;
  waves_cleared: number;
  duration_ms: number;
  created_at: string;
  rank?: number;
  meta?: RunMetadata | null;
}

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ??
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  'https://sam-arena-api.sannihiththatiparthi.workers.dev').replace(/\/$/, '');

const SUBMITTED_KEY = 'sam-arena-submitted-runs-v1';

function submittedKey(payload: RunPayload): string {
  // Mirrors the Worker's stable signature so client and server guards agree.
  return JSON.stringify([
    payload.arena_id ?? 'desert_ruins',
    payload.mode,
    payload.scope,
    payload.region,
    payload.handle,
    payload.team_members ?? [],
    payload.score,
    payload.waves_cleared,
    payload.duration_ms,
  ]);
}

function alreadySubmitted(payload: RunPayload): boolean {
  try {
    const raw = localStorage.getItem(SUBMITTED_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw) as string[];
    return Array.isArray(list) && list.includes(submittedKey(payload));
  } catch {
    return false;
  }
}

function markSubmitted(payload: RunPayload): void {
  try {
    const raw = localStorage.getItem(SUBMITTED_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    const key = submittedKey(payload);
    const next = Array.isArray(list) ? [...new Set([...list, key])].slice(-100) : [key];
    localStorage.setItem(SUBMITTED_KEY, JSON.stringify(next));
  } catch {
    // Duplicate guard is best-effort when storage is unavailable.
  }
}

export interface RunPayload {
  handle: string;
  arena_id?: string;
  mode: GameMode;
  scope: LeaderboardScope;
  region: RegionCode;
  team_members?: string[];
  score: number;
  waves_cleared: number;
  duration_ms: number;
  meta?: RunMetadata;
}

export interface LeaderboardQuery {
  arena_id?: string;
  mode: GameMode;
  scope: LeaderboardScope;
  region?: RegionCode;
  limit?: number;
}

export async function fetchLeaderboard(query: LeaderboardQuery): Promise<LeaderboardRun[]> {
  const params = new URLSearchParams({
    arena_id: query.arena_id ?? 'desert_ruins',
    mode: query.mode,
    scope: query.scope,
    limit: String(Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)))),
  });
  if (query.region) params.set('region', query.region);
  const res = await fetch(`${API_BASE}/api/runs?${params.toString()}`);
  if (!res.ok) throw new Error(`Leaderboard fetch failed (${res.status})`);
  const data = (await res.json()) as { runs?: LeaderboardRun[] };
  return data.runs ?? [];
}

/** Submit once per exact run signature. Subsequent calls are no-ops. */
export async function submitRun(payload: RunPayload): Promise<LeaderboardRun | null> {
  if (alreadySubmitted(payload)) return null;
  const res = await fetch(`${API_BASE}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      arena_id: payload.arena_id ?? 'desert_ruins',
      team_members: payload.team_members ?? [],
      score: Math.max(0, Math.trunc(payload.score)),
      waves_cleared: Math.max(0, Math.trunc(payload.waves_cleared)),
      duration_ms: Math.max(0, Math.trunc(payload.duration_ms)),
    }),
  });
  if (!res.ok) throw new Error(`Run submit failed (${res.status})`);
  const data = (await res.json()) as { run: LeaderboardRun };
  markSubmitted(payload);
  return data.run;
}
