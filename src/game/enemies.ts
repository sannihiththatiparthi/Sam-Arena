import * as THREE from 'three';
import { ENEMY_DEFS, type EnemyKind } from './campaign.ts';
import { clamp, randRange } from './types.ts';
import type { World } from './world.ts';

export interface Enemy {
  active: boolean;
  kind: EnemyKind;
  def: (typeof ENEMY_DEFS)[EnemyKind];
  mesh: THREE.Group;
  body: THREE.Mesh;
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
}

type OnPlayerHit = (damage: number, sourcePos: THREE.Vector3) => void;
type OnDamage = (info: DamageInfo) => void;

export class EnemyManager {
  readonly enemies: Enemy[] = [];
  readonly projectiles: Projectile[] = [];
  readonly pylons: BossPylon[] = [];
  readonly areaDenials: AreaDenial[] = [];
  readonly liveMeshes: THREE.Object3D[] = [];
  private scene: THREE.Scene;
  private world: World;
  private _raycaster = new THREE.Raycaster();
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
    let e = this.enemies.find((en) => !en.active && en.kind === kind);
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
    e.velocity.set(0, 0, 0);
    e.animPhase = Math.random() * Math.PI * 2;
    e.phase = 1;
    e.dashTimer = 0;
    e.telegraph = 0;
    e.sweepTimer = 3.6;
    e.elite = def.tier >= 11;
    e.weakpointMul = def.boss ? 1.9 : 1.35;
    e.mesh.position.copy(pos);
    e.mesh.position.y = 0;
    e.mesh.scale.setScalar(def.scale);
    e.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    e.mesh.visible = true;
    e.body.material = (e.body.material as THREE.Material).clone();
    (e.body.material as THREE.MeshStandardMaterial).color.setHex(def.color);
    (e.body.material as THREE.MeshStandardMaterial).emissive.setHex(def.emissive);
    if (e.shieldMesh) {
      e.shieldMesh.visible = e.shieldMax > 0;
      (e.shieldMesh.material as THREE.MeshStandardMaterial).opacity = 0.55;
    }
    if (e.weakpoint) {
      (e.weakpoint.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2;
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
        mesh.castShadow = true;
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
      p.mesh.position.set(Math.cos(angle) * radius, 2.6, Math.sin(angle) * radius);
      p.mesh.scale.setScalar(1);
      p.mesh.userData.pylonRef = p;
      this.liveMeshes.push(p.mesh);
    }
  }

