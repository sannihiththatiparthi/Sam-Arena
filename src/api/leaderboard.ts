export interface LeaderboardRun {
  id: string;
  handle: string;
  arena_id: string;
  score: number;
  waves_cleared: number;
  duration_ms: number;
  created_at: string;
}

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'https://sam-arena-api.sannihiththatiparthi.workers.dev';

export async function fetchLeaderboard(
  arenaId = 'desert_ruins',
  limit = 20,
): Promise<LeaderboardRun[]> {
  const url = `${API_BASE}/api/runs?arena_id=${encodeURIComponent(arenaId)}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Leaderboard fetch failed (${res.status})`);
  const data = (await res.json()) as { runs?: LeaderboardRun[] };
  return data.runs ?? [];
}

export async function submitRun(payload: {
  handle: string;
  arena_id?: string;
  score: number;
  waves_cleared: number;
  duration_ms: number;
}): Promise<LeaderboardRun> {
  const res = await fetch(`${API_BASE}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      handle: payload.handle,
      arena_id: payload.arena_id ?? 'desert_ruins',
      score: Math.max(0, Math.trunc(payload.score)),
      waves_cleared: Math.max(0, Math.trunc(payload.waves_cleared)),
      duration_ms: Math.max(0, Math.trunc(payload.duration_ms)),
    }),
  });
  if (!res.ok) throw new Error(`Run submit failed (${res.status})`);
  const data = (await res.json()) as { run: LeaderboardRun };
  return data.run;
}