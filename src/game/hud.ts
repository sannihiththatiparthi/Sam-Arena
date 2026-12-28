// Crisp tactical HUD: angled vitals bars, compass with threat ticks, diegetic
// ammo ring / reload arc / spool meter, weapon slot strip, segmented boss bar,
// squad cards, directional damage pips, director telemetry and radio quips.
// Every legacy element id / method signature is preserved for Game + lobby.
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

export interface CompassThreat {
  /** Absolute bearing in degrees: 0 = north (-Z), 90 = east (+X). */
  bearing: number;
  kind: 'enemy' | 'boss' | 'pickup' | 'hazard' | 'objective';
}

export interface DirectorTelemetry {
  mobility: number;
  coverShare: number;
  accuracy: number;
  damageTaken: number;
  ttk: number;
  hasKills?: boolean;
}

const COMPASS_PX = 2.2; // pixels per degree (matches CSS strip scale)
const COMPASS_HALF = 192; // half of the 384px compass window
const ARC_C = 2 * Math.PI * 31; // reload arc circumference (r=31)
const COMPASS_LABELS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const COMPASS_CARDINAL = new Set([0, 90, 180, 270]);

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

function norm360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function wrapDeg(deg: number): number {
  return ((deg % 360) + 540) % 360 - 180;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c] ?? c);
}

export class HUD {
  private hudEl: HTMLElement;
  private hpEl: HTMLElement;
  private hpFill: HTMLElement;
  private hpRow: HTMLElement;
  private shieldEl: HTMLElement;
  private shieldFill: HTMLElement;
  private shieldRow: HTMLElement;
  private staminaEl: HTMLElement;
  private staminaFill: HTMLElement;
  private staminaRow: HTMLElement;
  private waveEl: HTMLElement;
  private scoreEl: HTMLElement;
  private weaponEl: HTMLElement;
  private ammoEl: HTMLElement;
  private reserveEl: HTMLElement;
  private reloadEl: HTMLElement;
  private reloadArcFill: SVGCircleElement;
  private ammoRingEl: HTMLElement;
  private spoolEl: HTMLElement;
  private spoolFill: HTMLElement;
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
  private compassStrip: HTMLElement;
  private compassThreatsEl: HTMLElement;
  private compassHeadingEl: HTMLElement;
  private damageDirsEl: HTMLElement;
  private tmMove: HTMLElement;
  private tmCover: HTMLElement;
  private tmAcc: HTMLElement;
  private tmDmg: HTMLElement;
  private tmTtk: HTMLElement;
  private tmMoveVal: HTMLElement;
  private tmCoverVal: HTMLElement;
  private tmAccVal: HTMLElement;
  private tmDmgVal: HTMLElement;
  private tmTtkVal: HTMLElement;

  private hitmarkerTimer = 0;
  private pickupTimer = 0;
  private radioTimer = 0;
  private lastSquadHtml = '';
  private lastHeading = '';
  private lastFocused = false;
  private threatPips: HTMLElement[] = [];
  private dmgDirs: Array<{ el: HTMLDivElement; timer: number }> = [];
  private readonly onFocus = (): void => {
    this.lastFocused = document.activeElement instanceof HTMLButtonElement;
  };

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
    this.hpRow = document.getElementById('hud-hp-row')!;
    this.shieldEl = document.getElementById('hud-shield')!;
    this.shieldFill = document.getElementById('hud-shield-fill')!;
    this.shieldRow = document.getElementById('hud-shield-row')!;
    this.staminaEl = document.getElementById('hud-stamina')!;
    this.staminaFill = document.getElementById('hud-stamina-fill')!;
    this.staminaRow = document.getElementById('hud-stamina-row')!;
    this.waveEl = document.getElementById('hud-wave')!;
    this.scoreEl = document.getElementById('hud-score')!;
    this.weaponEl = document.getElementById('hud-weapon')!;
    this.ammoEl = document.getElementById('hud-ammo')!;
    this.reserveEl = document.getElementById('hud-reserve')!;
    this.reloadEl = document.getElementById('hud-reload')!;
    this.reloadArcFill = document.getElementById('reload-arc-fill') as unknown as SVGCircleElement;
    this.ammoRingEl = document.getElementById('ammo-ring')!;
    this.spoolEl = document.getElementById('hud-spool')!;
    this.spoolFill = document.getElementById('hud-spool-fill')!;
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

    this.compassStrip = document.getElementById('compass-strip')!;
    this.compassThreatsEl = document.getElementById('compass-threats')!;
    this.compassHeadingEl = document.getElementById('compass-heading')!;
    this.damageDirsEl = document.getElementById('damage-dirs')!;
    this.tmMove = document.getElementById('tm-move')!;
    this.tmCover = document.getElementById('tm-cover')!;
    this.tmAcc = document.getElementById('tm-acc')!;
    this.tmDmg = document.getElementById('tm-dmg')!;
    this.tmTtk = document.getElementById('tm-ttk')!;
    this.tmMoveVal = document.getElementById('tm-move-val')!;
    this.tmCoverVal = document.getElementById('tm-cover-val')!;
    this.tmAccVal = document.getElementById('tm-acc-val')!;
    this.tmDmgVal = document.getElementById('tm-dmg-val')!;
    this.tmTtkVal = document.getElementById('tm-ttk-val')!;

