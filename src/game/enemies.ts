import * as THREE from 'three';
import { ENEMY_DEFS, type EnemyKind } from './campaign.ts';
import { PLAYER_EYE, clamp, randRange } from './types.ts';
import type { World } from './world.ts';
import { tiled } from './textures.ts';

type EnemyDef = (typeof ENEMY_DEFS)[EnemyKind];

export interface Enemy {
  active: boolean;
  kind: EnemyKind;
  def: EnemyDef;
  mesh: THREE.Group;
  body: THREE.Mesh;
  rig: EnemyRig;
  /** Smoothed locomotion weight driving articulated gait cycles. */
  loco: number;
  walkPhase: number;
  attackAnim: number;
  hurtAnim: number;
  spawnAnim: number;
  /** Current floor elevation under the enemy (pit bowl, ramp or raised deck). */
  baseY: number;
  hp: number;
  maxHp: number;
  shield: number;
  shieldMax: number;
  shieldMesh: THREE.Mesh | null;
  radius: number;
  speed: number;
  attackCooldown: number;
  attackTimer: number;
  hitFlash: number;
  dead: boolean;
  /** 1 -> 0 collapse timer for slain enemies before their rig returns to the pool. */
  deathAnim: number;
  velocity: THREE.Vector3;
  animPhase: number;
  phase: number;
  dashTimer: number;
  telegraph: number;
  sweepTimer: number;
  elite: boolean;
  weakpoint: THREE.Mesh | null;
  weakpointMul: number;
}

export interface BossPylon {
  active: boolean;
  mesh: THREE.Mesh;
  hp: number;
  maxHp: number;
  angle: number;
  radius: number;
}

export interface AreaDenial {
  active: boolean;
  mesh: THREE.Mesh;
  x: number;
  z: number;
  radius: number;
  delay: number;
  maxDelay: number;
  damage: number;
}

export interface Projectile {
  active: boolean;
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  radius: number;
  damage: number;
  life: number;
  fromEnemy: boolean;
  radiusMul: number;
}

export interface DamageResult {
  hit: boolean;
  killed: boolean;
  score: number;
  point: THREE.Vector3;
  kind: EnemyKind;
  position: THREE.Vector3;
  boss: boolean;
  weakpoint: boolean;
  shieldBroken: boolean;
}

export interface DamageInfo {
  enemy: Enemy;
  weakpoint: boolean;
  shieldBroken: boolean;
  killed: boolean;
  score: number;
  position: THREE.Vector3;
  boss: boolean;
}

export interface BossKill {
  kind: EnemyKind;
  name: string;
  x: number;
  z: number;
}

export interface BossStatus {
  name: string;
  hp: number;
  maxHp: number;
  shield: number;
  shieldMax: number;
  phase: number;
  pylonsAlive: number;
  pylonsTotal: number;
  stagger: number;
}

export type EnemyCueKind = 'scream' | 'shot' | 'boss_sweep' | 'boss_rage' | 'shield_break' | 'pylon_down';
export interface EnemyCue {
  kind: EnemyCueKind;
  pos: THREE.Vector3;
  /** Optional source species so the audio layer can pick a fitting voice. */
  enemy?: EnemyKind;
}

type OnPlayerHit = (damage: number, sourcePos: THREE.Vector3) => void;
type OnDamage = (info: DamageInfo) => void;

// ---------------------------------------------------------------- creature rigs
// Original organic archetypes built from rounded primitives, curved tapered
// horns/claws/tendrils and layered carapace plates. Every surface uses the
// procedural canvas texture set in textures.ts and smooth normals so nothing
// reads as a box. Rigs are pooled per enemy kind and articulated procedurally.

export interface EnemyMats {
  flesh: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  bone: THREE.MeshStandardMaterial;
  membrane: THREE.MeshStandardMaterial;
  eye: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;
  inner: THREE.MeshStandardMaterial;
  fleshHex: number;
  plateHex: number;
  membraneHex: number;
  baseFlesh: number;
  basePlate: number;
  baseBone: number;
  baseMembrane: number;
  baseEye: number;
  baseGlow: number;
  baseInner: number;
  halos: THREE.MeshBasicMaterial[];
}

export interface EnemyRig {
  kind: EnemyKind;
  animRoot: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group | null;
  jaw: THREE.Group | null;
  jaw2: THREE.Group | null;
  arms: THREE.Group[];
  forearms: THREE.Group[];
  legs: THREE.Group[];
  shins: THREE.Group[];
  wings: THREE.Group[];
  tails: THREE.Group[];
  tendrils: THREE.Group[];
  spinners: THREE.Group[];
  cores: THREE.Object3D[];
  mats: EnemyMats;
  stride: number;
  bob: number;
  legAmp: number;
  kneeAmp: number;
  armAmp: number;
  tailAmp: number;
  wingAmp: number;
  headAmp: number;
  jawIdle: number;
  recoil: number;
  rise: number;
  hover: boolean;
}

const EYE_COLORS: Record<EnemyKind, [number, number]> = {
  sand_skitterer: [0xffd36b, 0xffa53a],
  dune_bomber: [0xffe15a, 0xff6a2a],
  tomb_spitter: [0xd7ff6a, 0x8fe04a],
  sun_stalker: [0xffe08a, 0xffb347],
  obelisk_acolyte: [0x9be8ff, 0x8f7cff],
  scrap_bruiser: [0xffc46b, 0xff8c3a],
  mirage_striker: [0x9bfff2, 0x4fe0e6],
  basalt_warden: [0xffa24a, 0xff5a1f],
  pyre_mortar: [0xffe07a, 0xff6b22],
  ash_wraith: [0xe0b4ff, 0x9d6bff],
  colossus_hound: [0x9fdcff, 0x5e9cff],
  citadel_champion: [0xffe6a0, 0xffbf4a],
  pharaoh_dreadnought: [0xffe08a, 0xffa22a],
  sun_engine_titan: [0xfff0b0, 0xff7a1f],
};

function makeEnemyMats(def: EnemyDef): EnemyMats {
  const kind = def.kind;
  const [eyeHex, glowHex] = EYE_COLORS[kind];
  const fleshHex = new THREE.Color(def.color).lerp(new THREE.Color(0xffffff), 0.06).getHex();
  const plateHex = new THREE.Color(def.color).lerp(new THREE.Color(def.emissive), 0.64).multiplyScalar(0.95).getHex();
  const membraneHex = new THREE.Color(def.color).lerp(new THREE.Color(0xffffff), 0.2).getHex();
  const baseFlesh = 0.36;
  const basePlate = 0.16;
  const baseBone = 0.12;
  const baseMembrane = 0.26;
  const baseEye = 2.1;
  const baseGlow = 1.8;
  const baseInner = 0.22;

  const flesh = new THREE.MeshStandardMaterial({
    color: fleshHex,
    map: tiled('creatureSkin', 2, 2),
    bumpMap: tiled('creatureSkin_bump', 2, 2),
    bumpScale: 0.45,
    emissive: def.emissive,
    emissiveIntensity: baseFlesh,
    roughness: 0.7,
    metalness: 0.04,
  });
  const plate = new THREE.MeshStandardMaterial({
    color: plateHex,
    map: tiled('creatureChitin', 2, 2),
    bumpMap: tiled('creatureChitin_bump', 2, 2),
    bumpScale: 0.6,
    emissive: def.emissive,
    emissiveIntensity: basePlate,
    roughness: 0.46,
    metalness: 0.16,
  });
  const bone = new THREE.MeshStandardMaterial({
    color: 0xe9dec6,
    map: tiled('creatureBone', 1.5, 1.5),
    emissive: 0x24190b,
    emissiveIntensity: baseBone,
    roughness: 0.55,
    metalness: 0.02,
  });
  const membrane = new THREE.MeshStandardMaterial({
    color: membraneHex,
    map: tiled('creatureMembrane', 2, 2),
    emissive: def.emissive,
    emissiveIntensity: baseMembrane,
    roughness: 0.58,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const eye = new THREE.MeshStandardMaterial({
    color: eyeHex,
    emissive: eyeHex,
    emissiveIntensity: baseEye,
    roughness: 0.2,
    metalness: 0.1,
  });
  const glow = new THREE.MeshStandardMaterial({
    color: glowHex,
    emissive: glowHex,
    emissiveIntensity: baseGlow,
    roughness: 0.36,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const inner = new THREE.MeshStandardMaterial({
    color: 0x1b100d,
    map: tiled('creatureChitin', 1.5, 1.5),
    emissive: glowHex,
    emissiveIntensity: baseInner,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.BackSide,
  });
  return {
    flesh, plate, bone, membrane, eye, glow, inner,
    fleshHex, plateHex, membraneHex,
    baseFlesh, basePlate, baseBone, baseMembrane, baseEye, baseGlow, baseInner,
    halos: [],
  };
}

function part(
  parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material,
  x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  // Enemies are dynamic; the sun shadow map is static (baked once per map), so pooled
  // creature parts stay out of the shadow pass and rely on shading + emissive accents.
  m.castShadow = false;
  parent.add(m);
  return m;
}

function orb(
  parent: THREE.Object3D, mat: THREE.Material, r: number,
  x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, seg = 10,
): THREE.Mesh {
  const m = part(parent, new THREE.SphereGeometry(r, seg, Math.max(5, Math.round(seg * 0.72))), mat, x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

/** Shell/dome cap (top hemisphere slice) used for layered carapace plates. */
function dome(
  parent: THREE.Object3D, mat: THREE.Material, r: number,
  x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, theta = Math.PI * 0.56, seg = 10,
): THREE.Mesh {
  const geo = new THREE.SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.5)), 0, Math.PI * 2, 0, theta);
  const m = part(parent, geo, mat, x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

/** Tapered limb segment hanging down from its joint origin. */
function segDown(parent: THREE.Object3D, mat: THREE.Material, rTop: number, rBot: number, len: number, seg = 7): THREE.Mesh {
  return part(parent, new THREE.CylinderGeometry(rTop, rBot, len, seg, 1), mat, 0, -len / 2, 0);
}

/** Rounded limb segment hanging down from its joint origin (capsule of total height len). */
function capsuleDown(parent: THREE.Object3D, mat: THREE.Material, r: number, len: number, seg = 8): THREE.Mesh {
  const bodyLen = Math.max(0.02, len - 2 * r);
  return part(parent, new THREE.CapsuleGeometry(r, bodyLen, 3, seg), mat, 0, -len / 2, 0);
}

function ring(
  parent: THREE.Object3D, mat: THREE.Material, R: number, tube: number,
  x: number, y: number, z: number, rx = Math.PI / 2, ry = 0, rz = 0, tubular = 16, radial = 6,
): THREE.Mesh {
  return part(parent, new THREE.TorusGeometry(R, tube, radial, tubular), mat, x, y, z, rx, ry, rz);
}

function cone(
  parent: THREE.Object3D, mat: THREE.Material, r: number, h: number,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 7,
): THREE.Mesh {
  return part(parent, new THREE.ConeGeometry(r, h, seg, 1), mat, x, y, z, rx, ry, rz);
}

type Pt = [number, number, number];

/** Scalloped bat/manta membrane panel extending sideways from a wing pivot. */
function wingPanel(
  parent: THREE.Object3D, mat: THREE.Material, side: number, span: number, depth: number,
  y = 0, z = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.quadraticCurveTo(0.3, 0.16, 0.58, 0.3);
  s.quadraticCurveTo(0.84, 0.36, 1.04, 0.24);
  s.lineTo(0.92, 0.08);
  s.quadraticCurveTo(0.8, 0.16, 0.72, 0.02);
  s.lineTo(0.64, -0.16);
  s.quadraticCurveTo(0.54, -0.02, 0.44, -0.12);
  s.lineTo(0.34, -0.28);
  s.quadraticCurveTo(0.2, -0.12, 0, -0.1);
  s.closePath();
  const geo = new THREE.ShapeGeometry(s, 10);
  const m = part(parent, geo, mat, 0, y, z, -Math.PI / 2 + rz, ry, 0);
  m.scale.set(span * side, depth, 1);
  return m;
}

/** Curved, tapered organic tube (horns, fangs, claws, tails, tendrils, blades). */
function taper(
  parent: THREE.Object3D, mat: THREE.Material, points: Pt[], r0: number, r1: number,
  tubular = 8, radial = 6,
): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const frames = curve.computeFrenetFrames(tubular, false);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cols = radial + 1;
  for (let j = 0; j <= tubular; j++) {
    const t = j / tubular;
    const p = curve.getPointAt(t);
    const N = frames.normals[j];
    const B = frames.binormals[j];
    const r = r0 + (r1 - r0) * t;
    for (let i = 0; i <= radial; i++) {
      const v = (i / radial) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      positions.push(p.x + r * nx, p.y + r * ny, p.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(t, i / radial);
    }
  }
  for (let j = 1; j <= tubular; j++) {
    for (let i = 1; i <= radial; i++) {
      const a = (j - 1) * cols + (i - 1);
      const b = j * cols + (i - 1);
      const c = j * cols + i;
      const d = (j - 1) * cols + i;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return part(parent, geo, mat);
}

interface JointUserData {
  jx: number; jy: number; jz: number;
  jrx: number; jry: number; jrz: number;
  side: number; phase: number;
  jawSign?: number; kneeSign?: number; amp?: number;
  spinX?: number; spinY?: number; spinZ?: number;
  pulse?: number;
}

/** Articulated pivot; remembers its rest pose so pooled spawns reset cleanly. */
function joint(
  parent: THREE.Object3D, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, side = 1, phase = 0,
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.set(rx, ry, rz);
  const ud = g.userData as JointUserData;
  ud.jx = x; ud.jy = y; ud.jz = z;
  ud.jrx = rx; ud.jry = ry; ud.jrz = rz;
  ud.side = side; ud.phase = phase;
  parent.add(g);
  return g;
}

function makeRig(group: THREE.Group, mats: EnemyMats, def: EnemyDef): EnemyRig {
  const animRoot = joint(group);
  const torso = joint(animRoot);
  return {
    kind: def.kind, animRoot, torso, head: null, jaw: null, jaw2: null,
    arms: [], forearms: [], legs: [], shins: [], wings: [], tails: [], tendrils: [], spinners: [], cores: [],
    mats, stride: 1, bob: 0.05, legAmp: 0.35, kneeAmp: 0.25, armAmp: 0.25,
    tailAmp: 0.15, wingAmp: 0.3, headAmp: 0.06, jawIdle: 0.08, recoil: 0.12,
    rise: def.height * 0.85, hover: false,
  };
}

// ---------------------------------------------------------- rig builders
// 1. Sand Skitterer: armoured dune mite, eight scuttling legs, hooked mandibles.
function buildSkitter(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 2.0; rig.bob = 0.028; rig.legAmp = 0.46; rig.kneeAmp = 0.28;
  rig.jawIdle = 0.16; rig.headAmp = 0.1; rig.recoil = 0.06;
  const T = rig.torso;
  orb(T, M.flesh, 0.3, 0, 0.42, -0.18, 0.84, 0.52, 1.15, 8);
  orb(T, M.plate, 0.44, 0, 0.56, -0.3, 0.98, 0.8, 1.22, 10);
  dome(T, M.plate, 0.42, 0, 0.58, -0.48, 0.98, 0.68, 0.72, Math.PI * 0.52, 10);
  dome(T, M.plate, 0.44, 0, 0.61, -0.27, 1.0, 0.7, 0.82, Math.PI * 0.52, 10);
  dome(T, M.plate, 0.4, 0, 0.6, -0.06, 0.95, 0.64, 0.78, Math.PI * 0.5, 10);
  for (let i = 0; i < 3; i++) {
    cone(T, M.bone, 0.055, 0.2 - i * 0.03, 0, 0.76 - i * 0.015, -0.5 + i * 0.18, -0.5, 0, 0, 6);
  }
  orb(T, M.flesh, 0.3, 0, 0.4, 0.17, 1.04, 0.86, 1.12, 9);
  dome(T, M.plate, 0.29, 0, 0.42, 0.16, 1.02, 0.72, 1.02, Math.PI * 0.5, 8);
  const hipZ = [0.26, 0.1, -0.12, -0.32];
  const spread = [-0.55, -0.18, 0.16, 0.5];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const phase = (i + (side > 0 ? 1 : 0)) % 2 === 0 ? 0 : Math.PI;
      const hip = joint(T, side * 0.22, 0.4, hipZ[i], 0, -side * spread[i], side * 0.95, side, phase);
      segDown(hip, M.plate, 0.048, 0.036, 0.3, 6);
      const knee = joint(hip, 0, -0.3, 0, 0, 0, -side * 1.25, side, phase);
      knee.userData.kneeSign = 1;
      part(knee, new THREE.ConeGeometry(0.036, 0.27, 6), M.plate, 0, -0.115, 0, Math.PI, 0, 0);
      rig.legs.push(hip);
      rig.shins.push(knee);
    }
  }
  const H = joint(T, 0, 0.41, 0.36);
  rig.head = H;
  orb(H, M.plate, 0.23, 0, 0.02, 0.12, 1.04, 0.82, 1.0, 9);
  orb(H, M.eye, 0.055, -0.115, 0.09, 0.29, 1, 0.85, 0.8, 7);
  orb(H, M.eye, 0.055, 0.115, 0.09, 0.29, 1, 0.85, 0.8, 7);
  orb(H, M.eye, 0.03, -0.17, 0.02, 0.2, 1, 1, 1, 6);
  orb(H, M.eye, 0.03, 0.17, 0.02, 0.2, 1, 1, 1, 6);
  const jaw = joint(H, 0, -0.07, 0.25);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  for (const s of [-1, 1]) {
    taper(jaw, M.bone, [[s * 0.09, 0, 0], [s * 0.13, -0.06, 0.12], [s * 0.035, -0.1, 0.28]], 0.045, 0.012, 6, 5);
  }
}

// 2. Dune Bomber: bloated screaming sac with a ribcage, ember boils and fuse.
function buildBomber(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.85; rig.bob = 0.055; rig.legAmp = 0.55; rig.kneeAmp = 0.25;
  rig.armAmp = 0.42; rig.jawIdle = 0.14; rig.recoil = 0.14;
  const T = rig.torso;
  orb(T, M.flesh, 0.42, 0, 0.73, -0.03, 1.06, 1.24, 1.02, 12);
  orb(T, M.flesh, 0.26, 0, 1.07, 0.1, 0.9, 0.75, 0.85, 9);
  for (const y of [0.58, 0.76, 0.94]) {
    const half = 0.34 * Math.sqrt(Math.max(0.15, 1 - ((y - 0.73) / 0.52) ** 2));
    const zf = 0.05 + 0.4 * Math.sqrt(Math.max(0.1, 1 - ((y - 0.73) / 0.56) ** 2));
    taper(T, M.bone, [
      [-half, y + 0.02, zf * 0.72], [-half * 0.55, y - 0.025, zf * 0.96], [0, y - 0.045, zf],
      [half * 0.55, y - 0.025, zf * 0.96], [half, y + 0.02, zf * 0.72],
    ], 0.036, 0.024, 8, 5);
  }
  for (const [x, y, z, r] of [[-0.26, 1.0, -0.28, 0.2], [0.24, 0.92, -0.32, 0.18], [0.02, 1.17, -0.24, 0.16]] as const) {
    orb(T, M.membrane, r, x, y, z, 1, 1.1, 0.95, 9);
    orb(T, M.glow, r * 0.32, x, y + r * 0.5, z, 1, 0.8, 1, 6);
  }
  orb(T, M.plate, 0.3, 0, 0.66, 0.25, 1.02, 1.12, 0.55, 9);
  orb(T, M.glow, 0.22, 0, 0.68, 0.34, 0.9, 1.4, 0.5, 9);
  ring(T, M.plate, 0.2, 0.06, 0, 0.69, 0.43, 0, 0, 0, 14, 6).scale.set(0.88, 1.35, 1);
  orb(T, M.eye, 0.06, -0.15, 1.02, 0.31, 1, 1, 0.8, 7);
  orb(T, M.eye, 0.075, 0.01, 1.06, 0.34, 1.1, 1, 0.8, 7);
  orb(T, M.eye, 0.048, 0.16, 1.0, 0.3, 1, 1, 0.8, 6);
  for (const [x, y] of [[-0.14, 0.89], [-0.05, 0.93], [0.05, 0.93], [0.14, 0.89]] as const) {
    cone(T, M.bone, 0.028, 0.13, x, y - 0.05, 0.47, Math.PI, 0, 0, 5);
  }
  const jaw = joint(T, 0, 0.5, 0.33);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.flesh, 0.24, 0, 0.02, 0.06, 1.0, 0.5, 0.72, 8);
  for (const [x, y] of [[-0.11, 0.04], [-0.04, 0.07], [0.04, 0.07], [0.11, 0.04]] as const) {
    cone(jaw, M.bone, 0.028, 0.12, x, y + 0.05, 0.21, 0, 0, 0, 5);
  }
  taper(T, M.plate, [[0, 1.18, -0.14], [0, 1.38, -0.2], [0, 1.5, -0.3]], 0.09, 0.035, 6, 6);
  orb(T, M.glow, 0.075, 0, 1.53, -0.32, 1, 1, 1, 7);
  for (const side of [-1, 1]) {
    const shoulder = joint(T, side * 0.38, 0.95, 0.08, -0.15, 0, side * 0.55, side, side > 0 ? Math.PI : 0);
    capsuleDown(shoulder, M.flesh, 0.075, 0.34, 7);
    const elbow = joint(shoulder, 0, -0.3, 0, -0.95, 0, side * 0.25);
    capsuleDown(elbow, M.flesh, 0.06, 0.28, 6);
    const hand = joint(elbow, 0, -0.27, 0);
    for (const dx of [-0.05, 0.05]) {
      taper(hand, M.bone, [[0, 0, 0], [dx * 0.7, -0.1, 0.03], [dx, -0.23, 0.06]], 0.032, 0.008, 5, 5);
    }
    rig.arms.push(shoulder);
    rig.forearms.push(elbow);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.2, 0.32, 0.02, 0, 0, side * 0.28, side, ph);
    capsuleDown(hip, M.flesh, 0.105, 0.28, 7);
    const knee = joint(hip, 0, -0.24, 0, 0.35, 0, 0, side, ph);
    orb(knee, M.plate, 0.13, 0, -0.02, 0.07, 1.0, 0.62, 1.45, 8);
    rig.legs.push(hip); rig.shins.push(knee);
  }
}

// 3. Tomb Spitter: hunched acid beetle with a lamprey maw and glowing sacs.
function buildSpitter(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.05; rig.bob = 0.04; rig.legAmp = 0.3; rig.kneeAmp = 0.28;
  rig.tailAmp = 0.18; rig.headAmp = 0.08; rig.jawIdle = 0.24; rig.recoil = 0.12;
  const T = rig.torso;
  orb(T, M.plate, 0.5, 0, 0.86, -0.36, 0.92, 0.84, 1.18, 11);
  dome(T, M.plate, 0.45, 0, 0.98, -0.42, 0.96, 0.66, 1.0, Math.PI * 0.52, 10);
  orb(T, M.membrane, 0.25, -0.3, 1.04, -0.36, 0.9, 1.05, 1.0, 9);
  orb(T, M.membrane, 0.22, 0.31, 0.96, -0.4, 0.9, 1.0, 1.0, 9);
  orb(T, M.membrane, 0.17, 0.02, 1.22, -0.5, 0.9, 0.9, 1.0, 8);
  orb(T, M.glow, 0.075, -0.31, 1.28, -0.36, 1, 0.8, 1, 6);
  orb(T, M.glow, 0.065, 0.32, 1.17, -0.4, 1, 0.8, 1, 6);
  for (let i = 0; i < 3; i++) {
    taper(T, M.bone, [[0, 1.12 - i * 0.08, -0.15 - i * 0.2], [0, 1.3 - i * 0.09, -0.26 - i * 0.2], [0, 1.42 - i * 0.1, -0.42 - i * 0.2]], 0.06, 0.012, 6, 5);
  }
  orb(T, M.flesh, 0.38, 0, 0.82, 0.16, 1.02, 0.94, 1.12, 10);
  dome(T, M.plate, 0.36, 0, 0.9, 0.12, 1.04, 0.78, 1.06, Math.PI * 0.5, 9);
  orb(T, M.flesh, 0.2, 0, 0.98, 0.38, 0.95, 0.95, 1.25, 8);
  const t1 = joint(T, 0, 0.84, -0.86, -0.15, 0, 0);
  taper(t1, M.plate, [[0, 0, 0.05], [0, 0.02, -0.2], [0, -0.02, -0.38]], 0.12, 0.06, 6, 6);
  const t2 = joint(t1, 0, 0, -0.34, 0.12, 0, 0);
  taper(t2, M.bone, [[0, 0, 0], [0, 0.06, -0.18], [0, 0.16, -0.36]], 0.065, 0.01, 6, 5);
  rig.tails.push(t1, t2);
  const H = joint(T, 0, 1.06, 0.36, 0.05, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.29, 0, 0.1, 0.2, 1.0, 0.86, 1.3, 10);
  orb(H, M.flesh, 0.21, 0, -0.02, 0.38, 1.08, 0.9, 0.85, 8);
  ring(H, M.flesh, 0.2, 0.06, 0, 0, 0.56, 0, 0, 0, 14, 6);
  ring(H, M.plate, 0.14, 0.03, 0, 0, 0.58, 0, 0, 0, 12, 5);
  orb(H, M.glow, 0.16, 0, 0, 0.5, 1, 1, 0.5, 8);
  orb(H, M.eye, 0.06, -0.19, 0.2, 0.34, 1, 0.9, 0.8, 7);
  orb(H, M.eye, 0.06, 0.19, 0.2, 0.34, 1, 0.9, 0.8, 7);
  orb(H, M.eye, 0.045, 0, 0.3, 0.4, 1, 0.8, 0.8, 6);
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.14, 0.28, 0.12], [s * 0.22, 0.48, 0.02], [s * 0.34, 0.6, -0.14]], 0.05, 0.01, 6, 5);
  }
  const jaw = joint(H, 0, -0.12, 0.42);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  for (const s of [-1, 1]) {
    taper(jaw, M.bone, [[s * 0.17, 0.02, 0], [s * 0.26, -0.08, 0.18], [s * 0.1, -0.16, 0.38]], 0.07, 0.012, 7, 5);
  }
  for (const side of [-1, 1]) {
    for (const [z, spread, basePhase] of [[0.26, 0.52, 0], [-0.3, -0.45, Math.PI]] as const) {
      const phase = basePhase + (side > 0 ? Math.PI : 0);
      const hip = joint(T, side * 0.36, 0.68, z, 0, -side * spread, side * 1.02, side, phase);
      segDown(hip, M.flesh, 0.105, 0.08, 0.4, 7);
      const knee = joint(hip, 0, -0.4, 0, 0, 0, -side * 1.32, side, phase);
      knee.userData.kneeSign = 1;
      part(knee, new THREE.ConeGeometry(0.075, 0.5, 7), M.plate, 0, -0.225, 0, Math.PI, 0, 0);
      rig.legs.push(hip);
      rig.shins.push(knee);
    }
  }
}

