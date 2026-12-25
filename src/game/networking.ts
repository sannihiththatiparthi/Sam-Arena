import posthog from 'posthog-js';
import type { LeaderboardScope, RegionCode } from '../api/leaderboard.ts';
import type { VisualPreset } from './theme.ts';

export type { LeaderboardScope, RegionCode, VisualPreset };
export type LobbyMode = 'solo' | 'coop';

export interface LobbyConfig {
  handle: string;
  region: RegionCode;
  roomCode: string;
  mode: LobbyMode;
  teamName?: string;
  preset: VisualPreset;
  mapSeed: number;
}

export interface PlayerSnapshot {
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

export type RoomPhase = 'lobby' | 'playing' | 'boss' | 'victory' | 'defeat';

export interface RoomState {
  code: string;
  region: RegionCode;
  phase: RoomPhase;
  bossPhase: number;
  mapSeed: number;
  preset: VisualPreset;
  players: PlayerSnapshot[];
}

type ServerMessage =
  | { type: 'welcome'; id: string; state: RoomState }
  | { type: 'state'; state: RoomState }
  | { type: 'event'; name: string; from: string; t: number; text?: string }
  | { type: 'error'; message?: string; error?: string };

export interface RoomEvent {
  name: string;
  from: string;
  text?: string;
}

type ClientMessage =
  | { type: 'join'; handle: string; region: RegionCode; mode: LobbyMode; room: string; mapSeed?: number; preset?: VisualPreset }
  | { type: 'ready'; ready: boolean }
  | { type: 'snapshot'; snapshot: Partial<PlayerSnapshot> }
  | { type: 'phase'; phase: RoomPhase; bossPhase?: number }
  | { type: 'event'; name: string; [k: string]: unknown };

export function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export class CoopClient {
  private ws: WebSocket | null = null;
  private config: LobbyConfig | null = null;
  private reconnectTimer: number | null = null;
  private welcomeTimer: number | null = null;
  private sendTimer = 0;
  private lastSnapshot = '';
  private _roomState: RoomState | null = null;
  private _selfId = '';
  private _connected = false;
  private _status: 'idle' | 'connecting' | 'connected' | 'error' | 'offline' = 'idle';
  private shouldReconnect = false;

  onState?: (state: RoomState) => void;
  onStatus?: (status: CoopClient['_status'], message?: string) => void;
  onEvent?: (event: RoomEvent) => void;

  get roomState(): RoomState | null { return this._roomState; }
  get selfId(): string { return this._selfId; }
  get connected(): boolean { return this._connected; }
  get status(): CoopClient['_status'] { return this._status; }

  private endpoint(): string {
    const wsEnv = ((import.meta.env.VITE_WS_URL as string | undefined) ?? '').trim();
    const roomEnv = ((import.meta.env.VITE_ROOM_URL as string | undefined) ?? '').trim(); // legacy alias
    const apiEnv = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').trim();
    const raw = wsEnv || roomEnv || apiEnv;
    const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(location.host);

    const toWsBase = (value: string): string => {
      const withProto = /^[a-z]+:/i.test(value)
        ? value
        : `${location.protocol === 'https:' ? 'https:' : 'http:'}//${value}`;
      return withProto.replace(/^http/i, 'ws').replace(/\/$/, '');
    };

    if (raw) {
      const base = toWsBase(raw);
      return base.endsWith('/ws') ? base : `${base}/ws`;
    }

    // Only use same-origin on localhost (local dev). Deployed builds must target the Worker.
    if (isLocalHost) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${location.host}/ws`;
    }

    return 'wss://sam-arena-api.sannihiththatiparthi.workers.dev/ws';
  }

  connect(config: LobbyConfig): void {
    this.disconnect();
    this.config = config;
    this.shouldReconnect = true;
    this.open();
  }

  private open(): void {
    if (!this.config) return;
    const { roomCode, region, handle, mode, mapSeed, preset } = this.config;
    const url = new URL(this.endpoint());
    url.searchParams.set('room', roomCode);
    url.searchParams.set('region', region);
    url.searchParams.set('handle', handle);
    url.searchParams.set('mode', mode);
    url.searchParams.set('seed', String(mapSeed));
    url.searchParams.set('preset', preset);

    this._status = 'connecting';
    this.onStatus?.(this._status, 'Connecting to room...');

    try {
      this.ws = new WebSocket(url.toString());
    } catch {
      this.fail('Could not open room connection; using Solo Story.');
      return;
    }

    // A proxy/dev server may accept the socket without speaking the room protocol.
    this.welcomeTimer = window.setTimeout(() => {
      if (!this.selfId) this.fail('Room did not respond; using Solo Story.');
    }, 4000);

    this.ws.onopen = () => {
      this._connected = true;
      this._status = 'connected';
      this.onStatus?.(this._status, `Connected to ${roomCode}.`);
      // Also send join payload for servers that expect a message.
      this.send({ type: 'join', handle, region, mode, room: roomCode, mapSeed, preset });
    };

    this.ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'welcome') {
        this.clearWelcomeTimer();
        // selfId survives reconnects, so this only counts the first welcome.
        if (!this._selfId) {
          posthog.capture('coop_room_joined', { region, preset, player_count: msg.state.players.length });
        }
        this._selfId = msg.id;
        this._roomState = msg.state;
        this.onState?.(this._roomState);
      } else if (msg.type === 'state') {
        this._roomState = msg.state;
        this.onState?.(this._roomState);
      } else if (msg.type === 'event') {
        this.onEvent?.({ name: msg.name, from: msg.from, text: msg.text });
      } else if (msg.type === 'error') {
        this.clearWelcomeTimer();
        this.onStatus?.('error', msg.message ?? msg.error ?? 'Room server error.');
      }
    };

    this.ws.onclose = () => {
      const wasConnected = this._connected;
      this._connected = false;
      this.clearWelcomeTimer();
      if (this.shouldReconnect && this.config) {
        this._status = wasConnected ? 'connecting' : 'error';
        this.onStatus?.(this._status, wasConnected ? 'Reconnecting...' : 'Room unavailable; using Solo Story.');
        if (!wasConnected) {
          // First connection failed: fall back, don't loop forever.
          this.fail('Room unavailable; using Solo Story.');
          return;
        }
        this.scheduleReconnect();
      }
    };

    this.ws.onerror = () => {
      // onclose will handle fallback/reconnect.
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, 1200);
  }

  private fail(message: string): void {
    this.clearWelcomeTimer();
    if (this._status === 'error' || this._status === 'offline') return;
    this._status = 'error';
    this._connected = false;
    this.shouldReconnect = false;
    this.onStatus?.(this._status, message);
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearWelcomeTimer();
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
    this._connected = false;
    this._status = 'offline';
    this._roomState = null;
    this._selfId = '';
    this.config = null;
  }

  private clearWelcomeTimer(): void {
    if (this.welcomeTimer !== null) {
      clearTimeout(this.welcomeTimer);
      this.welcomeTimer = null;
    }
  }

  send(msg: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  setReady(ready: boolean): void {
    this.send({ type: 'ready', ready });
  }

  setPhase(phase: RoomPhase, bossPhase = 0): void {
    this.send({ type: 'phase', phase, bossPhase });
  }

  broadcastEvent(name: string, payload: Record<string, unknown> = {}): void {
    this.send({ type: 'event', name, ...payload });
  }

  /** Send player snapshot at most ~20Hz. */
  update(dt: number, snapshot: Partial<PlayerSnapshot>): void {
    if (!this._connected) return;
    this.sendTimer -= dt;
    if (this.sendTimer > 0) return;
    const packed = JSON.stringify(snapshot);
    if (packed === this.lastSnapshot) {
      this.sendTimer = 0.1;
      return;
    }
    this.lastSnapshot = packed;
    this.sendTimer = 0.05;
    this.send({ type: 'snapshot', snapshot });
  }
}
