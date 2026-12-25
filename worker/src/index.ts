import { neon } from '@neondatabase/serverless';
import { posthogLog, type PostHogLogEnv } from './posthogLogs';

type Phase = 'lobby' | 'playing' | 'boss' | 'victory' | 'defeat';
type Mode = 'solo' | 'team';
type Scope = 'regional' | 'worldwide';
type Region = 'AP-South' | 'US-East' | 'EU-West';
type Preset = 'desert' | 'foundry' | 'horror';

export interface Env extends PostHogLogEnv {
  DATABASE_URL: string;
  ALLOWED_ORIGIN?: string;
  ARENA_ROOMS: DurableObjectNamespace;
}

interface PlayerState {
  id: string;
  handle: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  weapon: string;
  ammo: number;
  accent: number;
  downed: boolean;
  ready: boolean;
  isHost: boolean;
}

interface RoomState {
  code: string;
  region: Region;
  phase: Phase;
  bossPhase: number;
  mapSeed: number;
  preset: Preset;
  players: PlayerState[];
}

type ClientMessage =
  | { type: 'join'; handle?: string; region?: Region; mode?: 'solo' | 'coop'; room?: string; mapSeed?: number; preset?: Preset }
  | { type: 'ready'; ready: boolean }
  | { type: 'snapshot'; snapshot: Partial<PlayerState> }
  | { type: 'phase'; phase: Phase; bossPhase?: number }
  | { type: 'event'; name: string; [k: string]: unknown };

const REGIONS: Region[] = ['AP-South', 'US-East', 'EU-West'];
const PHASES: Phase[] = ['lobby', 'playing', 'boss', 'victory', 'defeat'];

function cors(env: Env, req: Request): HeadersInit {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = (env.ALLOWED_ORIGIN ?? '*')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  const isAllowed =
    origin &&
    allowed.some((a) => a === origin || a === '*' ||
      (a.startsWith('http://localhost:') || a.startsWith('http://127.0.0.1:')));
  // Reflect allowed origins; fall back to the first configured value for blocked requests.
  const allowOrigin = allowed.includes('*') ? '*' : isAllowed ? origin : (allowed[0] ?? '*');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data: unknown, status: number, env: Env, req: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(env, req) },
  });
}

function asString(v: unknown, max = 64): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function finite(n: unknown, fallback: number): number {
  const v = typeof n === 'number' ? n : Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function intInRange(v: unknown, min: number, max: number): number | null {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function isMode(v: unknown): v is Mode {
  return v === 'solo' || v === 'team';
}
function isScope(v: unknown): v is Scope {
  return v === 'regional' || v === 'worldwide';
}
function isRegion(v: unknown): v is Region {
  return REGIONS.includes(v as Region);
}
function isPhase(v: unknown): v is Phase {
  return PHASES.includes(v as Phase);
}
function isPreset(v: unknown): v is Preset {
  return v === 'desert' || v === 'foundry' || v === 'horror';
}

/** Whitelist small scalar metadata for optional run telemetry. */
function normalizeMeta(v: unknown): Record<string, string | number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const allowed = new Set([
    'preset', 'map_seed', 'map_id',
    'director_pressure', 'director_intensity',
    'rush_ratio', 'accuracy', 'ttk', 'damage_taken',
    'kills', 'crits', 'revives', 'bosses', 'adaptive_tier',
  ]);
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(v as Record<string, unknown>)) {
    if (!allowed.has(key)) continue;
    if (typeof value === 'string') out[key] = asString(value, 40);
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = clamp(value, -1_000_000, 0xffffffff);
    if (Object.keys(out).length >= 16) break;
  }
  return out;
}

function normalizeHandle(v: unknown, fallback = 'Guest'): string {
  const h = asString(v, 24).replace(/\s+/g, ' ').trim();
  return h || fallback;
}

function normalizeRoomCode(v: unknown): string {
  const raw = asString(v, 16).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return raw.slice(0, 12) || 'LOBBY';
}

