import * as THREE from 'three';
import type { PlayerSnapshot } from './networking.ts';
import { accentForHandle } from './squad.ts';

interface Ghost {
  group: THREE.Group;
  body: THREE.Mesh;
  accentBand: THREE.Mesh;
  bar: THREE.Mesh;
  downMarker: THREE.Mesh;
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
      const downed = Boolean(p.downed) || p.hp <= 0;
      ghost.group.position.set(p.x, Math.max(0, p.y - 1.7), p.z);
      ghost.group.rotation.y = Number.isFinite(p.yaw) ? p.yaw : 0;
      const accent = Number.isFinite(p.accent) ? p.accent : accentForHandle(p.handle);
      (ghost.accentBand.material as THREE.MeshBasicMaterial).color.setHex(accent);
      const bodyMat = ghost.body.material as THREE.MeshBasicMaterial;
      bodyMat.color.setHex(downed ? 0x6b3a3a : hpColor(p.hp));
      ghost.bar.scale.x = Math.max(0.05, Math.max(0, Math.min(1, p.hp / 100)));
      ghost.bar.position.x = -(1 - ghost.bar.scale.x) * 0.45;
      (ghost.bar.material as THREE.MeshBasicMaterial).color.setHex(downed ? 0xff4a3a : 0x7dd46c);
      ghost.downMarker.visible = downed;
      ghost.downMarker.rotation.z += 0.06;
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

    const accentBand = new THREE.Mesh(
      new THREE.BoxGeometry(0.94, 0.12, 0.94),
      new THREE.MeshBasicMaterial({ color: 0x4fd6ff }),
    );
    accentBand.position.y = 1.35;
    group.add(accentBand);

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

    const downMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.75, 16),
      new THREE.MeshBasicMaterial({ color: 0xff5a4a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );
    downMarker.rotation.x = -Math.PI / 2;
    downMarker.position.y = 0.08;
    downMarker.visible = false;
    group.add(downMarker);

    group.visible = false;
    this.scene.add(group);
    return { group, body, accentBand, bar, downMarker };
  }
}

function hpColor(hp: number): number {
  return hp < 0.3 ? 0xff6a5a : hp < 0.6 ? 0xffc25a : 0x9fe08a;
}
