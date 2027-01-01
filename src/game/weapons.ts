// Five original articulated first-person weapons. Every viewmodel is assembled from
// multiple PBR-textured parts (procedural canvas maps from textures.ts) with real
// secondary motion: recoil spring, sway/bob, sprint carry, reload mechanics, spin-up,
// break-action hinge, bolt cycling and drum indexing. Public API is unchanged.
import * as THREE from 'three';
import { clamp, WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './types.ts';
import type { AudioManager } from './audio.ts';
import { tex, tiled } from './textures.ts';

export interface WeaponState {
  def: WeaponDef;
  ammo: number; // magazine; -1 for infinite
  reserve: number; // reserve pool; -1 for infinite
  cooldown: number;
  reloadTimer: number;
}

export interface FireResult {
  fired: boolean;
  state: WeaponState;
  justClickedEmpty: boolean;
  alt: boolean;
  damageMul: number;
  spreadMul: number;
  ammoCost: number;
  piercing: boolean;
  projectileSpeedMul: number;
  radiusMul: number;
  screenShakeMul: number;
}

// ---------------------------------------------------------------- materials (shared)
interface GunMats {
  metal: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  polymer: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  lens: THREE.MeshStandardMaterial;
  bore: THREE.MeshStandardMaterial;
  hazard: THREE.MeshStandardMaterial;
}

let gunMats: GunMats | null = null;
const accentCache = new Map<number, THREE.MeshStandardMaterial>();

function mats(): GunMats {
  if (gunMats) return gunMats;
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  gunMats = {
    metal: std({
      map: tiled('gunMetal', 2, 2), bumpMap: tiled('gunMetal_bump', 2, 2), bumpScale: 0.35,
      roughnessMap: tiled('gunMetal_rough', 2, 2), roughness: 1, metalness: 0.82, envMapIntensity: 1.0,
    }),
    steel: std({
      map: tiled('gunSteel', 2, 2), bumpMap: tiled('gunMetal_bump', 2, 2), bumpScale: 0.2,
      roughness: 0.3, metalness: 0.92, envMapIntensity: 1.15,
    }),
    polymer: std({
      map: tiled('gunPolymer', 2, 2), bumpMap: tiled('gunPolymer_bump', 2, 2), bumpScale: 0.5,
      roughness: 0.84, metalness: 0.06, envMapIntensity: 0.5,
    }),
    wood: std({
      map: tiled('gunWood', 1.5, 1.5), bumpMap: tiled('gunWood_bump', 1.5, 1.5), bumpScale: 0.4,
      roughness: 0.62, metalness: 0.02, envMapIntensity: 0.45,
    }),
    brass: std({ map: tiled('gunBrass', 1, 1), roughness: 0.28, metalness: 0.9, envMapIntensity: 1.2 }),
    rubber: std({ map: tiled('gunPolymer', 2, 2), color: 0x8a8f96, bumpMap: tiled('gunPolymer_bump', 2, 2), bumpScale: 0.6, roughness: 0.96, metalness: 0.0 }),
    glass: std({ color: 0x0b1219, roughness: 0.08, metalness: 0.92, envMapIntensity: 1.6 }),
    // Tinted, semi-transparent optic glass so reflex lenses read as windows, not black slabs.
    lens: std({
      color: 0x2e7f9c, roughness: 0.05, metalness: 0.2, envMapIntensity: 2.0,
      emissive: 0x123a4a, emissiveIntensity: 0.55, transparent: true, opacity: 0.34, depthWrite: false,
    }),
    bore: std({ color: 0x05070a, roughness: 0.6, metalness: 0.4, emissive: 0x0a0c10, emissiveIntensity: 0.3 }),
    hazard: std({ map: tiled('hazard', 3, 1), roughness: 0.62, metalness: 0.35, envMapIntensity: 0.6 }),
  };
  return gunMats;
}

const sprintTargetOf = (sprinting: boolean, moving: boolean): number => (sprinting && moving ? 1 : 0);

/** Per-weapon emissive accent (shared per colour across rebuilds). */
function accentMat(color: number): THREE.MeshStandardMaterial {
  const hit = accentCache.get(color);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.5,
    roughness: 0.32,
    metalness: 0.35,
    envMapIntensity: 0.8,
  });
  m.userData.baseEmissive = 1.5;
  accentCache.set(color, m);
  return m;
}

