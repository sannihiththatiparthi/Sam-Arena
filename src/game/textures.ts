// Procedural canvas PBR textures + sprites. No external assets; everything is generated
// once and cached. Color maps use sRGB; data maps (bump/roughness/emissive masks) stay linear.
import * as THREE from 'three';
import type { ThemeId } from './theme.ts';

const texCache = new Map<string, THREE.Texture>();
const tiledCache = new Map<string, THREE.Texture>();

function mulberry(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h = w): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  return { c, g };
}

function finish(c: HTMLCanvasElement, srgb: boolean, repeat = true): THREE.Texture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Base (repeat 1x1) texture by name. Use tiled() for repeated surfaces. */
export function tex(name: string): THREE.Texture {
  const hit = texCache.get(name);
  if (hit) return hit;
  const built = build(name);
  texCache.set(name, built);
  return built;
}

/** Cached repeat clone sharing the same canvas image. */
export function tiled(name: string, rx: number, ry: number): THREE.Texture {
  const key = `${name}@${rx}x${ry}`;
  const hit = tiledCache.get(key);
  if (hit) return hit;
  const base = tex(name);
  const clone = base.clone();
  clone.wrapS = base.wrapS;
  clone.wrapT = base.wrapT;
  clone.repeat.set(rx, ry);
  clone.needsUpdate = true;
  tiledCache.set(key, clone);
  return clone;
}

function build(name: string): THREE.Texture {
  switch (name) {
    case 'sand': return sandAlbedo();
    case 'sand_bump': return sandBump();
    case 'sand_rough': return noiseMap(256, 0.78, 0.22, 91);
    case 'ash': return ashAlbedo();
    case 'ash_bump': return ashBump();
    case 'sandstone': return ashlarAlbedo(false);
    case 'ashlar_bump': return ashlarBump(false);
    case 'stoneDark': return ashlarAlbedo(true);
    case 'dark_bump': return ashlarBump(true);
    case 'stone_rough': return noiseMap(256, 0.82, 0.16, 33);
    case 'relief': return reliefMap('albedo');
    case 'relief_bump': return reliefMap('bump');
    case 'relief_emissive': return reliefMap('emissive');
    case 'metal': return metalPanelsAlbedo();
    case 'metal_bump': return metalPanelsBump();
    case 'metal_rough': return metalPanelsRough();
    case 'metal_wall': return metalWallAlbedo();
    case 'metal_wall_bump': return metalWallBump();
    case 'hazard': return hazardAlbedo();
    case 'grating': return gratingAlbedo();
    case 'grating_bump': return gratingBump();
    case 'rock': return rockAlbedo();
    case 'rock_bump': return rockBump();
    case 'crateWood': return crateWoodAlbedo();
    case 'crateWood_bump': return crateWoodBump();
    case 'crateMetal': return crateMetalAlbedo();
    case 'crateMetal_bump': return crateMetalBump();
    case 'barrel': return barrelAlbedo();
    case 'barrel_bump': return barrelBump();
    case 'gunMetal': return gunMetalAlbedo();
    case 'gunMetal_bump': return brushedBump(128, 0.5, 71);
    case 'gunMetal_rough': return brushedRough(128, 0.34, 0.22, 17);
    case 'gunSteel': return gunSteelAlbedo();
    case 'gunPolymer': return gunPolymerAlbedo();
    case 'gunPolymer_bump': return gunPolymerBump();
    case 'gunWood': return gunWoodAlbedo();
    case 'gunWood_bump': return gunWoodBump();
    case 'gunBrass': return gunBrassAlbedo();
    case 'flash': return flashSprite();
    case 'dust': return dustSprite();
    case 'scorch': return scorchSprite();
    case 'creatureSkin': return creatureSkinAlbedo();
    case 'creatureSkin_bump': return creatureSkinBump();
    case 'creatureChitin': return creatureChitinAlbedo();
    case 'creatureChitin_bump': return creatureChitinBump();
    case 'creatureBone': return creatureBoneAlbedo();
    case 'creatureMembrane': return creatureMembraneAlbedo();
    default: return noiseMap(64, 0.5, 0.1, 5);
  }
}

function noiseColor(base: [number, number, number], variance: number, rng: () => number): string {
  const d = (rng() - 0.5) * 2 * variance;
  const r = Math.max(0, Math.min(255, Math.round(base[0] + d)));
  const g = Math.max(0, Math.min(255, Math.round(base[1] + d)));
  const b = Math.max(0, Math.min(255, Math.round(base[2] + d)));
  return `rgb(${r},${g},${b})`;
}

function noiseMap(size: number, base: number, contrast: number, seed: number): THREE.Texture {
  const { c, g } = makeCanvas(size);
  const rng = mulberry(seed);
  const img = g.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round((base + (rng() - 0.5) * contrast) * 255)));
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return finish(c, false);
}

function speckle(g: CanvasRenderingContext2D, w: number, h: number, rng: () => number, count: number, colors: string[], minR = 0.4, maxR = 1.6): void {
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[Math.floor(rng() * colors.length)];
    const r = minR + rng() * (maxR - minR);
    g.beginPath();
    g.arc(rng() * w, rng() * h, r, 0, Math.PI * 2);
    g.fill();
  }
}

// ---------------------------------------------------------------- desert ground
function sandAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(101);
  const grad = g.createLinearGradient(0, 0, s, s);
  grad.addColorStop(0, '#c8a56f');
  grad.addColorStop(0.5, '#bf9962');
  grad.addColorStop(1, '#c9a873');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  // Wind ripples.
  for (let y = 0; y < s; y += 14) {
    g.strokeStyle = `rgba(255,236,196,${0.1 + rng() * 0.12})`;
    g.lineWidth = 2 + rng() * 2;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y + Math.sin(x * 0.045 + y * 0.08) * 5 + Math.sin(x * 0.11) * 2;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    g.strokeStyle = 'rgba(90,62,32,0.14)';
    g.lineWidth = 2;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y + 5 + Math.sin(x * 0.045 + y * 0.08) * 5;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  speckle(g, s, s, rng, 900, ['rgba(255,238,200,0.25)', 'rgba(90,64,34,0.25)', 'rgba(60,44,28,0.3)'], 0.4, 1.5);
  // A few pebbles and cracks.
  for (let i = 0; i < 26; i++) {
    const x = rng() * s, y = rng() * s, r = 1.5 + rng() * 3;
    g.fillStyle = `rgba(${120 + rng() * 40 | 0},${96 + rng() * 30 | 0},${64 + rng() * 20 | 0},0.75)`;
    g.beginPath(); g.ellipse(x, y, r, r * 0.7, rng() * 3, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,240,210,0.22)';
    g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.4, r * 0.3, 0, 0, Math.PI * 2); g.fill();
  }
  return finish(c, true);
}

function sandBump(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(102);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 12) {
    g.strokeStyle = `rgba(255,255,255,${0.14 + rng() * 0.12})`;
    g.lineWidth = 2;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y + Math.sin(x * 0.045 + y * 0.07) * 5;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y + 5 + Math.sin(x * 0.045 + y * 0.07) * 5;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  speckle(g, s, s, rng, 700, ['rgba(255,255,255,0.35)', 'rgba(0,0,0,0.35)'], 0.4, 1.3);
  return finish(c, false);
}

function ashAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(301);
  g.fillStyle = '#34302c';
  g.fillRect(0, 0, s, s);
  // Cold ash drifts.
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(${70 + rng() * 30 | 0},${66 + rng() * 26 | 0},${60 + rng() * 22 | 0},0.25)`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 10 + rng() * 30, 4 + rng() * 12, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  speckle(g, s, s, rng, 900, ['rgba(180,170,150,0.22)', 'rgba(10,8,6,0.4)', 'rgba(120,40,22,0.22)'], 0.4, 1.6);
  // Ember cracks (very subtle).
  for (let i = 0; i < 7; i++) {
    let x = rng() * s, y = rng() * s;
    g.strokeStyle = `rgba(190,${50 + rng() * 40 | 0},20,${0.28 + rng() * 0.2})`;
    g.lineWidth = 0.9 + rng() * 0.9;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 7; k++) {
      x += (rng() - 0.5) * 26; y += (rng() - 0.5) * 26;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // Scattered bone flecks.
  for (let i = 0; i < 20; i++) {
    const x = rng() * s, y = rng() * s, a = rng() * Math.PI;
    g.strokeStyle = 'rgba(196,184,160,0.42)';
    g.lineWidth = 1.6 + rng() * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * (4 + rng() * 8), y + Math.sin(a) * (4 + rng() * 8));
    g.stroke();
  }
  return finish(c, true);
}

function ashBump(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(302);
  g.fillStyle = '#7c7c7c';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 240; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.2)';
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 2 + rng() * 14, 1 + rng() * 5, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  speckle(g, s, s, rng, 700, ['rgba(255,255,255,0.3)', 'rgba(0,0,0,0.35)'], 0.4, 1.4);
  return finish(c, false);
}

// ---------------------------------------------------------------- stone blocks
const STONE_LIGHT = { base: [176, 154, 118] as [number, number, number], mortar: '#5d4d37', hi: 'rgba(255,240,205,0.25)' };
const STONE_DARK = { base: [82, 74, 66] as [number, number, number], mortar: '#18140f', hi: 'rgba(190,180,165,0.2)' };

function ashlarAlbedo(dark: boolean): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(dark ? 411 : 401);
  const pal = dark ? STONE_DARK : STONE_LIGHT;
  g.fillStyle = pal.mortar;
  g.fillRect(0, 0, s, s);
  const rows = 4, cols = 2;
  const bh = s / rows, bw = s / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * bw * 0.5;
    for (let k = -1; k <= cols; k++) {
      const x = k * bw + off;
      const y = r * bh;
      const shade = (rng() - 0.5) * (dark ? 16 : 26);
      const base: [number, number, number] = [pal.base[0] + shade, pal.base[1] + shade, pal.base[2] + shade * 0.8];
      g.fillStyle = noiseColor(base, 6, rng);
      g.fillRect(x + 2.5, y + 2.5, bw - 5, bh - 5);
      // Top-left highlight, bottom-right shade (chiseled bevel).
      g.fillStyle = pal.hi;
      g.fillRect(x + 3, y + 3, bw - 6, 2.5);
      g.fillRect(x + 3, y + 3, 2.5, bh - 6);
      g.fillStyle = dark ? 'rgba(0,0,0,0.34)' : 'rgba(70,50,28,0.24)';
      g.fillRect(x + 3, y + bh - 5.5, bw - 6, 2.5);
      g.fillRect(x + bw - 5.5, y + 3, 2.5, bh - 6);
      // Weathering pocks and chisel strokes.
      for (let i = 0; i < 20; i++) {
        g.fillStyle = rng() > 0.5 ? 'rgba(255,245,220,0.08)' : 'rgba(25,16,8,0.15)';
        g.fillRect(x + 4 + rng() * (bw - 10), y + 4 + rng() * (bh - 10), 1 + rng() * 4, 1 + rng() * 2);
      }
      // A crack here and there.
      if (rng() < 0.45) {
        g.strokeStyle = 'rgba(20,12,6,0.4)';
        g.lineWidth = 1;
        g.beginPath();
        let cx = x + 8 + rng() * (bw - 20), cy = y + 4;
        g.moveTo(cx, cy);
        for (let j = 0; j < 5; j++) {
          cx += (rng() - 0.5) * 16; cy += 4 + rng() * 8;
          g.lineTo(cx, cy);
        }
        g.stroke();
      }
    }
  }
  if (!dark) {
    // Sand-blasted lower dust in the seams.
    speckle(g, s, s, rng, 360, ['rgba(222,190,136,0.3)', 'rgba(72,52,30,0.25)'], 0.4, 1.8);
  } else {
    speckle(g, s, s, rng, 260, ['rgba(140,120,100,0.22)', 'rgba(0,0,0,0.4)', 'rgba(96,30,18,0.16)'], 0.4, 1.8);
  }
  return finish(c, true);
}

function ashlarBump(dark: boolean): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(dark ? 421 : 422);
  g.fillStyle = '#1f1f1f';
  g.fillRect(0, 0, s, s);
  const rows = 4, cols = 2, bh = s / rows, bw = s / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * bw * 0.5;
    for (let k = -1; k <= cols; k++) {
      const x = k * bw + off, y = r * bh;
      g.fillStyle = '#b4b4b4';
      g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
      g.fillStyle = '#e8e8e8';
      g.fillRect(x + 3, y + 3, bw - 6, 3);
      g.fillStyle = '#666';
      g.beginPath();
      for (let i = 0; i < 26; i++) {
        g.fillRect(x + 4 + rng() * (bw - 12), y + 5 + rng() * (bh - 12), 1 + rng() * 4, 1 + rng() * 3);
      }
      g.fill();
    }
  }
  speckle(g, s, s, rng, 300, ['rgba(255,255,255,0.3)', 'rgba(0,0,0,0.3)'], 0.5, 2);
  return finish(c, false);
}

const GLYPHS: Array<(g: CanvasRenderingContext2D, x: number, y: number, s: number) => void> = [
  // Sun disc with rays
  (g, x, y, s) => {
    g.beginPath(); g.arc(x, y, s * 0.22, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * s * 0.3, y + Math.sin(a) * s * 0.3);
      g.lineTo(x + Math.cos(a) * s * 0.46, y + Math.sin(a) * s * 0.46);
      g.stroke();
    }
  },
  // Eye / watch sigil
  (g, x, y, s) => {
    g.beginPath();
    g.moveTo(x - s * 0.45, y); g.quadraticCurveTo(x, y - s * 0.45, x + s * 0.45, y);
    g.quadraticCurveTo(x, y + s * 0.45, x - s * 0.45, y); g.stroke();
    g.beginPath(); g.arc(x, y, s * 0.14, 0, Math.PI * 2); g.stroke();
  },
  // Zigzag river
  (g, x, y, s) => {
    g.beginPath();
    g.moveTo(x - s * 0.45, y + s * 0.2);
    g.lineTo(x - s * 0.2, y - s * 0.25); g.lineTo(x, y + s * 0.15);
    g.lineTo(x + s * 0.2, y - s * 0.25); g.lineTo(x + s * 0.45, y + s * 0.2);
    g.stroke();
    g.beginPath(); g.moveTo(x - s * 0.4, y + s * 0.38); g.lineTo(x + s * 0.4, y + s * 0.38); g.stroke();
  },
  // Diamond / obelisk
  (g, x, y, s) => {
    g.beginPath();
    g.moveTo(x, y - s * 0.45); g.lineTo(x + s * 0.28, y); g.lineTo(x, y + s * 0.45); g.lineTo(x - s * 0.28, y);
    g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(x, y - s * 0.2); g.lineTo(x, y + s * 0.2); g.stroke();
  },
  // Stacked bars / tally
  (g, x, y, s) => {
    for (let i = -1; i <= 1; i++) {
      g.beginPath(); g.moveTo(x - s * 0.36, y + i * s * 0.22); g.lineTo(x + s * 0.36, y + i * s * 0.22); g.stroke();
    }
    g.beginPath(); g.moveTo(x - s * 0.2, y - s * 0.38); g.lineTo(x - s * 0.2, y + s * 0.38); g.stroke();
    g.beginPath(); g.moveTo(x + s * 0.2, y - s * 0.38); g.lineTo(x + s * 0.2, y + s * 0.38); g.stroke();
  },
  // Spiral / sun coil
  (g, x, y, s) => {
    g.beginPath();
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const a = t * Math.PI * 3.2;
      const r = s * 0.08 + t * s * 0.36;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.stroke();
  },
  // Crossed blades / sentinel
  (g, x, y, s) => {
    g.beginPath(); g.moveTo(x - s * 0.36, y - s * 0.36); g.lineTo(x + s * 0.36, y + s * 0.36); g.stroke();
    g.beginPath(); g.moveTo(x + s * 0.36, y - s * 0.36); g.lineTo(x - s * 0.36, y + s * 0.36); g.stroke();
    g.beginPath(); g.arc(x, y, s * 0.3, 0, Math.PI * 2); g.stroke();
  },
];

function drawGlyphRow(g: CanvasRenderingContext2D, w: number, y: number, size: number, seed: number, mode: 'albedo' | 'bump' | 'emissive'): void {
  const rng = mulberry(seed);
  const count = Math.floor(w / (size * 1.35));
  const gap = w / count;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let i = 0; i < count; i++) {
    const glyph = GLYPHS[Math.floor(rng() * GLYPHS.length)];
    const cx = gap * (i + 0.5), cy = y;
    g.lineWidth = Math.max(2, size * 0.085);
    if (mode === 'albedo') {
      g.strokeStyle = 'rgba(38,26,14,0.85)';
      glyph(g, cx, cy, size);
      g.strokeStyle = 'rgba(255,236,200,0.22)';
      g.lineWidth = 1.2;
      glyph(g, cx + 1.4, cy + 1.6, size);
    } else if (mode === 'bump') {
      g.strokeStyle = 'rgba(20,20,20,0.9)';
      glyph(g, cx, cy, size);
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 1;
      glyph(g, cx + 1.5, cy + 1.5, size);
    } else {
      g.strokeStyle = 'rgba(255,255,255,0.92)';
      glyph(g, cx, cy, size * 0.86);
    }
  }
  g.restore();
}

function reliefMap(mode: 'albedo' | 'bump' | 'emissive'): THREE.Texture {
  const w = 512, h = 128;
  const { c, g } = makeCanvas(w, h);
  const rng = mulberry(451);
  if (mode === 'emissive') {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    // Borders + glyph row glow softly.
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(0, 10, w, 3); g.fillRect(0, h - 13, w, 3);
    drawGlyphRow(g, w, h * 0.5, 62, 88, 'emissive');
    return finish(c, true);
  }
  if (mode === 'albedo') {
    g.fillStyle = '#b39a74';
    g.fillRect(0, 0, w, h);
    // Frieze frame.
    g.fillStyle = '#6a5438';
    g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
    g.fillStyle = '#d8c39a';
    g.fillRect(0, 8, w, 4); g.fillRect(0, h - 12, w, 4);
    // Recessed panel.
    g.fillStyle = 'rgba(60,42,22,0.28)';
    g.fillRect(10, 16, w - 20, h - 32);
    // Sandstone noise.
    for (let i = 0; i < 420; i++) {
      g.fillStyle = rng() > 0.5 ? 'rgba(255,240,210,0.08)' : 'rgba(40,24,10,0.12)';
      g.fillRect(rng() * w, rng() * h, 2 + rng() * 10, 1 + rng() * 3);
    }
    drawGlyphRow(g, w, h * 0.52, 60, 88, 'albedo');
  } else {
    g.fillStyle = '#a8a8a8';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#303030';
    g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
    g.fillStyle = '#c8c8c8';
    g.fillRect(0, 8, w, 4); g.fillRect(0, h - 12, w, 4);
    g.fillStyle = '#8a8a8a';
    g.fillRect(10, 16, w - 20, h - 32);
    speckle(g, w, h, rng, 200, ['rgba(255,255,255,0.2)', 'rgba(0,0,0,0.18)'], 0.5, 2.5);
    drawGlyphRow(g, w, h * 0.52, 60, 88, 'bump');
  }
  return finish(c, true);
}

// ---------------------------------------------------------------- foundry panels
function metalPanelsAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(501);
  g.fillStyle = '#2a3138';
  g.fillRect(0, 0, s, s);
  const cells = 2, cs = s / cells;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const x = i * cs, y = j * cs;
      const v = 62 + rng() * 24;
      g.fillStyle = `rgb(${v * 0.82 | 0},${v * 0.95 | 0},${v * 1.08 | 0})`;
      g.fillRect(x + 4, y + 4, cs - 8, cs - 8);
      // Brushed streaks.
      for (let k = 0; k < 40; k++) {
        g.strokeStyle = rng() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.1)';
        g.lineWidth = 1;
        const yy = y + 6 + rng() * (cs - 12);
        g.beginPath(); g.moveTo(x + 6, yy); g.lineTo(x + cs - 6, yy + (rng() - 0.5) * 2); g.stroke();
      }
      // Bevel.
      g.fillStyle = 'rgba(190,220,240,0.2)';
      g.fillRect(x + 4, y + 4, cs - 8, 2); g.fillRect(x + 4, y + 4, 2, cs - 8);
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(x + 4, y + cs - 6, cs - 8, 2); g.fillRect(x + cs - 6, y + 4, 2, cs - 8);
      // Rivets.
      for (const [rx, ry] of [[10, 10], [cs - 10, 10], [10, cs - 10], [cs - 10, cs - 10], [cs * 0.5, 10], [cs * 0.5, cs - 10]]) {
        g.fillStyle = 'rgba(15,18,22,0.85)';
        g.beginPath(); g.arc(x + rx, y + ry, 3.2, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(180,205,225,0.55)';
        g.beginPath(); g.arc(x + rx - 1, y + ry - 1, 1.6, 0, Math.PI * 2); g.fill();
      }
      // Vent slots / caution marks / stencil bars.
      const deco = (i + j) % 4;
      if (deco === 0) {
        for (let k = 0; k < 4; k++) {
          g.fillStyle = 'rgba(8,10,13,0.8)';
          g.fillRect(x + 24, y + 36 + k * 10, cs - 48, 4);
          g.fillStyle = 'rgba(150,180,200,0.16)';
          g.fillRect(x + 24, y + 40 + k * 10, cs - 48, 1.5);
        }
      } else if (deco === 1) {
        g.fillStyle = 'rgba(220,170,60,0.5)';
        g.fillRect(x + 20, y + cs * 0.5 - 3, cs - 40, 6);
        g.fillStyle = 'rgba(20,22,26,0.8)';
        for (let k = 0; k < 6; k++) g.fillRect(x + 24 + k * 14, y + cs * 0.5 - 3, 7, 6);
      } else if (deco === 2) {
        g.strokeStyle = 'rgba(170,200,220,0.28)';
        g.lineWidth = 2;
        g.strokeRect(x + 22, y + 24, cs * 0.36, cs * 0.36);
        g.fillStyle = 'rgba(170,200,220,0.25)';
        g.fillRect(x + 28, y + 30, cs * 0.2, 3); g.fillRect(x + 28, y + 38, cs * 0.28, 3); g.fillRect(x + 28, y + 46, cs * 0.14, 3);
      } else {
        // Grime streak from the top seam.
        const gr = g.createLinearGradient(0, y + 4, 0, y + 60);
        gr.addColorStop(0, 'rgba(10,8,6,0.45)'); gr.addColorStop(1, 'rgba(10,8,6,0)');
        g.fillStyle = gr;
        g.fillRect(x + cs * 0.25, y + 4, 12, 56);
        g.fillRect(x + cs * 0.7, y + 4, 7, 44);
      }
    }
  }
  // Rust hints & scratches.
  for (let i = 0; i < 14; i++) {
    g.fillStyle = `rgba(150,72,30,${0.08 + rng() * 0.12})`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 4 + rng() * 14, 2 + rng() * 6, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 22; i++) {
    g.strokeStyle = `rgba(215,230,245,${0.06 + rng() * 0.1})`;
    g.lineWidth = 0.8;
    const x = rng() * s, y = rng() * s;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng() - 0.5) * 30, y + (rng() - 0.5) * 12); g.stroke();
  }
  return finish(c, true);
}

function metalPanelsBump(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(502);
  g.fillStyle = '#262626';
  g.fillRect(0, 0, s, s);
  const cs = s / 2;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = i * cs, y = j * cs;
    g.fillStyle = '#b0b0b0';
    g.fillRect(x + 4, y + 4, cs - 8, cs - 8);
    g.fillStyle = '#e4e4e4';
    g.fillRect(x + 4, y + 4, cs - 8, 3); g.fillRect(x + 4, y + 4, 3, cs - 8);
    g.fillStyle = '#6a6a6a';
    g.fillRect(x + 4, y + cs - 7, cs - 8, 3); g.fillRect(x + cs - 7, y + 4, 3, cs - 8);
    for (let k = 0; k < 40; k++) {
      g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.18)';
      g.fillRect(x + 6, y + 6 + rng() * (cs - 12), cs - 12, 1);
    }
    if ((i + j) % 4 === 0) {
      g.fillStyle = '#2a2a2a';
      for (let k = 0; k < 4; k++) g.fillRect(x + 24, y + 36 + k * 10, cs - 48, 4);
    }
    for (const [rx, ry] of [[10, 10], [cs - 10, 10], [10, cs - 10], [cs - 10, cs - 10]]) {
      g.fillStyle = '#f0f0f0';
      g.beginPath(); g.arc(x + rx, y + ry, 3.4, 0, Math.PI * 2); g.fill();
    }
  }
  return finish(c, false);
}

function metalPanelsRough(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(503);
  g.fillStyle = 'rgb(96,96,96)';
  g.fillRect(0, 0, s, s);
  const cs = s / 2;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = i * cs, y = j * cs;
    const v = 70 + rng() * 50;
    g.fillStyle = `rgb(${v | 0},${v | 0},${v | 0})`;
    g.fillRect(x + 4, y + 4, cs - 8, cs - 8);
    for (let k = 0; k < 18; k++) {
      const gv = v + (rng() - 0.4) * 80;
      g.fillStyle = `rgba(${gv | 0},${gv | 0},${gv | 0},0.3)`;
      g.beginPath();
      g.ellipse(x + rng() * cs, y + rng() * cs, 5 + rng() * 18, 3 + rng() * 8, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Seams are rougher.
  g.fillStyle = 'rgb(215,215,215)';
  g.fillRect(0, 0, s, 4); g.fillRect(0, cs - 2, s, 4); g.fillRect(0, s - 4, s, 4);
  g.fillRect(0, 0, 4, s); g.fillRect(cs - 2, 0, 4, s); g.fillRect(s - 4, 0, 4, s);
  return finish(c, false);
}

function metalWallAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(511);
  g.fillStyle = '#1d2329';
  g.fillRect(0, 0, s, s);
  // Tall ribbed wall panels.
  const ribs = 4, rw = s / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * rw;
    const v = 54 + rng() * 24;
    g.fillStyle = `rgb(${v * 0.8 | 0},${v * 0.94 | 0},${v * 1.08 | 0})`;
    g.fillRect(x + 3, 0, rw - 6, s);
    g.fillStyle = 'rgba(175,205,230,0.2)';
    g.fillRect(x + 3, 0, 3, s);
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(x + rw - 6, 0, 3, s);
    // Horizontal seams.
    for (let y = 64; y < s; y += 64) {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(x + 3, y, rw - 6, 3);
      g.fillStyle = 'rgba(180,210,235,0.16)';
      g.fillRect(x + 3, y + 3, rw - 6, 1.5);
    }
    // Rivet columns.
    for (let y = 16; y < s; y += 32) {
      for (const rx of [x + rw * 0.32, x + rw * 0.68]) {
        g.fillStyle = 'rgba(10,12,15,0.8)';
        g.beginPath(); g.arc(rx, y, 2.6, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(190,215,235,0.4)';
        g.beginPath(); g.arc(rx - 0.8, y - 0.8, 1.2, 0, Math.PI * 2); g.fill();
      }
    }
    // Rust drips.
    if (rng() < 0.7) {
      const gx = x + 8 + rng() * (rw - 20);
      const gr = g.createLinearGradient(0, 0, 0, 110);
      gr.addColorStop(0, 'rgba(150,70,28,0.36)'); gr.addColorStop(1, 'rgba(150,70,28,0)');
      g.fillStyle = gr;
      g.fillRect(gx, 64, 6 + rng() * 8, 110);
    }
  }
  // Horizontal mid-band with bolts.
  g.fillStyle = '#2a333c';
  g.fillRect(0, s * 0.46, s, 18);
  g.fillStyle = 'rgba(200,225,245,0.2)';
  g.fillRect(0, s * 0.46, s, 2);
  g.fillStyle = 'rgba(0,0,0,0.4)';
  g.fillRect(0, s * 0.46 + 16, s, 2);
  for (let x = 8; x < s; x += 16) {
    g.fillStyle = 'rgba(190,215,235,0.35)';
    g.beginPath(); g.arc(x, s * 0.46 + 9, 2, 0, Math.PI * 2); g.fill();
  }
  speckle(g, s, s, rng, 160, ['rgba(255,255,255,0.06)', 'rgba(0,0,0,0.16)', 'rgba(140,70,30,0.12)'], 0.5, 2.4);
  return finish(c, true);
}

function metalWallBump(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  g.fillStyle = '#2c2c2c';
  g.fillRect(0, 0, s, s);
  const rw = s / 4;
  for (let i = 0; i < 4; i++) {
    const x = i * rw;
    g.fillStyle = '#a8a8a8';
    g.fillRect(x + 3, 0, rw - 6, s);
    g.fillStyle = '#d4d4d4';
    g.fillRect(x + 3, 0, 3, s);
    g.fillStyle = '#5c5c5c';
    g.fillRect(x + rw - 6, 0, 3, s);
    for (let y = 64; y < s; y += 64) { g.fillStyle = '#565656'; g.fillRect(x + 3, y, rw - 6, 3); }
  }
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, s * 0.46, s, 18);
  return finish(c, false);
}

function hazardAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(521);
  g.fillStyle = '#d8a21e';
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#17191d';
  const step = 32;
  for (let x = -s; x < s * 2; x += step) {
    g.beginPath();
    g.moveTo(x, 0); g.lineTo(x + step * 0.55, 0); g.lineTo(x + step * 0.55 + s, s); g.lineTo(x + s, s);
    g.closePath(); g.fill();
  }
  // Wear, chipped paint, grime.
  for (let i = 0; i < 46; i++) {
    g.fillStyle = rng() > 0.45 ? 'rgba(30,26,22,0.55)' : 'rgba(200,190,170,0.3)';
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 1 + rng() * 5, 0.8 + rng() * 2.5, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 12; i++) {
    g.strokeStyle = 'rgba(20,18,16,0.35)';
    g.lineWidth = 1;
    const x = rng() * s, y = rng() * s;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng() - 0.5) * 24, y + (rng() - 0.5) * 10); g.stroke();
  }
  return finish(c, true);
}

function gratingAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(531);
  g.fillStyle = '#232930';
  g.fillRect(0, 0, s, s);
  // Catwalk grating: raised round bars in a diamond pattern.
  g.strokeStyle = '#4f5b66';
  g.lineWidth = 5;
  for (let k = -s; k < s * 2; k += 16) {
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k + s, s); g.stroke();
    g.beginPath(); g.moveTo(k + s, 0); g.lineTo(k, s); g.stroke();
  }
  g.strokeStyle = 'rgba(190,215,235,0.3)';
  g.lineWidth = 1.2;
  for (let k = -s; k < s * 2; k += 16) {
    g.beginPath(); g.moveTo(k - 1.5, 0); g.lineTo(k + s - 1.5, s); g.stroke();
  }
  // Frame border.
  g.fillStyle = '#3d4751';
  g.fillRect(0, 0, s, 5); g.fillRect(0, s - 5, s, 5); g.fillRect(0, 0, 5, s); g.fillRect(s - 5, 0, 5, s);
  speckle(g, s, s, rng, 60, ['rgba(0,0,0,0.35)', 'rgba(160,180,200,0.18)', 'rgba(140,70,30,0.18)'], 0.5, 1.8);
  return finish(c, true);
}

function gratingBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  g.fillStyle = '#202020';
  g.fillRect(0, 0, s, s);
  g.strokeStyle = '#d8d8d8';
  g.lineWidth = 5;
  for (let k = -s; k < s * 2; k += 16) {
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k + s, s); g.stroke();
    g.beginPath(); g.moveTo(k + s, 0); g.lineTo(k, s); g.stroke();
  }
  g.fillStyle = '#b0b0b0';
  g.fillRect(0, 0, s, 5); g.fillRect(0, s - 5, s, 5); g.fillRect(0, 0, 5, s); g.fillRect(s - 5, 0, 5, s);
  return finish(c, false);
}

function rockAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(541);
  g.fillStyle = '#7c6c58';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const v = 90 + rng() * 70;
    g.fillStyle = `rgba(${v | 0},${v * 0.86 | 0},${v * 0.68 | 0},0.35)`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 8 + rng() * 32, 5 + rng() * 18, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // Strata lines.
  for (let y = 0; y < s; y += 22) {
    g.strokeStyle = `rgba(36,26,16,${0.2 + rng() * 0.18})`;
    g.lineWidth = 1.5 + rng() * 2;
    g.beginPath();
    for (let x = 0; x <= s; x += 16) {
      const yy = y + Math.sin(x * 0.05 + y * 0.2) * 6 + (rng() - 0.5) * 4;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  speckle(g, s, s, rng, 500, ['rgba(255,235,205,0.16)', 'rgba(0,0,0,0.25)'], 0.5, 2);
  return finish(c, true);
}

function rockBump(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(542);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 180; i++) {
    const v = 60 + rng() * 150;
    g.fillStyle = `rgba(${v | 0},${v | 0},${v | 0},0.3)`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 4 + rng() * 20, 2 + rng() * 10, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let y = 0; y < s; y += 22) {
    g.strokeStyle = 'rgba(0,0,0,0.4)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let x = 0; x <= s; x += 16) {
      const yy = y + Math.sin(x * 0.05 + y * 0.2) * 6;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  return finish(c, false);
}

// ---------------------------------------------------------------- crates & barrels
function crateWoodAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(601);
  g.fillStyle = '#8a5e32';
  g.fillRect(0, 0, s, s);
  // Planks.
  for (let i = 0; i < 4; i++) {
    const y = i * (s / 4);
    const v = 120 + rng() * 46;
    g.fillStyle = `rgb(${v | 0},${v * 0.68 | 0},${v * 0.36 | 0})`;
    g.fillRect(0, y + 2, s, s / 4 - 4);
    for (let k = 0; k < 8; k++) {
      g.strokeStyle = `rgba(50,28,10,${0.14 + rng() * 0.2})`;
      g.lineWidth = 1;
      const yy = y + 4 + rng() * (s / 4 - 8);
      g.beginPath();
      g.moveTo(0, yy);
      g.bezierCurveTo(s * 0.3, yy + (rng() - 0.5) * 4, s * 0.6, yy + (rng() - 0.5) * 4, s, yy);
      g.stroke();
    }
    g.fillStyle = 'rgba(25,14,6,0.7)';
    g.fillRect(0, y, s, 2.5);
    g.fillStyle = 'rgba(255,220,170,0.14)';
    g.fillRect(0, y + 2.5, s, 1.2);
  }
  // Iron edge bands + corner brackets.
  g.fillStyle = '#3b3f45';
  g.fillRect(0, 0, s, 9); g.fillRect(0, s - 9, s, 9); g.fillRect(0, 0, 9, s); g.fillRect(s - 9, 0, 9, s);
  g.fillStyle = 'rgba(200,220,240,0.24)';
  g.fillRect(0, 0, s, 2); g.fillRect(0, 0, 2, s);
  g.fillStyle = 'rgba(0,0,0,0.5)';
  for (const [x, y] of [[5, 5], [s - 5, 5], [5, s - 5], [s - 5, s - 5], [s / 2, 5], [s / 2, s - 5], [5, s / 2], [s - 5, s / 2]]) {
    g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2); g.fill();
  }
  // Diagonal brace.
  g.strokeStyle = 'rgba(58,40,22,0.85)';
  g.lineWidth = 7;
  g.beginPath(); g.moveTo(9, s - 9); g.lineTo(s - 9, 9); g.stroke();
  g.strokeStyle = 'rgba(210,165,110,0.25)';
  g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(9, s - 13); g.lineTo(s - 13, 9); g.stroke();
  // Stencil block (no text, just hazard blocks).
  g.fillStyle = 'rgba(236,224,190,0.6)';
  g.fillRect(18, 22, 26, 5); g.fillRect(18, 31, 18, 5); g.fillRect(18, 40, 22, 5);
  g.fillStyle = 'rgba(200,70,40,0.55)';
  g.fillRect(s - 44, s - 44, 24, 24);
  return finish(c, true);
}

function crateWoodBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(602);
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 4; i++) {
    const y = i * (s / 4);
    g.fillStyle = '#b8b8b8';
    g.fillRect(0, y + 3, s, s / 4 - 6);
    g.fillStyle = '#444';
    g.fillRect(0, y, s, 3);
  }
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  for (let k = 0; k < 50; k++) {
    const y = rng() * s, x = rng() * s;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 10 + rng() * 20, y); g.stroke();
  }
  g.strokeStyle = '#e8e8e8'; g.lineWidth = 7;
  g.beginPath(); g.moveTo(9, s - 9); g.lineTo(s - 9, 9); g.stroke();
  g.fillStyle = '#d0d0d0';
  g.fillRect(0, 0, s, 9); g.fillRect(0, s - 9, s, 9); g.fillRect(0, 0, 9, s); g.fillRect(s - 9, 0, 9, s);
  return finish(c, false);
}

function crateMetalAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(611);
  g.fillStyle = '#39444d';
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#4e5d69';
  g.fillRect(6, 6, s - 12, s - 12);
  // Ribbed stamped pattern.
  for (let x = 14; x < s - 10; x += 16) {
    g.fillStyle = 'rgba(0,0,0,0.32)';
    g.fillRect(x, 14, 7, s - 28);
    g.fillStyle = 'rgba(190,220,245,0.18)';
    g.fillRect(x, 14, 2, s - 28);
  }
  // Hazard corner.
  g.save();
  g.beginPath(); g.rect(s - 42, s - 22, 34, 12); g.clip();
  g.fillStyle = '#d8a21e'; g.fillRect(s - 42, s - 22, 34, 12);
  g.fillStyle = '#17191d';
  for (let i = -2; i < 6; i++) g.fillRect(s - 42 + i * 11, s - 22, 5, 12);
  g.restore();
  // Corner bolts + handles.
  for (const [x, y] of [[5, 5], [s - 5, 5], [5, s - 5], [s - 5, s - 5]]) {
    g.fillStyle = '#1a2026'; g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(190,215,235,0.5)'; g.beginPath(); g.arc(x - 1, y - 1, 1.6, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = '#1c2228'; g.lineWidth = 3;
  g.strokeRect(12, 24, 14, 28);
  speckle(g, s, s, rng, 40, ['rgba(0,0,0,0.3)', 'rgba(160,80,30,0.2)', 'rgba(255,255,255,0.1)'], 0.5, 2.2);
  return finish(c, true);
}

function crateMetalBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  g.fillStyle = '#7a7a7a';
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#c0c0c0';
  g.fillRect(6, 6, s - 12, s - 12);
  for (let x = 14; x < s - 10; x += 16) {
    g.fillStyle = '#e0e0e0'; g.fillRect(x, 14, 7, s - 28);
    g.fillStyle = '#555'; g.fillRect(x + 7, 14, 2, s - 28);
  }
  return finish(c, false);
}

function barrelAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(621);
  const grad = g.createLinearGradient(0, 0, 8, 0);
  grad.addColorStop(0, '#a3381f'); grad.addColorStop(1, '#a3381f');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  // Shade variation around the circumference.
  const sh = g.createLinearGradient(0, 0, s, 0);
  sh.addColorStop(0, 'rgba(255,180,120,0.15)'); sh.addColorStop(0.5, 'rgba(0,0,0,0.0)'); sh.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = sh;
  g.fillRect(0, 0, s, s);
  // Ribs.
  for (const y of [14, 40, 86, 112]) {
    g.fillStyle = 'rgba(20,10,6,0.5)'; g.fillRect(0, y + 5, s, 4);
    g.fillStyle = 'rgba(255,210,170,0.32)'; g.fillRect(0, y, s, 4);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, y + 4, s, 1.5);
  }
  // Hazard band.
  g.fillStyle = '#e2b12a';
  g.fillRect(0, 52, s, 28);
  g.fillStyle = '#1a1c20';
  for (let x = -12; x < s + 12; x += 18) {
    g.beginPath(); g.moveTo(x, 52); g.lineTo(x + 9, 52); g.lineTo(x + 9 + 12, 80); g.lineTo(x + 12, 80); g.closePath(); g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(0, 52, s, 2); g.fillRect(0, 78, s, 2);
  // Warning diamond.
  g.save();
  g.translate(s * 0.5, 34); g.rotate(Math.PI / 4);
  g.fillStyle = '#f0d27a'; g.fillRect(-9, -9, 18, 18);
  g.fillStyle = '#1a1c20'; g.fillRect(-2.5, -6, 5, 8); g.fillRect(-2.5, 4, 5, 2.5);
  g.restore();
  speckle(g, s, s, rng, 50, ['rgba(30,16,8,0.35)', 'rgba(180,90,40,0.3)', 'rgba(230,220,200,0.12)'], 0.5, 2.4);
  return finish(c, true);
}

function barrelBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, s, s);
  for (const y of [14, 40, 86, 112]) {
    g.fillStyle = '#e0e0e0'; g.fillRect(0, y, s, 5);
    g.fillStyle = '#505050'; g.fillRect(0, y + 5, s, 3);
  }
  g.fillStyle = '#c8c8c8'; g.fillRect(0, 52, s, 28);
  return finish(c, false);
}

// ---------------------------------------------------------------- weapon materials
function gunMetalAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(701);
  g.fillStyle = '#2c3138';
  g.fillRect(0, 0, s, s);
  // Brushed horizontal grain.
  for (let i = 0; i < 160; i++) {
    const y = rng() * s;
    const v = 130 + rng() * 100;
    g.strokeStyle = rng() > 0.5 ? `rgba(${v | 0},${v | 0},${v | 0},0.07)` : 'rgba(0,0,0,0.14)';
    g.lineWidth = 0.6 + rng() * 1.2;
    g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (rng() - 0.5) * 2); g.stroke();
  }
  // Edge wear & oil stains.
  for (let i = 0; i < 16; i++) {
    g.fillStyle = `rgba(190,205,220,${0.05 + rng() * 0.08})`;
    g.beginPath(); g.ellipse(rng() * s, rng() * s, 2 + rng() * 8, 1 + rng() * 2, rng() * 3, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 8; i++) {
    g.fillStyle = 'rgba(8,10,13,0.22)';
    g.beginPath(); g.ellipse(rng() * s, rng() * s, 5 + rng() * 14, 3 + rng() * 7, rng() * 3, 0, Math.PI * 2); g.fill();
  }
  return finish(c, true);
}

function brushedBump(s: number, base: number, seed: number): THREE.Texture {
  const { c, g } = makeCanvas(s);
  const rng = mulberry(seed);
  const b = Math.round(base * 255);
  g.fillStyle = `rgb(${b},${b},${b})`;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 220; i++) {
    const v = rng() > 0.5 ? 255 : 0;
    g.strokeStyle = `rgba(${v},${v},${v},${0.05 + rng() * 0.12})`;
    g.lineWidth = 0.5 + rng();
    const y = rng() * s;
    g.beginPath(); g.moveTo(rng() * s * 0.3, y); g.lineTo(s * 0.6 + rng() * s * 0.5, y + (rng() - 0.5) * 2); g.stroke();
  }
  speckle(g, s, s, rng, 160, ['rgba(255,255,255,0.14)', 'rgba(0,0,0,0.16)'], 0.4, 1.4);
  return finish(c, false);
}

function brushedRough(s: number, base: number, contrast: number, seed: number): THREE.Texture {
  const { c, g } = makeCanvas(s);
  const rng = mulberry(seed);
  g.fillStyle = `rgb(${(base * 255) | 0},${(base * 255) | 0},${(base * 255) | 0})`;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 160; i++) {
    const v = (base + (rng() - 0.5) * contrast) * 255;
    const vv = Math.max(0, Math.min(255, v | 0));
    g.strokeStyle = `rgba(${vv},${vv},${vv},0.3)`;
    g.lineWidth = 0.7 + rng() * 1.6;
    const y = rng() * s;
    g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (rng() - 0.5) * 2); g.stroke();
  }
  for (let i = 0; i < 22; i++) {
    const vv = Math.max(0, Math.min(255, (0.62 + rng() * 0.2) * 255 | 0));
    g.fillStyle = `rgba(${vv},${vv},${vv},0.3)`;
    g.beginPath(); g.ellipse(rng() * s, rng() * s, 3 + rng() * 10, 2 + rng() * 5, rng() * 3, 0, Math.PI * 2); g.fill();
  }
  return finish(c, false);
}

function gunSteelAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(711);
  g.fillStyle = '#6b727b';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 150; i++) {
    const y = rng() * s;
    const v = 120 + rng() * 110;
    g.strokeStyle = rng() > 0.5 ? `rgba(${v | 0},${v | 0},${v | 0},0.14)` : 'rgba(0,0,0,0.14)';
    g.lineWidth = 0.6 + rng() * 1.2;
    g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (rng() - 0.5) * 2); g.stroke();
  }
  // Slight darkening at edges.
  const gr = g.createLinearGradient(0, 0, 0, s);
  gr.addColorStop(0, 'rgba(0,0,0,0.16)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.2)');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  return finish(c, true);
}

function gunPolymerAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(721);
  g.fillStyle = '#23262b';
  g.fillRect(0, 0, s, s);
  // Stippled grip texture grid + fine noise.
  g.fillStyle = 'rgba(255,255,255,0.06)';
  for (let y = 4; y < s; y += 6) {
    for (let x = (y / 6 % 2) * 3 + 2; x < s; x += 6) {
      g.beginPath(); g.arc(x, y, 1.1, 0, Math.PI * 2); g.fill();
    }
  }
  for (let i = 0; i < 70; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.16)';
    g.beginPath(); g.ellipse(rng() * s, rng() * s, 3 + rng() * 14, 2 + rng() * 8, rng() * 3, 0, Math.PI * 2); g.fill();
  }
  return finish(c, true);
}

function gunPolymerBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  g.fillStyle = '#707070';
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#d8d8d8';
  for (let y = 4; y < s; y += 6) {
    for (let x = (y / 6 % 2) * 3 + 2; x < s; x += 6) {
      g.beginPath(); g.arc(x, y, 1.4, 0, Math.PI * 2); g.fill();
    }
  }
  return finish(c, false);
}

function gunWoodAlbedo(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(731);
  g.fillStyle = '#7a4a24';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const y0 = rng() * s;
    const light = rng() > 0.45;
    g.strokeStyle = light ? `rgba(210,150,86,${0.12 + rng() * 0.22})` : `rgba(46,22,8,${0.16 + rng() * 0.24})`;
    g.lineWidth = 0.8 + rng() * 2.6;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y0 + Math.sin(x * 0.06 + i) * 3.5 + Math.sin(x * 0.19 + i * 2) * 1.1;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  // Warm sheen bands.
  const gr = g.createLinearGradient(0, 0, 0, s);
  gr.addColorStop(0, 'rgba(255,200,130,0.14)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(20,8,2,0.26)');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  return finish(c, true);
}

function gunWoodBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(732);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 90; i++) {
    const v = rng() > 0.5 ? 220 : 30;
    g.strokeStyle = `rgba(${v},${v},${v},0.2)`;
    g.lineWidth = 0.8 + rng() * 1.6;
    const y0 = rng() * s;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y0 + Math.sin(x * 0.06 + i) * 3.5;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  return finish(c, false);
}

function gunBrassAlbedo(): THREE.Texture {
  const s = 64;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(741);
  g.fillStyle = '#a67c2e';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 50; i++) {
    const v = 120 + rng() * 110;
    g.strokeStyle = rng() > 0.5 ? `rgba(${v | 0},${v * 0.86 | 0},${v * 0.5 | 0},0.25)` : 'rgba(40,24,6,0.22)';
    g.lineWidth = 0.6 + rng();
    const y = rng() * s;
    g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (rng() - 0.5) * 2); g.stroke();
  }
  return finish(c, true);
}

// ---------------------------------------------------------------- sprites
function flashSprite(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const cx = s / 2, cy = s / 2;
  const rng = mulberry(801);
  // Soft glow halo.
  const halo = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.48);
  halo.addColorStop(0, 'rgba(255,255,255,1)');
  halo.addColorStop(0.22, 'rgba(255,232,170,0.9)');
  halo.addColorStop(0.5, 'rgba(255,160,70,0.35)');
  halo.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, s, s);
  // Spikes of varying length.
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rng() * 0.4;
    const len = s * (0.28 + rng() * 0.2);
    const wid = 0.07 + rng() * 0.07;
    g.fillStyle = 'rgba(255,236,190,0.86)';
    g.beginPath();
    g.moveTo(cx + Math.cos(a - wid) * s * 0.08, cy + Math.sin(a - wid) * s * 0.08);
    g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    g.lineTo(cx + Math.cos(a + wid) * s * 0.08, cy + Math.sin(a + wid) * s * 0.08);
    g.closePath(); g.fill();
  }
  // Hot core.
  const core = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.16);
  core.addColorStop(0, 'rgba(255,255,255,1)'); core.addColorStop(0.6, 'rgba(255,244,210,0.9)'); core.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = core;
  g.beginPath(); g.arc(cx, cy, s * 0.16, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'source-over';
  return finish(c, true, false);
}

function dustSprite(): THREE.Texture {
  const s = 64;
  const { c, g } = makeCanvas(s);
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return finish(c, true, false);
}

function scorchSprite(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(811);
  const cx = s / 2, cy = s / 2;
  // Irregular soot splat.
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.48);
  grad.addColorStop(0, 'rgba(8,6,5,0.92)');
  grad.addColorStop(0.4, 'rgba(14,11,9,0.72)');
  grad.addColorStop(0.72, 'rgba(20,16,12,0.3)');
  grad.addColorStop(1, 'rgba(20,16,12,0)');
  g.fillStyle = grad;
  g.beginPath();
  for (let i = 0; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r = s * (0.34 + Math.sin(a * 5 + 1.2) * 0.05 + Math.sin(a * 9) * 0.035 + rng() * 0.05);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  // Radial scorch streaks.
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2;
    const len = s * (0.22 + rng() * 0.24);
    g.strokeStyle = `rgba(10,8,6,${0.12 + rng() * 0.22})`;
    g.lineWidth = 1 + rng() * 3;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * s * 0.1, cy + Math.sin(a) * s * 0.1);
    g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    g.stroke();
  }
  // Faint ember ring at the rim.
  g.strokeStyle = 'rgba(190,80,28,0.22)';
  g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, s * 0.27, 0, Math.PI * 2); g.stroke();
  return finish(c, true, false);
}

// ---------------------------------------------------------------- sky domes
const skyCache = new Map<ThemeId, THREE.Texture>();

/** Equirectangular-ish sky gradient with haze, sun glow and atmosphere details per act. */
export function skyTexture(theme: ThemeId): THREE.Texture {
  const cached = skyCache.get(theme);
  if (cached) return cached;
  const w = 512, h = 256;
  const { c, g } = makeCanvas(w, h);
  const rng = mulberry(theme === 'desert' ? 901 : theme === 'foundry' ? 902 : 903);
  const horizon = h * 0.56;

  const pal = theme === 'desert'
    ? { top: '#2f5d8c', mid: '#7fa6c4', low: '#f0c98a', hor: '#ffd89a', bot: '#b98a55', glow: 'rgba(255,224,150,0.95)' }
    : theme === 'foundry'
      ? { top: '#070c13', mid: '#12202e', low: '#263a4c', hor: '#3d586c', bot: '#121a22', glow: 'rgba(255,150,70,0.8)' }
      : { top: '#050407', mid: '#100d12', low: '#241a1c', hor: '#3a2622', bot: '#0d0a0a', glow: 'rgba(255,90,48,0.6)' };

  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, pal.top);
  grad.addColorStop(horizon / h * 0.55, pal.mid);
  grad.addColorStop(horizon / h * 0.85, pal.low);
  grad.addColorStop(horizon / h, pal.hor);
  grad.addColorStop(Math.min(1, horizon / h + 0.1), pal.bot);
  grad.addColorStop(1, pal.bot);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  if (theme === 'desert') {
    // Low sun glow + disc sitting just above the horizon.
    const sx = w * 0.26, sy = horizon - 14;
    const glow = g.createRadialGradient(sx, sy, 0, sx, sy, 100);
    glow.addColorStop(0, pal.glow);
    glow.addColorStop(0.18, 'rgba(255,206,120,0.66)');
    glow.addColorStop(0.5, 'rgba(255,170,90,0.22)');
    glow.addColorStop(1, 'rgba(255,150,80,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,246,220,0.98)';
    g.beginPath(); g.arc(sx, sy, 13, 0, Math.PI * 2); g.fill();
    // Wispy high clouds and dust bands.
    for (let i = 0; i < 26; i++) {
      const y = h * 0.08 + rng() * horizon * 0.72;
      const x = rng() * w;
      const cw = 30 + rng() * 90, ch = 2 + rng() * 6;
      const cg = g.createRadialGradient(x, y, 0, x, y, cw);
      const warm = (y / horizon) > 0.5;
      cg.addColorStop(0, warm ? 'rgba(255,224,180,0.34)' : 'rgba(255,255,255,0.24)');
      cg.addColorStop(1, 'rgba(255,255,255,0)');
      g.save();
      g.translate(x, y); g.scale(1, ch / cw * 2.2); g.translate(-x, -y);
      g.fillStyle = cg;
      g.beginPath(); g.arc(x, y, cw, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    // Far mesas silhouettes on the horizon.
    g.fillStyle = 'rgba(110,78,48,0.55)';
    for (let i = 0; i < 6; i++) {
      const x = i * (w / 6) + rng() * 30, bw = 34 + rng() * 46, bh = 8 + rng() * 18;
      g.fillRect(x, horizon - bh + 10, bw, bh + 20);
      g.fillRect(x + 6, horizon - bh - 4 + 10, bw - 16, 8);
    }
  } else if (theme === 'foundry') {
    // Stars, orbital haze, industrial glow plumes on the horizon.
    for (let i = 0; i < 140; i++) {
      const y = rng() * horizon * 0.9;
      g.fillStyle = `rgba(200,230,255,${0.2 + rng() * 0.6})`;
      g.fillRect(rng() * w, y, 1.2, 1.2);
    }
    const glow = g.createRadialGradient(w * 0.72, horizon, 0, w * 0.72, horizon, 150);
    glow.addColorStop(0, 'rgba(255,140,60,0.55)');
    glow.addColorStop(0.4, 'rgba(255,120,50,0.16)');
    glow.addColorStop(1, 'rgba(255,120,50,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    // Aurora-ish coolant haze.
    for (let i = 0; i < 7; i++) {
      const x = w * 0.15 + i * 26 + rng() * 20;
      const gr = g.createLinearGradient(x, horizon * 0.3, x + 20, horizon);
      gr.addColorStop(0, 'rgba(80,200,255,0)');
      gr.addColorStop(1, `rgba(80,200,255,${0.08 + rng() * 0.08})`);
      g.fillStyle = gr;
      g.fillRect(x, horizon * 0.3, 14 + rng() * 16, horizon * 0.7);
    }
    // Orbital ring arc + planet limb silhouette.
    g.strokeStyle = 'rgba(120,200,235,0.32)';
    g.lineWidth = 2.5;
    g.beginPath(); g.ellipse(w * 0.3, h * 0.18, 130, 26, -0.18, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(8,14,22,0.9)';
    g.beginPath(); g.arc(w * 0.3, h * 0.18, 34, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(120,220,255,0.35)'; g.lineWidth = 2;
    g.beginPath(); g.arc(w * 0.3, h * 0.18, 35, -1.1, 0.5); g.stroke();
    // Skyline silhouette of towers + cranes along the horizon.
    g.fillStyle = '#070c12';
    for (let i = 0; i < 26; i++) {
      const x = i * (w / 26) + rng() * 8;
      const bh = 8 + rng() * 34;
      const bw = 6 + rng() * 12;
      g.fillRect(x, horizon - bh + 14, bw, bh + 40);
      if (rng() < 0.5) { g.fillStyle = `rgba(255,${120 + rng() * 80 | 0},60,0.85)`; g.fillRect(x + 2, horizon - bh + 20, 2, 2); g.fillStyle = '#070c12'; }
    }
  } else {
    // Horror: bleeding moon, smoke, dead trees / spires.
    const mx = w * 0.7, my = horizon * 0.45;
    const mg = g.createRadialGradient(mx, my, 0, mx, my, 70);
    mg.addColorStop(0, 'rgba(255,214,190,0.5)'); mg.addColorStop(0.25, 'rgba(200,110,90,0.22)'); mg.addColorStop(1, 'rgba(120,50,40,0)');
    g.fillStyle = mg; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(226,190,170,0.92)';
    g.beginPath(); g.arc(mx, my, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(50,34,34,0.55)';
    g.beginPath(); g.arc(mx + 6, my - 4, 5, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(mx - 6, my + 5, 3.5, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 110; i++) {
      g.fillStyle = `rgba(220,210,210,${0.15 + rng() * 0.4})`;
      g.fillRect(rng() * w, rng() * horizon * 0.85, 1, 1);
    }
    // Blood-red horizon glow.
    const hg = g.createRadialGradient(w * 0.25, horizon, 0, w * 0.25, horizon, 180);
    hg.addColorStop(0, 'rgba(190,50,26,0.4)'); hg.addColorStop(0.5, 'rgba(120,30,20,0.14)'); hg.addColorStop(1, 'rgba(60,20,14,0)');
    g.fillStyle = hg; g.fillRect(0, 0, w, h);
    // Drifting smoke bands.
    for (let i = 0; i < 16; i++) {
      const y = horizon - 10 - rng() * horizon * 0.5;
      const x = rng() * w;
      const sg = g.createRadialGradient(x, y, 0, x, y, 70);
      sg.addColorStop(0, 'rgba(30,24,26,0.36)'); sg.addColorStop(1, 'rgba(30,24,26,0)');
      g.save(); g.translate(x, y); g.scale(1, 0.3); g.translate(-x, -y);
      g.fillStyle = sg; g.beginPath(); g.arc(x, y, 70, 0, Math.PI * 2); g.fill(); g.restore();
    }
    // Jagged cathedral spires.
    g.fillStyle = '#080607';
    for (let i = 0; i < 18; i++) {
      const x = i * (w / 18) + rng() * 10;
      const sh = 12 + rng() * 46;
      g.beginPath();
      g.moveTo(x, horizon + 20);
      g.lineTo(x + 6 + rng() * 6, horizon - sh + 14);
      g.lineTo(x + 14 + rng() * 8, horizon - sh + 2);
      g.lineTo(x + 22 + rng() * 8, horizon - sh + 14);
      g.lineTo(x + 30, horizon + 20);
      g.closePath(); g.fill();
      // Crossbars.
      g.fillRect(x + 10, horizon - sh * 0.6, 12, 2);
    }
  }

  // Fade the lower hemisphere to a hazy ground tone so the horizon blends with fog.
  const lowG = g.createLinearGradient(0, horizon, 0, h);
  lowG.addColorStop(0, 'rgba(0,0,0,0)');
  lowG.addColorStop(0.35, theme === 'desert' ? 'rgba(170,126,82,0.55)' : theme === 'foundry' ? 'rgba(18,28,38,0.7)' : 'rgba(10,8,8,0.8)');
  lowG.addColorStop(1, theme === 'desert' ? 'rgba(120,86,52,0.92)' : theme === 'foundry' ? 'rgba(8,12,18,0.96)' : 'rgba(5,4,5,0.98)');
  g.fillStyle = lowG;
  g.fillRect(0, horizon, w, h - horizon);

  const out = finish(c, true, false);
  skyCache.set(theme, out);
  return out;
}

// -------------------------------------------------------- creature surfaces
// Neutral, bright albedo maps designed to be tinted by per-kinded creature
// materials. Leather grain, chitin plates, porous bone and veined wing membrane
// all come from canvas so the monsters need no external art.

function creatureSkinAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7101);
  g.fillStyle = '#d8d1c6';
  g.fillRect(0, 0, s, s);
  // Irregular mottled hide patches.
  for (let i = 0; i < 90; i++) {
    const light = rng() > 0.5;
    g.fillStyle = light ? `rgba(255,250,238,${0.08 + rng() * 0.12})` : `rgba(84,66,52,${0.06 + rng() * 0.12})`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 6 + rng() * 26, 4 + rng() * 14, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // Wrinkle folds.
  for (let i = 0; i < 26; i++) {
    let x = rng() * s, y = rng() * s;
    g.strokeStyle = `rgba(52,40,32,${0.18 + rng() * 0.2})`;
    g.lineWidth = 1.2 + rng() * 1.8;
    g.beginPath(); g.moveTo(x, y);
    const dx = (rng() - 0.5) * 38, dy = (rng() - 0.5) * 18;
    g.quadraticCurveTo(x + dx * 0.5 + (rng() - 0.5) * 14, y + dy * 0.5 - 8, x + dx, y + dy);
    g.stroke();
    g.strokeStyle = `rgba(255,245,228,${0.12 + rng() * 0.1})`;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x + 1, y + 2); g.quadraticCurveTo(x + dx * 0.5 + 1, y + dy * 0.5 - 6, x + dx + 1, y + dy + 2); g.stroke();
  }
  // Pores + freckles.
  speckle(g, s, s, rng, 950, ['rgba(54,40,30,0.3)', 'rgba(255,244,224,0.28)', 'rgba(70,46,30,0.22)'], 0.4, 1.6);
  // Subtle scale arcs like reptile scutes.
  for (let y = 10; y < s; y += 20) {
    for (let x = ((y / 20) % 2) * 12 + 6; x < s; x += 24) {
      g.strokeStyle = `rgba(60,44,32,${0.10 + rng() * 0.08})`;
      g.lineWidth = 1;
      g.beginPath(); g.arc(x + (rng() - 0.5) * 3, y + (rng() - 0.5) * 2, 9, 0.15, Math.PI - 0.15); g.stroke();
    }
  }
  return finish(c, true);
}

function creatureSkinBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7102);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 520; i++) {
    const v = 70 + rng() * 120 | 0;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.beginPath();
    g.ellipse(rng() * s, rng() * s, 1.2 + rng() * 4.5, 0.8 + rng() * 2.8, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 22; i++) {
    g.strokeStyle = `rgba(20,20,20,${0.28 + rng() * 0.2})`;
    g.lineWidth = 1;
    const x = rng() * s, y = rng() * s;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + (rng() - 0.5) * 26, y + (rng() - 0.5) * 14, x + (rng() - 0.5) * 46, y + (rng() - 0.5) * 20);
    g.stroke();
  }
  return finish(c, false);
}

function creatureChitinAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7103);
  g.fillStyle = '#c9c1b2';
  g.fillRect(0, 0, s, s);
  // Overlapping chitin bands with dark seams.
  const bands = 5;
  const bh = s / bands;
  for (let i = 0; i < bands; i++) {
    const y0 = i * bh;
    const gr = g.createLinearGradient(0, y0, 0, y0 + bh);
    gr.addColorStop(0, 'rgba(255,248,230,0.28)');
    gr.addColorStop(0.45, 'rgba(200,186,160,0.08)');
    gr.addColorStop(0.85, 'rgba(54,42,30,0.18)');
    gr.addColorStop(1, 'rgba(28,20,14,0.52)');
    g.fillStyle = gr;
    g.fillRect(0, y0, s, bh);
    // Wavy shell rim.
    g.strokeStyle = 'rgba(36,26,18,0.55)';
    g.lineWidth = 2.4;
    g.beginPath();
    for (let x = 0; x <= s; x += 8) {
      const yy = y0 + bh - 3 + Math.sin((x / s) * Math.PI * 2 * 3 + i * 1.7) * 4;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    // Segment grooves split each band into scutes.
    for (let k = 0; k < 4; k++) {
      const x = ((k + 0.5 + (i % 2) * 0.5) / 4) * s;
      g.strokeStyle = 'rgba(40,30,20,0.28)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y0 + 8); g.quadraticCurveTo(x + 6, y0 + bh * 0.5, x, y0 + bh - 8); g.stroke();
    }
  }
  // Bumps, pits and scratches.
  speckle(g, s, s, rng, 420, ['rgba(255,246,226,0.25)', 'rgba(38,28,20,0.32)', 'rgba(90,66,42,0.25)'], 0.5, 2.2);
  for (let i = 0; i < 18; i++) {
    const x = rng() * s, y = rng() * s, a = rng() * Math.PI;
    g.strokeStyle = 'rgba(255,248,230,0.26)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * (10 + rng() * 20), y + Math.sin(a) * 10); g.stroke();
  }
  return finish(c, true);
}

function creatureChitinBump(): THREE.Texture {
  const s = 128;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7104);
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, s, s);
  const bands = 5;
  const bh = s / bands;
  for (let i = 0; i < bands; i++) {
    const y0 = i * bh;
    const gr = g.createLinearGradient(0, y0, 0, y0 + bh);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.5, 'rgba(140,140,140,0.1)');
    gr.addColorStop(1, 'rgba(0,0,0,0.65)');
    g.fillStyle = gr;
    g.fillRect(0, y0, s, bh);
    g.strokeStyle = 'rgba(10,10,10,0.7)';
    g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(0, y0 + bh - 2); g.lineTo(s, y0 + bh - 2); g.stroke();
  }
  speckle(g, s, s, rng, 280, ['rgba(255,255,255,0.3)', 'rgba(0,0,0,0.35)'], 0.5, 2);
  return finish(c, false);
}

function creatureBoneAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7105);
  g.fillStyle = '#e7dcc6';
  g.fillRect(0, 0, s, s);
  // Ivory streaks and porous pits.
  for (let i = 0; i < 70; i++) {
    const x = rng() * s, y = rng() * s, a = rng() * 0.35 + 0.06;
    g.strokeStyle = rng() > 0.45 ? `rgba(255,250,236,${0.12 + rng() * 0.14})` : `rgba(92,72,48,${0.08 + rng() * 0.12})`;
    g.lineWidth = 1 + rng() * 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * (24 + rng() * 70), y + Math.sin(a) * 20); g.stroke();
  }
  // Hairline cracks.
  for (let i = 0; i < 7; i++) {
    let x = rng() * s, y = rng() * s;
    g.strokeStyle = `rgba(54,38,24,${0.34 + rng() * 0.2})`;
    g.lineWidth = 1 + rng() * 0.8;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rng() - 0.5) * 26; y += 8 + rng() * 14;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  speckle(g, s, s, rng, 520, ['rgba(74,54,34,0.28)', 'rgba(255,250,236,0.32)', 'rgba(122,94,58,0.2)'], 0.4, 1.8);
  return finish(c, true);
}

function creatureMembraneAlbedo(): THREE.Texture {
  const s = 256;
  const { c, g } = makeCanvas(s);
  const rng = mulberry(7106);
  const base = g.createLinearGradient(0, 0, s, s);
  base.addColorStop(0, '#c8b3b8');
  base.addColorStop(0.55, '#bda7ad');
  base.addColorStop(1, '#d0bcc0');
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  // Blotchy translucency.
  for (let i = 0; i < 70; i++) {
    g.fillStyle = rng() > 0.5 ? `rgba(255,244,232,${0.08 + rng() * 0.12})` : `rgba(58,34,46,${0.08 + rng() * 0.14})`;
    g.beginPath(); g.ellipse(rng() * s, rng() * s, 8 + rng() * 28, 5 + rng() * 20, rng() * 3, 0, Math.PI * 2); g.fill();
  }
  // Branching veins.
  for (let i = 0; i < 16; i++) {
    let x = rng() * s, y = rng() * s;
    let a = rng() * Math.PI * 2;
    g.strokeStyle = `rgba(48,26,34,${0.28 + rng() * 0.22})`;
    g.lineWidth = 1.2 + rng() * 1.5;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      a += (rng() - 0.5) * 0.9;
      x += Math.cos(a) * (10 + rng() * 20); y += Math.sin(a) * (10 + rng() * 20);
      g.lineTo(x, y);
    }
    g.stroke();
    // Tiny capillary offshoot.
    g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + (rng() - 0.5) * 24, y + (rng() - 0.5) * 24);
    g.stroke();
  }
  speckle(g, s, s, rng, 260, ['rgba(255,240,232,0.2)', 'rgba(40,20,30,0.22)'], 0.4, 1.5);
  return finish(c, true);
}
