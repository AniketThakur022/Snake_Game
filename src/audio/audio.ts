/**
 * Procedural sound: every effect and the music are synthesised with Web Audio,
 * so the game ships without audio files.
 */

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Root note (MIDI) and tempo per tier: each league has its own key and pace. */
const TIER_MUSIC = [
  { root: 45, bpm: 112 },
  { root: 50, bpm: 116 },
  { root: 52, bpm: 120 },
  { root: 54, bpm: 122 },
  { root: 47, bpm: 124 },
  { root: 48, bpm: 128 },
  { root: 43, bpm: 132 },
];

// Minor-key progression i - VI - III - VII.
const PROGRESSION = [
  [0, 3, 7],
  [8, 12, 15],
  [3, 7, 10],
  [10, 14, 17],
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private delay: DelayNode | null = null;
  private musicTimer: number | null = null;
  private nextStep = 0;
  private step = 0;
  private tier = 0;
  /** 0 = menu, 1 = playing, 2 = hot streak. */
  private intensity = 0;
  private musicVol = 0.5;
  private sfxVol = 0.8;
  private muted = false;
  private wantMusic = false;

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        this.ctx = ctx;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        this.master = ctx.createGain();
        this.master.connect(comp);
        comp.connect(ctx.destination);
        this.sfxBus = ctx.createGain();
        this.musicBus = ctx.createGain();
        this.sfxBus.connect(this.master);
        this.musicBus.connect(this.master);
        // Echo send for the arpeggio.
        this.delay = ctx.createDelay(1);
        this.delay.delayTime.value = 0.27;
        const fb = ctx.createGain();
        fb.gain.value = 0.32;
        const wet = ctx.createGain();
        wet.gain.value = 0.35;
        this.delay.connect(fb);
        fb.connect(this.delay);
        this.delay.connect(wet);
        wet.connect(this.musicBus);
        const len = ctx.sampleRate;
        this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        this.applyVolumes();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      if (this.wantMusic && this.musicTimer === null) this.startScheduler();
    } catch {
      this.ctx = null;
    }
  }

  setVolumes(music: number, sfx: number): void {
    this.musicVol = music;
    this.sfxVol = sfx;
    this.applyVolumes();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyVolumes();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.master || !this.sfxBus || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.sfxVol, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.musicVol * 0.55, t, 0.05);
  }

  // ------------------------------------------------------------ synth helpers

  private tone(
    freq: number,
    dur: number,
    opts: { type?: OscillatorType; vol?: number; attack?: number; slide?: number; when?: number; bus?: 'sfx' | 'music'; filter?: number; send?: boolean } = {},
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + (opts.when ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), t0 + dur);
    const vol = opts.vol ?? 0.25;
    const attack = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node: AudioNode = osc;
    if (opts.filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.filter;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(opts.bus === 'music' ? this.musicBus! : this.sfxBus!);
    if (opts.send && this.delay) g.connect(this.delay);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, opts: { vol?: number; freq?: number; type?: BiquadFilterType; sweep?: number; when?: number; bus?: 'sfx' | 'music'; q?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noiseBuf) return;
    const t0 = ctx.currentTime + (opts.when ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'lowpass';
    f.frequency.setValueAtTime(opts.freq ?? 2000, t0);
    f.Q.value = opts.q ?? 0.8;
    if (opts.sweep) f.frequency.exponentialRampToValueAtTime(opts.sweep, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(opts.vol ?? 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(opts.bus === 'music' ? this.musicBus! : this.sfxBus!);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.05);
  }

  // ------------------------------------------------------------ effects

  eat(streak: number): void {
    const base = 660 * Math.pow(2, (Math.min(streak, 5) - 1) * 2 / 12);
    this.tone(base, 0.09, { type: 'triangle', vol: 0.3 });
    this.tone(base * 1.5, 0.14, { type: 'sine', vol: 0.22, when: 0.045 });
    if (streak >= 3) this.tone(base * 2, 0.18, { type: 'sine', vol: 0.12, when: 0.09 });
  }

  rivalEat(): void {
    this.tone(420, 0.06, { type: 'triangle', vol: 0.07 });
  }

  bonus(): void {
    [0, 4, 7, 12, 16].forEach((s, i) => this.tone(midi(76 + s), 0.16, { type: 'square', vol: 0.09, when: i * 0.045, filter: 3800 }));
    this.noise(0.35, { vol: 0.08, freq: 6000, type: 'highpass' });
  }

  bonusSpawn(): void {
    this.tone(midi(88), 0.12, { type: 'sine', vol: 0.12 });
    this.tone(midi(95), 0.16, { type: 'sine', vol: 0.1, when: 0.07 });
  }

  turn(): void {
    this.tone(1400, 0.025, { type: 'sine', vol: 0.025 });
  }

  die(): void {
    this.noise(0.7, { vol: 0.45, freq: 2400, sweep: 120 });
    this.tone(320, 0.7, { type: 'sawtooth', vol: 0.18, slide: 45, filter: 1200 });
    this.tone(90, 0.5, { type: 'sine', vol: 0.4, slide: 30 });
  }

  rivalDie(): void {
    this.noise(0.35, { vol: 0.16, freq: 1600, sweep: 200 });
    this.tone(180, 0.3, { type: 'sine', vol: 0.15, slide: 50 });
  }

  teleport(): void {
    this.tone(280, 0.22, { type: 'sine', vol: 0.18, slide: 1400 });
    this.tone(560, 0.22, { type: 'triangle', vol: 0.06, slide: 2200, when: 0.03 });
  }

  hazardWarn(): void {
    this.tone(1800, 0.5, { type: 'sine', vol: 0.05, slide: 500 });
  }

  hazardImpact(): void {
    this.tone(110, 0.35, { type: 'sine', vol: 0.35, slide: 35 });
    this.noise(0.25, { vol: 0.18, freq: 900, sweep: 150 });
  }

  comboBreak(): void {
    this.tone(300, 0.12, { type: 'triangle', vol: 0.06, slide: 220 });
  }

  countdown(n: number): void {
    if (n > 0) this.tone(880, 0.14, { type: 'square', vol: 0.09, filter: 2600 });
    else {
      this.tone(1320, 0.35, { type: 'square', vol: 0.1, filter: 3200 });
      this.tone(660, 0.35, { type: 'triangle', vol: 0.12 });
    }
  }

  star(i: number): void {
    this.tone(midi(84 + i * 4), 0.35, { type: 'sine', vol: 0.2 });
    this.tone(midi(96 + i * 4), 0.25, { type: 'triangle', vol: 0.06, when: 0.02 });
  }

  win(): void {
    [0, 4, 7, 12].forEach((s, i) => this.tone(midi(72 + s), 0.5, { type: 'triangle', vol: 0.16, when: i * 0.09 }));
    [0, 4, 7].forEach((s) => this.tone(midi(60 + s), 0.9, { type: 'sawtooth', vol: 0.05, when: 0.36, filter: 1800 }));
  }

  lose(): void {
    [7, 3, 0].forEach((s, i) => this.tone(midi(62 + s), 0.4, { type: 'triangle', vol: 0.14, when: i * 0.16 }));
  }

  promote(): void {
    const seq = [0, 4, 7, 12, 7, 12, 16, 19];
    seq.forEach((s, i) => this.tone(midi(67 + s), 0.32, { type: 'square', vol: 0.07, when: i * 0.1, filter: 3400 }));
    [0, 4, 7, 12].forEach((s) => this.tone(midi(55 + s), 1.6, { type: 'sawtooth', vol: 0.05, when: 0.8, filter: 2000 }));
    this.noise(1.2, { vol: 0.06, freq: 7000, type: 'highpass', when: 0.8 });
  }

  click(): void {
    this.tone(1100, 0.04, { type: 'triangle', vol: 0.08 });
  }

  hover(): void {
    this.tone(1800, 0.02, { type: 'sine', vol: 0.025 });
  }

  // ------------------------------------------------------------ music

  playMusic(tier: number, intensity: number): void {
    this.tier = Math.max(0, Math.min(TIER_MUSIC.length - 1, tier));
    this.intensity = intensity;
    this.wantMusic = true;
    if (this.ready && this.musicTimer === null) this.startScheduler();
  }

  setIntensity(level: number): void {
    this.intensity = level;
  }

  stopMusic(): void {
    this.wantMusic = false;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private startScheduler(): void {
    if (!this.ctx) return;
    this.nextStep = this.ctx.currentTime + 0.1;
    this.step = 0;
    this.musicTimer = window.setInterval(() => this.schedule(), 25);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const { root, bpm } = TIER_MUSIC[this.tier];
    const stepDur = 60 / bpm / 4;
    while (this.nextStep < ctx.currentTime + 0.15) {
      this.playStep(this.step, this.nextStep - ctx.currentTime, root, stepDur);
      this.nextStep += stepDur;
      this.step = (this.step + 1) % 64;
    }
  }

  private playStep(step: number, when: number, root: number, stepDur: number): void {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = PROGRESSION[bar % 4];
    const lvl = this.intensity;
    const bus = 'music' as const;
    if (s === 0) {
      for (const n of chord) this.tone(midi(root + 12 + n), stepDur * 15, { type: 'sawtooth', vol: 0.028, attack: 0.25, when, bus, filter: 900 + lvl * 500 });
    }
    if (lvl >= 1 && s % 4 === 0) {
      this.tone(150, 0.22, { type: 'sine', vol: 0.5, slide: 40, when, bus });
    } else if (lvl === 0 && (s === 0 || s === 8)) {
      this.tone(120, 0.25, { type: 'sine', vol: 0.22, slide: 40, when, bus });
    }
    if (lvl >= 1 && s % 4 === 2) this.noise(0.05, { vol: 0.06, freq: 8000, type: 'highpass', when, bus });
    if (lvl >= 2 && s % 2 === 1) this.noise(0.03, { vol: 0.035, freq: 10000, type: 'highpass', when, bus });
    if ([0, 3, 6, 8, 11, 14].includes(s) && lvl >= 1) {
      const oct = s === 14 ? 12 : 0;
      this.tone(midi(root - 12 + chord[0] + oct), stepDur * 1.6, { type: 'sawtooth', vol: 0.1, when, bus, filter: 520 });
    }
    const arpEvery = lvl >= 1 ? 1 : 2;
    if (s % arpEvery === 0) {
      const n = chord[Math.floor(s / arpEvery) % 3] + (Math.floor(s / 6) % 2 ? 12 : 0);
      this.tone(midi(root + 24 + n), stepDur * 0.9, { type: lvl >= 2 ? 'square' : 'triangle', vol: lvl >= 1 ? 0.045 : 0.035, when, bus, filter: 3000, send: true });
    }
  }
}