    this.buildCompass();
    this.reloadArcFill.style.strokeDasharray = String(ARC_C);
    this.reloadArcFill.style.strokeDashoffset = String(ARC_C);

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

  /** Builds three back-to-back 360° compass strips for seamless wrap-around. */
  private buildCompass(): void {
    const frag = document.createDocumentFragment();
    for (const copy of [-1, 0, 1]) {
      for (let deg = 0; deg < 360; deg += 15) {
        const tick = document.createElement('span');
        const major = deg % 45 === 0;
        const cardinal = COMPASS_CARDINAL.has(deg);
        tick.className = `ctick${major ? ' major' : ''}${cardinal ? ' cardinal' : ''}${deg === 0 ? ' north' : ''}`;
        tick.style.left = `${(copy * 360 + deg) * COMPASS_PX}px`;
        if (major) {
          const label = document.createElement('b');
          label.textContent = COMPASS_LABELS[deg / 45] ?? '';
          tick.appendChild(label);
        }
        frag.appendChild(tick);
      }
    }
    this.compassStrip.appendChild(frag);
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
      if (!this.bossBarEl.classList.contains('hidden')) this.bossBarEl.classList.add('hidden');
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
      if (!this.squadEl.classList.contains('hidden')) this.squadEl.classList.add('hidden');
      this.lastSquadHtml = '';
      return;
    }
    this.squadEl.classList.remove('hidden');
    const color = (n: number) => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
    const rows = roster.map((m) => {
      const c = color(m.accent);
      const hpPct = m.downed ? 0 : Math.max(0, Math.min(100, m.hp));
      const cls = m.downed ? 'squad-row downed' : 'squad-row';
      return `<div class="${cls}" style="border-left-color:${m.downed ? '#ff5a4a' : c}">` +
        `<span class="squad-chip" style="background:${c};color:${c}"></span>` +
        `<div class="squad-body"><div class="squad-name">${escapeHtml(m.handle)}</div>` +
        `<div class="squad-bar"><div style="width:${hpPct.toFixed(0)}%;background:${c}"></div></div></div>` +
        `<span class="squad-hp">${m.downed ? 'DOWN' : Math.max(0, Math.ceil(m.hp))}</span></div>`;
    });
    if (revive?.target) {
      const pct = Math.round(Math.max(0, Math.min(1, revive.progress)) * 100);
      rows.push(
        `<div class="squad-revive"><div class="squad-row downed">` +
        `<span class="squad-chip" style="background:#7dd46c;color:#7dd46c"></span>` +
        `<div class="squad-body"><div class="squad-name">REVIVING ${escapeHtml(revive.target.handle)}</div></div>` +
        `<span class="squad-hp">${pct}%</span></div>` +
        `<div class="squad-progress"><div style="width:${pct}%"></div></div></div>`,
      );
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

  /** Rolling playstyle meters surfaced bottom-right (speed/cover/accuracy/damage/TTK). */
  setDirectorTelemetry(t: DirectorTelemetry): void {
    const move = clamp01(t.mobility / 15);
    const cover = clamp01(t.coverShare);
    const acc = clamp01(t.accuracy);
    const dmg = clamp01(t.damageTaken / 120);
    const hasKills = t.hasKills ?? t.ttk < 11.9;
    const ttk = hasKills ? clamp01(1 - (t.ttk - 1.5) / 10.5) : 0;
    this.tmMove.style.width = `${(move * 100).toFixed(1)}%`;
    this.tmCover.style.width = `${(cover * 100).toFixed(1)}%`;
    this.tmAcc.style.width = `${(acc * 100).toFixed(1)}%`;
    this.tmDmg.style.width = `${(dmg * 100).toFixed(1)}%`;
    this.tmTtk.style.width = `${(ttk * 100).toFixed(1)}%`;
    this.tmMoveVal.textContent = `${t.mobility.toFixed(1)}`;
    this.tmCoverVal.textContent = `${Math.round(cover * 100)}%`;
    this.tmAccVal.textContent = `${Math.round(acc * 100)}%`;
    this.tmDmgVal.textContent = String(Math.round(t.damageTaken));
    this.tmTtkVal.textContent = hasKills ? `${t.ttk.toFixed(1)}s` : '—';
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
    const pct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    this.hpEl.textContent = String(Math.max(0, Math.ceil(hp)));
    this.hpFill.style.width = `${pct}%`;
    const low = pct <= 30;
    this.hpFill.classList.toggle('low', low);
    this.hpEl.classList.toggle('low', low);
    this.hpRow.classList.toggle('critical', pct <= 15);
  }

  setShield(shield: number, maxShield: number): void {
    const pct = maxShield > 0 ? clamp01(shield / maxShield) : 0;
    this.shieldEl.textContent = String(Math.max(0, Math.ceil(shield)));
    this.shieldFill.style.width = `${pct * 100}%`;
    this.shieldRow.classList.toggle('empty', pct <= 0.001);
  }

  setStamina(pct: number, sprinting = false): void {
    const p = clamp01(pct);
    this.staminaFill.style.width = `${p * 100}%`;
    this.staminaEl.textContent = String(Math.round(p * 100));
    this.staminaRow.classList.toggle('exhausted', p < 0.2);
    this.staminaRow.classList.toggle('sprinting', sprinting);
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
    const empty = ammo === 0;
    this.ammoEl.classList.toggle('low', empty);
    this.ammoRingEl.classList.toggle('empty', empty);
  }

  /** Reserve counter, plasma spool level (0..1) and reload arc progress (null = idle). */
  setWeaponMeta(reserve: number, spool: number, reloadProgress: number | null): void {
    this.reserveEl.textContent = reserve < 0 ? '/ ∞' : `/ ${Math.max(0, Math.floor(reserve))}`;
    const sp = clamp01(spool);
    this.spoolFill.style.width = `${(sp * 100).toFixed(1)}%`;
    this.spoolEl.classList.toggle('active', sp > 0.02);
    if (reloadProgress === null) {
      this.reloadArcFill.style.strokeDashoffset = String(ARC_C);
      this.ammoRingEl.classList.remove('reloading');
    } else {
      const p = clamp01(reloadProgress);
      this.reloadArcFill.style.strokeDashoffset = String(ARC_C * (1 - p));
      this.ammoRingEl.classList.add('reloading');
    }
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

  /** Update compass heading strip + pooled threat pips. yawRad is the camera yaw. */
  setCompass(yawRad: number, threats: readonly CompassThreat[] = []): void {
    const heading = norm360((-yawRad * 180) / Math.PI);
    const x = -(360 + heading) * COMPASS_PX + COMPASS_HALF;
    this.compassStrip.style.transform = `translate3d(${x.toFixed(2)}px,0,0)`;
    const hdg = String(Math.round(heading) % 360).padStart(3, '0');
    if (hdg !== this.lastHeading) {
      this.lastHeading = hdg;
      this.compassHeadingEl.textContent = hdg;
    }
    let used = 0;
    for (const t of threats) {
      const rel = wrapDeg(t.bearing - heading);
      if (Math.abs(rel) > 84) continue;
      if (used >= 20) break;
      let pip = this.threatPips[used];
      if (!pip) {
        pip = document.createElement('span');
        pip.className = 'threat-pip';
        this.compassThreatsEl.appendChild(pip);
        this.threatPips.push(pip);
      }
      const left = COMPASS_HALF + rel * COMPASS_PX;
      pip.style.left = `${left.toFixed(1)}px`;
      const cls = `threat-pip on ${t.kind}`;
      if (pip.className !== cls) pip.className = cls;
      used += 1;
    }
    for (let i = used; i < this.threatPips.length; i++) {
      const pip = this.threatPips[i];
      if (pip.className !== 'threat-pip') pip.className = 'threat-pip';
    }
  }

  /** Flash a red arc on the screen-center ring at a relative bearing (0 = front, +90 = right). */
  showDamageDirection(relDeg: number): void {
    if (!Number.isFinite(relDeg)) return;
    let slot = this.dmgDirs.find((d) => d.timer <= 0);
    if (!slot) {
      if (this.dmgDirs.length < 6) {
        const el = document.createElement('div');
        el.className = 'dmg-dir';
        this.damageDirsEl.appendChild(el);
        slot = { el, timer: 0 };
        this.dmgDirs.push(slot);
      } else {
        slot = this.dmgDirs.reduce((a, b) => (a.timer <= b.timer ? a : b));
      }
    }
    slot.el.style.setProperty('--a', `${Math.round(relDeg)}deg`);
    slot.el.classList.remove('show');
    // Force a reflow so the fade-in restarts when the same pooled element is reused.
    void slot.el.offsetWidth;
    slot.el.classList.add('show');
    slot.timer = 1.2;
  }

  flashHitmarker(kill = false, crit = false): void {
    this.hitmarkerEl.classList.add('show');
    this.hitmarkerEl.classList.toggle('kill', kill);
    this.hitmarkerEl.classList.toggle('crit', crit && !kill);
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
        this.hitmarkerEl.classList.remove('crit');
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
    for (const d of this.dmgDirs) {
      if (d.timer > 0) {
        d.timer -= dt;
        if (d.timer <= 0) d.el.classList.remove('show');
      }
    }
    void this.lastFocused;
    void this.onFocus;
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
