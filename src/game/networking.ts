// Lightweight co-op room client. Falls back cleanly to Solo Story if offline.

export type RegionCode = 'AP-South' | 'US-East' | 'EU-West';
export type GameMode = 'solo' | 'coop';

export interface LobbyConfig {
  mode: GameMode;
  region: RegionCode;
  handle: string;
  roomCode: string;
  teamMembers: string[];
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
  ready: boolean;
  isHost: boolean;
}

export interface RoomState {
  code: string;
  region: RegionCode;
  phase: 'lobby' | 'playing' | 'boss' | 'victory' | 'defeat';
  bossPhase: number;
  players: PlayerSnapshot[];
}

type ServerMessage =
  | { type: 'welcome'; id: string; state: RoomState }
  | { type: 'state'; state: RoomState }
  | { type: 'event'; name: string; from: string; t: number }
  | { type: 'error'; message?: string; error?: string };

export class CoopClient {
  status: 'offline' | 'connecting' | 'connected' | 'error' = 'offline';
  selfId = '';
  state: RoomState | null = null;
  onState?: (state: RoomState) => void;
  onStatus?: (status: CoopClient['status'], message?: string) => void;

  private ws: WebSocket | null = null;
  private config: LobbyConfig | null = null;
  private reconnectTimer: number | null = null;
  private welcomeTimer: number | null = null;
  private sendTimer = 0;
  private latest: Omit<PlayerSnapshot, 'id' | 'handle' | 'ready' | 'isHost'> = {
    x: 0, y: 1.7, z: 14, yaw: Math.PI, pitch: 0, hp: 100, weapon: 'rifle', ammo: -1,
  };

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
    this.status = 'connecting';
    this.onStatus?.(this.status);
    try {
      const url = new URL(this.endpoint());
      url.searchParams.set('room', config.roomCode);
      url.searchParams.set('region', config.region);
      url.searchParams.set('handle', config.handle);
      url.searchParams.set('mode', config.mode);
      if (config.teamMembers.length) url.searchParams.set('team', config.teamMembers.join(','));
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
      this.status = 'connected';
      this.onStatus?.(this.status);
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.type === 'welcome') {
          this.clearWelcomeTimer();
          this.selfId = msg.id;
          this.state = msg.state;
          this.onState?.(this.state);
        } else if (msg.type === 'state') {
          this.state = msg.state;
          this.onState?.(this.state);
        } else if (msg.type === 'error') {
          this.clearWelcomeTimer();
          this.onStatus?.('error', msg.message ?? msg.error ?? 'Room server error.');
        }
      } catch {
        this.onStatus?.('error', 'Bad packet from room server.');
      }
    };
    this.ws.onerror = () => this.fail('Room server unavailable; using Solo Story.');
    this.ws.onclose = () => {
      if (this.status === 'connected') this.fail('Disconnected from room; using Solo Story.');
    };
  }

  disconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearWelcomeTimer();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.close();
    }
    this.status = 'offline';
    this.state = null;
    this.selfId = '';
    this.config = null;
  }

  setReady(ready: boolean): void {
    this.send({ type: 'ready', ready });
  }

  setPhase(phase: RoomState['phase'], bossPhase = 0): void {
    this.send({ type: 'phase', phase, bossPhase });
  }

  updateSnapshot(snapshot: Partial<Omit<PlayerSnapshot, 'id' | 'handle' | 'ready' | 'isHost'>>): void {
    Object.assign(this.latest, snapshot);
  }

  tick(dt: number): void {
    if (this.status !== 'connected' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendTimer -= dt;
    if (this.sendTimer > 0) return;
    this.sendTimer = 1 / 20;
    this.send({ type: 'snapshot', snapshot: this.latest });
  }

  broadcastEvent(name: string): void {
    this.send({ type: 'event', name });
  }

  private send(message: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  private clearWelcomeTimer(): void {
    if (this.welcomeTimer !== null) {
      clearTimeout(this.welcomeTimer);
      this.welcomeTimer = null;
    }
  }

  private fail(message: string): void {
    this.clearWelcomeTimer();
    if (this.status === 'error' || this.status === 'offline') return;
    this.status = 'error';
    this.onStatus?.(this.status, message);
    if (this.config) {
      const config = this.config;
      this.reconnectTimer = window.setTimeout(() => {
        if (this.config === config) this.connect(config);
      }, 5000);
    }
  }
}

export function randomRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}
