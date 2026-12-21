// Shared game constants and type definitions.

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.1;

export const ARENA_SIZE = 112;
export const ARENA_HALF = ARENA_SIZE / 2;
export const WALL_HEIGHT = 7;
export const PLAYER_RADIUS = 0.6;
export const PLAYER_EYE = 1.7;
export const GRAVITY = 28;
export const JUMP_SPEED = 10.5;
export const WALK_SPEED = 11;
export const SPRINT_SPEED = 17;

export type Vec2 = { x: number; z: number };

export type WeaponId = 'rifle' | 'shotgun' | 'cannon';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  slot: 1 | 2 | 3;
  ammo: number; // max/reserve pool cap for pickups reference; -1 infinite
  fireRate: number; // shots per second
  automatic: boolean;
  damage: number;
  pellets?: number;
  spread: number; // radians
  projectileSpeed?: number; // if set, projectile; else hitscan
  explosionRadius?: number;
  knockback: number;
  muzzleFlashMs: number;
  screenShake: number;
  color: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle',
    name: 'RIFLE',
    slot: 1,
    ammo: -1,
    fireRate: 10,
    automatic: true,
    damage: 14,
    spread: 0.012,
    knockback: 4,
    muzzleFlashMs: 40,
    screenShake: 0.08,
    color: 0xfff2a8,
  },
  shotgun: {
    id: 'shotgun',
    name: 'SHOTGUN',
    slot: 2,
    ammo: 48,
    fireRate: 1.25,
    automatic: false,
    damage: 9,
    pellets: 8,
    spread: 0.09,
    knockback: 7,
    muzzleFlashMs: 70,
    screenShake: 0.22,
    color: 0xffcc66,
  },
  cannon: {
    id: 'cannon',
    name: 'CANNON',
    slot: 3,
    ammo: 12,
    fireRate: 0.9,
    automatic: false,
    damage: 80,
    spread: 0.01,
    projectileSpeed: 38,
    explosionRadius: 4.5,
    knockback: 18,
    muzzleFlashMs: 90,
    screenShake: 0.35,
    color: 0xff8a3d,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['rifle', 'shotgun', 'cannon'];

export type { EnemyDef, EnemyKind } from './campaign.ts';
export { ENEMY_DEFS } from './campaign.ts';


export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function randInt(min: number, max: number): number {
  return Math.floor(randRange(min, max + 1));
}

export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function distSqXZ(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}