// ---------------------------------------------------------------- geometry helpers
function addBox(
  parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

/** Cylinder whose front (top radius) points toward -Z. */
function addCyl(
  parent: THREE.Object3D, rFront: number, rBack: number, len: number, mat: THREE.Material,
  x: number, y: number, z: number, seg = 12, rx = -Math.PI / 2, ry = 0, rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rFront, rBack, len, seg), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

function addTorus(
  parent: THREE.Object3D, R: number, tube: number, mat: THREE.Material,
  x: number, y: number, z: number, radial = 8, tubular = 22,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.TorusGeometry(R, tube, radial, tubular), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function addSphere(parent: THREE.Object3D, r: number, mat: THREE.Material, x: number, y: number, z: number, seg = 10): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

interface Rig {
  root: THREE.Group;
  mag: THREE.Object3D | null;
  bolt: THREE.Object3D | null;
  barrel: THREE.Object3D | null;
  shells: THREE.Object3D | null;
  spinner: THREE.Object3D | null;
  drum: THREE.Object3D | null;
  muzzleZ: number;
  muzzleY: number;
  flashScale: number;
  baseMagY: number;
  baseMagRotX: number;
  baseBoltZ: number;
  glowMats: THREE.MeshStandardMaterial[];
}

export class WeaponSystem {
  readonly states: Record<WeaponId, WeaponState>;
  readonly unlocked: Record<WeaponId, boolean> = {
    rifle: true, shotgun: false, plasma: false, rail: false, cannon: false,
  };
  current: WeaponId = 'rifle';

  private group: THREE.Group;
  private keyLight: THREE.PointLight;
  private muzzleLight: THREE.PointLight;
  private muzzleMesh: THREE.Mesh;
  private muzzleGeo: THREE.PlaneGeometry;
  private muzzleTimer = 0;
  private muzzleFlashDur = 0.1;
  private recoil = 0;
  private recoilVel = 0;
  private swayTime = 0;
  private switchKick = 0;
  private spool = 0;
  private boltBack = 0;
  private sprintBlend = 0;
  private semiBuffered = false;
  private reloadBlend = 0;
  private drumIndex = 0;
  private drumAngle = 0;
  private audio: AudioManager;
  private rig: Rig;

  constructor(camera: THREE.Camera, scene: THREE.Scene, audio: AudioManager) {
    this.audio = audio;
    this.states = {
      rifle: { def: WEAPONS.rifle, ammo: -1, reserve: -1, cooldown: 0, reloadTimer: 0 },
      shotgun: { def: WEAPONS.shotgun, ammo: 2, reserve: 24, cooldown: 0, reloadTimer: 0 },
      plasma: { def: WEAPONS.plasma, ammo: 90, reserve: 180, cooldown: 0, reloadTimer: 0 },
      rail: { def: WEAPONS.rail, ammo: 6, reserve: 18, cooldown: 0, reloadTimer: 0 },
      cannon: { def: WEAPONS.cannon, ammo: 4, reserve: 6, cooldown: 0, reloadTimer: 0 },
    };

    this.group = new THREE.Group();
    // Anchored toward the bottom-right screen edge so the viewmodel frames the action
    // instead of sitting under the crosshair. Muzzle/tracer math reads world matrices.
    this.group.position.set(0.365, -0.27, -0.46);
    this.group.scale.setScalar(0.88);
    camera.add(this.group);
    scene.add(camera); // camera must be in scene for its children to render

    // One camera-space key light keeps the weapon readable in fog-heavy acts; the
    // muzzle flash light only joins the shader while firing (toggled visible).
    const keyLight = new THREE.PointLight(0xfff0d6, 1.45, 3.2, 2);
    keyLight.position.set(0.45, 0.38, 0.35);
    this.group.add(keyLight);
    this.keyLight = keyLight;

    this.muzzleGeo = new THREE.PlaneGeometry(0.2, 0.2);
    const flashMat = new THREE.MeshBasicMaterial({
      map: tex('flash'),
      color: 0xfff4d2,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.muzzleMesh = new THREE.Mesh(this.muzzleGeo, flashMat);
    this.muzzleMesh.position.set(0, -0.01, -0.85);
    this.muzzleMesh.visible = false;
    this.group.add(this.muzzleMesh);

    this.muzzleLight = new THREE.PointLight(0xffcc66, 0, 8);
    this.muzzleLight.position.set(0, 0, -0.7);
    this.muzzleLight.visible = false;
    this.group.add(this.muzzleLight);

    this.rig = this.buildModel('rifle');
  }

  get currentState(): WeaponState {
    return this.states[this.current];
  }

  get isReloading(): boolean {
    return this.currentState.reloadTimer > 0;
  }

  /** 0..1 reload progress (0 when not reloading) for the HUD reload arc. */
  get reloadProgress(): number {
    const s = this.currentState;
    if (s.reloadTimer <= 0 || s.def.reloadTime <= 0) return 0;
    return clamp(1 - s.reloadTimer / s.def.reloadTime, 0, 1);
  }

  /** 0..1 spin-up state (plasma cluster). */
  get spoolLevel(): number {
    return this.spool;
  }

  get currentId(): WeaponId {
    return this.current;
  }

  /** True while the weapon is in its lowered sprint carry and cannot fire yet. */
  get isLowered(): boolean {
    return this.sprintBlend > 0.18;
  }

  /** 0 = shouldered/ready, 1 = fully lowered sprint carry (for HUD/tests/camera). */
  get sprintPose(): number {
    return this.sprintBlend;
  }

  private clearModel(): void {
    const keep = new Set<THREE.Object3D>([this.muzzleMesh, this.muzzleLight, this.keyLight]);
    const toRemove = this.group.children.filter((c) => !keep.has(c));
    for (const c of toRemove) {
      this.group.remove(c);
      c.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry && mesh.geometry !== this.muzzleGeo) mesh.geometry.dispose();
      });
    }
  }

  private buildModel(id: WeaponId): Rig {
    this.clearModel();
    const M = mats();
    const def = WEAPONS[id];
    const accent = accentMat(def.color);
    const glowMats: THREE.MeshStandardMaterial[] = [accent];

    const root = new THREE.Group();
    this.group.add(root);

    const rig: Rig = {
      root, mag: null, bolt: null, barrel: null, shells: null, spinner: null, drum: null,
      muzzleZ: -0.92, muzzleY: 0, flashScale: 1,
      baseMagY: 0, baseMagRotX: 0, baseBoltZ: 0, glowMats,
    };

    if (id === 'rifle') {
      // ---- VANGUARD CARBINE: receiver, handguard vents, optic hood, magazine, stock
      addBox(root, 0.085, 0.072, 0.34, M.metal, 0, 0, -0.1);
      addBox(root, 0.068, 0.034, 0.3, M.steel, 0, 0.052, -0.12);
      addBox(root, 0.046, 0.012, 0.34, M.polymer, 0, 0.075, -0.13);
      for (let i = 0; i < 10; i++) addBox(root, 0.052, 0.009, 0.013, M.metal, 0, 0.085, -0.28 + i * 0.03);
      // Handguard with vent slots.
      addBox(root, 0.076, 0.07, 0.28, M.polymer, 0, -0.004, -0.4);
      for (let i = 0; i < 4; i++) {
        addBox(root, 0.078, 0.009, 0.034, M.bore, 0, -0.008, -0.3 - i * 0.05);
        addBox(root, 0.03, 0.074, 0.034, M.metal, 0, -0.004, -0.275 - i * 0.05);
      }
      // Barrel, gas block, muzzle brake.
      addCyl(root, 0.013, 0.016, 0.36, M.steel, 0, 0.008, -0.65);
      addBox(root, 0.03, 0.05, 0.04, M.steel, 0, 0.022, -0.53);
      addCyl(root, 0.024, 0.028, 0.09, M.metal, 0, 0.008, -0.865);
      for (let i = 0; i < 3; i++) addTorus(root, 0.025, 0.0035, M.bore, 0, 0.008, -0.845 - i * 0.02, 6, 14);
      addBox(root, 0.012, 0.05, 0.02, M.metal, 0, 0.07, -0.74);
      // Holo sight: mount, hood posts, lens, glowing reticle.
      addBox(root, 0.04, 0.018, 0.09, M.metal, 0, 0.098, -0.14);
      addBox(root, 0.008, 0.056, 0.05, M.metal, -0.03, 0.132, -0.135);
      addBox(root, 0.008, 0.056, 0.05, M.metal, 0.03, 0.132, -0.135);
      addBox(root, 0.068, 0.008, 0.05, M.metal, 0, 0.163, -0.135);
      addBox(root, 0.05, 0.044, 0.004, M.lens, 0, 0.132, -0.118);
      addBox(root, 0.006, 0.006, 0.004, accent, 0, 0.132, -0.121);
      addTorus(root, 0.014, 0.0024, accent, 0, 0.132, -0.121, 6, 18);
      // Tiny range ticks just inside the hood for an optic read at a glance.
      addBox(root, 0.003, 0.003, 0.004, accent, -0.019, 0.132, -0.121);
      addBox(root, 0.003, 0.003, 0.004, accent, 0.019, 0.132, -0.121);
      // Right-side ejection port + charging handle (animated bolt).
      addBox(root, 0.004, 0.024, 0.07, M.glass, 0.0435, 0.018, -0.05);
      rig.bolt = new THREE.Group();
      rig.bolt.position.set(0, 0.046, -0.05);
      rig.baseBoltZ = -0.05;
      addBox(rig.bolt, 0.016, 0.02, 0.055, M.steel, 0.046, 0, 0);
      addCyl(rig.bolt, 0.011, 0.011, 0.05, M.metal, 0.06, 0, 0.02, 10, 0, 0, Math.PI / 2);
      root.add(rig.bolt);
      // Magazine (animated on reload).
      rig.mag = new THREE.Group();
      rig.mag.position.set(0, -0.03, -0.15);
      rig.mag.rotation.x = 0.24;
      rig.baseMagY = -0.03;
      rig.baseMagRotX = 0.24;
      addBox(rig.mag, 0.05, 0.17, 0.088, M.polymer, 0, -0.085, 0);
      addBox(rig.mag, 0.054, 0.016, 0.066, accent, 0, -0.095, 0.012);
      addBox(rig.mag, 0.058, 0.014, 0.1, M.metal, 0, -0.172, 0.01);
      addCyl(rig.mag, 0.02, 0.02, 0.05, M.brass, 0, 0.0, -0.005, 10);
      root.add(rig.mag);
      // Grip, trigger group, stock.
      addBox(root, 0.05, 0.13, 0.062, M.polymer, 0, -0.098, 0.032, -0.3);
      addBox(root, 0.012, 0.01, 0.085, M.metal, 0, -0.072, -0.035);
      addBox(root, 0.012, 0.032, 0.012, M.steel, 0, -0.056, -0.035, 0.25);
      addBox(root, 0.03, 0.02, 0.04, M.steel, 0, -0.05, 0.005);
      addBox(root, 0.06, 0.03, 0.18, M.polymer, 0, 0.046, 0.18);
      addBox(root, 0.056, 0.076, 0.22, M.polymer, 0, -0.004, 0.2);
      addBox(root, 0.03, 0.028, 0.2, M.metal, 0, 0.03, 0.2);
      addBox(root, 0.066, 0.125, 0.035, M.rubber, 0, -0.024, 0.322);
      addBox(root, 0.02, 0.012, 0.05, M.metal, 0, -0.045, 0.28);
      // Underbarrel illuminator.
      addBox(root, 0.042, 0.036, 0.085, M.metal, 0, -0.048, -0.5);
      addCyl(root, 0.013, 0.013, 0.012, accent, 0, -0.048, -0.546, 12);
      rig.muzzleZ = -0.915;
      rig.muzzleY = 0.008;
      rig.flashScale = 1.0;
    } else if (id === 'shotgun') {
      // ---- TRENCH DOUBLE-BARREL: side-by-side barrels, wood stock/forend, break-action
      addBox(root, 0.115, 0.078, 0.2, M.metal, 0, 0, -0.07);
      addBox(root, 0.09, 0.03, 0.14, M.steel, 0, 0.048, -0.07);
      // Engraved side plates with a faint accent line.
      for (const sx of [-1, 1]) {
        addBox(root, 0.004, 0.04, 0.12, M.steel, sx * 0.059, -0.004, -0.07);
        addBox(root, 0.004, 0.006, 0.1, accent, sx * 0.0615, -0.004, -0.07);
      }
      // Break-action barrel assembly pivoting at the breech.
      const barrel = new THREE.Group();
      barrel.position.set(0, 0.012, -0.18);
      addCyl(barrel, 0.026, 0.03, 0.74, M.steel, -0.031, 0, -0.37, 14);
      addCyl(barrel, 0.026, 0.03, 0.74, M.steel, 0.031, 0, -0.37, 14);
      for (const bx of [-0.031, 0.031]) {
        addTorus(barrel, 0.022, 0.006, M.bore, bx, 0, -0.742, 8, 18);
        addCyl(barrel, 0.012, 0.012, 0.02, accent, bx, 0, -0.735, 10);
      }
      addBox(barrel, 0.012, 0.014, 0.72, M.metal, 0, 0.034, -0.37);
      addSphere(barrel, 0.011, accent, 0, 0.05, -0.7, 8);
      addBox(barrel, 0.122, 0.062, 0.085, M.metal, 0, -0.006, 0.02);
      addBox(barrel, 0.02, 0.022, 0.03, M.steel, 0, 0.036, 0.05);
      // Ejected shells (visibility follows loaded ammo / reload phase).
      const shells = new THREE.Group();
      for (const bx of [-0.031, 0.031]) {
        addCyl(shells, 0.021, 0.022, 0.06, M.brass, bx, 0, 0.075, 12);
        addTorus(shells, 0.02, 0.005, accent, bx, 0, 0.045, 6, 14);
      }
      barrel.add(shells);
      root.add(barrel);
      // Forend (wood) with grooves and heat shield.
      addBox(root, 0.116, 0.058, 0.26, M.wood, 0, -0.05, -0.43);
      for (let i = 0; i < 5; i++) addBox(root, 0.12, 0.008, 0.012, M.bore, 0, -0.077, -0.35 - i * 0.045);
      addBox(root, 0.118, 0.012, 0.04, M.steel, 0, -0.05, -0.295);
      // Hammers + top lever + twin triggers.
      addBox(root, 0.014, 0.05, 0.03, M.steel, -0.03, 0.068, 0.02, -0.45);
      addBox(root, 0.014, 0.05, 0.03, M.steel, 0.03, 0.068, 0.02, -0.45);
      addBox(root, 0.022, 0.01, 0.09, M.steel, 0, 0.066, -0.02, 0.08);
      addBox(root, 0.013, 0.01, 0.075, M.metal, 0, -0.07, 0.005);
      addBox(root, 0.01, 0.03, 0.012, M.steel, -0.012, -0.054, 0.006, 0.3);
      addBox(root, 0.01, 0.03, 0.012, M.steel, 0.012, -0.054, 0.006, 0.3);
      // Wood stock + recoil pad.
      addBox(root, 0.082, 0.092, 0.3, M.wood, 0, -0.03, 0.17, -0.07);
      addBox(root, 0.07, 0.026, 0.16, M.wood, 0, 0.032, 0.14, -0.08);
      addBox(root, 0.088, 0.132, 0.032, M.rubber, 0, -0.05, 0.325, -0.07);
      addBox(root, 0.05, 0.06, 0.06, M.metal, 0, -0.085, 0.105, -0.2);
      rig.barrel = barrel;
      rig.shells = shells;
      rig.muzzleZ = -1.0;
      rig.muzzleY = 0.012;
      rig.flashScale = 1.7;
    } else if (id === 'plasma') {
      // ---- TWIN PLASMA REPEATER: rotating barrel cluster, glowing coils, capacitor cells
      addBox(root, 0.112, 0.1, 0.3, M.metal, 0, 0, -0.1);
      addBox(root, 0.09, 0.03, 0.24, M.steel, 0, 0.06, -0.1);
      for (const sx of [-1, 1]) {
        addBox(root, 0.03, 0.085, 0.17, M.polymer, sx * 0.068, 0.0, -0.12);
        addBox(root, 0.004, 0.05, 0.11, accent, sx * 0.085, 0.0, -0.12);
      }
      // Rotating barrel cluster.
      const spinner = new THREE.Group();
      spinner.position.set(0, 0.005, -0.59);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        addCyl(spinner, 0.012, 0.012, 0.56, M.steel, Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0, 8);
        addCyl(spinner, 0.008, 0.008, 0.02, M.bore, Math.cos(a) * 0.04, Math.sin(a) * 0.04, -0.278, 8);
      }
      addCyl(spinner, 0.016, 0.016, 0.54, M.steel, 0, 0, 0, 10);
      addTorus(spinner, 0.056, 0.012, M.metal, 0, 0, -0.2, 8, 24);
      addTorus(spinner, 0.056, 0.01, M.metal, 0, 0, 0.14, 8, 24);
      addBox(spinner, 0.13, 0.014, 0.02, M.metal, 0, 0, -0.255);
      addBox(spinner, 0.014, 0.13, 0.02, M.metal, 0, 0, -0.255);
      root.add(spinner);
      // Static coil rings around the cluster (emissive, pulse with spool).
      addTorus(root, 0.068, 0.013, accent, 0, 0.005, -0.38, 8, 26);
      addTorus(root, 0.066, 0.011, accent, 0, 0.005, -0.8, 8, 26);
      addTorus(root, 0.062, 0.008, accent, 0, 0.005, -0.9, 8, 26);
      for (const [sx, sy] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
        addBox(root, sx ? 0.02 : 0.1, sy ? 0.02 : 0.1, 0.16, M.metal, sx * 0.072, 0.005 + sy * 0.072, -0.33);
      }
      // Ammo canister + feed chute.
      addBox(root, 0.086, 0.11, 0.14, M.polymer, 0, -0.1, -0.05);
      addBox(root, 0.09, 0.018, 0.146, accent, 0, -0.1, -0.05);
      addBox(root, 0.04, 0.06, 0.05, M.steel, 0, -0.065, -0.14, 0.3);
      // Heat-sink fins on top rear + carry handle.
      for (let i = 0; i < 5; i++) addBox(root, 0.07, 0.035, 0.01, M.steel, 0, 0.09, 0.01 - i * 0.022);
      addBox(root, 0.016, 0.014, 0.16, M.metal, 0, 0.125, -0.08);
      addBox(root, 0.016, 0.05, 0.016, M.metal, 0, 0.1, -0.155);
      addBox(root, 0.016, 0.05, 0.016, M.metal, 0, 0.1, -0.005);
      // Grip, trigger, rear counterweight / stock stub.
      addBox(root, 0.052, 0.125, 0.058, M.polymer, 0, -0.098, 0.05, -0.3);
      addBox(root, 0.012, 0.01, 0.08, M.metal, 0, -0.074, -0.005);
      addBox(root, 0.082, 0.075, 0.18, M.metal, 0, 0.005, 0.15);
      addBox(root, 0.086, 0.1, 0.03, M.rubber, 0, -0.005, 0.25);
      addBox(root, 0.02, 0.03, 0.2, accent, 0, 0.052, 0.14);
      rig.spinner = spinner;
      rig.muzzleZ = -0.94;
      rig.muzzleY = 0.005;
      rig.flashScale = 1.25;
    } else if (id === 'rail') {
      // ---- LANCE MARKSMAN: twin rails, coil stack, long scope, skeleton stock
      addBox(root, 0.07, 0.088, 0.42, M.metal, 0, 0.0, -0.1);
      addBox(root, 0.076, 0.022, 0.3, M.steel, 0, -0.026, -0.1);
      addBox(root, 0.05, 0.014, 0.38, M.polymer, 0, 0.05, -0.11);
      // Twin rails + glowing core channel.
      addBox(root, 0.018, 0.018, 0.62, M.steel, 0, 0.036, -0.62);
      addBox(root, 0.018, 0.018, 0.62, M.steel, 0, -0.026, -0.62);
      addBox(root, 0.02, 0.024, 0.58, M.glass, 0, 0.005, -0.62);
      addBox(root, 0.008, 0.01, 0.56, accent, 0, 0.005, -0.62);
      for (let i = 0; i < 6; i++) addTorus(root, 0.044, 0.009, accent, 0, 0.005, -0.38 - i * 0.1, 8, 22);
      for (const cz of [-0.33, -0.45, -0.57, -0.69, -0.81]) {
        addBox(root, 0.108, 0.03, 0.022, M.metal, 0, 0.005, cz);
      }
      addBox(root, 0.02, 0.03, 0.3, M.metal, 0, 0.004, -0.46);
      // Muzzle prongs.
      addBox(root, 0.014, 0.014, 0.09, M.steel, -0.022, 0.042, -0.93, 0, 0, -0.2);
      addBox(root, 0.014, 0.014, 0.09, M.steel, 0.022, 0.042, -0.93, 0, 0, 0.2);
      addBox(root, 0.014, 0.014, 0.09, M.steel, -0.022, -0.032, -0.93, 0, 0, 0.2);
      addBox(root, 0.014, 0.014, 0.09, M.steel, 0.022, -0.032, -0.93, 0, 0, -0.2);
      // Scope.
      addBox(root, 0.03, 0.035, 0.03, M.metal, 0, 0.072, -0.12);
      addBox(root, 0.03, 0.035, 0.03, M.metal, 0, 0.072, -0.26);
      addCyl(root, 0.03, 0.03, 0.26, M.metal, 0, 0.108, -0.2, 14);
      addCyl(root, 0.042, 0.03, 0.07, M.steel, 0, 0.108, -0.345, 14);
      addCyl(root, 0.034, 0.028, 0.055, M.rubber, 0, 0.108, -0.06, 14);
      addCyl(root, 0.035, 0.035, 0.006, M.glass, 0, 0.108, -0.382, 14);
      addBox(root, 0.006, 0.006, 0.004, accent, 0, 0.108, -0.386);
      addTorus(root, 0.012, 0.002, accent, 0, 0.108, -0.386, 6, 16);
      addCyl(root, 0.012, 0.012, 0.03, M.steel, 0, 0.142, -0.2, 10, 0, 0, 0);
      addCyl(root, 0.012, 0.012, 0.03, M.steel, 0.03, 0.108, -0.2, 10, 0, 0, Math.PI / 2);
      // Side capacitor with charge cells.
      addBox(root, 0.036, 0.074, 0.17, M.steel, 0.054, 0.0, -0.13);
      for (let i = 0; i < 4; i++) addBox(root, 0.004, 0.044, 0.022, accent, 0.0735, 0.0, -0.2 + i * 0.042);
      // Bolt handle (animated).
      rig.bolt = new THREE.Group();
      rig.bolt.position.set(0, 0.028, -0.02);
      rig.baseBoltZ = -0.02;
      addBox(rig.bolt, 0.05, 0.012, 0.016, M.steel, 0.05, 0, 0);
      addSphere(rig.bolt, 0.015, M.steel, 0.078, 0, 0, 8);
      root.add(rig.bolt);
      // Skeleton stock, cheek pad, butt, grip.
      addBox(root, 0.03, 0.026, 0.26, M.metal, 0, 0.034, 0.2);
      addBox(root, 0.026, 0.022, 0.24, M.metal, 0, -0.075, 0.17, 0.12);
      addBox(root, 0.05, 0.028, 0.15, M.polymer, 0, 0.06, 0.17);
      addBox(root, 0.038, 0.13, 0.032, M.rubber, 0, -0.02, 0.325);
      addBox(root, 0.024, 0.1, 0.024, M.metal, 0, -0.02, 0.3);
      addBox(root, 0.048, 0.12, 0.052, M.polymer, 0, -0.098, 0.045, -0.32);
      addBox(root, 0.012, 0.01, 0.08, M.metal, 0, -0.072, -0.04);
      addBox(root, 0.01, 0.03, 0.012, M.steel, 0, -0.054, -0.04, 0.25);
      // Folded bipod legs.
      addCyl(root, 0.008, 0.008, 0.28, M.steel, -0.035, -0.062, -0.5, 8, 0.2, 0, 0);
      addCyl(root, 0.008, 0.008, 0.28, M.steel, 0.035, -0.062, -0.5, 8, 0.2, 0, 0);
      rig.muzzleZ = -1.05;
      rig.muzzleY = 0.005;
      rig.flashScale = 1.35;
    } else {
      // ---- SIEGE LAUNCHER: armored housing, indexing drum, hazard band, blast shield
      addBox(root, 0.14, 0.13, 0.4, M.metal, 0, 0.0, -0.13);
      addBox(root, 0.19, 0.195, 0.03, M.steel, 0, 0.0, -0.335);
      addBox(root, 0.16, 0.036, 0.3, M.polymer, 0, 0.078, -0.14);
      // Side rails + warning strips.
      for (const sx of [-1, 1]) {
        addBox(root, 0.018, 0.07, 0.32, M.steel, sx * 0.076, -0.004, -0.13);
        addBox(root, 0.005, 0.018, 0.16, accent, sx * 0.086, -0.025, -0.1);
      }
      // Indexing drum with four chambers + warhead tips.
      const drum = new THREE.Group();
      drum.position.set(0, 0.0, -0.52);
      addCyl(drum, 0.086, 0.086, 0.3, M.metal, 0, 0, 0, 20);
      addCyl(drum, 0.09, 0.09, 0.045, M.hazard, 0, 0, -0.13, 20);
      addTorus(drum, 0.088, 0.011, M.steel, 0, 0, 0.122, 8, 26);
      addTorus(drum, 0.088, 0.011, M.steel, 0, 0, -0.07, 8, 26);
      addCyl(drum, 0.024, 0.024, 0.324, M.steel, 0, 0, 0, 10);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const cx = Math.cos(a) * 0.055, cy = Math.sin(a) * 0.055;
        addCyl(drum, 0.028, 0.028, 0.31, M.bore, cx, cy, 0, 12);
        addCyl(drum, 0.022, 0.028, 0.02, M.steel, cx, cy, -0.152, 12);
        addSphere(drum, 0.017, accent, cx, cy, -0.15, 8);
        addBox(drum, 0.012, 0.012, 0.02, M.brass, cx, cy, 0.15);
      }
      root.add(drum);
      // Blast deflector collar between housing and drum.
      addCyl(root, 0.1, 0.085, 0.06, M.hazard, 0, 0.0, -0.36, 18);
      // Carry handle + targeter optic.
      addBox(root, 0.018, 0.014, 0.2, M.steel, 0, 0.128, -0.1);
      addBox(root, 0.018, 0.045, 0.018, M.steel, 0, 0.105, -0.19);
      addBox(root, 0.018, 0.045, 0.018, M.steel, 0, 0.105, -0.01);
      addBox(root, 0.05, 0.05, 0.08, M.metal, -0.035, 0.118, 0.03);
      addBox(root, 0.03, 0.026, 0.006, accent, -0.035, 0.118, -0.012);
      // Rear vent/exhaust pipes + stock + grip.
      for (const sx of [-1, 1]) {
        addCyl(root, 0.018, 0.022, 0.12, M.steel, sx * 0.045, -0.03, 0.09, 10);
        addTorus(root, 0.02, 0.004, M.bore, sx * 0.045, -0.03, 0.15, 6, 14);
      }
      addBox(root, 0.08, 0.105, 0.22, M.polymer, 0, -0.03, 0.21);
      addBox(root, 0.07, 0.03, 0.16, M.polymer, 0, 0.042, 0.2);
      addBox(root, 0.088, 0.16, 0.036, M.rubber, 0, -0.03, 0.33);
      addBox(root, 0.058, 0.135, 0.062, M.polymer, 0, -0.118, 0.055, -0.3);
      addBox(root, 0.014, 0.01, 0.09, M.metal, 0, -0.08, -0.03);
      addBox(root, 0.012, 0.034, 0.012, M.steel, 0, -0.062, -0.03, 0.25);
      rig.drum = drum;
      rig.muzzleZ = -1.0;
      rig.muzzleY = 0.0;
      rig.flashScale = 2.15;
    }

    const baseScale = rig.flashScale;
    this.muzzleMesh.position.set(0, rig.muzzleY, rig.muzzleZ);
    this.muzzleMesh.scale.setScalar(baseScale);
    this.muzzleMesh.userData.baseScale = baseScale;
    this.muzzleLight.position.set(0, rig.muzzleY, rig.muzzleZ + 0.08);
    this.muzzleLight.color.setHex(def.color);
    return rig;
  }

  /** Campaign weapon unlock. Calling again on an unlocked weapon tops up ammo. */
  unlock(id: WeaponId): boolean {
    if (this.unlocked[id]) return false;
    this.unlocked[id] = true;
    const state = this.states[id];
    if (state.ammo === 0) state.ammo = state.def.magSize;
    if (state.reserve === 0) state.reserve = Math.min(state.def.reserveMax, state.def.magSize * 3);
    return true;
  }

  switchTo(id: WeaponId): boolean {
    if (!this.unlocked[id] || id === this.current) return false;
    this.current = id;
    this.rig = this.buildModel(id);
    this.switchKick = 1;
    this.spool = 0;
    this.boltBack = 0;
    this.drumIndex = 0;
    this.drumAngle = 0;
    this.reloadBlend = 0;
    this.semiBuffered = false;
    return true;
  }

  tryFire(triggerDown: boolean, triggerJustPressed: boolean, altDown: boolean): FireResult {
    const state = this.currentState;
    const def = state.def;
    const idle: FireResult = {
      fired: false, state, justClickedEmpty: false, alt: false,
      damageMul: 1, spreadMul: 1, ammoCost: 1, piercing: false,
      projectileSpeedMul: 1, radiusMul: 1, screenShakeMul: 1,
    };
    if (!triggerDown) this.semiBuffered = false;
    // A lowered sprint carry blocks firing; the gun must come back up first.
    // Semi-auto pulls are held while the trigger stays down so a click made
    // mid-raise fires as soon as the weapon is shouldered (unless released).
    if (this.isLowered) {
      if (triggerDown && !def.automatic && triggerJustPressed) this.semiBuffered = true;
      return idle;
    }
    const wantsFire = def.automatic
      ? (triggerDown || triggerJustPressed)
      : (triggerJustPressed || (triggerDown && this.semiBuffered));
    if (!wantsFire) return idle;
    if (state.reloadTimer > 0) {
      this.semiBuffered = false;
      return idle;
    }
    if (state.cooldown > 0) return idle;

    const alt = Boolean(altDown);
    const altDef = def.altFire;
    const ammoCost = alt ? altDef.ammoCost : 1;
    if (state.ammo >= 0 && state.ammo < ammoCost) {
      if (state.reserve !== 0 && def.reloadTime > 0) this.beginReload(state);
      else {
        state.cooldown = 0.2;
        return { ...idle, justClickedEmpty: true };
      }
      return idle;
    }

    const rateMul = alt ? altDef.rateMul : 1;
    const spoolRate = def.spool ? (0.45 + 0.55 * this.spool) : 1;
    state.cooldown = 1 / Math.max(0.1, def.fireRate * rateMul * spoolRate);
    if (state.ammo > 0) state.ammo -= ammoCost;
    if (state.ammo === 0 && state.reserve !== 0 && def.reloadTime > 0) this.beginReload(state);

    const damageMul = alt ? altDef.damageMul : 1;
    const spreadMul = (alt ? altDef.spreadMul : 1) * (def.spool ? 1.2 - 0.4 * this.spool : 1);
    if (def.spool) this.spool = Math.min(1, this.spool + 0.14);

    this.recoilVel += this.defRecoil(def) * (alt ? 1.4 : 1);
    this.boltBack = 1;
    if (def.id === 'cannon') this.drumIndex += 1;

    this.semiBuffered = false;
    this.muzzleFlashDur = Math.max(0.03, def.muzzleFlashMs / 1000);
    this.muzzleTimer = this.muzzleFlashDur;
    const baseScale = (this.muzzleMesh.userData.baseScale as number | undefined) ?? 1;
    this.muzzleMesh.visible = true;
    (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    this.muzzleMesh.rotation.z = Math.random() * Math.PI;
    this.muzzleMesh.scale.setScalar(baseScale * (alt ? 1.25 : 1) * (0.85 + Math.random() * 0.35));
    if (def.id === 'shotgun') this.muzzleMesh.scale.x *= 1.45;
    this.muzzleLight.color.setHex(def.color);
    this.muzzleLight.visible = true;
    this.muzzleLight.intensity = def.id === 'cannon' ? 6 : def.id === 'shotgun' || def.id === 'rail' ? 4 : 2.5;

    this.audio.playShot(def.id, alt);
    return {
      fired: true,
      state,
      justClickedEmpty: false,
      alt,
      damageMul,
      spreadMul,
      ammoCost,
      piercing: alt && Boolean(altDef.piercing),
      projectileSpeedMul: alt ? altDef.projectileBoost ?? 1 : 1,
      radiusMul: alt ? altDef.radiusMul ?? 1 : 1,
      screenShakeMul: alt ? 1.4 : 1,
    };
  }

  private beginReload(state: WeaponState): void {
    if (state.reloadTimer > 0) return;
    if (state.reserve === 0) return;
    state.reloadTimer = state.def.reloadTime;
    this.audio.playReload();
  }

  private defRecoil(def: WeaponDef): number {
    if (def.id === 'shotgun') return 0.22;
    if (def.id === 'cannon' || def.id === 'rail') return 0.28;
    if (def.id === 'plasma') return 0.05;
    return 0.07;
  }

  addAmmo(id: WeaponId, amount: number): void {
    const s = this.states[id];
    if (!this.unlocked[id] || s.reserve < 0) return;
    s.reserve = Math.min(s.def.reserveMax, s.reserve + amount);
    if (s.ammo === 0 && s.reloadTimer <= 0 && s.def.reloadTime > 0) {
      const take = Math.min(s.def.magSize, s.reserve);
      s.ammo += take;
      s.reserve -= take;
    }
  }

  update(dt: number, moving: boolean, sprinting: boolean, triggerDown = false): void {
    for (const k of WEAPON_ORDER) {
      const s = this.states[k];
      s.cooldown = Math.max(0, s.cooldown - dt);
      if (s.reloadTimer > 0) {
        s.reloadTimer = Math.max(0, s.reloadTimer - dt);
        if (s.reloadTimer === 0) {
          if (s.ammo < 0) continue;
          const take = Math.min(s.def.magSize - s.ammo, s.reserve < 0 ? s.def.magSize : s.reserve);
          s.ammo += take;
          if (s.reserve >= 0) s.reserve -= take;
          this.audio.playReloadDone();
        }
      }
    }
    const st = this.currentState;
    const def = st.def;
    if (def.spool) {
      if (triggerDown) this.spool = Math.min(1, this.spool + dt * 2.2);
      else this.spool = Math.max(0, this.spool - dt * 1.8);
    } else {
      this.spool = 0;
    }

    // ---- Muzzle flash + light decay
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      // Normalise against this weapon's own flash duration so short flashes stay punchy.
      const t = clamp((this.muzzleTimer / this.muzzleFlashDur) * 1.5, 0, 1);
      (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.96 * t;
      this.muzzleLight.visible = true;
      this.muzzleLight.intensity = (this.current === 'cannon' ? 6 : this.current === 'shotgun' || this.current === 'rail' ? 4 : 2.5) * t;
      if (this.muzzleTimer <= 0) {
        this.muzzleMesh.visible = false;
        this.muzzleLight.intensity = 0;
        this.muzzleLight.visible = false;
      }
    }

    // ---- Recoil spring
    this.recoilVel -= this.recoil * 45 * dt;
    this.recoilVel *= Math.exp(-10 * dt);
    this.recoil += this.recoilVel * dt;
    this.recoil = clamp(this.recoil, -0.05, 0.4);

    // ---- Blend weights
    const movingTarget = moving ? 1 : 0;
    // Calm, deliberate weapon bob: sprint carry sways less because the gun is tucked.
    this.swayTime += dt * (moving ? (sprinting ? 9.6 : 7.0) : 2.2) * (moving ? 1 : 0.8 + movingTarget * 0.2);
    this.switchKick = Math.max(0, this.switchKick - dt * 5);
    this.boltBack *= Math.exp(-15 * dt);
    if (this.boltBack < 0.002) this.boltBack = 0;
    const sprintTarget = sprintTargetOf(sprinting, moving);
    // Exponential smoothing keeps lower/raise timing identical at any frame rate.
    // Trigger held -> raise faster so shooting resumes promptly after a sprint cancel.
    const sprintRate = sprintTarget > this.sprintBlend ? 7.5 : (triggerDown ? 10.5 : 8.5);
    this.sprintBlend += (sprintTarget - this.sprintBlend) * (1 - Math.exp(-sprintRate * dt));
    if (this.sprintBlend < 0.001) this.sprintBlend = 0;
    else if (this.sprintBlend > 0.999) this.sprintBlend = 1;
    const reloading = st.reloadTimer > 0 && def.reloadTime > 0;
    this.reloadBlend += ((reloading ? 1 : 0) - this.reloadBlend) * (1 - Math.exp(-12 * dt));
    const rp = reloading ? clamp(1 - st.reloadTimer / def.reloadTime, 0, 1) : 0;

    // ---- Pose: bob, recoil, sprint carry, reload tilt
    const t = this.swayTime;
    const amp = moving ? (sprinting ? 0.72 : 0.56) : 0.26;
    const bobX = Math.cos(t * 0.5) * 0.0055 * amp;
    const bobY = Math.abs(Math.sin(t)) * 0.0075 * amp;
    const s = this.sprintBlend;
    const r = this.reloadBlend;
    const rec = this.recoil;

    this.group.position.set(
      0.365 + bobX - s * 0.08 - r * 0.035 + this.switchKick * 0.02,
      -0.27 + bobY - this.switchKick * 0.16 - s * 0.105 - r * 0.075,
      -0.46 + rec * 0.12 - r * 0.02 + s * 0.035,
    );
    this.group.rotation.set(
      rec * 1.05 - s * 0.52 + r * 0.3 + Math.cos(t) * 0.0045 * amp,
      rec * -0.06 + s * 0.3 - r * 0.3,
      Math.cos(t * 0.5) * 0.01 * amp + s * 0.22 + r * 0.52,
    );

    // ---- Mechanical sub-animations
    const rig = this.rig;
    if (rig.bolt) rig.bolt.position.z = rig.baseBoltZ + this.boltBack * 0.06;
    if (rig.mag) {
      const drop = rp > 0.12 && rp < 0.72 ? Math.sin(((rp - 0.12) / 0.6) * Math.PI) : 0;
      rig.mag.position.y = rig.baseMagY - drop * 0.17;
      rig.mag.rotation.x = rig.baseMagRotX + drop * 0.55;
    }
    if (rig.barrel && rig.shells) {
      const open = reloading ? Math.sin(rp * Math.PI) : 0;
      rig.barrel.rotation.x = -open * 0.55;
      rig.barrel.position.y = 0.012 - open * 0.012;
      const shellCount = reloading ? (rp < 0.62 ? 0 : rp < 0.82 ? 1 : 2) : Math.max(0, st.ammo);
      rig.shells.visible = shellCount > 0;
      rig.shells.children.forEach((c, i) => { c.visible = i < shellCount * 2; });
    }
    if (rig.spinner) {
      rig.spinner.rotation.z -= dt * (2.5 + this.spool * 34 + (triggerDown ? 6 : 0));
    }
    if (rig.drum) {
      const target = -this.drumIndex * (Math.PI / 2);
      this.drumAngle += (target - this.drumAngle) * Math.min(1, dt * 9);
      rig.drum.rotation.z = this.drumAngle;
    }

    // ---- Emissive pulse (accent + plasma spool, dims while reloading)
    const boost = def.spool ? 0.55 + this.spool * 1.35 : 1;
    const dim = 1 - r * 0.45;
    const breathe = 0.84 + 0.16 * Math.sin(t * 1.25);
    for (const m of rig.glowMats) {
      const base = (m.userData.baseEmissive as number | undefined) ?? 1.5;
      m.emissiveIntensity = base * boost * dim * breathe + this.boltBack * 0.6;
    }
    this.keyLight.intensity = 1.45 + this.boltBack * 0.6;
  }

  reset(): void {
    this.unlocked.rifle = true;
    for (const id of WEAPON_ORDER) if (id !== 'rifle') this.unlocked[id] = false;
    for (const id of WEAPON_ORDER) {
      const s = this.states[id];
      s.ammo = id === 'rifle' ? -1 : 0;
      s.reserve = id === 'rifle' ? -1 : WEAPONS[id].reserveMax;
      s.cooldown = 0;
      s.reloadTimer = 0;
    }
    this.current = 'rifle';
    this.rig = this.buildModel('rifle');
    this.recoil = 0;
    this.recoilVel = 0;
    this.spool = 0;
    this.boltBack = 0;
    this.sprintBlend = 0;
    this.semiBuffered = false;
    this.reloadBlend = 0;
    this.switchKick = 0;
    this.drumIndex = 0;
    this.drumAngle = 0;
    this.muzzleTimer = 0;
    this.muzzleMesh.visible = false;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.visible = false;
  }

  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleMesh.getWorldPosition(out);
  }
}
