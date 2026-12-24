// Rolling run breakdown for HUD summaries, meta telemetry and adaptive tier scoring.

export interface RunSummary {
  kills: number;
  crits: number;
  weakpointHits: number;
  shots: number;
  hits: number;
  accuracy: number;
  damageTaken: number;
  revives: number;
  bosses: number;
  maxMultiKill: number;
  adaptiveTier: number;
  durationMs: number;
}

export class RunStats {
  kills = 0;
  crits = 0;
  weakpointHits = 0;
  shots = 0;
  hits = 0;
  damageTaken = 0;
  revives = 0;
  bosses = 0;
  maxMultiKill = 0;
  peakIntensity = 0;
  private multiKill = 0;
  private multiKillTimer = 0;
  private startTime = performance.now();

  reset(): void {
    this.kills = 0;
    this.crits = 0;
    this.weakpointHits = 0;
    this.shots = 0;
    this.hits = 0;
    this.damageTaken = 0;
    this.revives = 0;
    this.bosses = 0;
    this.maxMultiKill = 0;
    this.peakIntensity = 0;
    this.multiKill = 0;
    this.multiKillTimer = 0;
    this.startTime = performance.now();
  }

  /** Returns the current multi-kill streak (2 = double, 3 = triple, ...). */
  recordKill(critical = false): number {
    this.kills += 1;
    if (critical) this.crits += 1;
    this.multiKill += 1;
    this.multiKillTimer = 2.4;
    if (this.multiKill > this.maxMultiKill) this.maxMultiKill = this.multiKill;
    return this.multiKill;
  }

  recordWeakpoint(): void {
    this.weakpointHits += 1;
    this.crits += 1;
  }

  recordShot(hit: boolean): void {
    this.shots += 1;
    if (hit) this.hits += 1;
  }

  recordDamage(amount: number): void {
    this.damageTaken += Math.max(0, Math.round(amount));
  }

  recordBoss(): void { this.bosses += 1; }
  recordRevive(): void { this.revives += 1; }
  recordIntensity(value: number): void {
    if (value > this.peakIntensity) this.peakIntensity = value;
  }

  tick(dt: number): void {
    if (this.multiKillTimer > 0) {
      this.multiKillTimer -= dt;
      if (this.multiKillTimer <= 0) this.multiKill = 0;
    }
  }

  summary(): RunSummary {
    const accuracy = this.shots > 0 ? Math.min(1, this.hits / this.shots) : 0;
    const adaptiveTier = Math.max(1, Math.min(5, 1 + Math.floor(this.peakIntensity * 4.5)));
    return {
      kills: this.kills,
      crits: this.crits,
      weakpointHits: this.weakpointHits,
      shots: this.shots,
      hits: this.hits,
      accuracy,
      damageTaken: this.damageTaken,
      revives: this.revives,
      bosses: this.bosses,
      maxMultiKill: this.maxMultiKill,
      adaptiveTier,
      durationMs: Math.max(0, Math.round(performance.now() - this.startTime)),
    };
  }
}
