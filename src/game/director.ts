import { clamp } from './types.ts';

export interface DirectorSample {
  shotsFired: number;
  shotsHit: number;
  kills: number;
  damageTaken: number;
  moveDistance: number;
  coverTime: number;
  rushTime: number;
  elapsed: number;
}

export interface DirectorOutput {
  intensity: number;
  pressure: 'calm' | 'adaptive' | 'surge' | 'relief';
  hazards: string[];
  rushRatio: number;
  accuracy: number;
  ttk: number;
  damageTaken: number;
  band: number;
  /** Smoothed movement speed in arena units/sec. */
  mobility: number;
  /** Fraction of sampled time spent holding cover. */
  coverShare: number;
  /** Kills observed in the rolling window. */
  kills: number;
}

/** Rolling playstyle metrics with hysteresis + cooldowns so waves shift gradually. */
export class AdaptiveDirector {
  private window: DirectorSample[] = [];
  private sample: DirectorSample = this.blank();
  private band = 0; // 0 calm, 1 adaptive, 2 surge, -1 relief
  private lastShift = -30;
  private elapsed = 0;

  private blank(): DirectorSample {
    return { shotsFired: 0, shotsHit: 0, kills: 0, damageTaken: 0, moveDistance: 0, coverTime: 0, rushTime: 0, elapsed: 0 };
  }

  reset(): void {
    this.window = [];
    this.sample = this.blank();
    this.band = 0;
    this.lastShift = -30;
    this.elapsed = 0;
  }

  recordShot(hit: boolean): void { this.sample.shotsFired++; if (hit) this.sample.shotsHit++; }
  recordKill(): void { this.sample.kills++; }
  recordDamage(amount: number): void { this.sample.damageTaken += Math.max(0, amount); }
  recordMovement(distance: number, nearCover: boolean, sprinting: boolean): void {
    this.sample.moveDistance += Math.max(0, distance);
    if (sprinting && distance > 0.01) this.sample.rushTime += 1 / 60;
    if (nearCover && distance < 0.05) this.sample.coverTime += 1 / 60;
  }

  tick(dt: number): DirectorOutput {
    this.elapsed += dt;
    this.sample.elapsed += dt;
    if (this.sample.elapsed >= 2.0) {
      this.window.push(this.sample);
      if (this.window.length > 6) this.window.shift();
      this.sample = this.blank();
    }
    return this.evaluate();
  }

  evaluate(): DirectorOutput {
    const agg = this.blank();
    for (const s of this.window) {
      agg.shotsFired += s.shotsFired;
      agg.shotsHit += s.shotsHit;
      agg.kills += s.kills;
      agg.damageTaken += s.damageTaken;
      agg.moveDistance += s.moveDistance;
      agg.coverTime += s.coverTime;
      agg.rushTime += s.rushTime;
      agg.elapsed += s.elapsed;
    }
    agg.elapsed += this.sample.elapsed;
    agg.shotsFired += this.sample.shotsFired;
    agg.shotsHit += this.sample.shotsHit;
    agg.kills += this.sample.kills;
    agg.damageTaken += this.sample.damageTaken;
    agg.moveDistance += this.sample.moveDistance;
    agg.coverTime += this.sample.coverTime;
    agg.rushTime += this.sample.rushTime;

    const accuracy = agg.shotsFired > 0 ? clamp(agg.shotsHit / agg.shotsFired, 0, 1) : 0;
    const mobility = agg.moveDistance / Math.max(1, agg.elapsed);
    const rushRaw = (agg.rushTime + mobility * 0.06) / Math.max(0.1, agg.rushTime + agg.coverTime + mobility * 0.06 + 0.4);
    const rushRatio = clamp(rushRaw, 0, 1);
    const ttk = agg.kills > 0 ? clamp(agg.elapsed / agg.kills, 0, 30) : 12;
    const damageTaken = agg.damageTaken;

    // Score combines aggression, precision, and survivability.
    const score = rushRatio * 0.32 + accuracy * 0.32 + clamp((12 - ttk) / 12, 0, 1) * 0.22 + clamp((60 - damageTaken) / 60, 0, 1) * 0.14;
    let desired = this.band;
    if (damageTaken > 75 && this.elapsed - this.lastShift > 8) desired = -1;
    else if (score > 0.62) desired = 2;
    else if (score > 0.38) desired = 1;
    else desired = 0;

    // Hysteresis: require a margin and a cooldown before shifting bands.
    const margin = desired > this.band ? 0.06 : 0.09;
    const scoreGap = Math.abs(score - (this.band === 2 ? 0.56 : this.band === 1 ? 0.34 : 0.2));
    if (desired !== this.band && this.elapsed - this.lastShift >= 9 && (scoreGap >= margin || desired === -1)) {
      this.band = desired;
      this.lastShift = this.elapsed;
    }

    const intensity = clamp(this.band === -1 ? 0.15 : this.band === 2 ? 0.85 : this.band === 1 ? 0.5 : 0.25, 0, 1);
    const pressure = this.band === -1 ? 'relief' : this.band === 2 ? 'surge' : this.band === 1 ? 'adaptive' : 'calm';
    const hazards: string[] = [];
    if (this.band === 2) hazards.push(rushRatio > 0.6 ? 'sand_vortex' : 'pulse_beacon');
    else if (this.band === 1 && accuracy > 0.45) hazards.push('ember_rain');

    const coverShare = clamp(agg.coverTime / Math.max(0.1, agg.elapsed), 0, 1);
    return { intensity, pressure, hazards, rushRatio, accuracy, ttk, damageTaken, band: this.band, mobility, coverShare, kills: agg.kills };
  }

  metadata(): Record<string, number | string> {
    const out = this.evaluate();
    return {
      director_pressure: out.pressure,
      director_intensity: Number(out.intensity.toFixed(2)),
      rush_ratio: Number(out.rushRatio.toFixed(2)),
      accuracy: Number(out.accuracy.toFixed(2)),
      ttk: Number(out.ttk.toFixed(2)),
      damage_taken: Math.round(out.damageTaken),
    };
  }
}