// 4. Sun Stalker: lanky crested raptor with folded scythe forelimbs.
function buildStalker(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.4; rig.bob = 0.055; rig.legAmp = 0.55; rig.kneeAmp = 0.42;
  rig.armAmp = 0.3; rig.tailAmp = 0.22; rig.headAmp = 0.08; rig.jawIdle = 0.16; rig.recoil = 0.16;
  const T = rig.torso;
  orb(T, M.plate, 0.27, 0, 0.95, -0.02, 1.02, 0.86, 1.05, 9);
  orb(T, M.flesh, 0.29, 0, 1.25, 0.07, 1.0, 1.2, 0.92, 10);
  dome(T, M.plate, 0.3, 0, 1.3, 0, 1.06, 1.05, 0.95, Math.PI * 0.5, 9);
  for (const s of [-1, 1]) {
    taper(T, M.bone, [[s * 0.2, 1.38, 0.2], [s * 0.12, 1.22, 0.3], [s * 0.02, 1.14, 0.27]], 0.045, 0.022, 6, 5);
    taper(T, M.plate, [[s * 0.24, 1.42, 0.02], [s * 0.34, 1.56, 0.02], [s * 0.42, 1.66, -0.08]], 0.09, 0.018, 6, 5);
  }
  orb(T, M.flesh, 0.17, 0, 1.48, 0.2, 0.9, 1.15, 1.05, 8);
  const H = joint(T, 0, 1.54, 0.26, 0.1, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.22, 0, 0.08, 0.12, 0.9, 0.82, 1.35, 10);
  taper(H, M.plate, [[0, 0.04, 0.24], [0, 0, 0.4], [0, -0.04, 0.56]], 0.14, 0.045, 7, 6);
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.1, 0.24, 0.02], [s * 0.16, 0.44, -0.08], [s * 0.24, 0.56, -0.28]], 0.055, 0.012, 7, 5);
    taper(H, M.bone, [[s * 0.18, 0.14, 0.02], [s * 0.3, 0.24, -0.06], [s * 0.38, 0.3, -0.2]], 0.04, 0.01, 6, 5);
    orb(H, M.eye, 0.055, s * 0.125, 0.1, 0.27, 1.15, 0.52, 0.7, 7);
    cone(H, M.bone, 0.035, 0.14, s * 0.07, -0.08, 0.47, Math.PI, 0, 0, 5);
  }
  const jaw = joint(H, 0, -0.07, 0.2);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  taper(jaw, M.plate, [[0, 0, 0.02], [0, -0.07, 0.22], [0, -0.08, 0.42]], 0.11, 0.04, 6, 5);
  for (const s of [-1, 1]) cone(jaw, M.bone, 0.03, 0.13, s * 0.055, 0, 0.3, 0, 0, 0, 5);
  for (const side of [-1, 1]) {
    const sh = joint(T, side * 0.3, 1.38, 0.12, -0.1, 0, side * 0.38, side, side > 0 ? Math.PI : 0);
    orb(sh, M.plate, 0.14, 0, 0.02, 0, 1.1, 0.75, 1.1, 8);
    capsuleDown(sh, M.flesh, 0.085, 0.36, 7);
    const el = joint(sh, 0, -0.34, 0, -1.15, 0, side * 0.1);
    capsuleDown(el, M.plate, 0.07, 0.42, 7);
    taper(el, M.bone, [[0, -0.3, 0.04], [0.03 * side, -0.52, 0.08], [0.05 * side, -0.74, -0.02]], 0.085, 0.008, 8, 6);
    taper(el, M.bone, [[0, -0.3, -0.02], [-0.03 * side, -0.48, -0.04], [-0.04 * side, -0.62, -0.12]], 0.055, 0.008, 6, 5);
    rig.arms.push(sh);
    rig.forearms.push(el);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.19, 0.94, 0, -0.42, 0, side * 0.12, side, ph);
    capsuleDown(hip, M.flesh, 0.135, 0.4, 8);
    const shin = joint(hip, 0, -0.38, 0, 1.02, 0, 0, side, ph);
    capsuleDown(shin, M.plate, 0.082, 0.38, 7);
    const foot = joint(shin, 0, -0.36, 0, -0.72, 0, 0, side, ph);
    capsuleDown(foot, M.plate, 0.055, 0.26, 6);
    cone(foot, M.bone, 0.048, 0.18, 0, -0.24, 0.1, Math.PI / 2 - 0.25, 0, 0, 5);
    rig.legs.push(hip);
    rig.shins.push(shin);
  }
  const t1 = joint(T, 0, 0.92, -0.23, -0.2, 0, 0);
  taper(t1, M.flesh, [[0, 0, 0], [0, 0.02, -0.22], [0, 0.01, -0.4]], 0.11, 0.075, 6, 6);
  const t2 = joint(t1, 0, 0.01, -0.36, 0.15, 0, 0);
  taper(t2, M.plate, [[0, 0, 0], [0, 0.03, -0.2], [0, 0.08, -0.36]], 0.08, 0.055, 6, 5);
  const t3 = joint(t2, 0, 0.06, -0.32, 0.12, 0, 0);
  taper(t3, M.bone, [[0, 0, 0], [0, 0.03, -0.16], [0, 0.09, -0.3]], 0.06, 0.01, 6, 5);
  rig.tails.push(t1, t2, t3);
}

// 5. Obelisk Acolyte: levitating robed cephalopod priest, trailing tendrils and staff.
function buildAcolyte(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.05; rig.bob = 0.035; rig.legAmp = 0; rig.kneeAmp = 0; rig.armAmp = 0.16;
  rig.tailAmp = 0.32; rig.headAmp = 0.07; rig.jawIdle = 0.08; rig.recoil = 0.22; rig.rise = 0.12;
  const T = rig.torso;
  for (let i = 0; i < 7; i++) {
    const a = -1.0 + i * 0.333;
    const bx = Math.sin(a) * 0.27;
    const bz = Math.cos(a) * 0.2 - 0.05;
    const tt = joint(T, bx, 1.04, bz, 0.08 * Math.cos(a), 0, 0, i % 2 === 0 ? 1 : -1, i * 0.9);
    taper(tt, i % 3 === 0 ? M.plate : M.flesh, [
      [0, 0, 0],
      [Math.sin(a) * 0.12, -0.34, Math.cos(a) * 0.1],
      [Math.sin(a) * 0.22, -0.78, Math.cos(a) * 0.22 + 0.08],
      [Math.sin(a) * 0.16, -1.02, Math.cos(a) * 0.32 + 0.2],
    ], 0.12, 0.02, 7, 6);
    rig.tendrils.push(tt);
  }
  orb(T, M.flesh, 0.36, 0, 1.28, 0, 0.95, 1.16, 0.86, 10);
  orb(T, M.plate, 0.33, 0, 1.42, -0.02, 1.08, 0.72, 1.02, 9);
  dome(T, M.plate, 0.4, 0, 1.44, 0, 1.12, 0.76, 1.06, Math.PI * 0.5, 10);
  ring(T, M.plate, 0.31, 0.05, 0, 1.05, 0, Math.PI / 2, 0, 0, 14, 6);
  orb(T, M.glow, 0.06, 0, 1.05, 0.32, 1, 1.3, 0.55, 6);
  for (const s of [-1, 1]) {
    taper(T, M.bone, [[s * 0.26, 1.5, 0.06], [s * 0.4, 1.72, -0.04], [s * 0.46, 1.9, -0.22]], 0.06, 0.012, 6, 5);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 0.41, 1.48, 0.02, -0.1, 0, side * 0.46, side, ph);
    orb(sh, M.plate, 0.21, 0, 0.04, 0, 1.12, 0.78, 1.1, 8);
    dome(sh, M.plate, 0.2, 0, 0.06, 0, 1.14, 0.86, 1.08, Math.PI * 0.52, 8);
    capsuleDown(sh, M.flesh, 0.085, 0.32, 7);
    const el = joint(sh, 0, -0.28, 0, -0.72, 0, side * 0.12, side, ph);
    capsuleDown(el, M.plate, 0.09, 0.38, 7);
    orb(el, M.flesh, 0.085, 0, -0.36, 0.02, 1, 0.9, 1.1, 7);
    for (const dx of [-0.06, 0, 0.06]) {
      taper(el, M.bone, [[dx * 0.6, -0.38, 0.03], [dx, -0.52, 0.12], [dx * 1.2, -0.66, 0.05]], 0.028, 0.006, 5, 5);
    }
    if (side < 0) {
      taper(el, M.plate, [[0, -0.36, 0.06], [0.02, 0.1, 0.12], [0.02, 0.58, 0.1], [0, 0.92, 0.04]], 0.048, 0.032, 8, 6);
      orb(el, M.membrane, 0.16, 0.02, 1.02, 0.06, 1.05, 1.12, 0.95, 8);
      orb(el, M.glow, 0.085, 0.02, 1.02, 0.17, 1, 1.08, 0.8, 7);
      ring(el, M.bone, 0.125, 0.025, 0.02, 1.02, 0.06, 0, 0, 0, 12, 5);
      ring(el, M.plate, 0.19, 0.035, 0.02, 0.84, 0.06, Math.PI / 2, 0, 0, 12, 5);
    }
    rig.arms.push(sh); rig.forearms.push(el);
  }
  const H = joint(T, 0, 1.72, 0.05, 0, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.3, 0, 0.06, 0.05, 1.08, 1.12, 1.02, 10);
  dome(H, M.plate, 0.31, 0, 0.1, 0.04, 1.1, 1.1, 1.04, Math.PI * 0.58, 10);
  taper(H, M.plate, [[0, 0.34, -0.04], [0, 0.42, 0.12], [0, 0.25, 0.35]], 0.2, 0.065, 7, 6);
  orb(H, M.inner, 0.23, 0, -0.01, 0.19, 1.0, 0.95, 0.74, 9);
  orb(H, M.eye, 0.045, -0.11, 0.02, 0.34, 1.1, 0.8, 0.7, 7);
  orb(H, M.eye, 0.045, 0.11, 0.02, 0.34, 1.1, 0.8, 0.7, 7);
  orb(H, M.eye, 0.055, 0, 0.09, 0.35, 0.85, 1.25, 0.7, 7);
  for (const x of [-0.14, -0.045, 0.045, 0.14]) {
    taper(H, M.flesh, [[x, -0.13, 0.18], [x * 1.35, -0.4, 0.26], [x * 0.8, -0.66, 0.36]], 0.048, 0.012, 6, 5);
  }
  ring(H, M.bone, 0.26, 0.025, 0, 0.16, 0.04, Math.PI / 2, 0, 0, 14, 5);
}

