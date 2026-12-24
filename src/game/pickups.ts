import * as THREE from 'three';
import { ARENA_HALF, clamp, randRange } from './types.ts';
import type { World } from './world.ts';

export type PickupKind = 'health' | 'shotgun' | 'cannon' | 'plasma' | 'rail' | 'rocket' | 'ammo' | 'overcharge' | 'sunforged';

interface Pickup {
  active: boolean;
  kind: PickupKind;
  mesh: THREE.Group;
  baseY: number;
  phase: number;
  radius: number;
  value: number;
}

export interface PickupCollect {
  kind: PickupKind;
  label: string;
}

export class PickupManager {
  readonly pickups: Pickup[] = [];
  private spawnTimer = 6;
  private scene: THREE.Scene;
  private _world: World;

  constructor(scene: THREE.Scene, world: World) {
    this.scene = scene;
    this._world = world;
    void this._world;
  }

  reset(): void {
    for (const p of this.pickups) {
      p.active = false;
      p.mesh.visible = false;
    }
    this.spawnTimer = 4;
  }

  update(dt: number, playerPos: THREE.Vector3, onCollect: (c: PickupCollect) => void): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnRandom();
      this.spawnTimer = randRange(8, 14);
    }

    const time = performance.now() * 0.001;
    for (const p of this.pickups) {
      if (!p.active) continue;
      p.mesh.rotation.y += dt * 1.6;
      p.mesh.position.y = p.baseY + Math.sin(time * 2.2 + p.phase) * 0.12;

      const dx = p.mesh.position.x - playerPos.x;
      const dz = p.mesh.position.z - playerPos.z;
      const dy = p.mesh.position.y - 0.9;
      if (dx * dx + dz * dz + dy * dy < (p.radius + 0.9) * (p.radius + 0.9)) {
        p.active = false;
        p.mesh.visible = false;
        onCollect({ kind: p.kind, label: this.labelFor(p.kind) });
      }
    }
  }

  private labelFor(kind: PickupKind): string {
    if (kind === 'health') return '+25 HEALTH';
    if (kind === 'shotgun') return '+8 SHELLS';
    if (kind === 'cannon' || kind === 'rocket') return '+3 ROCKETS';
    if (kind === 'plasma') return '+80 PLASMA CELLS';
    if (kind === 'rail') return '+6 RAIL SLUGS';
    if (kind === 'ammo') return 'AMMO CACHE · ALL WEAPONS';
    if (kind === 'overcharge') return 'TEMP OVERCHARGE · DAMAGE +40%';
    return 'EXCLUSIVE: SUNFORGED CORE';
  }

  spawnRandom(): void {
    const roll = Math.random();
    const kind: PickupKind = roll < 0.38 ? 'health'
      : roll < 0.6 ? 'ammo'
      : roll < 0.78 ? 'shotgun'
      : roll < 0.9 ? 'plasma'
      : 'overcharge';
    this.spawn(kind);
  }

  spawn(kind: PickupKind, x?: number, z?: number): void {
    let p = this.pickups.find((pp) => !pp.active);
    if (!p) {
      p = this.createPickup(kind);
      this.pickups.push(p);
    } else {
      this.restylePickup(p, kind);
    }
    p.active = true;
    p.kind = kind;
    p.value = kind === 'health' ? 25 : kind === 'shotgun' ? 8
      : kind === 'cannon' || kind === 'rocket' ? 3
      : kind === 'rail' ? 6 : kind === 'plasma' ? 80 : 1;
    p.phase = Math.random() * Math.PI * 2;

    // Find a spot not too close to center
    let px = x ?? 0;
    let pz = z ?? 0;
    if (x === undefined || z === undefined) {
      for (let i = 0; i < 20; i++) {
        px = randRange(-ARENA_HALF + 8, ARENA_HALF - 8);
        pz = randRange(-ARENA_HALF + 8, ARENA_HALF - 8);
        if (Math.hypot(px, pz) > 8) break;
      }
    }
    p.mesh.position.set(px, p.baseY, pz);
    p.mesh.visible = true;
  }

  private createPickup(kind: PickupKind): Pickup {
    const group = new THREE.Group();
    const p: Pickup = { active: false, kind, mesh: group, baseY: 0.8, phase: 0, radius: 0.8, value: 0 };
    this.scene.add(group);
    this.restylePickup(p, kind);
    group.visible = false;
    return p;
  }

  private restylePickup(p: Pickup, kind: PickupKind): void {
    p.radius = 0.8;
    p.baseY = 0.85;
    // clear children
    while (p.mesh.children.length > 0) {
      const c = p.mesh.children[0];
      p.mesh.remove(c);
      c.traverse((obj) => {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((mm) => mm.dispose());
        else mat?.dispose();
      });
    }

    const ringGeo = new THREE.TorusGeometry(0.45, 0.06, 8, 24);
    if (kind === 'health') {
      const mat = new THREE.MeshBasicMaterial({ color: 0x7fe06a });
      const crossA = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.18), mat);
      const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.55, 0.18), mat);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xb8ff9a }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(crossA, crossB, ring);
      p.baseY = 0.85;
    } else if (kind === 'shotgun') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffcc66 });
      for (let i = -1; i <= 1; i++) {
        const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.42, 8), mat);
        shell.position.x = i * 0.18;
        shell.position.y = 0.05;
        p.mesh.add(shell);
      }
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffdd99 }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(ring);
      p.baseY = 0.85;
    } else if (kind === 'ammo') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd26a });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.42, 0.42), mat);
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.1, 0.46), new THREE.MeshBasicMaterial({ color: 0x7a4c12 }));
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffe8a0 }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(box, band, ring);
      p.baseY = 0.85;
    } else if (kind === 'overcharge') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff7a2a });
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.38, 0), mat);
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.58, 0.07, 8, 22),
        new THREE.MeshBasicMaterial({ color: 0xffd070 }),
      );
      halo.rotation.x = Math.PI / 3;
      p.mesh.add(core, halo);
      p.baseY = 1.1;
      p.radius = 1.0;
    } else if (kind === 'plasma') {
      const mat = new THREE.MeshBasicMaterial({ color: 0x5ce6ff });
      const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.55, 8), mat);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x9ef2ff }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(cell, ring);
      p.baseY = 0.9;
    } else if (kind === 'rail') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xd49aff });
      const slug = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.65, 8), mat);
      slug.rotation.z = -Math.PI / 2;
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xf0d6ff }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(slug, ring);
      p.baseY = 0.9;
    } else if (kind === 'sunforged') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd96a });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), mat);
      core.position.y = 0.1;
      p.mesh.add(core);
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.08, 8, 28),
        new THREE.MeshBasicMaterial({ color: 0xffa32a }),
      );
      halo.rotation.x = Math.PI / 2;
      p.mesh.add(halo);
      p.baseY = 1.15;
      p.radius = 1.2;
    } else {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff8a4a });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.55, 10), mat);
      body.rotation.z = Math.PI / 2;
      p.mesh.add(body);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.2, 10), new THREE.MeshBasicMaterial({ color: 0xddd0b0 }));
      nose.rotation.z = -Math.PI / 2;
      nose.position.x = 0.37;
      p.mesh.add(nose);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffb07a }));
      ring.rotation.x = Math.PI / 2;
      p.mesh.add(ring);
      p.baseY = 0.9;
    }

    // Pickups are small glowing props; no shadows keeps them cheap.
    p.mesh.traverse((obj) => {
      const m = obj as THREE.Mesh;
      m.castShadow = false;
      m.receiveShadow = false;
    });
  }

  maybeDropFromEnemy(x: number, z: number): void {
    if (Math.random() > 0.28) return;
    const roll = Math.random();
    const kind: PickupKind = roll < 0.36 ? 'health'
      : roll < 0.58 ? 'ammo'
      : roll < 0.78 ? 'shotgun'
      : roll < 0.9 ? 'plasma'
      : 'overcharge';
    // Clamp to arena
    const cx = clamp(x, -ARENA_HALF + 3, ARENA_HALF - 3);
    const cz = clamp(z, -ARENA_HALF + 3, ARENA_HALF - 3);
    this.spawn(kind, cx, cz);
  }

  /** Spawn a drop from a destroyed crate or barrel. */
  spawnDrop(drop: 'health' | 'ammo' | 'overcharge' | 'explosive', x: number, z: number): void {
    if (drop === 'explosive') return; // handled as a chain detonation by Game
    const cx = clamp(x, -ARENA_HALF + 3, ARENA_HALF - 3);
    const cz = clamp(z, -ARENA_HALF + 3, ARENA_HALF - 3);
    this.spawn(drop, cx, cz);
  }
}
