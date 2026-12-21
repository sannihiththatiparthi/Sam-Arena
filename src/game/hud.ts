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
  private restartCountdownEl: HTMLElement;
  private startBtn: HTMLButtonElement;
  private slots: HTMLElement[];

  private hitmarkerTimer = 0;
  private pickupTimer = 0;

  onStart?: () => void;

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
    this.restartCountdownEl = document.getElementById('restart-countdown')!;
    this.startBtn = document.getElementById('start-btn') as HTMLButtonElement;
    this.slots = Array.from(document.querySelectorAll<HTMLElement>('.slot[data-slot]'));

    this.startBtn.addEventListener('click', () => {
      this.onStart?.();
    });
  }

  bindStart(cb: () => void): void {
    this.onStart = cb;
  }

  showMenu(): void {
    this.overlayEl.classList.remove('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
  }

  showPlaying(): void {
    this.overlayEl.classList.add('hidden');
    this.deathOverlayEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  showDeath(wave: number, score: number, restartIn: number): void {
    this.deathOverlayEl.classList.remove('hidden');
    this.overlayEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.deathStatsEl.textContent = `Wave ${wave}  ·  Score ${score}`;
    this.restartCountdownEl.textContent = restartIn.toFixed(1);
  }

  updateDeathCountdown(restartIn: number): void {
    this.restartCountdownEl.textContent = Math.max(0, restartIn).toFixed(1);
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
      if (this.pickupTimer <= 0) {
        this.pickupToastEl.classList.remove('show');
      }
    }
  }
}