// 6. Scrap Bruiser: hulking ogre with a bony hump, oversized arms and a sunken maw.
function buildBruiser(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.25; rig.bob = 0.055; rig.legAmp = 0.42; rig.kneeAmp = 0.3; rig.armAmp = 0.4;
  rig.headAmp = 0.06; rig.jawIdle = 0.13; rig.recoil = 0.2;
  const T = rig.torso;
  orb(T, M.flesh, 0.62, 0, 1.42, 0, 1.02, 1.04, 0.9, 12);
  dome(T, M.plate, 0.6, 0, 1.74, -0.14, 1.08, 0.86, 0.98, Math.PI * 0.56, 10);
  dome(T, M.plate, 0.48, 0, 1.86, 0.17, 0.9, 0.62, 0.8, Math.PI * 0.52, 9);
  orb(T, M.plate, 0.45, 0, 1.15, 0.24, 1.02, 0.72, 0.62, 9);
  for (const y of [1.15, 1.36, 1.57]) {
    taper(T, M.bone, [[-0.42, y, 0.34], [-0.22, y - 0.04, 0.51], [0, y - 0.06, 0.55], [0.22, y - 0.04, 0.51], [0.42, y, 0.34]], 0.045, 0.026, 8, 5);
  }
  for (let i = 0; i < 4; i++) {
    taper(T, M.bone, [[0.05 * (i - 1.5), 2.08 - i * 0.05, -0.32], [0.08 * (i - 1.5), 2.34 - i * 0.06, -0.5], [0.09 * (i - 1.5), 2.5 - i * 0.1, -0.72]], 0.085, 0.012, 6, 5);
  }
  const H = joint(T, 0, 1.68, 0.44, 0.08, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.28, 0, 0.04, 0.06, 1.12, 0.9, 1.02, 10);
  dome(H, M.plate, 0.28, 0, 0.08, 0.02, 1.14, 0.86, 1.05, Math.PI * 0.54, 9);
  orb(H, M.flesh, 0.2, 0, -0.07, 0.28, 1.05, 0.78, 0.85, 8);
  orb(H, M.eye, 0.05, -0.16, 0.12, 0.28, 1.15, 0.7, 0.75, 7);
  orb(H, M.eye, 0.05, 0.16, 0.12, 0.28, 1.15, 0.7, 0.75, 7);
  orb(H, M.eye, 0.035, -0.08, 0.22, 0.25, 1.0, 0.7, 0.75, 6);
  orb(H, M.eye, 0.035, 0.08, 0.22, 0.25, 1.0, 0.7, 0.75, 6);
  const jaw = joint(H, 0, -0.16, 0.2);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.flesh, 0.19, 0, -0.02, 0.16, 1.08, 0.55, 0.92, 8);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.045, 0.19, s * 0.13, 0.08, 0.28, 0, 0, -s * 0.28, 6);
    cone(H, M.bone, 0.04, 0.15, s * 0.1, -0.12, 0.38, Math.PI, 0, 0, 5);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 0.69, 1.62, 0.02, -0.08, 0, side * 0.32, side, ph);
    dome(sh, M.plate, 0.33, 0, 0.08, 0, 1.05, 0.88, 1.0, Math.PI * 0.56, 9);
    taper(sh, M.bone, [[side * 0.14, 0.24, 0.02], [side * 0.34, 0.42, -0.04], [side * 0.46, 0.54, -0.2]], 0.07, 0.014, 6, 5);
    capsuleDown(sh, M.flesh, 0.19, 0.5, 8);
    const el = joint(sh, 0, -0.44, 0, -0.5, 0, side * 0.06, side, ph);
    if (side > 0) {
      capsuleDown(el, M.plate, 0.22, 0.58, 8);
      orb(el, M.plate, 0.28, 0, -0.58, 0.04, 1.05, 0.95, 1.15, 9);
      for (const dx of [-0.15, 0, 0.15]) {
        cone(el, M.bone, 0.055, 0.2, dx, -0.76, 0.14, 0.55, 0, 0, 6);
      }
    } else {
      capsuleDown(el, M.flesh, 0.2, 0.54, 8);
      orb(el, M.flesh, 0.21, 0, -0.55, 0.05, 1.0, 0.9, 1.1, 8);
      for (const dx of [-0.1, 0.03, 0.14]) {
        taper(el, M.bone, [[dx, -0.58, 0.08], [dx * 1.2, -0.8, 0.22], [dx * 1.5, -0.96, 0.38]], 0.05, 0.01, 6, 5);
      }
    }
    rig.arms.push(sh); rig.forearms.push(el);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.39, 0.82, 0, -0.16, 0, side * 0.15, side, ph);
    capsuleDown(hip, M.flesh, 0.19, 0.46, 8);
    const knee = joint(hip, 0, -0.42, 0, 0.82, 0, 0, side, ph);
    capsuleDown(knee, M.plate, 0.155, 0.46, 8);
    orb(knee, M.plate, 0.2, 0, -0.45, 0.12, 1.18, 0.56, 1.44, 8);
    for (const dx of [-0.11, 0.11]) {
      cone(knee, M.bone, 0.048, 0.18, dx, -0.49, 0.36, Math.PI / 2 - 0.15, 0, 0, 5);
    }
    rig.legs.push(hip); rig.shins.push(knee);
  }
}

// 7. Mirage Striker: mantis-bladed dasher with a crested raptor skull and scythe forelimbs.
function buildStriker(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.55; rig.bob = 0.05; rig.legAmp = 0.52; rig.kneeAmp = 0.46; rig.armAmp = 0.26;
  rig.tailAmp = 0.3; rig.headAmp = 0.08; rig.jawIdle = 0.12; rig.recoil = 0.26;
  const T = rig.torso;
  orb(T, M.plate, 0.35, 0, 1.14, -0.33, 0.84, 0.76, 1.35, 10);
  dome(T, M.plate, 0.34, 0, 1.2, -0.24, 0.86, 0.62, 1.2, Math.PI * 0.52, 9);
  orb(T, M.flesh, 0.3, 0, 1.29, 0.07, 0.92, 1.02, 0.86, 10);
  dome(T, M.plate, 0.31, 0, 1.38, 0.08, 0.98, 0.78, 0.9, Math.PI * 0.52, 9);
  orb(T, M.glow, 0.075, 0, 1.3, 0.32, 0.9, 1.1, 0.55, 6);
  for (let i = 0; i < 4; i++) {
    taper(T, M.bone, [[0, 1.46 - i * 0.12, -0.2 - i * 0.13], [0, 1.66 - i * 0.13, -0.32 - i * 0.14], [0, 1.76 - i * 0.16, -0.5 - i * 0.15]], 0.065, 0.01, 6, 5);
  }
  const t1 = joint(T, 0, 1.06, -0.68, -0.15, 0, 0);
  taper(t1, M.plate, [[0, 0, 0.08], [0, 0.02, -0.2], [0, -0.03, -0.42]], 0.14, 0.085, 7, 6);
  const t2 = joint(t1, 0, -0.02, -0.38, 0.12, 0, 0);
  taper(t2, M.flesh, [[0, 0, 0], [0, 0.03, -0.22], [0, 0.08, -0.44]], 0.085, 0.05, 6, 6);
  const t3 = joint(t2, 0, 0.07, -0.4, 0.16, 0, 0);
  taper(t3, M.bone, [[0, 0, 0], [0, 0.04, -0.2], [0, 0.14, -0.4]], 0.05, 0.008, 6, 5);
  rig.tails.push(t1, t2, t3);
  const H = joint(T, 0, 1.55, 0.28, 0.06, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.24, 0, 0.08, 0.14, 0.94, 0.88, 1.34, 10);
  dome(H, M.plate, 0.23, 0, 0.12, 0.12, 0.96, 0.8, 1.3, Math.PI * 0.54, 9);
  taper(H, M.plate, [[0, 0.03, 0.28], [0, -0.02, 0.44], [0, -0.07, 0.62]], 0.15, 0.05, 7, 6);
  taper(H, M.plate, [[0, 0.2, 0.04], [0, 0.38, -0.12], [0, 0.5, -0.36]], 0.11, 0.02, 7, 6);
  taper(H, M.bone, [[0, 0.24, -0.12], [0, 0.42, -0.3], [0, 0.48, -0.56]], 0.075, 0.012, 6, 5);
  for (const s of [-1, 1]) {
    orb(H, M.eye, 0.065, s * 0.135, 0.11, 0.29, 1.15, 0.52, 0.75, 7);
    orb(H, M.eye, 0.028, s * 0.2, 0.04, 0.25, 1, 0.7, 0.8, 6);
    taper(H, M.bone, [[s * 0.15, 0.18, 0.0], [s * 0.27, 0.34, -0.1], [s * 0.32, 0.42, -0.28]], 0.045, 0.01, 6, 5);
    cone(H, M.bone, 0.032, 0.15, s * 0.075, -0.09, 0.46, Math.PI, 0, 0, 5);
  }
  const jaw = joint(H, 0, -0.08, 0.2);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  taper(jaw, M.plate, [[0, 0, 0.02], [0, -0.07, 0.22], [0, -0.08, 0.42]], 0.1, 0.035, 6, 5);
  for (const s of [-1, 1]) cone(jaw, M.bone, 0.03, 0.13, s * 0.055, -0.01, 0.3, 0, 0, 0, 5);
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const th = joint(T, side * 0.3, 1.44, 0.1, -0.22, 0, side * 0.38, side, ph);
    orb(th, M.plate, 0.14, 0, 0.02, 0, 1.08, 0.8, 1.12, 8);
    capsuleDown(th, M.flesh, 0.09, 0.36, 7);
    const el = joint(th, 0, -0.32, 0, -1.1, 0, side * 0.1, side, ph);
    capsuleDown(el, M.plate, 0.085, 0.42, 7);
    taper(el, M.bone, [[0, -0.26, 0.02], [side * 0.03, -0.62, 0.12], [side * 0.05, -1.02, 0.3], [side * 0.02, -1.26, 0.18]], 0.095, 0.01, 8, 6);
    taper(el, M.plate, [[side * 0.06, -0.3, -0.04], [side * 0.09, -0.58, -0.02], [side * 0.08, -0.86, 0.04]], 0.07, 0.012, 6, 5);
    rig.arms.push(th); rig.forearms.push(el);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.2, 0.96, 0, -0.44, 0, side * 0.13, side, ph);
    capsuleDown(hip, M.plate, 0.14, 0.42, 8);
    const shin = joint(hip, 0, -0.38, 0, 1.04, 0, 0, side, ph);
    capsuleDown(shin, M.plate, 0.085, 0.4, 7);
    const foot = joint(shin, 0, -0.37, 0, -0.74, 0, 0, side, ph);
    capsuleDown(foot, M.flesh, 0.06, 0.26, 6);
    for (const dx of [-0.035, 0.035]) {
      cone(foot, M.bone, 0.04, 0.18, dx, -0.25, 0.1, Math.PI / 2 - 0.25, 0, 0, 5);
    }
    rig.legs.push(hip); rig.shins.push(shin);
  }
}

// 8. Basalt Warden: pillar-legged juggernaut in layered stone carapace with hammer fists.
function buildWarden(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.18; rig.bob = 0.06; rig.legAmp = 0.38; rig.kneeAmp = 0.28; rig.armAmp = 0.34;
  rig.headAmp = 0.05; rig.jawIdle = 0.12; rig.recoil = 0.24;
  const T = rig.torso;
  orb(T, M.flesh, 0.82, 0, 1.52, 0, 1.18, 0.95, 0.94, 12);
  dome(T, M.plate, 0.84, 0, 1.76, -0.12, 1.2, 0.85, 0.98, Math.PI * 0.56, 11);
  dome(T, M.plate, 0.68, 0, 1.94, 0.14, 1.05, 0.62, 0.82, Math.PI * 0.5, 10);
  orb(T, M.plate, 0.6, 0, 1.14, 0.22, 1.08, 0.72, 0.7, 10);
  dome(T, M.plate, 0.5, -0.46, 1.42, 0.42, 0.9, 0.8, 0.62, Math.PI * 0.52, 9);
  dome(T, M.plate, 0.5, 0.46, 1.42, 0.42, 0.9, 0.8, 0.62, Math.PI * 0.52, 9);
  for (const y of [1.3, 1.56, 1.82]) {
    taper(T, M.bone, [[-0.55, y, 0.34], [-0.28, y - 0.05, 0.58], [0, y - 0.07, 0.64], [0.28, y - 0.05, 0.58], [0.55, y, 0.34]], 0.055, 0.03, 8, 5);
  }
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.26;
    taper(T, M.plate, [[x, 2.2, -0.28], [x * 1.2, 2.52 + 0.06 * (2 - Math.abs(i - 2)), -0.46], [x * 1.4, 2.74 + 0.08 * (2 - Math.abs(i - 2)), -0.72]], 0.17, 0.025, 6, 5);
  }
  const H = joint(T, 0, 2.34, 0.42, 0.05, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.33, 0, 0.04, 0.06, 1.08, 0.9, 1.04, 10);
  dome(H, M.plate, 0.36, 0, 0.12, 0, 1.14, 0.82, 1.08, Math.PI * 0.56, 10);
  orb(H, M.flesh, 0.25, 0, -0.06, 0.28, 1.04, 0.82, 0.86, 9);
  for (const s of [-1, 1]) {
    taper(H, M.plate, [[s * 0.22, 0.2, 0.02], [s * 0.42, 0.4, -0.06], [s * 0.56, 0.44, -0.26]], 0.12, 0.02, 7, 5);
    taper(H, M.bone, [[s * 0.2, 0.08, 0.12], [s * 0.4, 0.14, 0.06], [s * 0.52, 0.06, -0.08]], 0.065, 0.012, 6, 5);
    orb(H, M.eye, 0.055, s * 0.14, 0.13, 0.28, 1.15, 0.65, 0.75, 7);
    orb(H, M.eye, 0.04, s * 0.19, 0.03, 0.26, 1.0, 0.65, 0.75, 6);
  }
  const jaw = joint(H, 0, -0.15, 0.22);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.plate, 0.2, 0, -0.02, 0.16, 1.1, 0.55, 0.95, 8);
  for (const s of [-1, 1]) cone(jaw, M.bone, 0.05, 0.22, s * 0.13, 0.09, 0.3, 0, 0, -s * 0.25, 6);
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 0.98, 2.0, 0.02, -0.06, 0, side * 0.3, side, ph);
    dome(sh, M.plate, 0.5, 0, 0.08, -0.02, 1.12, 0.86, 1.02, Math.PI * 0.58, 10);
    taper(sh, M.bone, [[side * 0.25, 0.3, 0.04], [side * 0.52, 0.5, -0.04], [side * 0.66, 0.54, -0.24]], 0.11, 0.018, 7, 5);
    capsuleDown(sh, M.flesh, 0.25, 0.6, 9);
    const el = joint(sh, 0, -0.52, 0, -0.42, 0, side * 0.08, side, ph);
    capsuleDown(el, M.plate, 0.27, 0.66, 9);
    orb(el, M.plate, 0.38, 0, -0.7, 0.05, 1.06, 0.92, 1.12, 10);
    dome(el, M.plate, 0.36, 0, -0.64, 0.04, 1.06, 0.7, 1.06, Math.PI * 0.52, 9);
    for (const dx of [-0.22, -0.07, 0.08, 0.22]) {
      cone(el, M.bone, 0.07, 0.24, dx, -0.94, 0.16, 0.62, 0, 0, 6);
    }
    rig.arms.push(sh); rig.forearms.push(el);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.55, 0.86, 0, -0.1, 0, side * 0.16, side, ph);
    capsuleDown(hip, M.plate, 0.26, 0.54, 9);
    const knee = joint(hip, 0, -0.48, 0, 0.5, 0, 0, side, ph);
    capsuleDown(knee, M.plate, 0.21, 0.54, 8);
    dome(knee, M.plate, 0.26, 0, -0.05, 0.18, 1.0, 1.25, 0.72, Math.PI * 0.52, 8);
    orb(knee, M.plate, 0.24, 0, -0.55, 0.13, 1.2, 0.54, 1.46, 9);
    for (const dx of [-0.14, 0.14]) cone(knee, M.bone, 0.06, 0.22, dx, -0.6, 0.42, Math.PI / 2 - 0.12, 0, 0, 6);
    rig.legs.push(hip); rig.shins.push(knee);
  }
}

// 9. Pyre Mortar: crouched furnace-beetle with a dorsal lava chimney and glowing magma sacs.
function buildMortar(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.08; rig.bob = 0.045; rig.legAmp = 0.36; rig.kneeAmp = 0.28; rig.armAmp = 0.2;
  rig.tailAmp = 0.12; rig.headAmp = 0.07; rig.jawIdle = 0.17; rig.recoil = 0.3;
  const T = rig.torso;
  orb(T, M.flesh, 0.6, 0, 1.05, 0, 1.04, 0.92, 1.12, 12);
  dome(T, M.plate, 0.58, 0, 1.25, 0.08, 1.08, 0.76, 1.06, Math.PI * 0.52, 10);
  orb(T, M.plate, 0.54, 0, 1.36, -0.56, 1.04, 1.14, 1.2, 12);
  dome(T, M.plate, 0.5, 0, 1.64, -0.58, 1.04, 0.78, 1.14, Math.PI * 0.56, 10);
  orb(T, M.membrane, 0.28, -0.48, 1.24, -0.46, 0.88, 1.08, 1.04, 9);
  orb(T, M.membrane, 0.28, 0.48, 1.24, -0.46, 0.88, 1.08, 1.04, 9);
  orb(T, M.glow, 0.085, -0.52, 1.32, -0.54, 1, 0.85, 1, 6);
  orb(T, M.glow, 0.085, 0.52, 1.32, -0.54, 1, 0.85, 1, 6);
  orb(T, M.membrane, 0.2, -0.36, 1.5, 0.22, 0.9, 0.9, 1.0, 8);
  orb(T, M.membrane, 0.2, 0.36, 1.5, 0.22, 0.9, 0.9, 1.0, 8);
  dome(T, M.plate, 0.2, 0, 1.58, -0.56, 1.0, 0.9, 1.0, Math.PI * 0.5, 8);
  const tube = joint(T, 0, 1.62, -0.48, -0.22, 0, 0);
  taper(tube, M.plate, [[0, 0, 0], [0, 0.26, -0.02], [0, 0.5, 0.06], [0, 0.64, 0.2]], 0.34, 0.27, 8, 8);
  ring(tube, M.bone, 0.29, 0.055, 0, 0.62, 0.19, Math.PI / 2 - 0.25, 0, 0, 16, 6);
  ring(tube, M.plate, 0.33, 0.06, 0, 0.3, -0.01, Math.PI / 2, 0, 0, 16, 6);
  orb(tube, M.inner, 0.24, 0, 0.66, 0.21, 1, 0.5, 1, 9);
  orb(tube, M.glow, 0.16, 0, 0.64, 0.21, 1.0, 0.5, 1.0, 8);
  orb(tube, M.glow, 0.11, 0, 0.84, 0.24, 1, 1.1, 0.8, 7);
  for (let i = 0; i < 3; i++) {
    const z = -0.78 - i * 0.26;
    taper(T, M.plate, [[0, 1.28 - i * 0.09, z + 0.2], [0, 1.42 - i * 0.1, z], [0, 1.36 - i * 0.14, z - 0.2]], 0.14, 0.03, 6, 5);
  }
  const H = joint(T, 0, 1.24, 0.54, 0.08, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.3, 0, 0.06, 0.08, 1.08, 0.86, 1.06, 10);
  dome(H, M.plate, 0.28, 0, 0.1, 0.02, 1.1, 0.82, 1.04, Math.PI * 0.54, 9);
  orb(H, M.flesh, 0.21, 0, -0.05, 0.3, 1.05, 0.78, 0.86, 8);
  orb(H, M.eye, 0.05, -0.16, 0.12, 0.29, 1.15, 0.68, 0.75, 7);
  orb(H, M.eye, 0.05, 0.16, 0.12, 0.29, 1.15, 0.68, 0.75, 7);
  orb(H, M.eye, 0.035, 0, 0.2, 0.32, 1.0, 0.75, 0.75, 6);
  for (const s of [-1, 1]) {
    taper(H, M.plate, [[s * 0.2, 0.2, 0.04], [s * 0.36, 0.38, -0.04], [s * 0.46, 0.42, -0.22]], 0.085, 0.018, 6, 5);
  }
  const jaw = joint(H, 0, -0.13, 0.22);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.flesh, 0.2, 0, -0.02, 0.18, 1.1, 0.58, 0.96, 8);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.045, 0.17, s * 0.13, 0.07, 0.31, 0, 0, -s * 0.2, 6);
    cone(H, M.bone, 0.04, 0.13, s * 0.09, -0.14, 0.4, Math.PI, 0, 0, 5);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 0.56, 1.24, 0.2, -0.15, 0, side * 0.34, side, ph);
    orb(sh, M.plate, 0.19, 0, 0.02, 0, 1.08, 0.8, 1.1, 8);
    capsuleDown(sh, M.flesh, 0.11, 0.34, 7);
    const el = joint(sh, 0, -0.3, 0, -0.82, 0, side * 0.12, side, ph);
    capsuleDown(el, M.plate, 0.1, 0.34, 7);
    for (const dx of [-0.06, 0.02, 0.08]) {
      taper(el, M.bone, [[dx, -0.3, 0.06], [dx * 1.2, -0.48, 0.18], [dx * 1.3, -0.6, 0.32]], 0.04, 0.008, 5, 5);
    }
    rig.arms.push(sh); rig.forearms.push(el);
    for (const [z, pOff] of [[0.32, 0], [-0.42, Math.PI]] as const) {
      const lph = pOff + (side > 0 ? Math.PI : 0);
      const hip = joint(T, side * 0.48, 0.76, z, -0.08, 0, side * 0.5, side, lph);
      capsuleDown(hip, M.flesh, 0.15, 0.4, 8);
      const knee = joint(hip, 0, -0.35, 0, 0.1, 0, -side * 1.02, side, lph);
      capsuleDown(knee, M.plate, 0.125, 0.44, 8);
      orb(knee, M.plate, 0.15, 0, -0.42, 0.1, 1.15, 0.55, 1.42, 8);
      rig.legs.push(hip); rig.shins.push(knee);
    }
  }
}

