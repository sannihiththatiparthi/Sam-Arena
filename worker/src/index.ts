import { neon } from '@neondatabase/serverless';

export interface Env {
  DATABASE_URL: string;
  ALLOWED_ORIGIN?: string;
}

function cors(env: Env, req: Request): HeadersInit {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = env.ALLOWED_ORIGIN ?? '*';
  const allowOrigin =
    allowed === '*' || origin.startsWith('http://localhost:') ? origin || allowed : allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

function json(data: unknown, status: number, env: Env, req: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(env, req) },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }
    if (!env.DATABASE_URL) {
      return json({ error: 'DATABASE_URL missing' }, 500, env, request);
    }
    const sql = neon(env.DATABASE_URL);
    try {
      if (request.method === 'GET' && url.pathname === '/api/health') {
        await sql`SELECT 1`;
        return json({ ok: true, service: 'sam-arena-api' }, 200, env, request);
      }
      if (request.method === 'GET' && url.pathname === '/api/runs') {
        const arenaId = (url.searchParams.get('arena_id') ?? 'desert_ruins').slice(0, 40);
        const rows = await sql`
          SELECT id, handle, arena_id, score, waves_cleared, duration_ms, created_at
          FROM runs
          WHERE arena_id = ${arenaId}
          ORDER BY score DESC, waves_cleared DESC
          LIMIT 20
        `;
        return json({ arena_id: arenaId, runs: rows }, 200, env, request);
      }
      if (request.method === 'POST' && url.pathname === '/api/runs') {
        const body = (await request.json()) as Record<string, unknown>;
        const handle =
          typeof body.handle === 'string' && body.handle.trim()
            ? body.handle.trim().slice(0, 24)
            : 'Guest';
        const arenaId =
          typeof body.arena_id === 'string' && body.arena_id.trim()
            ? body.arena_id.trim().slice(0, 40)
            : 'desert_ruins';
        const score = Number(body.score);
        const waves = Number(body.waves_cleared);
        const duration = Number(body.duration_ms);
        if (![score, waves, duration].every((n) => Number.isInteger(n) && n >= 0)) {
          return json({ error: 'Invalid run stats' }, 400, env, request);
        }
        const [run] = await sql`
          INSERT INTO runs (handle, arena_id, score, waves_cleared, duration_ms)
          VALUES (${handle}, ${arenaId}, ${score}, ${waves}, ${duration})
          RETURNING id, handle, arena_id, score, waves_cleared, duration_ms, created_at
        `;
        return json({ run }, 201, env, request);
      }
      return json({ error: 'Not found' }, 404, env, request);
    } catch {
      return json({ error: 'Database error' }, 500, env, request);
    }
  },
};