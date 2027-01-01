import * as THREE from 'three';
import {
  fetchLeaderboard,
  submitRun,
  type GameMode as LeaderboardMode,
  type RunMetadata,
  type RegionCode,
} from '../api/leaderboard.ts';
import { AudioManager, type MusicMode } from './audio.ts';
import { Effects } from './effects.ts';
import { EnemyManager, type BossKill, type DamageInfo, type EnemyCue } from './enemies.ts';
import { GhostManager } from './ghosts.ts';
import { HUD, type CompassThreat } from './hud.ts';
import { Input } from './input.ts';
import { Lobby } from './lobby.ts';
import { CoopClient, type LobbyConfig, type RoomEvent, type RoomState } from './networking.ts';
import { PickupManager } from './pickups.ts';
import { QuipEngine, squadCallsign } from './quips.ts';
import { SquadManager, accentForHandle, type ReviveStatus } from './squad.ts';
import { RunStats } from './stats.ts';
import { AdaptiveDirector, type DirectorOutput } from './director.ts';
import {
  CHAPTERS,
  ENEMY_DEFS,
  grantSkill,
  loadSkills,
  rewardsForChapter,
  type SkillId,
} from './campaign.ts';
import {
  FIXED_DT,
  GRAVITY,
  clamp,
  JUMP_SPEED,
  MAX_FRAME_DT,
  PLAYER_EYE,
  PLAYER_RADIUS,
  SPRINT_SPEED,
  WALK_SPEED,
  WEAPONS,
  WEAPON_ORDER,
  type WeaponId,
} from './types.ts';
import type { WaveInfo } from './waves.ts';
import { WeaponSystem, type FireResult } from './weapons.ts';
import { WaveManager } from './waves.ts';
import { World, resolveMapConfig, type DestructionEvent } from './world.ts';
import { THEME_ORDER, THEMES, resolveTheme, themeForChapter, type VisualPreset } from './theme.ts';

interface ShotResult {
  hit: boolean;
  kill: boolean;
  crit: boolean;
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
  private director = new AdaptiveDirector();
  private directorReport: DirectorOutput = this.director.evaluate();
  private stats = new RunStats();
  private quips = new QuipEngine();
  private squad = new SquadManager();
  private accent = 0x4fd6ff;
  private audioStarted = false;
  private lastMusicMode = '';
  private lowHpQuipActive = false;
  private reviveStatus: ReviveStatus | null = null;
  private manualPreset = false;
  private altActive = false;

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
  private shield = 40;
  private maxShield = 40;
  private shieldDelay = 0;
  private stamina = 1;
  private staminaRegenDelay = 0;
  private sprintLocked = false;
  private readonly compassThreats: CompassThreat[] = [];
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
  // Tracers and rockets originate from the real viewmodel muzzle (sampled at fire time).
  private readonly tracerStart = new THREE.Vector3();
  private readonly tracerEnd = new THREE.Vector3();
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
  private preset: VisualPreset = resolveTheme(localStorage.getItem('sam-arena-preset'));
  private readability = true;
  private overchargeTimer = 0;
  private readonly pendingExplosions: Array<{ x: number; z: number; depth: number }> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.world = new World(canvas, resolveMapConfig(1337, this.preset));
    this.world.setReadability(this.readability);
    this.audio = new AudioManager();
    this.input = new Input(canvas, (locked) => this.onPointerLockChange(locked));
    this.hud = new HUD();
    this.effects = new Effects(this.world.scene, this.world.camera, (x, z) => this.world.groundHeightAt(x, z));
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

    const handle = localStorage.getItem('sam-arena-handle') ?? 'RANGER';
    this.accent = accentForHandle(handle);
    this.quips.callsign = squadCallsign(handle);
    this.quips.onRadioCue = () => this.audio.playRadio();
    this.quips.onQuip = (line, callsign) => this.hud.showQuip(line, callsign);

    this.hud.bindStart(() => this.beginSoloStory());
    this.hud.bindLobby(() => {
      this.ensureAudio();
      this.lobby.show();
    });
    this.hud.bindDeathRestart(() => this.restartRun());
    this.hud.bindVictoryRestart(() => this.restartRun());
    this.hud.bindRadioMute(() => {
      this.hud.setRadioMuted(this.quips.toggleMute());
    });
    this.hud.bindAudioChange((levels) => {
      this.audio.setVolumes(levels.master, levels.sfx, levels.music);
      this.audio.setMuted(levels.muted);
    });
    this.bindThemeButtons();

    this.bindWaveCallbacks();
    this.bindEnemyCues();

    this.coop.onState = (state) => this.onRoomState(state);
    this.coop.onStatus = (status, message) => this.onRoomStatus(status, message);
    this.coop.onEvent = (event) => this.onRoomEvent(event);

    // Click on the canvas also acquires pointer lock / starts the game
    canvas.addEventListener('click', () => {
      if (this.state === 'dead' && this.deadTimer <= 0) {
        this.restartRun();
        return;
      }
      if (!this.input.pointerLocked && this.state !== 'dead') {
        this.ensureAudio();
        this.input.requestLock();
        if (this.state === 'menu') this.beginSoloStory();
        else if (this.state === 'paused') {
          this.state = 'playing';
          this.hud.showPlaying();
        }
      }
    });