// 10. Ash Wraith: hovering manta-winged specter with a horned skull and rib-cage core.
function buildWraith(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.2; rig.bob = 0.075; rig.legAmp = 0; rig.kneeAmp = 0; rig.armAmp = 0.16;
  rig.wingAmp = 0.55; rig.tailAmp = 0.3; rig.headAmp = 0.1; rig.jawIdle = 0.22; rig.recoil = 0.28;
  rig.hover = true; rig.rise = 0;
  const T = rig.torso;
  orb(T, M.flesh, 0.38, 0, 0.05, 0, 0.9, 0.96, 1.24, 10);
  dome(T, M.plate, 0.34, 0, 0.14, -0.08, 0.96, 0.82, 1.18, Math.PI * 0.52, 9);
  for (let i = 0; i < 3; i++) {
    const y = 0.2 - i * 0.15;
    taper(T, M.bone, [[-0.33, y, -0.15], [-0.36, y - 0.03, 0.12], [-0.18, y - 0.06, 0.33], [0, y - 0.07, 0.39], [0.18, y - 0.06, 0.33], [0.36, y - 0.03, 0.12], [0.33, y, -0.15]], 0.036, 0.022, 8, 5);
  }
  orb(T, M.membrane, 0.22, 0, 0.05, 0.27, 0.95, 1.16, 0.6, 9);
  orb(T, M.glow, 0.12, 0, 0.05, 0.36, 1, 1.08, 0.7, 8);
  const core = orb(T, M.glow, 0.13, 0, 0.05, 0.38, 1, 1.08, 0.7, 8);
  rig.cores.push(core);
  for (let i = 0; i < 5; i++) {
    const a = -0.8 + i * 0.4;
    const tt = joint(T, Math.sin(a) * 0.23, -0.14, Math.cos(a) * 0.16 - 0.04, 0.15 * Math.cos(a), 0, 0, i % 2 === 0 ? 1 : -1, i * 0.8);
    taper(tt, i % 2 === 0 ? M.membrane : M.flesh, [[0, 0, 0], [Math.sin(a) * 0.12, -0.3, Math.cos(a) * 0.1 + 0.04], [Math.sin(a) * 0.24, -0.62, Math.cos(a) * 0.2 + 0.14], [Math.sin(a) * 0.18, -0.9, Math.cos(a) * 0.28 + 0.28]], 0.1, 0.012, 7, 5);
    rig.tendrils.push(tt);
  }
  for (let i = 0; i < 3; i++) {
    taper(T, M.membrane, [[0, 0.22 + i * 0.07, -0.3], [0.02 * (i - 1), 0.18 + i * 0.06, -0.62], [0.05 * (i - 1), 0.02 + i * 0.07, -0.96 - i * 0.08]], 0.12, 0.015, 6, 5);
  }
  const H = joint(T, 0, 0.34, 0.24, 0.05, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.21, 0, 0.08, 0.12, 0.95, 0.9, 1.22, 10);
  dome(H, M.plate, 0.21, 0, 0.12, 0.1, 0.98, 0.86, 1.25, Math.PI * 0.56, 9);
  taper(H, M.plate, [[0, 0.04, 0.25], [0, 0.0, 0.4], [0, -0.05, 0.56]], 0.13, 0.045, 7, 6);
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.13, 0.2, 0.06], [s * 0.24, 0.38, -0.06], [s * 0.3, 0.48, -0.32]], 0.06, 0.012, 7, 5);
    taper(H, M.bone, [[s * 0.18, 0.08, 0.04], [s * 0.34, 0.18, -0.1], [s * 0.44, 0.18, -0.32]], 0.048, 0.01, 6, 5);
    orb(H, M.eye, 0.055, s * 0.095, 0.12, 0.3, 1.15, 0.7, 0.75, 7);
    orb(H, M.eye, 0.03, s * 0.16, 0.04, 0.27, 1.0, 0.7, 0.8, 6);
  }
  orb(H, M.eye, 0.04, 0, 0.2, 0.28, 0.85, 1.3, 0.7, 6);
  const jaw = joint(H, 0, -0.08, 0.2);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  taper(jaw, M.plate, [[0, 0, 0.02], [0, -0.07, 0.2], [0, -0.1, 0.38]], 0.095, 0.03, 6, 5);
  for (const s of [-1, 1]) cone(jaw, M.bone, 0.026, 0.12, s * 0.05, -0.01, 0.27, 0, 0, 0, 5);
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const wk = joint(T, side * 0.29, 0.2, -0.05, 0.05, 0, side * 0.16, side, ph);
    wingPanel(wk, M.membrane, side, 1.36, 0.98, 0, 0, 0, 0);
    wingPanel(wk, M.flesh, side, 0.72, 0.55, -0.03, 0.06, 0.14, -0.12);
    taper(wk, M.bone, [[0, 0, 0], [side * 0.46, 0.08, 0.12], [side * 0.92, 0.17, 0.16], [side * 1.32, 0.18, 0.02]], 0.06, 0.012, 8, 5);
    taper(wk, M.bone, [[0, 0, 0.02], [side * 0.34, 0.02, 0.3], [side * 0.62, -0.01, 0.44]], 0.04, 0.009, 6, 5);
    taper(wk, M.bone, [[0, 0, 0.02], [side * 0.28, -0.04, -0.02], [side * 0.5, -0.12, -0.28]], 0.036, 0.008, 6, 5);
    rig.wings.push(wk);
  }
}

// 11. Colossus Hound: armored four-legged beast with a spined mane, tusks and barbed tail.
function buildHound(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.32; rig.bob = 0.055; rig.legAmp = 0.54; rig.kneeAmp = 0.42; rig.armAmp = 0;
  rig.tailAmp = 0.3; rig.headAmp = 0.07; rig.jawIdle = 0.15; rig.recoil = 0.16;
  const T = rig.torso;
  orb(T, M.flesh, 0.82, 0, 1.6, -0.12, 1.0, 0.94, 1.62, 13);
  dome(T, M.plate, 0.78, 0, 1.86, -0.24, 1.06, 0.76, 1.38, Math.PI * 0.56, 12);
  dome(T, M.plate, 0.56, 0, 1.98, -0.56, 1.04, 0.68, 1.0, Math.PI * 0.52, 10);
  orb(T, M.plate, 0.48, 0, 1.2, 0.52, 1.0, 0.72, 0.9, 9);
  for (const s of [-1, 1]) {
    dome(T, M.plate, 0.5, s * 0.62, 1.72, 0.62, 0.95, 0.85, 1.0, Math.PI * 0.56, 10);
    taper(T, M.bone, [[s * 0.62, 2.1, 0.62], [s * 0.84, 2.42, 0.42], [s * 0.96, 2.6, 0.14]], 0.11, 0.018, 7, 5);
    taper(T, M.bone, [[s * 0.66, 2.16, 0.08], [s * 0.9, 2.48, -0.1], [s * 1.02, 2.56, -0.38]], 0.1, 0.018, 7, 5);
    dome(T, M.plate, 0.45, s * 0.66, 1.52, -0.72, 0.9, 0.9, 1.05, Math.PI * 0.56, 9);
  }
  for (let i = 0; i < 5; i++) {
    const z = 0.82 - i * 0.34;
    const h = i === 1 || i === 2 ? 0.44 : 0.32;
    taper(T, M.plate, [[0, 2.25, z], [0, 2.25 + h * 0.72, z - 0.14], [0, 2.25 + h, z - 0.42]], 0.12, 0.02, 6, 5);
  }
  for (let i = 0; i < 3; i++) {
    const z = 0.5 - i * 0.42;
    taper(T, M.bone, [[-0.78, 1.78 - i * 0.03, z - 0.12], [-0.86, 1.54, z], [-0.74, 1.26, z + 0.12], [-0.44, 1.06, z + 0.06]], 0.065, 0.024, 8, 5);
    taper(T, M.bone, [[0.78, 1.78 - i * 0.03, z - 0.12], [0.86, 1.54, z], [0.74, 1.26, z + 0.12], [0.44, 1.06, z + 0.06]], 0.065, 0.024, 8, 5);
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const tt = joint(T, s * 0.38, 1.9 - i * 0.04, 0.38 - i * 0.28, -0.45, 0, 0, s, i * 0.7);
      taper(tt, i % 2 === 0 ? M.membrane : M.plate, [[0, 0, 0], [s * 0.16, -0.22, -0.28], [s * 0.22, -0.58, -0.52], [s * 0.14, -0.9, -0.66]], 0.14, 0.012, 7, 5);
      rig.tendrils.push(tt);
    }
  }
  orb(T, M.flesh, 0.42, 0, 1.78, 1.18, 0.92, 0.9, 1.1, 10);
  dome(T, M.plate, 0.4, 0, 1.96, 1.14, 0.98, 0.78, 1.12, Math.PI * 0.56, 9);
  const H = joint(T, 0, 1.82, 1.32, 0.08, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.45, 0, 0.14, 0.36, 0.98, 0.86, 1.08, 11);
  dome(H, M.plate, 0.44, 0, 0.2, 0.32, 1.0, 0.82, 1.12, Math.PI * 0.56, 10);
  taper(H, M.plate, [[0, 0.18, 0.68], [0, 0.12, 0.94], [0, 0.05, 1.18]], 0.33, 0.2, 8, 7);
  orb(H, M.flesh, 0.2, 0, 0.04, 1.05, 1.0, 0.75, 0.9, 8);
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.26, 0.36, 0.3], [s * 0.4, 0.58, 0.06], [s * 0.46, 0.74, -0.22], [s * 0.38, 0.82, -0.46]], 0.105, 0.014, 8, 6);
    taper(H, M.bone, [[s * 0.3, 0.24, 0.62], [s * 0.42, 0.36, 0.5], [s * 0.48, 0.44, 0.34]], 0.055, 0.011, 6, 5);
    orb(H, M.eye, 0.075, s * 0.24, 0.22, 0.84, 1.15, 0.48, 0.75, 7);
    orb(H, M.eye, 0.042, s * 0.3, 0.12, 0.68, 1.0, 0.65, 0.8, 6);
    cone(H, M.bone, 0.055, 0.22, s * 0.15, -0.02, 1.06, Math.PI, 0, 0, 6);
  }
  orb(H, M.bone, 0.1, 0, 0.22, 1.18, 1.0, 0.7, 0.7, 7);
  const jaw = joint(H, 0, -0.04, 0.76);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  taper(jaw, M.plate, [[0, 0, 0.02], [0, -0.1, 0.26], [0, -0.14, 0.5]], 0.27, 0.15, 8, 6);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.06, 0.26, s * 0.16, 0.06, 0.48, 0, 0, -s * 0.2, 6);
    cone(jaw, M.bone, 0.045, 0.2, s * 0.11, 0.04, 0.28, 0, 0, -s * 0.12, 6);
  }
  orb(jaw, M.membrane, 0.16, 0, 0.02, 0.28, 1.0, 0.45, 1.15, 8);
  const legDefs: Array<[number, number, number]> = [[0.6, 0.74, 0], [-0.6, 0.86, 0], [0.6, -0.8, Math.PI], [-0.6, -0.74, Math.PI]];
  for (let i = 0; i < 4; i++) {
    const [lx, lz, base] = legDefs[i];
    const side = lx > 0 ? 1 : -1;
    const ph = base + (side > 0 ? Math.PI : 0);
    const front = lz > 0;
    const hip = joint(T, lx, front ? 1.34 : 1.38, lz, front ? -0.18 : 0.16, 0, side * 0.17, side, ph);
    dome(hip, M.plate, 0.34, side * 0.05, 0.08, 0, 0.95, 0.86, 1.04, Math.PI * 0.56, 9);
    capsuleDown(hip, M.flesh, 0.22 + (front ? 0.04 : 0), front ? 0.56 : 0.58, 9);
    const knee = joint(hip, 0, -0.5, 0, front ? 0.52 : -0.36, 0, 0, side, ph);
    capsuleDown(knee, M.plate, 0.17, front ? 0.54 : 0.56, 8);
    orb(knee, M.plate, 0.22, 0, -0.5, 0.1, 1.18, 0.56, 1.5, 9);
    for (const dx of [-0.12, 0, 0.12]) {
      taper(knee, M.bone, [[dx, -0.53, 0.28], [dx * 1.2, -0.58, 0.5], [dx * 1.3, -0.7, 0.66]], 0.052, 0.009, 5, 5);
    }
    rig.legs.push(hip); rig.shins.push(knee);
  }
  const t1 = joint(T, 0, 1.62, -1.36, -0.1, 0, 0);
  taper(t1, M.flesh, [[0, 0, 0], [0, 0.06, -0.3], [0, 0.04, -0.54]], 0.2, 0.14, 7, 6);
  dome(t1, M.plate, 0.2, 0, 0.04, -0.24, 1.0, 0.8, 1.55, Math.PI * 0.52, 8);
  const t2 = joint(t1, 0, 0.04, -0.48, 0.1, 0, 0);
  taper(t2, M.plate, [[0, 0, 0], [0, 0.08, -0.26], [0, 0.2, -0.46]], 0.14, 0.085, 7, 6);
  const t3 = joint(t2, 0, 0.18, -0.4, 0.14, 0, 0);
  taper(t3, M.bone, [[0, 0, 0], [0, 0.08, -0.24], [0, 0.22, -0.42]], 0.09, 0.012, 6, 5);
  for (const s of [-1, 1]) cone(t3, M.bone, 0.055, 0.22, s * 0.06, 0.06, -0.24, -0.75, 0, s * 0.45, 6);
  rig.tails.push(t1, t2, t3);
}

// 12. Citadel Champion: towering bone-plated sword knight with a horned crown and tattered cape.
function buildChampion(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.16; rig.bob = 0.05; rig.legAmp = 0.46; rig.kneeAmp = 0.36; rig.armAmp = 0.25;
  rig.tailAmp = 0.2; rig.headAmp = 0.06; rig.jawIdle = 0.1; rig.recoil = 0.24;
  const T = rig.torso;
  orb(T, M.plate, 0.36, 0, 1.52, 0, 1.12, 0.72, 0.96, 10);
  orb(T, M.flesh, 0.3, 0, 1.9, 0, 0.92, 0.98, 0.84, 9);
  orb(T, M.flesh, 0.48, 0, 2.26, 0.0, 1.08, 0.96, 0.86, 11);
  orb(T, M.plate, 0.45, 0, 2.3, 0.13, 1.04, 0.86, 0.74, 10);
  dome(T, M.plate, 0.46, 0, 2.4, 0.08, 1.1, 0.85, 0.9, Math.PI * 0.56, 10);
  dome(T, M.plate, 0.34, 0, 2.22, -0.12, 1.05, 0.75, 0.72, Math.PI * 0.52, 8);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const y = 2.12 + i * 0.14;
      taper(T, M.bone, [[s * 0.44, y, -0.08], [s * 0.48, y - 0.03, 0.18], [s * 0.34, y - 0.06, 0.38], [s * 0.16, y - 0.06, 0.42]], 0.048, 0.024, 7, 5);
    }
    taper(T, M.plate, [[s * 0.14, 1.92, -0.26], [s * 0.22, 2.1, -0.4], [s * 0.16, 2.36, -0.48]], 0.12, 0.025, 6, 5);
  }
  orb(T, M.glow, 0.11, 0, 2.14, 0.45, 1.0, 1.22, 0.62, 8);
  for (const [x, top, out] of [[0, 2.46, 0.32], [-0.34, 2.4, 0.28], [0.34, 2.4, 0.28]] as const) {
    taper(T, M.membrane, [[x, top, -0.14], [x * 1.25, 1.76, -0.44], [x * 1.05, 1.08, -0.62], [x * 1.22, 0.72, -0.5 + out * 0.2]], 0.24, 0.025, 7, 5);
  }
  const H = joint(T, 0, 2.76, 0.06, 0.03, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.23, 0, 0.08, 0.08, 0.95, 1.04, 1.08, 10);
  dome(H, M.plate, 0.23, 0, 0.13, 0.06, 0.97, 0.92, 1.12, Math.PI * 0.55, 9);
  orb(H, M.bone, 0.18, 0, 0.04, 0.22, 0.88, 0.92, 0.78, 9);
  orb(H, M.inner, 0.062, -0.075, 0.075, 0.32, 1.0, 0.85, 0.5, 7);
  orb(H, M.inner, 0.062, 0.075, 0.075, 0.32, 1.0, 0.85, 0.5, 7);
  orb(H, M.eye, 0.028, -0.075, 0.07, 0.345, 1.2, 0.8, 0.6, 6);
  orb(H, M.eye, 0.028, 0.075, 0.07, 0.345, 1.2, 0.8, 0.6, 6);
  taper(H, M.bone, [[0, 0.26, 0.02], [0, 0.46, -0.06], [0, 0.64, -0.24]], 0.075, 0.012, 7, 5);
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.14, 0.2, 0.0], [s * 0.27, 0.4, -0.08], [s * 0.34, 0.52, -0.28]], 0.06, 0.012, 7, 5);
    taper(H, M.plate, [[s * 0.2, 0.1, 0.02], [s * 0.38, 0.2, -0.08], [s * 0.48, 0.2, -0.28]], 0.055, 0.01, 6, 5);
  }
  const jaw = joint(H, 0, -0.07, 0.2);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  taper(jaw, M.plate, [[0, 0, 0.02], [0, -0.055, 0.16], [0, -0.07, 0.3]], 0.09, 0.04, 6, 5);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.026, 0.11, s * 0.05, 0.01, 0.24, Math.PI, 0, 0, 5);
    cone(H, M.bone, 0.026, 0.1, s * 0.045, -0.1, 0.31, Math.PI, 0, 0, 5);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 0.62, 2.46, 0, -0.06, 0, side * 0.28, side, ph);
    orb(sh, M.plate, 0.27, 0, 0.03, 0, 1.08, 0.72, 1.04, 9);
    dome(sh, M.plate, 0.31, 0, 0.09, -0.01, 1.1, 0.86, 1.06, Math.PI * 0.58, 9);
    taper(sh, M.bone, [[side * 0.2, 0.18, 0.02], [side * 0.38, 0.38, -0.04], [side * 0.5, 0.5, -0.22]], 0.075, 0.014, 6, 5);
    taper(sh, M.bone, [[side * 0.26, 0.06, 0.04], [side * 0.44, 0.12, 0.0], [side * 0.56, 0.1, -0.14]], 0.052, 0.01, 6, 5);
    capsuleDown(sh, M.flesh, 0.15, 0.56, 8);
    const el = joint(sh, 0, -0.5, 0, side > 0 ? -0.62 : -0.2, 0, side * 0.08, side, ph);
    orb(el, M.plate, 0.16, 0, 0.0, -0.02, 1.0, 0.9, 1.05, 8);
    capsuleDown(el, M.plate, 0.13, 0.5, 8);
    if (side > 0) {
      orb(el, M.flesh, 0.12, 0, -0.48, 0.02, 1.0, 0.9, 1.05, 7);
      taper(el, M.bone, [[-0.19, -0.3, 0.04], [0, -0.25, 0.08], [0.21, -0.31, 0.04]], 0.058, 0.032, 7, 5);
      taper(el, M.plate, [[0, -0.34, 0.03], [0, -0.86, 0.12], [0, -1.4, 0.24], [-0.04, -1.74, 0.08]], 0.165, 0.016, 9, 6);
      taper(el, M.bone, [[side * 0.075, -0.38, 0.05], [side * 0.085, -0.9, 0.16], [side * 0.04, -1.52, 0.2]], 0.042, 0.008, 6, 5);
      orb(el, M.glow, 0.055, 0, -0.29, 0.13, 1.0, 1.3, 0.65, 6);
    } else {
      orb(el, M.flesh, 0.11, 0, -0.48, 0.03, 1.0, 0.9, 1.05, 7);
      orb(el, M.plate, 0.235, 0, -0.34, 0.09, 0.98, 1.25, 0.28, 9);
      dome(el, M.plate, 0.225, 0, -0.25, 0.095, 1.0, 1.0, 0.34, Math.PI * 0.52, 8);
      orb(el, M.glow, 0.06, 0, -0.34, 0.165, 1.0, 1.3, 0.4, 6);
    }
    rig.arms.push(sh); rig.forearms.push(el);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.28, 1.4, 0, -0.06, 0, side * 0.08, side, ph);
    capsuleDown(hip, M.plate, 0.18, 0.6, 9);
    const knee = joint(hip, 0, -0.58, 0, 0.34, 0, 0, side, ph);
    orb(knee, M.plate, 0.18, 0, 0.0, 0.07, 1.0, 0.86, 1.08, 8);
    dome(knee, M.plate, 0.18, 0, 0.04, 0.06, 1.0, 0.85, 1.05, Math.PI * 0.52, 8);
    capsuleDown(knee, M.plate, 0.15, 0.64, 8);
    orb(knee, M.plate, 0.19, 0, -0.64, 0.12, 1.15, 0.52, 1.56, 9);
    for (const dx of [-0.1, 0, 0.1]) {
      taper(knee, M.bone, [[dx, -0.66, 0.28], [dx * 1.15, -0.69, 0.46], [dx * 1.25, -0.74, 0.64]], 0.05, 0.009, 5, 5);
    }
    rig.legs.push(hip); rig.shins.push(knee);
  }
}

