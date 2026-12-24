import type { LeaderboardRun } from '../api/leaderboard.ts';
import { SKILLS, type SkillId } from './campaign.ts';
import type { BossStatus } from './enemies.ts';
import type { ReviveStatus, SquadMember } from './squad.ts';
import type { RunSummary } from './stats.ts';

export interface AudioLevels {
  master: number;
  sfx: number;
  music: number;
  muted: boolean;
}

export class HUD {
  private hudEl: HTMLElement;
  private hpEl: HTMLElement;
  private hpFill: HTMLElement;
  private waveEl: HTMLElement;
  private scoreEl: HTMLElement;
  private weaponEl: HTMLElement;
  private ammoEl: HTMLElement;
  private reloadEl: HTMLElement;
  private hitmarkerEl: HTMLElement;
  private pickupToastEl: HTMLElement;
  private overlayEl: HTMLElement;
  private deathOverlayEl: HTMLElement;
  private deathStatsEl: HTMLElement;
  private deathHintEl: HTMLElement;
  private deathSummaryEl: HTMLElement;
  private victorySummaryEl: HTMLElement;
  private restartCountdownEl: HTMLElement;
  private chapterEl: HTMLElement;
  private powerupEl: HTMLElement;
  private bossPhaseEl: HTMLElement;
  private directorEl: HTMLElement;
  private skillsEl: HTMLElement;
  private bossBarEl: HTMLElement;
  private bossNameEl: HTMLElement;
  private bossMetaEl: HTMLElement;
  private bossHpFill: HTMLElement;
  private bossShieldFill: HTMLElement;
  private radioBoxEl: HTMLElement;
  private radioCallsignEl: HTMLElement;
  private radioLineEl: HTMLElement;
  private radioMuteBtn: HTMLButtonElement;
  private squadEl: HTMLElement;
  private victoryEl: HTMLElement;
  private victoryStatsEl: HTMLElement;
  private startBtn: HTMLButtonElement;
  private lobbyBtn: HTMLButtonElement;
  private deathRestartBtn: HTMLButtonElement;
  private victoryRestartBtn: HTMLButtonElement;
  private masterSlider: HTMLInputElement;
  private sfxSlider: HTMLInputElement;
  private musicSlider: HTMLInputElement;
  private audioMuteBtn: HTMLButtonElement;
  private slots: HTMLElement[];

  private hitmarkerTimer = 0;
  private pickupTimer = 0;
  private radioTimer = 0;
  private lastSquadHtml = '';

  onStart?: () => void;
  onLobby?: () => void;
  onDeathRestart?: () => void;
  onVictoryRestart?: () => void;
  onRadioMute?: () => void;
  onAudioChange?: (levels: AudioLevels) => void;