    // Optional FPS counter (toggle with F3); readability toggle with R.
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.showFps = !this.showFps;
        this.ensureFpsEl();
        if (this.fpsEl) this.fpsEl.style.display = this.showFps ? 'block' : 'none';
      }
      if (e.code === 'KeyR' && (this.state === 'playing' || this.state === 'paused')) {
        this.setReadability(!this.readability);
      }
      if (e.code === 'KeyV' && this.state === 'playing') {
        this.hud.setRadioMuted(this.quips.toggleMute());
      }
    });

    this.syncTheme();
    this.syncHud();
    this.hud.showMenu();
    this.applyCameraTransform();

    // Opt-in verification handle for local diagnostics (`?debug=1`); inert in normal play.
    if (new URLSearchParams(window.location.search).has('debug')) {
      (window as unknown as { __samArena?: Game }).__samArena = this;
    }

    requestAnimationFrame((t) => this.loop(t));
  }

  private ensureAudio(): void {
    this.audio.ensure();
    this.audioStarted = true;
    this.updateMusic();
  }

  private updateMusic(): void {
    if (!this.audioStarted) return;
    this.updateAmbienceMix();
    let mode: MusicMode = 'lobby';
    if (this.state === 'playing') {
      if (this.enemies.bossStatus || this.lastBossPhase > 0) mode = 'boss';
      else if (this.directorReport.pressure === 'surge' || this.directorReport.intensity > 0.72) mode = 'surge';
      else mode = 'wave';
    }
    if (mode === this.lastMusicMode) return;
    this.lastMusicMode = mode;
    this.audio.startMusic(mode);
  }

  /** Keeps the procedural horror/voice layer reactive to combat pressure and boss dread. */
  private updateAmbienceMix(): void {
    let intensity = 0.24;
    let dread = 0.18;
    if (this.state === 'playing') {
      const report = this.directorReport;
      const boss = this.enemies.bossStatus;
      const alive = Math.min(1, this.enemies.aliveCount / 14);
      const hpFrac = this.maxHp > 0 ? clamp(this.hp / this.maxHp, 0, 1) : 1;
      intensity = 0.3 + report.intensity * 0.3 + alive * 0.22 + (boss ? 0.18 : 0);
      dread =
        (this.world.map.preset === 'horror' ? 0.32 : 0.08) +
        report.intensity * 0.16 +
        (1 - hpFrac) * 0.18 +
        (boss ? 0.26 + boss.phase * 0.1 + (1 - boss.hp / Math.max(1, boss.maxHp)) * 0.14 : 0);
    } else if (this.state === 'dead') {
      intensity = 0.42;
      dread = 0.9;
    } else if (this.state === 'victory') {
      intensity = 0.25;
      dread = 0.12;
    } else if (this.state === 'paused') {
      intensity = 0.2;
      dread = 0.3;
    }
    this.audio.setAmbience(clamp(intensity, 0, 1), clamp(dread, 0, 1));
  }

  private syncTheme(): void {
    document.body.dataset.theme = this.preset;
    document.title = THEMES[this.preset].title;
    const presetBtn = document.getElementById('preset-btn');
    if (presetBtn) presetBtn.textContent = `ACT ${THEMES[this.preset].act}: ${THEMES[this.preset].label}`;
  }

  private bindThemeButtons(): void {
    const presetBtn = document.getElementById('preset-btn');
    const readabilityBtn = document.getElementById('readability-btn');
    const sync = () => {
      if (readabilityBtn) readabilityBtn.textContent = `READABILITY: ${this.readability ? 'ON' : 'OFF'}`;
    };
    presetBtn?.addEventListener('click', () => {
      const idx = THEME_ORDER.indexOf(this.preset);
      this.setPreset(THEME_ORDER[(idx + 1) % THEME_ORDER.length], true);
      sync();
    });
    readabilityBtn?.addEventListener('click', () => { this.setReadability(!this.readability); sync(); });
    sync();
  }

  private setPreset(preset: VisualPreset, manual = true): void {
    const next = resolveTheme(preset);
    if (manual) this.manualPreset = true;
    if (this.preset === next && this.world.map.preset === next) return;
    this.preset = next;
    localStorage.setItem('sam-arena-preset', next);
    this.world.applyPreset(next);
    const lobbyPreset = document.getElementById('lobby-preset') as HTMLSelectElement | null;
    if (lobbyPreset) lobbyPreset.value = next;
    this.lobby.syncLoadout();
    this.syncTheme();
  }

  private setReadability(enabled: boolean): void {
    this.readability = enabled;
    this.world.setReadability(enabled);
    const btn = document.getElementById('readability-btn');
    if (btn) btn.textContent = `READABILITY: ${enabled ? 'ON' : 'OFF'}`;
  }

  private applyRoomMap(state: RoomState | null): void {
    if (!state) return;
    const seed = Number.isFinite(state.mapSeed) ? state.mapSeed : 1337;
    const preset = resolveTheme(state.preset);
    if (this.world.map.seed !== seed || this.world.map.preset !== preset) {
      this.world.loadMap(resolveMapConfig(seed, preset));
    }
    this.setPreset(preset, false);
    this.world.setReadability(this.readability);
  }

  private bindWaveCallbacks(): void {
    this.waves.setWaveStartCallback((info: WaveInfo) => {
      this.waveInfo = info;
      if (!this.manualPreset && this.campaignMode !== 'coop') {
        this.setPreset(themeForChapter(info.chapter), false);
      }
      this.hud.setWave(info.wave);
      this.hud.setChapter(info.chapter, info.title);
      this.audio.playWave();
      this.hud.showPickup(info.boss ? `BOSS: ${ENEMY_DEFS[info.boss].name}` : `CH ${info.chapter} · WAVE ${info.wave}`);
      if (!info.boss) {
        this.lastBossPhase = 0;
        this.hud.setBossPhase(0);
        if (this.directorReport.pressure === 'surge' || this.directorReport.intensity > 0.7) this.quips.say('horde');
        else this.quips.say('wave');
        if (this.campaignMode === 'coop') this.coop.setPhase('playing', 0);
      }
      this.applyChapterRewards(info.chapter);
    });
    this.waves.setBossSpawnCallback((kind) => {
      this.lastBossPhase = 1;
      this.hud.setBossPhase(1);
      this.coop.setPhase('boss', 1);
      this.hud.showPickup(`${ENEMY_DEFS[kind].name} AWAKENS`);
      this.audio.playBossHorn();
      this.quips.say('boss', true);
    });
    this.enemies.onBossKill = (kill: BossKill) => this.onBossKilled(kill);
    this.enemies.onPylonHit = (destroyed) => {
      this.stats.recordWeakpoint();
      if (destroyed) this.audio.playArmorCrack();
      else this.audio.playCrit();
    };
    this.enemies.onBossPhaseChange = (phase) => {
      this.lastBossPhase = phase;
      this.hud.setBossPhase(phase);
      this.coop.setPhase('boss', phase);
      this.quips.say('boss_phase', phase >= 3);
      this.audio.playBossPhaseVoice(phase);
    };
  }

  private bindEnemyCues(): void {
    this.enemies.onEnemySpawn = (kind, _pos, boss) => {
      this.audio.playEnemySpawnVoice(kind, boss);
    };
    this.enemies.onEnemyDeath = (kind, _pos, boss) => {
      this.audio.playEnemyDeathVoice(kind, boss);
    };
    this.enemies.onCue = (cue: EnemyCue) => {
      switch (cue.kind) {
        case 'scream':
          this.audio.playScream(cue.enemy);
          break;
        case 'shield_break':
          this.audio.playArmorCrack();
          this.effects.impactSparks(cue.pos, this.upNormal, 0x9ee8ff);
          break;
        case 'boss_sweep':
          this.audio.playBossHorn();
          break;
        case 'boss_rage':
          this.audio.playBossHorn();
          this.effects.addScreenShake(0.45);
          break;
        case 'pylon_down':
          this.effects.explosion(cue.pos);
          this.audio.playExplosion();
          this.audio.playArmorCrack();
          this.hud.showPickup('BOSS PYLON DESTROYED · ARMOR STRIPPED');
          break;
        case 'shot':
          this.audio.playEnemyShotVoice(cue.enemy);
          break;
      }
    };
    this.enemies.onAreaBlast = (pos, radius) => {
      this.effects.explosion(pos, radius * 0.8);
      this.audio.playExplosion();
      this.effects.addScreenShake(Math.min(0.4, radius * 0.04));
    };
  }

  private onPointerLockChange(locked: boolean): void {
    if (locked) {
      this.ensureAudio();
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
    this.ensureAudio();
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
    this.quips.say('start', true);
    const btn = document.getElementById('start-btn');
    if (btn) btn.textContent = 'SOLO STORY';
  }

  private reset(): void {
    this.runSubmitted = false;
    this.runStartTime = performance.now();
    this.waveInfo = null;
    this.lastBossPhase = 0;
    this.rewardedChapters.clear();
    this.director.reset();
    this.directorReport = this.director.evaluate();
    this.syncDirectorHud();
    this.stats.reset();
    this.quips.reset();
    this.squad.reset();
    this.lowHpQuipActive = false;
    this.reviveStatus = null;
    this.altActive = false;
    this.waves.setDirectorReport(this.directorReport);
    this.world.resetDestructibles();
    this.playerPos.set(0, PLAYER_EYE, 14);
    this.playerVel.set(0, 0, 0);
    // Face north across the sunken pit toward the main monument at spawn.
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.maxHp = 100 + 15 * this.skills.vital_core;
    this.hp = this.maxHp;
    this.maxShield = 40 + 10 * this.skills.vital_core;
    this.shield = this.maxShield;
    this.shieldDelay = 0;
    this.stamina = 1;
    this.staminaRegenDelay = 0;
    this.sprintLocked = false;
    this.compassThreats.length = 0;
    this.dashCooldown = 0;
    this.ammoRegenTimer = 0;
    this.score = 0;
    this.deadTimer = 0;
    this.spawnGrace = 1.6;
    this.sprinting = false;
    this.hasPowerup = false;
    this.overchargeTimer = 0;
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
    this.hud.setBossStatus(null);
    this.hud.setSquad([], null);
    this.hud.setPowerup('');
    this.hud.setDirector('DIRECTOR: CALM');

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
    if (Number.isFinite(rawDt) && rawDt > 0) this.world.observeFrame(rawDt);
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
      this.quips.tick(frameDt);
      this.updateMusic();
    } else if (this.state === 'victory') {
      this.effects.update(frameDt);
      this.quips.tick(frameDt);
      this.updateMusic();
      if (!this.runSubmitted) {
        this.runSubmitted = true;
        void this.submitResults('victory');
      }
    } else if (this.state === 'menu') {
      // Paused runs keep the live camera/position; only the menu orbits.
      this.idleCamera(time);
      this.updateMusic();
    }

    const dt = frameDt;
    this.hud.update(dt);
    const triggerDown = this.input.mouseDown || this.input.wantsAltFire();
    this.weapons.update(dt, Math.hypot(this.playerVel.x, this.playerVel.z) > 0.5, this.sprinting, triggerDown);
    this.syncWeaponHud();
    this.updateCompass();
    this.hud.setBossStatus(this.state === 'playing' ? this.enemies.bossStatus : null);
    if (this.campaignMode === 'coop') this.hud.setSquad(this.squad.roster, this.reviveStatus);
    else this.hud.setSquad([], null);
    this.applyCameraTransform();

    // Sprint FOV kick + recoil shake applied after base transform.
    const targetFov = this.state === 'playing' && this.sprinting && this.input.pointerLocked ? 85 : 75;
    this.effects.applyCameraShake(targetFov, dt);

    this.world.tick(frameDt);
    this.coop.update(frameDt, {
      x: this.playerPos.x,
      y: this.playerPos.y,
      z: this.playerPos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      hp: this.hp,
      weapon: this.weapons.currentState.def.name,
      ammo: this.weapons.currentState.ammo,
      accent: this.accent,
      downed: this.hp <= 0,
    });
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
    this.updateShield(dt);
    if (this.overchargeTimer > 0) {
      this.overchargeTimer = Math.max(0, this.overchargeTimer - dt);
      if (this.overchargeTimer === 0 && !this.hasPowerup) this.hud.setPowerup('');
      else if (this.overchargeTimer > 0 && !this.hasPowerup) this.hud.setPowerup(`OVERCHARGE +40% · ${this.overchargeTimer.toFixed(1)}S`);
    }
    this.stats.tick(dt);
    this.quips.tick(dt);
    this.updateRevive(dt);
    this.regenAmmo(dt);
    this.handleWeaponSwitch();
    const prevX = this.playerPos.x;
    const prevZ = this.playerPos.z;
    this.updatePlayer(dt);
    const nearCover = this.isNearCover();
    this.director.recordMovement(Math.hypot(this.playerPos.x - prevX, this.playerPos.z - prevZ), nearCover, this.sprinting);
    this.handleShooting();
    this.updateEnemies(dt);
    this.processDestructionEvents();
    this.updatePickups(dt);
    this.directorReport = this.director.tick(dt);
    this.stats.recordIntensity(this.directorReport.intensity);
    this.waves.setDirectorReport(this.directorReport);
    this.updateMusic();
    this.syncDirectorHud();
    this.syncHud();
  }

  /** Recharges the player's energy shield after a short out-of-combat delay. */
  private updateShield(dt: number): void {
    if (this.shieldDelay > 0) {
      this.shieldDelay = Math.max(0, this.shieldDelay - dt);
      return;
    }
    if (this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + dt * 16);
    }
  }

  private syncDirectorHud(): void {
    const out = this.directorReport;
    this.hud.setDirector(`DIRECTOR: ${out.pressure.toUpperCase()} · ${Math.round(out.intensity * 100)}%`);
    this.hud.setDirectorTelemetry({
      mobility: out.mobility,
      coverShare: out.coverShare,
      accuracy: out.accuracy,
      damageTaken: out.damageTaken,
      ttk: out.ttk,
      hasKills: out.kills > 0,
    });
  }

  /** Feeds the compass strip: enemy pips, boss, active hazards and nearby pickups. */
  private updateCompass(): void {
    const threats = this.compassThreats;
    threats.length = 0;
    const px = this.playerPos.x;
    const pz = this.playerPos.z;
    const bearingTo = (x: number, z: number): number => (Math.atan2(x - px, -(z - pz)) * 180) / Math.PI;
    const show = this.state === 'playing';

    if (show) {
      for (const e of this.enemies.enemies) {
        if (!e.active || e.dead) continue;
        const dx = e.mesh.position.x - px;
        const dz = e.mesh.position.z - pz;
        if (dx * dx + dz * dz > 78 * 78) continue;
        threats.push({ bearing: bearingTo(e.mesh.position.x, e.mesh.position.z), kind: e.def.boss ? 'boss' : 'enemy' });
      }
      for (const p of this.enemies.pylons) {
        if (!p.active) continue;
        threats.push({ bearing: bearingTo(p.mesh.position.x, p.mesh.position.z), kind: 'objective' });
      }
      for (const a of this.enemies.areaDenials) {
        if (!a.active) continue;
        threats.push({ bearing: bearingTo(a.x, a.z), kind: 'hazard' });
      }
      for (const p of this.pickups.pickups) {
        if (!p.active) continue;
        const dx = p.mesh.position.x - px;
        const dz = p.mesh.position.z - pz;
        if (dx * dx + dz * dz > 42 * 42) continue;
        // Only surface the pickups that matter most right now.
        if (p.kind === 'health' && this.hp / this.maxHp > 0.65) continue;
        threats.push({ bearing: bearingTo(p.mesh.position.x, p.mesh.position.z), kind: 'pickup' });
      }
    }
    this.hud.setCompass(this.yaw, threats);
  }

  private isNearCover(): boolean {
    for (const c of this.world.colliders) {
      if (c.height <= 0 || c.destructible) continue;
      const cx = Math.max(c.minX, Math.min(this.playerPos.x, c.maxX));
      const cz = Math.max(c.minZ, Math.min(this.playerPos.z, c.maxZ));
      if (Math.hypot(this.playerPos.x - cx, this.playerPos.z - cz) < 3.2) return true;
    }
    return false;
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
    // Pulling the trigger cancels a sprint (the gun is lowered and cannot fire);
    // while the trigger stays held the player stays out of sprint until released.
    const triggerHeld = this.input.mouseDown || this.input.justPressedMouse || this.input.wantsAltFire();
    const wantsSprint = this.input.wantsSprint() && moveZ < -0.1 && this.onGround && !triggerHeld;
    // Sprint lock-out: once winded, the player must recover some stamina before sprinting again.
    if (this.stamina <= 0.01) this.sprintLocked = true;
    else if (this.stamina >= 0.28) this.sprintLocked = false;
    this.sprinting = wantsSprint && !this.sprintLocked;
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

    // Sprinting burns stamina; it regenerates after a short recovery beat.
    if (this.sprinting && wishLen > 0.0001) {
      this.stamina = Math.max(0, this.stamina - dt * 0.16);
      this.staminaRegenDelay = 0.55;
    } else if (this.staminaRegenDelay > 0) {
      this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
    } else if (this.stamina < 1) {
      this.stamina = Math.min(1, this.stamina + dt * 0.24);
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

    // Ground / ramps / elevated terraces
    const floorY = PLAYER_EYE + this.world.groundHeightAt(this.playerPos.x, this.playerPos.z);
    if (this.playerPos.y <= floorY) {
      this.playerPos.y = floorY;
      this.playerVel.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // World collision; bounded circle-vs-AABB resolution.
    this.world.resolveCircle(this.playerPos, PLAYER_RADIUS);

    const laneBoost = this.world.tryDashLane(this.playerPos.x, this.playerPos.z, this.playerVel.x, this.playerVel.z);
    if (laneBoost) {
      this.playerVel.x += laneBoost.x;
      this.playerVel.z += laneBoost.z;
      this.audio.playJump();
      this.hud.showPickup('DASH LANE BOOST');
    }

    const padForce = this.world.tryJumpPad(this.playerPos.x, this.playerPos.z, PLAYER_RADIUS);
    if (padForce > 0) {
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
    const altDown = this.input.wantsAltFire();
    const engagedAlt = altDown && !this.altActive;
    this.altActive = altDown;
    // Either mouse button counts as the trigger: pulling it cancels sprint, blocks re-sprint
    // while held, and buffers the same way during the raise. Edge presses (including quick
    // clicks that release between ticks) count once so automatic fire never drops them.
    const triggerDown = this.input.mouseDown || altDown;
    const triggerJustPressed = this.input.justPressedMouse || engagedAlt;
    const result = this.weapons.tryFire(triggerDown, triggerJustPressed, altDown);
    if (result.justClickedEmpty) {
      this.audio.playEmpty();
      this.syncWeaponHud();
      return;
    }
    if (!result.fired) return;

    const def = this.weapons.currentState.def;
    this.effects.addScreenShake(def.screenShake * result.screenShakeMul);

    // The viewmodel is lowered while sprinting and raises before it can fire; sample the
    // real muzzle transform after syncing the camera to this tick's yaw/pitch so flash,
    // tracer and rocket origins all agree with the visible weapon.
    this.applyCameraTransform();
    const muzzleWorld = this.weapons.getMuzzleWorldPosition(this.tmpVecA);
    this.effects.muzzleFlash(muzzleWorld, def.color);
    if (engagedAlt) this.hud.showPickup(`${def.altFire.name.toUpperCase()} ENGAGED`);

    let shot: ShotResult = { hit: false, kill: false, crit: false };
    if (def.id === 'cannon') {
      this.fireCannon(def.damage * result.damageMul, (def.projectileSpeed ?? 38) * result.projectileSpeedMul, result.radiusMul, muzzleWorld);
      // Rockets only score on impact; count as a "hit" for hitmarker when detonating later.
    } else {
      shot = this.fireHitscan(def, result, muzzleWorld);
    }

    if (def.id !== 'cannon') {
      this.stats.recordShot(shot.hit);
      this.director.recordShot(shot.hit);
    }
    if (shot.hit) this.hud.flashHitmarker(shot.kill, shot.crit);
    this.syncWeaponHud();
  }

  private onEnemyDamaged(info: DamageInfo): void {
    if (info.weakpoint) {
      this.stats.recordWeakpoint();
      this.audio.playCrit();
    }
    // Species-specific pain voice; kills use the separate death callback instead.
    if (!info.killed) this.audio.playEnemyHitVoice(info.enemy.kind);
    // Shield break audio is driven by the EnemyManager 'shield_break' cue.
    if (!info.killed) return;
    const streak = this.stats.recordKill(info.weakpoint);
    this.score += info.score;
    this.director.recordKill();
    this.audio.playKill();
    this.pickups.maybeDropFromEnemy(info.position.x, info.position.z);
    if (streak >= 2) {
      this.hud.showPickup(`${streak}X MULTI-KILL`);
      this.quips.say('multikill', streak >= 4);
    }
  }

  private updateRevive(dt: number): void {
    if (this.campaignMode !== 'coop') {
      this.reviveStatus = null;
      return;
    }
    const status = this.squad.update(dt, this.playerPos, this.input.keys.has('KeyF'));
    this.reviveStatus = status;
    if (status.completedHandle) {
      this.stats.recordRevive();
      this.audio.playRevive();
      this.quips.say('revive');
      this.hud.showPickup(`REVIVED ${status.completedHandle}`);
      this.coop.broadcastEvent('revive', { text: `${this.quips.callsign} revived ${status.completedHandle}` });
    }
  }

  private onRoomEvent(event: RoomEvent): void {
    if (event.name === 'revive') {
      this.audio.playRevive();
      const text = event.text ?? 'SQUADMATE BACK ON THEIR FEET';
      this.hud.showPickup(text);
      this.quips.say('revive');
    } else if (event.name === 'quip' && event.text) {
      const sender = this.coop.roomState?.players.find((p) => p.id === event.from)?.handle ?? 'SQUAD RADIO';
      this.audio.playRadio();
      this.hud.showQuip(event.text, sender);
    }
  }

  private processDestructionEvents(): void {
    let guard = 0;
    while (guard++ < 12) {
      const events = this.world.popDestructionEvents();
      for (const ev of events) this.handleDestruction(ev);
      const next = this.pendingExplosions.shift();
      if (!next && events.length === 0) break;
      if (next) this.detonateBarrel(next.x, next.z, next.depth);
    }
    if (guard >= 12) this.pendingExplosions.length = 0;
  }

  private handleDestruction(ev: DestructionEvent): void {
    this.pickups.spawnDrop(ev.drop, ev.x, ev.z);
    if (ev.drop === 'explosive') this.pendingExplosions.push({ x: ev.x, z: ev.z, depth: 0 });
    else if (ev.explosive) {
      this.effects.explosion(new THREE.Vector3(ev.x, 0.7, ev.z));
      this.audio.playExplosion();
    }
  }

  private detonateBarrel(x: number, z: number, depth: number): void {
    if (depth >= 4) return;
    const pos = new THREE.Vector3(x, 0.7, z);
    this.effects.explosion(pos);
    this.audio.playExplosion();
    const radius = 5;
    const damage = 110;
    this.enemies.explodeAt(pos, radius, damage, () => {}, (info) => this.onEnemyDamaged(info));
    this.world.explodeCrates(pos, radius, damage);
    const d = Math.hypot(x - this.playerPos.x, z - this.playerPos.z);
    if (d < 3.4 && this.spawnGrace <= 0) this.damagePlayer(Math.round(18 * (1 - d / 3.4)));
  }

  private getAimDirection(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, -1);
    this.camEuler.set(this.pitch, this.yaw, 0);
    out.applyEuler(this.camEuler);
    return out.normalize();
  }

  private fireHitscan(def: { id: WeaponId; damage: number; pellets?: number; spread: number; knockback: number; color: number }, fire: FireResult, muzzleWorld: THREE.Vector3): ShotResult {
    const pellets = def.pellets ?? 1;
    const damage = def.damage * fire.damageMul * this.damageMultiplier();
    const spread = def.spread * fire.spreadMul;
    const maxRange = fire.piercing ? 180 : 140;
    this.world.camera.getWorldPosition(this.tmpVecB);
    let anyHit = false;
    let anyKill = false;
    let anyCrit = false;

    for (let i = 0; i < pellets; i++) {
      const dir = this.getAimDirection(this.tmpDir);
      // Random spread
      dir.x += (Math.random() - 0.5) * spread;
      dir.y += (Math.random() - 0.5) * spread;
      dir.z += (Math.random() - 0.5) * spread;
      dir.normalize();

      const staticHit = this.rayStatic(this.tmpVecB, dir);
      const maxEnemyDist = staticHit ? Math.min(maxRange, staticHit.t) : maxRange;
      // Enemies behind solid cover cannot be damaged: cap the enemy ray at the static hit.
      const hits = this.enemies.hitscanAllFrom(
        this.tmpVecB, dir, maxEnemyDist, damage, fire.piercing,
        (info) => this.onEnemyDamaged(info),
      );
      const enemyHit = hits[0];

      const enemyDist = enemyHit?.hit ? enemyHit.point.distanceTo(this.tmpVecB) : Infinity;
      const staticDist = staticHit ? staticHit.t : Infinity;

      // Hitscan aim is exact along the camera crosshair; the tracer itself leaves from the
      // actual viewmodel muzzle pose and converges on whatever the crosshair ray hits.
      this.tracerStart.copy(muzzleWorld);

      if (enemyHit?.hit && enemyDist <= staticDist) {
        anyHit = true;
        if (enemyHit.killed) anyKill = true;
        if (enemyHit.weakpoint) anyCrit = true;
        this.effects.bloodBurst(enemyHit.point, enemyHit.weakpoint ? 0xffcf66 : 0xc4483a);
        this.hitNormal.copy(dir).multiplyScalar(-1);
        this.effects.impactSparks(enemyHit.point, this.hitNormal, enemyHit.weakpoint ? 0xffe08a : def.color);
        this.audio.playHit();
        this.effects.spawnBulletTracer(this.tracerStart, enemyHit.point, def.color);
      } else if (staticHit) {
        this.hitPoint.copy(this.tmpVecB).addScaledVector(dir, staticHit.t);
        const destroyed = this.world.damageCrateAt(this.hitPoint, damage);
        if (destroyed) {
          this.effects.explosion(this.hitPoint);
          this.audio.playExplosion();
        } else {
          this.effects.impactSparks(this.hitPoint, staticHit.normal, 0xffe8b0);
        }
        this.effects.spawnBulletTracer(this.tracerStart, this.hitPoint, def.color);
      } else {
        this.tracerEnd.copy(this.tmpVecB).addScaledVector(dir, 70);
        this.effects.spawnBulletTracer(this.tracerStart, this.tracerEnd, def.color);
      }
    }

    return { hit: anyHit, kill: anyKill, crit: anyCrit };
  }

  private rayStatic(origin: THREE.Vector3, dir: THREE.Vector3): { t: number; normal: THREE.Vector3 } | null {
    let bestT = Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestNz = 0;

    // Terrain floor: march against the authoritative terrain height so sunken pits
    // and raised pads block shots at the right distance. A flat y=0 plane would put
    // a phantom floor mid-pit and cut hitscan hits off before enemies in the pit.
    if (dir.y < -0.0001) {
      const STEP = 1.5;
      const MAX_FLOOR = 150;
      let prevT = 0;
      for (let t = STEP; t <= MAX_FLOOR; t += STEP) {
        const px = origin.x + dir.x * t;
        const pz = origin.z + dir.z * t;
        if (origin.y + dir.y * t <= this.world.groundHeightAt(px, pz)) {
          // Bisect inside the bracketing interval for a tight impact point.
          let lo = prevT;
          let hi = t;
          for (let k = 0; k < 8; k++) {
            const mid = (lo + hi) * 0.5;
            const mx = origin.x + dir.x * mid;
            const mz = origin.z + dir.z * mid;
            if (origin.y + dir.y * mid <= this.world.groundHeightAt(mx, mz)) hi = mid;
            else lo = mid;
          }
          bestT = (lo + hi) * 0.5;
          bestNx = 0; bestNy = 1; bestNz = 0;
          break;
        }
        prevT = t;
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

  private fireCannon(damage: number, speed: number, radiusMul: number, muzzleWorld: THREE.Vector3): void {
    this.world.camera.getWorldPosition(this.tmpVecB);
    this.getAimDirection(this.tmpDir);
    // Aim point at a typical combat range along the crosshair ray; the rocket leaves the
    // real muzzle and converges onto that point instead of flying parallel to the view.
    this.tmpVecB.addScaledVector(this.tmpDir, 30);
    this.tmpDir.subVectors(this.tmpVecB, muzzleWorld).normalize();
    this.enemies.spawnProjectileFromPlayer(muzzleWorld, this.tmpDir, speed, damage * this.damageMultiplier(), radiusMul);
  }

  private updateEnemies(dt: number): void {
    this.waves.updateWaves(dt, this.playerPos);

    this.enemies.update(dt, this.playerPos, (damage, sourcePos) => {
      if (this.spawnGrace > 0) return;
      this.damagePlayer(damage, sourcePos.x, sourcePos.z);
    });

    this.waves.update(dt, this.playerPos, (hazard, damage) => {
      if (this.spawnGrace > 0) return;
      const radius = hazard === 'pulse_beacon' ? 5.5 : hazard === 'ember_rain' ? 6.2 : 4.5;
      this.enemies.spawnAreaDenial(this.playerPos.x, this.playerPos.z, radius, 0.95, damage);
      this.hud.showPickup(`INCOMING ${hazard.replace(/_/g, ' ').toUpperCase()} · MOVE!`);
    });

    this.enemies.updatePlayerProjectiles(dt, (pos, damage, radiusMul) => {
      const radius = (WEAPONS.cannon.explosionRadius ?? 4.5) * radiusMul + this.skills.blast_radius * 0.8;
      this.effects.explosion(pos, radius);
      this.audio.playExplosion();
      let hits = 0;
      let kills = 0;
      this.enemies.explodeAt(pos, radius, damage * this.damageMultiplier(), () => {}, (info) => {
        hits++;
        if (info.killed) kills++;
        this.onEnemyDamaged(info);
      });
      this.world.explodeCrates(pos, radius, damage);

      this.stats.recordShot(hits > 0);
      this.director.recordShot(hits > 0);
      if (hits > 0) this.hud.flashHitmarker(kills > 0);

      // Rocket splash can hurt the player even when no enemy was hit.
      const dx = pos.x - this.playerPos.x;
      const dz = pos.z - this.playerPos.z;
      const dy = pos.y - (this.playerPos.y - 0.4);
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 3.2) this.damagePlayer(Math.max(5, Math.round(28 * (1 - d / 3.2))), pos.x, pos.z);
    });
  }

  private damagePlayer(amount: number, sourceX?: number, sourceZ?: number): void {
    if (this.state !== 'playing') return;
    const incoming = Math.max(0, amount);
    if (incoming <= 0) return;

    // Energy shield soaks damage first, then recharges after 4.5s without hits.
    let remaining = incoming;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, remaining);
      this.shield -= absorbed;
      remaining -= absorbed;
      if (this.shield <= 0.001) {
        this.shield = 0;
        this.audio.playArmorCrack();
      }
    }
    this.shieldDelay = 4.5;
    this.hp -= remaining;

    this.director.recordDamage(incoming);
    this.stats.recordDamage(remaining);
    const hpPct = this.hp / this.maxHp;
    if (hpPct <= 0.3 && !this.lowHpQuipActive) {
      this.lowHpQuipActive = true;
      this.quips.say('lowhp', true);
    } else if (hpPct > 0.5) {
      this.lowHpQuipActive = false;
    }

    // Directional hit feedback + knockback from the damage source.
    if (sourceX !== undefined && sourceZ !== undefined) {
      const srcDx = sourceX - this.playerPos.x;
      const srcDz = sourceZ - this.playerPos.z;
      // 0 deg = straight ahead of the camera, +90 deg = to the player's right.
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      const rel = (Math.atan2(srcDx * rx + srcDz * rz, srcDx * fx + srcDz * fz) * 180) / Math.PI;
      this.hud.showDamageDirection(rel);

      const len = Math.hypot(srcDx, srcDz);
      if (len > 0.001) {
        const push = Math.min(4, incoming * 0.12);
        this.playerVel.x -= (srcDx / len) * push;
        this.playerVel.z -= (srcDz / len) * push;
      }
    }

    this.effects.addHurt(0.5);
    this.effects.addScreenShake(0.18);
    this.audio.playHurt();
    this.syncHud();
    if (this.hp <= 0) {
      this.hp = 0;
      this.shield = 0;
      this.killPlayer();
    }
  }

  private killPlayer(): void {
    if (this.state !== 'playing') return;
    this.state = 'dead';
    this.deadTimer = 1.0;
    this.quips.say('downed', true);
    this.hud.showDeath(this.waves.wave, this.score, this.deadTimer, this.stats.summary());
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
      const unlockChapter: Partial<Record<typeof pickup.kind, number>> = {
        shotgun: 1, cannon: 3, plasma: 5, rail: 8,
      };
      const chapter = unlockChapter[pickup.kind];
      if (chapter && pickup.kind in this.weapons.unlocked && !this.weapons.unlocked[pickup.kind as WeaponId]) {
        this.hud.showPickup(`${pickup.kind.toUpperCase()} UNLOCKS IN CH ${chapter}`);
        return;
      }
      if (pickup.kind === 'health') {
        this.hp = Math.min(this.hp + 25, this.maxHp);
      } else if (pickup.kind === 'overcharge') {
        this.overchargeTimer = 12;
      } else if (pickup.kind === 'ammo') {
        for (const id of ['shotgun', 'plasma', 'rail', 'cannon'] as const) {
          if (this.weapons.unlocked[id]) this.weapons.addAmmo(id, Math.ceil(this.weapons.states[id].def.reserveMax * 0.3));
        }
      } else if (pickup.kind === 'shotgun') {
        this.weapons.addAmmo('shotgun', 8);
      } else if (pickup.kind === 'plasma') {
        if (this.weapons.unlocked.plasma) this.weapons.addAmmo('plasma', 80);
      } else if (pickup.kind === 'rail') {
        if (this.weapons.unlocked.rail) this.weapons.addAmmo('rail', 6);
      } else if (pickup.kind === 'cannon' || pickup.kind === 'rocket') {
        if (this.weapons.unlocked.cannon) this.weapons.addAmmo('cannon', 3);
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

  private onBossKilled(kill: BossKill): void {
    if (!this.waveInfo?.boss || this.waveInfo.boss !== kill.kind) return;
    this.stats.recordBoss();
    this.quips.say('boss_kill', true);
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
    this.quips.say('victory', true);
    this.hud.showVictory(this.waves.wave, this.score, this.stats.summary());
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
    const remoteTeam = this.coop.roomState?.players
      .filter((p) => p.id !== this.coop.selfId)
      .map((p) => p.handle) ?? [];
    const team = this.matchMode === 'team' && remoteTeam.length ? remoteTeam : storedTeam;
    const s = this.stats.summary();
    const meta: RunMetadata = {
      ...this.director.metadata(),
      preset: this.world.map.preset,
      map_id: this.world.map.id,
      map_seed: this.world.map.seed,
      kills: s.kills,
      crits: s.crits,
      revives: s.revives,
      bosses: s.bosses,
      adaptive_tier: s.adaptiveTier,
    };
    const base = {
      handle,
      arena_id: 'sam-campaign',
      score: this.score,
      waves_cleared: this.waves.wave,
      duration_ms: Math.max(0, Math.round(performance.now() - this.runStartTime)),
      meta,
    };

    // Game Over and Victory both show all four boards: Solo/Team × Regional/Worldwide.
    // The four boards are independent; submit + refresh them in parallel so the
    // summary does not wait on four sequential API round trips.
    const boardTasks = (['solo', 'team'] as const).flatMap((mode) => {
      const members = mode === 'solo' ? [] : team.length ? team : [handle];
      return (['regional', 'worldwide'] as const).map(async (scope) => {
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
      });
    });
    await Promise.all(boardTasks);
  }

  private sanitizePlayerState(): void {
    if (!Number.isFinite(this.playerPos.x) || !Number.isFinite(this.playerPos.y) || !Number.isFinite(this.playerPos.z)) {
      this.playerPos.set(0, PLAYER_EYE, 14);
    }
    if (!Number.isFinite(this.playerVel.x) || !Number.isFinite(this.playerVel.y) || !Number.isFinite(this.playerVel.z)) {
      this.playerVel.set(0, 0, 0);
    }
    if (!Number.isFinite(this.yaw)) this.yaw = 0;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
    if (!Number.isFinite(this.accumulator) || this.accumulator < 0) this.accumulator = 0;
  }

  private damageMultiplier(): number {
    return (this.hasPowerup ? 1.3 : 1) * (this.overchargeTimer > 0 ? 1.4 : 1);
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
    this.ensureAudio();
    this.lobbyConfig = config;
    this.accent = accentForHandle(config.handle);
    this.quips.callsign = squadCallsign(config.handle);
    localStorage.setItem('sam-arena-handle', config.handle);
    localStorage.setItem('sam-arena-region', config.region);
    localStorage.setItem('sam-arena-team', JSON.stringify(config.teamName ? [config.teamName] : []));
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
      this.manualPreset = false;
      this.lobby.setStatus('Solo Story ready. Press LAUNCH to begin.');
      this.lobby.setRoom(null, '');
    }
  }

  private launchFromLobby(): void {
    const config = this.lobbyConfig ?? this.lobby.config();
    const useCoop = config.mode === 'coop' && this.coop.status === 'connected' && this.coop.selfId !== '';
    this.campaignMode = useCoop ? 'coop' : 'solo';
    this.matchMode = useCoop ? 'team' : 'solo';
    if (useCoop && this.coop.roomState) {
      this.applyRoomMap(this.coop.roomState);
      this.coop.setPhase('playing', 0);
      this.coop.broadcastEvent('run_start');
    } else {
      this.coop.disconnect();
      this.lobby.setStatus('Room unavailable — Solo Story fallback engaged.');
      this.world.loadMap(resolveMapConfig(config.mapSeed, config.preset));
      this.setPreset(config.preset, false);
    }
    this.lobby.hide();
    this.ensureAudio();
    this.input.requestLock();
    this.startGame();
  }

  private returnToMenu(): void {
    this.coop.disconnect();
    this.campaignMode = 'solo';
    this.matchMode = 'solo';
    this.manualPreset = false;
    this.lobbyConfig = null;
    this.lobby.hide();
    this.lobby.setRoom(null, '');
    this.ghosts.reset();
    this.state = 'menu';
    this.hud.showMenu();
  }

  private onRoomState(state: RoomState): void {
    this.applyRoomMap(state);
    this.lobby.setRoom(state, this.coop.selfId);
    this.ghosts.update(state.players, this.coop.selfId);
    this.squad.sync(state.players, this.coop.selfId);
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

  private onRoomStatus(status: 'idle' | 'offline' | 'connecting' | 'connected' | 'error', message?: string): void {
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
    this.hud.setShield(this.shield, this.maxShield);
    this.hud.setStamina(this.stamina, this.sprinting);
    this.hud.setWave(this.waves.wave);
    this.hud.setScore(this.score);
    this.syncWeaponHud();
  }

  private syncWeaponHud(): void {
    const state = this.weapons.currentState;
    const reloading = state.reloadTimer > 0;
    this.hud.setWeapon(state.def.name, state.ammo);
    this.hud.setReload(reloading
      ? `RELOAD ${state.reloadTimer.toFixed(1)}S`
      : state.ammo === 0 && state.reserve === 0 ? 'EMPTY' : '');
    this.hud.setWeaponMeta(state.reserve, this.weapons.spoolLevel, reloading ? this.weapons.reloadProgress : null);
    this.hud.setActiveSlot(state.def.slot);
    for (const id of WEAPON_ORDER) {
      const s = this.weapons.states[id];
      this.hud.setSlotEmpty(
        WEAPONS[id].slot,
        !this.weapons.unlocked[id] || (s.ammo === 0 && s.reserve === 0),
      );
    }
  }

  private ensureFpsEl(): void {
    if (this.fpsEl) return;
    this.fpsEl = document.createElement('div');
    this.fpsEl.id = 'fps-counter';
    this.fpsEl.style.cssText = [
      'position:fixed',
      'left:24px',
      'top:164px',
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