// 13. Pharaoh Dreadnought: colossal armored god-king with a fan headdress, sun core and khopesh arm.
function buildDreadnought(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.12; rig.bob = 0.06; rig.legAmp = 0.36; rig.kneeAmp = 0.27; rig.armAmp = 0.24;
  rig.tailAmp = 0.25; rig.headAmp = 0.06; rig.jawIdle = 0.14; rig.recoil = 0.2;
  const T = rig.torso;
  orb(T, M.plate, 0.62, 0, 1.5, 0, 1.14, 0.74, 0.96, 11);
  orb(T, M.flesh, 0.6, 0, 2.05, 0, 1.05, 0.88, 0.84, 11);
  orb(T, M.flesh, 1.02, 0, 2.78, 0, 1.2, 0.96, 0.88, 13);
  dome(T, M.plate, 1.0, 0, 3.08, -0.18, 1.16, 0.76, 0.96, Math.PI * 0.56, 12);
  dome(T, M.plate, 0.78, 0, 3.24, 0.14, 1.08, 0.62, 0.82, Math.PI * 0.52, 10);
  orb(T, M.plate, 0.56, 0, 1.82, 0.36, 1.08, 0.72, 0.72, 10);
  for (const s of [-1, 1]) {
    dome(T, M.plate, 0.5, s * 0.58, 2.5, 0.66, 0.96, 0.84, 0.58, Math.PI * 0.54, 9);
    dome(T, M.plate, 0.44, s * 0.46, 1.98, 0.48, 0.96, 0.82, 0.62, Math.PI * 0.54, 9);
  }
  orb(T, M.membrane, 0.35, 0, 2.72, 0.78, 1.14, 1.3, 0.58, 10);
  orb(T, M.glow, 0.2, 0, 2.72, 1.0, 1.05, 1.18, 0.62, 9);
  const core = orb(T, M.glow, 0.2, 0, 2.72, 1.02, 1.05, 1.18, 0.62, 9);
  rig.cores.push(core);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const y = 2.54 + i * 0.19;
      taper(T, M.bone, [[s * 0.98, y, 0.04], [s * 1.04, y - 0.04, 0.36], [s * 0.76, y - 0.08, 0.68], [s * 0.38, y - 0.08, 0.78]], 0.085, 0.035, 8, 6);
    }
  }
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.38;
    const h = 0.82 - Math.abs(i - 2) * 0.15;
    taper(T, M.plate, [[x, 3.32, -0.42], [x * 1.12, 3.32 + h * 0.7, -0.66], [x * 1.22, 3.32 + h, -0.98]], 0.2, 0.025, 7, 5);
  }
  for (const x of [-0.34, 0, 0.34]) {
    taper(T, M.membrane, [[x, 3.16, -0.42], [x * 1.35, 2.2, -0.84], [x * 1.15, 1.26, -0.98], [x * 1.3, 0.76, -0.8]], 0.28, 0.03, 7, 5);
  }
  const H = joint(T, 0, 4.04, 0.24, 0.04, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.42, 0, 0.1, 0.12, 1.0, 0.95, 1.1, 11);
  dome(H, M.plate, 0.42, 0, 0.16, 0.08, 1.02, 0.9, 1.12, Math.PI * 0.56, 10);
  orb(H, M.bone, 0.32, 0, 0.03, 0.38, 0.9, 0.98, 0.82, 10);
  taper(H, M.plate, [[0, 0.02, 0.62], [0, -0.03, 0.84], [0, -0.08, 1.02]], 0.22, 0.13, 8, 7);
  orb(H, M.eye, 0.07, -0.17, 0.14, 0.58, 1.15, 0.58, 0.75, 7);
  orb(H, M.eye, 0.07, 0.17, 0.14, 0.58, 1.15, 0.58, 0.75, 7);
  orb(H, M.eye, 0.04, -0.27, 0.04, 0.47, 1.0, 0.65, 0.8, 6);
  orb(H, M.eye, 0.04, 0.27, 0.04, 0.47, 1.0, 0.65, 0.8, 6);
  orb(H, M.glow, 0.085, 0, 0.24, 0.56, 0.8, 1.35, 0.7, 7);
  for (let i = 0; i < 7; i++) {
    const a = -1.05 + (i / 6) * 2.1;
    const spread = Math.sin(a);
    const lift = Math.cos(a);
    taper(H, i % 2 === 0 ? M.plate : M.bone, [
      [spread * 0.18, 0.3, -0.06],
      [spread * 0.48, 0.62 + lift * 0.06, -0.2],
      [spread * (0.66 + lift * 0.12), 0.9 + lift * 0.22, -0.4],
    ], 0.13, 0.014, 7, 5);
  }
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.32, 0.14, 0.06], [s * 0.56, 0.26, -0.08], [s * 0.72, 0.16, -0.34]], 0.1, 0.014, 7, 5);
  }
  const jaw = joint(H, 0, -0.14, 0.4);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.plate, 0.24, 0, -0.02, 0.28, 1.12, 0.6, 1.02, 9);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.06, 0.26, s * 0.16, 0.08, 0.5, 0, 0, -s * 0.2, 6);
    cone(jaw, M.bone, 0.045, 0.18, s * 0.09, 0.06, 0.36, 0, 0, -s * 0.1, 6);
    cone(H, M.bone, 0.055, 0.22, s * 0.12, -0.2, 0.66, Math.PI, 0, 0, 6);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 1.28, 3.24, 0.04, -0.06, 0, side * 0.28, side, ph);
    dome(sh, M.plate, 0.52, 0, 0.12, -0.02, 1.12, 0.86, 1.04, Math.PI * 0.58, 10);
    orb(sh, M.plate, 0.44, 0, 0.04, 0, 1.08, 0.74, 1.02, 9);
    taper(sh, M.bone, [[side * 0.28, 0.34, 0.04], [side * 0.58, 0.58, -0.04], [side * 0.78, 0.66, -0.28]], 0.12, 0.018, 7, 5);
    taper(sh, M.plate, [[side * 0.34, 0.16, 0.12], [side * 0.64, 0.24, 0.02], [side * 0.82, 0.2, -0.2]], 0.095, 0.014, 7, 5);
    capsuleDown(sh, M.flesh, 0.3, 0.8, 9);
    const el = joint(sh, 0, -0.74, 0, -0.34, 0, side * 0.08, side, ph);
    orb(el, M.plate, 0.3, 0, 0.0, -0.02, 1.0, 0.9, 1.05, 9);
    capsuleDown(el, M.plate, 0.27, 0.8, 9);
    orb(el, M.plate, 0.36, 0, -0.82, 0.05, 1.1, 0.95, 1.12, 10);
    for (const dx of [-0.2, -0.06, 0.08, 0.2]) {
      taper(el, M.bone, [[dx, -0.9, 0.16], [dx * 1.2, -1.12, 0.34], [dx * 1.3, -1.24, 0.52]], 0.065, 0.01, 6, 5);
    }
    if (side > 0) {
      taper(el, M.plate, [[0, -0.86, 0.1], [0, -1.36, 0.28], [-0.08, -2.0, 0.42], [0.14, -2.5, 0.22], [0.06, -2.76, -0.04]], 0.2, 0.018, 9, 6);
      taper(el, M.bone, [[0.1, -0.9, 0.13], [0.11, -1.44, 0.32], [0.04, -2.1, 0.4]], 0.05, 0.01, 6, 5);
    }
    rig.arms.push(sh); rig.forearms.push(el);

    const ph2 = ph + Math.PI * 0.5;
    const sh2 = joint(T, side * 1.0, 2.54, 0.26, -0.12, 0, side * 0.42, side, ph2);
    dome(sh2, M.plate, 0.34, 0, 0.06, 0, 1.0, 0.8, 1.0, Math.PI * 0.56, 8);
    capsuleDown(sh2, M.flesh, 0.21, 0.5, 8);
    const el2 = joint(sh2, 0, -0.44, 0, -0.82, 0, side * 0.1, side, ph2);
    capsuleDown(el2, M.plate, 0.18, 0.5, 8);
    for (const dx of [-0.12, 0.02, 0.14]) {
      taper(el2, M.bone, [[dx, -0.44, 0.08], [dx * 1.2, -0.66, 0.2], [dx * 1.3, -0.8, 0.36]], 0.05, 0.009, 5, 5);
    }
    rig.arms.push(sh2); rig.forearms.push(el2);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.64, 1.42, 0, -0.06, 0, side * 0.1, side, ph);
    capsuleDown(hip, M.plate, 0.36, 0.76, 10);
    const knee = joint(hip, 0, -0.64, 0, 0.32, 0, 0, side, ph);
    dome(knee, M.plate, 0.3, 0, 0.08, 0.14, 1.0, 0.92, 1.05, Math.PI * 0.52, 9);
    capsuleDown(knee, M.plate, 0.28, 0.7, 9);
    orb(knee, M.plate, 0.33, 0, -0.66, 0.14, 1.2, 0.52, 1.52, 10);
    for (const dx of [-0.2, -0.05, 0.1, 0.22]) {
      taper(knee, M.bone, [[dx, -0.68, 0.34], [dx * 1.15, -0.72, 0.56], [dx * 1.25, -0.8, 0.76]], 0.07, 0.011, 6, 5);
    }
    rig.legs.push(hip); rig.shins.push(knee);
  }
  const t1 = joint(T, 0, 1.36, -0.64, -0.22, 0, 0);
  taper(t1, M.flesh, [[0, 0, 0], [0, 0.12, -0.42], [0, 0.18, -0.86]], 0.24, 0.15, 8, 6);
  const t2 = joint(t1, 0, 0.16, -0.7, 0.12, 0, 0);
  taper(t2, M.plate, [[0, 0, 0], [0, 0.12, -0.4], [0, 0.3, -0.74]], 0.17, 0.07, 7, 6);
  const t3 = joint(t2, 0, 0.26, -0.62, 0.16, 0, 0);
  taper(t3, M.bone, [[0, 0, 0], [0, 0.12, -0.34], [0, 0.34, -0.6]], 0.1, 0.014, 6, 5);
  rig.tails.push(t1, t2, t3);
}

// 14. Sun Engine Titan: final boss colossus with a caged solar core, rotating sun halo, crown rays and four arms.
function buildTitan(rig: EnemyRig, M: EnemyMats): void {
  rig.stride = 1.0; rig.bob = 0.075; rig.legAmp = 0.34; rig.kneeAmp = 0.25; rig.armAmp = 0.22;
  rig.tailAmp = 0.25; rig.headAmp = 0.05; rig.jawIdle = 0.14; rig.recoil = 0.18;
  const T = rig.torso;
  orb(T, M.plate, 0.86, 0, 2.24, 0, 1.25, 0.76, 1.0, 12);
  orb(T, M.flesh, 0.74, 0, 2.94, 0, 1.05, 0.9, 0.86, 11);
  orb(T, M.flesh, 1.5, 0, 4.02, 0, 1.28, 1.08, 0.9, 16);
  dome(T, M.plate, 1.46, 0, 4.48, -0.28, 1.24, 0.8, 1.0, Math.PI * 0.56, 14);
  dome(T, M.plate, 1.12, 0, 4.62, 0.22, 1.16, 0.62, 0.86, Math.PI * 0.52, 11);
  orb(T, M.plate, 0.82, 0, 2.56, 0.5, 1.12, 0.72, 0.74, 11);
  for (const s of [-1, 1]) {
    dome(T, M.plate, 0.66, s * 0.88, 3.56, 0.8, 0.96, 0.86, 0.62, Math.PI * 0.54, 10);
    dome(T, M.plate, 0.58, s * 0.7, 2.86, 0.62, 0.96, 0.82, 0.66, Math.PI * 0.54, 9);
  }
  orb(T, M.membrane, 0.56, 0, 3.94, 1.06, 1.15, 1.28, 0.58, 11);
  orb(T, M.glow, 0.3, 0, 3.94, 1.34, 1.08, 1.14, 0.66, 10);
  const core = orb(T, M.glow, 0.3, 0, 3.94, 1.35, 1.08, 1.14, 0.66, 10);
  rig.cores.push(core);
  ring(T, M.plate, 0.72, 0.1, 0, 3.94, 1.2, 0, 0, 0, 22, 7);
  ring(T, M.glow, 0.53, 0.04, 0, 3.94, 1.27, 0, 0, 0, 22, 5);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    cone(T, M.bone, 0.075, 0.32, Math.cos(a) * 0.82, 3.94 + Math.sin(a) * 0.82, 1.24, 0, 0, a - Math.PI / 2, 5);
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const y = 3.52 + i * 0.28;
      taper(T, M.bone, [[s * 1.38, y, 0.28], [s * 1.36, y - 0.03, 0.58], [s * 1.02, y - 0.08, 0.92], [s * 0.56, y - 0.08, 1.0]], 0.115, 0.04, 8, 6);
    }
  }
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.42;
    const h = 1.04 - Math.abs(i - 3) * 0.13;
    taper(T, M.plate, [[x, 4.86, -0.56], [x * 1.14, 4.86 + h * 0.7, -0.92], [x * 1.26, 4.86 + h, -1.34]], 0.24, 0.03, 7, 5);
  }
  for (let i = 0; i < 4; i++) {
    const s = i < 2 ? -1 : 1;
    const off = i % 2 === 0 ? 0 : 0.46;
    const tt = joint(T, s * (0.6 + off), 5.0, -0.48, -0.5, 0, 0, s, i * 0.7);
    taper(tt, i % 2 === 0 ? M.plate : M.membrane, [[0, 0, 0], [s * 0.38, 0.2, -0.26], [s * 0.62, 0.06, -0.8], [s * 0.52, -0.56, -1.2], [s * 0.34, -1.3, -1.26]], 0.32, 0.025, 8, 6);
    if (i === 0) taper(tt, M.bone, [[-0.2, 0.04, -0.02], [-0.56, 0.3, -0.26], [-0.88, 0.38, -0.7]], 0.12, 0.018, 7, 5);
    rig.tendrils.push(tt);
  }
  const halo = joint(T, 0, 4.38, -0.8, 0, 0, 0.08, 1, 0);
  ring(halo, M.plate, 2.02, 0.15, 0, 0, 0, 0, 0, 0, 30, 8);
  ring(halo, M.glow, 2.04, 0.045, 0, 0, 0.04, 0, 0, 0, 30, 5);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = i % 2 === 0 ? 0.56 : 0.36;
    cone(halo, M.bone, r > 0.5 ? 0.15 : 0.1, r, Math.cos(a) * 2.3, Math.sin(a) * 2.3, 0, 0, 0, a - Math.PI / 2, 6);
  }
  orb(halo, M.membrane, 0.62, 0, 0, -0.06, 1, 1, 0.26, 11);
  rig.spinners.push(halo);

  const H = joint(T, 0, 5.46, 0.32, 0.04, 0, 0);
  rig.head = H;
  orb(H, M.plate, 0.55, 0, 0.1, 0.16, 1.0, 0.96, 1.1, 12);
  dome(H, M.plate, 0.55, 0, 0.18, 0.12, 1.02, 0.9, 1.12, Math.PI * 0.56, 11);
  orb(H, M.bone, 0.41, 0, 0.0, 0.48, 0.9, 0.98, 0.84, 10);
  taper(H, M.plate, [[0, 0.0, 0.78], [0, -0.05, 1.02], [0, -0.12, 1.24]], 0.28, 0.16, 8, 7);
  orb(H, M.eye, 0.085, -0.22, 0.14, 0.7, 1.15, 0.58, 0.75, 8);
  orb(H, M.eye, 0.085, 0.22, 0.14, 0.7, 1.15, 0.58, 0.75, 8);
  orb(H, M.eye, 0.05, -0.36, 0.04, 0.6, 1.0, 0.65, 0.8, 6);
  orb(H, M.eye, 0.05, 0.36, 0.04, 0.6, 1.0, 0.65, 0.8, 6);
  orb(H, M.glow, 0.11, 0, 0.28, 0.68, 0.8, 1.35, 0.7, 8);
  for (let i = 0; i < 9; i++) {
    const a = -1.15 + (i / 8) * 2.3;
    const spread = Math.sin(a);
    const lift = Math.cos(a);
    taper(H, i % 2 === 0 ? M.bone : M.plate, [
      [spread * 0.25, 0.38, -0.04],
      [spread * 0.64, 0.82 + lift * 0.1, -0.22],
      [spread * (0.84 + lift * 0.18), 1.16 + lift * 0.34, -0.5],
    ], 0.17, 0.018, 8, 6);
  }
  for (const s of [-1, 1]) {
    taper(H, M.bone, [[s * 0.42, 0.16, 0.1], [s * 0.74, 0.32, -0.08], [s * 0.96, 0.2, -0.4]], 0.12, 0.016, 8, 6);
  }
  const jaw = joint(H, 0, -0.2, 0.5);
  jaw.userData.jawSign = 1;
  rig.jaw = jaw;
  orb(jaw, M.plate, 0.32, 0, -0.03, 0.34, 1.12, 0.6, 1.02, 10);
  orb(jaw, M.membrane, 0.24, 0, 0.05, 0.24, 1.0, 0.5, 1.05, 9);
  for (const s of [-1, 1]) {
    cone(jaw, M.bone, 0.08, 0.36, s * 0.22, 0.1, 0.62, 0, 0, -s * 0.2, 7);
    cone(jaw, M.bone, 0.06, 0.24, s * 0.12, 0.08, 0.46, 0, 0, -s * 0.1, 6);
    cone(H, M.bone, 0.075, 0.3, s * 0.16, -0.28, 0.84, Math.PI, 0, 0, 6);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const sh = joint(T, side * 1.92, 4.84, 0.06, -0.06, 0, side * 0.3, side, ph);
    dome(sh, M.plate, 0.72, 0, 0.16, -0.02, 1.14, 0.86, 1.04, Math.PI * 0.58, 12);
    orb(sh, M.plate, 0.62, 0, 0.04, 0, 1.08, 0.74, 1.02, 10);
    taper(sh, M.bone, [[side * 0.4, 0.48, 0.04], [side * 0.84, 0.82, -0.06], [side * 1.1, 0.92, -0.36]], 0.17, 0.024, 8, 6);
    taper(sh, M.plate, [[side * 0.48, 0.22, 0.14], [side * 0.9, 0.34, 0.02], [side * 1.14, 0.28, -0.26]], 0.14, 0.02, 7, 5);
    capsuleDown(sh, M.flesh, 0.42, 1.14, 10);
    const el = joint(sh, 0, -1.04, 0, -0.36, 0, side * 0.08, side, ph);
    orb(el, M.plate, 0.42, 0, 0.0, -0.02, 1.0, 0.9, 1.05, 10);
    capsuleDown(el, M.plate, 0.38, 1.06, 10);
    orb(el, M.plate, 0.5, 0, -1.1, 0.06, 1.1, 0.95, 1.12, 11);
    for (const dx of [-0.28, -0.09, 0.1, 0.28]) {
      taper(el, M.bone, [[dx, -1.2, 0.2], [dx * 1.2, -1.48, 0.42], [dx * 1.3, -1.64, 0.64]], 0.09, 0.012, 6, 5);
    }
    if (side > 0) {
      taper(el, M.plate, [[0, -1.1, 0.12], [0, -1.72, 0.34], [-0.12, -2.5, 0.46], [0.16, -3.12, 0.22], [0.06, -3.42, -0.1]], 0.26, 0.02, 10, 6);
      taper(el, M.bone, [[0.14, -1.16, 0.16], [0.14, -1.82, 0.38], [0.04, -2.6, 0.44]], 0.064, 0.012, 7, 5);
      orb(el, M.glow, 0.1, 0, -1.06, 0.2, 1.0, 1.3, 0.6, 7);
    }
    rig.arms.push(sh); rig.forearms.push(el);

    const ph2 = ph + Math.PI * 0.5;
    const sh2 = joint(T, side * 1.58, 3.9, 0.36, -0.12, 0, side * 0.44, side, ph2);
    dome(sh2, M.plate, 0.46, 0, 0.08, 0, 1.02, 0.8, 1.0, Math.PI * 0.56, 9);
    capsuleDown(sh2, M.flesh, 0.28, 0.68, 9);
    const el2 = joint(sh2, 0, -0.6, 0, -0.82, 0, side * 0.1, side, ph2);
    capsuleDown(el2, M.plate, 0.24, 0.68, 9);
    orb(el2, M.plate, 0.3, 0, -0.7, 0.04, 1.05, 0.9, 1.1, 9);
    for (const dx of [-0.16, 0.02, 0.18]) {
      taper(el2, M.bone, [[dx, -0.76, 0.1], [dx * 1.2, -1.02, 0.26], [dx * 1.3, -1.2, 0.46]], 0.065, 0.01, 6, 5);
    }
    rig.arms.push(sh2); rig.forearms.push(el2);
  }
  for (const side of [-1, 1]) {
    const ph = side > 0 ? 0 : Math.PI;
    const hip = joint(T, side * 0.86, 2.25, 0, -0.06, 0, side * 0.1, side, ph);
    capsuleDown(hip, M.plate, 0.5, 1.06, 11);
    const knee = joint(hip, 0, -0.95, 0, 0.3, 0, 0, side, ph);
    dome(knee, M.plate, 0.44, 0, 0.1, 0.2, 1.0, 0.92, 1.05, Math.PI * 0.52, 10);
    capsuleDown(knee, M.plate, 0.39, 1.02, 10);
    orb(knee, M.plate, 0.46, 0, -0.98, 0.2, 1.2, 0.52, 1.52, 11);
    for (const dx of [-0.28, -0.08, 0.12, 0.3]) {
      taper(knee, M.bone, [[dx, -1.0, 0.48], [dx * 1.15, -1.06, 0.78], [dx * 1.25, -1.16, 1.06]], 0.095, 0.014, 6, 5);
    }
    rig.legs.push(hip); rig.shins.push(knee);
  }
}