  constructor() {
    this.hudEl = document.getElementById('hud')!;
    this.hpEl = document.getElementById('hud-hp')!;
    this.hpFill = document.getElementById('hud-hp-fill')!;
    this.waveEl = document.getElementById('hud-wave')!;
    this.scoreEl = document.getElementById('hud-score')!;
    this.weaponEl = document.getElementById('hud-weapon')!;
    this.ammoEl = document.getElementById('hud-ammo')!;
    this.reloadEl = document.getElementById('hud-reload')!;
    this.hitmarkerEl = document.getElementById('hitmarker')!;
    this.pickupToastEl = document.getElementById('pickup-toast')!;
    this.overlayEl = document.getElementById('overlay')!;
    this.deathOverlayEl = document.getElementById('death-overlay')!;
    this.deathStatsEl = document.getElementById('death-stats')!;
    this.deathHintEl = document.querySelector<HTMLElement>('#death-overlay .hint')!;
    this.deathSummaryEl = document.getElementById('death-summary')!;
    this.victorySummaryEl = document.getElementById('victory-summary')!;
    this.restartCountdownEl = document.getElementById('restart-countdown')!;
    this.chapterEl = document.getElementById('hud-chapter')!;
    this.powerupEl = document.getElementById('hud-powerup')!;
    this.bossPhaseEl = document.getElementById('hud-boss-phase')!;
    this.directorEl = document.getElementById('hud-director')!;
    this.skillsEl = document.getElementById('hud-skills')!;
    this.bossBarEl = document.getElementById('hud-boss-bar')!;
    this.bossNameEl = document.getElementById('boss-name')!;
    this.bossMetaEl = document.getElementById('boss-meta')!;
    this.bossHpFill = document.getElementById('boss-hp-fill')!;
    this.bossShieldFill = document.getElementById('boss-shield-fill')!;
    this.radioBoxEl = document.getElementById('hud-radio')!;
    this.radioCallsignEl = document.getElementById('radio-callsign')!;
    this.radioLineEl = document.getElementById('radio-line')!;
    this.radioMuteBtn = document.getElementById('radio-mute-btn') as HTMLButtonElement;
    this.squadEl = document.getElementById('hud-squad')!;
    this.victoryEl = document.getElementById('victory-overlay')!;
    this.victoryStatsEl = document.getElementById('victory-stats')!;
    this.startBtn = document.getElementById('start-btn') as HTMLButtonElement;
    this.lobbyBtn = document.getElementById('lobby-btn') as HTMLButtonElement;
    this.deathRestartBtn = document.getElementById('death-restart') as HTMLButtonElement;
    this.victoryRestartBtn = document.getElementById('victory-restart') as HTMLButtonElement;
    this.masterSlider = document.getElementById('vol-master') as HTMLInputElement;
    this.sfxSlider = document.getElementById('vol-sfx') as HTMLInputElement;
    this.musicSlider = document.getElementById('vol-music') as HTMLInputElement;
    this.audioMuteBtn = document.getElementById('audio-mute-btn') as HTMLButtonElement;
    this.slots = Array.from(document.querySelectorAll<HTMLElement>('.slot[data-slot]'));

    this.startBtn.addEventListener('click', () => this.onStart?.());
    this.lobbyBtn.addEventListener('click', () => this.onLobby?.());
    this.deathRestartBtn.addEventListener('click', () => this.onDeathRestart?.());
    this.victoryRestartBtn.addEventListener('click', () => this.onVictoryRestart?.());
    this.radioMuteBtn.addEventListener('click', () => this.onRadioMute?.());

    const emitAudio = () => this.onAudioChange?.(this.audioLevels());
    this.masterSlider.addEventListener('input', emitAudio);
    this.sfxSlider.addEventListener('input', emitAudio);
    this.musicSlider.addEventListener('input', emitAudio);
    this.audioMuteBtn.addEventListener('click', () => {
      this.setAudioMuted(!this.audioMuteBtn.textContent?.includes('OFF'));
      emitAudio();
    });
  }

  audioLevels(): AudioLevels {
    return {
      master: Number(this.masterSlider.value) / 100,
      sfx: Number(this.sfxSlider.value) / 100,
      music: Number(this.musicSlider.value) / 100,
      muted: Boolean(this.audioMuteBtn.textContent?.includes('OFF')),
    };
  }

  setAudioMuted(muted: boolean): void {
    this.audioMuteBtn.textContent = muted ? 'AUDIO: OFF' : 'AUDIO: ON';
  }

  setRadioMuted(muted: boolean): void {
    this.radioMuteBtn.textContent = muted ? 'RADIO: OFF' : 'RADIO: ON';
  }

  bindStart(cb: () => void): void { this.onStart = cb; }
  bindLobby(cb: () => void): void { this.onLobby = cb; }
  bindDeathRestart(cb: () => void): void { this.onDeathRestart = cb; }
  bindVictoryRestart(cb: () => void): void { this.onVictoryRestart = cb; }
  bindRadioMute(cb: () => void): void { this.onRadioMute = cb; }
  bindAudioChange(cb: (levels: AudioLevels) => void): void { this.onAudioChange = cb; }

