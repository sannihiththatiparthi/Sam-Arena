// Campaign progression, unlocks, and ownership-safe original archetype roster.
import type { WeaponId } from './types.ts';

export type EnemyKind =
  | 'sand_skitterer'
  | 'dune_bomber'
  | 'tomb_spitter'
  | 'sun_stalker'
  | 'obelisk_acolyte'
  | 'scrap_bruiser'
  | 'mirage_striker'
  | 'basalt_warden'
  | 'pyre_mortar'
  | 'ash_wraith'
  | 'colossus_hound'
  | 'citadel_champion'
  | 'pharaoh_dreadnought'
  | 'sun_engine_titan';

export type EnemyBehavior =
  | 'swarm'
  | 'kamikaze'
  | 'ranged'
  | 'flanker'
  | 'shielded'
  | 'melee'
  | 'dasher'
  | 'slam'
  | 'artillery'
  | 'flyer'
  | 'tank'
  | 'elite'
  | 'midboss'
  | 'finalboss';

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  tier: number;
  behavior: EnemyBehavior;
  hp: number;
  speed: number;
  radius: number;
  height: number;
  touchDamage: number;
  attackRange: number;
  attackCooldown: number;
  projectileSpeed?: number;
  projectileDamage?: number;
  shieldHp?: number;
  score: number;
  color: number;
  emissive: number;
  silhouette: 'skitter' | 'bomber' | 'spitter' | 'stalker' | 'acolyte' | 'bruiser' | 'striker' | 'warden' | 'mortar' | 'wraith' | 'hound' | 'champion' | 'dreadnought' | 'titan';
  scale: number;
  boss?: boolean;
}

export const ENEMY_ROSTER: EnemyDef[] = [
  { kind: 'sand_skitterer', name: 'SAND SKITTERER', tier: 1, behavior: 'swarm', hp: 28, speed: 8.2, radius: 0.55, height: 1.1, touchDamage: 8, attackRange: 1.4, attackCooldown: 0.6, score: 25, color: 0xd6a24a, emissive: 0x3a2408, silhouette: 'skitter', scale: 0.75 },
  { kind: 'dune_bomber', name: 'DUNE BOMBER', tier: 2, behavior: 'kamikaze', hp: 42, speed: 8.8, radius: 0.65, height: 1.3, touchDamage: 20, attackRange: 1.5, attackCooldown: 1.0, score: 35, color: 0xe06b3a, emissive: 0x4a1408, silhouette: 'bomber', scale: 0.85 },
  { kind: 'tomb_spitter', name: 'TOMB SPITTER', tier: 3, behavior: 'ranged', hp: 58, speed: 4.5, radius: 0.85, height: 1.7, touchDamage: 8, attackRange: 20, attackCooldown: 1.55, projectileSpeed: 17, projectileDamage: 11, score: 45, color: 0x84b862, emissive: 0x1d3a16, silhouette: 'spitter', scale: 0.95 },
  { kind: 'sun_stalker', name: 'SUN STALKER', tier: 4, behavior: 'flanker', hp: 78, speed: 7.6, radius: 0.8, height: 1.8, touchDamage: 14, attackRange: 1.8, attackCooldown: 0.8, score: 60, color: 0xe8c75f, emissive: 0x3d2e08, silhouette: 'stalker', scale: 1.0 },
  { kind: 'obelisk_acolyte', name: 'OBELISK ACOLYTE', tier: 5, behavior: 'shielded', hp: 130, shieldHp: 90, speed: 4.0, radius: 1.0, height: 2.1, touchDamage: 14, attackRange: 14, attackCooldown: 1.8, projectileSpeed: 15, projectileDamage: 12, score: 85, color: 0x8d7ac2, emissive: 0x221a44, silhouette: 'acolyte', scale: 1.1 },
  { kind: 'scrap_bruiser', name: 'SCRAP BRUISER', tier: 6, behavior: 'melee', hp: 210, speed: 3.6, radius: 1.3, height: 2.3, touchDamage: 24, attackRange: 2.4, attackCooldown: 1.1, score: 110, color: 0x9a7d59, emissive: 0x2a1b0d, silhouette: 'bruiser', scale: 1.2 },
  { kind: 'mirage_striker', name: 'MIRAGE STRIKER', tier: 7, behavior: 'dasher', hp: 165, speed: 9.0, radius: 0.9, height: 2.0, touchDamage: 19, attackRange: 2.0, attackCooldown: 0.9, score: 140, color: 0x66c7c1, emissive: 0x0b3331, silhouette: 'striker', scale: 1.1 },
  { kind: 'basalt_warden', name: 'BASALT WARDEN', tier: 8, behavior: 'slam', hp: 330, speed: 2.9, radius: 1.6, height: 2.8, touchDamage: 28, attackRange: 4.2, attackCooldown: 2.3, score: 190, color: 0x6a6b72, emissive: 0x17171c, silhouette: 'warden', scale: 1.35 },
  { kind: 'pyre_mortar', name: 'PYRE MORTAR', tier: 9, behavior: 'artillery', hp: 250, speed: 2.6, radius: 1.4, height: 2.4, touchDamage: 12, attackRange: 32, attackCooldown: 2.8, projectileSpeed: 12, projectileDamage: 22, score: 220, color: 0xd36836, emissive: 0x471208, silhouette: 'mortar', scale: 1.25 },
  { kind: 'ash_wraith', name: 'ASH WRAITH', tier: 9, behavior: 'flyer', hp: 190, speed: 6.4, radius: 1.0, height: 2.2, touchDamage: 16, attackRange: 26, attackCooldown: 2.4, projectileSpeed: 15, projectileDamage: 16, score: 240, color: 0x9a7fc4, emissive: 0x32184d, silhouette: 'wraith', scale: 1.15 },
  { kind: 'colossus_hound', name: 'COLOSSUS HOUND', tier: 10, behavior: 'tank', hp: 620, shieldHp: 120, speed: 3.2, radius: 1.9, height: 2.9, touchDamage: 32, attackRange: 2.8, attackCooldown: 1.2, score: 320, color: 0x72809c, emissive: 0x1a2033, silhouette: 'hound', scale: 1.5 },
  { kind: 'citadel_champion', name: 'CITADEL CHAMPION', tier: 11, behavior: 'elite', hp: 900, speed: 4.4, radius: 1.7, height: 3.2, touchDamage: 35, attackRange: 3.0, attackCooldown: 1.0, projectileSpeed: 19, projectileDamage: 18, score: 480, color: 0xb99a55, emissive: 0x3d2a08, silhouette: 'champion', scale: 1.6 },
  { kind: 'pharaoh_dreadnought', name: 'PHARAOH DREADNOUGHT', tier: 12, behavior: 'midboss', hp: 2600, shieldHp: 650, speed: 3.0, radius: 2.6, height: 4.6, touchDamage: 42, attackRange: 6.0, attackCooldown: 1.5, projectileSpeed: 18, projectileDamage: 24, score: 1600, color: 0xc9a24b, emissive: 0x4b3206, silhouette: 'dreadnought', scale: 2.2, boss: true },
  { kind: 'sun_engine_titan', name: 'SUN-ENGINE TITAN', tier: 13, behavior: 'finalboss', hp: 7200, shieldHp: 1600, speed: 2.5, radius: 3.6, height: 6.5, touchDamage: 55, attackRange: 9.0, attackCooldown: 1.2, projectileSpeed: 20, projectileDamage: 28, score: 5000, color: 0xffb24a, emissive: 0x6a2605, silhouette: 'titan', scale: 3.0, boss: true },
];

