import * as THREE from 'three';
import { ENEMY_DEFS, type EnemyDef, type EnemyKind, randRange } from './types.ts';
import type { World } from './world.ts';

export interface Enemy {
  active: boolean;
  kind: EnemyKind;
  def: EnemyDef;
  mesh: THREE.Group;
  body: THREE.Mesh;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  attackCooldown: number;
  attackTimer: number;
  hitFlash: number;
  dead: boolean;
  velocity: THREE.Vector3; // for knockback / separation
  // animation
  animPhase: number;
}

interface Projectile {
  active: boolean;
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  radius: number;
  damage: number;
  life: number;
  fromEnemy: boolean;
}

export interface DamageResult {
  hit: boolean;
  killed: boolean;
  score: number;
  point: THREE.Vector3;
}

export class EnemyManager {
  readonly enemies: Enemy[] = [];
  readonly projectiles: Projectile[] = [];
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly box = new THREE.Box3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly knockDir = new THREE.Vector3();
  private readonly spawnDir = new THREE.Vector3();
  private scene: THREE.Scene;
  private world: World;

  constructor(scene: THREE.Scene, world: World) {
    this.scene = scene;
    this.world = world;
  }

  reset(): void {
    for (const e of this.enemies) {
      e.active = false;
      e.mesh.visible = false;
    }
    for (const p of this.projectiles) {
      p.active = false;
      p.mesh.visible = false;
    }
  }

  spawn(kind: EnemyKind, x: number, z: number): Enemy {
    const def = ENEMY_DEFS[kind];
    let enemy = this.enemies.find((e) => !e.active);
    if (!enemy) {
      enemy = this.createEnemy(def);
      this.enemies.push(enemy);
    } else {
      this.rebuildEnemy(enemy, def);
    }
    enemy.active = true;
    enemy.dead = false;
    enemy.kind = kind;
    enemy.def = def;
    enemy.hp = def.hp;
    enemy.maxHp = def.hp;
    enemy.radius = def.radius;
    enemy.speed = def.speed * randRange(0.95, 1.05);
    enemy.attackCooldown = def.attackCooldown;
    enemy.attackTimer = randRange(0.2, 0.8);
    enemy.hitFlash = 0;
    enemy.velocity.set(0, 0, 0);
    enemy.animPhase = Math.random() * Math.PI * 2;
    enemy.mesh.position.set(x, 0, z);
    enemy.mesh.visible = true;
    enemy.mesh.rotation.y = Math.random() * Math.PI * 2;
    return enemy;
  }