function assembleRig(group: THREE.Group, mats: EnemyMats, def: EnemyDef): EnemyRig {
  const rig = makeRig(group, mats, def);
  switch (def.kind) {
    case 'sand_skitterer': buildSkitter(rig, mats); break;
    case 'dune_bomber': buildBomber(rig, mats); break;
    case 'tomb_spitter': buildSpitter(rig, mats); break;
    case 'sun_stalker': buildStalker(rig, mats); break;
    case 'obelisk_acolyte': buildAcolyte(rig, mats); break;
    case 'scrap_bruiser': buildBruiser(rig, mats); break;
    case 'mirage_striker': buildStriker(rig, mats); break;
    case 'basalt_warden': buildWarden(rig, mats); break;
    case 'pyre_mortar': buildMortar(rig, mats); break;
    case 'ash_wraith': buildWraith(rig, mats); break;
    case 'colossus_hound': buildHound(rig, mats); break;
    case 'citadel_champion': buildChampion(rig, mats); break;
    case 'pharaoh_dreadnought': buildDreadnought(rig, mats); break;
    case 'sun_engine_titan': buildTitan(rig, mats); break;
  }
  for (const c of rig.cores) c.userData.baseScale = c.scale.clone();
  return rig;
}

/** Anchor (x,y,z,scale) for each creature's weakpoint in mesh-local space. */
const WEAK_ANCHOR: Record<EnemyKind, [number, number, number, number]> = {
  sand_skitterer: [0, 0.92, 0.44, 0.86],
  dune_bomber: [0, 1.0, 0.46, 0.9],
  tomb_spitter: [0, 1.26, 0.72, 1.0],
  sun_stalker: [0, 1.66, 0.58, 1.0],
  obelisk_acolyte: [0, 1.54, 0.5, 1.0],
  scrap_bruiser: [0, 1.74, 0.66, 1.12],
  mirage_striker: [0, 1.56, 0.52, 1.0],
  basalt_warden: [0, 2.28, 0.8, 1.15],
  pyre_mortar: [0, 1.34, 0.82, 1.1],
  ash_wraith: [0, 0.08, 0.58, 1.25],
  colossus_hound: [0, 2.06, 1.86, 1.3],
  citadel_champion: [0, 2.15, 0.64, 1.25],
  pharaoh_dreadnought: [0, 2.72, 1.32, 1.5],
  sun_engine_titan: [0, 3.95, 1.66, 1.8],
};

function restRot(g: THREE.Object3D): JointUserData { return g.userData as JointUserData; }

function resetRigPose(rig: EnemyRig): void {
  rig.animRoot.position.set(0, 0, 0);
  rig.animRoot.rotation.set(0, 0, 0);
  rig.animRoot.scale.setScalar(1);
  rig.torso.position.set(0, 0, 0);
  rig.torso.rotation.set(0, 0, 0);
  const all: THREE.Group[] = [rig.torso];
  if (rig.head) all.push(rig.head);
  if (rig.jaw) all.push(rig.jaw);
  if (rig.jaw2) all.push(rig.jaw2);
  all.push(...rig.arms, ...rig.forearms, ...rig.legs, ...rig.shins, ...rig.wings, ...rig.tails, ...rig.tendrils, ...rig.spinners);
  for (const g of all) {
    const ud = restRot(g);
    if (ud.jx !== undefined) g.position.set(ud.jx, ud.jy, ud.jz);
    g.rotation.set(ud.jrx ?? 0, ud.jry ?? 0, ud.jrz ?? 0);
  }
  for (const c of rig.cores) {
    const base = c.userData.baseScale as THREE.Vector3 | undefined;
    if (base) c.scale.copy(base);
  }
}

/** Seconds a slain creature stays visible while collapsing back into the sand. */
const DEATH_DURATION = 0.62;

/** Topple, sink and extinguish a dead rig; hides it once the collapse finishes. */
function animateDeath(e: Enemy, dt: number): void {
  e.deathAnim = Math.max(0, e.deathAnim - dt / DEATH_DURATION);
  const t = 1 - e.deathAnim;
  const fall = t * t;
  const rig = e.rig;
  rig.animRoot.position.set(
    Math.sin(e.animPhase) * 0.14 * fall,
    -fall * e.def.height * 0.24,
    0,
  );
  rig.animRoot.rotation.set(-fall * 1.0, 0, Math.sin(e.animPhase * 1.7 + 1) * 0.3 * fall);
  rig.animRoot.scale.setScalar(1 - fall * 0.28);
  // Limbs fling upward briefly, then go slack as the body crumples.
  const fling = Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.45;
  for (const arm of rig.arms) {
    const ud = arm.userData as JointUserData;
    arm.rotation.x = ud.jrx + fling * 0.9;
    arm.rotation.z = ud.jrz + ud.side * (fling * 0.5 + fall * 0.35);
  }
  for (const leg of rig.legs) {
    const ud = leg.userData as JointUserData;
    leg.rotation.x = ud.jrx - fling * 0.5 + fall * 0.35;
  }
  if (rig.head) {
    const ud = rig.head.userData as JointUserData;
    rig.head.rotation.x = ud.jrx - fall * 0.5;
  }
  if (rig.jaw) {
    const ud = rig.jaw.userData as JointUserData;
    rig.jaw.rotation.x = ud.jrx + (ud.jawSign ?? 1) * (rig.jawIdle + fall * 0.55 + fling * 0.3);
  }
  const fade = 1 - t;
  const mats = rig.mats;
  mats.flesh.emissiveIntensity = mats.baseFlesh * fade;
  mats.plate.emissiveIntensity = mats.basePlate * fade;
  mats.bone.emissiveIntensity = mats.baseBone * fade;
  mats.membrane.emissiveIntensity = mats.baseMembrane * fade * 0.85;
  mats.eye.emissiveIntensity = mats.baseEye * fade * fade;
  mats.glow.emissiveIntensity = mats.baseGlow * fade;
  mats.inner.emissiveIntensity = mats.baseInner * fade;
  if (e.weakpoint) {
    const m = e.weakpoint.material as THREE.MeshStandardMaterial;
    m.emissiveIntensity = 1.2 * fade * fade;
    const base = (e.weakpoint.userData.baseScale as number | undefined) ?? 1;
    e.weakpoint.scale.setScalar(base * (0.3 + 0.7 * fade));
  }
  if (e.shieldMesh) e.shieldMesh.visible = false;
  if (e.deathAnim <= 0) e.mesh.visible = false;
}

/** Procedural skeletal animation layered on top of the rest pose each frame. */
function animateRig(e: Enemy, dt: number, staggered: boolean): void {
  const rig = e.rig;
  const loco = e.loco;
  const phase = e.walkPhase;
  e.walkPhase += dt * (1.3 + 8.4 * loco) * rig.stride;
  const atk = staggered ? 0 : e.attackAnim;
  const wind = staggered ? 0 : clamp(e.telegraph / 0.5, 0, 1);
  const strike = atk > 0 ? Math.sin(clamp(1 - atk, 0, 1) * Math.PI) : 0;
  e.attackAnim = Math.max(0, e.attackAnim - dt * 3.3);
  e.hurtAnim = Math.max(0, e.hurtAnim - dt * 5.0);
  e.spawnAnim = Math.max(0, e.spawnAnim - dt * 2.6);
  const idle = e.animPhase;
  const hurt = e.hurtAnim;
  const jitter = Math.sin(idle * 21) * hurt;

  rig.animRoot.position.set(
    jitter * 0.025,
    Math.sin(phase * 2) * rig.bob * loco + Math.sin(idle * 1.8) * rig.bob * 0.38 - strike * rig.recoil * 0.2 + hurt * 0.035,
    jitter * 0.02,
  );
  const pop = 1 - e.spawnAnim * e.spawnAnim * 0.24;
  rig.animRoot.scale.setScalar(pop);

  const T = rig.torso;
  T.position.set(0, Math.sin(idle * 1.7) * 0.012 - (staggered ? 0.1 : 0) + hurt * 0.02, 0);
  T.rotation.set(
    Math.sin(idle * 0.9) * 0.014 + loco * 0.035 + wind * 0.13 - strike * rig.recoil + hurt * 0.1 + (staggered ? 0.3 : 0),
    Math.sin(phase) * 0.035 * loco + Math.sin(idle * 0.6) * 0.01,
    staggered ? 0.06 : Math.sin(idle * 0.7) * 0.012,
  );

  for (const leg of rig.legs) {
    const ud = restRot(leg);
    const sw = Math.sin(phase + ud.phase) * rig.legAmp * loco;
    leg.rotation.x = ud.jrx + sw - wind * 0.18 + strike * 0.16 + hurt * 0.1;
    leg.rotation.y = ud.jry + Math.cos(phase + ud.phase) * 0.05 * loco;
    leg.rotation.z = ud.jrz + Math.sin(idle * 9 + ud.phase) * 0.018 * hurt;
  }
  for (const shin of rig.shins) {
    const ud = restRot(shin);
    const sw = Math.max(0, Math.sin(phase + ud.phase + 0.85)) * rig.kneeAmp * loco;
    shin.rotation.x = ud.jrx + sw + wind * 0.24 - strike * 0.18 + hurt * 0.12;
    shin.rotation.y = ud.jry;
    shin.rotation.z = ud.jrz;
  }
  for (let i = 0; i < rig.arms.length; i++) {
    const arm = rig.arms[i];
    const ud = restRot(arm);
    const sw = Math.sin(phase + ud.phase + i * 0.3) * rig.armAmp * loco;
    arm.rotation.x = ud.jrx + sw - wind * 1.55 + strike * 1.85 - hurt * 0.2;
    arm.rotation.y = ud.jry;
    arm.rotation.z = ud.jrz + ud.side * (Math.sin(idle * 0.95 + i) * 0.025 - wind * 0.14 + strike * 0.06 - (staggered ? 0.12 : 0));
  }
  for (let i = 0; i < rig.forearms.length; i++) {
    const el = rig.forearms[i];
    const ud = restRot(el);
    const sw = Math.sin(phase + ud.phase + 1.2) * rig.armAmp * 0.55 * loco;
    el.rotation.x = ud.jrx - wind * 0.85 + strike * 0.22 + sw - hurt * 0.14;
    el.rotation.y = ud.jry;
    el.rotation.z = ud.jrz;
  }
  for (const wk of rig.wings) {
    const ud = restRot(wk);
    const flapPhase = phase * 1.45 + ud.phase + idle * 0.9;
    const amp = rig.wingAmp * (0.4 + 0.6 * loco) + wind * 0.24 + strike * 0.28 + hurt * 0.12;
    const lift = Math.sin(flapPhase) * amp + 0.08;
    wk.rotation.z = ud.jrz + ud.side * lift;
    wk.rotation.x = ud.jrx + Math.cos(flapPhase) * amp * 0.16 + strike * 0.32 - wind * 0.18 + (staggered ? 0.35 : 0);
    wk.rotation.y = ud.jry + Math.sin(flapPhase * 0.5) * 0.05;
  }
  for (let i = 0; i < rig.tails.length; i++) {
    const t = rig.tails[i];
    const ud = restRot(t);
    t.rotation.y = ud.jry + Math.sin(phase * 0.9 - i * 0.75 + idle * 0.3) * rig.tailAmp * (0.35 + loco * 0.65) + Math.sin(idle * 1.3 + i) * 0.05;
    t.rotation.x = ud.jrx + Math.sin(phase * 1.8 - i * 0.7) * rig.tailAmp * 0.26 * loco - wind * 0.14 + strike * 0.2 + hurt * 0.16;
    t.rotation.z = ud.jrz;
  }
  for (let i = 0; i < rig.tendrils.length; i++) {
    const t = rig.tendrils[i];
    const ud = restRot(t);
    t.rotation.x = ud.jrx + Math.sin(phase * 1.6 + i * 0.9) * 0.13 * (0.35 + loco) - wind * 0.2 + strike * 0.24 + hurt * 0.16;
    t.rotation.z = ud.jrz + Math.sin(idle * 1.25 + i * 0.7 + ud.phase) * 0.12 + ud.side * 0.045 * (loco + wind);
    t.rotation.y = ud.jry + Math.cos(phase * 1.1 + i * 0.8) * 0.1 * (0.4 + loco);
  }
  for (let i = 0; i < rig.spinners.length; i++) {
    const sp = rig.spinners[i];
    const ud = restRot(sp);
    sp.rotation.z = ud.jrz + idle * (0.2 + wind * 0.55 + strike * 0.35 + (staggered ? -0.18 : 0));
    sp.rotation.y = ud.jry + Math.sin(idle * 0.7) * 0.07;
    sp.rotation.x = ud.jrx;
  }
  for (let i = 0; i < rig.cores.length; i++) {
    const c = rig.cores[i];
    const base = c.userData.baseScale as THREE.Vector3 | undefined;
    const s = 1 + Math.sin(idle * 2.4 + i) * 0.06 + wind * 0.14 + strike * 0.16 + hurt * 0.12 + e.spawnAnim * 0.18;
    if (base) c.scale.copy(base).multiplyScalar(s); else c.scale.setScalar(s);
  }
  if (rig.head) {
    const ud = restRot(rig.head);
    rig.head.rotation.x = ud.jrx + Math.sin(idle * 1.1) * rig.headAmp - wind * 0.22 + strike * (0.32 + rig.recoil * 0.55) + hurt * 0.26 + (staggered ? 0.32 : 0);
    rig.head.rotation.y = ud.jry + Math.sin(phase * 0.5 + 0.6) * rig.headAmp * 0.65 + Math.sin(idle * 0.7) * 0.025;
    rig.head.rotation.z = ud.jrz + Math.sin(idle * 0.8) * 0.02 + (staggered ? 0.08 : 0);
    rig.head.position.y = ud.jy + Math.sin(idle * 1.6) * 0.012 + strike * 0.03 - wind * 0.015;
  }
  if (rig.jaw) {
    const ud = restRot(rig.jaw);
    const sign = ud.jawSign ?? 1;
    const open = rig.jawIdle + loco * 0.06 + Math.sin(idle * 1.8) * 0.03 + wind * 0.62 + strike * 0.45 + hurt * 0.55;
    rig.jaw.rotation.x = ud.jrx + sign * open;
    rig.jaw.rotation.y = ud.jry;
    rig.jaw.rotation.z = ud.jrz;
  }
  if (rig.jaw2) {
    const ud = restRot(rig.jaw2);
    rig.jaw2.rotation.x = ud.jrx + (ud.jawSign ?? 1) * (rig.jawIdle * 0.8 + wind * 0.5 + strike * 0.35 + hurt * 0.4);
  }
}

export class EnemyManager {
  readonly enemies: Enemy[] = [];
  readonly projectiles: Projectile[] = [];
  readonly pylons: BossPylon[] = [];
  readonly areaDenials: AreaDenial[] = [];
  readonly liveMeshes: THREE.Object3D[] = [];
  private scene: THREE.Scene;
  private world: World;
  private _raycaster = new THREE.Raycaster();
  private _scratch = new THREE.Vector3();
  private _projGeo = new THREE.SphereGeometry(0.22, 8, 8);
  private _projMatEnemy = new THREE.MeshBasicMaterial({ color: 0x8fff6a });
  private _projMatPlayer = new THREE.MeshBasicMaterial({ color: 0xff9a4a });
  private _pylonGeo = new THREE.OctahedronGeometry(0.85, 0);
  private _ringGeo = new THREE.RingGeometry(0.88, 1, 36);

  onBossKill?: (kill: BossKill) => void;
  onBossPhaseChange?: (phase: number) => void;
  onPylonHit?: (destroyed: boolean) => void;
  onCue?: (cue: EnemyCue) => void;
  onAreaBlast?: (pos: THREE.Vector3, radius: number) => void;
  onEnemySpawn?: (kind: EnemyKind, pos: THREE.Vector3, boss: boolean) => void;
  onEnemyDeath?: (kind: EnemyKind, pos: THREE.Vector3, boss: boolean) => void;
  private bossRef: Enemy | null = null;
  private bossStagger = 0;