export const ENEMY_DEFS: Record<EnemyKind, EnemyDef> = Object.fromEntries(
  ENEMY_ROSTER.map((def) => [def.kind, def]),
) as Record<EnemyKind, EnemyDef>;

export interface Chapter {
  id: number;
  title: string;
  subtitle: string;
  waves: number;
  roster: EnemyKind[];
  reward?: SkillId;
  boss?: EnemyKind;
  unlockWeapon?: WeaponId;
}

export type SkillId = 'dash' | 'swiftness' | 'ammo_regen' | 'blast_radius' | 'vital_core';

export const CHAPTERS: Chapter[] = [
  { id: 1, title: 'FIRST LIGHT', subtitle: 'The dunes stir.', waves: 2, roster: ['sand_skitterer'], unlockWeapon: 'shotgun' },
  { id: 2, title: 'BOMB FLIGHT', subtitle: 'Runners in the dust.', waves: 2, roster: ['sand_skitterer', 'dune_bomber'], reward: 'dash' },
  { id: 3, title: 'ACID WINDS', subtitle: 'Spitters above the ridge.', waves: 3, roster: ['dune_bomber', 'tomb_spitter'], unlockWeapon: 'cannon' },
  { id: 4, title: 'GOLDEN FLANK', subtitle: 'They circle the obelisk.', waves: 3, roster: ['sand_skitterer', 'tomb_spitter', 'sun_stalker'], reward: 'swiftness' },
  { id: 5, title: 'VEILED COURT', subtitle: 'Shields at the gate.', waves: 3, roster: ['sun_stalker', 'obelisk_acolyte'], reward: 'ammo_regen', unlockWeapon: 'plasma' },
  { id: 6, title: 'IRON MARKET', subtitle: 'Scrap weighs more than fear.', waves: 3, roster: ['obelisk_acolyte', 'scrap_bruiser'], reward: 'vital_core' },
  { id: 7, title: 'MIRAGE RUN', subtitle: 'Nothing holds still.', waves: 4, roster: ['sun_stalker', 'mirage_striker', 'scrap_bruiser'], reward: 'blast_radius' },
  { id: 8, title: 'BASALT CROWN', subtitle: 'The ground answers.', waves: 4, roster: ['mirage_striker', 'basalt_warden'], reward: 'dash', unlockWeapon: 'rail' },
  { id: 9, title: 'PYRE HORIZON', subtitle: 'Arcs of fire across the ruins.', waves: 4, roster: ['tomb_spitter', 'pyre_mortar', 'ash_wraith', 'basalt_warden'], reward: 'blast_radius' },
  { id: 10, title: 'HOUND LEGION', subtitle: 'Armored shapes in the haze.', waves: 4, roster: ['pyre_mortar', 'ash_wraith', 'colossus_hound'], reward: 'vital_core' },
  { id: 11, title: 'CITADEL TRIAL', subtitle: 'One champion remains.', waves: 5, roster: ['colossus_hound', 'citadel_champion'], reward: 'ammo_regen' },
  { id: 12, title: 'DREADNOUGHT', subtitle: 'Mid-boss: Pharaoh Dreadnought.', waves: 1, roster: ['citadel_champion'], boss: 'pharaoh_dreadnought', reward: 'blast_radius' },
  { id: 13, title: 'SUN ENGINE', subtitle: 'Final boss: Sun-Engine Titan.', waves: 1, roster: ['citadel_champion', 'ash_wraith', 'colossus_hound'], boss: 'sun_engine_titan' },
];