  private create(kind: EnemyKind): Enemy {
    const def = ENEMY_DEFS[kind];
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.75, metalness: 0.1, emissive: def.emissive, emissiveIntensity: 0.45, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2f261c, roughness: 0.9, metalness: 0.05 });
    const glow = new THREE.MeshBasicMaterial({ color: 0xffd37a });

    let body: THREE.Mesh;
    switch (def.silhouette) {
      case 'skitter': {
        body = new THREE.Mesh(new THREE.SphereGeometry(0.55, 7, 6), mat);
        body.position.y = 0.45;
        group.add(body);
        for (const side of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.08), dark);
          leg.position.set(side * 0.55, 0.25, 0);
          leg.rotation.z = side * 0.35;
          group.add(leg);
          const leg2 = leg.clone();
          leg2.position.z = 0.25;
          group.add(leg2);
        }
        break;
      }
      case 'bomber': {
        body = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 7), mat);
        body.position.y = 0.8;
        group.add(body);
        const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 6), dark);
        fuse.position.y = 1.45;
        group.add(fuse);
        const spark = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff8a3a }));
        spark.position.y = 1.72;
        group.add(spark);
        break;
      }
      case 'spitter': {
        body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 1.4, 8), mat);
        body.position.y = 0.95;
        group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.9), mat);
        head.position.set(0, 1.55, 0.2);
        group.add(head);
        const maw = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.35), glow);
        maw.position.set(0, 1.45, 0.7);
        group.add(maw);
        break;
      }
      case 'stalker': {
        body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 1.4), mat);
        body.position.y = 0.85;
        group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.7), mat);
        head.position.set(0, 1.55, 0.35);
        group.add(head);
        break;
      }
      case 'acolyte': {
        body = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 0.9, 4, 8), mat);
        body.position.y = 1.1;
        group.add(body);
        const hood = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.8, 6), dark);
        hood.position.y = 1.95;
        group.add(hood);
        break;
      }
      case 'bruiser': {
        body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.6, 0.9), mat);
        body.position.y = 1.1;
        group.add(body);
        const armGeo = new THREE.BoxGeometry(0.35, 1.0, 0.35);
        for (const side of [-1, 1]) {
          const arm = new THREE.Mesh(armGeo, mat);
          arm.position.set(side * 0.85, 1.0, 0.1);
          group.add(arm);
        }
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.55), dark);
        head.position.y = 2.05;
        group.add(head);
        break;
      }
      case 'striker': {
        body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 4, 8), mat);
        body.position.y = 1.1;
        group.add(body);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.35), glow);
        blade.position.set(0, 1.0, 0.7);
        group.add(blade);
        break;
      }
      case 'warden': {
        body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.2, 1.2), mat);
        body.position.y = 1.3;
        group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.8), dark);
        head.position.y = 2.7;
        group.add(head);
        break;
      }
      case 'mortar': {
        body = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 1.4, 8), mat);
        body.position.y = 0.9;
        group.add(body);
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 1.6, 8), dark);
        tube.position.set(0, 1.7, 0.1);
        tube.rotation.x = -Math.PI / 4;
        group.add(tube);
        break;
      }
      case 'wraith': {
        body = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), mat);
        body.position.y = 0;
        group.add(body);
        for (const side of [-1, 1]) {
          const wing = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.5, 4), dark);
          wing.position.set(side * 0.95, 0.1, 0);
          wing.rotation.z = side * 1.15;
          group.add(wing);
        }
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 6), glow);
        eye.position.set(0, 0.1, 0.62);
        group.add(eye);
        break;
      }
      case 'hound': {
        body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 2.8), mat);
        body.position.y = 1.0;
        group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.8, 0.9), mat);
        head.position.set(0, 1.3, 1.6);
        group.add(head);
        break;
      }
      case 'champion': {
        body = new THREE.Mesh(new THREE.CapsuleGeometry(0.7, 1.6, 4, 8), mat);
        body.position.y = 1.5;
        group.add(body);
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 0.5, 6), glow);
        crown.position.y = 2.8;
        group.add(crown);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.2, 0.45), dark);
        blade.position.set(0.9, 1.6, 0.4);
        group.add(blade);
        break;
      }
      case 'dreadnought': {
        body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 3.2, 2.2), mat);
        body.position.y = 1.9;
        group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.0, 1.1), dark);
        head.position.y = 4.0;
        group.add(head);
        for (const side of [-1, 1]) {
          const shoulder = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1), mat);
          shoulder.position.set(side * 1.9, 2.7, 0);
          group.add(shoulder);
        }
        break;
      }
      case 'titan': {
        body = new THREE.Mesh(new THREE.BoxGeometry(3.6, 4.8, 2.8), mat);
        body.position.y = 2.8;
        group.add(body);
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), new THREE.MeshBasicMaterial({ color: 0xffcc66 }));
        core.position.set(0, 2.8, 1.45);
        group.add(core);
        const crown = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.16, 8, 20), glow);
        crown.position.y = 5.6;
        crown.rotation.x = Math.PI / 2;
        group.add(crown);
        break;
      }
      default: {
        body = new THREE.Mesh(new THREE.BoxGeometry(1, 1.5, 1), mat);
        body.position.y = 0.75;
        group.add(body);
      }
    }

    body.castShadow = true;
    body.receiveShadow = false;
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = false; }
    });

    // Visible energy shield for armored enemies; weakpoint shots punch straight through it.
    const shieldMesh = def.shieldHp
      ? new THREE.Mesh(
          new THREE.SphereGeometry(def.radius * 1.3 + (def.boss ? 2.2 : 0), 12, 8),
          new THREE.MeshStandardMaterial({
            color: 0x7fd8ff, emissive: 0x2468a8, emissiveIntensity: 0.9,
            transparent: true, opacity: 0.55, roughness: 0.2, metalness: 0.3,
            depthWrite: false, flatShading: true,
          }),
        )
      : null;
    if (shieldMesh) {
      shieldMesh.position.y = def.height * 0.55;
      shieldMesh.castShadow = false;
      group.add(shieldMesh);
    }

    // Weakpoint: emissive core/head crystal for readable hits (flat-shaded friendly).
    const wpMat = new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xff7a2a, emissiveIntensity: 1.3, roughness: 0.2, metalness: 0.1, flatShading: true });
    const weakpoint = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), wpMat);
    weakpoint.position.set(0, def.height * 0.72, def.radius * 0.55);
    weakpoint.castShadow = false;
    group.add(weakpoint);

    group.visible = false;
    this.scene.add(group);

    const enemy: Enemy = {
      active: false, kind, def, mesh: group, body, hp: def.hp, maxHp: def.hp,
      shield: def.shieldHp ?? 0, shieldMax: def.shieldHp ?? 0, shieldMesh,
      radius: def.radius, speed: def.speed, attackCooldown: def.attackCooldown, attackTimer: 1,
      hitFlash: 0, dead: false, velocity: new THREE.Vector3(), animPhase: 0, phase: 1,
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

    const toPlayer = new THREE.Vector3();
    for (const e of this.enemies) {
      if (!e.active || e.dead) continue;
      e.animPhase += dt * (2 + e.def.tier * 0.08);
      e.attackTimer -= dt;
      e.telegraph = Math.max(0, e.telegraph - dt);
      e.hitFlash = Math.max(0, e.hitFlash - dt);

      toPlayer.subVectors(playerPos, e.mesh.position);
      toPlayer.y = 0;
      const dist = toPlayer.length();
      if (dist > 0.001) toPlayer.multiplyScalar(1 / dist);
      e.mesh.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);

      // Weakpoint and shield readability pulse.
      if (e.weakpoint) {
        const m = e.weakpoint.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = 0.9 + Math.sin(e.animPhase * 2.2) * 0.35 + (e.telegraph > 0 ? 1.0 : 0) + (e.hitFlash > 0 ? 1.2 : 0);
        const s = 1 + Math.sin(e.animPhase * 2.2) * 0.08;
        e.weakpoint.scale.setScalar(s);
      }
      if (e.shieldMesh && e.shield > 0) {
        e.shieldMesh.rotation.y += dt * 0.8;
        (e.shieldMesh.material as THREE.MeshStandardMaterial).opacity = 0.38 + Math.sin(e.animPhase * 1.5) * 0.12;
      }

      this.runBehavior(e, dt, dist, toPlayer, playerPos, onPlayerHit);

      // Flyers hover over low cover; ground units resolve against full arena collision.
      const isFlyer = e.def.behavior === 'flyer';
      e.mesh.position.y = isFlyer ? 3.8 + Math.sin(e.animPhase * 1.4) * 0.45 : Math.sin(e.animPhase * (e.def.behavior === 'swarm' ? 2.4 : 1.2)) * 0.04;
      this.world.resolveCircle(e.mesh.position, e.radius);

      const mat = e.body.material as THREE.MeshStandardMaterial;
      if (e.hitFlash > 0) mat.emissive.setHex(0xffaaaa);
      else if (e.phase === 3 && e.def.boss) mat.emissive.setHex(0xcc2a12);
      else mat.emissive.setHex(e.def.emissive);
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
      this.onBossPhaseChange?.(next);
      if (next === 3) this.onCue?.({ kind: 'boss_rage', pos: b.mesh.position.clone() });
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
          this.onCue?.({ kind: 'scream', pos: e.mesh.position.clone() });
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
          this.onCue?.({ kind: 'shot', pos: e.mesh.position.clone() });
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
          this.onCue?.({ kind: 'scream', pos: e.mesh.position.clone() });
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
            this.onCue?.({ kind: 'boss_sweep', pos: e.mesh.position.clone() });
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
    a.mesh.position.set(x, 0.09, z);
    a.mesh.scale.setScalar(radius);
    (a.mesh.material as THREE.MeshBasicMaterial).opacity = 0.35;
  }

  private updateAreaDenials(dt: number, playerPos: THREE.Vector3, onPlayerHit: OnPlayerHit): void {
    for (const a of this.areaDenials) {
      if (!a.active) continue;
      a.delay -= dt;
      const progress = clamp(1 - a.delay / Math.max(0.01, a.maxDelay), 0, 1);
      const mat = a.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.25 + progress * 0.55;
      a.mesh.scale.setScalar(a.radius * (0.65 + progress * 0.35));
      if (a.delay > 0) continue;
      a.active = false;
      a.mesh.visible = false;
      const center = new THREE.Vector3(a.x, 0.6, a.z);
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
      p.mesh.position.y = 2.6 + Math.sin(p.mesh.rotation.y * 1.7) * 0.25;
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
    p.mesh.position.y = from.def.behavior === 'flyer' ? from.mesh.position.y : 1.2 * from.def.scale;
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
      let detonate = p.life <= 0 || p.mesh.position.y <= 0.28 || this.hitsStatic(p.mesh.position, p.radius);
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
      if (p.mesh.position.y < 0.25 || Math.abs(p.mesh.position.x) > 70 || Math.abs(p.mesh.position.z) > 70 || this.hitsStatic(p.mesh.position, p.radius)) {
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
    e.mesh.visible = false;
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
