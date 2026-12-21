import * as THREE from 'three';
import { ARENA_HALF, clamp, randRange } from './types.ts';
import type { EnemyManager } from './enemies.ts';

export class WaveManager {
  wave = 0;
  private spawning = false;
  private spawnQueue: ('rusher' | 'spitter' | 'tank')[] = [];
  private spawnTimer = 0;
  private intermission = 1.5;
  private onWaveStart?: (wave: number) => void;
  private enemies: EnemyManager;

  constructor(enemies: EnemyManager) {
    this.enemies = enemies;
  }

  reset(): void {
    this.wave = 0;
    this.spawning = false;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.intermission = 1.0;
  }

  setWaveStartCallback(cb: (wave: number) => void): void {
    this.onWaveStart = cb;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    if (this.spawning) {
      this.spawnTimer -= dt;
      while (this.spawnTimer <= 0 && this.spawnQueue.length > 0) {
        const kind = this.spawnQueue.shift()!;
        const pos = this.pickSpawnPoint(playerPos);
        this.enemies.spawn(kind, pos.x, pos.z);
        this.spawnTimer += 0.35;
      }
      if (this.spawnQueue.length === 0) {
        this.spawning = false;
      }
      return;
    }

    // When all enemies are dead, start next wave after a short pause
    if (this.enemies.countAlive() === 0) {
      this.intermission -= dt;
      if (this.intermission <= 0) {
        this.startNextWave();
      }
    }
  }

  private startNextWave(): void {
    this.wave += 1;
    this.spawnQueue = this.buildWave(this.wave);
    this.spawning = true;
    this.spawnTimer = 0.2;
    this.intermission = 2.0;
    this.onWaveStart?.(this.wave);
  }

  private buildWave(wave: number): ('rusher' | 'spitter' | 'tank')[] {
    const list: ('rusher' | 'spitter' | 'tank')[] = [];
    const rusherCount = 4 + Math.floor(wave * 1.8);
    const spitterCount = Math.floor(wave * 0.9);
    const tankCount = Math.floor(Math.max(0, wave - 1) * 0.6);

    for (let i = 0; i < rusherCount; i++) list.push('rusher');
    for (let i = 0; i < spitterCount; i++) list.push('spitter');
    for (let i = 0; i < tankCount; i++) list.push('tank');

    // Shuffle
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  private pickSpawnPoint(playerPos: THREE.Vector3): { x: number; z: number } {
    const margin = 3;
    const limit = ARENA_HALF - margin;
    for (let i = 0; i < 30; i++) {
      // Spawn along edges / arena area but away from player
      const edge = Math.floor(Math.random() * 4);
      let x = 0;
      let z = 0;
      if (edge === 0) { x = randRange(-limit, limit); z = -limit; }
      else if (edge === 1) { x = randRange(-limit, limit); z = limit; }
      else if (edge === 2) { x = -limit; z = randRange(-limit, limit); }
      else { x = limit; z = randRange(-limit, limit); }

      // jitter inward a bit
      x = clamp(x + randRange(-3, 3), -limit, limit);
      z = clamp(z + randRange(-3, 3), -limit, limit);

      const dx = x - playerPos.x;
      const dz = z - playerPos.z;
      if (dx * dx + dz * dz > 14 * 14) {
        return { x, z };
      }
    }
    // fallback: opposite side from player
    return {
      x: Math.max(-limit, Math.min(limit, -playerPos.x * 0.8)),
      z: Math.max(-limit, Math.min(limit, -playerPos.z * 0.8)),
    };
  }
}
