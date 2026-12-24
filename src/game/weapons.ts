import * as THREE from 'three';
import { clamp, WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './types.ts';
import type { AudioManager } from './audio.ts';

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

export class WeaponSystem {
  readonly states: Record<WeaponId, WeaponState>;
  readonly unlocked: Record<WeaponId, boolean> = {
    rifle: true, shotgun: false, plasma: false, rail: false, cannon: false,
  };
  current: WeaponId = 'rifle';

  private group: THREE.Group;
  private muzzleLight: THREE.PointLight;
  private muzzleMesh: THREE.Mesh;
  private muzzleTimer = 0;
  private recoil = 0;
  private recoilVel = 0;
  private swayTime = 0;
  private switchKick = 0;
  private spool = 0;
  private audio: AudioManager;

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
    this.group.position.set(0.22, -0.22, -0.45);
    camera.add(this.group);
    scene.add(camera); // camera must be in scene for its children to render

    const flashGeo = new THREE.PlaneGeometry(0.18, 0.18);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.muzzleMesh = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleMesh.position.set(0, -0.02, -0.72);
    this.muzzleMesh.visible = false;
    this.muzzleMesh.castShadow = false;
    this.muzzleMesh.receiveShadow = false;
    this.group.add(this.muzzleMesh);

    this.muzzleLight = new THREE.PointLight(0xffcc66, 0, 8);
    this.muzzleLight.position.set(0, 0, -0.7);
    this.group.add(this.muzzleLight);

    this.buildModel('rifle');
  }

  get currentState(): WeaponState {
    return this.states[this.current];
  }

  get isReloading(): boolean {
    return this.currentState.reloadTimer > 0;
  }

  private clearModel(): void {
    const keep = new Set<THREE.Object3D>([this.muzzleMesh, this.muzzleLight]);
    const toRemove = this.group.children.filter((c) => !keep.has(c));
    for (const c of toRemove) {
      this.group.remove(c);
      c.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    }
  }

  private buildModel(id: WeaponId): void {
    this.clearModel();
    const matDark = new THREE.MeshBasicMaterial({ color: 0x3a3530 });
    const matMetal = new THREE.MeshBasicMaterial({ color: 0x7a7a7a });
    const matWood = new THREE.MeshBasicMaterial({ color: 0x7a4f2e });
    const matAccent = new THREE.MeshBasicMaterial({ color: 0x2f2a26 });
    const matGlow = new THREE.MeshBasicMaterial({ color: WEAPONS[id].color });

    const addBox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = false;
      m.receiveShadow = false;
      this.group.add(m);
      return m;
    };
    const addCyl = (rt: number, rb: number, h: number, seg: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      m.castShadow = false;
      m.receiveShadow = false;
      this.group.add(m);
      return m;
    };

    let muzzleZ = -0.92;
    let muzzleY = -0.01;
    let flashScale = 1;

    if (id === 'rifle') {
      addBox(0.12, 0.14, 0.55, matDark, 0, -0.05, -0.2);
      addCyl(0.028, 0.035, 0.55, 10, matMetal, 0, -0.01, -0.62, Math.PI / 2);
      addBox(0.11, 0.16, 0.28, matWood, 0, -0.08, 0.12);
      addBox(0.07, 0.22, 0.12, matAccent, 0, -0.2, -0.12, 0.18);
      addBox(0.07, 0.18, 0.1, matWood, 0, -0.2, 0.02, -0.25);
      addBox(0.02, 0.05, 0.06, matGlow, 0, 0.05, -0.25);
      muzzleZ = -0.92;
    } else if (id === 'shotgun') {
      addCyl(0.036, 0.042, 0.72, 10, matMetal, -0.04, -0.02, -0.58, Math.PI / 2);
      addCyl(0.036, 0.042, 0.72, 10, matMetal, 0.04, -0.02, -0.58, Math.PI / 2);
      addBox(0.17, 0.14, 0.32, matDark, 0, -0.06, -0.15);
      addBox(0.14, 0.17, 0.38, matWood, 0, -0.1, 0.18);
      addBox(0.08, 0.16, 0.1, matWood, 0, -0.2, -0.02, -0.2);
      addBox(0.2, 0.05, 0.05, matGlow, 0, -0.02, -0.45);
      muzzleZ = -1.0;
      flashScale = 1.7;
    } else if (id === 'plasma') {
      addBox(0.16, 0.14, 0.44, matDark, 0, -0.05, -0.16);
      for (const side of [-1, 1]) {
        addCyl(0.03, 0.03, 0.62, 8, matMetal, side * 0.055, -0.02, -0.58, Math.PI / 2);
        addBox(0.04, 0.06, 0.12, matGlow, side * 0.075, -0.02, -0.34);
      }
      addBox(0.12, 0.2, 0.18, matAccent, 0, -0.2, -0.1);
      addBox(0.1, 0.16, 0.22, matAccent, 0, -0.09, 0.16);
      muzzleZ = -0.94;
      flashScale = 1.2;
    } else if (id === 'rail') {
      addBox(0.11, 0.13, 0.6, matDark, 0, -0.04, -0.26);
      addBox(0.05, 0.05, 0.72, matGlow, 0, 0.02, -0.66);
      addBox(0.14, 0.1, 0.28, matMetal, 0, 0.08, -0.22);
      addBox(0.1, 0.18, 0.3, matWood, 0, -0.09, 0.14);
      addBox(0.07, 0.18, 0.1, matAccent, 0, -0.2, -0.02, -0.2);
      muzzleZ = -1.06;
      flashScale = 1.4;
    } else {
      addCyl(0.095, 0.11, 0.64, 12, matDark, 0, -0.03, -0.48, Math.PI / 2);
      addCyl(0.08, 0.09, 0.18, 12, matMetal, 0, -0.03, -0.84, Math.PI / 2);
      addBox(0.19, 0.19, 0.36, matAccent, 0, -0.08, -0.1);
      addBox(0.12, 0.16, 0.22, matWood, 0, -0.12, 0.16);
      addBox(0.08, 0.2, 0.1, matWood, 0, -0.24, -0.02, -0.25);
      addBox(0.09, 0.05, 0.1, matGlow, 0, 0.08, -0.18);
      muzzleZ = -1.0;
      flashScale = 2.2;
    }

    this.muzzleMesh.position.set(0, muzzleY, muzzleZ);
    this.muzzleMesh.scale.setScalar(flashScale);
    this.muzzleMesh.userData.baseScale = flashScale;
    this.muzzleLight.position.set(0, muzzleY, muzzleZ + 0.08);
    this.muzzleLight.color.setHex(WEAPONS[id].color);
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
    this.buildModel(id);
    this.switchKick = 1;
    this.spool = 0;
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
    const wantsFire = def.automatic ? triggerDown : triggerJustPressed;
    if (!wantsFire) return idle;
    if (state.reloadTimer > 0) return idle;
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
    this.muzzleTimer = def.muzzleFlashMs / 1000;
    const baseScale = (this.muzzleMesh.userData.baseScale as number | undefined) ?? 1;
    this.muzzleMesh.visible = true;
    (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    this.muzzleMesh.rotation.z = Math.random() * Math.PI;
    this.muzzleMesh.scale.setScalar(baseScale * (alt ? 1.25 : 1) * (0.85 + Math.random() * 0.35));
    this.muzzleLight.color.setHex(def.color);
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
    if (this.currentState.def.spool) {
      if (triggerDown) this.spool = Math.min(1, this.spool + dt * 2.2);
      else this.spool = Math.max(0, this.spool - dt * 1.8);
    } else {
      this.spool = 0;
    }

    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      const t = clamp(this.muzzleTimer / 0.1, 0, 1);
      (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * t;
      this.muzzleLight.intensity = (this.current === 'cannon' ? 6 : this.current === 'shotgun' || this.current === 'rail' ? 4 : 2.5) * t;
      if (this.muzzleTimer <= 0) {
        this.muzzleMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    this.recoilVel -= this.recoil * 45 * dt;
    this.recoilVel *= Math.exp(-10 * dt);
    this.recoil += this.recoilVel * dt;
    this.recoil = clamp(this.recoil, -0.05, 0.4);

    const speed = moving ? (sprinting ? 10 : 6) : 2;
    const amp = moving ? (sprinting ? 0.012 : 0.008) : 0.003;
    this.swayTime += dt * speed;
    this.switchKick = Math.max(0, this.switchKick - dt * 5);

    this.group.position.set(
      0.22 + Math.cos(this.swayTime * 0.5) * amp,
      -0.22 - this.switchKick * 0.06 + Math.sin(this.swayTime) * amp * 0.8,
      -0.45 + this.recoil * 0.35,
    );
    this.group.rotation.set(
      -this.recoil * 1.4 + Math.sin(this.swayTime) * amp * 0.2,
      -this.recoil * 0.15,
      Math.cos(this.swayTime * 0.5) * amp * 0.4,
    );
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
    this.buildModel('rifle');
    this.recoil = 0;
    this.recoilVel = 0;
    this.spool = 0;
    this.muzzleTimer = 0;
    this.muzzleMesh.visible = false;
    this.muzzleLight.intensity = 0;
  }

  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleMesh.getWorldPosition(out);
  }
}
