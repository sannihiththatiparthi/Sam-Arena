import * as THREE from 'three';
import type { PlayerSnapshot } from './networking.ts';

interface Ghost {
  group: THREE.Group;
  body: THREE.Mesh;
  bar: THREE.Mesh;
}

/** Lightweight remote-player silhouettes driven by room snapshots. */
export class GhostManager {
  private readonly scene: THREE.Scene;
  private readonly ghosts = new Map<string, Ghost>();
  private readonly seen = new Set<string>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  update(players: PlayerSnapshot[], selfId: string): void {
    this.seen.clear();
    for (const p of players) {
      if (p.id === selfId) continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) continue;
      this.seen.add(p.id);
      let ghost = this.ghosts.get(p.id);
      if (!ghost) {
        ghost = this.create();
        this.ghosts.set(p.id, ghost);
      }
      ghost.group.position.set(p.x, Math.max(0, p.y - 1.7), p.z);
      ghost.group.rotation.y = Number.isFinite(p.yaw) ? p.yaw : 0;
      const hp = Math.max(0, Math.min(1, p.hp / 100));
      const mat = ghost.body.material as THREE.MeshBasicMaterial;
      mat.color.setHex(hp < 0.3 ? 0xff6a5a : hp < 0.6 ? 0xffc25a : 0x9fe08a);
      ghost.bar.scale.x = Math.max(0.05, hp);
      ghost.bar.position.x = -(1 - ghost.bar.scale.x) * 0.45;
      ghost.group.visible = true;
    }
    for (const [id, ghost] of this.ghosts) {
      if (!this.seen.has(id)) ghost.group.visible = false;
    }
  }

  reset(): void {
    for (const ghost of this.ghosts.values()) ghost.group.visible = false;
  }

  private create(): Ghost {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshBasicMaterial({ color: 0x9fe08a });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.9, 4, 8), bodyMat);
    body.position.y = 0.95;
    group.add(body);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.1, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x2a2a2a }),
    );
    visor.position.set(0, 1.45, 0.4);
    group.add(visor);

    const bar = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x7dd46c, side: THREE.DoubleSide }),
    );
    bar.position.set(0, 2.15, 0);
    group.add(bar);

    group.visible = false;
    this.scene.add(group);
    return { group, body, bar };
  }
}
