import * as THREE from 'three';
import { ENEMY_DEFS, type EnemyDef, type EnemyKind } from './campaign.ts';
import { randRange } from './types.ts';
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
  velocity: THREE.Vector3;
  animPhase: number;
  phase: number;
  dashTimer: number;
  elite: boolean;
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
  kind: EnemyKind;
  position: THREE.Vector3;
  boss: boolean;
}

export interface BossKill {
  kind: EnemyKind;
  name: string;
  x: number;
  z: number;
}

export class EnemyManager {
  readonly enemies: Enemy[] = [];
  readonly projectiles: Projectile[] = [];
  onBossKill?: (kill: BossKill) => void;
  onBossPhaseChange?: (phase: number) => void;

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly box = new THREE.Box3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly knockDir = new THREE.Vector3();
  private readonly spawnDir = new THREE.Vector3();
  private readonly projColor = new THREE.Color();
  private readonly projGlowColor = new THREE.Color(0xa6ff6a);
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

  spawn(kind: EnemyKind, x: number, z: number, elite = false): Enemy {
    const def = ENEMY_DEFS[kind];
    let enemy = this.enemies.find((e) => !e.active);
    if (!enemy) {
      enemy = this.createEnemy(def);
      this.enemies.push(enemy);
    } else {
      this.rebuildEnemy(enemy, def);
    }
    const hpScale = elite ? 1.6 : 1;
    enemy.active = true;
    enemy.dead = false;
    enemy.kind = kind;
    enemy.def = def;
    enemy.hp = def.hp * hpScale;
    enemy.maxHp = enemy.hp;
    enemy.radius = def.radius * (elite ? 1.1 : 1);
    enemy.speed = def.speed * randRange(0.95, 1.05);
    enemy.attackCooldown = def.attackCooldown;
    enemy.attackTimer = randRange(0.2, 0.8);
    enemy.hitFlash = 0;
    enemy.velocity.set(0, 0, 0);
    enemy.animPhase = Math.random() * Math.PI * 2;
    enemy.phase = 1;
    enemy.dashTimer = randRange(1.0, 2.5);
    enemy.elite = elite;
    enemy.mesh.position.set(x, 0, z);
    enemy.mesh.visible = true;
    enemy.mesh.rotation.y = Math.random() * Math.PI * 2;
    if (elite) enemy.mesh.scale.setScalar(1.15);
    else enemy.mesh.scale.setScalar(def.scale);
    return enemy;
  }

