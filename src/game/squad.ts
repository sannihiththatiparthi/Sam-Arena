import * as THREE from 'three';
import type { PlayerSnapshot } from './networking.ts';

// Distinct armor accents for readable co-op squad silhouettes.
export const SQUAD_ACCENTS = [
  0x4fd6ff, // cobalt cyan
  0xffb34d, // signal amber
  0x7dd46c, // squad green
  0xd49aff, // violet
  0xff6a5a, // crimson
  0xffe066, // gold
  0x5ce6c8, // mint
  0xff8ad4, // magenta
] as const;

export function accentForHandle(handle: string): number {
  let hash = 0;
  for (let i = 0; i < handle.length; i++) {
    hash = (hash * 31 + handle.charCodeAt(i)) >>> 0;
  }
  return SQUAD_ACCENTS[hash % SQUAD_ACCENTS.length];
}

export interface SquadMember {
  id: string;
  handle: string;
  hp: number;
  accent: number;
  downed: boolean;
  x: number;
  z: number;
}

export interface ReviveStatus {
  target: SquadMember | null;
  progress: number;
  completedHandle: string | null;
}

/** Tracks co-op squad identity, downed states and hold-to-revive progress. */
export class SquadManager {
  private members = new Map<string, SquadMember>();
  private reviveProgress = 0;
  private reviveTargetId = '';
  private readonly REVIVE_TIME = 1.8;
  private readonly REVIVE_RANGE = 5.2;

  sync(players: PlayerSnapshot[], selfId: string): void {
    this.members.clear();
    for (const p of players) {
      if (p.id === selfId) continue;
      this.members.set(p.id, {
        id: p.id,
        handle: p.handle,
        hp: p.hp,
        accent: Number.isFinite(p.accent) ? p.accent : accentForHandle(p.handle),
        downed: Boolean(p.downed) || p.hp <= 0,
        x: p.x,
        z: p.z,
      });
    }
  }

  get roster(): SquadMember[] {
    return Array.from(this.members.values());
  }

  get downedCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.downed) n++;
    return n;
  }

  reset(): void {
    this.members.clear();
    this.reviveProgress = 0;
    this.reviveTargetId = '';
  }

  update(dt: number, selfPos: THREE.Vector3, wantsRevive: boolean): ReviveStatus {
    let nearest: SquadMember | null = null;
    let best = this.REVIVE_RANGE;
    for (const m of this.members.values()) {
      if (!m.downed) continue;
      const d = Math.hypot(selfPos.x - m.x, selfPos.z - m.z);
      if (d < best) { best = d; nearest = m; }
    }

    let completedHandle: string | null = null;
    if (!nearest || !wantsRevive) {
      this.reviveProgress = Math.max(0, this.reviveProgress - dt * 1.6);
      if (this.reviveProgress === 0) this.reviveTargetId = '';
    } else {
      if (this.reviveTargetId !== nearest.id) {
        this.reviveTargetId = nearest.id;
        this.reviveProgress = 0;
      }
      this.reviveProgress += dt;
      if (this.reviveProgress >= this.REVIVE_TIME) {
        completedHandle = nearest.handle;
        this.reviveProgress = 0;
        this.reviveTargetId = '';
      }
    }

    return {
      target: nearest,
      progress: Math.min(1, this.reviveProgress / this.REVIVE_TIME),
      completedHandle,
    };
  }
}
