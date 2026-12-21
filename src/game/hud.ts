import type { LeaderboardRun } from '../api/leaderboard.ts';
import { SKILLS, type SkillId } from './campaign.ts';

export class HUD {
  private hudEl: HTMLElement;
  private hpEl: HTMLElement;
  private hpFill: HTMLElement;
  private waveEl: HTMLElement;
  private scoreEl: HTMLElement;
  private weaponEl: HTMLElement;
  private ammoEl: HTMLElement;
  private hitmarkerEl: HTMLElement;
  private pickupToastEl: HTMLElement;
  private overlayEl: HTMLElement;
  private deathOverlayEl: HTMLElement;
  private deathStatsEl: HTMLElement;
  private deathHintEl: HTMLElement;
  private restartCountdownEl: HTMLElement;
  private chapterEl: HTMLElement;
  private powerupEl: HTMLElement;
  private bossPhaseEl: HTMLElement;
  private skillsEl: HTMLElement;
  private victoryEl: HTMLElement;
  private victoryStatsEl: HTMLElement;
  private startBtn: HTMLButtonElement;
  private lobbyBtn: HTMLButtonElement;
  private deathRestartBtn: HTMLButtonElement;
  private victoryRestartBtn: HTMLButtonElement;
  private slots: HTMLElement[];

  private hitmarkerTimer = 0;
  private pickupTimer = 0;

  onStart?: () => void;
  onLobby?: () => void;
  onDeathRestart?: () => void;
  onVictoryRestart?: () => void;

  constructor() {
    this.hudEl = document.getElementById('hud')!;
    this.hpEl = document.getElementById('hud-hp')!;
    this.hpFill = document.getElementById('hud-hp-fill')!;
    this.waveEl = document.getElementById('hud-wave')!;
    this.scoreEl = document.getElementById('hud-score')!;
    this.weaponEl = document.getElementById('hud-weapon')!;
    this.ammoEl = document.getElementById('hud-ammo')!;
    this.hitmarkerEl = document.getElementById('hitmarker')!;
    this.pickupToastEl = document.getElementById('pickup-toast')!;
    this.overlayEl = document.getElementById('overlay')!;
    this.deathOverlayEl = document.getElementById('death-overlay')!;
    this.deathStatsEl = document.getElementById('death-stats')!;
    this.deathHintEl = document.querySelector<HTMLElement>('#death-overlay .hint')!;
    this.restartCountdownEl = document.getElementById('restart-countdown')!;
    this.chapterEl = document.getElementById('hud-chapter')!;
    this.powerupEl = document.getElementById('hud-powerup')!;
    this.bossPhaseEl = document.getElementById('hud-boss-phase')!;
    this.skillsEl = document.getElementById('hud-skills')!;
    this.victoryEl = document.getElementById('victory-overlay')!;
    this.victoryStatsEl = document.getElementById('victory-stats')!;
    this.startBtn = document.getElementById('start-btn') as HTMLButtonElement;
    this.lobbyBtn = document.getElementById('lobby-btn') as HTMLButtonElement;
    this.deathRestartBtn = document.getElementById('death-restart') as HTMLButtonElement;
    this.victoryRestartBtn = document.getElementById('victory-restart') as HTMLButtonElement;
    this.slots = Array.from(document.querySelectorAll<HTMLElement>('.slot[data-slot]'));

    this.startBtn.addEventListener('click', () => this.onStart?.());
    this.lobbyBtn.addEventListener('click', () => this.onLobby?.());
    this.deathRestartBtn.addEventListener('click', () => this.onDeathRestart?.());
    this.victoryRestartBtn.addEventListener('click', () => this.onVictoryRestart?.());
  }

  bindStart(cb: () => void): void { this.onStart = cb; }
  bindLobby(cb: () => void): void { this.onLobby = cb; }
  bindDeathRestart(cb: () => void): void { this.onDeathRestart = cb; }
  bindVictoryRestart(cb: () => void): void { this.onVictoryRestart = cb; }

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

  showVictory(wave: number, score: number): void {
    this.overlayEl.classList.add('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.victoryEl.classList.remove('hidden');
    this.hudEl.classList.remove('hidden');
    this.victoryStatsEl.textContent = `Waves ${wave} · Score ${score}`;
  }

  showDeath(wave: number, score: number, restartIn: number): void {
    this.deathOverlayEl.classList.remove('hidden');
    this.overlayEl.classList.add('hidden');
    this.victoryEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.deathStatsEl.textContent = `Wave ${wave} · Score ${score}`;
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

  flashHitmarker(kill = false): void {
    this.hitmarkerEl.classList.add('show');
    this.hitmarkerEl.classList.toggle('kill', kill);
    this.hitmarkerTimer = 0.12;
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
  }
}
