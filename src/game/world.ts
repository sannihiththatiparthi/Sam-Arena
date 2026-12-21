import * as THREE from 'three';
import { ARENA_HALF, WALL_HEIGHT } from './types.ts';

export interface CollisionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export class World {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly colliders: CollisionBox[] = [];
  readonly rayTargets: THREE.Object3D[] = [];

  private ambient!: THREE.AmbientLight;
  private sun!: THREE.DirectionalLight;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xd9cfa8);
    this.scene.fog = new THREE.Fog(0xd9cfa8, 25, 95);

    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 180);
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

    window.addEventListener('resize', () => this.onResize());
  }

  private buildLights(): void {
    this.ambient = new THREE.AmbientLight(0xfff1d6, 0.75);
    this.scene.add(this.ambient);

    const hemi = new THREE.HemisphereLight(0xf6e6b8, 0x8a7654, 0.65);
    hemi.position.set(0, 50, 0);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff0c8, 1.45);
    this.sun.position.set(30, 45, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const d = 45;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 120;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  private buildArena(): void {
    // Ground
    const groundGeo = new THREE.PlaneGeometry(96, 96, 1, 1);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xd8bf7a,
      roughness: 0.95,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Sand detail patches
    const patchMat = new THREE.MeshStandardMaterial({ color: 0xcdaa5e, roughness: 1, metalness: 0.0 });
    for (let i = 0; i < 40; i++) {
      const r = 1 + Math.random() * 3.5;
      const patch = new THREE.Mesh(new THREE.CircleGeometry(r, 20), patchMat);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(
        (Math.random() - 0.5) * (ARENA_HALF * 2 - 6),
        0.01,
        (Math.random() - 0.5) * (ARENA_HALF * 2 - 6),
      );
      patch.receiveShadow = true;
      this.scene.add(patch);
    }

    // Outer floor border / trim
    const trimGeo = new THREE.RingGeometry(ARENA_HALF - 0.5, ARENA_HALF + 0.8, 64);
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xbfa56a, roughness: 1 });
    const trim = new THREE.Mesh(trimGeo, trimMat);
    trim.rotation.x = -Math.PI / 2;
    trim.position.y = 0.02;
    trim.receiveShadow = true;
    this.scene.add(trim);

    // Walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xcab27a, roughness: 0.9, metalness: 0.02 });
    const wallTrimMat = new THREE.MeshStandardMaterial({ color: 0x9f8655, roughness: 0.95, metalness: 0.02 });
    const wallThickness = 1.2;
    const longGeo = new THREE.BoxGeometry(ARENA_HALF * 2 + wallThickness * 2, WALL_HEIGHT, wallThickness);
    const shortGeo = new THREE.BoxGeometry(wallThickness, WALL_HEIGHT, ARENA_HALF * 2 + wallThickness * 2);

    const makeWall = (geo: THREE.BoxGeometry, x: number, z: number) => {
      const wall = new THREE.Mesh(geo, wallMat);
      wall.position.set(x, WALL_HEIGHT / 2, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);

      // top trim
      const trimH = 0.4;
      const capGeo = new THREE.BoxGeometry(
        geo.parameters.width + 0.15,
        trimH,
        geo.parameters.depth + 0.15,
      );
      const cap = new THREE.Mesh(capGeo, wallTrimMat);
      cap.position.set(x, WALL_HEIGHT + trimH / 2 - 0.05, z);
      cap.castShadow = true;
      cap.receiveShadow = true;
      this.scene.add(cap);
    };

    makeWall(longGeo, 0, -ARENA_HALF - wallThickness / 2);
    makeWall(longGeo, 0, ARENA_HALF + wallThickness / 2);
    makeWall(shortGeo, -ARENA_HALF - wallThickness / 2, 0);
    makeWall(shortGeo, ARENA_HALF + wallThickness / 2, 0);

    // Wall colliders (inset a bit so player radius fits nicely)
    const t = wallThickness / 2 + 0.2;
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: ARENA_HALF + t, minZ: -ARENA_HALF - t, maxZ: -ARENA_HALF + 0.2, height: WALL_HEIGHT });
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: ARENA_HALF + t, minZ: ARENA_HALF - 0.2, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });
    this.colliders.push({ minX: -ARENA_HALF - t, maxX: -ARENA_HALF + 0.2, minZ: -ARENA_HALF - t, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });
    this.colliders.push({ minX: ARENA_HALF - 0.2, maxX: ARENA_HALF + t, minZ: -ARENA_HALF - t, maxZ: ARENA_HALF + t, height: WALL_HEIGHT });

    // Distant dunes / backdrop
    const duneMat = new THREE.MeshStandardMaterial({ color: 0xe3c987, roughness: 1 });
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * Math.PI * 2;
      const dist = 55 + Math.random() * 20;
      const dune = new THREE.Mesh(new THREE.SphereGeometry(10 + Math.random() * 10, 16, 12), duneMat);
      dune.scale.y = 0.35 + Math.random() * 0.2;
      dune.position.set(Math.cos(angle) * dist, -1.5, Math.sin(angle) * dist);
      dune.receiveShadow = true;
      this.scene.add(dune);
    }

    // Sky haze planes / mountain silhouettes
    const mesaMat = new THREE.MeshBasicMaterial({ color: 0xdccf9f });
    for (let i = 0; i < 6; i++) {
      const w = 30 + Math.random() * 30;
      const h = 8 + Math.random() * 10;
      const mesa = new THREE.Mesh(new THREE.BoxGeometry(w, h, 6), mesaMat);
      const a = (i / 6) * Math.PI * 2 + 0.3;
      mesa.position.set(Math.cos(a) * 80, h / 2 - 2, Math.sin(a) * 80);
      mesa.rotation.y = -a + Math.PI / 2;
      this.scene.add(mesa);
    }
  }

  private buildProps(): void {
    // Pillars / ruins as cover
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xc2a86a, roughness: 0.85, metalness: 0.03 });
    const pillarDark = new THREE.MeshStandardMaterial({ color: 0xa68d58, roughness: 0.9, metalness: 0.03 });
    const blockMat = new THREE.MeshStandardMaterial({ color: 0xb89a62, roughness: 0.95, metalness: 0.02 });

    const addPillar = (x: number, z: number, w: number, d: number, h: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const mesh = new THREE.Mesh(geo, pillarMat);
      mesh.position.set(x, h / 2, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);

      // cap
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.35, d + 0.25), pillarDark);
      cap.position.set(x, h + 0.175, z);
      cap.castShadow = true;
      cap.receiveShadow = true;
      this.scene.add(cap);

      this.colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        height: h + 0.35,
      });
      this.rayTargets.push(mesh);
      this.rayTargets.push(cap);
    };

    // Symmetric cover layout
    addPillar(-10, -10, 2.4, 2.4, 4.2);
    addPillar(10, -10, 2.4, 2.4, 4.2);
    addPillar(-10, 10, 2.4, 2.4, 4.2);
    addPillar(10, 10, 2.4, 2.4, 4.2);

    addPillar(0, -18, 6, 1.6, 2.6);
    addPillar(0, 18, 6, 1.6, 2.6);
    addPillar(-18, 0, 1.6, 6, 2.6);
    addPillar(18, 0, 1.6, 6, 2.6);

    // Central monument
    addPillar(0, 0, 2.2, 2.2, 1.2);
    const obelisk = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.5, 1.2), pillarDark);
    obelisk.position.set(0, 1.2 + 2.25, 0);
    obelisk.rotation.y = Math.PI / 8;
    obelisk.castShadow = true;
    obelisk.receiveShadow = true;
    this.scene.add(obelisk);
    this.colliders.push({ minX: -0.9, maxX: 0.9, minZ: -0.9, maxZ: 0.9, height: 5.8 });
    this.rayTargets.push(obelisk);

    // Scattered broken blocks
    for (let i = 0; i < 14; i++) {
      const w = 0.8 + Math.random() * 1.6;
      const h = 0.5 + Math.random() * 1.2;
      const d = 0.8 + Math.random() * 1.6;
      const block = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blockMat);
      let x = 0;
      let z = 0;
      for (let tries = 0; tries < 20; tries++) {
        x = (Math.random() - 0.5) * (ARENA_HALF * 2 - 10);
        z = (Math.random() - 0.5) * (ARENA_HALF * 2 - 10);
        if (Math.hypot(x, z) > 7) break;
      }
      block.position.set(x, h / 2, z);
      block.rotation.y = Math.random() * Math.PI;
      block.castShadow = true;
      block.receiveShadow = true;
      this.scene.add(block);
      this.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, height: h });
      this.rayTargets.push(block);
    }

    // Some decorative "rubble" (non-colliding)
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0xa99263, roughness: 1 });
    for (let i = 0; i < 30; i++) {
      const s = 0.2 + Math.random() * 0.6;
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rubbleMat);
      stone.position.set((Math.random() - 0.5) * (ARENA_HALF * 2 - 4), s * 0.3, (Math.random() - 0.5) * (ARENA_HALF * 2 - 4));
      stone.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      stone.castShadow = true;
      stone.receiveShadow = true;
      this.scene.add(stone);
    }
  }

  /** Resolve a circle (player/enemy) against static AABB colliders in XZ. */
  resolveCircle(x: number, z: number, radius: number): { x: number; z: number } {
    // Clamp to arena bounds first
    const limit = ARENA_HALF - 0.8 - radius;
    x = Math.max(-limit, Math.min(limit, x));
    z = Math.max(-limit, Math.min(limit, z));

    for (const b of this.colliders) {
      // Only collide with boxes that are meaningfully above ground (all are)
      const closestX = Math.max(b.minX, Math.min(x, b.maxX));
      const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      const distSq = dx * dx + dz * dz;
      const r = radius;
      if (distSq < r * r) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = r - dist;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          // Center is inside box; push out along shortest axis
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

    // Clamp again after resolution
    x = Math.max(-limit, Math.min(limit, x));
    z = Math.max(-limit, Math.min(limit, z));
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
