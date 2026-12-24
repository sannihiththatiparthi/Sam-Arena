import * as THREE from 'three';
import { CHAPTERS, type EnemyKind } from './campaign.ts';
import { ARENA_HALF, clamp, randRange } from './types.ts';
import type { EnemyManager } from './enemies.ts';

export interface WaveInfo {
  wave: number;
  chapter: number;
  totalWaves: number;
  title: string;
  boss?: EnemyKind;
  bossPhase: number;
  director: DirectorReport;
}

export interface DirectorReport {
  intensity: number;
  pressure: 'calm' | 'adaptive' | 'surge' | 'relief';
  hazards: string[];
  rushRatio: number;
  accuracy: number;
  ttk: number;
  damageTaken: number;
}

export class WaveManager {
  wave = 0;
  chapter = 0;
  phase = 1;
  private spawning = false;
  private spawnQueue: EnemyKind[] = [];
  private spawnTimer = 0;
  private pendingBoss: EnemyKind | null = null;
  private intermission = 1.2;
  private onWaveStart?: (info: WaveInfo) => void;
  private onBossSpawn?: (kind: EnemyKind) => void;
  private enemies: EnemyManager;
  private director: DirectorReport = {
    intensity: 0, pressure: 'calm', hazards: [], rushRatio: 0.5, accuracy: 0, ttk: 0, damageTaken: 0,
  };
  private hazardTimer = 0;
  private hazardDamage = 9;

  constructor(enemies: EnemyManager) {
    this.enemies = enemies;
  }

  reset(): void {
    this.wave = 0;
    this.chapter = 0;
    this.phase = 1;
    this.spawning = false;
    this.spawnQueue = [];
    this.pendingBoss = null;
    this.spawnTimer = 0;
    this.intermission = 1.0;
    this.hazardTimer = 4;
  }

  setWaveStartCallback(cb: (info: WaveInfo) => void): void { this.onWaveStart = cb; }
  setBossSpawnCallback(cb: (kind: EnemyKind) => void): void { this.onBossSpawn = cb; }
  setDirectorReport(report: DirectorReport): void { this.director = report; }

  get isSpawning(): boolean { return this.spawning; }
  get report(): DirectorReport { return this.director; }

  /** Called by Game during playing; applies adaptive hazards with cooldown + hysteresis. */
  update(dt: number, playerPos: { x: number; z: number }, onHazard: (kind: string, damage: number) => void): void {
    if (this.hazardTimer > 0) this.hazardTimer -= dt;
    if (this.hazardTimer > 0) return;
    const hazard = this.director.hazards[0];
    if (!hazard) { this.hazardTimer = 4; return; }
    if (hazard === 'sand_vortex') {
      onHazard('sand_vortex', this.hazardDamage);
      this.hazardTimer = 6.5;
    } else if (hazard === 'pulse_beacon') {
      onHazard('pulse_beacon', this.hazardDamage + 3);
      this.hazardTimer = 7.5;
    } else if (hazard === 'ember_rain') {
      onHazard('ember_rain', this.hazardDamage + 2);
      this.hazardTimer = 5.5;
    } else {
      this.hazardTimer = 6;
    }
    void playerPos;
  }

  updateWaves(dt: number, playerPos: { x: number; z: number }): void {
    if (this.spawning) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.spawnQueue.length > 0) {
        const kind = this.spawnQueue.shift()!;
        this.spawnEnemy(kind, playerPos);
        if (kind === this.pendingBoss) {
          this.pendingBoss = null;
          this.onBossSpawn?.(kind);
        }
        this.spawnTimer = Math.max(0.22, 0.72 - this.director.intensity * 0.28);
      }
      if (this.spawnQueue.length === 0) this.spawning = false;
      return;
    }
    if (this.enemies.aliveCount > 0) return;
    this.intermission -= dt;
    if (this.intermission > 0) return;
    this.startNextWave();
  }

  private startNextWave(): void {
    this.wave += 1;
    const totalWaves = CHAPTERS.reduce((n, c) => n + c.waves + (c.boss ? 1 : 0), 0);
    let acc = 0;
    let chapterDef = CHAPTERS[CHAPTERS.length - 1];
    let isBoss = false;
    let inChapterWave = 1;
    for (const c of CHAPTERS) {
      const len = c.waves + (c.boss ? 1 : 0);
      if (this.wave <= acc + len) {
        chapterDef = c;
        inChapterWave = this.wave - acc;
        isBoss = !!c.boss && inChapterWave > c.waves;
        break;
      }
      acc += len;
    }
    this.chapter = chapterDef.id;

    const bossKind = isBoss ? chapterDef.boss : undefined;
    const info: WaveInfo = {
      wave: this.wave,
      chapter: this.chapter,
      totalWaves,
      title: chapterDef.title,
      boss: bossKind,
      bossPhase: 0,
      director: this.director,
    };
    this.onWaveStart?.(info);

    this.spawnQueue = [];
    this.pendingBoss = bossKind ?? null;
    if (bossKind) {
      this.spawnQueue.push(...this.adaptiveRoster(chapterDef.roster, chapterDef.id, inChapterWave));
      this.spawnQueue.push(bossKind);
    } else {
      const count = Math.min(14, 3 + Math.floor(this.wave * 0.55) + Math.round(this.director.intensity * 2.5));
      const roster = this.adaptiveRoster(chapterDef.roster, chapterDef.id, inChapterWave);
      for (let i = 0; i < count; i++) this.spawnQueue.push(roster[i % roster.length]);
    }

    this.spawning = true;
    this.spawnTimer = 0.2;
    this.intermission = Math.max(1.0, 2.1 - this.director.intensity * 0.8);
  }

  /** Director changes composition: aggressive play -> flankers/kamikaze; cautious play -> ranged/artillery. */
  private adaptiveRoster(base: EnemyKind[], chapter: number, waveInChapter: number): EnemyKind[] {
    const list = [...base];
    const rep = this.director;
    if (rep.intensity > 0.55 && rep.rushRatio > 0.62) {
      if (chapter >= 2) list.push('dune_bomber');
      if (chapter >= 4) list.push('sun_stalker');
      if (chapter >= 7) list.push('mirage_striker');
    } else if (rep.intensity < 0.35 || rep.rushRatio < 0.35) {
      if (chapter >= 3) list.push('tomb_spitter');
      if (chapter >= 9) list.push('pyre_mortar');
    }
    if (rep.damageTaken > 55 && rep.intensity > 0.6 && waveInChapter % 2 === 0) {
      // Relief wave: trim one high-threat slot by biasing toward base early units.
      return list.slice(0, Math.max(1, list.length - 1));
    }
    return list;
  }

  private spawnEnemy(kind: EnemyKind, playerPos: { x: number; z: number }): void {
    const minR = 18;
    const maxR = ARENA_HALF - 8;
    let x = 0;
    let z = 0;
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = randRange(minR, maxR);
      x = clamp(playerPos.x + Math.cos(a) * r, -ARENA_HALF + 5, ARENA_HALF - 5);
      z = clamp(playerPos.z + Math.sin(a) * r, -ARENA_HALF + 5, ARENA_HALF - 5);
      if (Math.hypot(x - playerPos.x, z - playerPos.z) >= minR * 0.8) break;
    }
    this.enemies.spawn(kind, new THREE.Vector3(x, 0, z));
  }
}
