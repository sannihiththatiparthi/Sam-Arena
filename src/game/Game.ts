import * as THREE from 'three';
import {
  fetchLeaderboard,
  submitRun,
  type GameMode as LeaderboardMode,
  type LeaderboardScope,
  type RegionCode,
} from '../api/leaderboard.ts';
import { AudioManager } from './audio.ts';
import { Effects } from './effects.ts';
import { EnemyManager } from './enemies.ts';
import { GhostManager } from './ghosts.ts';
import { HUD } from './hud.ts';
import { Input } from './input.ts';
import { Lobby } from './lobby.ts';
import { CoopClient, type LobbyConfig, type RoomState } from './networking.ts';
import { PickupManager } from './pickups.ts';
import {
  CHAPTERS,
  ENEMY_DEFS,
  grantSkill,
  loadSkills,
  rewardsForChapter,
  type EnemyKind,
  type SkillId,
} from './campaign.ts';
import {
  FIXED_DT,
  GRAVITY,
  JUMP_SPEED,
  MAX_FRAME_DT,
  PLAYER_EYE,
  PLAYER_RADIUS,
  SPRINT_SPEED,
  WALK_SPEED,
  WEAPONS,
  type WeaponId,
} from './types.ts';
import type { WaveInfo } from './waves.ts';
import { WeaponSystem } from './weapons.ts';
import { WaveManager } from './waves.ts';
import { World } from './world.ts';

interface ShotResult {
  hit: boolean;
  kill: boolean;
}

export class Game {
  private world: World;
  private input: Input;
  private audio: AudioManager;
  private weapons: WeaponSystem;
  private enemies: EnemyManager;
  private pickups: PickupManager;
  private effects: Effects;
  private hud: HUD;
  private waves: WaveManager;
  private lobby: Lobby;
  private coop = new CoopClient();
  private ghosts: GhostManager;

  private state: 'menu' | 'playing' | 'paused' | 'dead' | 'victory' = 'menu';
  private accumulator = 0;
  private lastTime = 0;

  // Player state
  private playerPos = new THREE.Vector3(0, 1.7, 14);
  private playerVel = new THREE.Vector3(0, 0, 0);
  private yaw = Math.PI; // face toward arena center
  private pitch = 0;
  private onGround = false;
  private hp = 100;
  private maxHp = 100;
  private readonly skills = loadSkills();
  private dashCooldown = 0;
  private ammoRegenTimer = 0;
  private score = 0;
  private deadTimer = 0;
  private spawnGrace = 0;
  private sprinting = false;
  private hasPowerup = false;

  // Reusable vectors/eulers to avoid per-frame/per-shot GC pressure.
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly viewOffset = new THREE.Vector3(0.15, -0.12, 0);
  private readonly muzzleOffset = new THREE.Vector3();
  private readonly tracerStart = new THREE.Vector3();
  private readonly tracerEnd = new THREE.Vector3();
  private readonly knockDir = new THREE.Vector3();
  private readonly hitNormal = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly upNormal = new THREE.Vector3(0, 1, 0);

  // Optional FPS readout (toggle with F3).
  private showFps = false;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsValue = 0;
  private fpsEl: HTMLDivElement | null = null;

  private waveInfo: WaveInfo | null = null;
  private runSubmitted = false;
  private runStartTime = performance.now();
  private lastBossPhase = 0;
  private campaignMode: 'solo' | 'coop' = 'solo';
  private matchMode: LeaderboardMode = 'solo';
  private lobbyConfig: LobbyConfig | null = null;
  private readonly rewardedChapters = new Set<number>();

