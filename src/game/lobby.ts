import posthog from 'posthog-js';
import type { LobbyConfig, LobbyMode, RegionCode, RoomState } from './networking.ts';
import { accentForHandle } from './squad.ts';
import { THEMES, resolveTheme, type VisualPreset } from './theme.ts';
export type { VisualPreset };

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
  private presetSelect: HTMLSelectElement;
  private codeInput: HTMLInputElement;
  private createBtn: HTMLButtonElement;
  private joinBtn: HTMLButtonElement;
  private readyBtn: HTMLButtonElement;
  private launchBtn: HTMLButtonElement;
  private backBtn: HTMLButtonElement;
  private statusEl: HTMLElement;
  private loadoutEl: HTMLElement;
  private roomInfoEl: HTMLElement;
  private playersEl: HTMLElement;
  private ready = false;
  private callbacks: LobbyCallbacks;
  private lastConfig: LobbyConfig | null = null;

  constructor(callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;
    this.overlay = document.getElementById('lobby-overlay')!;
    this.handleInput = document.getElementById('lobby-handle') as HTMLInputElement;
    this.regionSelect = document.getElementById('lobby-region') as HTMLSelectElement;
    this.modeSelect = document.getElementById('lobby-mode') as HTMLSelectElement;
    this.presetSelect = document.getElementById('lobby-preset') as HTMLSelectElement;
    this.codeInput = document.getElementById('lobby-code') as HTMLInputElement;
    this.createBtn = document.getElementById('lobby-create') as HTMLButtonElement;
    this.joinBtn = document.getElementById('lobby-join') as HTMLButtonElement;
    this.readyBtn = document.getElementById('lobby-ready') as HTMLButtonElement;
    this.launchBtn = document.getElementById('lobby-launch') as HTMLButtonElement;
    this.backBtn = document.getElementById('lobby-back') as HTMLButtonElement;
    this.statusEl = document.getElementById('lobby-status')!;
    this.loadoutEl = document.getElementById('lobby-loadout')!;
    this.roomInfoEl = document.getElementById('lobby-room-info')!;
    this.playersEl = document.getElementById('lobby-players')!;

    this.handleInput.value = localStorage.getItem('sam-arena-handle') ?? 'RANGER';
    this.regionSelect.value = localStorage.getItem('sam-arena-region') ?? 'AP-South';
    this.presetSelect.value = localStorage.getItem('sam-arena-preset') ?? 'desert';

    this.createBtn.addEventListener('click', () => {
      this.codeInput.value = this.randomRoomCode();
      this.enter('create');
    });
    this.joinBtn.addEventListener('click', () => this.enter('join'));
    const refreshLoadout = () => this.syncLoadout();
    this.handleInput.addEventListener('input', refreshLoadout);
    this.modeSelect.addEventListener('change', refreshLoadout);
    this.presetSelect.addEventListener('change', refreshLoadout);
    this.syncLoadout();
    this.readyBtn.addEventListener('click', () => {
      this.ready = !this.ready;
      this.readyBtn.textContent = this.ready ? 'UNREADY' : 'READY UP';
      this.readyBtn.classList.toggle('ready', this.ready);
      this.callbacks.onReady(this.ready);
    });
    this.launchBtn.addEventListener('click', () => this.callbacks.onLaunch());
    this.backBtn.addEventListener('click', () => this.callbacks.onBack());
  }

  private randomRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  private readConfig(): LobbyConfig {
    const handle = (this.handleInput.value || 'RANGER').trim().slice(0, 18).toUpperCase() || 'RANGER';
    const region = (this.regionSelect.value as RegionCode) || 'AP-South';
    const mode = (this.modeSelect.value as LobbyMode) || 'solo';
    const preset = resolveTheme(this.presetSelect.value);
    const roomCode = (this.codeInput.value || this.randomRoomCode()).trim().toUpperCase().slice(0, 8) || this.randomRoomCode();
    const mapSeed = this.lastConfig?.roomCode === roomCode && this.lastConfig?.mapSeed
      ? this.lastConfig.mapSeed
      : Math.floor(Math.random() * 0xffffffff);
    localStorage.setItem('sam-arena-handle', handle);
    localStorage.setItem('sam-arena-region', region);
    localStorage.setItem('sam-arena-preset', preset);
    return { handle, region, mode, preset, roomCode, mapSeed, teamName: mode === 'coop' ? `SQUAD-${roomCode}` : undefined };
  }

  private enter(action: 'create' | 'join'): void {
    this.ready = false;
    this.readyBtn.textContent = 'READY UP';
    this.readyBtn.classList.remove('ready');
    const config = this.readConfig();
    this.lastConfig = config;
    this.codeInput.value = config.roomCode;
    this.setStatus(config.mode === 'coop' ? `Room ${config.roomCode} · ${config.region}` : 'Solo Story selected.');
    posthog.capture('lobby_entered', { action, mode: config.mode, region: config.region, preset: config.preset });
    this.callbacks.onEnter(config);
  }

  show(): void { this.overlay.classList.remove('hidden'); }
  hide(): void { this.overlay.classList.add('hidden'); }
  isOpen(): boolean { return !this.overlay.classList.contains('hidden'); }

  setStatus(text: string): void { this.statusEl.textContent = text; }

  /** Reflect callsign armor color, selected act and mode in the pre-game lobby. */
  syncLoadout(): void {
    const handle = (this.handleInput.value || 'RANGER').trim().slice(0, 18).toUpperCase() || 'RANGER';
    const hex = `#${accentForHandle(handle).toString(16).padStart(6, '0')}`;
    const mode = this.modeSelect.value === 'coop' ? 'CO-OP STORY' : 'SOLO STORY';
    const preset = THEMES[resolveTheme(this.presetSelect.value)];
    this.loadoutEl.innerHTML =
      `<span class="squad-chip" style="background:${hex};color:${hex}"></span>` +
      `${escapeHtml(handle)} · ${mode} · ${escapeHtml(preset.actLabel)}`;
  }

  setRoom(state: RoomState | null, selfId: string): void {
    if (!state) {
      this.roomInfoEl.textContent = 'No room connected';
      this.playersEl.textContent = 'Solo mode does not need a room.';
      this.launchBtn.disabled = false;
      return;
    }
    const me = state.players.find((p) => p.id === selfId);
    this.roomInfoEl.textContent = `ROOM ${state.code} · ${state.region} · ${state.phase.toUpperCase()} · ${state.preset.toUpperCase()} · SEED ${state.mapSeed}`;
    this.playersEl.innerHTML = state.players.length
      ? state.players.map((p) => {
          const hex = `#${(Number.isFinite(p.accent) ? p.accent : accentForHandle(p.handle)) & 0xffffff}`;
          const tag = p.downed ? 'DOWN' : p.ready ? 'READY' : 'WAIT';
          const role = p.isHost ? 'HOST' : 'CREW';
          return `<div class="lobby-player"><span class="squad-chip" style="background:${hex};color:${hex}"></span>` +
            `<span class="lobby-role">${role}</span><span>${tag}</span>` +
            `<span>${escapeHtml(p.handle)}${p.id === selfId ? ' (you)' : ''}</span></div>`;
        }).join('')
      : 'Waiting for players...';
    this.launchBtn.disabled = !me?.isHost;
  }

  config(): LobbyConfig { return this.readConfig(); }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c] ?? c);
}