  showMenu(): void {
    this.overlayEl.classList.remove('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.victoryEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
  }

  showPlaying(): void {
    this.overlayEl.classList.add('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.victoryEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  showVictory(wave: number, score: number, summary?: RunSummary): void {
    this.overlayEl.classList.add('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.victoryEl.classList.remove('hidden');
    this.hudEl.classList.remove('hidden');
    this.victoryStatsEl.textContent = `Waves ${wave} · Score ${score}`;
    if (summary) this.victorySummaryEl.innerHTML = summaryChips(summary);
  }

  showDeath(wave: number, score: number, restartIn: number, summary?: RunSummary): void {
    this.deathOverlayEl.classList.remove('hidden');
    this.overlayEl.classList.add('hidden');
    this.victoryEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.deathStatsEl.textContent = `Wave ${wave} · Score ${score}`;
    if (summary) this.deathSummaryEl.innerHTML = summaryChips(summary);
    this.deathHintEl.innerHTML = `Rankings settling in <span id="restart-countdown">${restartIn.toFixed(1)}</span>s...`;
    this.restartCountdownEl = document.getElementById('restart-countdown')!;
  }

  setDeathReady(): void {
    this.deathHintEl.textContent = 'Rankings ready. Review the boards or restart.';
  }

  setChapter(chapter: number, title: string): void {
    this.chapterEl.textContent = `CH ${chapter} · ${title}`;
  }

  setPowerup(text: string): void {
    this.powerupEl.textContent = text;
  }

  setBossPhase(phase: number): void {
    this.bossPhaseEl.textContent = phase > 0 ? `BOSS PHASE ${phase}/3` : '';
  }

  setBossStatus(status: BossStatus | null): void {
    if (!status) {
      this.bossBarEl.classList.add('hidden');
      return;
    }
    this.bossBarEl.classList.remove('hidden');
    this.bossNameEl.textContent = status.name;
    const pylonPart = status.pylonsTotal > 0 ? ` · PYLONS ${status.pylonsAlive}/${status.pylonsTotal}` : '';
    const staggerPart = status.stagger > 0 ? ' · STAGGERED' : '';
    this.bossMetaEl.textContent = `PHASE ${status.phase}/3${pylonPart}${staggerPart}`;
    this.bossHpFill.style.width = `${Math.max(0, Math.min(100, (status.hp / Math.max(1, status.maxHp)) * 100))}%`;
    const shieldPct = status.shieldMax > 0 ? (status.shield / status.shieldMax) * 100 : 0;
    this.bossShieldFill.style.width = `${Math.max(0, Math.min(100, shieldPct))}%`;
  }

  showQuip(line: string, callsign: string): void {
    this.radioCallsignEl.textContent = `${callsign} // RADIO`;
    this.radioLineEl.textContent = `"${line}"`;
    this.radioBoxEl.classList.add('show');
    this.radioTimer = 4.4;
  }

  setSquad(roster: SquadMember[], revive: ReviveStatus | null): void {
    if (roster.length === 0 && !revive?.target) {
      this.squadEl.classList.add('hidden');
      this.lastSquadHtml = '';
      return;
    }
    this.squadEl.classList.remove('hidden');
    const color = (n: number) => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
    const rows = roster.map((m) => {
      const status = m.downed ? 'DOWNED' : `${Math.max(0, Math.ceil(m.hp))} HP`;
      const cls = m.downed ? 'squad-row downed' : 'squad-row';
      return `<div class="${cls}"><span class="squad-chip" style="background:${color(m.accent)};color:${color(m.accent)}"></span>${m.handle}<span class="squad-hp">${status}</span></div>`;
    });
    if (revive?.target) {
      const pct = Math.round(revive.progress * 100);
      rows.push(`<div class="squad-row downed">REVIVING ${revive.target.handle} ${pct}%</div>`);
      rows.push(`<div class="squad-progress"><div style="width:${pct}%"></div></div>`);
    }
    const html = rows.join('');
    if (html !== this.lastSquadHtml) {
      this.lastSquadHtml = html;
      this.squadEl.innerHTML = html;
    }
  }

  setDirector(text: string): void {
    this.directorEl.textContent = text;
  }

  setSkills(skills: Record<SkillId, number>): void {
    const label = (id: SkillId) => `${SKILLS[id].name.split(' ')[0]} ${skills[id]}/${SKILLS[id].maxRank}`;
    this.skillsEl.textContent = (Object.keys(SKILLS) as SkillId[]).map(label).join(' · ');
  }

  setLeaderboard(mode: 'solo' | 'team', scope: 'regional' | 'worldwide', runs: LeaderboardRun[]): void {
    const selector = `[data-leaderboard="${mode}-${scope}"]`;
    const lines = runs.length
      ? runs.slice(0, 5).map((r, i) => `${i + 1}. ${r.handle} — ${r.score}`).join('\n')
      : 'No runs yet';
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      el.textContent = lines;
    }
  }

  resetLeaderboards(): void {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-leaderboard]'))) {
      el.textContent = 'Loading…';
    }
  }