function normalizeTeamMembers(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const name = asString(item, 24).replace(/\s+/g, ' ').trim();
    if (name) out.push(name);
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeWeapon(v: unknown): string {
  const w = asString(v, 32);
  return w || 'rifle';
}

function wrapYaw(yaw: number): number {
  // Wrap to [-PI, PI] for stable client interpolation.
  const t = ((yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  return t - Math.PI;
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function makeRunSignature(input: {
  arena_id: string;
  mode: Mode;
  scope: Scope;
  region: Region;
  handle: string;
  team_members: string[];
  score: number;
  waves_cleared: number;
  duration_ms: number;
}): string {
  // Stable signature for exact duplicate detection.
  return JSON.stringify([
    input.arena_id,
    input.mode,
    input.scope,
    input.region,
    input.handle,
    input.team_members,
    input.score,
    input.waves_cleared,
    input.duration_ms,
  ]);
}

async function ensureSchema(sql: ReturnType<typeof neon>) {
  // Keep backward compatible with existing deployments.
  await sql`CREATE TABLE IF NOT EXISTS runs (
    id BIGSERIAL PRIMARY KEY,
    handle TEXT NOT NULL,
    arena_id TEXT NOT NULL DEFAULT 'desert_ruins',
    score INTEGER NOT NULL DEFAULT 0,
    waves_cleared INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'solo'`;
  await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'worldwide'`;
  await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS region TEXT NOT NULL DEFAULT 'AP-South'`;
  await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS team_members JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb`;
  await sql`CREATE TABLE IF NOT EXISTS run_signatures (
    sig TEXT PRIMARY KEY,
    run_id BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket room endpoint. Upgrade is forwarded to a Durable Object keyed by room+region.
    if (url.pathname === '/ws') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
        return new Response('Expected websocket', { status: 426 });
      }
      const room = normalizeRoomCode(url.searchParams.get('room') || 'LOBBY');
      const regionParam = url.searchParams.get('region');
      const region: Region = isRegion(regionParam) ? regionParam : 'AP-South';
      // Isolate rooms by region to avoid cross-region code collisions.
      const doId = env.ARENA_ROOMS.idFromName(`${region}:${room}`);
      const stub = env.ARENA_ROOMS.get(doId);
      return stub.fetch(request);
    }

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
        await ensureSchema(sql);
        const arenaId = asString(url.searchParams.get('arena_id') || 'desert_ruins', 40) || 'desert_ruins';
        const modeParam = url.searchParams.get('mode');
        const scopeParam = url.searchParams.get('scope');
        const regionParam = url.searchParams.get('region');
        const mode: Mode = isMode(modeParam) ? modeParam : 'solo';
        const scope: Scope = isScope(scopeParam) ? scopeParam : 'worldwide';
        const region: Region = isRegion(regionParam) ? regionParam : 'AP-South';
        const limit = clamp(intInRange(url.searchParams.get('limit') ?? 20, 1, 100) ?? 20, 1, 100);

        const rows = scope === 'regional'
          ? await sql`
              SELECT id, handle, arena_id, mode, scope, region, team_members, meta, score, waves_cleared, duration_ms, created_at,
                     ROW_NUMBER() OVER (ORDER BY score DESC, duration_ms ASC, created_at DESC, id ASC) AS rank
              FROM runs
              WHERE arena_id = ${arenaId} AND mode = ${mode} AND scope = ${scope} AND region = ${region}
              ORDER BY score DESC, duration_ms ASC, created_at DESC, id ASC
              LIMIT ${limit}
            `
          : await sql`
              SELECT id, handle, arena_id, mode, scope, region, team_members, meta, score, waves_cleared, duration_ms, created_at,
                     ROW_NUMBER() OVER (ORDER BY score DESC, duration_ms ASC, created_at DESC, id ASC) AS rank
              FROM runs
              WHERE arena_id = ${arenaId} AND mode = ${mode} AND scope = ${scope}
              ORDER BY score DESC, duration_ms ASC, created_at DESC, id ASC
              LIMIT ${limit}
            `;

        // Normalize team_members/rank for clients.
        const runs = (rows as Array<Record<string, unknown>>).map((r) => ({
          ...r,
          team_members: Array.isArray(r.team_members) ? r.team_members : [],
          meta: r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta) ? r.meta : {},
          rank: Number(r.rank),
        }));
        return json({ arena_id: arenaId, mode, scope, region, runs }, 200, env, request);
      }

      if (request.method === 'POST' && url.pathname === '/api/runs') {
        await ensureSchema(sql);
        const body = (await request.json()) as Record<string, unknown>;
        const handle = asString(body.handle, 24).replace(/\s+/g, ' ').trim();
        if (!handle) return json({ error: 'Invalid handle' }, 400, env, request);

        const arenaId = asString(body.arena_id || 'desert_ruins', 40) || 'desert_ruins';
        const mode: Mode = isMode(body.mode) ? body.mode : 'solo';
        const scope: Scope = isScope(body.scope) ? body.scope : 'worldwide';
        const region: Region = isRegion(body.region) ? body.region : 'AP-South';
        const teamMembers = normalizeTeamMembers(body.team_members);
        const meta = normalizeMeta(body.meta);

        const score = intInRange(body.score, 0, 1_000_000_000);
        const waves = intInRange(body.waves_cleared, 0, 1000);
        const duration = intInRange(body.duration_ms, 0, 7 * 24 * 60 * 60 * 1000);
        if (score === null || waves === null || duration === null) {
          return json({ error: 'Invalid run stats' }, 400, env, request);
        }

        const sig = makeRunSignature({
          arena_id: arenaId,
          mode,
          scope,
          region,
          handle,
          team_members: teamMembers,
          score,
          waves_cleared: waves,
          duration_ms: duration,
        });

        // Duplicate guard via unique signature table. Insert signature first.
        const sigRows = await sql`
          INSERT INTO run_signatures (sig) VALUES (${sig})
          ON CONFLICT (sig) DO NOTHING
          RETURNING sig
        `;
        if ((sigRows as unknown[]).length === 0) {
          posthogLog(env, ctx, request.url, 'warn', 'duplicate run rejected', { mode, scope, region });
          return json({ error: 'duplicate_run' }, 409, env, request);
        }

        const [run] = await sql`
          INSERT INTO runs (handle, arena_id, mode, scope, region, team_members, meta, score, waves_cleared, duration_ms)
          VALUES (${handle}, ${arenaId}, ${mode}, ${scope}, ${region}, ${JSON.stringify(teamMembers)}::jsonb, ${JSON.stringify(meta)}::jsonb, ${score}, ${waves}, ${duration})
          RETURNING id, handle, arena_id, mode, scope, region, team_members, meta, score, waves_cleared, duration_ms, created_at
        ` as Array<Record<string, unknown>>;

        // Best-effort: attach run_id to signature.
        try {
          await sql`UPDATE run_signatures SET run_id = ${(run as any).id} WHERE sig = ${sig}`;
        } catch {
          // ignore
        }

        // Compute rank for the inserted run within its leaderboard partition.
        const rankRows = scope === 'regional'
          ? await sql`
              SELECT COUNT(*)::int + 1 AS rank
              FROM runs
              WHERE arena_id = ${arenaId} AND mode = ${mode} AND scope = ${scope} AND region = ${region}
                AND (
                  score > ${score}
                  OR (score = ${score} AND duration_ms < ${duration})
                  OR (score = ${score} AND duration_ms = ${duration} AND created_at > ${(run as any).created_at})
                )
            `
          : await sql`
              SELECT COUNT(*)::int + 1 AS rank
              FROM runs
              WHERE arena_id = ${arenaId} AND mode = ${mode} AND scope = ${scope}
                AND (
                  score > ${score}
                  OR (score = ${score} AND duration_ms < ${duration})
                  OR (score = ${score} AND duration_ms = ${duration} AND created_at > ${(run as any).created_at})
                )
            `;
        const rank = Number((rankRows as any)[0]?.rank ?? 1);
        posthogLog(env, ctx, request.url, 'info', 'run saved to leaderboard', { mode, scope, region, waves_cleared: waves, rank });

        return json({
          run: {
            ...run,
            team_members: Array.isArray((run as any).team_members) ? (run as any).team_members : teamMembers,
            meta: (run as any).meta && typeof (run as any).meta === 'object' ? (run as any).meta : meta,
            rank,
          },
        }, 201, env, request);
      }

      return json({ error: 'Not found' }, 404, env, request);
    } catch (err) {
      // Keep response generic; duplicate guard already handled above.
      const message = err instanceof Error ? err.message : '';
      // If schema creation fails due to permissions/race in a restricted DB, still don't leak details.
      void message;
      posthogLog(env, ctx, request.url, 'error', 'api database request failed', {
        method: request.method,
        error_type: err instanceof Error ? err.name : 'unknown',
      });
      return json({ error: 'Database error' }, 500, env, request);
    }
  },
};

