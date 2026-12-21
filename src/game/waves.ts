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
}

export class WaveManager {
  wave = 0;
  chapter = 0;
  phase = 1;
  private spawning = false;
  private spawnQueue: EnemyKind[] = [];
  private spawnTimer = 0;
  private intermission = 1.2;
  private onWaveStart?: (info: WaveInfo) => void;
  private onBossSpawn?: (kind: EnemyKind) => void;
  private enemies: EnemyManager;

  constructor(enemies: EnemyManager) {
    this.enemies = enemies;
  }

  reset(): void {
    this.wave = 0;
    this.chapter = 0;
    this.phase = 1;
    this.spawning = false;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.intermission = 1.0;
  }

  setWaveStartCallback(cb: (info: WaveInfo) => void): void {
    this.onWaveStart = cb;
  }

  setBossSpawnCallback(cb: (kind: EnemyKind) => void): void {
    this.onBossSpawn = cb;
  }

  setPhase(phase: number): void {
    this.phase = clamp(Math.floor(phase), 1, 3);
  }

  get chapterDef() {
    return CHAPTERS[clamp(this.chapter - 1, 0, CHAPTERS.length - 1)];
  }

  get totalWaves(): number {
    return CHAPTERS.reduce((sum, c) => sum + c.waves, 0);
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    if (this.spawning) {
      this.spawnTimer -= dt;
      let budget = 3;
      while (this.spawnTimer <= 0 && this.spawnQueue.length > 0 && budget-- > 0) {
        const kind = this.spawnQueue.shift()!;
        const pos = this.pickSpawnPoint(playerPos);
        this.enemies.spawn(kind, pos.x, pos.z, this.phase > 1 && Math.random() < 0.3);
        this.spawnTimer += Math.max(0.12, 0.42 - this.phase * 0.08);
      }
      if (this.spawnQueue.length === 0) this.spawning = false;
      return;
    }

    if (this.enemies.countAlive() === 0) {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }
  }

  private startNextWave(): void {
    this.wave += 1;
    let seen = 0;
    let chapterIndex = 0;
    for (let i = 0; i < CHAPTERS.length; i++) {
      seen += CHAPTERS[i].waves;
      if (this.wave <= seen) { chapterIndex = i; break; }
      chapterIndex = i;
    }
    this.chapter = chapterIndex + 1;
    const def = CHAPTERS[chapterIndex];
    const chapterWave = this.wave - seen + def.waves;
    const boss = chapterWave === def.waves ? def.boss : undefined;

    this.spawnQueue = boss ? [boss] : this.buildWave(def.roster, chapterWave);
    this.spawning = true;
    this.spawnTimer = 0.15;
    this.intermission = 2.0;
    if (boss) this.onBossSpawn?.(boss);
    this.onWaveStart?.({
      wave: this.wave,
      chapter: this.chapter,
      totalWaves: this.totalWaves,
      title: def.title,
      boss,
      bossPhase: boss ? 1 : 0,
    });
  }

  private buildWave(roster: EnemyKind[], chapterWave: number): EnemyKind[] {
    const list: EnemyKind[] = [];
    const count = Math.min(34, 5 + this.chapter + chapterWave * 2 + this.phase);
    for (let i = 0; i < count; i++) {
      const tierBias = Math.min(roster.length - 1, Math.floor(i / Math.max(2, count / roster.length)) + (this.phase - 1));
      list.push(roster[clamp(tierBias, 0, roster.length - 1)]);
    }
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  private pickSpawnPoint(playerPos: THREE.Vector3): { x: number; z: number } {
    const limit = ARENA_HALF - 4;
    for (let i = 0; i < 30; i++) {
      const edge = Math.floor(Math.random() * 4);
      let x = 0;
      let z = 0;
      if (edge === 0) { x = randRange(-limit, limit); z = -limit; }
      else if (edge === 1) { x = randRange(-limit, limit); z = limit; }
      else if (edge === 2) { x = -limit; z = randRange(-limit, limit); }
      else { x = limit; z = randRange(-limit, limit); }
      x = clamp(x + randRange(-4, 4), -limit, limit);
      z = clamp(z + randRange(-4, 4), -limit, limit);
      const dx = x - playerPos.x;
      const dz = z - playerPos.z;
      if (dx * dx + dz * dz > 18 * 18) return { x, z };
    }
    return {
      x: clamp(-playerPos.x * 0.8, -limit, limit),
      z: clamp(-playerPos.z * 0.8, -limit, limit),
    };
  }
}
