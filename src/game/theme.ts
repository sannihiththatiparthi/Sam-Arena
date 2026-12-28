// Shared theme registry: three original acts with distinct lighting, palette and silhouettes.
export type ThemeId = 'desert' | 'foundry' | 'horror';
export type VisualPreset = ThemeId;

export interface ThemeConfig {
  id: ThemeId;
  label: string;
  act: number;
  actLabel: string;
  title: string;
  fogType: 'linear' | 'exp2';
  fogColor: number;
  fogNear: number;
  fogFar: number;
  fogDensity: number;
  fogDensityReadable: number;
  background: number;
  ambientColor: number;
  ambientIntensity: number;
  ambientIntensityReadable: number;
  sunColor: number;
  sunIntensity: number;
  sunIntensityReadable: number;
  sunPos: [number, number, number];
  fillColor: number;
  fillIntensity: number;
  exposure: number;
  exposureReadable: number;
  rimLights: Array<{ color: number; intensity: number; distance: number; pos: [number, number, number] }>;
  ground: number;
  wall: number;
  pillar: number;
  lowCover: number;
  crate: number;
  crateEmissive: number;
  flatShading: boolean;
  vignette: number;
  bloom: number;
  /** Atmosphere: grain overlay strength (0-1), IBL environment intensity, dust motes, sconce lights. */
  grain: number;
  envIntensity: number;
  dustColor: number;
  dustCount: number;
  dustSize: number;
  dustOpacity: number;
  sconceColor: number;
  sconceIntensity: number;
  skyExposure: number;
}

export const THEMES: Record<ThemeId, ThemeConfig> = {
  desert: {
    id: 'desert',
    label: 'DESERT RUINS',
    act: 1,
    actLabel: 'ACT I · SUN-SCORCHED TEMPLE',
    title: 'Sam Arena — Desert Campaign',
    fogType: 'linear',
    fogColor: 0xd9cfa8,
    fogNear: 45,
    fogFar: 165,
    fogDensity: 0,
    fogDensityReadable: 0,
    background: 0xd9cfa8,
    ambientColor: 0xffe6b8,
    ambientIntensity: 0.62,
    ambientIntensityReadable: 0.62,
    sunColor: 0xffd28a,
    sunIntensity: 1.35,
    sunIntensityReadable: 1.35,
    sunPos: [42, 78, 26],
    fillColor: 0x9fb4d8,
    fillIntensity: 0.38,
    exposure: 1.05,
    exposureReadable: 1.05,
    rimLights: [],
    ground: 0xc9b07a,
    wall: 0x8d7a5a,
    pillar: 0x8b7d67,
    lowCover: 0x9a8568,
    crate: 0x7a5a3c,
    crateEmissive: 0x000000,
    flatShading: false,
    vignette: 0.34,
    bloom: 0.1,
    grain: 0.04,
    envIntensity: 0.42,
    dustColor: 0xffd9a0,
    dustCount: 260,
    dustSize: 0.55,
    dustOpacity: 0.5,
    sconceColor: 0xffb65a,
    sconceIntensity: 0,
    skyExposure: 1.0,
  },
  foundry: {
    id: 'foundry',
    label: 'FOUNDRY DOCK',
    act: 2,
    actLabel: 'ACT II · ORBITAL FOUNDRY',
    title: 'Sam Arena — Foundry Campaign',
    fogType: 'linear',
    fogColor: 0x2b3540,
    fogNear: 42,
    fogFar: 150,
    fogDensity: 0,
    fogDensityReadable: 0,
    background: 0x26303a,
    ambientColor: 0xa8c4d8,
    ambientIntensity: 0.42,
    ambientIntensityReadable: 0.52,
    sunColor: 0xdcecff,
    sunIntensity: 0.95,
    sunIntensityReadable: 1.1,
    sunPos: [30, 70, -20],
    fillColor: 0x5a9ac4,
    fillIntensity: 0.32,
    exposure: 0.98,
    exposureReadable: 1.08,
    rimLights: [
      { color: 0x4fd6ff, intensity: 2.0, distance: 52, pos: [-24, 9, -24] },
      { color: 0xff8a3a, intensity: 2.2, distance: 50, pos: [26, 8, 22] },
    ],
    ground: 0x4b5661,
    wall: 0x596671,
    pillar: 0x6d7a86,
    lowCover: 0x606d78,
    crate: 0x4d6572,
    crateEmissive: 0x0a3040,
    flatShading: true,
    vignette: 0.42,
    bloom: 0.22,
    grain: 0.05,
    envIntensity: 0.55,
    dustColor: 0x9fd8ff,
    dustCount: 170,
    dustSize: 0.4,
    dustOpacity: 0.36,
    sconceColor: 0x4fd6ff,
    sconceIntensity: 1.4,
    skyExposure: 1.0,
  },
  horror: {
    id: 'horror',
    label: 'HORROR SANCTUM',
    act: 3,
    actLabel: 'ACT III · ASH CATACOMBS',
    title: 'Sam Arena — Horror Campaign',
    fogType: 'exp2',
    fogColor: 0x1a1714,
    fogNear: 0,
    fogFar: 0,
    fogDensity: 0.018,
    fogDensityReadable: 0.009,
    background: 0x14110f,
    ambientColor: 0x8ea0b8,
    ambientIntensity: 0.22,
    ambientIntensityReadable: 0.42,
    sunColor: 0x9fb2c8,
    sunIntensity: 0.55,
    sunIntensityReadable: 0.86,
    sunPos: [18, 55, 10],
    fillColor: 0x5f7ea6,
    fillIntensity: 0.18,
    exposure: 0.82,
    exposureReadable: 1.05,
    rimLights: [
      { color: 0xff5a2a, intensity: 2.4, distance: 55, pos: [-24, 8, -24] },
      { color: 0x9ad0ff, intensity: 1.5, distance: 50, pos: [26, 7, 22] },
    ],
    ground: 0x4a4034,
    wall: 0x50463a,
    pillar: 0x5f5548,
    lowCover: 0x6b5c49,
    crate: 0x5a4633,
    crateEmissive: 0x2a0c06,
    flatShading: true,
    vignette: 0.68,
    bloom: 0.32,
    grain: 0.12,
    envIntensity: 0.16,
    dustColor: 0xff7a4a,
    dustCount: 150,
    dustSize: 0.5,
    dustOpacity: 0.34,
    sconceColor: 0xff5a2a,
    sconceIntensity: 2.2,
    skyExposure: 0.9,
  },
};

export const THEME_ORDER: ThemeId[] = ['desert', 'foundry', 'horror'];

export function isTheme(v: unknown): v is ThemeId {
  return v === 'desert' || v === 'foundry' || v === 'horror';
}

export function resolveTheme(v: unknown): ThemeId {
  return isTheme(v) ? v : 'desert';
}

/** Act 1-4 desert, 5-9 foundry, 10-13 horror. */
export function themeForChapter(chapter: number): ThemeId {
  if (chapter >= 10) return 'horror';
  if (chapter >= 5) return 'foundry';
  return 'desert';
}