interface SessionAttachment {
  id: string;
  room: string;
  region: Region;
  handle: string;
  mode: 'solo' | 'coop';
}

interface SocketMeta {
  id: string;
  socket: WebSocket;
}

export class ArenaRoom {
  private state: DurableObjectState;
  private env: Env;
  private roomState: RoomState;
  private sockets = new Map<string, SocketMeta>();
  private dirty = false;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.roomState = {
      code: 'LOBBY',
      region: 'AP-South',
      phase: 'lobby',
      bossPhase: 0,
      mapSeed: 1337,
      preset: 'desert',
      players: [],
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Expected websocket', { status: 426 });
    }

    const room = normalizeRoomCode(url.searchParams.get('room') || this.roomState.code);
    const region: Region = isRegion(url.searchParams.get('region')) ? (url.searchParams.get('region') as Region) : this.roomState.region;
    const handle = normalizeHandle(url.searchParams.get('handle'), 'Guest');
    const mode = url.searchParams.get('mode') === 'coop' ? 'coop' : 'solo';

    // Lazily initialize room identity and shared map from the first connection.
    const isFirstJoiner = this.roomState.players.length === 0;
    this.roomState.code = room;
    this.roomState.region = region;
    if (isFirstJoiner) {
      const seedParam = url.searchParams.get('seed');
      const seedNum = seedParam === null ? NaN : Number(seedParam);
      this.roomState.mapSeed = Number.isFinite(seedNum) ? clamp(Math.trunc(seedNum), 0, 0xffffffff) : 1337;
      const presetParam = url.searchParams.get('preset');
      this.roomState.preset = isPreset(presetParam) ? presetParam : 'desert';
    }

