import * as THREE from 'three';
import { ARENA_HALF, WALL_HEIGHT } from './types.ts';

export interface CollisionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export interface JumpPad {
  x: number;
  z: number;
  radius: number;
  force: number;
  cooldown: number;
  mesh: THREE.Mesh;
}

export class World {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly colliders: CollisionBox[] = [];
  readonly rayTargets: THREE.Object3D[] = [];
  readonly jumpPads: JumpPad[] = [];

  private ambient!: THREE.AmbientLight;
  private sun!: THREE.DirectionalLight;
  private padSpin = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xd9cfa8);
    this.scene.fog = new THREE.Fog(0xd9cfa8, 45, 145);

    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 240);
    this.camera.position.set(0, 1.7, 10);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // Cap DPR to limit fill-rate cost during heavy particle/tracer overlap.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.buildLights();
    this.buildArena();
    this.buildProps();
    this.buildZones();
    this.buildJumpPads();

    window.addEventListener('resize', () => this.onResize());
  }

  private buildLights(): void {
    this.ambient = new THREE.AmbientLight(0xfff1d6, 0.75);
    this.scene.add(this.ambient);

    const hemi = new THREE.HemisphereLight(0xf6e6b8, 0x8a7654, 0.65);
    hemi.position.set(0, 50, 0);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff0c8, 1.45);
    this.sun.position.set(50, 70, 35);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const d = ARENA_HALF + 10;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 180;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  private buildArena(): void {
    const groundGeo = new THREE.PlaneGeometry(ARENA_HALF * 2 + 10, ARENA_HALF * 2 + 10, 1, 1);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0xd8bf7a, roughness: 0.95, metalness: 0.02 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const patchMat = new THREE.MeshStandardMaterial({ color: 0xcdaa5e, roughness: 1 });
    for (let i = 0; i < 70; i++) {
      const r = 1.5 + Math.random() * 5.5;
      const patch = new THREE.Mesh(new THREE.CircleGeometry(r, 20), patchMat);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set((Math.random() - 0.5) * (ARENA_HALF * 2 - 8), 0.01, (Math.random() - 0.5) * (ARENA_HALF * 2 - 8));
      patch.receiveShadow = true;
      this.scene.add(patch);
    }

    // Zone floor markings: clear sightlines and landmarks.
    const zoneMat = new THREE.MeshBasicMaterial({ color: 0xb69252, transparent: true, opacity: 0.42, depthWrite: false });
    const zones: Array<[number, number, number]> = [
      [0, 0, 12], [-32, -28, 15], [32, -28, 15], [-32, 28, 15], [32, 28, 15], [0, -44, 18],
    ];
    for (const [x, z, r] of zones) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.35, r, 48), zoneMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.025, z);
      this.scene.add(ring);
    }

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xcab27a, roughness: 0.9 });
    const wallTrimMat = new THREE.MeshStandardMaterial({ color: 0x9f8655, roughness: 0.95 });
    const wallThickness = 1.4;
    const longGeo = new THREE.BoxGeometry(ARENA_HALF * 2 + wallThickness * 2, WALL_HEIGHT, wallThickness);
    const shortGeo = new THREE.BoxGeometry(wallThickness, WALL_HEIGHT, ARENA_HALF * 2 + wallThickness * 2);

    const makeWall = (geo: THREE.BoxGeometry, x: number, z: number) => {
      const wall = new THREE.Mesh(geo, wallMat);
      wall.position.set(x, WALL_HEIGHT / 2, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(geo.parameters.width + 0.15, 0.4, geo.parameters.depth + 0.15),
        wallTrimMat,
      );
      cap.position.set(x, WALL_HEIGHT + 0.15, z);
      cap.castShadow = true;
      this.scene.add(cap);
    };

    makeWall(longGeo, 0, -ARENA_HALF - wallThickness / 2);
    makeWall(longGeo, 0, ARENA_HALF + wallThickness / 2);
    makeWall(shortGeo, -ARENA_HALF - wallThickness / 2, 0);
    makeWall(shortGeo, ARENA_HALF + wallThickness / 2, 0);

    const t = wallThickness / 2 + 0.2;
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: ARENA_HALF + t, minZ: -ARENA_HALF - t, maxZ: -ARENA_HALF + 0.2, height: WALL_HEIGHT });
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: ARENA_HALF + t, minZ: ARENA_HALF - 0.2, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: -ARENA_HALF + 0.2, minZ: -ARENA_HALF - t, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });
    this.colliders.push({ minX: ARENA_HALF - 0.2, maxX: ARENA_HALF + t, minZ: -ARENA_HALF - t, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });

    const duneMat = new THREE.MeshStandardMaterial({ color: 0xe3c987, roughness: 1 });
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const dist = ARENA_HALF + 20 + Math.random() * 25;
      const dune = new THREE.Mesh(new THREE.SphereGeometry(14 + Math.random() * 14, 16, 12), duneMat);
      dune.scale.y = 0.35 + Math.random() * 0.2;
      dune.position.set(Math.cos(angle) * dist, -1.5, Math.sin(angle) * dist);
      this.scene.add(dune);
    }

    const mesaMat = new THREE.MeshBasicMaterial({ color: 0xdccf9f });
    for (let i = 0; i < 8; i++) {
      const w = 35 + Math.random() * 40;
      const h = 10 + Math.random() * 14;
      const mesa = new THREE.Mesh(new THREE.BoxGeometry(w, h, 8), mesaMat);
      const a = (i / 8) * Math.PI * 2 + 0.3;
      mesa.position.set(Math.cos(a) * (ARENA_HALF + 28), h / 2 - 2, Math.sin(a) * (ARENA_HALF + 28));
      mesa.rotation.y = -a + Math.PI / 2;
      this.scene.add(mesa);
    }
  }

  private buildProps(): void {
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xc2a86a, roughness: 0.85 });
    const pillarDark = new THREE.MeshStandardMaterial({ color: 0xa68d58, roughness: 0.9 });
    const blockMat = new THREE.MeshStandardMaterial({ color: 0xb89a62, roughness: 0.95 });

    const addPillar = (x: number, z: number, w: number, d: number, h: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), pillarMat);
      mesh.position.set(x, h / 2, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.35, d + 0.25), pillarDark);
      cap.position.set(x, h + 0.175, z);
      cap.castShadow = true;
      this.scene.add(cap);
      this.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, height: h + 0.35 });
      this.rayTargets.push(mesh, cap);
    };

    // Central monument + four cardinal cover walls leave long sightlines between zones.
    addPillar(0, 0, 3.0, 3.0, 1.4);
    const obelisk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 6, 1.5), pillarDark);
    obelisk.position.set(0, 4.4, 0);
    obelisk.rotation.y = Math.PI / 8;
    obelisk.castShadow = true;
    this.scene.add(obelisk);
    this.colliders.push({ minX: -1.1, maxX: 1.1, minZ: -1.1, maxZ: 1.1, height: 7.4 });
    this.rayTargets.push(obelisk);

    for (const [x, z, w, d, h] of [
      [0, -16, 8, 1.8, 3.2], [0, 16, 8, 1.8, 3.2], [-16, 0, 1.8, 8, 3.2], [16, 0, 1.8, 8, 3.2],
      [-30, -12, 2.5, 2.5, 5], [30, -12, 2.5, 2.5, 5], [-30, 12, 2.5, 2.5, 5], [30, 12, 2.5, 2.5, 5],
      [-12, -30, 2.5, 2.5, 5], [12, -30, 2.5, 2.5, 5], [-12, 30, 2.5, 2.5, 5], [12, 30, 2.5, 2.5, 5],
    ]) addPillar(x, z, w, d, h);

    for (let i = 0; i < 34; i++) {
      const w = 1 + Math.random() * 2.2;
      const h = 0.6 + Math.random() * 1.5;
      const d = 1 + Math.random() * 2.2;
      const block = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blockMat);
      let x = 0; let z = 0;
      for (let tries = 0; tries < 20; tries++) {
        x = (Math.random() - 0.5) * (ARENA_HALF * 2 - 12);
        z = (Math.random() - 0.5) * (ARENA_HALF * 2 - 12);
        if (Math.hypot(x, z) > 8) break;
      }
      block.position.set(x, h / 2, z);
      block.rotation.y = Math.random() * Math.PI;
      block.castShadow = true;
      block.receiveShadow = true;
      this.scene.add(block);
      this.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, height: h });
      this.rayTargets.push(block);
    }

    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0xa99263, roughness: 1 });
    for (let i = 0; i < 60; i++) {
      const s = 0.25 + Math.random() * 0.8;
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rubbleMat);
      stone.position.set((Math.random() - 0.5) * (ARENA_HALF * 2 - 6), s * 0.3, (Math.random() - 0.5) * (ARENA_HALF * 2 - 6));
      stone.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      stone.castShadow = true;
      this.scene.add(stone);
    }
  }

  private buildZones(): void {
    // Distinct landmarks: Sun Court (north), Scrap Bazaar (east), Dune Gallery (west), Boss Gate (south).
    const stone = new THREE.MeshStandardMaterial({ color: 0xbca367, roughness: 0.9 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x88725a, roughness: 0.7, metalness: 0.25 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9b45c, roughness: 0.5, metalness: 0.3, emissive: 0x3a2605 });

    // Sun Court: colonnade with a golden disc.
    for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
      const x = -32 + sx * 10;
      const z = -28 - 10 + i * 7;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.8, 6, 10), stone);
      col.position.set(x, 3, z);
      col.castShadow = true;
      this.scene.add(col);
      this.colliders.push({ minX: x - 0.8, maxX: x + 0.8, minZ: z - 0.8, maxZ: z + 0.8, height: 6 });
    }
    const disc = new THREE.Mesh(new THREE.TorusGeometry(4, 0.5, 8, 32), gold);
    disc.position.set(-32, 6.5, -28);
    this.scene.add(disc);

    // Scrap Bazaar: stacked metal wrecks.
    for (let i = 0; i < 8; i++) {
      const x = 24 + (i % 4) * 5;
      const z = -34 + Math.floor(i / 4) * 12;
      const wreck = new THREE.Mesh(new THREE.BoxGeometry(3.5, 2.2 + Math.random(), 2.5), metal);
      wreck.position.set(x, 1.3, z);
      wreck.rotation.y = Math.random() * Math.PI;
      wreck.castShadow = true;
      this.scene.add(wreck);
      this.colliders.push({ minX: x - 1.8, maxX: x + 1.8, minZ: z - 1.4, maxZ: z + 1.4, height: 3 });
    }

    // Dune Gallery: wind-carved slabs.
    for (let i = 0; i < 7; i++) {
      const x = -40 + i * 3;
      const z = 28 + Math.sin(i) * 5;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4 + Math.random() * 2, 6), stone);
      slab.position.set(x, 2.5, z);
      slab.rotation.y = 0.5 + i * 0.12;
      slab.castShadow = true;
      this.scene.add(slab);
      this.colliders.push({ minX: x - 2.5, maxX: x + 2.5, minZ: z - 3.5, maxZ: z + 3.5, height: 5 });
    }

    // Boss Gate: twin pylons and a lintel, framing the final arena.
    for (const sx of [-1, 1]) {
      const x = sx * 12;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(3, 10, 3), stone);
      pylon.position.set(x, 5, -44);
      pylon.castShadow = true;
      this.scene.add(pylon);
      this.colliders.push({ minX: x - 1.5, maxX: x + 1.5, minZ: -45.5, maxZ: -42.5, height: 10 });
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(27, 2, 3), gold);
    lintel.position.set(0, 10.5, -44);
    this.scene.add(lintel);
  }

  private buildJumpPads(): void {
    const padMat = new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.7, depthWrite: false });
    for (const [x, z, force] of [
      [0, 8, 18], [-24, -20, 16], [24, 20, 16], [-36, 30, 15], [36, -30, 15],
    ]) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.15, 20), padMat);
      mesh.position.set(x, 0.08, z);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.scene.add(mesh);
      this.jumpPads.push({ x, z, radius: 1.6, force, cooldown: 0, mesh });
    }
  }

  tick(dt: number): void {
    this.padSpin += dt * 2;
    for (const pad of this.jumpPads) {
      pad.cooldown = Math.max(0, pad.cooldown - dt);
      pad.mesh.rotation.y = this.padSpin;
      const s = 1 + Math.sin(this.padSpin * 2 + pad.x) * 0.08;
      pad.mesh.scale.set(s, 1, s);
    }
  }

  /** Return launch force if the player stands on a ready jump pad. */
  tryJumpPad(x: number, y: number, z: number): number | null {
    for (const pad of this.jumpPads) {
      if (pad.cooldown > 0) continue;
      const dx = x - pad.x;
      const dz = z - pad.z;
      if (dx * dx + dz * dz <= pad.radius * pad.radius && y <= 2.2) {
        pad.cooldown = 0.7;
        return pad.force;
      }
    }
    return null;
  }

  /** Resolve a circle (player/enemy) against static AABB colliders in XZ. */
  resolveCircle(x: number, z: number, radius: number): { x: number; z: number } {
    const startX = x;
    const startZ = z;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius)) {
      return { x: startX, z: startZ };
    }
    const MAX_RESOLVE_STEP = 1.5;
    const limit = ARENA_HALF - 0.8 - radius;
    x = Math.max(-limit, Math.min(limit, x));
    z = Math.max(-limit, Math.min(limit, z));

    for (const b of this.colliders) {
      const closestX = Math.max(b.minX, Math.min(x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      const distSq = dx * dx + dz * dz;
      const r = Math.max(0.05, radius);
      if (distSq < r * r) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = r - dist;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          const left = x - b.minX;
          const right = b.maxX - x;
          const down = z - b.minZ;
          const up = b.maxZ - z;
          const minPen = Math.min(left, right, down, up);
          if (minPen === left) x = b.minX - r;
          else if (minPen === right) x = b.maxX + r;
          else if (minPen === down) z = b.minZ - r;
          else z = b.maxZ + r;
        }
      }
    }

    x = Math.max(-limit, Math.min(limit, x));
    z = Math.max(-limit, Math.min(limit, z));
    const dxStep = x - startX;
    const dzStep = z - startZ;
    const stepLen = Math.hypot(dxStep, dzStep);
    if (stepLen > MAX_RESOLVE_STEP) {
      x = startX + (dxStep / stepLen) * MAX_RESOLVE_STEP;
      z = startZ + (dzStep / stepLen) * MAX_RESOLVE_STEP;
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: startX, z: startZ };
    return { x, z };
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
