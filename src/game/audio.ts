export type MusicMode = 'lobby' | 'wave' | 'surge' | 'boss';

const MODE_STEPS: Record<MusicMode, number> = {
  lobby: 0.65,   // seconds per beat: slow ambient tension
  wave: 0.3,     // 200 BPM-ish eighth-note riff feel
  surge: 0.22,   // double-time horde surge
  boss: 0.42,    // half-time breakdown stomp
};

const RIFF: Record<MusicMode, number[]> = {
  lobby: [55, 55, 65.41, 55],
  wave: [82.41, 82.41, 98, 82.41, 110, 82.41, 73.42, 82.41],
  surge: [82.41, 110, 98, 110, 123.47, 110, 98, 82.41],
  boss: [41.2, 41.2, 43.65, 41.2, 36.71, 41.2, 49, 41.2],
};

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private distortion: WaveShaperNode | null = null;

  private masterVol = 0.55;
  private sfxVol = 0.85;
  private musicVol = 0.42;
  private muted = false;

  private musicMode: MusicMode = 'lobby';
  private musicRunning = false;
  private step = 0;
  private nextStepTime = 0;
  private scheduler: number | null = null;

  private stems = new Map<MusicMode, AudioBuffer>();
  private stemSource: AudioBufferSourceNode | null = null;
  private stemMode: MusicMode | null = null;

  ensure(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyVolumes();

      // Guitar amp-style soft clipping for the procedural rock/metal director.
      this.distortion = this.ctx.createWaveShaper();
      this.distortion.curve = this.makeDistortionCurve(90);
      this.distortion.oversample = '2x';
      this.distortion.connect(this.musicBus);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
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

  startMusic(mode: MusicMode = this.musicMode): void {
    this.ensure();
    if (!this.ctx) return;
    this.setMusicMode(mode);
    if (this.musicRunning) return;
    this.musicRunning = true;
    this.nextStepTime = this.ctx.currentTime + 0.08;
    this.scheduler = window.setInterval(() => this.scheduleMusic(), 80);
    this.switchStem();
  }

  stopMusic(): void {
    this.musicRunning = false;
    if (this.scheduler !== null) {
      clearInterval(this.scheduler);
      this.scheduler = null;
    }
    if (this.stemSource) {
      try { this.stemSource.stop(); } catch { /* ignore */ }
      this.stemSource.disconnect();
      this.stemSource = null;
      this.stemMode = null;
    }
  }

  setMusicMode(mode: MusicMode): void {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    this.step = 0;
    if (this.musicRunning) this.switchStem();
  }

  private switchStem(): void {
    if (!this.ctx || !this.musicBus) return;
    if (this.stemSource) {
      try { this.stemSource.stop(); } catch { /* ignore */ }
      this.stemSource.disconnect();
      this.stemSource = null;
      this.stemMode = null;
    }
    const buf = this.stems.get(this.musicMode);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.musicBus);
    src.start();
    this.stemSource = src;
    this.stemMode = this.musicMode;
  }

  private scheduleMusic(): void {
    if (!this.ctx || !this.musicRunning) return;
    const ahead = this.ctx.currentTime + 0.25;
    const stepSec = MODE_STEPS[this.musicMode] / 2; // eighth-note pulse
    let guard = 0;
    while (this.nextStepTime < ahead && guard++ < 8) {
      if (!this.stemMode || this.stemMode !== this.musicMode) this.scheduleStep(this.step, this.nextStepTime);
      this.nextStepTime += stepSec;
      this.step = (this.step + 1) % 32;
    }
  }

  private scheduleStep(step: number, when: number): void {
    const mode = this.musicMode;
    const riff = RIFF[mode];
    const root = riff[Math.floor(step / 2) % riff.length];
    const accent = step % 8 === 0;

    if (mode === 'lobby') {
      if (step % 8 === 0) {
        this.musicTone(root, when, 1.8, 'triangle', 0.11, this.musicBus);
        this.musicTone(root * 1.5, when, 1.8, 'sine', 0.06, this.musicBus);
      }
      return;
    }

    // Power chord (root + fifth) through distorted guitar bus.
    const chordGain = mode === 'boss' ? 0.19 : mode === 'surge' ? 0.14 : 0.13;
    const dur = mode === 'boss' ? 0.34 : 0.12;
    this.musicTone(root, when, dur, 'sawtooth', chordGain, this.distortion);
    this.musicTone(root * 1.498, when, dur, 'sawtooth', chordGain * 0.65, this.distortion);
    if (accent) this.musicTone(root * 2, when, dur * 0.6, 'square', chordGain * 0.35, this.distortion);

    // Drums: kick on 0/4, snare on 2/6, double-time hats in surge.
    if (step % 4 === 0 || (mode === 'boss' && step % 8 === 6)) this.musicKick(when, mode === 'boss' ? 0.3 : 0.22);
    if (step % 8 === 2 || step % 8 === 6) this.musicSnare(when, mode === 'surge' ? 0.16 : 0.2);
    if (mode === 'surge' || step % 2 === 1) this.musicHat(when, mode === 'surge' ? 0.06 : 0.035);
  }

  private musicTone(freq: number, when: number, duration: number, type: OscillatorType, gain: number, dest: AudioNode | null): void {
    if (!this.ctx || !dest) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), when + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    osc.connect(g);
    g.connect(dest);
    osc.start(when);
    osc.stop(when + duration + 0.02);
  }

  private musicKick(when: number, gain: number): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, when);
    osc.frequency.exponentialRampToValueAtTime(35, when + 0.12);
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.16);
    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(when);
    osc.stop(when + 0.18);
  }

  private musicSnare(when: number, gain: number): void {
    this.noise(0.11, gain, 600, 6000, when, this.musicBus);
  }

  private musicHat(when: number, gain: number): void {
    this.noise(0.035, gain, 6500, 14000, when, this.musicBus);
  }

  private now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  private tone(opts: {
    freq: number;
    freqEnd?: number;
    duration: number;
    type?: OscillatorType;
    gain?: number;
    attack?: number;
    release?: number;
    when?: number;
    detune?: number;
  }): void {
    if (!this.ctx || !this.sfxBus) return;
    const t0 = this.now() + (opts.when ?? 0);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = opts.type ?? 'square';
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, opts.freqEnd), t0 + opts.duration);
    }
    if (opts.detune) osc.detune.value = opts.detune;
    const vol = opts.gain ?? 0.2;
    const attack = opts.attack ?? 0.005;
    const release = opts.release ?? Math.max(0.02, opts.duration * 0.4);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    gain.gain.setValueAtTime(vol, t0 + Math.max(attack, opts.duration - release));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + opts.duration + 0.02);
  }

  private noise(duration: number, gain: number, highpass = 400, lowpass = 6000, when = 0, dest?: AudioNode | null): void {
    if (!this.ctx) return;
    const bus = dest ?? this.sfxBus;
    if (!bus) return;
    const t0 = this.now() + when;
    const bufferSize = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = highpass;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpass;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(hp);
    hp.connect(lp);
    lp.connect(g);
    g.connect(bus);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  playShot(kind: 'rifle' | 'shotgun' | 'plasma' | 'rail' | 'cannon', alt = false): void {
    this.ensure();
    const boost = alt ? 1.3 : 1;
    if (kind === 'rifle') {
      this.noise(0.08, 0.35 * boost, 900, 7000);
      this.tone({ freq: 220, freqEnd: 90, duration: 0.08, type: 'sawtooth', gain: 0.18 });
    } else if (kind === 'shotgun') {
      this.noise(0.22, 0.6 * boost, 300, 5000);
      this.tone({ freq: 120, freqEnd: 45, duration: 0.18, type: 'sawtooth', gain: 0.22 });
      this.tone({ freq: 70, freqEnd: 35, duration: 0.22, type: 'triangle', gain: 0.12, when: 0.01 });
    } else if (kind === 'plasma') {
      this.tone({ freq: alt ? 640 : 480, freqEnd: 140, duration: 0.07, type: 'sawtooth', gain: 0.14 });
      this.noise(0.05, 0.16, 1800, 9000);
    } else if (kind === 'rail') {
      this.tone({ freq: alt ? 1400 : 1050, freqEnd: 120, duration: 0.2, type: 'sawtooth', gain: 0.24 });
      this.noise(0.14, 0.36, 1200, 10000);
      this.tone({ freq: 65, freqEnd: 30, duration: 0.22, type: 'triangle', gain: 0.18 });
    } else {
      this.noise(0.35, 0.55 * boost, 120, 2500);
      this.tone({ freq: 90, freqEnd: 30, duration: 0.35, type: 'sawtooth', gain: 0.28 });
      this.tone({ freq: 55, freqEnd: 28, duration: 0.4, type: 'triangle', gain: 0.16, when: 0.02 });
    }
  }

  playExplosion(): void {
    this.ensure();
    this.noise(0.5, 0.7, 60, 2200);
    this.tone({ freq: 80, freqEnd: 25, duration: 0.45, type: 'triangle', gain: 0.35 });
  }

  playHit(): void {
    this.ensure();
    this.noise(0.06, 0.18, 800, 6000);
    this.tone({ freq: 520, freqEnd: 220, duration: 0.05, type: 'square', gain: 0.08 });
  }

  /** Metallic armor/shield crack when a shielded or armored enemy loses its shield. */
  playArmorCrack(): void {
    this.ensure();
    this.noise(0.14, 0.34, 2200, 12000);
    this.tone({ freq: 980, freqEnd: 240, duration: 0.13, type: 'square', gain: 0.14 });
    this.tone({ freq: 1640, freqEnd: 620, duration: 0.09, type: 'triangle', gain: 0.1, when: 0.02 });
  }

  /** Bright crit chime for weakpoint hits. */
  playCrit(): void {
    this.ensure();
    this.tone({ freq: 880, freqEnd: 1320, duration: 0.09, type: 'sine', gain: 0.11 });
    this.tone({ freq: 1320, freqEnd: 1760, duration: 0.09, type: 'sine', gain: 0.08, when: 0.04 });
  }

  playReload(): void {
    this.ensure();
    this.tone({ freq: 310, freqEnd: 180, duration: 0.05, type: 'square', gain: 0.09 });
    this.noise(0.04, 0.08, 2200, 9000, 0.03);
  }

  playReloadDone(): void {
    this.ensure();
    this.tone({ freq: 240, freqEnd: 420, duration: 0.06, type: 'square', gain: 0.1 });
    this.noise(0.04, 0.1, 1600, 8000, 0.05);
  }

  playKill(): void {
    this.ensure();
    this.tone({ freq: 220, freqEnd: 120, duration: 0.08, type: 'square', gain: 0.09 });
    this.tone({ freq: 440, freqEnd: 180, duration: 0.1, type: 'square', gain: 0.07, when: 0.03 });
  }

  playPickup(): void {
    this.ensure();
    this.tone({ freq: 440, freqEnd: 660, duration: 0.08, type: 'sine', gain: 0.12 });
    this.tone({ freq: 660, freqEnd: 990, duration: 0.12, type: 'sine', gain: 0.12, when: 0.07 });
  }

  playHurt(): void {
    this.ensure();
    this.noise(0.12, 0.25, 200, 2500);
    this.tone({ freq: 140, freqEnd: 60, duration: 0.12, type: 'sawtooth', gain: 0.12 });
  }

  playEmpty(): void {
    this.ensure();
    this.tone({ freq: 220, freqEnd: 180, duration: 0.04, type: 'square', gain: 0.06 });
  }

  playJump(): void {
    this.ensure();
    this.tone({ freq: 180, freqEnd: 320, duration: 0.08, type: 'triangle', gain: 0.05 });
  }

  playWave(): void {
    this.ensure();
    this.tone({ freq: 220, freqEnd: 440, duration: 0.12, type: 'sawtooth', gain: 0.08 });
    this.tone({ freq: 330, freqEnd: 660, duration: 0.14, type: 'sawtooth', gain: 0.07, when: 0.08 });
  }

  /** Scream/charge telegraph cue for kamikazes and rushers. */
  playScream(): void {
    this.ensure();
    this.tone({ freq: 300, freqEnd: 920, duration: 0.26, type: 'sawtooth', gain: 0.1 });
    this.noise(0.2, 0.12, 900, 4500);
  }

  playBossHorn(): void {
    this.ensure();
    this.tone({ freq: 73.42, freqEnd: 65.41, duration: 0.75, type: 'sawtooth', gain: 0.24 });
    this.tone({ freq: 110, freqEnd: 98, duration: 0.75, type: 'sawtooth', gain: 0.14, detune: -8 });
    this.tone({ freq: 146.83, freqEnd: 130.81, duration: 0.6, type: 'square', gain: 0.08, when: 0.05 });
  }

  playRevive(): void {
    this.ensure();
    this.tone({ freq: 523.25, freqEnd: 784, duration: 0.14, type: 'sine', gain: 0.16 });
    this.tone({ freq: 784, freqEnd: 1046.5, duration: 0.2, type: 'sine', gain: 0.14, when: 0.11 });
  }

  /** Short radio squelch before a dry-witted operative line. */
  playRadio(): void {
    this.ensure();
    this.noise(0.07, 0.13, 1400, 6000);
    this.tone({ freq: 1180, freqEnd: 920, duration: 0.05, type: 'square', gain: 0.04, when: 0.05 });
  }
}