export interface SkillDef {
  id: SkillId;
  name: string;
  description: string;
  maxRank: number;
}

export const SKILLS: Record<SkillId, SkillDef> = {
  dash: { id: 'dash', name: 'DASH', description: 'Press Q to burst forward. Higher rank lowers cooldown.', maxRank: 3 },
  swiftness: { id: 'swiftness', name: 'SWIFTNESS', description: 'Increases movement speed.', maxRank: 3 },
  ammo_regen: { id: 'ammo_regen', name: 'AMMO REGEN', description: 'Slowly refills special weapon ammo.', maxRank: 3 },
  blast_radius: { id: 'blast_radius', name: 'BLAST RADIUS', description: 'Increases cannon splash radius.', maxRank: 3 },
  vital_core: { id: 'vital_core', name: 'VITAL CORE', description: 'Raises maximum health.', maxRank: 3 },
};

export interface PowerupId {
  id: 'sunforged_core' | 'none';
  name: string;
  description: string;
}

export const MIDBOSS_POWERUP: PowerupId = {
  id: 'sunforged_core',
  name: 'SUNFORGED CORE',
  description: 'Exclusive drop: +30% weapon damage and faster ammo regeneration.',
};

export interface CampaignState {
  mode: 'solo' | 'coop';
  chapter: number;
  wave: number;
  totalWaves: number;
  skills: Record<SkillId, number>;
  hasPowerup: boolean;
  finalPhase: number;
  completed: boolean;
}

const STORAGE_KEY = 'sam-arena-campaign-v1';

export function loadSkills(): Record<SkillId, number> {
  const empty: Record<SkillId, number> = { dash: 0, swiftness: 0, ammo_regen: 0, blast_radius: 0, vital_core: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<Record<SkillId, number>>;
    for (const id of Object.keys(empty) as SkillId[]) {
      const rank = parsed[id];
      if (typeof rank === 'number' && Number.isFinite(rank)) empty[id] = Math.max(0, Math.min(SKILLS[id].maxRank, Math.floor(rank)));
    }
    return empty;
  } catch {
    return empty;
  }
}

export function saveSkills(skills: Record<SkillId, number>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(skills));
  } catch {
    // Storage may be unavailable; campaign still works in memory.
  }
}

export function grantSkill(skills: Record<SkillId, number>, id: SkillId): boolean {
  if (skills[id] >= SKILLS[id].maxRank) return false;
  skills[id] = Math.min(SKILLS[id].maxRank, skills[id] + 1);
  saveSkills(skills);
  return true;
}

export interface ChapterRewards {
  skill?: SkillId;
  weapon?: WeaponId;
}

export function rewardsForChapter(chapter: number): ChapterRewards {
  const def = CHAPTERS[Math.max(0, Math.min(CHAPTERS.length - 1, chapter - 1))];
  return { skill: def.reward, weapon: def.unlockWeapon };
}
