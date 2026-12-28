// Layered Web Audio engine for Sam-Arena. Every sound effect and the dynamic
// metal / industrial score are synthesized procedurally (no external assets
// required), with optional local stem overrides discovered from
// /audio/manifest.json (see public/audio/README.md).

export type MusicMode = 'lobby' | 'wave' | 'surge' | 'boss';

const MODE_BPM: Record<MusicMode, number> = { lobby: 84, wave: 148, surge: 172, boss: 116 };

// --- Procedural horror-voice layer -----------------------------------------
type Vowel = readonly [number, number, number];
const VOWELS: Record<string, Vowel> = {
  ah: [730, 1090, 2440],
  eh: [530, 1840, 2480],
  ee: [270, 2290, 3010],
  oh: [570, 840, 2410],
  oo: [300, 870, 2240],
  ae: [660, 1720, 2410],
  ih: [390, 1990, 2550],
  uh: [640, 1190, 2390],
};
const VOWEL_KEYS = Object.keys(VOWELS);
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

interface VoiceOpts {
  when: number;
  dur: number;
  f0: number;
  f1: number;
  f2?: number;
  vowel: Vowel;
  vowel2?: Vowel;
  gain: number;
  pan?: number;
  attack?: number;
  hold?: number;
  vibratoHz?: number;
  vibratoCents?: number;
  type?: OscillatorType;
  sub?: number;
  breath?: number;
  wet?: number;
  grit?: number;
  formantScale?: number;
  sfx?: boolean;
}

interface VoiceProfile { kind: 'small' | 'mid' | 'big' | 'boss'; base: number; scale: number; gain: number; }
function voiceProfile(kind?: string): VoiceProfile {
  if (kind === 'sand_skitterer') return { kind: 'small', base: 430, scale: 1.28, gain: 0.2 };
  if (kind === 'dune_bomber') return { kind: 'small', base: 360, scale: 1.18, gain: 0.24 };
  if (kind === 'tomb_spitter' || kind === 'sun_stalker' || kind === 'mirage_striker' || kind === 'ash_wraith') return { kind: 'mid', base: 245, scale: 1.04, gain: 0.25 };
  if (kind === 'obelisk_acolyte' || kind === 'pyre_mortar' || kind === 'scrap_bruiser') return { kind: 'big', base: 150, scale: 0.86, gain: 0.3 };
  if (kind === 'basalt_warden' || kind === 'colossus_hound' || kind === 'citadel_champion') return { kind: 'big', base: 115, scale: 0.8, gain: 0.34 };
  if (kind === 'pharaoh_dreadnought' || kind === 'sun_engine_titan') return { kind: 'boss', base: 88, scale: 0.72, gain: 0.4 };
  return { kind: 'mid', base: 230, scale: 1.0, gain: 0.26 };
}

/** MIDI note -> Hz. */
const mtof = (m: number): number => 440 * 2 ** ((m - 69) / 12);

// --- Original two-bar (32 sixteenth-note step) score. 0 = rest. -------------
const RIFF: Record<MusicMode, number[]> = {
  lobby: [
    52, 0, 0, 0, 0, 0, 59, 0, 0, 0, 55, 0, 0, 0, 0, 0,
    52, 0, 0, 0, 0, 0, 62, 0, 0, 0, 60, 0, 0, 0, 55, 0,
  ],
  wave: [
    40, 0, 40, 40, 0, 40, 0, 43, 40, 0, 40, 40, 45, 43, 40, 0,
    40, 0, 40, 40, 0, 40, 0, 45, 47, 0, 45, 0, 43, 0, 40, 0,
  ],
  surge: [
    38, 38, 0, 38, 41, 0, 38, 38, 43, 0, 45, 0, 43, 41, 38, 0,
    38, 38, 0, 38, 46, 0, 45, 43, 41, 0, 38, 38, 48, 46, 45, 43,
  ],
  boss: [
    36, 0, 0, 36, 0, 0, 39, 0, 36, 0, 0, 42, 0, 0, 41, 0,
    36, 0, 0, 36, 0, 0, 39, 0, 43, 0, 42, 0, 41, 0, 39, 0,
  ],
};

// Bass root per eight-step segment (MIDI).
const BASS_ROOTS: Record<MusicMode, number[]> = {
  lobby: [40, 36, 38, 35],
  wave: [28, 28, 31, 33],
  surge: [26, 26, 29, 31],
  boss: [24, 24, 27, 25],
};

// Sixteen-step drum grids repeated per bar (x = hit, X = accent).
const KICK: Record<MusicMode, string> = {
  lobby: 'x...............',
  wave: 'x..x..x.x..x..x.',
  surge: 'x.xxx.x.x.xxx.x.',
  boss: 'x.....x...x.....',
};
const SNARE: Record<MusicMode, string> = {
  lobby: '................',
  wave: '....x.......x...',
  surge: '....x.......x..x',
  boss: '........x.......',
};
const HAT: Record<MusicMode, string> = {
  lobby: '................',
  wave: 'x.x.x.x.x.x.x.x.',
  surge: 'XxxXxxXxXxxXxxXx',
  boss: '..x...x...x...x.',
};

