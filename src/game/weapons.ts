import * as THREE from 'three';
import { clamp, WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './types.ts';
import type { AudioManager } from './audio.ts';

export interface WeaponState {
  def: WeaponDef;
  ammo: number; // -1 for infinite
  cooldown: number;
}

export class WeaponSystem {
  readonly states: Record<WeaponId, WeaponState>;
  readonly unlocked: Record<WeaponId, boolean> = { rifle: true, shotgun: false, cannon: false };
  current: WeaponId = 'rifle';

  // Viewmodel / effects
  private group: THREE.Group;
  private muzzleLight: THREE.PointLight;
  private muzzleMesh: THREE.Mesh;
  private muzzleTimer = 0;
  private recoil = 0;
  private recoilVel = 0;
  private swayTime = 0;
  private switchKick = 0;

  // Shared raycaster for hitscan (reserved for future use)
  readonly raycaster = new THREE.Raycaster();
  private audio: AudioManager;

  constructor(camera: THREE.Camera, scene: THREE.Scene, audio: AudioManager) {
    this.audio = audio;
    this.states = {
      rifle: { def: WEAPONS.rifle, ammo: -1, cooldown: 0 },
      shotgun: { def: WEAPONS.shotgun, ammo: 24, cooldown: 0 },
      cannon: { def: WEAPONS.cannon, ammo: 6, cooldown: 0 },
    };

    this.group = new THREE.Group();
    this.group.position.set(0.22, -0.22, -0.45);
    camera.add(this.group);
    scene.add(camera); // camera must be in scene for its children to render

    // Muzzle flash (unlit, no shadows)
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
    // Use unlit materials for the viewmodel: small, always near camera, no shadows.
    const matDark = new THREE.MeshBasicMaterial({ color: 0x3a3530 });
    const matMetal = new THREE.MeshBasicMaterial({ color: 0x7a7a7a });
    const matWood = new THREE.MeshBasicMaterial({ color: 0x7a4f2e });
    const matAccent = new THREE.MeshBasicMaterial({ color: 0x2f2a26 });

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

    if (id === 'rifle') {
      // body
      addBox(0.12, 0.14, 0.55, matDark, 0, -0.05, -0.2);
      // barrel
      addCyl(0.028, 0.035, 0.55, 10, matMetal, 0, -0.01, -0.62, Math.PI / 2);
      // stock
      addBox(0.11, 0.16, 0.28, matWood, 0, -0.08, 0.12);
      // magazine
      addBox(0.07, 0.22, 0.12, matAccent, 0, -0.2, -0.12, 0.18, 0, 0);
      // grip
      addBox(0.07, 0.18, 0.1, matWood, 0, -0.2, 0.02, -0.25, 0, 0);
      // sight
      addBox(0.02, 0.05, 0.06, matAccent, 0, 0.05, -0.25);
      this.muzzleMesh.position.set(0, -0.01, -0.92);
      this.muzzleLight.position.set(0, -0.01, -0.85);
    } else if (id === 'shotgun') {
      // barrels
      addCyl(0.032, 0.038, 0.7, 10, matMetal, -0.035, -0.02, -0.58, Math.PI / 2);
      addCyl(0.032, 0.038, 0.7, 10, matMetal, 0.035, -0.02, -0.58, Math.PI / 2);
      // body
      addBox(0.16, 0.13, 0.32, matDark, 0, -0.06, -0.15);
      // stock
      addBox(0.14, 0.17, 0.38, matWood, 0, -0.1, 0.18);
      // grip
      addBox(0.08, 0.16, 0.1, matWood, 0, -0.2, -0.02, -0.2, 0, 0);
      // band
      addBox(0.19, 0.05, 0.05, matAccent, 0, -0.02, -0.45);
      this.muzzleMesh.position.set(0, -0.02, -0.98);
      this.muzzleMesh.scale.set(1.6, 1.6, 1.6);
      this.muzzleLight.position.set(0, -0.02, -0.9);
    } else {
      // cannon / launcher
      addCyl(0.09, 0.11, 0.62, 12, matDark, 0, -0.03, -0.48, Math.PI / 2);
      addCyl(0.075, 0.085, 0.18, 12, matMetal, 0, -0.03, -0.82, Math.PI / 2);
      // body
      addBox(0.18, 0.18, 0.35, matAccent, 0, -0.08, -0.1);
      // stock
      addBox(0.12, 0.16, 0.22, matWood, 0, -0.12, 0.16);
      // grip
      addBox(0.08, 0.2, 0.1, matWood, 0, -0.24, -0.02, -0.25, 0, 0);
      // sight block
      addBox(0.08, 0.06, 0.1, matMetal, 0, 0.08, -0.18);
      this.muzzleMesh.position.set(0, -0.03, -0.98);
      this.muzzleMesh.scale.set(2.2, 2.2, 2.2);
      this.muzzleLight.position.set(0, -0.03, -0.9);
    }
  }

  /** Campaign weapon unlock. Calling again on an unlocked weapon tops up ammo. */
  unlock(id: WeaponId): boolean {
    if (this.unlocked[id]) return false;
    this.unlocked[id] = true;
    const state = this.states[id];
    if (state.ammo === 0) state.ammo = Math.min(state.def.ammo, id === 'cannon' ? 4 : 12);
    return true;
  }

  switchTo(id: WeaponId): boolean {
    if (!this.unlocked[id] || id === this.current) return false;
    this.current = id;
    this.buildModel(id);
    this.switchKick = 1;
    return true;
  }

  tryFire(triggerDown: boolean, triggerJustPressed: boolean): { fired: boolean; state: WeaponState; justClickedEmpty: boolean } {
    const state = this.currentState;
    const wantsFire = state.def.automatic ? triggerDown : triggerJustPressed;
    if (!wantsFire) return { fired: false, state, justClickedEmpty: false };
    if (state.cooldown > 0) return { fired: false, state, justClickedEmpty: false };
    if (state.ammo === 0) {
      // allow dry click feedback occasionally
      state.cooldown = 0.2;
      return { fired: false, state, justClickedEmpty: true };
    }

    state.cooldown = 1 / state.def.fireRate;
    if (state.ammo > 0) state.ammo -= 1;
    this.recoilVel += this.defRecoil(state.def);
    this.muzzleTimer = state.def.muzzleFlashMs / 1000;
    this.muzzleMesh.visible = true;
    (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    this.muzzleMesh.rotation.z = Math.random() * Math.PI;
    const s = this.current === 'cannon' ? 2.2 : this.current === 'shotgun' ? 1.6 : 1;
    this.muzzleMesh.scale.setScalar(s * (0.85 + Math.random() * 0.35));
    this.muzzleLight.color.setHex(state.def.color);
    this.muzzleLight.intensity = this.current === 'cannon' ? 6 : this.current === 'shotgun' ? 4 : 2.5;

    this.audio.playShot(this.current);
    return { fired: true, state, justClickedEmpty: false };
  }

  private defRecoil(def: WeaponDef): number {
    if (def.id === 'shotgun') return 0.22;
    if (def.id === 'cannon') return 0.28;
    return 0.07;
  }

  addAmmo(id: WeaponId, amount: number): void {
    const s = this.states[id];
    if (!this.unlocked[id] || s.ammo < 0) return;
    s.ammo = Math.min(s.def.ammo, s.ammo + amount);
  }

  update(dt: number, moving: boolean, sprinting: boolean): void {
    for (const k of WEAPON_ORDER) {
      this.states[k].cooldown = Math.max(0, this.states[k].cooldown - dt);
    }

    // Muzzle flash decay
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      const t = clamp(this.muzzleTimer / 0.1, 0, 1);
      (this.muzzleMesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * t;
      this.muzzleLight.intensity = (this.current === 'cannon' ? 6 : this.current === 'shotgun' ? 4 : 2.5) * t;
      if (this.muzzleTimer <= 0) {
        this.muzzleMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    // Recoil spring
    this.recoilVel -= this.recoil * 45 * dt;
    this.recoilVel *= Math.exp(-10 * dt);
    this.recoil += this.recoilVel * dt;
    this.recoil = clamp(this.recoil, -0.05, 0.4);

    // Sway
    const speed = moving ? (sprinting ? 10 : 6) : 2;
    const amp = moving ? (sprinting ? 0.012 : 0.008) : 0.003;
    this.swayTime += dt * speed;
    this.switchKick = Math.max(0, this.switchKick - dt * 5);

    const baseX = 0.22;
    const baseY = -0.22 - this.switchKick * 0.06;
    const baseZ = -0.45;
    this.group.position.set(
      baseX + Math.cos(this.swayTime * 0.5) * amp,
      baseY + Math.sin(this.swayTime) * amp * 0.8,
      baseZ + this.recoil * 0.35,
    );
    this.group.rotation.set(
      -this.recoil * 1.4 + Math.sin(this.swayTime) * amp * 0.2,
      -this.recoil * 0.15,
      Math.cos(this.swayTime * 0.5) * amp * 0.4,
    );
  }

  reset(): void {
    this.unlocked.rifle = true;
    this.unlocked.shotgun = false;
    this.unlocked.cannon = false;
    this.states.rifle.ammo = -1;
    this.states.rifle.cooldown = 0;
    this.states.shotgun.ammo = 0;
    this.states.shotgun.cooldown = 0;
    this.states.cannon.ammo = 0;
    this.states.cannon.cooldown = 0;
    this.current = 'rifle';
    this.buildModel('rifle');
    this.recoil = 0;
    this.recoilVel = 0;
    this.muzzleTimer = 0;
    this.muzzleMesh.visible = false;
    this.muzzleLight.intensity = 0;
  }

  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzleMesh.getWorldPosition(out);
  }
}
