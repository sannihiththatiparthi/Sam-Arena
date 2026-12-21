import type { GameMode, LobbyConfig, RegionCode, RoomState } from './networking.ts';

export interface LobbyCallbacks {
  onEnter: (config: LobbyConfig) => void;
  onReady: (ready: boolean) => void;
  onLaunch: () => void;
  onBack: () => void;
}

/** Owns the pre-game room UI. The network layer stays independent. */
export class Lobby {
  private overlay: HTMLElement;
  private handleInput: HTMLInputElement;
  private regionSelect: HTMLSelectElement;
  private modeSelect: HTMLSelectElement;
  private codeInput: HTMLInputElement;
  private createBtn: HTMLButtonElement;
  private joinBtn: HTMLButtonElement;
  private readyBtn: HTMLButtonElement;
  private launchBtn: HTMLButtonElement;
  private backBtn: HTMLButtonElement;
  private statusEl: HTMLElement;
  private roomInfoEl: HTMLElement;
  private playersEl: HTMLElement;
  private ready = false;
  private callbacks: LobbyCallbacks;

  constructor(callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;
    this.overlay = document.getElementById('lobby-overlay')!;
    this.handleInput = document.getElementById('lobby-handle') as HTMLInputElement;
    this.regionSelect = document.getElementById('lobby-region') as HTMLSelectElement;
    this.modeSelect = document.getElementById('lobby-mode') as HTMLSelectElement;
    this.codeInput = document.getElementById('lobby-code') as HTMLInputElement;
    this.createBtn = document.getElementById('lobby-create') as HTMLButtonElement;
    this.joinBtn = document.getElementById('lobby-join') as HTMLButtonElement;
    this.readyBtn = document.getElementById('lobby-ready') as HTMLButtonElement;
    this.launchBtn = document.getElementById('lobby-launch') as HTMLButtonElement;
    this.backBtn = document.getElementById('lobby-back') as HTMLButtonElement;
    this.statusEl = document.getElementById('lobby-status')!;
    this.roomInfoEl = document.getElementById('lobby-room-info')!;
    this.playersEl = document.getElementById('lobby-players')!;

    this.handleInput.value = localStorage.getItem('sam-arena-handle') ?? 'RANGER';
    const savedRegion = localStorage.getItem('sam-arena-region') as RegionCode | null;
    if (savedRegion) this.regionSelect.value = savedRegion;

    this.createBtn.addEventListener('click', () => {
      const code = this.makeCode();
      this.codeInput.value = code;
      this.setStatus(`Room ${code} created. Share the code with your squad.`);
      this.enter();
    });
    this.joinBtn.addEventListener('click', () => {
      if (!this.codeInput.value.trim()) {
        this.setStatus('Enter a room code first.');
        return;
      }
      this.enter();
    });
    this.readyBtn.addEventListener('click', () => {
      this.setReady(!this.ready);
      this.callbacks.onReady(this.ready);
    });
    this.launchBtn.addEventListener('click', () => this.callbacks.onLaunch());
    this.backBtn.addEventListener('click', () => this.callbacks.onBack());
  }

  show(): void {
    this.overlay.classList.remove('hidden');
  }

  hide(): void {
    this.overlay.classList.add('hidden');
  }

  get isVisible(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  setReady(ready: boolean): void {
    this.ready = ready;
    this.readyBtn.textContent = ready ? 'UNREADY' : 'READY';
    this.readyBtn.classList.toggle('ready', ready);
  }

  config(): LobbyConfig {
    let team: string[] = [];
    try {
      team = JSON.parse(localStorage.getItem('sam-arena-team') ?? '[]') as string[];
    } catch {
      team = [];
    }
    return {
      mode: this.modeSelect.value as GameMode,
      region: this.regionSelect.value as RegionCode,
      handle: this.sanitizeHandle(this.handleInput.value),
      roomCode: this.codeInput.value.trim().toUpperCase().slice(0, 8) || this.makeCode(),
      teamMembers: team,
    };
  }

  setRoom(state: RoomState | null, selfId: string): void {
    if (!state) {
      this.roomInfoEl.textContent = 'No room connected';
      this.playersEl.textContent = '';
      this.setReady(false);
      return;
    }
    this.roomInfoEl.textContent = `${state.code} · ${state.region} · ${state.phase.toUpperCase()}`;
    const me = state.players.find((p) => p.id === selfId);
    if (me) this.setReady(me.ready);
    this.playersEl.textContent = state.players.length
      ? state.players.map((p) => `${p.isHost ? '★ ' : ''}${p.handle}${p.id === selfId ? ' (you)' : ''} · ${p.weapon} · ${Math.max(0, Math.ceil(p.hp))} HP${p.ready ? ' · READY' : ''}`).join('\n')
      : 'No players';
  }

  private enter(): void {
    const config = this.config();
    localStorage.setItem('sam-arena-handle', config.handle);
    localStorage.setItem('sam-arena-region', config.region);
    this.setReady(false);
    this.callbacks.onEnter(config);
  }

  private sanitizeHandle(raw: string): string {
    const cleaned = raw.replace(/[^\w\- ]/g, '').trim().slice(0, 24);
    return cleaned || 'RANGER';
  }

  private makeCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 5; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }
}