  constructor(canvas: HTMLCanvasElement) {
    this.world = new World(canvas);
    this.audio = new AudioManager();
    this.input = new Input(canvas, (locked) => this.onPointerLockChange(locked));
    this.hud = new HUD();
    this.effects = new Effects(this.world.scene, this.world.camera);
    this.ghosts = new GhostManager(this.world.scene);
    this.weapons = new WeaponSystem(this.world.camera, this.world.scene, this.audio);
    this.enemies = new EnemyManager(this.world.scene, this.world);
    this.pickups = new PickupManager(this.world.scene, this.world);
    this.waves = new WaveManager(this.enemies);
    this.lobby = new Lobby({
      onEnter: (config) => this.enterLobby(config),
      onReady: (ready) => this.coop.setReady(ready),
      onLaunch: () => this.launchFromLobby(),
      onBack: () => this.returnToMenu(),
    });

    this.hud.bindStart(() => this.beginSoloStory());
    this.hud.bindLobby(() => {
      this.audio.ensure();
      this.lobby.show();
    });
    this.hud.bindDeathRestart(() => this.restartRun());
    this.hud.bindVictoryRestart(() => this.restartRun());

    this.waves.setWaveStartCallback((info: WaveInfo) => {
      this.waveInfo = info;
      this.hud.setWave(info.wave);
      this.hud.setChapter(info.chapter, info.title);
      this.audio.playWave();
      this.hud.showPickup(info.boss ? `BOSS: ${ENEMY_DEFS[info.boss].name}` : `CH ${info.chapter} · WAVE ${info.wave}`);
      if (!info.boss) {
        this.lastBossPhase = 0;
        this.hud.setBossPhase(0);
        if (this.campaignMode === 'coop') this.coop.setPhase('playing', 0);
      }
      this.applyChapterRewards(info.chapter);
    });
    this.waves.setBossSpawnCallback((kind) => {
      this.lastBossPhase = 1;
      this.hud.setBossPhase(1);
      this.coop.setPhase('boss', 1);
      this.hud.showPickup(`${ENEMY_DEFS[kind].name} AWAKENS`);
    });

    this.enemies.onBossKill = (kill) => this.onBossKilled(kill);
    this.enemies.onBossPhaseChange = (phase) => {
      this.lastBossPhase = phase;
      this.hud.setBossPhase(phase);
      this.coop.setPhase('boss', phase);
    };

    this.coop.onState = (state) => this.onRoomState(state);
    this.coop.onStatus = (status, message) => this.onRoomStatus(status, message);

    // Click on the canvas also acquires pointer lock / starts the game
    canvas.addEventListener('click', () => {
      if (this.state === 'dead' && this.deadTimer <= 0) {
        this.restartRun();
        return;
      }
      if (!this.input.pointerLocked && this.state !== 'dead') {
        this.audio.ensure();
        this.input.requestLock();
        if (this.state === 'menu') this.beginSoloStory();
        else if (this.state === 'paused') {
          this.state = 'playing';
          this.hud.showPlaying();
        }
      }
    });

    // Optional FPS counter (toggle with F3).
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.showFps = !this.showFps;
        this.ensureFpsEl();
        if (this.fpsEl) this.fpsEl.style.display = this.showFps ? 'block' : 'none';
      }
    });

    this.syncHud();
    this.hud.showMenu();
    this.applyCameraTransform();

    requestAnimationFrame((t) => this.loop(t));
  }

  private onPointerLockChange(locked: boolean): void {
    if (locked) {
      this.audio.ensure();
      if (this.state === 'menu') this.startGame();
      if (this.state === 'paused') {
        this.state = 'playing';
        this.hud.showPlaying();
      }
      if (this.state === 'playing') this.hud.showPlaying();
    } else {
      // Esc/unlock: show resume overlay and pause the simulation until clicked again.
      if (this.state === 'playing') {
        this.state = 'paused';
        this.hud.showMenu();
        const btn = document.getElementById('start-btn');
        if (btn) btn.textContent = 'CLICK TO RESUME';
        this.sprinting = false;
      }
    }
  }

  private beginSoloStory(): void {
    this.audio.ensure();
    this.coop.disconnect();
    this.campaignMode = 'solo';
    this.matchMode = 'solo';
    this.lobbyConfig = null;
    this.lobby.hide();
    this.input.requestLock();
    if (this.state === 'menu' || this.state === 'victory' || this.state === 'dead') this.startGame();
    else if (this.state === 'paused') {
      this.state = 'playing';
      this.hud.showPlaying();
    }
  }

  private startGame(): void {
    this.reset();
    this.state = 'playing';
    this.hud.showPlaying();
    const btn = document.getElementById('start-btn');
    if (btn) btn.textContent = 'SOLO STORY';
  }

  private reset(): void {
    this.runSubmitted = false;
    this.runStartTime = performance.now();
    this.waveInfo = null;
    this.lastBossPhase = 0;
    this.rewardedChapters.clear();
    this.playerPos.set(0, PLAYER_EYE, 14);
    this.playerVel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = 0;
    this.onGround = false;
    this.maxHp = 100 + 15 * this.skills.vital_core;
    this.hp = this.maxHp;
    this.dashCooldown = 0;
    this.ammoRegenTimer = 0;
    this.score = 0;
    this.deadTimer = 0;
    this.spawnGrace = 1.6;
    this.sprinting = false;
    this.hasPowerup = false;
    this.accumulator = 0;

    this.input.clearHeldInputs();
    this.weapons.reset();
    this.enemies.reset();
    this.pickups.reset();
    this.effects.reset();
    this.waves.reset();
    this.ghosts.reset();
    this.hud.resetLeaderboards();
    this.hud.setSkills(this.skills);
    this.hud.setBossPhase(0);
    this.hud.setPowerup('');

    // Weapon unlocks arrive with chapter 1/3; only health is available at the start.
    this.pickups.spawn('health', 6, 6);
    this.pickups.spawn('health', -6, -6);

    this.syncHud();
    this.applyCameraTransform();
  }

  private loop(timeMs: number): void {
    requestAnimationFrame((t) => this.loop(t));

    const time = timeMs / 1000;
    if (!Number.isFinite(time)) this.lastTime = 0;
    const rawDt = this.lastTime === 0 ? 0 : time - this.lastTime;
    this.lastTime = Number.isFinite(time) ? time : 0;
    const frameDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, MAX_FRAME_DT) : 0;
    if (!Number.isFinite(this.accumulator) || this.accumulator < 0) this.accumulator = 0;
    this.updateFps(frameDt);

    if (this.state === 'playing') {
      // Runs with or without pointer lock so keyboard-only fallback stays playable.
      this.accumulator = Math.min(MAX_FRAME_DT, this.accumulator + frameDt);
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 6) {
        this.fixedUpdate(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps += 1;
      }
      if (steps === 6) this.accumulator = 0;
      this.effects.update(frameDt);
    } else if (this.state === 'dead') {
      if (this.deadTimer > 0) {
        this.deadTimer = Math.max(0, this.deadTimer - frameDt);
        this.hud.updateDeathCountdown(this.deadTimer);
        if (this.deadTimer === 0 && !this.runSubmitted) {
          this.runSubmitted = true;
          this.hud.setDeathReady();
          if (this.campaignMode === 'coop') this.coop.setPhase('defeat', this.lastBossPhase);
          void this.submitResults('defeat');
        }
      }
      this.effects.update(frameDt);
    } else if (this.state === 'victory') {
      this.effects.update(frameDt);
      if (!this.runSubmitted) {
        this.runSubmitted = true;
        void this.submitResults('victory');
      }
    } else if (this.state === 'menu') {
      // Paused runs keep the live camera/position; only the menu orbits.
      this.idleCamera(time);
    }

    const dt = frameDt;
    this.hud.update(dt);
    this.weapons.update(dt, Math.hypot(this.playerVel.x, this.playerVel.z) > 0.5, this.sprinting);
    this.applyCameraTransform();

    // Sprint FOV kick + recoil shake applied after base transform.
    const targetFov = this.state === 'playing' && this.sprinting && this.input.pointerLocked ? 85 : 75;
    this.effects.applyCameraShake(targetFov, dt);

    this.world.tick(frameDt);
    this.coop.tick(frameDt);
    this.updateHurtOverlay();
    this.world.render();
  }

  private idleCamera(time: number): void {
    // Slow orbiting camera in menu for a nice backdrop.
    const r = 18;
    const a = time * 0.08 + Math.PI * 0.7;
    this.playerPos.set(Math.cos(a) * r, 4.5, Math.sin(a) * r);
    this.yaw = a + Math.PI * 0.92;
    this.pitch = -0.18 + Math.sin(time * 0.4) * 0.02;
  }

  private fixedUpdate(dt: number): void {
    this.sanitizePlayerState();
    this.input.beginTick();
    this.spawnGrace = Math.max(0, this.spawnGrace - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.regenAmmo(dt);
    this.handleWeaponSwitch();
    this.updatePlayer(dt);
    this.handleShooting();
    this.updateEnemies(dt);
    this.updatePickups(dt);
    this.coop.updateSnapshot({
      x: this.playerPos.x,
      y: this.playerPos.y,
      z: this.playerPos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      hp: this.hp,
      weapon: this.weapons.currentState.def.name,
      ammo: this.weapons.currentState.ammo,
    });
    this.syncHud();
  }

  private handleWeaponSwitch(): void {
    const next = this.input.consumeWeaponSwitch(this.weapons.current);
    if (next && this.weapons.switchTo(next)) this.syncWeaponHud();
  }

  private updatePlayer(dt: number): void {
    // Mouse look (sanitized: a bad input packet can never poison the simulation).
    const lookX = Number.isFinite(this.input.lookX) ? this.input.lookX : 0;
    const lookY = Number.isFinite(this.input.lookY) ? this.input.lookY : 0;
    const sensitivity = 0.0022;
    this.yaw -= lookX * sensitivity;
    this.pitch -= lookY * sensitivity;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));

    // Movement input axes: z=-1 means forward.
    const move = this.input.moveAxes();
    const moveX = Number.isFinite(move.x) ? move.x : 0;
    const moveZ = Number.isFinite(move.z) ? move.z : 0;
    this.sprinting = this.input.wantsSprint() && moveZ < -0.1 && this.onGround;
    const speed = (this.sprinting ? SPRINT_SPEED : WALK_SPEED) * (1 + this.skills.swiftness * 0.08);

    // Convert wish direction from view space into world space.
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const forwardX = -sinY;
    const forwardZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let wishX = rightX * moveX + forwardX * (-moveZ);
    let wishZ = rightZ * moveX + forwardZ * (-moveZ);
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.0001) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const targetVx = wishX * speed;
    const targetVz = wishZ * speed;
    const accel = this.onGround ? 40 : 14;
    this.playerVel.x += (targetVx - this.playerVel.x) * Math.min(1, accel * dt);
    this.playerVel.z += (targetVz - this.playerVel.z) * Math.min(1, accel * dt);

    if (wishLen === 0 && this.onGround) {
      const damp = Math.exp(-14 * dt);
      this.playerVel.x *= damp;
      this.playerVel.z *= damp;
    }

    // DASH skill: Q applies an impulse along the wish (or facing) direction.
    if (this.input.consumeJustPressed('KeyQ') && this.skills.dash > 0 && this.dashCooldown <= 0) {
      const dashX = wishLen > 0.0001 ? wishX : forwardX;
      const dashZ = wishLen > 0.0001 ? wishZ : forwardZ;
      const impulse = 9 + 4 * this.skills.dash;
      this.playerVel.x += dashX * impulse;
      this.playerVel.z += dashZ * impulse;
      this.dashCooldown = Math.max(1.2, 4 - this.skills.dash * 0.9);
      this.audio.playJump();
      this.hud.showPickup(`DASH · ${this.dashCooldown.toFixed(1)}S`);
    }

    // Clamp horizontal speed so stacked impulses can never cause a teleport.
    const horizontalSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (horizontalSpeed > 45) {
      const scale = 45 / horizontalSpeed;
      this.playerVel.x *= scale;
      this.playerVel.z *= scale;
    }

    if (this.input.wantsJump() && this.onGround) {
      this.playerVel.y = JUMP_SPEED;
      this.onGround = false;
      this.audio.playJump();
    }

    // Gravity + integrate.
    this.playerVel.y -= GRAVITY * dt;
    this.playerPos.x += this.playerVel.x * dt;
    this.playerPos.y += this.playerVel.y * dt;
    this.playerPos.z += this.playerVel.z * dt;

    // Ground
    if (this.playerPos.y <= PLAYER_EYE) {
      this.playerPos.y = PLAYER_EYE;
      this.playerVel.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // World collision; fall back to the pre-collision position if resolution fails.
    const prevX = this.playerPos.x;
    const prevZ = this.playerPos.z;
    const resolved = this.world.resolveCircle(prevX, prevZ, PLAYER_RADIUS);
    if (Number.isFinite(resolved.x) && Number.isFinite(resolved.z)) {
      this.playerPos.x = resolved.x;
      this.playerPos.z = resolved.z;
    } else {
      this.playerPos.x = prevX;
      this.playerPos.z = prevZ;
    }

    const padForce = this.world.tryJumpPad(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    if (padForce !== null) {
      this.playerVel.y = padForce;
      this.onGround = false;
      this.audio.playJump();
      this.hud.showPickup('JUMP PAD');
    }

    // Last-resort NaN guard so a bad frame can never poison the simulation.
    if (!Number.isFinite(this.playerPos.x) || !Number.isFinite(this.playerPos.y) || !Number.isFinite(this.playerPos.z)) {
      this.playerPos.set(0, PLAYER_EYE, 14);
      this.playerVel.set(0, 0, 0);
    }
  }

  private handleShooting(): void {
    const result = this.weapons.tryFire(this.input.mouseDown, this.input.justPressedMouse);
    if (result.justClickedEmpty) {
      this.audio.playEmpty();
      this.syncWeaponHud();
      return;
    }
    if (!result.fired) return;

    const def = this.weapons.currentState.def;
    this.effects.addScreenShake(def.screenShake);

    const muzzleWorld = this.weapons.getMuzzleWorldPosition(this.tmpVecA.clone());
    this.effects.muzzleFlash(muzzleWorld, def.color);

    let shot: ShotResult = { hit: false, kill: false };
    if (def.id === 'cannon') {
      this.fireCannon(def.damage, def.projectileSpeed ?? 38);
      // Rockets only score on impact; count as a "hit" for hitmarker when detonating later.
    } else {
      shot = this.fireHitscan(def);
    }

    if (shot.hit) this.hud.flashHitmarker(shot.kill);
    this.syncWeaponHud();
  }

  private getAimDirection(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, -1);
    this.camEuler.set(this.pitch, this.yaw, 0);
    out.applyEuler(this.camEuler);
    return out.normalize();
  }

  private fireHitscan(def: { id: WeaponId; damage: number; pellets?: number; spread: number; knockback: number; color: number }): ShotResult {
    const pellets = def.pellets ?? 1;
    this.world.camera.getWorldPosition(this.tmpVecB);
    let anyHit = false;
    let anyKill = false;

    for (let i = 0; i < pellets; i++) {
      const dir = this.getAimDirection(this.tmpDir);
      // Random spread
      dir.x += (Math.random() - 0.5) * def.spread;
      dir.y += (Math.random() - 0.5) * def.spread;
      dir.z += (Math.random() - 0.5) * def.spread;
      dir.normalize();

      const enemyHit = this.enemies.hitscan(this.tmpVecB, dir, 140);
      const staticHit = this.rayStatic(this.tmpVecB, dir);

      const enemyDist = enemyHit ? enemyHit.distance : Infinity;
      const staticDist = staticHit ? staticHit.t : Infinity;

      // Muzzle/tracer start offset near the viewmodel muzzle (reuses scratch vectors).
      this.muzzleOffset.copy(this.viewOffset).applyEuler(this.camEuler);
      this.tracerStart.copy(this.tmpVecB).add(this.muzzleOffset);

      if (enemyHit && enemyDist <= staticDist) {
        this.knockDir.copy(dir);
        this.knockDir.y = 0;
        if (this.knockDir.lengthSq() < 0.0001) this.knockDir.set(0, 0, -1);
        this.knockDir.normalize();

        const res = this.enemies.applyDamage(
          enemyHit.enemy,
          def.damage * this.damageMultiplier(),
          this.knockDir,
          def.knockback,
        );
        if (res.hit) {
          anyHit = true;
          this.effects.bloodBurst(res.point);
          this.hitNormal.copy(dir).multiplyScalar(-1);
          this.effects.impactSparks(res.point, this.hitNormal, def.id === 'shotgun' ? 0xffc98a : 0xffe6b0);
          this.audio.playHit();
          if (res.killed) {
            anyKill = true;
            this.score += res.score;
            this.audio.playKill();
            this.pickups.maybeDropFromEnemy(enemyHit.enemy.mesh.position.x, enemyHit.enemy.mesh.position.z);
          }
        }
        this.effects.spawnBulletTracer(this.tracerStart, enemyHit.point, def.color);
      } else if (staticHit) {
        this.hitPoint.copy(this.tmpVecB).addScaledVector(dir, staticHit.t);
        this.effects.impactSparks(this.hitPoint, staticHit.normal, 0xffe8b0);
        this.effects.spawnBulletTracer(this.tracerStart, this.hitPoint, def.color);
      } else {
        this.tracerEnd.copy(this.tmpVecB).addScaledVector(dir, 70);
        this.effects.spawnBulletTracer(this.tracerStart, this.tracerEnd, def.color);
      }
    }

    return { hit: anyHit, kill: anyKill };
  }

  private rayStatic(origin: THREE.Vector3, dir: THREE.Vector3): { t: number; normal: THREE.Vector3 } | null {
    let bestT = Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestNz = 0;

    // Floor
    if (dir.y < -0.0001) {
      const t = -origin.y / dir.y;
      if (t > 0) {
        bestT = t;
        bestNx = 0; bestNy = 1; bestNz = 0;
      }
    }

    // Arena walls + props (AABBs)
    for (const b of this.world.colliders) {
      const hit = this.rayAabb(origin, dir, b.minX, b.maxX, 0, b.height, b.minZ, b.maxZ);
      if (hit && hit.t > 0 && hit.t < bestT) {
        bestT = hit.t;
        bestNx = hit.nx; bestNy = hit.ny; bestNz = hit.nz;
      }
    }

    if (!Number.isFinite(bestT)) return null;
    return { t: bestT, normal: this.upNormal.set(bestNx, bestNy, bestNz) };
  }

  private rayAabb(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    minX: number, maxX: number,
    minY: number, maxY: number,
    minZ: number, maxZ: number,
  ): { t: number; nx: number; ny: number; nz: number } | null {
    let tmin = -Infinity;
    let tmax = Infinity;
    let nx = 0; let ny = 0; let nz = 0;

    // X slab
    if (Math.abs(dir.x) < 0.0001) {
      if (origin.x < minX || origin.x > maxX) return null;
    } else {
      const inv = 1 / dir.x;
      let t1 = (minX - origin.x) * inv;
      let t2 = (maxX - origin.x) * inv;
      let n1x = -1, n1y = 0, n1z = 0;
      let n2x = 1, n2y = 0, n2z = 0;
      if (t1 > t2) { let tmp = t1; t1 = t2; t2 = tmp; tmp = n1x; n1x = n2x; n2x = tmp; tmp = n1y; n1y = n2y; n2y = tmp; tmp = n1z; n1z = n2z; n2z = tmp; }
      if (t1 > tmin) { tmin = t1; nx = n1x; ny = n1y; nz = n1z; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    // Y slab
    if (Math.abs(dir.y) < 0.0001) {
      if (origin.y < minY || origin.y > maxY) return null;
    } else {
      const inv = 1 / dir.y;
      let t1 = (minY - origin.y) * inv;
      let t2 = (maxY - origin.y) * inv;
      let n1x = 0, n1y = -1, n1z = 0;
      let n2x = 0, n2y = 1, n2z = 0;
      if (t1 > t2) { let tmp = t1; t1 = t2; t2 = tmp; tmp = n1x; n1x = n2x; n2x = tmp; tmp = n1y; n1y = n2y; n2y = tmp; tmp = n1z; n1z = n2z; n2z = tmp; }
      if (t1 > tmin) { tmin = t1; nx = n1x; ny = n1y; nz = n1z; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    // Z slab
    if (Math.abs(dir.z) < 0.0001) {
      if (origin.z < minZ || origin.z > maxZ) return null;
    } else {
      const inv = 1 / dir.z;
      let t1 = (minZ - origin.z) * inv;
      let t2 = (maxZ - origin.z) * inv;
      let n1x = 0, n1y = 0, n1z = -1;
      let n2x = 0, n2y = 0, n2z = 1;
      if (t1 > t2) { let tmp = t1; t1 = t2; t2 = tmp; tmp = n1x; n1x = n2x; n2x = tmp; tmp = n1y; n1y = n2y; n2y = tmp; tmp = n1z; n1z = n2z; n2z = tmp; }
      if (t1 > tmin) { tmin = t1; nx = n1x; ny = n1y; nz = n1z; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    const t = tmin >= 0 ? tmin : tmax;
    if (t < 0) return null;
    return { t, nx, ny, nz };
  }

  private fireCannon(damage: number, speed: number): void {
    this.world.camera.getWorldPosition(this.tmpVecB);
    this.getAimDirection(this.tmpDir);
    this.tmpVecB.addScaledVector(this.tmpDir, 0.8);
    this.tmpVecB.y -= 0.05;
    // spawnProjectileFromPlayer copies values into projectile state.
    this.enemies.spawnProjectileFromPlayer(this.tmpVecB, this.tmpDir, speed, damage * this.damageMultiplier());
  }

  private updateEnemies(dt: number): void {
    this.waves.update(dt, this.playerPos);

    this.enemies.update(dt, this.playerPos, (damage, sourceX, sourceZ) => {
      if (this.spawnGrace > 0) return;
      this.damagePlayer(damage, sourceX, sourceZ);
    });

    this.enemies.updatePlayerProjectiles(dt, (pos, damage) => {
      this.effects.explosion(pos);
      this.audio.playExplosion();

      const result = this.enemies.applyExplosion(
        pos,
        (WEAPONS.cannon.explosionRadius ?? 4.5) + this.skills.blast_radius * 0.8,
        damage * this.damageMultiplier(),
        WEAPONS.cannon.knockback,
      );
      for (const kill of result.bossKills) this.onBossKilled(kill);

      if (result.hits > 0) {
        this.hud.flashHitmarker(result.kills > 0);
        if (result.kills > 0) this.audio.playKill();
        this.score += result.score;
      }

      // Rocket splash can hurt the player even when no enemy was hit.
      const dx = pos.x - this.playerPos.x;
      const dz = pos.z - this.playerPos.z;
      const dy = pos.y - (this.playerPos.y - 0.4);
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 3.2) this.damagePlayer(Math.max(5, Math.round(28 * (1 - d / 3.2))), pos.x, pos.z);

      for (let i = 0; i < result.kills; i++) {
        this.pickups.maybeDropFromEnemy(pos.x + (Math.random() - 0.5) * 2, pos.z + (Math.random() - 0.5) * 2);
      }
    });
  }

  private damagePlayer(amount: number, sourceX?: number, sourceZ?: number): void {
    if (this.state !== 'playing') return;
    this.hp -= amount;

    // Knock the player away from the damage source (touch attacks / spits).
    if (sourceX !== undefined && sourceZ !== undefined) {
      let dx = this.playerPos.x - sourceX;
      let dz = this.playerPos.z - sourceZ;
      const len = Math.hypot(dx, dz);
      if (len > 0.001) {
        dx /= len;
        dz /= len;
        const push = Math.min(4, amount * 0.12);
        this.playerVel.x += dx * push;
        this.playerVel.z += dz * push;
      }
    }

    this.effects.addHurt(0.5);
    this.effects.addScreenShake(0.18);
    this.audio.playHurt();
    this.syncHud();
    if (this.hp <= 0) {
      this.hp = 0;
      this.killPlayer();
    }
  }

  private killPlayer(): void {
    if (this.state !== 'playing') return;
    this.state = 'dead';
    this.deadTimer = 1.0;
    this.hud.showDeath(this.waves.wave, this.score, this.deadTimer);
    // Release the cursor so the result boards and restart button are usable.
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private restartRun(): void {
    this.reset();
    if (this.campaignMode === 'coop') {
      this.coop.setPhase('playing', 0);
      this.coop.broadcastEvent('run_start');
    }
    this.state = 'playing';
    this.hud.showPlaying();
    this.input.requestLock();
  }

  private updatePickups(dt: number): void {
    this.pickups.update(dt, this.playerPos, (pickup) => {
      if (pickup.kind === 'sunforged') {
        this.hasPowerup = true;
        this.hp = Math.min(this.maxHp, this.hp + 25);
        this.hud.setPowerup('SUNFORGED CORE');
        this.hud.showPickup('EXCLUSIVE: SUNFORGED CORE · DAMAGE +30%');
        this.audio.playPickup();
        this.syncHud();
        return;
      }
      if (pickup.kind === 'shotgun' && !this.weapons.unlocked.shotgun) {
        this.hud.showPickup('SHOTGUN UNLOCKS IN CH 1');
        return;
      }
      if (pickup.kind === 'cannon' && !this.weapons.unlocked.cannon) {
        this.hud.showPickup('CANNON UNLOCKS IN CH 3');
        return;
      }
      if (pickup.kind === 'health') {
        this.hp = Math.min(this.hp + 25, this.maxHp);
      } else if (pickup.kind === 'shotgun') {
        this.weapons.addAmmo('shotgun', 8);
      } else if (pickup.kind === 'cannon') {
        this.weapons.addAmmo('cannon', 3);
      }
      this.hud.showPickup(pickup.label);
      this.audio.playPickup();
      this.syncHud();
    });
  }

  private applyCameraTransform(): void {
    const cam = this.world.camera;
    cam.position.copy(this.playerPos);
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  private onBossKilled(kill: { kind: EnemyKind; name: string; x: number; z: number }): void {
    if (!this.waveInfo?.boss || this.waveInfo.boss !== kill.kind) return;
    if (kill.kind === 'pharaoh_dreadnought') {
      if (!this.hasPowerup) {
        this.pickups.spawn('sunforged', kill.x, kill.z);
        this.hud.showPickup('DREADNOUGHT DOWN · CLAIM THE CORE');
      }
    } else if (kill.kind === 'sun_engine_titan') {
      if (this.campaignMode === 'coop') this.coop.setPhase('victory', this.lastBossPhase);
      this.victory();
    }
  }

  private victory(): void {
    if (this.state !== 'playing') return;
    this.state = 'victory';
    this.hud.showVictory(this.waves.wave, this.score);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private async submitResults(outcome: 'victory' | 'defeat'): Promise<void> {
    void outcome;
    const region = (localStorage.getItem('sam-arena-region') as RegionCode | null) ?? 'AP-South';
    const handle = localStorage.getItem('sam-arena-handle') ?? 'Guest';
    let storedTeam: string[] = [];
    try {
      storedTeam = JSON.parse(localStorage.getItem('sam-arena-team') ?? '[]') as string[];
    } catch {
      storedTeam = [];
    }
    const remoteTeam = this.coop.state?.players
      .filter((p) => p.id !== this.coop.selfId)
      .map((p) => p.handle) ?? [];
    const team = this.matchMode === 'team' && remoteTeam.length ? remoteTeam : storedTeam;
    const base = {
      handle,
      arena_id: 'sam-campaign',
      score: this.score,
      waves_cleared: this.waves.wave,
      duration_ms: Math.max(0, Math.round(performance.now() - this.runStartTime)),
    };

    // Game Over and Victory both show all four boards: Solo/Team × Regional/Worldwide.
    for (const mode of ['solo', 'team'] as const) {
      const members = mode === 'solo' ? [] : team.length ? team : [handle];
      const scopes: LeaderboardScope[] = ['regional', 'worldwide'];
      for (const scope of scopes) {
        try {
          await submitRun({ ...base, mode, scope, region, team_members: members });
        } catch {
          // Duplicate/API failures still fall through to a board refresh.
        }
        try {
          const rows = await fetchLeaderboard({ arena_id: 'sam-campaign', mode, scope, region });
          this.hud.setLeaderboard(mode, scope, rows);
        } catch {
          this.hud.setLeaderboard(mode, scope, []);
        }
      }
    }
  }

  private sanitizePlayerState(): void {
    if (!Number.isFinite(this.playerPos.x) || !Number.isFinite(this.playerPos.y) || !Number.isFinite(this.playerPos.z)) {
      this.playerPos.set(0, PLAYER_EYE, 14);
    }
    if (!Number.isFinite(this.playerVel.x) || !Number.isFinite(this.playerVel.y) || !Number.isFinite(this.playerVel.z)) {
      this.playerVel.set(0, 0, 0);
    }
    if (!Number.isFinite(this.yaw)) this.yaw = Math.PI;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
    if (!Number.isFinite(this.accumulator) || this.accumulator < 0) this.accumulator = 0;
  }

  private damageMultiplier(): number {
    return this.hasPowerup ? 1.3 : 1;
  }

  private regenAmmo(dt: number): void {
    const rank = this.skills.ammo_regen + (this.hasPowerup ? 1 : 0);
    if (rank <= 0) {
      this.ammoRegenTimer = 0;
      return;
    }
    this.ammoRegenTimer += dt;
    const interval = Math.max(1.2, 4.2 - rank * 0.7);
    if (this.ammoRegenTimer < interval) return;
    this.ammoRegenTimer -= interval;
    if (this.weapons.unlocked.shotgun) this.weapons.addAmmo('shotgun', 2);
    if (this.weapons.unlocked.cannon) this.weapons.addAmmo('cannon', 1);
  }

  private applyChapterRewards(chapter: number): void {
    if (this.rewardedChapters.has(chapter)) return;
    this.rewardedChapters.add(chapter);
    const rewards = rewardsForChapter(chapter);
    const chapterDef = CHAPTERS[Math.max(0, Math.min(CHAPTERS.length - 1, chapter - 1))];
    if (rewards.weapon && this.weapons.unlock(rewards.weapon)) {
      this.hud.showPickup(`${rewards.weapon.toUpperCase()} UNLOCKED · ${chapterDef.title}`);
      this.syncWeaponHud();
    }
    const skillId: SkillId | undefined = rewards.skill;
    if (skillId && grantSkill(this.skills, skillId)) {
      const rank = this.skills[skillId];
      this.hud.showPickup(`${skillId.replace(/_/g, ' ').toUpperCase()} RANK ${rank}`);
      if (skillId === 'vital_core') {
        const oldMax = this.maxHp;
        this.maxHp = 100 + 15 * rank;
        this.hp = Math.min(this.maxHp, this.hp + (this.maxHp - oldMax));
      }
      this.hud.setSkills(this.skills);
    }
  }

  private enterLobby(config: LobbyConfig): void {
    this.audio.ensure();
    this.lobbyConfig = config;
    localStorage.setItem('sam-arena-handle', config.handle);
    localStorage.setItem('sam-arena-region', config.region);
    localStorage.setItem('sam-arena-team', JSON.stringify(config.teamMembers));
    this.lobby.show();
    if (config.mode === 'coop') {
      this.campaignMode = 'coop';
      this.matchMode = 'team';
      this.coop.connect(config);
      this.lobby.setStatus(`Connecting to ${config.roomCode} (${config.region})...`);
    } else {
      this.coop.disconnect();
      this.campaignMode = 'solo';
      this.matchMode = 'solo';
      this.lobby.setStatus('Solo Story ready. Press LAUNCH to begin.');
      this.lobby.setRoom(null, '');
    }
  }

  private launchFromLobby(): void {
    const config = this.lobbyConfig ?? this.lobby.config();
    const useCoop = config.mode === 'coop' && this.coop.status === 'connected' && this.coop.selfId !== '';
    this.campaignMode = useCoop ? 'coop' : 'solo';
    this.matchMode = useCoop ? 'team' : 'solo';
    if (useCoop) {
      this.coop.setPhase('playing', 0);
      this.coop.broadcastEvent('run_start');
    } else {
      this.coop.disconnect();
      this.lobby.setStatus('Room unavailable — Solo Story fallback engaged.');
    }
    this.lobby.hide();
    this.audio.ensure();
    this.input.requestLock();
    this.startGame();
  }

  private returnToMenu(): void {
    this.coop.disconnect();
    this.campaignMode = 'solo';
    this.matchMode = 'solo';
    this.lobbyConfig = null;
    this.lobby.hide();
    this.lobby.setRoom(null, '');
    this.ghosts.reset();
    this.state = 'menu';
    this.hud.showMenu();
  }

  private onRoomState(state: RoomState): void {
    this.lobby.setRoom(state, this.coop.selfId);
    this.ghosts.update(state.players, this.coop.selfId);
    if (state.bossPhase !== this.lastBossPhase) {
      this.lastBossPhase = state.bossPhase;
      this.hud.setBossPhase(state.bossPhase);
    }
    if (this.campaignMode !== 'coop') return;

    if (state.phase === 'playing' || state.phase === 'boss') {
      if (this.state === 'victory' || this.state === 'dead') {
        this.restartRun();
      } else if (this.state === 'menu' || this.state === 'paused') {
        this.lobby.hide();
        this.startGame();
      }
    } else if (state.phase === 'victory' && this.state === 'playing') {
      this.victory();
    } else if (state.phase === 'defeat' && this.state === 'playing') {
      this.hp = 0;
      this.killPlayer();
    }
  }

  private onRoomStatus(status: 'offline' | 'connecting' | 'connected' | 'error', message?: string): void {
    if (status === 'connecting') {
      this.lobby.setStatus('Opening room connection...');
    } else if (status === 'connected') {
      this.lobby.setStatus('Connected. Mark READY, then LAUNCH when the squad is set.');
    } else if ((status === 'error' || status === 'offline') && this.lobbyConfig?.mode === 'coop' && this.state !== 'playing') {
      this.coop.disconnect();
      this.campaignMode = 'solo';
      this.matchMode = 'solo';
      this.lobby.setRoom(null, '');
      this.lobby.setStatus(`${message ?? 'Room unavailable'} — Solo Story fallback ready.`);
    }
  }

  private syncHud(): void {
    this.hud.setHP(this.hp, this.maxHp);
    this.hud.setWave(this.waves.wave);
    this.hud.setScore(this.score);
    this.syncWeaponHud();
  }

  private syncWeaponHud(): void {
    const state = this.weapons.currentState;
    this.hud.setWeapon(state.def.name, state.ammo);
    this.hud.setActiveSlot(state.def.slot);
    this.hud.setSlotEmpty(2, !this.weapons.unlocked.shotgun || this.weapons.states.shotgun.ammo === 0);
    this.hud.setSlotEmpty(3, !this.weapons.unlocked.cannon || this.weapons.states.cannon.ammo === 0);
  }

  private ensureFpsEl(): void {
    if (this.fpsEl) return;
    this.fpsEl = document.createElement('div');
    this.fpsEl.id = 'fps-counter';
    this.fpsEl.style.cssText = [
      'position:fixed',
      'top:10px',
      'right:10px',
      'z-index:30',
      'padding:4px 8px',
      'background:rgba(0,0,0,0.55)',
      'color:#d7ff9a',
      'font:12px/1.2 monospace',
      'border:1px solid rgba(215,255,154,0.35)',
      'pointer-events:none',
      'display:none',
      'white-space:pre',
    ].join(';');
    document.body.appendChild(this.fpsEl);
  }

  private updateFps(dt: number): void {
    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fpsValue = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      if (this.showFps && this.fpsEl) {
        const activeParticles = this.effects.activeParticleCount;
        const activeTracers = this.effects.activeTracerCount;
        this.fpsEl.textContent = `${this.fpsValue} fps\nP ${activeParticles}/80  T ${activeTracers}/24`;
      }
    }
  }

  private updateHurtOverlay(): void {
    let el = document.getElementById('hurt-vignette');
    if (!el) {
      el = document.createElement('div');
      el.id = 'hurt-vignette';
      el.style.cssText = [
        'position:fixed',
        'inset:0',
        'pointer-events:none',
        'z-index:9',
        'background:radial-gradient(ellipse at center, rgba(255,0,0,0) 30%, rgba(120,0,0,0.7) 100%)',
        'opacity:0',
        'transition:opacity 0.05s linear',
      ].join(';');
      document.body.appendChild(el);
    }
    el.style.opacity = String(Math.min(1, this.effects.getHurtIntensity()) * 0.8);
  }
}