// Lead stabs (surge / boss only); 0 = rest.
const LEAD: Record<MusicMode, number[]> = {
  lobby: [],
  wave: [],
  surge: [
    64, 0, 0, 0, 0, 0, 67, 0, 64, 0, 0, 0, 0, 0, 71, 0,
    64, 0, 0, 0, 0, 0, 67, 0, 71, 0, 74, 0, 71, 0, 67, 0,
  ],
  boss: [
    60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 63, 0, 0, 0,
    60, 0, 0, 0, 0, 0, 0, 0, 66, 0, 0, 0, 65, 0, 0, 0,
  ],
};

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicComp: DynamicsCompressorNode | null = null;
  private guitarIn: GainNode | null = null;
  private distortion: WaveShaperNode | null = null;
  private reverb: ConvolverNode | null = null;
  private reverbOut: GainNode | null = null;
  private delayIn: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private noiseCursor = 0.07;

  // Procedural screaming / haunting voice layer (no external recordings).
  private ambBus: GainNode | null = null;
  private ambRunning = false;
  private ambTimer: number | null = null;
  private ambNextBed = 0;
  private ambNextChant = 0;
  private ambNextWail = 0;
  private ambNextShriek = 0;
  private ambNextWhisper = 0;
  private ambIntensity = 0.35;
  private ambDread = 0;
  private ambEvents = 0;
  private ambLastSpawn = -10;
  private ambLastHit = -10;
  private ambLastDeath = -10;
  private voiceCurve: Float32Array<ArrayBuffer> | null = null;

  private masterVol = 0.55;
  private sfxVol = 0.85;
  private musicVol = 0.42;
  private muted = false;

  private musicMode: MusicMode = 'lobby';
  private musicRunning = false;
  private step = 0;
  private loop = 0;
  private nextStepTime = 0;
  private scheduler: number | null = null;

  private stems = new Map<MusicMode, AudioBuffer>();
  private stemSource: AudioBufferSourceNode | null = null;
  private stemMode: MusicMode | null = null;
  private stemProbeStarted = false;

  ensure(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      this.ctx = ctx;

      this.master = ctx.createGain();
      this.sfxBus = ctx.createGain();
      this.musicBus = ctx.createGain();
      this.ambBus = ctx.createGain();
      this.ambBus.gain.value = 0.72;
      // Voices and the horror bed sit on the SFX bus so the SFX slider, master and mute all apply.
      this.ambBus.connect(this.sfxBus);
      this.voiceCurve = this.makeDistortionCurve(7);
      this.musicComp = ctx.createDynamicsCompressor();
      const comp = this.musicComp;
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      this.sfxBus.connect(this.master);
      this.musicBus.connect(comp);
      comp.connect(this.master);
      this.master.connect(ctx.destination);
      this.applyVolumes();

      // Distorted guitar / bass chain.
      this.guitarIn = ctx.createGain();
      this.distortion = ctx.createWaveShaper();
      this.distortion.curve = this.makeDistortionCurve(110);
      this.distortion.oversample = '2x';
      const cab = ctx.createBiquadFilter();
      cab.type = 'lowpass';
      cab.frequency.value = 3400;
      cab.Q.value = 0.7;
      const body = ctx.createBiquadFilter();
      body.type = 'peaking';
      body.frequency.value = 160;
      body.gain.value = 3;
      body.Q.value = 0.9;
      this.guitarIn.connect(this.distortion);
      this.distortion.connect(body);
      body.connect(cab);
      cab.connect(this.musicBus);

      // Shared algorithmic reverb (generated impulse).
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.makeImpulse(1.7, 2.6);
      this.reverbOut = ctx.createGain();
      this.reverbOut.gain.value = 0.5;
      this.reverb.connect(this.reverbOut);
      this.reverbOut.connect(this.master);

      // Echo send for leads / plucks.
      this.delayIn = ctx.createGain();
      const delay = ctx.createDelay(0.8);
      delay.delayTime.value = 0.26;
      const fb = ctx.createGain();
      fb.gain.value = 0.3;
      const wet = ctx.createGain();
      wet.gain.value = 0.42;
      this.delayIn.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(this.musicBus);

      // Shared white-noise buffer for every noise layer.
      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;

      void this.probeStems();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
    const n = 1024;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  private makeImpulse(seconds: number, decay: number): AudioBuffer {
    const ctx = this.ctx as AudioContext;
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Soft early build-up then exponential tail with a touch of grit.
        const env = i < 240 ? i / 240 : (1 - t) ** decay;
        data[i] = (Math.random() * 2 - 1) * env * (ch === 0 ? 0.9 : 0.84);
      }
    }
    return buf;
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.masterVol = Math.max(0, Math.min(1, master));
    this.sfxVol = Math.max(0, Math.min(1, sfx));
    this.musicVol = Math.max(0, Math.min(1, music));
    this.applyVolumes();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumes();
  }

  get isMuted(): boolean { return this.muted; }

  private applyVolumes(): void {
    if (!this.ctx || !this.master || !this.sfxBus || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.masterVol, t, 0.02);
    this.sfxBus.gain.setTargetAtTime(this.sfxVol, t, 0.02);
    this.musicBus.gain.setTargetAtTime(this.musicVol, t, 0.05);
  }

  /** Optional external looped music stem per Director mode (procedural fallback stays active). */
  async loadStem(mode: MusicMode, url: string): Promise<boolean> {
    this.ensure();
    if (!this.ctx || !url) return false;
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const buf = await res.arrayBuffer();
      const decoded = await this.ctx.decodeAudioData(buf);
      this.stems.set(mode, decoded);
      if (this.musicMode === mode && this.musicRunning) this.switchStem();
      return true;
    } catch {
      return false;
    }
  }

  /** Looks for /audio/manifest.json once; silently keeps procedural music when absent. */
  private async probeStems(): Promise<void> {
    if (this.stemProbeStarted) return;
    this.stemProbeStarted = true;
    try {
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      const res = await fetch(`${base}audio/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) return;
      const raw: unknown = await res.json();
      if (!raw || typeof raw !== 'object') return;
      const map = raw as Record<string, unknown>;
      const modes: MusicMode[] = ['lobby', 'wave', 'surge', 'boss'];
      for (const mode of modes) {
        const rel = map[mode];
        if (typeof rel === 'string' && rel.length > 0) {
          await this.loadStem(mode, `${base}audio/${rel.replace(/^\/+/, '')}`);
        }
      }
    } catch {
      /* no local stems installed */
    }
  }

  startMusic(mode: MusicMode = this.musicMode): void {
    this.ensure();
    if (!this.ctx) return;
    const changed = mode !== this.musicMode;
    this.musicMode = mode;
    if (changed) {
      this.step = 0;
      this.loop = 0;
    }
    if (this.musicRunning) {
      if (changed) this.switchStem();
      return;
    }
    this.musicRunning = true;
    this.step = 0;
    this.loop = 0;
    this.nextStepTime = this.ctx.currentTime + 0.08;
    this.scheduler = window.setInterval(() => this.scheduleMusic(), 60);
    this.switchStem();
    this.startAmbience();
  }

  stopMusic(): void {
    this.musicRunning = false;
    if (this.scheduler !== null) {
      clearInterval(this.scheduler);
      this.scheduler = null;
    }
    this.stopStem();
    this.stopAmbience();
  }

  setMusicMode(mode: MusicMode): void {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    this.step = 0;
    this.loop = 0;
    if (this.ctx) this.nextStepTime = Math.max(this.nextStepTime, this.ctx.currentTime + 0.06);
    if (this.musicRunning) this.switchStem();
  }

  private stopStem(): void {
    if (this.stemSource) {
      try { this.stemSource.stop(); } catch { /* ignore */ }
      this.stemSource.disconnect();
      this.stemSource = null;
    }
    this.stemMode = null;
  }

  private switchStem(): void {
    if (!this.ctx || !this.musicBus) return;
    this.stopStem();
    const buf = this.stems.get(this.musicMode);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.9;
    src.connect(g);
    g.connect(this.musicBus);
    src.start();
    this.stemSource = src;
    this.stemMode = this.musicMode;
  }

  private scheduleMusic(): void {
    if (!this.ctx || !this.musicRunning) return;
    const stepDur = 60 / MODE_BPM[this.musicMode] / 4;
    // If a local stem is covering this mode, keep the cursor near "now" so
    // switching back to procedural stays tight.
    if (this.stemMode === this.musicMode) {
      this.nextStepTime = this.ctx.currentTime + 0.05;
      return;
    }
    const ahead = this.ctx.currentTime + 0.22;
    let guard = 0;
    while (this.nextStepTime < ahead && guard++ < 8) {
      this.scheduleStep(this.step, Math.max(this.nextStepTime, this.ctx.currentTime + 0.005), stepDur);
      this.nextStepTime += stepDur;
      this.step = (this.step + 1) % 32;
      if (this.step === 0) this.loop++;
    }
  }

  // ---------------------------------------------------------------- sequencer
  private scheduleStep(step: number, when: number, stepDur: number): void {
    if (!this.ctx) return;
    const mode = this.musicMode;
    if (mode === 'lobby') {
      this.scheduleLobby(step, when);
      return;
    }
    const s16 = step & 15;
    const loop = this.loop;
    const fillLoop = loop % 8 === 7;
    const inFill = fillLoop && s16 >= 28;

    // Rhythm guitar: low palm-muted root + fifth + octave through the amp.
    const note = RIFF[mode][step];
    if (note > 0) {
      const vel = s16 % 4 === 0 ? 1 : s16 % 2 === 0 ? 0.8 : 0.66;
      const dur = mode === 'boss' ? 0.27 : mode === 'surge' ? 0.095 : 0.125;
      this.guitar(note, when, dur, vel);
      if (mode === 'boss' && s16 === 0) this.guitar(note - 12, when, 0.46, 0.7);
    }

    // Siren-like lead stabs for high intensity modes.
    const lead = LEAD[mode][step];
    if (lead > 0 && (mode === 'boss' || (step >> 4) === 1 || loop % 2 === 1)) {
      this.leadTone(lead, when, mode === 'boss' ? 0.3 : 0.12, mode === 'boss' ? 0.075 : 0.06);
    }

    // Bassline: pedal 8ths in wave, pumping 8ths in surge, long stomps in boss.
    const root = BASS_ROOTS[mode][Math.floor(step / 8)];
    if (mode === 'boss') {
      if (s16 === 0 || s16 === 6 || s16 === 10) this.bass(root, when, stepDur * 3.4, 0.3);
    } else if ((step & 1) === 0) {
      const octave = s16 === 6 || s16 === 14;
      this.bass(root + (octave ? 12 : 0), when, stepDur * 1.65, octave ? 0.19 : 0.25);
    }

    // Drum kit.
    if (!inFill) {
      if (KICK[mode][s16] === 'x') this.kick(when, s16 === 0 || s16 === 8 ? 0.46 : 0.36);
      if (SNARE[mode][s16] === 'x') this.snare(when, 0.3);
      const hh = HAT[mode][s16];
      if (hh === 'x') this.hat(when, s16 % 2 === 0 ? 0.11 : 0.065);
      else if (hh === 'X') this.hat(when, 0.135);
    }
    if (loop % 4 === 0 && step === 0) this.crash(when, 0.2);
    if (loop % 4 === 3 && s16 === 30 && !inFill) this.snare(when, 0.24);

    // Tom/snare fill across the last four steps of every eighth loop.
    if (inFill) {
      const idx = s16 - 28;
      this.tom(when, 0.27 + idx * 0.025, [132, 110, 92, 74][idx]);
      if (s16 >= 30) this.snare(when, 0.25);
      if (s16 === 31) this.crash(when + stepDur * 0.55, 0.2);
    }
  }

  private scheduleLobby(step: number, when: number): void {
    const stepDur = 60 / MODE_BPM.lobby / 4;
    const barDur = stepDur * 16;
    const s16 = step & 15;
    if (s16 === 0) {
      const root = BASS_ROOTS.lobby[this.loop % 4];
      this.pad(root, when, barDur * 1.12);
      this.osc({ f: mtof(root - 12), t: when, d: barDur * 0.9, type: 'sine', g: 0.11, a: 0.05, s: 0.6, dest: this.musicBus });
      this.kick(when, 0.2);
      if (this.loop % 2 === 0) {
        this.nz({ t: when, d: barDur * 0.85, g: 0.045, hp: 500, lp: 1600, lp2: 420, a: 0.9, dest: this.musicBus });
      }
    }
    const note = RIFF.lobby[step];
    if (note > 0) this.pluck(note, when, 0.9, 0.085);
    if (s16 === 14) this.tom(when, 0.13, 64);
  }

  // ------------------------------------------------------------ music voices
  private guitar(midi: number, when: number, dur: number, vel: number): void {
    if (!this.guitarIn) return;
    const f = mtof(midi);
    this.osc({ f, t: when, d: dur, type: 'sawtooth', g: 0.11 * vel, a: 0.004, s: 0.45, detune: 7, dest: this.guitarIn, lp: 1500 + vel * 1500 });
    this.osc({ f: f * 1.4983, t: when, d: dur, type: 'sawtooth', g: 0.065 * vel, a: 0.004, s: 0.4, detune: -6, dest: this.guitarIn });
    this.osc({ f: f * 2, t: when, d: dur * 0.8, type: 'square', g: 0.04 * vel, a: 0.003, s: 0.3, dest: this.guitarIn });
  }

  private bass(midi: number, when: number, dur: number, gain: number): void {
    const f = mtof(midi + 12);
    const sub = mtof(midi);
    this.osc({ f, t: when, d: dur, type: 'triangle', g: gain, a: 0.006, s: 0.55, dest: this.musicBus });
    this.osc({ f, t: when, d: dur * 0.9, type: 'sawtooth', g: gain * 0.4, a: 0.006, s: 0.45, dest: this.musicBus, lp: 420 });
    this.osc({ f: sub, t: when, d: dur, type: 'sine', g: gain * 0.75, a: 0.01, s: 0.6, dest: this.musicBus });
  }

  private leadTone(midi: number, when: number, dur: number, gain: number): void {
    const f = mtof(midi);
    this.osc({ f, t: when, d: dur, type: 'sawtooth', g: gain, a: 0.004, s: 0.5, dest: this.delayIn ?? this.musicBus, lp: 2600 });
    this.osc({ f, t: when, d: dur, type: 'square', g: gain * 0.7, a: 0.004, s: 0.5, detune: -9, dest: this.musicBus, lp: 2200 });
  }

  private pluck(midi: number, when: number, dur: number, gain: number): void {
    const f = mtof(midi);
    this.osc({ f, t: when, d: dur, type: 'triangle', g: gain, a: 0.004, s: 0.2, dest: this.delayIn ?? this.musicBus });
    this.osc({ f: f * 2, t: when, d: dur * 0.7, type: 'sine', g: gain * 0.5, a: 0.003, detune: 6, dest: this.musicBus });
  }

  private pad(midi: number, when: number, dur: number): void {
    const f = mtof(midi);
    const ratios = [1, 1.4983, 2, 2.9966];
    const gains = [0.04, 0.028, 0.022, 0.014];
    for (let i = 0; i < ratios.length; i++) {
      this.osc({
        f: f * ratios[i], t: when, d: dur, type: i === 3 ? 'sine' : 'sawtooth',
        g: gains[i], a: 0.7, s: 0.55, detune: i % 2 ? 8 : -7,
        dest: this.musicBus, lp: 520 + i * 130,
      });
    }
    // Airy halo into the shared reverb.
    this.osc({ f: f * 2, t: when, d: dur, type: 'sine', g: 0.02, a: 0.9, s: 0.6, detune: 4, dest: this.reverb });
  }

  private kick(when: number, gain: number): void {
    this.osc({ f: 138, f2: 42, t: when, d: 0.15, type: 'sine', g: gain, a: 0.003, dest: this.musicBus });
    this.osc({ f: 280, f2: 70, t: when, d: 0.035, type: 'triangle', g: gain * 0.4, a: 0.001, dest: this.musicBus });
    this.nz({ t: when, d: 0.02, g: gain * 0.14, hp: 1800, lp: 5200, a: 0.001, dest: this.musicBus });
  }

  private snare(when: number, gain: number): void {
    this.nz({ t: when, d: 0.14, g: gain, hp: 1100, lp: 7200, a: 0.002, dest: this.musicBus });
    this.osc({ f: 205, f2: 128, t: when, d: 0.09, type: 'triangle', g: gain * 0.55, a: 0.002, dest: this.musicBus });
    this.nz({ t: when, d: 0.22, g: gain * 0.4, hp: 1400, lp: 6000, a: 0.004, dest: this.reverb });
  }

  private hat(when: number, gain: number): void {
    this.nz({ t: when, d: 0.035, g: gain, hp: 7200, lp: 13500, a: 0.001, dest: this.musicBus });
  }

  private tom(when: number, gain: number, freq: number): void {
    this.osc({ f: freq * 1.6, f2: freq, t: when, d: 0.16, type: 'sine', g: gain, a: 0.003, dest: this.musicBus });
    this.nz({ t: when, d: 0.05, g: gain * 0.2, hp: 500, lp: 2500, a: 0.002, dest: this.musicBus });
  }

  private crash(when: number, gain: number): void {
    this.nz({ t: when, d: 1.05, g: gain, hp: 3000, lp: 12500, a: 0.002, dest: this.musicBus });
    this.nz({ t: when, d: 1.3, g: gain * 0.45, hp: 2500, lp: 9000, a: 0.004, dest: this.reverb });
  }

  // ----------------------------------------------------------- low-level nodes
  private osc(o: {
    f: number; f2?: number; t: number; d: number; type?: OscillatorType; g: number;
    a?: number; s?: number; detune?: number; dest?: AudioNode | null; lp?: number;
  }): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const dest = o.dest ?? this.sfxBus;
    if (!dest) return;
    const t = Math.max(0, o.t);
    const dur = Math.max(0.012, o.d);
    const attack = Math.min(Math.max(0.001, o.a ?? 0.004), dur * 0.9);
    const src = ctx.createOscillator();
    src.type = o.type ?? 'square';
    src.frequency.setValueAtTime(Math.max(20, o.f), t);
    if (o.f2 !== undefined) src.frequency.exponentialRampToValueAtTime(Math.max(18, o.f2), t + dur * 0.92);
    if (o.detune) src.detune.value = o.detune;
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.g);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    const sus = o.s === undefined ? 0 : Math.min(0.92, Math.max(0, o.s));
    if (sus > 0) g.gain.setValueAtTime(peak, Math.min(t + dur * sus, t + dur * 0.95));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(g);
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 0.8;
      f.frequency.value = o.lp;
      g.connect(f);
      f.connect(dest);
    } else {
      g.connect(dest);
    }
    src.start(t);
    src.stop(t + dur + 0.04);
  }

  private nz(o: {
    t: number; d: number; g: number; hp?: number; lp?: number; hp2?: number; lp2?: number;
    a?: number; dest?: AudioNode | null; rate?: number;
  }): void {
    const ctx = this.ctx;
    const buf = this.noiseBuf;
    if (!ctx || !buf) return;
    const dest = o.dest ?? this.sfxBus;
    if (!dest) return;
    const t = Math.max(0, o.t);
    const dur = Math.max(0.012, o.d);
    const attack = Math.min(Math.max(0.001, o.a ?? 0.004), dur * 0.8);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    this.noiseCursor = (this.noiseCursor + 0.137) % 1.7;
    let node: AudioNode = src;
    if (o.hp) {
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.Q.value = 0.8;
      f.frequency.setValueAtTime(o.hp, t);
      if (o.hp2) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.hp2), t + dur * 0.9);
      node.connect(f);
      node = f;
    }
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 0.9;
      f.frequency.setValueAtTime(o.lp, t);
      if (o.lp2) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.lp2), t + dur * 0.9);
      node.connect(f);
      node = f;
    }
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.g);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    node.connect(g);
    g.connect(dest);
    src.start(t, this.noiseCursor);
    src.stop(t + dur + 0.04);
  }

  /** Current AudioContext time (0 before the context exists). */
  private now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Tiny metallic tick shared by many SFX transients. */
  private tick(when: number, gain: number, freq: number): void {
    this.nz({ t: when, d: 0.018, g: gain, hp: freq, lp: freq * 3.2, a: 0.001 });
    this.osc({ f: freq * 0.9, f2: freq * 0.45, t: when, d: 0.022, type: 'square', g: gain * 0.45, a: 0.001 });
  }

  /** Sine sub-bass drop with a faint triangle octave for small speakers. */
  private sub(f0: number, f1: number, dur: number, gain: number, when = 0): void {
    const t = when;
    this.osc({ f: f0, f2: f1, t, d: dur, type: 'sine', g: gain, a: 0.008 });
    this.osc({ f: f0 * 2, f2: f1 * 2, t, d: dur * 0.7, type: 'triangle', g: gain * 0.25, a: 0.004 });
  }

  // ------------------------------------------------------- horror ambience
  /** Gameplay intensity 0..1 and boss dread 0..1 drive how dense the voices become. */
  setAmbience(intensity: number, dread = 0): void {
    this.ambIntensity = Math.max(0, Math.min(1, intensity));
    this.ambDread = Math.max(0, Math.min(1, dread));
  }

  /** Read-only state for deterministic tests / F3-style diagnostics. */
  get ambienceStats(): { running: boolean; events: number; intensity: number; dread: number; muted: boolean } {
    return {
      running: this.ambRunning,
      events: this.ambEvents,
      intensity: this.ambIntensity,
      dread: this.ambDread,
      muted: this.muted,
    };
  }

  private startAmbience(): void {
    if (this.ambRunning || !this.ctx) return;
    this.ambRunning = true;
    const now = this.ctx.currentTime;
    this.ambNextBed = now + 0.12;
    this.ambNextWail = now + 0.8;
    this.ambNextChant = now + 2.4;
    this.ambNextWhisper = now + 1.5;
    this.ambNextShriek = now + 3.2;
    if (this.ambTimer !== null) clearInterval(this.ambTimer);
    this.ambTimer = window.setInterval(() => this.scheduleAmbience(), 120);
  }

  private stopAmbience(): void {
    this.ambRunning = false;
    if (this.ambTimer !== null) {
      clearInterval(this.ambTimer);
      this.ambTimer = null;
    }
  }

  private scheduleAmbience(): void {
    const ctx = this.ctx;
    if (!ctx || !this.ambRunning) return;
    const now = ctx.currentTime;
    if (this.muted || this.masterVol <= 0.001 || ctx.state !== 'running') {
      // Hold the schedule near "now" so unmuting resumes naturally instead of bursting.
      this.ambNextBed = now + 0.3;
      this.ambNextWail = now + 0.9;
      this.ambNextChant = now + 2.2;
      this.ambNextWhisper = now + 1.6;
      this.ambNextShriek = now + 3.0;
      return;
    }
    const horizon = now + 0.55;
    const I = this.ambIntensity;
    const D = this.ambDread;
    if (this.ambNextBed <= horizon) {
      this.ambBed(Math.max(now + 0.03, this.ambNextBed), I, D);
      this.ambNextBed = Math.max(this.ambNextBed, now) + Math.max(4.2, rnd(6.8 - I * 1.8 - D * 1.4, 10.2 - I * 2.2 - D * 1.5));
    }
    if (this.ambNextChant <= horizon) {
      this.ambChant(Math.max(now + 0.03, this.ambNextChant), I, D);
      this.ambNextChant = Math.max(this.ambNextChant, now) + Math.max(4.0, rnd(9.4 - I * 2.4 - D * 2.8, 14.6 - I * 2.8 - D * 3.2));
    }
    if (this.ambNextWail <= horizon) {
      this.ambWail(Math.max(now + 0.03, this.ambNextWail), I, D);
      this.ambNextWail = Math.max(this.ambNextWail, now) + Math.max(2.1, rnd(4.8 - I * 1.8 - D * 1.3, 8.2 - I * 2.2 - D * 1.8));
    }
    if (this.ambNextWhisper <= horizon) {
      this.ambWhisper(Math.max(now + 0.03, this.ambNextWhisper), I, D);
      this.ambNextWhisper = Math.max(this.ambNextWhisper, now) + Math.max(2.0, rnd(3.9 - I * 1.1 - D * 0.5, 7.2 - I * 1.9 - D * 1.3));
    }
    if (this.ambNextShriek <= horizon) {
      this.ambShriek(Math.max(now + 0.03, this.ambNextShriek), I, D);
      this.ambNextShriek = Math.max(this.ambNextShriek, now) + Math.max(1.5, rnd(3.7 - I * 1.8 - D * 0.8, 7.0 - I * 2.2 - D * 1.3));
    }
  }

  /** Panned output into the ambience sub-mix with an optional algorithmic reverb send. */
  private ambSend(pan: number, wet = 0.25): AudioNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.ambBus) return null;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.ambBus);
    if (wet > 0 && this.reverb) {
      const send = ctx.createGain();
      send.gain.value = wet;
      panner.connect(send);
      send.connect(this.reverb);
    }
    return panner;
  }

  /**
   * One synthetic formant voice: detuned saw/triangle source through a
   * soft-clip grit stage and three morphing band-pass formants, with vibrato,
   * optional sub harmonic, breath noise and stereo/reverb placement.
   */
  private formantVoice(o: VoiceOpts): void {
    const ctx = this.ctx;
    const target = o.sfx ? this.sfxBus : this.ambBus;
    if (!ctx || !target) return;
    const t = Math.max(ctx.currentTime + 0.008, o.when);
    const dur = Math.max(0.12, o.dur);
    const attack = Math.min(Math.max(0.008, o.attack ?? 0.04), dur * 0.7);
    const hold = Math.max(0, Math.min(1, o.hold ?? 0.25));
    const peak = Math.max(0.0003, o.gain);

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, o.pan ?? 0));
    panner.connect(target);
    const wet = o.wet ?? 0.4;
    if (wet > 0 && this.reverb) {
      const send = ctx.createGain();
      send.gain.value = wet;
      panner.connect(send);
      send.connect(this.reverb);
    }

    const out = ctx.createGain();
    out.connect(panner);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(peak, t + attack);
    const relStart = Math.max(t + attack + 0.02, t + dur * (0.36 + 0.32 * hold));
    out.gain.setValueAtTime(peak, relStart);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    let post: AudioNode = mix;
    if ((o.grit ?? 0) > 0 && this.voiceCurve) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.voiceCurve;
      shaper.oversample = '2x';
      const trim = ctx.createGain();
      trim.gain.value = 0.55;
      mix.connect(shaper);
      shaper.connect(trim);
      post = trim;
    }

    const durOsc = dur + 0.06;
    const makeOsc = (ratio: number, detune: number, type: OscillatorType, gainMul: number, octave = 1): void => {
      const osc = ctx.createOscillator();
      osc.type = type;
      const f0 = Math.max(24, o.f0 * ratio * octave);
      const f1 = Math.max(24, o.f1 * ratio * octave);
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.46);
      if (o.f2 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(24, o.f2 * ratio * octave), t + dur * 0.92);
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gainMul;
      osc.connect(g);
      g.connect(mix);
      osc.start(t);
      osc.stop(t + durOsc);
      const vib = o.vibratoCents ?? 0;
      if (vib > 0) {
        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = (o.vibratoHz ?? 5.4) * rnd(0.94, 1.06);
        const depth = ctx.createGain();
        depth.gain.value = vib;
        lfo.connect(depth);
        depth.connect(osc.detune);
        lfo.start(t);
        lfo.stop(t + durOsc);
      }
    };
    const baseType = o.type ?? 'sawtooth';
    makeOsc(1, -rnd(4, 9), baseType, 1);
    makeOsc(rnd(1.002, 1.009), rnd(4, 11), baseType === 'sawtooth' ? 'sawtooth' : 'triangle', 0.58);
    if ((o.sub ?? 0) > 0) makeOsc(1, 0, 'sine', o.sub ?? 0, 0.5);

    const weights = [1, 0.56, 0.25];
    const qs = [4.8, 7.2, 9.0];
    const fScale = o.formantScale ?? 1;
    for (let i = 0; i < 3; i++) {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = qs[i];
      const a = Math.max(90, Math.min(8800, o.vowel[i] * fScale));
      f.frequency.setValueAtTime(a, t);
      if (o.vowel2) {
        const b = Math.max(90, Math.min(8800, o.vowel2[i] * fScale));
        f.frequency.exponentialRampToValueAtTime(b, t + dur * 0.78);
      }
      const fg = ctx.createGain();
      fg.gain.value = weights[i] * (i === 2 ? 0.6 : 1);
      post.connect(f);
      f.connect(fg);
      fg.connect(out);
    }

    if ((o.breath ?? 0) > 0) {
      this.nz({
        t, d: dur * 0.84, g: o.breath ?? 0, hp: 1400, hp2: 2800, lp: 5600, lp2: 2400,
        a: Math.max(0.02, attack), dest: panner,
      });
    }
    if (!o.sfx) this.ambEvents++;
  }

  private pickVowel(): Vowel { return VOWELS[VOWEL_KEYS[Math.floor(Math.random() * VOWEL_KEYS.length)]]; }

  /** Low evolving drone bed with spectral air and a faint dissonant upper overtone. */
  private ambBed(when: number, I: number, D: number): void {
    const low = this.ambSend(0, 0.18);
    const air = this.ambSend(rnd(-0.35, 0.35), 0.5);
    if (!low || !air) return;
    const root = rnd(36, 45) * (D > 0.45 ? 0.94 : 1);
    const dur = rnd(7.2, 10.8);
    this.osc({ f: root, t: when, d: dur, type: 'sine', g: 0.062, a: 1.8, s: 0.65, dest: low });
    this.osc({ f: root * 1.5, t: when, d: dur * 0.92, type: 'triangle', g: 0.028, a: 2.1, s: 0.6, detune: -9, dest: low });
    this.osc({ f: root * 2.02, t: when, d: dur * 0.88, type: 'sawtooth', g: 0.012, a: 2.4, s: 0.55, detune: 7, dest: low, lp: 190 });
    this.osc({ f: root * 4.01, t: when + 0.4, d: dur * 0.8, type: 'sine', g: 0.008, a: 2.8, s: 0.45, detune: 11, dest: low });
    if (I > 0.42 || D > 0.2) {
      // Dissonant bowed overtone that drifts against the drone.
      this.osc({ f: root * (D > 0.5 ? 11.18 : 8.02), t: when + 0.7, d: dur * 0.62, type: 'triangle', g: 0.011 + D * 0.006, a: 2.4, s: 0.4, detune: -13, dest: air });
    }
    this.nz({ t: when, d: dur, g: 0.028 + I * 0.018, hp: 260, hp2: 540, lp: 1500, lp2: 380, a: 2.5, dest: air, rate: rnd(0.72, 1.06) });
    this.ambEvents++;
  }

  /** Slow malevolent choir of low formant voices in suspended intervals. */
  private ambChant(when: number, I: number, D: number): void {
    const base = rnd(74, 106) * (D > 0.5 ? 0.9 : 1);
    const dur = rnd(2.8, 4.2);
    const voices = D > 0.45 ? 3 : 2;
    const ratios = [1, 1.498, 1.89];
    const v1 = D > 0.45 ? VOWELS.oh : VOWELS.oo;
    const v2 = D > 0.45 ? VOWELS.ah : VOWELS.oh;
    for (let i = 0; i < voices; i++) {
      this.formantVoice({
        when: when + i * rnd(0.06, 0.22), dur: dur - i * 0.18, f0: base * ratios[i], f1: base * ratios[i] * rnd(1.015, 1.035), f2: base * ratios[i] * rnd(0.86, 0.94),
        vowel: v1, vowel2: v2, gain: (0.185 - i * 0.032) + I * 0.035, pan: i === 0 ? rnd(-0.2, 0.2) : (i % 2 === 0 ? rnd(0.35, 0.7) : -rnd(0.35, 0.7)),
        attack: rnd(0.55, 0.95), hold: 0.5, vibratoHz: rnd(3.8, 4.9), vibratoCents: rnd(10, 20),
        grit: 0.14 + D * 0.22, breath: 0.012, wet: 0.72, formantScale: rnd(0.72, 0.84),
      });
    }
    const low = this.ambSend(0, 0.2);
    if (low) this.osc({ f: base * 0.5, t: when, d: dur * 0.9, type: 'sine', g: 0.05, a: 0.9, s: 0.6, dest: low });
  }

  /** Long mournful wail; sometimes answered by a higher harmonic voice. */
  private ambWail(when: number, I: number, D: number): void {
    const base = rnd(165, 262) * (Math.random() < 0.5 ? 1 : 1.122);
    const dur = rnd(2.2, 3.5);
    const pan = rnd(-0.8, 0.8);
    const vowel = this.pickVowel();
    const vowel2 = D > 0.5 && Math.random() < 0.5 ? VOWELS.ee : VOWELS.ah;
    this.formantVoice({
      when, dur, f0: base * rnd(0.82, 0.94), f1: base * rnd(1.45, 1.85), f2: base * rnd(0.72, 0.9),
      vowel, vowel2, gain: 0.2 + I * 0.05, pan, attack: rnd(0.28, 0.5), hold: 0.45,
      vibratoHz: rnd(4.4, 6.1), vibratoCents: rnd(20, 36), grit: 0.22 + D * 0.28, breath: 0.024,
      wet: 0.78, formantScale: rnd(0.92, 1.08),
    });
    if (I > 0.3 || Math.random() < 0.55) {
      this.formantVoice({
        when: when + rnd(0.25, 0.55), dur: dur * 0.72, f0: base * 1.5, f1: base * 2.15, f2: base * 1.26,
        vowel: VOWELS.oh, vowel2: VOWELS.ee, gain: 0.09 + I * 0.035, pan: -pan * 0.78,
        attack: 0.32, hold: 0.35, vibratoHz: rnd(5.2, 6.7), vibratoCents: 28, grit: 0.12,
        breath: 0.014, wet: 0.85, formantScale: rnd(1.02, 1.18),
      });
    }
    // Low throat growl under the wail for weight.
    this.formantVoice({
      when: when + 0.08, dur: dur * 0.85, f0: rnd(68, 92), f1: rnd(96, 122), f2: rnd(64, 78),
      vowel: VOWELS.oh, vowel2: VOWELS.oo, gain: 0.12 + D * 0.05, pan: pan * 0.35,
      attack: 0.4, hold: 0.45, vibratoHz: 4.1, vibratoCents: 9, grit: 0.32,
      breath: 0.02, wet: 0.5, formantScale: 0.76, sub: 0.16,
    });
  }

  /** Syllabic whispering swarm split across both ears. */
  private ambWhisper(when: number, I: number, D: number): void {
    const dur = rnd(1.5, 2.6);
    const left = this.ambSend(rnd(-0.95, -0.45), 0.62);
    const right = this.ambSend(rnd(0.45, 0.95), 0.62);
    if (!left || !right) return;
    const count = 7 + Math.floor(I * 4 + D * 2);
    for (let i = 0; i < count; i++) {
      const dest = i % 2 === 0 ? left : right;
      const at = when + (i / count) * dur + rnd(0, 0.08);
      const hp = rnd(420, 950);
      this.nz({
        t: at, d: rnd(0.08, 0.22), g: rnd(0.032, 0.06), hp, hp2: hp * rnd(1.5, 2.7),
        lp: rnd(2800, 4800), lp2: rnd(1200, 2100), a: rnd(0.012, 0.035), dest,
      });
    }
    this.formantVoice({
      when, dur, f0: rnd(104, 142), f1: rnd(112, 154), f2: rnd(78, 100),
      vowel: VOWELS.ih, vowel2: VOWELS.ee, gain: 0.075 + I * 0.02, pan: rnd(-0.7, 0.7),
      attack: 0.3, hold: 0.35, vibratoHz: 3.1, vibratoCents: 12, type: 'triangle',
      grit: 0, breath: 0.054, wet: 0.66, formantScale: 1.24,
    });
    this.ambEvents++;
  }

  /** Random distant scream / howl / banshee shriek depending on pressure and dread. */
  private ambShriek(when: number, I: number, D: number): void {
    const pan = rnd(-0.85, 0.85);
    const variant = D > 0.45 ? Math.floor(Math.random() * 4) : Math.floor(Math.random() * 3);
    if (variant === 0) {
      // Distant banshee shriek (classic rising/falling scream).
      const base = rnd(360, 580);
      const dur = rnd(0.75, 1.25);
      this.formantVoice({
        when, dur, f0: base * 0.8, f1: base * rnd(2.4, 3.1), f2: base * rnd(0.48, 0.62),
        vowel: VOWELS.eh, vowel2: VOWELS.ee, gain: 0.105 + I * 0.045 + D * 0.02, pan,
        attack: 0.035, hold: 0.2, vibratoHz: rnd(6.8, 8.4), vibratoCents: rnd(28, 42),
        grit: 0.46 + D * 0.18, breath: 0.036, wet: 0.82, formantScale: rnd(1.04, 1.2),
      });
      this.formantVoice({
        when: when + 0.05, dur: dur * 0.8, f0: base * 1.35, f1: base * 4.0, f2: base * 0.82,
        vowel: VOWELS.ae, vowel2: VOWELS.ee, gain: 0.05 + I * 0.025, pan: -pan * 0.7,
        attack: 0.03, hold: 0.15, vibratoHz: 7.7, vibratoCents: 34, grit: 0.4, breath: 0.02, wet: 0.9,
        formantScale: rnd(1.12, 1.28),
      });
    } else if (variant === 1) {
      // Slow monstrous howl.
      const base = rnd(96, 152);
      this.formantVoice({
        when, dur: rnd(1.45, 2.15), f0: base * 0.8, f1: base * 2.15, f2: base * 0.78,
        vowel: VOWELS.oh, vowel2: VOWELS.ah, gain: 0.14 + I * 0.04, pan,
        attack: 0.16, hold: 0.4, vibratoHz: rnd(4.8, 6.2), vibratoCents: 22, grit: 0.3, breath: 0.02,
        wet: 0.72, formantScale: rnd(0.76, 0.88), sub: 0.2,
      });
    } else if (variant === 2) {
      // Broken two-note loon-like cry.
      const base = rnd(300, 480);
      this.formantVoice({
        when, dur: rnd(0.36, 0.5), f0: base, f1: base * 1.45, f2: base * 1.1,
        vowel: VOWELS.oo, vowel2: VOWELS.oh, gain: 0.095 + I * 0.035, pan,
        attack: 0.05, hold: 0.2, vibratoHz: 5.6, vibratoCents: 16, grit: 0.18, wet: 0.8, formantScale: 1.04,
      });
      this.formantVoice({
        when: when + rnd(0.55, 0.82), dur: rnd(0.9, 1.35), f0: base * 0.72, f1: base * 2.0, f2: base * 0.56,
        vowel: VOWELS.oh, vowel2: VOWELS.ah, gain: 0.11 + I * 0.04, pan: pan * 0.75,
        attack: 0.06, hold: 0.3, vibratoHz: 6.8, vibratoCents: 32, grit: 0.35, breath: 0.03, wet: 0.86, formantScale: 1.08,
      });
    } else {
      // Boss-dread choir of shrieking banshees stacked around a tritone.
      const base = rnd(290, 360);
      const dur = rnd(1.15, 1.7);
      for (let i = 0; i < 3; i++) {
        const ratio = i === 0 ? 1 : i === 1 ? 1.414 : 1.5;
        this.formantVoice({
          when: when + i * 0.07, dur: dur - i * 0.12, f0: base * ratio, f1: base * ratio * 2.7, f2: base * ratio * 0.62,
          vowel: i === 1 ? VOWELS.ee : VOWELS.ah, vowel2: VOWELS.ee, gain: 0.09 + I * 0.035,
          pan: i === 0 ? pan : (i === 1 ? -pan * 0.8 : pan * 0.35), attack: 0.05, hold: 0.24,
          vibratoHz: 6.4 + i * 0.8, vibratoCents: 30, grit: 0.5, breath: 0.03, wet: 0.86, formantScale: rnd(1.0, 1.12),
        });
      }
    }
    const air = this.ambSend(pan, 0.75);
    if (air) this.nz({ t: when, d: rnd(0.5, 0.95), g: 0.03 + I * 0.02, hp: 1800, hp2: 3200, lp: 6200, lp2: 1600, a: 0.09, dest: air });
    this.ambEvents++;
  }

  // --------------------------------------------- reactive enemy/boss voices
  /** Short guttural spawn bark (throttled so multi-spawn waves do not stack). */
  playEnemySpawnVoice(kind?: string, boss = false): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.015;
    if (!boss && t - this.ambLastSpawn < 0.16) return;
    this.ambLastSpawn = t;
    const p = voiceProfile(kind);
    this.formantVoice({
      when: t, dur: boss ? 1.5 : 0.46, f0: p.base * 0.62, f1: p.base * 1.24, f2: p.base * 0.8,
      vowel: VOWELS.oo, vowel2: VOWELS.ah, gain: boss ? 0.34 : p.gain * 0.64, pan: rnd(-0.55, 0.55),
      attack: 0.055, hold: 0.25, vibratoHz: 5.4, vibratoCents: 16, grit: 0.32 + (boss ? 0.18 : 0),
      breath: 0.022, wet: 0.5, formantScale: p.scale, sub: boss ? 0.34 : 0.12, sfx: true,
    });
    if (boss) {
      this.formantVoice({
        when: t + 0.16, dur: 1.25, f0: p.base * 1.5, f1: p.base * 2.5, f2: p.base * 1.1,
        vowel: VOWELS.oh, vowel2: VOWELS.ah, gain: 0.2, pan: rnd(-0.3, 0.3), attack: 0.12, hold: 0.3,
        vibratoHz: 6.3, vibratoCents: 24, grit: 0.42, breath: 0.03, wet: 0.75, formantScale: p.scale * 1.2, sfx: true,
      });
      this.sub(52, 28, 1.15, 0.3, t);
    }
  }

  /** Brief pain yelp on damage, pitched by species. */
  playEnemyHitVoice(kind?: string): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.01;
    if (t - this.ambLastHit < 0.095) return;
    this.ambLastHit = t;
    const p = voiceProfile(kind);
    this.formantVoice({
      when: t, dur: rnd(0.2, 0.3), f0: p.base * rnd(1.45, 1.75), f1: p.base * rnd(1.1, 1.35), f2: p.base * 0.64,
      vowel: VOWELS.eh, vowel2: VOWELS.ah, gain: p.gain * 0.36, pan: rnd(-0.4, 0.4),
      attack: 0.014, hold: 0.1, vibratoHz: 9, vibratoCents: 18, grit: 0.36, breath: 0.018, wet: 0.22,
      formantScale: p.scale, sfx: true,
    });
  }

  /** Dying scream: longer, falling, layered with a final throat rattle. */
  playEnemyDeathVoice(kind?: string, boss = false): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.012;
    if (!boss && t - this.ambLastDeath < 0.09) return;
    this.ambLastDeath = t;
    const p = voiceProfile(kind);
    const dur = boss ? 1.9 : p.kind === 'small' ? 0.46 : p.kind === 'mid' ? 0.62 : 0.82;
    const pan = rnd(-0.55, 0.55);
    this.formantVoice({
      when: t, dur, f0: p.base * rnd(1.35, 1.65), f1: p.base * 1.05, f2: p.base * 0.36,
      vowel: VOWELS.ah, vowel2: VOWELS.oo, gain: boss ? 0.44 : p.gain * 0.78, pan,
      attack: 0.022, hold: 0.16, vibratoHz: 7.2, vibratoCents: 26, grit: 0.46, breath: 0.035,
      wet: 0.55, formantScale: p.scale, sub: boss ? 0.3 : p.kind === 'big' ? 0.16 : 0.04, sfx: true,
    });
    this.formantVoice({
      when: t + 0.035, dur: dur * 0.7, f0: p.base * 2.2, f1: p.base * 1.25, f2: p.base * 0.5,
      vowel: VOWELS.ee, vowel2: VOWELS.ah, gain: boss ? 0.2 : p.gain * 0.34, pan: -pan * 0.8,
      attack: 0.03, hold: 0.12, vibratoHz: 8.6, vibratoCents: 34, grit: 0.38, breath: 0.02, wet: 0.7,
      formantScale: p.scale * 1.12, sfx: true,
    });
    if (boss) {
      this.sub(64, 24, 1.8, 0.38, t);
      this.nz({ t, d: 1.5, g: 0.16, hp: 160, lp: 900, a: 0.08, dest: this.reverb });
    }
  }

  /** Boss phase transition: deep chanting triad plus a piercing banshee answer. */
  playBossPhaseVoice(phase: number): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.015;
    const base = 62 - Math.min(2, Math.max(0, phase - 1)) * 3;
    const ratios = [1, 1.498, 2.0];
    for (let i = 0; i < 3; i++) {
      this.formantVoice({
        when: t + i * 0.05, dur: 2.3 - i * 0.16, f0: base * ratios[i] * 2, f1: base * ratios[i] * 2.12, f2: base * ratios[i] * 1.72,
        vowel: VOWELS.oh, vowel2: phase >= 3 ? VOWELS.ah : VOWELS.oo, gain: 0.25 - i * 0.03,
        pan: i === 0 ? 0 : i === 1 ? -0.55 : 0.55, attack: 0.3, hold: 0.5,
        vibratoHz: 4.2 + i * 0.7, vibratoCents: 18, grit: 0.42, breath: 0.018, wet: 0.8,
        formantScale: 0.68 + i * 0.04, sub: i === 0 ? 0.32 : 0, sfx: true,
      });
    }
    this.formantVoice({
      when: t + 0.12, dur: 1.35, f0: 320, f1: 980, f2: 190, vowel: VOWELS.eh, vowel2: VOWELS.ee,
      gain: 0.15 + (phase >= 3 ? 0.05 : 0), pan: rnd(-0.4, 0.4), attack: 0.05, hold: 0.22,
      vibratoHz: 7.8, vibratoCents: 38, grit: 0.5, breath: 0.04, wet: 0.8, formantScale: 1.1, sfx: true,
    });
    this.sub(44, 22, 1.7, 0.34, t);
  }

  /** Projectile/artillery launch bark: wet exhale, throat rasp and low launch thump. */
  playEnemyShotVoice(kind?: string): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.012;
    const p = voiceProfile(kind);
    this.formantVoice({
      when: t, dur: 0.27, f0: p.base * 0.88, f1: p.base * 1.58, f2: p.base * 0.62,
      vowel: VOWELS.ah, vowel2: VOWELS.oh, gain: p.kind === 'boss' ? 0.24 : p.gain * 0.62,
      pan: rnd(-0.4, 0.4), attack: 0.018, hold: 0.15, vibratoHz: 6.4, vibratoCents: 15,
      grit: 0.44, breath: 0.045, wet: 0.3, formantScale: p.scale, sub: p.kind === 'boss' ? 0.24 : 0.08, sfx: true,
    });
    this.nz({
      t: t + 0.02, d: 0.2, g: p.kind === 'boss' ? 0.18 : 0.13, hp: 420 + p.base, hp2: 820,
      lp: 3000, lp2: 380, a: 0.008, dest: this.sfxBus,
    });
    this.sub(Math.max(46, p.base * 0.34), Math.max(27, p.base * 0.2), 0.24, p.kind === 'boss' ? 0.26 : 0.16, t);
  }

  playShot(kind: 'rifle' | 'shotgun' | 'plasma' | 'rail' | 'cannon', alt = false): void {
    this.ensure();
    const t = this.now();
    if (kind === 'rifle') {
      // Carbine: sharp transient, mid bark, short sub thump, bolt tick.
      this.nz({ t, d: 0.07, g: 0.52, hp: alt ? 900 : 700, lp: alt ? 9000 : 6800, a: 0.001 });
      this.osc({ f: alt ? 250 : 215, f2: 82, t, d: 0.07, type: 'sawtooth', g: 0.2, a: 0.001 });
      this.sub(110, 48, 0.11, 0.3, t);
      this.tick(t + 0.004, 0.14, 2400);
      if (alt) {
        this.nz({ t: t + 0.01, d: 0.12, g: 0.16, hp: 2400, lp: 11000, a: 0.002 });
        this.osc({ f: 1480, f2: 820, t, d: 0.05, type: 'square', g: 0.055, a: 0.002, dest: this.reverb });
      }
      return;
    }
    if (kind === 'shotgun') {
      // Breaching boom: wide noise, low saw growl, long sub tail, pump tick.
      this.nz({ t, d: 0.24, g: 0.8, hp: 140, lp: 4000, a: 0.001 });
      this.osc({ f: 155, f2: 40, t, d: 0.22, type: 'sawtooth', g: 0.32, a: 0.002 });
      this.sub(74, 27, 0.34, 0.46, t);
      this.tick(t + 0.005, 0.2, 1900);
      this.nz({ t: t + 0.06, d: 0.36, g: 0.14, hp: 180, lp: 1300, a: 0.02, dest: this.reverb });
      if (alt) this.tick(t + 0.16, 0.12, 1500);
      return;
    }
    if (kind === 'plasma') {
      // Plasma emitter: FM-style zap, sizzling HF, magnetic thump.
      const f = alt ? 760 : 640;
      this.osc({ f, f2: 190, t, d: 0.09, type: 'sawtooth', g: 0.2, a: 0.002 });
      this.osc({ f: f * 1.51, f2: 315, t, d: 0.07, type: 'square', g: 0.09, a: 0.002, detune: 9 });
      this.nz({ t, d: 0.08, g: 0.18, hp: 1700, lp: 10000, hp2: 3200, a: 0.001 });
      this.sub(92, 46, 0.1, 0.22, t);
      if (alt) this.osc({ f: 1500, f2: 420, t: t + 0.01, d: 0.08, type: 'sine', g: 0.07, a: 0.003, dest: this.reverb });
      return;
    }
    if (kind === 'rail') {
      // Rail marksman: supersonic crack, descending metallic ping, deep punch.
      this.tick(t, 0.22, 3200);
      this.nz({ t, d: 0.09, g: 0.52, hp: 2000, lp: 13000, a: 0.001 });
      this.nz({ t, d: 0.28, g: 0.16, hp: 480, lp: 4200, lp2: 900, a: 0.004 });
      this.osc({ f: alt ? 1650 : 1500, f2: 110, t, d: 0.22, type: 'sawtooth', g: 0.25, a: 0.002 });
      this.osc({ f: 2200, f2: 260, t, d: 0.16, type: 'square', g: 0.08, a: 0.002, detune: 12 });
      this.osc({ f: 2600, f2: 620, t: t + 0.01, d: 0.3, type: 'sine', g: 0.08, a: 0.004, dest: this.reverb });
      this.sub(74, 30, 0.3, 0.36, t);
      return;
    }
    // Rocket / launcher tube: pressure thump then ignition whoosh.
    this.nz({ t, d: 0.38, g: 0.82, hp: 48, lp: 2300, lp2: 420, a: 0.002 });
    this.osc({ f: 98, f2: 30, t, d: 0.34, type: 'sawtooth', g: 0.34, a: 0.004 });
    this.sub(60, 22, 0.52, 0.52, t);
    this.tick(t + 0.02, 0.18, 1300);
    this.nz({ t: t + 0.05, d: 0.62, g: 0.14, hp: 160, lp: 1500, a: 0.05, dest: this.reverb });
  }

  playExplosion(): void {
    this.ensure();
    const t = this.now();
    // Crack transient + low rumble + debris + reverb tail.
    this.nz({ t, d: 0.6, g: 0.9, hp: 34, lp: 2800, lp2: 260, a: 0.003 });
    this.osc({ f: 120, f2: 32, t, d: 0.36, type: 'sawtooth', g: 0.32, a: 0.003 });
    this.sub(86, 23, 0.75, 0.62, t);
    this.nz({ t: t + 0.01, d: 0.2, g: 0.45, hp: 1400, lp: 8500, a: 0.001 });
    this.tick(t + 0.03, 0.25, 900);
    this.tick(t + 0.11, 0.16, 1400);
    this.nz({ t: t + 0.22, d: 1.15, g: 0.22, hp: 85, lp: 760, lp2: 220, a: 0.06, dest: this.reverb });
  }

  playHit(): void {
    this.ensure();
    const t = this.now();
    this.nz({ t, d: 0.045, g: 0.24, hp: 1100, lp: 6800, a: 0.001 });
    this.osc({ f: 590, f2: 240, t, d: 0.045, type: 'square', g: 0.085, a: 0.001 });
    this.tick(t, 0.1, 2600);
  }

  /** Metallic armor/shield crack when a shielded or armored enemy loses its shield. */
  playArmorCrack(): void {
    this.ensure();
    const t = this.now();
    this.nz({ t, d: 0.17, g: 0.44, hp: 2600, hp2: 1100, lp: 13000, a: 0.001 });
    this.osc({ f: 1060, f2: 230, t, d: 0.15, type: 'square', g: 0.16, a: 0.001 });
    this.osc({ f: 1760, f2: 640, t: t + 0.018, d: 0.12, type: 'triangle', g: 0.13, a: 0.001 });
    this.tick(t + 0.035, 0.18, 2000);
    this.nz({ t, d: 0.3, g: 0.09, hp: 1800, lp: 9000, a: 0.004, dest: this.reverb });
  }

  /** Bright crit chime for weakpoint hits. */
  playCrit(): void {
    this.ensure();
    const t = this.now();
    this.osc({ f: 1175, f2: 1760, t, d: 0.08, type: 'sine', g: 0.13, a: 0.002 });
    this.osc({ f: 1568, f2: 2349, t: t + 0.045, d: 0.1, type: 'triangle', g: 0.11, a: 0.002 });
    this.osc({ f: 2349, f2: 3136, t: t + 0.09, d: 0.2, type: 'sine', g: 0.08, a: 0.003, dest: this.reverb });
    this.nz({ t, d: 0.05, g: 0.1, hp: 5200, lp: 14000, a: 0.001 });
  }

  playReload(): void {
    this.ensure();
    const t = this.now();
    // Mag release, slide out, fresh mag seat and latch.
    this.tick(t, 0.2, 1900);
    this.osc({ f: 300, f2: 140, t, d: 0.05, type: 'square', g: 0.1, a: 0.002 });
    this.nz({ t: t + 0.06, d: 0.07, g: 0.15, hp: 1400, lp: 5200, a: 0.004 });
    this.tick(t + 0.12, 0.15, 1600);
    this.osc({ f: 180, f2: 95, t: t + 0.11, d: 0.06, type: 'triangle', g: 0.1, a: 0.002 });
    this.tick(t + 0.24, 0.19, 2100);
    this.osc({ f: 240, f2: 130, t: t + 0.24, d: 0.05, type: 'square', g: 0.09, a: 0.002 });
    this.nz({ t: t + 0.29, d: 0.06, g: 0.12, hp: 1800, lp: 6500, a: 0.004 });
  }

  playReloadDone(): void {
    this.ensure();
    const t = this.now();
    this.tick(t, 0.24, 1700);
    this.tick(t + 0.055, 0.22, 2500);
    this.nz({ t: t + 0.02, d: 0.08, g: 0.18, hp: 1000, lp: 5000, a: 0.01 });
    this.osc({ f: 250, f2: 430, t: t + 0.05, d: 0.07, type: 'square', g: 0.11, a: 0.002 });
  }

  playKill(): void {
    this.ensure();
    const t = this.now();
    this.nz({ t, d: 0.05, g: 0.14, hp: 2500, lp: 9000, a: 0.001 });
    this.osc({ f: 196, f2: 130, t, d: 0.07, type: 'square', g: 0.1, a: 0.002 });
    this.osc({ f: 392, f2: 262, t: t + 0.045, d: 0.12, type: 'triangle', g: 0.1, a: 0.002 });
    this.sub(118, 52, 0.13, 0.2, t);
  }

  playPickup(): void {
    this.ensure();
    const t = this.now();
    this.osc({ f: 523, f2: 659, t, d: 0.07, type: 'sine', g: 0.13, a: 0.002 });
    this.osc({ f: 659, f2: 880, t: t + 0.055, d: 0.08, type: 'sine', g: 0.13, a: 0.002 });
    this.osc({ f: 880, f2: 1175, t: t + 0.11, d: 0.16, type: 'triangle', g: 0.11, a: 0.003 });
    this.nz({ t: t + 0.11, d: 0.12, g: 0.04, hp: 5200, lp: 13000, a: 0.01 });
  }

  playHurt(): void {
    this.ensure();
    const t = this.now();
    this.nz({ t, d: 0.14, g: 0.36, hp: 170, lp: 2300, a: 0.002 });
    this.osc({ f: 152, f2: 54, t, d: 0.17, type: 'sawtooth', g: 0.2, a: 0.003 });
    this.sub(72, 38, 0.22, 0.24, t);
    this.tick(t, 0.12, 1400);
  }

  playEmpty(): void {
    this.ensure();
    const t = this.now();
    this.tick(t, 0.15, 2300);
    this.osc({ f: 245, f2: 180, t, d: 0.035, type: 'square', g: 0.08, a: 0.001 });
    this.nz({ t: t + 0.01, d: 0.03, g: 0.06, hp: 1600, lp: 5000, a: 0.002 });
  }

  playJump(): void {
    this.ensure();
    const t = this.now();
    this.nz({ t, d: 0.14, g: 0.11, hp: 500, lp: 700, lp2: 2800, a: 0.02 });
    this.osc({ f: 190, f2: 370, t, d: 0.1, type: 'triangle', g: 0.065, a: 0.005 });
  }

  playWave(): void {
    this.ensure();
    const t = this.now();
    // Two-tone klaxon stinger with a sub swell and reverb edge.
    this.osc({ f: 196, f2: 294, t, d: 0.2, type: 'sawtooth', g: 0.12, a: 0.012, s: 0.6, lp: 1600, dest: this.reverb });
    this.osc({ f: 294, f2: 440, t: t + 0.17, d: 0.26, type: 'sawtooth', g: 0.11, a: 0.012, s: 0.6, lp: 2000 });
    this.osc({ f: 392, f2: 587, t: t + 0.17, d: 0.24, type: 'square', g: 0.045, a: 0.02 });
    this.nz({ t, d: 0.42, g: 0.1, hp: 400, lp: 1900, lp2: 600, a: 0.08 });
    this.sub(62, 44, 0.32, 0.2, t);
  }

  /** Scream/charge telegraph cue for kamikazes and rushers, voiced by species. */
  playScream(kind?: string): void {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = this.now();
    const p = voiceProfile(kind);
    const dur = p.kind === 'boss' ? 1.05 : p.kind === 'big' ? 0.72 : p.kind === 'small' ? 0.38 : 0.55;
    const pan = rnd(-0.3, 0.3);
    // Primary formant scream with morphing vowel, grit and vibrato.
    this.formantVoice({
      when: t, dur, f0: p.base * 0.82, f1: p.base * rnd(2.9, 3.6), f2: p.base * rnd(0.98, 1.25),
      vowel: VOWELS.oh, vowel2: VOWELS.ee, gain: p.kind === 'boss' ? 0.36 : 0.29, pan,
      attack: 0.024, hold: 0.2, vibratoHz: 7.4, vibratoCents: 28, grit: 0.52, breath: 0.036,
      wet: 0.38, formantScale: p.scale, sub: p.kind === 'boss' ? 0.26 : 0.08, sfx: true,
    });
    // Higher answering shriek makes the telegraph cut through gunfire.
    this.formantVoice({
      when: t + 0.03, dur: dur * 0.84, f0: p.base * 1.48, f1: p.base * 4.3, f2: p.base * 1.32,
      vowel: VOWELS.eh, vowel2: VOWELS.ee, gain: p.kind === 'boss' ? 0.18 : 0.14, pan: -pan * 1.3,
      attack: 0.03, hold: 0.16, vibratoHz: 8.4, vibratoCents: 22, grit: 0.4, breath: 0.02,
      wet: 0.5, formantScale: p.scale * 1.08, sfx: true,
    });
    // Original unstable kamikaze sweep + airy rasp layer.
    this.osc({ f: p.base * 1.1, f2: p.base * 3.8, t, d: 0.28, type: 'sawtooth', g: 0.075, a: 0.02, s: 0.5, detune: -12, lp: 2600 });
    this.nz({ t, d: 0.24, g: 0.11, hp: 900, hp2: 2400, lp: 4800, a: 0.04 });
    if (p.kind === 'boss') this.sub(72, 36, 0.85, 0.26, t);
  }

  playBossHorn(): void {
    this.ensure();
    const t = this.now();
    // Low brass/tuba stack, detuned swell, sub drone and air rumble.
    this.osc({ f: 73.4, f2: 65.4, t, d: 0.95, type: 'sawtooth', g: 0.27, a: 0.06, s: 0.66, detune: -8, lp: 700 });
    this.osc({ f: 73.4, f2: 65.4, t, d: 0.95, type: 'sawtooth', g: 0.22, a: 0.08, s: 0.66, detune: 9, lp: 700 });
    this.osc({ f: 110, f2: 98, t, d: 0.9, type: 'sawtooth', g: 0.13, a: 0.1, s: 0.6, lp: 900, dest: this.reverb });
    this.osc({ f: 146.8, f2: 130.8, t: t + 0.06, d: 0.7, type: 'square', g: 0.07, a: 0.05, s: 0.5, lp: 1200 });
    this.sub(52, 40, 1.05, 0.3, t);
    this.nz({ t, d: 0.85, g: 0.09, hp: 120, lp: 520, a: 0.2, dest: this.reverb });
  }

  playRevive(): void {
    this.ensure();
    const t = this.now();
    const notes = [523.25, 783.99, 1046.5, 1318.5];
    for (let i = 0; i < notes.length; i++) {
      const f = notes[i];
      this.osc({ f, t: t + i * 0.085, d: 0.24, type: 'triangle', g: 0.125, a: 0.003, s: 0.25, dest: i === 3 ? this.reverb : undefined });
      this.osc({ f: f * 2, t: t + i * 0.085, d: 0.14, type: 'sine', g: 0.05, a: 0.002 });
    }
    this.nz({ t: t + 0.05, d: 0.4, g: 0.045, hp: 6000, lp: 13000, a: 0.08 });
  }

  /** Short radio squelch before a dry-witted operative line. */
  playRadio(): void {
    this.ensure();
    const t = this.now();
    // Push-to-talk squelch burst, carrier chirp, closing click.
    this.nz({ t, d: 0.055, g: 0.14, hp: 1500, lp: 5200, a: 0.002 });
    this.nz({ t: t + 0.085, d: 0.05, g: 0.1, hp: 900, lp: 3000, a: 0.002 });
    this.osc({ f: 1250, f2: 980, t: t + 0.05, d: 0.045, type: 'square', g: 0.05, a: 0.002 });
    this.tick(t + 0.15, 0.08, 1900);
  }
}