    if (this.roomState.players.length >= 8) {
      posthogLog(this.env, this.state, request.url, 'warn', 'room join rejected: room full', { region });
      return new Response('Room full', { status: 403 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const id = crypto.randomUUID();
    const player: PlayerState = {
      id,
      handle,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      hp: 100,
      weapon: 'VANGUARD CARBINE',
      ammo: -1,
      accent: 0x4fd6ff,
      downed: false,
      ready: false,
      isHost: this.roomState.players.length === 0,
    };
    this.roomState.players.push(player);
    this.sockets.set(id, { id, socket: server });

    // Persist minimal attachment for debugging/restarts (best effort; state is in-memory).
    const attachment: SessionAttachment = { id, room, region, handle, mode };
    try { (server as any).serializeAttachment?.(attachment); } catch { /* noop */ }

    server.addEventListener('message', (evt: MessageEvent) => {
      this.onMessage(id, typeof evt.data === 'string' ? evt.data : '');
    });
    server.addEventListener('close', () => {
      this.onClose(id);
    });
    server.addEventListener('error', () => {
      this.onClose(id);
    });

    posthogLog(this.env, this.state, request.url, 'info', 'player joined room', {
      region,
      mode,
      player_count: this.roomState.players.length,
    });

    // Send welcome to joiner, then broadcast full state.
    this.send(server, { type: 'welcome', id, state: this.publicState() });
    this.broadcast({ type: 'state', state: this.publicState() });

    return new Response(null, { status: 101, webSocket: client });
  }

  private publicState(): RoomState {
    // Ensure host flag consistency.
    const hostId = this.roomState.players[0]?.id;
    this.roomState.players = this.roomState.players.map((p) => ({ ...p, isHost: p.id === hostId }));
    return {
      code: this.roomState.code,
      region: this.roomState.region,
      phase: this.roomState.phase,
      bossPhase: this.roomState.bossPhase,
      mapSeed: this.roomState.mapSeed,
      preset: this.roomState.preset,
      players: this.roomState.players.map((p) => ({ ...p })),
    };
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket may be dead; close handler will clean up.
    }
  }

  private broadcast(msg: unknown) {
    const text = JSON.stringify(msg);
    for (const { socket } of this.sockets.values()) {
      try {
        socket.send(text);
      } catch {
        // ignore; cleanup happens on close/error
      }
    }
  }

  private markDirty() {
    this.dirty = true;
    if (this.broadcastTimer != null) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      if (!this.dirty) return;
      this.dirty = false;
      this.broadcast({ type: 'state', state: this.publicState() });
    }, 50);
  }

  private getPlayer(id: string): PlayerState | undefined {
    return this.roomState.players.find((p) => p.id === id);
  }

  private isHost(id: string): boolean {
    return this.roomState.players[0]?.id === id;
  }

  private onMessage(id: string, raw: string) {
    if (!raw) return;
    const parsed = safeJsonParse(raw) as ClientMessage | null;
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as any).type !== 'string') {
      const meta = this.sockets.get(id);
      if (meta) this.send(meta.socket, { type: 'error', message: 'invalid_message' });
      return;
    }

    const player = this.getPlayer(id);
    if (!player) return;

    switch ((parsed as any).type) {
      case 'join': {
        // Handshake mirror for clients that send an explicit join frame after upgrade.
        // Room seed/preset are authoritative from the first joiner and never overwritten here.
        const joinHandle = normalizeHandle((parsed as any).handle, player.handle);
        if (joinHandle !== player.handle) {
          player.handle = joinHandle;
          this.markDirty();
        }
        break;
      }
      case 'ready': {
        player.ready = Boolean((parsed as any).ready);
        this.markDirty();
        break;
      }
      case 'snapshot': {
        const snap = (parsed as any).snapshot;
        if (!snap || typeof snap !== 'object') break;
        this.applySnapshot(player, snap as Partial<PlayerState>);
        // Throttled broadcast: do not send immediately per snapshot.
        this.markDirty();
        break;
      }
      case 'phase': {
        if (!this.isHost(id)) {
          // Non-host phase changes ignored.
          break;
        }
        const phase = (parsed as any).phase;
        const bossPhase = (parsed as any).bossPhase;
        if (isPhase(phase)) this.roomState.phase = phase;
        if (Number.isFinite(bossPhase)) this.roomState.bossPhase = clamp(Math.round(Number(bossPhase)), 0, 99);
        this.broadcast({ type: 'state', state: this.publicState() });
        break;
      }
      case 'event': {
        // Lightweight broadcast for synced kills, revives and squad radio chatter.
        const name = asString((parsed as any).name, 48);
        if (!name) break;
        const text = asString((parsed as any).text, 160);
        this.broadcast({ type: 'event', name, from: id, t: Date.now(), ...(text ? { text } : {}) });
        break;
      }
      default: {
        const meta = this.sockets.get(id);
        if (meta) this.send(meta.socket, { type: 'error', message: 'unknown_type' });
      }
    }
  }

  private applySnapshot(player: PlayerState, snap: Partial<PlayerState>) {
    if ('handle' in snap) player.handle = normalizeHandle((snap as any).handle, player.handle);
    if ('x' in snap) player.x = clamp(finite((snap as any).x, player.x), -80, 80);
    if ('y' in snap) player.y = clamp(finite((snap as any).y, player.y), -10, 60);
    if ('z' in snap) player.z = clamp(finite((snap as any).z, player.z), -80, 80);
    if ('yaw' in snap) player.yaw = wrapYaw(finite((snap as any).yaw, player.yaw));
    if ('pitch' in snap) player.pitch = clamp(finite((snap as any).pitch, player.pitch), -1.35, 1.35);
    if ('hp' in snap) player.hp = clamp(finite((snap as any).hp, player.hp), 0, 1000);
    if ('weapon' in snap) player.weapon = normalizeWeapon((snap as any).weapon);
    if ('ammo' in snap) player.ammo = clamp(Math.round(finite((snap as any).ammo, player.ammo)), -1, 9999);
    if ('accent' in snap) player.accent = clamp(Math.round(finite((snap as any).accent, player.accent)), 0, 0xffffff);
    if ('downed' in snap) player.downed = Boolean((snap as any).downed);
    if ('ready' in snap) player.ready = Boolean((snap as any).ready);
    // isHost/id ignored from client snapshots.
  }

  private onClose(id: string) {
    const wasHost = this.isHost(id);
    this.sockets.delete(id);
    const before = this.roomState.players.length;
    this.roomState.players = this.roomState.players.filter((p) => p.id !== id);
    if (this.roomState.players.length === before) return;

    // Reassign host naturally to first remaining player via publicState().
    if (this.roomState.players.length === 0) {
      this.roomState.phase = 'lobby';
      this.roomState.bossPhase = 0;
      this.dirty = false;
      if (this.broadcastTimer != null) { clearTimeout(this.broadcastTimer); this.broadcastTimer = null; }
      return;
    }
    // If host left, keep phase but ensure host flag updates; clients get state.
    void wasHost;
    this.broadcast({ type: 'state', state: this.publicState() });
  }
}