  private createEnemy(def: EnemyDef): Enemy {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: def.color, roughness: 0.75, metalness: 0.1, emissive: def.emissive, emissiveIntensity: 0.35,
    });
    let body: THREE.Mesh;

    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number, y: number, z: number,
      castShadow = true,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = castShadow;
      group.add(mesh);
      return mesh;
    };

    const s = def.scale;
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a4236, roughness: 0.9 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xe9cf8a, roughness: 0.65, emissive: def.emissive, emissiveIntensity: 0.5 });
    const eye = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffb64a, emissiveIntensity: 1.4, roughness: 0.3 });

    switch (def.silhouette) {
      case 'skitter': {
        const shell = add(new THREE.SphereGeometry(0.42 * s, 10, 8), bodyMat, 0, 0.5 * s, 0);
        shell.scale.set(1, 0.65, 1.25);
        add(new THREE.ConeGeometry(0.13 * s, 0.4 * s, 6), accent, 0, 0.72 * s, 0.45 * s);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const leg = add(new THREE.BoxGeometry(0.08 * s, 0.45 * s, 0.08 * s), dark, sx * 0.32 * s, 0.22 * s, sz * 0.28 * s, false);
          leg.rotation.z = sx * 0.5;
        }
        body = shell;
        break;
      }
      case 'bomber': {
        const core = add(new THREE.SphereGeometry(0.5 * s, 12, 10), bodyMat, 0, 0.75 * s, 0);
        add(new THREE.CylinderGeometry(0.1 * s, 0.16 * s, 0.5 * s, 6), accent, 0, 1.15 * s, 0);
        add(new THREE.SphereGeometry(0.12 * s, 8, 8), eye, 0, 0.78 * s, 0.48 * s, false);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.1 * s, 0.5 * s, 0.1 * s), dark, sx * 0.25 * s, 0.25 * s, 0, false);
        body = core;
        break;
      }
      case 'spitter': {
        const torso = add(new THREE.CylinderGeometry(0.35 * s, 0.55 * s, 1.1 * s, 8), bodyMat, 0, 1.0 * s, 0);
        add(new THREE.SphereGeometry(0.38 * s, 10, 10), bodyMat, 0, 1.7 * s, 0);
        add(new THREE.SphereGeometry(0.13 * s, 8, 8), eye, 0, 1.7 * s, 0.32 * s, false);
        add(new THREE.SphereGeometry(0.3 * s, 8, 8), accent, 0, 0.95 * s, 0.45 * s, false);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.16 * s, 0.85 * s, 0.16 * s), dark, sx * 0.28 * s, 0.42 * s, 0, false);
        body = torso;
        break;
      }
      case 'stalker': {
        const torso = add(new THREE.BoxGeometry(0.6 * s, 0.9 * s, 0.7 * s), bodyMat, 0, 1.0 * s, 0);
        add(new THREE.ConeGeometry(0.24 * s, 0.55 * s, 5), bodyMat, 0, 1.62 * s, 0.1 * s);
        for (const sx of [-1, 1]) {
          const blade = add(new THREE.BoxGeometry(0.1 * s, 0.8 * s, 0.16 * s), accent, sx * 0.52 * s, 0.95 * s, 0.2 * s, false);
          blade.rotation.z = sx * 0.4;
        }
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.12 * s, 0.7 * s, 0.12 * s), dark, sx * 0.22 * s, 0.35 * s, 0, false);
        body = torso;
        break;
      }
      case 'acolyte': {
        const robe = add(new THREE.ConeGeometry(0.7 * s, 1.7 * s, 8), bodyMat, 0, 0.85 * s, 0);
        add(new THREE.SphereGeometry(0.32 * s, 10, 10), bodyMat, 0, 1.85 * s, 0);
        const shield = add(new THREE.BoxGeometry(0.12 * s, 1.2 * s, 0.9 * s), accent, 0.62 * s, 1.0 * s, 0.15 * s, false);
        shield.rotation.y = 0.35;
        add(new THREE.BoxGeometry(0.16 * s, 1.6 * s, 0.16 * s), dark, -0.45 * s, 0.9 * s, 0);
        body = robe;
        break;
      }
      case 'bruiser': {
        const torso = add(new THREE.BoxGeometry(1.3 * s, 1.1 * s, 1.0 * s), bodyMat, 0, 1.1 * s, 0);
        add(new THREE.BoxGeometry(1.8 * s, 0.45 * s, 0.9 * s), bodyMat, 0, 1.65 * s, 0);
        add(new THREE.BoxGeometry(0.55 * s, 0.45 * s, 0.55 * s), dark, 0, 2.0 * s, 0.1 * s);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.35 * s, 0.85 * s, 0.4 * s), bodyMat, sx * 0.9 * s, 1.05 * s, 0.15 * s);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.4 * s, 0.8 * s, 0.45 * s), dark, sx * 0.42 * s, 0.4 * s, 0);
        body = torso;
        break;
      }
      case 'striker': {
        const torso = add(new THREE.CylinderGeometry(0.38 * s, 0.5 * s, 1.25 * s, 6), bodyMat, 0, 1.05 * s, 0);
        add(new THREE.ConeGeometry(0.3 * s, 0.6 * s, 6), accent, 0, 1.85 * s, 0);
        for (const sx of [-1, 1]) {
          const arm = add(new THREE.BoxGeometry(0.12 * s, 0.75 * s, 0.12 * s), bodyMat, sx * 0.55 * s, 1.0 * s, 0.1 * s, false);
          arm.rotation.z = sx * 0.6;
        }
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.14 * s, 0.7 * s, 0.14 * s), dark, sx * 0.22 * s, 0.35 * s, 0, false);
        body = torso;
        break;
      }
      case 'warden': {
        const torso = add(new THREE.BoxGeometry(1.5 * s, 1.4 * s, 1.2 * s), bodyMat, 0, 1.35 * s, 0);
        add(new THREE.BoxGeometry(1.9 * s, 0.5 * s, 1.25 * s), bodyMat, 0, 2.1 * s, 0);
        add(new THREE.BoxGeometry(0.7 * s, 0.55 * s, 0.7 * s), dark, 0, 2.5 * s, 0.1 * s);
        add(new THREE.BoxGeometry(0.55 * s, 0.12 * s, 0.1 * s), eye, 0, 2.5 * s, 0.48 * s, false);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.5 * s, 0.9 * s, 0.55 * s), dark, sx * 0.45 * s, 0.45 * s, 0);
        body = torso;
        break;
      }
      case 'mortar': {
        const torso = add(new THREE.CylinderGeometry(0.8 * s, 1.1 * s, 1.2 * s, 8), bodyMat, 0, 0.9 * s, 0);
        const tube = add(new THREE.CylinderGeometry(0.28 * s, 0.34 * s, 1.4 * s, 10), dark, 0, 1.75 * s, -0.2 * s);
        tube.rotation.x = -0.5;
        add(new THREE.SphereGeometry(0.3 * s, 8, 8), accent, 0, 2.3 * s, -0.5 * s, false);
        for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.35 * s, 0.55 * s, 0.45 * s), dark, sx * 0.7 * s, 0.28 * s, 0);
        body = torso;
        break;
      }
      case 'hound': {
        const torso = add(new THREE.BoxGeometry(1.5 * s, 1.0 * s, 2.1 * s), bodyMat, 0, 1.05 * s, 0);
        add(new THREE.BoxGeometry(0.8 * s, 0.7 * s, 0.8 * s), dark, 0, 1.4 * s, 1.05 * s);
        add(new THREE.BoxGeometry(0.55 * s, 0.12 * s, 0.1 * s), eye, 0, 1.45 * s, 1.48 * s, false);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          add(new THREE.BoxGeometry(0.3 * s, 0.75 * s, 0.35 * s), dark, sx * 0.55 * s, 0.38 * s, sz * 0.7 * s);
        }
        add(new THREE.ConeGeometry(0.2 * s, 0.7 * s, 6), accent, 0, 1.85 * s, 1.0 * s);
        body = torso;
        break;
      }
      case 'champion': {
        const torso = add(new THREE.BoxGeometry(1.4 * s, 1.5 * s, 1.0 * s), bodyMat, 0, 1.4 * s, 0);
        add(new THREE.BoxGeometry(1.9 * s, 0.5 * s, 1.1 * s), accent, 0, 2.15 * s, 0);
        add(new THREE.BoxGeometry(0.65 * s, 0.6 * s, 0.65 * s), dark, 0, 2.65 * s, 0.1 * s);
        add(new THREE.BoxGeometry(0.5 * s, 0.12 * s, 0.1 * s), eye, 0, 2.65 * s, 0.45 * s, false);
        for (const sx of [-1, 1]) {
          add(new THREE.BoxGeometry(0.35 * s, 1.0 * s, 0.4 * s), bodyMat, sx * 1.0 * s, 1.35 * s, 0.15 * s);
          add(new THREE.BoxGeometry(0.45 * s, 0.9 * s, 0.5 * s), dark, sx * 0.45 * s, 0.45 * s, 0);
        }
        body = torso;
        break;
      }
      case 'dreadnought': {
        const torso = add(new THREE.BoxGeometry(2.3 * s, 2.2 * s, 1.6 * s), bodyMat, 0, 1.9 * s, 0);
        add(new THREE.BoxGeometry(3.2 * s, 0.7 * s, 1.7 * s), accent, 0, 3.0 * s, 0);
        add(new THREE.BoxGeometry(1.0 * s, 0.9 * s, 0.9 * s), dark, 0, 3.6 * s, 0.1 * s);
        add(new THREE.ConeGeometry(0.45 * s, 1.2 * s, 6), accent, 0, 4.3 * s, 0);
        for (const sx of [-1, 1]) {
          add(new THREE.BoxGeometry(0.55 * s, 1.5 * s, 0.65 * s), bodyMat, sx * 1.45 * s, 1.7 * s, 0.2 * s);
          add(new THREE.BoxGeometry(0.65 * s, 1.0 * s, 0.75 * s), dark, sx * 0.7 * s, 0.5 * s, 0);
        }
        body = torso;
        break;
      }
      case 'titan': {
        const torso = add(new THREE.BoxGeometry(3.0 * s, 2.8 * s, 2.0 * s), bodyMat, 0, 2.5 * s, 0);
        add(new THREE.BoxGeometry(4.4 * s, 0.9 * s, 2.2 * s), accent, 0, 4.0 * s, 0);
        add(new THREE.BoxGeometry(1.2 * s, 1.1 * s, 1.1 * s), dark, 0, 4.8 * s, 0.2 * s);
        add(new THREE.SphereGeometry(0.55 * s, 12, 12), eye, 0, 4.85 * s, 0.8 * s, false);
        const ring = add(new THREE.TorusGeometry(1.4 * s, 0.22 * s, 8, 24), accent, 0, 3.0 * s, 0, false);
        ring.rotation.x = Math.PI / 2;
        ring.name = 'phase-ring';
        for (const sx of [-1, 1]) {
          add(new THREE.BoxGeometry(0.8 * s, 1.9 * s, 0.9 * s), bodyMat, sx * 2.0 * s, 2.3 * s, 0.2 * s);
          add(new THREE.BoxGeometry(0.9 * s, 1.3 * s, 1.0 * s), dark, sx * 0.95 * s, 0.65 * s, 0);
        }
        body = torso;
        break;
      }
    }

    this.scene.add(group);
    return {
      active: false, kind: def.kind, def, mesh: group, body,
      hp: def.hp, maxHp: def.hp, radius: def.radius, speed: def.speed,
      attackCooldown: def.attackCooldown, attackTimer: 0, hitFlash: 0, dead: true,
      velocity: new THREE.Vector3(), animPhase: 0, phase: 1, dashTimer: 1, elite: false,
    };
  }

  private rebuildEnemy(enemy: Enemy, def: EnemyDef): void {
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
      enemy.mesh = fresh.mesh;
      enemy.body = fresh.body;
      this.scene.add(enemy.mesh);
    } else {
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
        if (color === 0xffffff) mat.color.setHex(mat.userData.baseColor);
        else mat.color.setHex(color);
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

    // Separation (bounded to keep heavy waves cheap).
    const limit = Math.min(alive.length, 64);
    for (let i = 0; i < limit; i++) {
      const a = alive[i];
      for (let j = i + 1; j < limit; j++) {
        const b = alive[j];
        const dx = a.mesh.position.x - b.mesh.position.x;
        const dz = a.mesh.position.z - b.mesh.position.z;
        const distSq = dx * dx + dz * dz;
        const minDist = a.radius + b.radius;
        if (distSq < minDist * minDist && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const push = Math.min(0.4, (minDist - dist) * 0.5);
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
      e.dashTimer -= dt;
      e.animPhase += dt * (e.def.behavior === 'swarm' || e.def.behavior === 'kamikaze' ? 10 : e.def.behavior === 'ranged' ? 5 : 3.5);

      const toPlayer = this.tmpDir.set(
        playerPos.x - e.mesh.position.x, 0, playerPos.z - e.mesh.position.z,
      );
      const dist = toPlayer.length();
      if (dist > 0.001) toPlayer.multiplyScalar(1 / dist);
      else toPlayer.set(0, 0, 1);

      e.mesh.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);

      let moveSpeed = e.speed;
      let shouldMove = true;
      const behavior = e.def.behavior;

      if (behavior === 'ranged' || behavior === 'artillery') {
        const standOff = behavior === 'artillery' ? 18 : 11;
        if (dist < standOff * 0.75) {
          shouldMove = false;
        } else if (dist < standOff) {
          toPlayer.multiplyScalar(-1);
        }
      } else if (dist < e.def.attackRange * 0.7) {
        shouldMove = false;
      }

      if (behavior === 'flanker' || behavior === 'dasher') {
        const side = e.animPhase > Math.PI ? 1 : -1;
        toPlayer.x += -toPlayer.z * side * 0.45;
        toPlayer.z += (e.mesh.position.x - playerPos.x) * 0 + toPlayer.x * 0;
        toPlayer.normalize();
      }
      if (behavior === 'dasher' && e.dashTimer <= 0 && dist < 18) {
        e.velocity.addScaledVector(toPlayer, 14);
        e.dashTimer = randRange(2.0, 3.5);
      }

      e.velocity.x *= Math.exp(-8 * dt);
      e.velocity.z *= Math.exp(-8 * dt);

      if (shouldMove && dist > 0.5) {
        e.mesh.position.x += toPlayer.x * moveSpeed * dt;
        e.mesh.position.z += toPlayer.z * moveSpeed * dt;
      }
      e.mesh.position.x += e.velocity.x * dt;
      e.mesh.position.z += e.velocity.z * dt;

      const resolved = this.world.resolveCircle(e.mesh.position.x, e.mesh.position.z, e.radius);
      if (Number.isFinite(resolved.x) && Number.isFinite(resolved.z)) {
        e.mesh.position.x = resolved.x;
        e.mesh.position.z = resolved.z;
      }

      const bob = Math.sin(e.animPhase) * (behavior === 'tank' || behavior === 'elite' || e.def.boss ? 0.03 : 0.06);
      e.mesh.position.y = bob;
      e.mesh.rotation.z = behavior === 'swarm' ? Math.sin(e.animPhase) * 0.06 : 0;

      if (e.def.boss) {
        const phaseRing = e.mesh.getObjectByName('phase-ring');
        if (phaseRing) phaseRing.rotation.z += dt * (0.6 + e.phase * 0.4);
      }

      if (e.attackTimer <= 0) {
        if (e.def.projectileSpeed !== undefined) {
          if (dist < e.def.attackRange && dist > 2) {
            this.fireEnemyProjectile(e, playerPos);
            if (behavior === 'artillery' || e.def.boss) {
              // Bosses and artillery arc multiple shots as phases escalate.
              for (let i = 1; i < e.phase; i++) this.fireEnemyProjectile(e, playerPos, i * 0.16);
            }
            e.attackTimer = e.attackCooldown * randRange(0.85, 1.15);
          }
        } else if (dist < e.def.attackRange + 0.4) {
          const damage = behavior === 'kamikaze' ? e.def.touchDamage * 2 : e.def.touchDamage;
          onEnemyAttack(damage, e.mesh.position.x, e.mesh.position.z);
          e.attackTimer = e.attackCooldown;
          if (behavior === 'kamikaze') {
            e.hp = 0;
            this.killEnemy(e);
          } else {
            e.velocity.x -= toPlayer.x * 2;
            e.velocity.z -= toPlayer.z * 2;
          }
        }
      }

      if (e.hitFlash > 0) this.tintEnemy(e, 0xffdddd, 0x552222, 0.8);
      else this.tintEnemy(e, 0xffffff, -1, -1);
    }

    this.updateProjectiles(dt, playerPos, onEnemyAttack);
  }

  private fireEnemyProjectile(enemy: Enemy, playerPos: THREE.Vector3, spread = 0): void {
    const def = enemy.def;
    const p = this.getProjectile();
    const origin = this.tmpVec.set(enemy.mesh.position.x, Math.max(1, def.height * 0.45), enemy.mesh.position.z);
    this.spawnDir.set(
      playerPos.x - origin.x,
      (playerPos.y - 0.2) - origin.y,
      playerPos.z - origin.z,
    ).normalize();
    if (spread !== 0) {
      this.spawnDir.x += (Math.random() - 0.5) * spread;
      this.spawnDir.z += (Math.random() - 0.5) * spread;
      this.spawnDir.normalize();
    }
    p.active = true;
    p.fromEnemy = true;
    p.damage = def.projectileDamage ?? 8;
    p.life = 4;
    p.radius = 0.28 + (def.boss ? 0.12 : 0);
    p.mesh.position.copy(origin);
    p.mesh.visible = true;
    p.velocity.copy(this.spawnDir).multiplyScalar(def.projectileSpeed ?? 14);
    this.projColor.setHex(def.emissive === 0 ? 0xa6ff6a : def.emissive).lerp(this.projGlowColor, 0.5);
    (p.mesh.material as THREE.MeshStandardMaterial).color.copy(this.projColor);
    (p.mesh.material as THREE.MeshStandardMaterial).emissive.copy(this.projColor);
    p.mesh.scale.setScalar(def.boss ? 1.5 : 1);
  }

  private getProjectile(): Projectile {
    let p = this.projectiles.find((pr) => !pr.active);
    if (!p) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0xa6ff6a, emissive: 0x66cc33, emissiveIntensity: 1.2, roughness: 0.4 }),
      );
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.visible = false;
      this.scene.add(mesh);
      p = { active: false, mesh, velocity: new THREE.Vector3(), radius: 0.2, damage: 8, life: 0, fromEnemy: true };
      this.projectiles.push(p);
    }
    return p;
  }

  private updateProjectiles(dt: number, playerPos: THREE.Vector3, onEnemyAttack: (damage: number, sourceX?: number, sourceZ?: number) => void): void {
    for (const p of this.projectiles) {
      if (!p.active || !p.fromEnemy) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; p.mesh.visible = false; continue; }
      p.mesh.position.addScaledVector(p.velocity, dt);

      const px = p.mesh.position.x;
      const pz = p.mesh.position.z;
      if (Math.abs(px) > 60 || Math.abs(pz) > 60 || p.mesh.position.y < 0.1 || p.mesh.position.y > 20) {
        p.active = false; p.mesh.visible = false; continue;
      }
      let hitWall = false;
      for (const b of this.world.colliders) {
        if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ && p.mesh.position.y <= b.height) {
          hitWall = true; break;
        }
      }
      if (hitWall) { p.active = false; p.mesh.visible = false; continue; }

      const dx = px - playerPos.x;
      const dy = p.mesh.position.y - (playerPos.y - 0.5);
      const dz = pz - playerPos.z;
      if (dx * dx + dy * dy + dz * dz < (p.radius + 0.5) * (p.radius + 0.5)) {
        p.active = false;
        p.mesh.visible = false;
        onEnemyAttack(p.damage, px, pz);
      }
    }
  }

  hitscan(origin: THREE.Vector3, direction: THREE.Vector3, maxDist: number): { enemy: Enemy; point: THREE.Vector3; distance: number } | null {
    let best: { enemy: Enemy; point: THREE.Vector3; distance: number } | null = null;
    this.rayOrigin.copy(origin);
    this.rayDir.copy(direction).normalize();
    this.ray.set(this.rayOrigin, this.rayDir);
    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      this.box.setFromObject(e.mesh);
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
      const pos = enemy.mesh.position.clone();
      return { hit: false, killed: false, score: 0, point: pos.clone(), kind: enemy.kind, position: pos, boss: enemy.def.boss === true };
    }
    enemy.hp -= amount;
    enemy.hitFlash = 0.08;
    enemy.velocity.addScaledVector(knockDir, knockback / Math.max(1, enemy.radius));

    if (enemy.def.boss && enemy.hp > 0) {
      const nextPhase = enemy.hp < enemy.maxHp * 0.34 ? 3 : enemy.hp < enemy.maxHp * 0.67 ? 2 : 1;
      if (nextPhase > enemy.phase) {
        enemy.phase = nextPhase;
        enemy.speed *= 1.25;
        enemy.attackCooldown *= 0.8;
        enemy.def = { ...enemy.def, projectileDamage: (enemy.def.projectileDamage ?? 8) + 4 };
        this.onBossPhaseChange?.(enemy.phase);
      }
    }

    const point = enemy.mesh.position.clone();
    point.y += enemy.def.height * 0.6;
    const pos = enemy.mesh.position.clone();
    if (enemy.hp <= 0) {
      const killed = !enemy.dead;
      this.killEnemy(enemy);
      return { hit: true, killed, score: enemy.def.score, point, kind: enemy.kind, position: pos, boss: enemy.def.boss === true };
    }
    return { hit: true, killed: false, score: 0, point, kind: enemy.kind, position: pos, boss: enemy.def.boss === true };
  }

  private killEnemy(enemy: Enemy): void {
    enemy.hp = 0;
    enemy.dead = true;
    enemy.active = false;
    enemy.mesh.visible = false;
    if (enemy.def.boss) {
      this.onBossKill?.({
        kind: enemy.kind,
        name: enemy.def.name,
        x: enemy.mesh.position.x,
        z: enemy.mesh.position.z,
      });
    }
  }

  applyExplosion(center: THREE.Vector3, radius: number, damage: number, knockback: number): { kills: number; score: number; hits: number; bossKills: BossKill[] } {
    let kills = 0;
    let score = 0;
    let hits = 0;
    const bossKills: BossKill[] = [];
    const previous = this.onBossKill;
    this.onBossKill = (kill) => bossKills.push(kill);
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
    this.onBossKill = previous;
    return { kills, score, hits, bossKills };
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
      const steps = Math.max(1, Math.ceil(p.velocity.length() * dt / 0.5));
      const stepDt = dt / steps;
      let exploded = false;
      for (let step = 0; step < steps && !exploded; step++) {
        p.mesh.position.addScaledVector(p.velocity, stepDt);
        const px = p.mesh.position.x;
        const pz = p.mesh.position.z;
        const py = p.mesh.position.y;
        if (Math.abs(px) > 60 || Math.abs(pz) > 60 || py < 0.1 || py > 20) exploded = true;
        if (!exploded) {
          for (const b of this.world.colliders) {
            if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ && py <= b.height) {
              exploded = true; break;
            }
          }
        }
        if (!exploded) {
          for (const e of this.enemies) {
            if (!e.active || e.dead) continue;
            const dx = px - e.mesh.position.x;
            const dy = py - e.def.height * 0.5;
            const dz = pz - e.mesh.position.z;
            const r = e.radius + p.radius;
            if (dx * dx + dy * dy + dz * dz < r * r) { exploded = true; break; }
          }
        }
      }
      if (p.life <= 0) exploded = true;
      if (exploded) {
        p.active = false;
        p.mesh.visible = false;
        onExplode(p.mesh.position.clone(), p.damage);
      }
    }
  }
}
