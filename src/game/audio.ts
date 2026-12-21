export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  ensure(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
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
    if (!this.ctx || !this.master) return;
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
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + opts.duration + 0.02);
  }

  private noise(duration: number, gain: number, highpass = 400, lowpass = 6000, when = 0): void {
    if (!this.ctx || !this.master) return;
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
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  playShot(kind: 'rifle' | 'shotgun' | 'cannon'): void {
    this.ensure();
    if (kind === 'rifle') {
      this.noise(0.08, 0.35, 900, 7000);
      this.tone({ freq: 220, freqEnd: 90, duration: 0.08, type: 'sawtooth', gain: 0.18 });
    } else if (kind === 'shotgun') {
      this.noise(0.22, 0.6, 300, 5000);
      this.tone({ freq: 120, freqEnd: 45, duration: 0.18, type: 'sawtooth', gain: 0.22 });
      this.tone({ freq: 70, freqEnd: 35, duration: 0.22, type: 'triangle', gain: 0.12, when: 0.01 });
    } else {
      this.noise(0.35, 0.55, 120, 2500);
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
}