  updateDeathCountdown(restartIn: number): void {
    if (this.restartCountdownEl) this.restartCountdownEl.textContent = Math.max(0, restartIn).toFixed(1);
  }

  setHP(hp: number, maxHp: number): void {
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    this.hpEl.textContent = String(Math.max(0, Math.ceil(hp)));
    this.hpFill.style.width = `${pct}%`;
    const low = pct <= 30;
    this.hpFill.classList.toggle('low', low);
    this.hpEl.classList.toggle('low', low);
  }

  setWave(wave: number): void {
    this.waveEl.textContent = String(wave);
  }

  setScore(score: number): void {
    this.scoreEl.textContent = String(score);
  }

  setWeapon(name: string, ammo: number): void {
    this.weaponEl.textContent = name;
    this.ammoEl.textContent = ammo < 0 ? '∞' : String(ammo);
  }

  setReload(text: string): void {
    this.reloadEl.textContent = text;
  }

  setActiveSlot(slot: number): void {
    for (const el of this.slots) {
      const s = Number(el.dataset.slot);
      el.classList.toggle('active', s === slot);
    }
  }

  setSlotEmpty(slot: number, empty: boolean): void {
    for (const el of this.slots) {
      if (Number(el.dataset.slot) === slot) el.classList.toggle('empty', empty);
    }
  }

  flashHitmarker(kill = false, crit = false): void {
    this.hitmarkerEl.classList.add('show');
    this.hitmarkerEl.classList.toggle('kill', kill || crit);
    this.hitmarkerTimer = crit ? 0.2 : 0.12;
  }

  showPickup(text: string): void {
    this.pickupToastEl.textContent = text;
    this.pickupToastEl.classList.add('show');
    this.pickupTimer = 1.4;
  }

  update(dt: number): void {
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) {
        this.hitmarkerEl.classList.remove('show');
        this.hitmarkerEl.classList.remove('kill');
      }
    }
    if (this.pickupTimer > 0) {
      this.pickupTimer -= dt;
      if (this.pickupTimer <= 0) this.pickupToastEl.classList.remove('show');
    }
    if (this.radioTimer > 0) {
      this.radioTimer -= dt;
      if (this.radioTimer <= 0) this.radioBoxEl.classList.remove('show');
    }
  }
}

function summaryChips(s: RunSummary): string {
  const pct = Math.round(s.accuracy * 100);
  const items = [
    `KILLS ${s.kills}`,
    `CRITS ${s.crits}`,
    `ACCURACY ${pct}%`,
    `BOSSES ${s.bosses}`,
    `REVIVES ${s.revives}`,
    `BEST STREAK ${s.maxMultiKill}x`,
    `ADAPTIVE TIER ${s.adaptiveTier}/5`,
  ];
  return items.map((t) => `<span>${t}</span>`).join('');
}