  private createEnemy(def: EnemyDef): Enemy {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.75, metalness: 0.1, emissive: def.emissive, emissiveIntensity: 0.35 });
    let body: THREE.Mesh;

    if (def.kind === 'rusher') {
      // Leaning beast / imp-like
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 1.1), bodyMat);
      torso.position.y = 0.85;
      torso.castShadow = true;
      torso.receiveShadow = true;
      group.add(torso);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.55), bodyMat);
      head.position.set(0, 1.25, 0.35);
      head.castShadow = true;
      group.add(head);
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.45), new THREE.MeshStandardMaterial({ color: 0x8f3a2f, roughness: 0.8 }));
      jaw.position.set(0, 1.02, 0.55);
      group.add(jaw);
      const hornMat = new THREE.MeshStandardMaterial({ color: 0xf2d7a6, roughness: 0.6 });
      const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.35, 6), hornMat);
      hornL.position.set(-0.18, 1.55, 0.28);
      hornL.rotation.x = -0.4;
      group.add(hornL);
      const hornR = hornL.clone();
      hornR.position.x = 0.18;
      group.add(hornR);
      const legMat = new THREE.MeshStandardMaterial({ color: 0x5b2a24, roughness: 0.9 });
      for (const sx of [-0.25, 0.25]) {
        for (const sz of [-0.25, 0.25]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.7, 0.18), legMat);
          leg.position.set(sx, 0.35, sz);
          leg.castShadow = true;
          group.add(leg);
        }
      }
      body = torso;
    } else if (def.kind === 'spitter') {
      // Lanky ranged creature
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 1.1, 8), bodyMat);
      torso.position.y = 1.1;
      torso.castShadow = true;
      torso.receiveShadow = true;
      group.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 10), bodyMat);
      head.position.y = 1.85;
      head.castShadow = true;
      group.add(head);
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0xd8ff9a, emissive: 0x88cc44, emissiveIntensity: 1.2, roughness: 0.3 });
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), eyeMat);
      eye.position.set(0, 1.85, 0.32);
      group.add(eye);
      const sacMat = new THREE.MeshStandardMaterial({ color: 0x9fd06e, roughness: 0.5, emissive: 0x3a6a1a, emissiveIntensity: 0.5 });
      const sac = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), sacMat);
      sac.position.set(0, 1.05, 0.45);
      group.add(sac);
      const legMat = new THREE.MeshStandardMaterial({ color: 0x49663a, roughness: 0.9 });
      for (const sx of [-0.28, 0.28]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.9, 0.16), legMat);
        leg.position.set(sx, 0.45, 0);
        leg.castShadow = true;
        group.add(leg);
      }
      body = torso;
    } else {
      // Tank brute
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.2), bodyMat);
      torso.position.y = 1.25;
      torso.castShadow = true;
      torso.receiveShadow = true;
      group.add(torso);
      const shoulders = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 1.1), bodyMat);
      shoulders.position.y = 1.8;
      shoulders.castShadow = true;
      group.add(shoulders);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.7), new THREE.MeshStandardMaterial({ color: 0x7e8ea8, roughness: 0.7, metalness: 0.2 }));
      head.position.set(0, 2.25, 0.15);
      head.castShadow = true;
      group.add(head);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.1), new THREE.MeshStandardMaterial({ color: 0xffa060, emissive: 0xff6a2a, emissiveIntensity: 1.5 }));
      visor.position.set(0, 2.25, 0.52);
      group.add(visor);
      const legMat = new THREE.MeshStandardMaterial({ color: 0x4e5968, roughness: 0.9 });
      for (const sx of [-0.45, 0.45]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, 0.5), legMat);
        leg.position.set(sx, 0.45, 0);
        leg.castShadow = true;
        group.add(leg);
      }
      const armMat = new THREE.MeshStandardMaterial({ color: 0x5f6e83, roughness: 0.8 });
      for (const sx of [-1.05, 1.05]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.9, 0.45), armMat);
        arm.position.set(sx, 1.25, 0.2);
        arm.castShadow = true;
        group.add(arm);
      }
      body = torso;
    }

    this.scene.add(group);
    return {
      active: false,
      kind: def.kind,
      def,
      mesh: group,
      body,
      hp: def.hp,
      maxHp: def.hp,
      radius: def.radius,
      speed: def.speed,
      attackCooldown: def.attackCooldown,
      attackTimer: 0,
      hitFlash: 0,
      dead: true,
      velocity: new THREE.Vector3(),
      animPhase: 0,
    };
  }

  private rebuildEnemy(enemy: Enemy, def: EnemyDef): void {
    // If kind changed, rebuild mesh
    if (enemy.kind !== def.kind || enemy.mesh.children.length === 0) {
      this.scene.remove(enemy.mesh);
      enemy.mesh.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
      const fresh = this.createEnemy(def);
      // Copy fresh mesh into enemy
      enemy.mesh = fresh.mesh;
      enemy.body = fresh.body;
    } else {
      // reset material tint
      this.tintEnemy(enemy, 0xffffff, -1, -1);
    }
  }

  private tintEnemy(enemy: Enemy, color: number, emissive: number, emissiveIntensity: number): void {
    enemy.mesh.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (mat && mat.isMeshStandardMaterial) {
        if (mat.userData.baseColor === undefined) mat.userData.baseColor = mat.color.getHex();
        if (mat.userData.baseEmissive === undefined) mat.userData.baseEmissive = mat.emissive.getHex();
        if (mat.userData.baseEmissiveIntensity === undefined) mat.userData.baseEmissiveIntensity = mat.emissiveIntensity;
        if (color === 0xffffff) {
          mat.color.setHex(mat.userData.baseColor);
        } else {
          mat.color.setHex(color);
        }
        mat.emissive.setHex(emissive === -1 ? mat.userData.baseEmissive : emissive);
        mat.emissiveIntensity = emissiveIntensity < 0 ? mat.userData.baseEmissiveIntensity : emissiveIntensity;
      }
    });
  }

  countAlive(): number {
    let n = 0;
    for (const e of this.enemies) if (e.active && !e.dead) n++;
    return n;
  }

  getAlive(): Enemy[] {
    return this.enemies.filter((e) => e.active && !e.dead);
  }

  update(dt: number, playerPos: THREE.Vector3, onEnemyAttack: (damage: number, sourceX?: number, sourceZ?: number) => void): void {
    const alive = this.getAlive();

    // Separation
    for (let i = 0; i < alive.length; i++) {
      const a = alive[i];
      for (let j = i + 1; j < alive.length; j++) {
        const b = alive[j];
        const dx = a.mesh.position.x - b.mesh.position.x;
        const dz = a.mesh.position.z - b.mesh.position.z;
        const distSq = dx * dx + dz * dz;
        const minDist = a.radius + b.radius;
        if (distSq < minDist * minDist && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.mesh.position.x += nx * push;
          a.mesh.position.z += nz * push;
          b.mesh.position.x -= nx * push;
          b.mesh.position.z -= nz * push;
        }
      }
    }

    for (const e of alive) {
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.attackTimer = Math.max(0, e.attackTimer - dt);
      e.animPhase += dt * (e.kind === 'rusher' ? 10 : e.kind === 'spitter' ? 5 : 3.5);

      const toPlayer = this.tmpDir.set(
        playerPos.x - e.mesh.position.x,
        0,
        playerPos.z - e.mesh.position.z,
      );
      const dist = toPlayer.length();
      if (dist > 0.001) toPlayer.multiplyScalar(1 / dist);

      // Face player
      e.mesh.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);

      // Movement behavior per archetype
      let moveSpeed = e.speed;
      let shouldMove = true;
      if (e.kind === 'spitter') {
        // Keep some distance
        if (dist < 10) { shouldMove = false; moveSpeed = 0; }
        if (dist < 7) { moveSpeed = e.speed * 0.8; shouldMove = true; toPlayer.multiplyScalar(-1); }
      } else {
        if (dist < e.def.attackRange * 0.7) shouldMove = false;
      }

      // Apply knockback velocity decay
      e.velocity.x *= Math.exp(-8 * dt);
      e.velocity.z *= Math.exp(-8 * dt);

      if (shouldMove && dist > 0.5) {
        e.mesh.position.x += toPlayer.x * moveSpeed * dt;
        e.mesh.position.z += toPlayer.z * moveSpeed * dt;
      }

      e.mesh.position.x += e.velocity.x * dt;
      e.mesh.position.z += e.velocity.z * dt;

      // Collide with world
      const resolved = this.world.resolveCircle(e.mesh.position.x, e.mesh.position.z, e.radius);
      e.mesh.position.x = resolved.x;
      e.mesh.position.z = resolved.z;

      // Bob animation
      const bob = Math.sin(e.animPhase) * (e.kind === 'tank' ? 0.04 : 0.06);
      e.mesh.position.y = bob;
      if (e.kind === 'rusher') {
        e.mesh.rotation.z = Math.sin(e.animPhase) * 0.06;
      } else {
        e.mesh.rotation.z = 0;
      }

      // Attacks
      if (e.attackTimer <= 0) {
        if (e.kind === 'spitter') {
          if (dist < e.def.attackRange && dist > 2) {
            this.fireEnemyProjectile(e, playerPos);
            e.attackTimer = e.attackCooldown * randRange(0.85, 1.15);
          }
        } else {
          if (dist < e.def.attackRange + 0.4) {
            onEnemyAttack(e.def.touchDamage, e.mesh.position.x, e.mesh.position.z);
            e.attackTimer = e.attackCooldown;
            // small lunge feedback
            e.velocity.x -= toPlayer.x * 2;
            e.velocity.z -= toPlayer.z * 2;
          }
        }
      }

      // Hit flash tint
      if (e.hitFlash > 0) {
        this.tintEnemy(e, 0xffdddd, 0x552222, 0.8);
      } else {
        this.tintEnemy(e, 0xffffff, -1, -1);
      }
    }

    this.updateProjectiles(dt, playerPos, onEnemyAttack);
  }

  private fireEnemyProjectile(enemy: Enemy, playerPos: THREE.Vector3): void {
    const def = enemy.def;
    const p = this.getProjectile();
    const origin = this.tmpVec.set(enemy.mesh.position.x, 1.2, enemy.mesh.position.z);
    this.spawnDir.set(
      playerPos.x - origin.x,
      (playerPos.y - 0.2) - origin.y,
      playerPos.z - origin.z,
    ).normalize();
    p.active = true;
    p.fromEnemy = true;
    p.damage = def.projectileDamage ?? 8;
    p.life = 4;
    p.radius = 0.28;
    p.mesh.position.copy(origin);
    p.mesh.visible = true;
    p.velocity.copy(this.spawnDir).multiplyScalar(def.projectileSpeed ?? 14);
    (p.mesh.material as THREE.MeshStandardMaterial).color.setHex(0xa6ff6a);
    (p.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x66cc33);
    p.mesh.scale.setScalar(1);
  }

  private getProjectile(): Projectile {
    let p = this.projectiles.find((pr) => !pr.active);
    if (!p) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0xa6ff6a, emissive: 0x66cc33, emissiveIntensity: 1.2, roughness: 0.4 }),
      );
      mesh.castShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      p = { active: false, mesh, velocity: new THREE.Vector3(), radius: 0.2, damage: 8, life: 0, fromEnemy: true };
      this.projectiles.push(p);
    }
    return p;
  }

  private updateProjectiles(dt: number, playerPos: THREE.Vector3, onEnemyAttack: (damage: number, sourceX?: number, sourceZ?: number) => void): void {
    for (const p of this.projectiles) {
      // Player rockets are stepped by updatePlayerProjectiles(), which also
      // triggers their explosion callback. Never tick them twice.
      if (!p.active || !p.fromEnemy) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; p.mesh.visible = false; continue; }
      p.mesh.position.addScaledVector(p.velocity, dt);

      // Hit world bounds/colliders (simple: if inside a collider box or out of arena, kill)
      const px = p.mesh.position.x;
      const pz = p.mesh.position.z;
      if (Math.abs(px) > 30 || Math.abs(pz) > 30 || p.mesh.position.y < 0.1 || p.mesh.position.y > 10) {
        p.active = false; p.mesh.visible = false; continue;
      }
      let hitWall = false;
      for (const b of this.world.colliders) {
        if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ && p.mesh.position.y <= b.height) {
          hitWall = true; break;
        }
      }
      if (hitWall) { p.active = false; p.mesh.visible = false; continue; }

      // Hit player
      if (p.fromEnemy) {
        const dx = px - playerPos.x;
        const dy = p.mesh.position.y - (playerPos.y - 0.5);
        const dz = pz - playerPos.z;
        if (dx * dx + dy * dy + dz * dz < (p.radius + 0.5) * (p.radius + 0.5)) {
          p.active = false;
          p.mesh.visible = false;
          onEnemyAttack(p.damage, p.mesh.position.x, p.mesh.position.z);
        }
      }
    }
  }

  /** Hitscan: find closest enemy intersected by ray. */
  hitscan(origin: THREE.Vector3, direction: THREE.Vector3, maxDist: number): { enemy: Enemy; point: THREE.Vector3; distance: number } | null {
    let best: { enemy: Enemy; point: THREE.Vector3; distance: number } | null = null;
    // Reuse scratch objects to avoid per-shot/per-pellet allocations.
    this.rayOrigin.copy(origin);
    this.rayDir.copy(direction).normalize();
    this.ray.set(this.rayOrigin, this.rayDir);

    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      this.box.setFromObject(e.mesh);
      // Expand slightly for forgiving hits
      this.box.expandByScalar(0.08);
      if (this.ray.intersectBox(this.box, this.hitPoint)) {
        const d = this.hitPoint.distanceTo(this.rayOrigin);
        if (d <= maxDist && (!best || d < best.distance)) {
          best = { enemy: e, point: this.hitPoint.clone(), distance: d };
        }
      }
    }
    return best;
  }

  applyDamage(enemy: Enemy, amount: number, knockDir: THREE.Vector3, knockback: number): DamageResult {
    if (!enemy.active || enemy.dead) {
      return { hit: false, killed: false, score: 0, point: enemy.mesh.position.clone() };
    }
    enemy.hp -= amount;
    enemy.hitFlash = 0.08;
    enemy.velocity.addScaledVector(knockDir, knockback);
    const point = enemy.mesh.position.clone();
    point.y += enemy.def.height * 0.6;

    if (enemy.hp <= 0) {
      enemy.dead = true;
      enemy.active = false;
      enemy.mesh.visible = false;
      return { hit: true, killed: true, score: enemy.def.score, point };
    }
    return { hit: true, killed: false, score: 0, point };
  }

  applyExplosion(center: THREE.Vector3, radius: number, damage: number, knockback: number): { kills: number; score: number; hits: number } {
    let kills = 0;
    let score = 0;
    let hits = 0;
    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      const dx = e.mesh.position.x - center.x;
      const dz = e.mesh.position.z - center.z;
      const dy = (e.def.height * 0.5) - center.y;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < radius + e.radius) {
        const falloff = 1 - Math.max(0, dist - e.radius) / radius;
        const dmg = Math.max(10, damage * (0.4 + 0.6 * falloff));
        this.knockDir.set(dx, 0.2, dz);
        if (this.knockDir.lengthSq() < 0.0001) this.knockDir.set(Math.random() - 0.5, 0.2, Math.random() - 0.5);
        this.knockDir.normalize();
        const res = this.applyDamage(e, dmg, this.knockDir, knockback * (0.4 + 0.6 * falloff));
        if (res.hit) hits++;
        if (res.killed) { kills++; score += res.score; }
      }
    }
    return { kills, score, hits };
  }

  spawnProjectileFromPlayer(origin: THREE.Vector3, direction: THREE.Vector3, speed: number, damage: number): Projectile {
    const p = this.getProjectile();
    p.active = true;
    p.fromEnemy = false;
    p.damage = damage;
    p.life = 4;
    p.radius = 0.2;
    p.mesh.position.copy(origin);
    p.mesh.visible = true;
    p.velocity.copy(direction).normalize().multiplyScalar(speed);
    (p.mesh.material as THREE.MeshStandardMaterial).color.setHex(0xffc86a);
    (p.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0xff7a2a);
    p.mesh.scale.setScalar(0.9);
    return p;
  }

  updatePlayerProjectiles(dt: number, onExplode: (pos: THREE.Vector3, damage: number) => void): void {
    for (const p of this.projectiles) {
      if (!p.active || p.fromEnemy) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false; p.mesh.visible = false;
        onExplode(p.mesh.position.clone(), p.damage);
        continue;
      }
      p.mesh.position.addScaledVector(p.velocity, dt);

      const px = p.mesh.position.x;
      const pz = p.mesh.position.z;
      const py = p.mesh.position.y;

      // Ground hit
      if (py <= 0.2) {
        p.active = false; p.mesh.visible = false;
        onExplode(p.mesh.position.clone(), p.damage);
        continue;
      }
      // Bounds
      if (Math.abs(px) > 30 || Math.abs(pz) > 30) {
        p.active = false; p.mesh.visible = false;
        onExplode(p.mesh.position.clone(), p.damage);
        continue;
      }
      // Wall hit
      let hitWall = false;
      for (const b of this.world.colliders) {
        if (px >= b.minX - 0.1 && px <= b.maxX + 0.1 && pz >= b.minZ - 0.1 && pz <= b.maxZ + 0.1 && py <= b.height) {
          hitWall = true; break;
        }
      }
      if (hitWall) { p.active = false; p.mesh.visible = false; onExplode(p.mesh.position.clone(), p.damage); continue; }

      // Enemy hit
      for (const e of this.enemies) {
        if (!e.active || e.dead) continue;
        const dx = px - e.mesh.position.x;
        const dz = pz - e.mesh.position.z;
        const dy = py - e.def.height * 0.5;
        const r = e.radius + p.radius;
        if (dx * dx + dy * dy + dz * dz < r * r) {
          p.active = false;
          p.mesh.visible = false;
          onExplode(p.mesh.position.clone(), p.damage);
          break;
        }
      }
    }
  }

  forEachAlive(cb: (e: Enemy) => void): void {
    for (const e of this.enemies) if (e.active && !e.dead) cb(e);
  }
}