  constructor(scene: THREE.Scene, world: World) {
    this.scene = scene;
    this.world = world;
  }

  reset(): void {
    for (const e of this.enemies) {
      e.active = false;
      e.dead = false;
      e.deathAnim = 0;
      e.mesh.visible = false;
    }
    for (const p of this.projectiles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const p of this.pylons) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const a of this.areaDenials) {
      a.active = false;
      a.mesh.visible = false;
    }
    this.liveMeshes.length = 0;
    this.bossRef = null;
    this.bossStagger = 0;
  }

  get aliveCount(): number {
    let n = 0;
    for (const e of this.enemies) if (e.active && !e.dead) n++;
    return n;
  }

  get bossPhase(): number { return this.bossRef?.phase ?? 0; }

  get bossStatus(): BossStatus | null {
    const b = this.bossRef;
    if (!b || !b.active || b.dead) return null;
    let pylonsAlive = 0;
    for (const p of this.pylons) if (p.active) pylonsAlive++;
    return {
      name: b.def.name,
      hp: Math.max(0, b.hp),
      maxHp: b.maxHp,
      shield: Math.max(0, b.shield),
      shieldMax: b.shieldMax,
      phase: b.phase,
      pylonsAlive,
      pylonsTotal: this.pylons.length,
      stagger: this.bossStagger,
    };
  }

  spawn(kind: EnemyKind, pos: THREE.Vector3): Enemy {
    const def = ENEMY_DEFS[kind];
    let e = this.enemies.find((en) => !en.active && en.deathAnim <= 0 && en.kind === kind);
    if (!e) { e = this.create(kind); this.enemies.push(e); }
    this.resetEnemy(e, def, pos);
    e.active = true;
    e.dead = false;
    e.mesh.visible = true;
    this.liveMeshes.push(e.mesh);
    if (def.boss) {
      this.bossRef = e;
      this.bossStagger = 0;
      this.spawnBossPylons(e);
    }
    this.onEnemySpawn?.(kind, e.mesh.position.clone(), !!def.boss);
    return e;
  }

  private resetEnemy(e: Enemy, def: (typeof ENEMY_DEFS)[EnemyKind], pos: THREE.Vector3): void {
    e.def = def;
    e.hp = def.hp;
    e.maxHp = def.hp;
    e.shield = def.shieldHp ?? 0;
    e.shieldMax = def.shieldHp ?? 0;
    e.radius = def.radius;
    e.speed = def.speed;
    e.attackCooldown = def.attackCooldown;
    e.attackTimer = randRange(0.3, def.attackCooldown);
    e.hitFlash = 0;
    e.deathAnim = 0;
    e.velocity.set(0, 0, 0);
    e.animPhase = Math.random() * Math.PI * 2;
    e.loco = 0;
    e.walkPhase = Math.random() * Math.PI * 2;
    e.attackAnim = 0;
    e.hurtAnim = 0;
    e.spawnAnim = 1;
    e.phase = 1;
    e.dashTimer = 0;
    e.telegraph = 0;
    e.sweepTimer = 3.6;
    e.elite = def.tier >= 11;
    e.weakpointMul = def.boss ? 1.9 : 1.35;
    e.baseY = this.world.groundHeightAt(pos.x, pos.z);
    e.mesh.position.copy(pos);
    e.mesh.position.y = e.baseY;
    e.mesh.scale.setScalar(def.scale);
    e.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    e.mesh.visible = true;
    resetRigPose(e.rig);
    if (e.shieldMesh) {
      e.shieldMesh.visible = e.shieldMax > 0;
      e.shieldMesh.rotation.set(0, 0, 0);
      (e.shieldMesh.material as THREE.MeshStandardMaterial).opacity = 0.55;
    }
    if (e.weakpoint) {
      (e.weakpoint.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2;
      const base = (e.weakpoint.userData.baseScale as number | undefined) ?? 1;
      e.weakpoint.scale.setScalar(base);
    }
  }

  private spawnBossPylons(boss: Enemy): void {
    // Destroying these stagger the boss and strip its armor bar.
    const count = boss.def.behavior === 'finalboss' ? 4 : 3;
    const radius = 26;
    const hp = boss.def.behavior === 'finalboss' ? 150 : 110;
    const startAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = startAngle + (i / count) * Math.PI * 2;
      let p = this.pylons[i];
      if (!p) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x72d8ff, emissive: 0x2090d0, emissiveIntensity: 1.4,
          roughness: 0.3, metalness: 0.45, flatShading: true,
        });
        const mesh = new THREE.Mesh(this._pylonGeo, mat);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        this.scene.add(mesh);
        p = { active: false, mesh, hp, maxHp: hp, angle, radius };
        this.pylons.push(p);
      }
      p.active = true;
      p.hp = hp;
      p.maxHp = hp;
      p.angle = angle;
      p.radius = radius;
      p.mesh.visible = true;
      const px = Math.cos(angle) * radius;
      const pz = Math.sin(angle) * radius;
      p.mesh.position.set(px, this.world.groundHeightAt(px, pz) + 2.6, pz);
      p.mesh.scale.setScalar(1);
      p.mesh.userData.pylonRef = p;
      this.liveMeshes.push(p.mesh);
    }
  }

  private create(kind: EnemyKind): Enemy {
    const def = ENEMY_DEFS[kind];
    const group = new THREE.Group();
    const mats = makeEnemyMats(def);
    const rig = assembleRig(group, mats, def);

    // Canonical body mesh = largest torso mesh (kept for probe compatibility).
    const pick: { body: THREE.Mesh | null } = { body: null };
    let best = 0;
    rig.torso.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const r = m.geometry.boundingSphere?.radius ?? 0.1;
      const v = r * m.scale.x * m.scale.y * m.scale.z;
      if (v > best) { best = v; pick.body = m; }
    });
    const body: THREE.Mesh = pick.body ?? part(group, new THREE.SphereGeometry(0.5, 10, 8), mats.flesh, 0, def.height * 0.5, 0);

    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) { mesh.castShadow = false; mesh.receiveShadow = false; }
    });

    // Visible energy barrier for armored enemies; weakpoint shots punch straight through it.
    const shieldMesh = def.shieldHp
      ? new THREE.Mesh(
          new THREE.SphereGeometry(def.radius * 1.32 + (def.boss ? 1.8 : 0), 16, 10),
          new THREE.MeshStandardMaterial({
            color: 0x7fd8ff, emissive: 0x2b78c8, emissiveIntensity: 1.05,
            transparent: true, opacity: 0.46, roughness: 0.16, metalness: 0.28,
            depthWrite: false, side: THREE.DoubleSide,
          }),
        )
      : null;
    if (shieldMesh) {
      shieldMesh.position.y = def.height * 0.5;
      shieldMesh.castShadow = false;
      shieldMesh.receiveShadow = false;
      shieldMesh.renderOrder = 2;
      // The energy barrier is a visual read only: hitscan must pass through so shield
      // absorption/overflow and weakpoint pierce are resolved by applyDamage(), not by
      // the barrier mesh intercepting every ray before it reaches the creature.
      shieldMesh.raycast = () => {};
      group.add(shieldMesh);
    }

    // Weakpoint: organic crystal node placed on each archetype's exposed core/head.
    const [wx, wy, wz, ws] = WEAK_ANCHOR[kind];
    const wpMat = new THREE.MeshStandardMaterial({
      color: 0xffe6b0, emissive: 0xff7a2a, emissiveIntensity: 2.0,
      roughness: 0.22, metalness: 0.08,
    });
    const weakpoint = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), wpMat);
    weakpoint.position.set(wx, wy, wz);
    weakpoint.scale.setScalar(ws);
    weakpoint.castShadow = false;
    weakpoint.receiveShadow = false;
    weakpoint.userData.baseScale = ws;
    // Parent to the animated torso so the node follows gait, lunge, stagger and spawn motion.
    rig.torso.add(weakpoint);

    group.visible = false;
    this.scene.add(group);

    const enemy: Enemy = {
      active: false, kind, def, mesh: group, body, rig, loco: 0, walkPhase: 0,
      attackAnim: 0, hurtAnim: 0, spawnAnim: 0, baseY: 0, hp: def.hp, maxHp: def.hp,
      shield: def.shieldHp ?? 0, shieldMax: def.shieldHp ?? 0, shieldMesh,
      radius: def.radius, speed: def.speed, attackCooldown: def.attackCooldown, attackTimer: 1,
      hitFlash: 0, dead: false, deathAnim: 0, velocity: new THREE.Vector3(), animPhase: 0, phase: 1,
      dashTimer: 0, telegraph: 0, sweepTimer: 3.6, elite: def.tier >= 11,
      weakpoint, weakpointMul: def.boss ? 1.9 : 1.35,
    };
    group.userData.enemyRef = enemy;
    group.traverse((obj) => { obj.userData.enemyRef = enemy; });
    weakpoint.userData.weakpoint = true;
    return enemy;
  }

  update(dt: number, playerPos: THREE.Vector3, onPlayerHit: OnPlayerHit): void {
    this.updateBossPhase();
    this.bossStagger = Math.max(0, this.bossStagger - dt);
    const readable = this.world.readabilityOn;
    const toPlayer = new THREE.Vector3();

    // Slain rigs finish their collapse before becoming available to the pool again.
    for (const e of this.enemies) {
      if (!e.dead || e.deathAnim <= 0) continue;
      animateDeath(e, dt);
    }

    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      e.animPhase += dt * (2 + e.def.tier * 0.08);
      e.attackTimer -= dt;
      e.telegraph = Math.max(0, e.telegraph - dt);
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      const prevX = e.mesh.position.x;
      const prevZ = e.mesh.position.z;
      const prevAttackTimer = e.attackTimer;
      const prevTelegraph = e.telegraph;
      const prevDash = e.dashTimer;

      toPlayer.subVectors(playerPos, e.mesh.position);
      toPlayer.y = 0;
      const dist = toPlayer.length();
      if (dist > 0.001) toPlayer.multiplyScalar(1 / dist);
      e.mesh.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);

      // Weakpoint and shield readability pulse (Readability Mode lifts silhouettes/emissives).
      const hit = clamp(e.hitFlash / 0.1, 0, 1);
      if (e.weakpoint) {
        const m = e.weakpoint.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = 1.2 + (readable ? 0.8 : 0) + Math.sin(e.animPhase * 2.2) * 0.3 + (e.telegraph > 0 ? 1.1 : 0) + hit * 1.8;
        const base = (e.weakpoint.userData.baseScale as number | undefined) ?? 1;
        const s = base * (1 + Math.sin(e.animPhase * 2.2) * 0.07 + (e.telegraph > 0 ? 0.14 : 0) + hit * 0.22) * (readable ? 1.1 : 1);
        e.weakpoint.scale.setScalar(s);
      }
      if (e.shieldMesh && e.shield > 0) {
        e.shieldMesh.rotation.y += dt * 0.8;
        (e.shieldMesh.material as THREE.MeshStandardMaterial).opacity = (readable ? 0.5 : 0.38) + Math.sin(e.animPhase * 1.5) * 0.1 + hit * 0.16;
      }

      this.runBehavior(e, dt, dist, toPlayer, playerPos, onPlayerHit);
      if (!e.active || e.dead) continue;

      // Any new windup, projectile volley or dash-lunge cues the articulated attack gesture.
      if (
        e.attackTimer > prevAttackTimer + 0.05 ||
        e.telegraph > prevTelegraph + 0.01 ||
        (e.def.behavior === 'dasher' && e.dashTimer > prevDash + 0.25)
      ) {
        e.attackAnim = 1;
      }

      // Follow the walkable floor (pit bowl, ramps, raised decks) instead of assuming y = 0.
      const isFlyer = e.def.behavior === 'flyer';
      if (isFlyer) {
        const hoverGround = this.world.groundHeightAt(e.mesh.position.x, e.mesh.position.z);
        e.baseY = hoverGround;
        e.mesh.position.y = Math.max(hoverGround + 3.2, 3.8 + Math.sin(e.animPhase * 1.4) * 0.45);
        // Flyers clear low cover/crates but still respect walls and tall monuments.
        this._scratch.set(e.mesh.position.x, hoverGround + 2.9 + PLAYER_EYE, e.mesh.position.z);
        this.world.resolveCircle(this._scratch, e.radius);
        e.mesh.position.x = this._scratch.x;
        e.mesh.position.z = this._scratch.z;
      } else {
        // Resolve against colliders at the current floor height, then step onto ramps / drop off decks.
        this._scratch.set(e.mesh.position.x, e.baseY + PLAYER_EYE, e.mesh.position.z);
        this.world.resolveCircle(this._scratch, e.radius);
        e.mesh.position.x = this._scratch.x;
        e.mesh.position.z = this._scratch.z;
        const targetY = this.world.groundHeightAt(e.mesh.position.x, e.mesh.position.z);
        const follow = targetY >= e.baseY ? Math.min(1, dt * 16) : Math.min(1, dt * 9);
        e.baseY += (targetY - e.baseY) * follow;
        if (Math.abs(targetY - e.baseY) < 0.015) e.baseY = targetY;
        e.mesh.position.y = e.baseY + Math.sin(e.animPhase * (e.def.behavior === 'swarm' ? 2.4 : 1.2)) * 0.04;
      }

      // Actual speed drives the articulated gait so dashes, knockbacks and holds all read naturally.
      const moved = Math.hypot(e.mesh.position.x - prevX, e.mesh.position.z - prevZ) / Math.max(dt, 0.0001);
      const refSpeed = Math.max(2.2, e.def.speed * (e.def.behavior === 'dasher' ? 1.25 : 0.72));
      const locoTarget = clamp(moved / refSpeed, 0, 1);
      e.loco += (locoTarget - e.loco) * Math.min(1, dt * 9);
      const staggered = this.bossRef === e && this.bossStagger > 0;
      animateRig(e, dt, staggered);

      // Localized emissive accents only (eyes, glows, membranes, flesh/plate rim); never a full-body whiteout.
      const mats = e.rig.mats;
      const wind = clamp(e.telegraph / 0.5, 0, 1);
      const strike = e.attackAnim > 0 ? Math.sin(clamp(1 - e.attackAnim, 0, 1) * Math.PI) : 0;
      const hurt = e.hurtAnim;
      const rage = e.phase === 3 && !!e.def.boss ? 1 : 0;
      const rLift = readable ? 1.65 : 1;
      mats.flesh.emissiveIntensity = mats.baseFlesh * rLift * (1 + 0.16 * Math.sin(e.animPhase * 2.1)) + wind * 0.12 + strike * 0.12 + hit * 0.55 + hurt * 0.22 + rage * 0.12;
      mats.plate.emissiveIntensity = mats.basePlate * rLift + wind * 0.08 + strike * 0.06 + hit * 0.3 + rage * 0.1;
      mats.bone.emissiveIntensity = mats.baseBone * rLift + hit * 0.22;
      mats.membrane.emissiveIntensity = mats.baseMembrane * rLift * (1 + 0.22 * Math.sin(e.animPhase * 1.5)) + wind * 0.34 + strike * 0.22 + hit * 0.62 + rage * 0.4;
      mats.eye.emissiveIntensity = mats.baseEye * (1 + 0.12 * Math.sin(e.animPhase * 2.4)) + wind * 0.9 + strike * 0.5 + hit * 1.8 + hurt * 0.8 + rage * 0.8;
      mats.glow.emissiveIntensity = mats.baseGlow * (0.92 + 0.12 * Math.sin(e.animPhase * 2.7)) + wind * 1.2 + strike * 0.9 + hit * 1.5 + rage * 1.0 + e.spawnAnim * 1.1;
      mats.inner.emissiveIntensity = mats.baseInner * (1 + 0.2 * Math.sin(e.animPhase * 1.9)) + wind * 0.4 + strike * 0.35 + hit * 0.6 + rage * 0.35;
    }

    this.updatePylons(dt);
    this.updateAreaDenials(dt, playerPos, onPlayerHit);
    this.updateProjectiles(dt, playerPos, onPlayerHit);
    this.pruneLiveMeshes();
  }

  private updateBossPhase(): void {
    const b = this.bossRef;
    if (!b || !b.active || b.dead) return;
    const pct = b.hp / b.maxHp;
    const next = pct <= 0.33 ? 3 : pct <= 0.66 ? 2 : 1;
    if (next !== b.phase) {
      b.phase = next;
      b.speed = b.def.speed * (1 + (next - 1) * 0.16);
      b.attackCooldown = b.def.attackCooldown * (1 - (next - 1) * 0.16);
      b.attackAnim = 1;
      this.onBossPhaseChange?.(next);
      if (next === 3) this.onCue?.({ kind: 'boss_rage', pos: b.mesh.position.clone(), enemy: b.kind });
    }
  }

  private runBehavior(e: Enemy, dt: number, dist: number, toPlayer: THREE.Vector3, playerPos: THREE.Vector3, onPlayerHit: OnPlayerHit): void {
    const def = e.def;
    const staggered = this.bossRef === e && this.bossStagger > 0;
    const speedMul = (e.phase > 1 ? 1 + (e.phase - 1) * 0.12 : 1) * (staggered ? 0.15 : 1);

    const moveToward = (mult = 1) => {
      e.mesh.position.x += toPlayer.x * def.speed * mult * speedMul * dt;
      e.mesh.position.z += toPlayer.z * def.speed * mult * speedMul * dt;
    };
    const moveAway = (mult = 1) => {
      e.mesh.position.x -= toPlayer.x * def.speed * mult * dt;
      e.mesh.position.z -= toPlayer.z * def.speed * mult * dt;
    };
    const strafe = (mult = 1, bias = 0.75) => {
      const side = new THREE.Vector3(-toPlayer.z, 0, toPlayer.x).multiplyScalar(Math.sin(e.animPhase * 0.7) * 0.9);
      e.mesh.position.x += (toPlayer.x * bias + side.x) * def.speed * mult * speedMul * dt;
      e.mesh.position.z += (toPlayer.z * bias + side.z) * def.speed * mult * speedMul * dt;
    };

    if (staggered) return;

    switch (def.behavior) {
      case 'swarm':
      case 'melee':
      case 'tank':
      case 'elite':
        if (dist > def.attackRange * 0.75) moveToward(1);
        if (dist < def.attackRange && e.attackTimer <= 0) { e.attackTimer = def.attackCooldown; onPlayerHit(def.touchDamage, e.mesh.position); }
        break;
      case 'kamikaze': {
        // Scream -> charge telegraph gives players a readable window to sidestep.
        if (e.telegraph <= 0 && dist < 15 && dist >= def.attackRange) {
          e.telegraph = 0.55;
          this.onCue?.({ kind: 'scream', pos: e.mesh.position.clone(), enemy: e.kind });
        }
        moveToward(e.telegraph > 0 ? 1.45 : 1.05);
        if (dist < def.attackRange) {
          onPlayerHit(def.touchDamage, e.mesh.position);
          this.killEnemy(e, false);
        }
        break;
      }
      case 'ranged':
        if (dist > def.attackRange * 0.72) moveToward(0.9);
        else if (dist < def.attackRange * 0.45) moveAway(0.9);
        else strafe(0.55, 0.2);
        if (dist < def.attackRange + 6 && e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown / speedMul;
          e.telegraph = 0.28;
          this.fireProjectile(e, playerPos, def.projectileSpeed ?? 14, def.projectileDamage ?? 10);
        }
        break;
      case 'artillery':
        if (dist > def.attackRange * 0.72) moveToward(0.85);
        else if (dist < def.attackRange * 0.45) moveAway(0.8);
        if (dist < def.attackRange + 10 && e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown / speedMul;
          e.telegraph = 0.45;
          this.onCue?.({ kind: 'shot', pos: e.mesh.position.clone(), enemy: e.kind });
          // Area-denial ring at the player's position, plus a ballistic shell.
          this.spawnAreaDenial(playerPos.x, playerPos.z, 3.6, 1.15, (def.projectileDamage ?? 22) * 0.85);
          this.fireProjectile(e, playerPos, def.projectileSpeed ?? 12, def.projectileDamage ?? 22);
        }
        break;
      case 'flyer': {
        // Hovering strafers that lay down fire from above low cover.
        const orbit = new THREE.Vector3(-toPlayer.z, 0, toPlayer.x).multiplyScalar(Math.cos(e.animPhase * 0.55) >= 0 ? 0.75 : -0.75);
        if (dist > def.attackRange * 0.85) {
          e.mesh.position.x += (toPlayer.x * 0.85 + orbit.x * 0.35) * def.speed * speedMul * dt;
          e.mesh.position.z += (toPlayer.z * 0.85 + orbit.z * 0.35) * def.speed * speedMul * dt;
        } else if (dist < def.attackRange * 0.45) {
          moveAway(0.7);
        } else {
          e.mesh.position.x += orbit.x * def.speed * speedMul * dt;
          e.mesh.position.z += orbit.z * def.speed * speedMul * dt;
        }
        if (dist < def.attackRange + 6 && e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown / speedMul;
          e.telegraph = 0.25;
          this.fireProjectile(e, playerPos, def.projectileSpeed ?? 15, def.projectileDamage ?? 16);
        }
        break;
      }
      case 'flanker':
        strafe(1);
        if (dist < def.attackRange && e.attackTimer <= 0) { e.attackTimer = def.attackCooldown; onPlayerHit(def.touchDamage, e.mesh.position); }
        break;
      case 'shielded':
        if (dist > 8) moveToward(0.9);
        else if (dist < 5) moveAway(0.5);
        if (dist < 14 && e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown;
          this.fireProjectile(e, playerPos, def.projectileSpeed ?? 15, def.projectileDamage ?? 12);
        }
        break;
      case 'dasher':
        e.dashTimer -= dt;
        if (e.dashTimer <= 0 && dist < 18 && dist > 3) {
          e.dashTimer = 1.8;
          this.onCue?.({ kind: 'scream', pos: e.mesh.position.clone(), enemy: e.kind });
          e.velocity.copy(toPlayer).multiplyScalar(def.speed * 2.4);
        }
        if (e.velocity.lengthSq() > 0.5) {
          e.mesh.position.x += e.velocity.x * dt;
          e.mesh.position.z += e.velocity.z * dt;
          e.velocity.multiplyScalar(Math.exp(-4 * dt));
        } else if (dist > 2.2) moveToward(0.75);
        if (dist < def.attackRange && e.attackTimer <= 0) { e.attackTimer = def.attackCooldown; onPlayerHit(def.touchDamage, e.mesh.position); }
        break;
      case 'slam':
        if (dist > 4.5) moveToward(0.85);
        if (dist < def.attackRange && e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown;
          this.spawnAreaDenial(e.mesh.position.x, e.mesh.position.z, 5.2, 0.75, def.touchDamage);
          onPlayerHit(def.touchDamage, e.mesh.position);
        }
        break;
      case 'midboss':
      case 'finalboss': {
        const want = def.behavior === 'finalboss' ? 10 : 8;
        if (dist > want) moveToward(0.9);
        else if (dist < want * 0.55) moveAway(0.65);
        else strafe(0.45, 0.1);

        // Phase 2+ telegraphed sweep: ground hazard ring + radial projectile fan.
        if (e.phase >= 2) {
          e.sweepTimer -= dt;
          if (e.sweepTimer <= 0 && e.telegraph <= 0) {
            e.sweepTimer = Math.max(2.8, 5.4 - e.phase * 0.8);
            e.telegraph = 0.85;
            this.onCue?.({ kind: 'boss_sweep', pos: e.mesh.position.clone(), enemy: e.kind });
            this.spawnAreaDenial(playerPos.x, playerPos.z, 6.8 + e.phase, 1.05, 20 + e.phase * 5);
          }
        }

        if (e.attackTimer <= 0) {
          e.attackTimer = def.attackCooldown / speedMul;
          const shots = def.behavior === 'finalboss' ? 3 + e.phase : 2 + e.phase;
          const arc = 0.14 + (e.phase === 3 ? 0.05 : 0);
          for (let i = 0; i < shots; i++) {
            const spread = (i - (shots - 1) / 2) * arc;
            const dir = toPlayer.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spread);
            const aim = e.mesh.position.clone().addScaledVector(dir, 12);
            aim.y = playerPos.y;
            this.fireProjectile(e, aim, def.projectileSpeed ?? 18, def.projectileDamage ?? 20);
          }
        }
        if (dist < def.attackRange) onPlayerHit(def.touchDamage * dt * 0.8, e.mesh.position);
        break;
      }
    }
  }

  spawnAreaDenial(x: number, z: number, radius: number, delay: number, damage: number): void {
    let a = this.areaDenials.find((r) => !r.active);
    if (!a) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff5a2a, transparent: true, opacity: 0.55,
        side: THREE.DoubleSide, depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      a = { active: false, mesh, x, z, radius, delay, maxDelay: delay, damage };
      this.areaDenials.push(a);
    }
    a.active = true;
    a.x = x;
    a.z = z;
    a.radius = radius;
    a.delay = delay;
    a.maxDelay = delay;
    a.damage = damage;
    a.mesh.visible = true;
    a.mesh.position.set(x, this.world.groundHeightAt(x, z) + 0.09, z);
    a.mesh.scale.setScalar(radius);
    (a.mesh.material as THREE.MeshBasicMaterial).opacity = 0.35;
  }

  private updateAreaDenials(dt: number, playerPos: THREE.Vector3, onPlayerHit: OnPlayerHit): void {
    const readable = this.world.readabilityOn;
    for (const a of this.areaDenials) {
      if (!a.active) continue;
      a.delay -= dt;
      const progress = clamp(1 - a.delay / Math.max(0.01, a.maxDelay), 0, 1);
      const mat = a.mesh.material as THREE.MeshBasicMaterial;
      // Ground telegraph: fills in and pulses brighter in Readability Mode.
      const pulse = readable ? 0.88 + 0.12 * Math.sin(a.delay * 38) : 1;
      mat.opacity = Math.min(1, (0.25 + progress * 0.55) * (readable ? 1.25 : 1) * pulse);
      a.mesh.scale.setScalar(a.radius * (0.65 + progress * 0.35));
      if (a.delay > 0) continue;
      a.active = false;
      a.mesh.visible = false;
      const gy = this.world.groundHeightAt(a.x, a.z);
      const center = new THREE.Vector3(a.x, gy + 0.6, a.z);
      this.onAreaBlast?.(center, a.radius);
      const d = Math.hypot(playerPos.x - a.x, playerPos.z - a.z);
      if (d < a.radius + 0.5) onPlayerHit(Math.round(a.damage * (1 - d / (a.radius * 2.2))), center);
    }
  }

  private updatePylons(dt: number): void {
    void dt;
    for (const p of this.pylons) {
      if (!p.active) continue;
      p.mesh.rotation.y += dt * 1.4;
      const ground = this.world.groundHeightAt(p.mesh.position.x, p.mesh.position.z);
      p.mesh.position.y = ground + 2.6 + Math.sin(p.mesh.rotation.y * 1.7) * 0.25;
      const mat = p.mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 1.1 + Math.sin(p.mesh.rotation.y * 2.5) * 0.45;
    }
  }

  private fireProjectile(from: Enemy, targetPos: THREE.Vector3, speed: number, damage: number): void {
    let p = this.projectiles.find((pr) => !pr.active);
    if (!p) {
      const mesh = new THREE.Mesh(this._projGeo, this._projMatEnemy.clone());
      mesh.castShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      p = { active: false, mesh, velocity: new THREE.Vector3(), radius: 0.25, damage: 10, life: 0, fromEnemy: true, radiusMul: 1 };
      this.projectiles.push(p);
    }
    p.active = true;
    p.fromEnemy = true;
    p.damage = damage;
    p.radius = 0.28;
    p.life = 4.5;
    p.radiusMul = 1;
    p.mesh.visible = true;
    (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
      from.def.behavior === 'artillery' || from.def.boss ? 0xffb05a : from.def.behavior === 'flyer' ? 0xd49aff : 0x8fff6a,
    );
    p.mesh.position.copy(from.mesh.position);
    p.mesh.position.y = from.def.behavior === 'flyer' ? from.mesh.position.y : from.mesh.position.y + 1.2 * from.def.scale;
    const dir = new THREE.Vector3().subVectors(targetPos, p.mesh.position);
    dir.y += 0.2;
    if (dir.lengthSq() < 0.0001) dir.set(0, 0, 1);
    dir.normalize();
    p.velocity.copy(dir).multiplyScalar(speed);
  }

  spawnProjectileFromPlayer(origin: THREE.Vector3, dir: THREE.Vector3, speed: number, damage: number, radiusMul = 1): void {
    let p = this.projectiles.find((pr) => !pr.active);
    if (!p) {
      const mesh = new THREE.Mesh(this._projGeo, this._projMatPlayer.clone());
      mesh.castShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      p = { active: false, mesh, velocity: new THREE.Vector3(), radius: 0.28, damage: 10, life: 0, fromEnemy: false, radiusMul: 1 };
      this.projectiles.push(p);
    }
    p.active = true;
    p.fromEnemy = false;
    p.damage = damage;
    p.radius = 0.28;
    p.life = 4;
    p.radiusMul = radiusMul;
    p.mesh.visible = true;
    (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(0xff9a4a);
    p.mesh.position.copy(origin);
    p.velocity.copy(dir).multiplyScalar(speed);
  }

  private hitsStatic(pos: THREE.Vector3, radius: number): boolean {
    // Floor: sunken pit bowl, ramps and decks all count as solid ground.
    if (pos.y - radius <= this.world.groundHeightAt(pos.x, pos.z)) return true;
    for (const b of this.world.colliders) {
      if (b.height <= 0) continue;
      if (pos.x + radius < b.minX || pos.x - radius > b.maxX) continue;
      if (pos.z + radius < b.minZ || pos.z - radius > b.maxZ) continue;
      if (pos.y - radius > b.height || pos.y + radius < 0) continue;
      return true;
    }
    return false;
  }

  /** Player rockets detonate on world cover, enemies, pylons, floor, or expiry. */
  updatePlayerProjectiles(dt: number, onDetonate: (pos: THREE.Vector3, damage: number, radiusMul: number) => void): void {
    for (const p of this.projectiles) {
      if (!p.active || p.fromEnemy) continue;
      p.life -= dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      let detonate = p.life <= 0
        || p.mesh.position.y <= this.world.groundHeightAt(p.mesh.position.x, p.mesh.position.z) + 0.28
        || this.hitsStatic(p.mesh.position, p.radius);
      if (!detonate) {
        for (const e of this.enemies) {
          if (!e.active || e.dead) continue;
          const dx = p.mesh.position.x - e.mesh.position.x;
          const dz = p.mesh.position.z - e.mesh.position.z;
          const dy = p.mesh.position.y - (e.mesh.position.y + e.def.height * e.def.scale * 0.5);
          const rr = p.radius + e.radius * e.def.scale;
          if (dx * dx + dz * dz + dy * dy < rr * rr) { detonate = true; break; }
        }
      }
      if (!detonate) {
        for (const py of this.pylons) {
          if (!py.active) continue;
          if (p.mesh.position.distanceTo(py.mesh.position) < p.radius + 1.1) { detonate = true; break; }
        }
      }
      if (detonate) {
        p.active = false;
        p.mesh.visible = false;
        onDetonate(p.mesh.position.clone(), p.damage, p.radiusMul);
      }
    }
  }

  private updateProjectiles(dt: number, playerPos: THREE.Vector3, onPlayerHit: OnPlayerHit): void {
    for (const p of this.projectiles) {
      if (!p.active || !p.fromEnemy) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; p.mesh.visible = false; continue; }
      p.mesh.position.addScaledVector(p.velocity, dt);
      if (
        p.mesh.position.y < this.world.groundHeightAt(p.mesh.position.x, p.mesh.position.z) + 0.25
        || Math.abs(p.mesh.position.x) > 70 || Math.abs(p.mesh.position.z) > 70
        || this.hitsStatic(p.mesh.position, p.radius)
      ) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const dx = p.mesh.position.x - playerPos.x;
      const dy = p.mesh.position.y - playerPos.y;
      const dz = p.mesh.position.z - playerPos.z;
      const rr = p.radius + 0.5;
      if (dx * dx + dy * dy + dz * dz < rr * rr) {
        p.active = false;
        p.mesh.visible = false;
        onPlayerHit(p.damage, p.mesh.position);
      }
    }
  }

  private applyDamage(e: Enemy, dealt: number, weakpoint: boolean): { killed: boolean; shieldBroken: boolean } {
    let shieldBroken = false;
    // Weakpoint rounds punch through shields for a satisfying skill reward.
    if (!weakpoint && e.shield > 0) {
      const absorbed = Math.min(e.shield, dealt);
      e.shield -= absorbed;
      const overflow = dealt - absorbed;
      if (e.shield > 0) {
        e.hitFlash = 0.1;
        e.hurtAnim = Math.max(e.hurtAnim, 0.65);
        return { killed: false, shieldBroken: false };
      }
      e.shield = 0;
      shieldBroken = true;
      if (e.shieldMesh) e.shieldMesh.visible = false;
      this.onCue?.({ kind: 'shield_break', pos: e.mesh.position.clone() });
      // Overflow carries into health after the shield shatters.
      dealt = overflow;
    }
    e.hp -= dealt;
    e.hitFlash = 0.1;
    e.hurtAnim = 1;
    const killed = e.hp <= 0;
    if (killed) this.killEnemy(e, true);
    return { killed, shieldBroken };
  }

  private emptyDamageResult(point: THREE.Vector3): DamageResult {
    return {
      hit: false, killed: false, score: 0, point,
      kind: 'sand_skitterer', position: point, boss: false, weakpoint: false, shieldBroken: false,
    };
  }

  hitscanFrom(rayOrigin: THREE.Vector3, rayDir: THREE.Vector3, range: number, damage: number, piercing = false, onDamage?: OnDamage): DamageResult {
    return this.hitscanAllFrom(rayOrigin, rayDir, range, damage, piercing, onDamage)[0]
      ?? this.emptyDamageResult(rayOrigin.clone().addScaledVector(rayDir, Math.min(range, 40)));
  }

  /** Multi-target piercing lance (rail alt-fire) or single-hit hitscan. */
  hitscanAllFrom(rayOrigin: THREE.Vector3, rayDir: THREE.Vector3, range: number, damage: number, piercing: boolean, onDamage?: OnDamage): DamageResult[] {
    this._raycaster.set(rayOrigin, rayDir);
    this._raycaster.far = range;
    const hits = this._raycaster.intersectObjects(this.liveMeshes, true);
    const out: DamageResult[] = [];
    const seen = new Set<unknown>();

    for (const hit of hits) {
      const pylon = hit.object.userData.pylonRef as BossPylon | undefined;
      if (pylon && pylon.active && !seen.has(pylon)) {
        seen.add(pylon);
        pylon.hp -= damage;
        const destroyed = pylon.hp <= 0;
        if (destroyed) this.destroyPylon(pylon);
        this.onPylonHit?.(destroyed);
        out.push({
          hit: true, killed: destroyed, score: destroyed ? 150 : 0, point: hit.point.clone(),
          kind: 'sand_skitterer', position: pylon.mesh.position.clone(),
          boss: true, weakpoint: true, shieldBroken: false,
        });
        if (!piercing) break;
        continue;
      }

      let obj: THREE.Object3D | null = hit.object;
      while (obj && !obj.userData.enemyRef) obj = obj.parent;
      const e = obj?.userData.enemyRef as Enemy | undefined;
      if (!e || !e.active || e.dead || seen.has(e)) continue;
      seen.add(e);
      const weakpoint = hit.object === e.weakpoint || hit.object.userData.weakpoint === true;
      const dealt = damage * (weakpoint ? e.weakpointMul : 1);
      const { killed, shieldBroken } = this.applyDamage(e, dealt, weakpoint);
      const score = killed ? e.def.score : 0;
      const result: DamageResult = {
        hit: true, killed, score, point: hit.point.clone(),
        kind: e.kind, position: e.mesh.position.clone(),
        boss: !!e.def.boss, weakpoint, shieldBroken,
      };
      onDamage?.({
        enemy: e, weakpoint, shieldBroken, killed, score,
        position: result.position, boss: result.boss,
      });
      out.push(result);
      if (!piercing || out.length >= 3) break;
    }
    return out;
  }

  explodeAt(center: THREE.Vector3, radius: number, damage: number, onKilled: (e: Enemy, score: number, where: THREE.Vector3) => void, onDamage?: OnDamage): void {
    const r2 = radius * radius;
    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      const dx = e.mesh.position.x - center.x;
      const dy = (e.mesh.position.y + e.def.height * 0.4) - center.y;
      const dz = e.mesh.position.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const t = 1 - Math.sqrt(d2) / radius;
      const dealt = damage * (0.45 + 0.55 * Math.max(0, t));
      const { killed, shieldBroken } = this.applyDamage(e, dealt, false);
      const where = e.mesh.position.clone();
      const score = killed ? e.def.score : 0;
      onDamage?.({ enemy: e, weakpoint: false, shieldBroken, killed, score, position: where, boss: !!e.def.boss });
      if (killed) onKilled(e, score, where);
    }
    for (const p of this.pylons) {
      if (!p.active) continue;
      if (p.mesh.position.distanceToSquared(center) > r2) continue;
      p.hp -= damage * 0.8;
      const destroyed = p.hp <= 0;
      if (destroyed) this.destroyPylon(p);
      this.onPylonHit?.(destroyed);
    }
  }

  private destroyPylon(p: BossPylon): void {
    p.active = false;
    p.mesh.visible = false;
    this.onCue?.({ kind: 'pylon_down', pos: p.mesh.position.clone() });
    if (this.bossRef && !this.bossRef.dead) {
      this.bossRef.shield = 0;
      if (this.bossRef.shieldMesh) this.bossRef.shieldMesh.visible = false;
      this.bossStagger = 2.4;
      this.bossRef.hp -= this.bossRef.maxHp * 0.07;
      if (this.bossRef.hp <= 0) {
        const b = this.bossRef;
        this.killEnemy(b, true);
      }
    }
  }

  private killEnemy(e: Enemy, award: boolean): void {
    if (e.dead) return;
    e.dead = true;
    e.active = false;
    // Keep the mesh visible for a short collapse; it is no longer targetable or raycast.
    e.deathAnim = 1;
    e.hitFlash = 0;
    e.telegraph = 0;
    if (e.shieldMesh) e.shieldMesh.visible = false;
    this.onEnemyDeath?.(e.kind, e.mesh.position.clone(), !!e.def.boss);
    if (award && e.def.boss) {
      for (const p of this.pylons) { p.active = false; p.mesh.visible = false; }
      this.onBossKill?.({ kind: e.kind, name: e.def.name, x: e.mesh.position.x, z: e.mesh.position.z });
    }
    if (this.bossRef === e) this.bossRef = null;
  }

  private pruneLiveMeshes(): void {
    let dirty = false;
    for (const m of this.liveMeshes) {
      const e = m.userData.enemyRef as Enemy | undefined;
      const p = m.userData.pylonRef as BossPylon | undefined;
      if ((e && (!e.active || e.dead)) || (p && !p.active)) { dirty = true; break; }
    }
    if (!dirty) return;
    this.liveMeshes.length = 0;
    for (const e of this.enemies) if (e.active && !e.dead) this.liveMeshes.push(e.mesh);
    for (const p of this.pylons) if (p.active) this.liveMeshes.push(p.mesh);
  }
}
