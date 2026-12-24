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

export type WeaponId = 'rifle' | 'shotgun' | 'plasma' | 'rail' | 'cannon';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  shortName: string;
  slot: 1 | 2 | 3 | 4 | 5;
  magSize: number; // -1 = infinite
  reserveMax: number; // -1 = infinite
  fireRate: number; // shots per second
  automatic: boolean;
  damage: number;
  pellets?: number;
  spread: number; // radians
  projectileSpeed?: number; // if set, projectile; else hitscan
  explosionRadius?: number;
  knockback: number;
  reloadTime: number; // seconds; 0 = no reload
  muzzleFlashMs: number;
  screenShake: number;
  color: number;
  spool?: boolean; // minigun-style spin-up
  altFire: {
    name: string;
    damageMul: number;
    rateMul: number;
    spreadMul: number;
    ammoCost: number;
    projectileBoost?: number;
    radiusMul?: number;
    piercing?: boolean;
  };
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle',
    name: 'VANGUARD CARBINE',
    shortName: 'CARBINE',
    slot: 1,
    magSize: -1,
    reserveMax: -1,
    fireRate: 11,
    automatic: true,
    damage: 15,
    spread: 0.014,
    knockback: 4,
    reloadTime: 0,
    muzzleFlashMs: 40,
    screenShake: 0.08,
    color: 0xfff2a8,
    altFire: { name: 'PRECISION BURST', damageMul: 1.35, rateMul: 0.55, spreadMul: 0.35, ammoCost: 1 },
  },
  shotgun: {
    id: 'shotgun',
    name: 'TRENCH DOUBLE-BARREL',
    shortName: 'SHOTGUN',
    slot: 2,
    magSize: 2,
    reserveMax: 48,
    fireRate: 1.6,
    automatic: false,
    damage: 10,
    pellets: 9,
    spread: 0.1,
    knockback: 7,
    reloadTime: 1.15,
    muzzleFlashMs: 70,
    screenShake: 0.22,
    color: 0xffcc66,
    altFire: { name: 'BOTH BARRELS', damageMul: 2.1, rateMul: 0.6, spreadMul: 0.8, ammoCost: 2 },
  },
  plasma: {
    id: 'plasma',
    name: 'TWIN PLASMA REPEATER',
    shortName: 'PLASMA',
    slot: 3,
    magSize: 90,
    reserveMax: 180,
    fireRate: 15,
    automatic: true,
    damage: 8,
    spread: 0.048,
    knockback: 2,
    reloadTime: 1.6,
    muzzleFlashMs: 35,
    screenShake: 0.06,
    color: 0x5ce6ff,
    spool: true,
    altFire: { name: 'OVERCHARGE STREAM', damageMul: 1.5, rateMul: 1.4, spreadMul: 0.45, ammoCost: 2 },
  },
  rail: {
    id: 'rail',
    name: 'LANCE MARKSMAN',
    shortName: 'RAIL',
    slot: 4,
    magSize: 6,
    reserveMax: 24,
    fireRate: 1.15,
    automatic: false,
    damage: 100,
    spread: 0.002,
    knockback: 12,
    reloadTime: 1.45,
    muzzleFlashMs: 85,
    screenShake: 0.26,
    color: 0xd49aff,
    altFire: { name: 'PIERCING LANCE', damageMul: 2.0, rateMul: 0.5, spreadMul: 0.3, ammoCost: 2, piercing: true },
  },
  cannon: {
    id: 'cannon',
    name: 'SIEGE LAUNCHER',
    shortName: 'LAUNCHER',
    slot: 5,
    magSize: 4,
    reserveMax: 12,
    fireRate: 0.85,
    automatic: false,
    damage: 95,
    spread: 0.01,
    projectileSpeed: 40,
    explosionRadius: 5.0,
    knockback: 18,
    reloadTime: 2.1,
    muzzleFlashMs: 90,
    screenShake: 0.35,
    color: 0xff8a3d,
    altFire: { name: 'HEAVY WARHEAD', damageMul: 1.8, rateMul: 0.55, spreadMul: 0.5, ammoCost: 2, projectileBoost: 1.15, radiusMul: 1.35 },
  },
};

export const WEAPON_ORDER: WeaponId[] = ['rifle', 'shotgun', 'plasma', 'rail', 'cannon'];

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
