import './ui/styles.css';
import { AudioEngine } from './audio/audio';
import type { Dir } from './core/arena';
import { Game, type GameConfig, type GameEvent } from './core/game';
import {
  DIFFICULTIES,
  RIVAL_COLORS,
  RIVAL_NAMES,
  TIERS,
  arcadeConfig,
  demoConfig,
  getArena,
  getSkin,
  stageConfig,
  type StageDef,
} from './core/levels';
import { applyArcadeResult, applyStageResult, arcadeKey, cleanName, SaveStore, type SaveData } from './core/progress';
import { randomSeed } from './core/rng';
import { Input, type InputAction } from './input/input';
import { autoQuality, QUALITY_ORDER, type QualityLevel } from './render/quality';
import { Renderer } from './render/renderer';
import type { SnakeLook } from './render/snakeView';
import { themeFor } from './render/themes';
import { UI, type ResultsModel, type UiHost } from './ui/ui';

type Phase = 'menu' | 'countdown' | 'playing' | 'paused' | 'ending' | 'results';
type Session = { kind: 'stage'; stage: StageDef } | { kind: 'arcade' };

/** Arena shown behind the menus for each tier. */
const DEMO_ARENAS = ['horizon', 'crossroads', 'vortex', 'wormhole', 'prism', 'citadel', 'singularity'];

function lighten(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

class App implements UiHost {
  private readonly store = new SaveStore();
  private readonly audio = new AudioEngine();
  private readonly renderer: Renderer;
  private readonly ui: UI;
  private readonly input: Input;
  private phase: Phase = 'menu';
  private game: Game | null = null;
  private session: Session | null = null;
  private menuTier = -1;
  private countdownLeft = 0;
  private countdownShown = 0;
  private endTimer = 0;
  private demoRestart = 0;
  private last = performance.now();
  private slowFor = 0;
  private hudTitle = '';
  private hudSubtitle = '';
  private fps = 60;

  constructor(stageEl: HTMLElement, uiEl: HTMLElement) {
    const s = this.save;
    s.name = cleanName(s.name);
    const tier = Math.min(s.tier, TIERS.length - 1);
    this.renderer = new Renderer(stageEl, this.resolveQuality(), themeFor(TIERS[tier].id));
    this.ui = new UI(uiEl, this);
    this.input = new Input(stageEl);
    this.input.onAction = (a) => this.onAction(a);

    const unlock = () => {
      this.audio.unlock();
      if (this.phase === 'menu') this.audio.playMusic(Math.max(0, this.menuTier), 0);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.autoPause();
    });
    window.addEventListener('blur', () => this.autoPause());

    this.applySettings();
    this.previewTier(tier);
    this.ui.showTitle();
    requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ UiHost

  get save(): SaveData {
    return this.store.data;
  }

  get persistent(): boolean {
    return this.store.persistent;
  }

  click(): void {
    this.audio.unlock();
    this.audio.click();
  }

  persist(): void {
    this.store.save();
  }

  previewTier(t: number): void {
    this.setAccent(TIERS[t].color);
    if (t === this.menuTier && this.game) return;
    this.menuTier = t;
    if (this.phase === 'menu') {
      this.renderer.setTheme(themeFor(TIERS[t].id));
      this.startDemo();
      this.audio.playMusic(t, 0);
    }
  }

  previewSkin(id: string): void {
    this.renderer.setLook(0, this.skinLook(id));
  }

  setSkin(id: string): void {
    this.save.skin = id;
    this.persist();
    this.previewSkin(id);
  }

  settingsChanged(): void {
    this.applySettings();
  }

  resetProgress(): void {
    this.store.reset();
    this.menuTier = -1;
    this.previewTier(0);
    this.previewSkin(this.save.skin);
  }

  pressDir(d: Dir): void {
    this.input.press(d);
  }

  toggleFullscreen(): void {
    const doc = document as Document & { webkitFullscreenElement?: Element };
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
      else void document.documentElement.requestFullscreen?.().catch(() => undefined);
    } catch {
      /* fullscreen not allowed here */
    }
  }

  playStage(stage: StageDef): void {
    this.session = { kind: 'stage', stage };
    const d = DIFFICULTIES[this.save.difficulty];
    const cfg = stageConfig(stage, this.save.difficulty, randomSeed());
    const tier = TIERS[stage.tier];
    this.begin(cfg, stage.tier, stage.name, `${tier.name} League · ${stage.index === 4 ? 'Qualifier' : `Stage ${stage.index + 1}`} · ${d.name}`);
  }

  playArcade(): void {
    this.session = { kind: 'arcade' };
    const s = this.save;
    const cfg = arcadeConfig({ arena: s.arcadeArena, difficulty: s.difficulty, rivals: s.arcadeRivals }, randomSeed());
    const tier = Math.min(s.tier, TIERS.length - 1);
    const d = DIFFICULTIES[s.difficulty];
    this.begin(cfg, tier, getArena(s.arcadeArena).name, `Arcade · ${d.name} ×${d.points}${s.arcadeRivals ? ` · ${s.arcadeRivals} rival${s.arcadeRivals > 1 ? 's' : ''}` : ''}`);
  }

  pause(): void {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    this.phase = 'paused';
    this.input.gameplay = false;
    this.audio.setIntensity(0);
    this.ui.showPause(this.hudTitle);
  }

  resume(): void {
    if (this.phase !== 'paused' || !this.game) return;
    this.showHud(false);
    this.phase = 'countdown';
    this.countdownLeft = 2;
    this.countdownShown = 0;
    this.input.gameplay = true;
    this.audio.setIntensity(1);
  }

  restart(): void {
    if (!this.session) return;
    if (this.session.kind === 'stage') this.playStage(this.session.stage);
    else this.playArcade();
  }

  quit(): void {
    const sess = this.session;
    this.session = null;
    this.phase = 'menu';
    this.input.gameplay = false;
    this.menuTier = -1;
    let t = Math.min(this.save.tier, TIERS.length - 1);
    if (sess?.kind === 'stage') {
      // After winning a qualifier, land on the tier that just opened.
      const st = sess.stage;
      const promoted = st.index === 4 && this.save.tier > st.tier && st.tier + 1 < TIERS.length;
      t = promoted ? st.tier + 1 : st.tier;
    }
    this.previewTier(t);
    if (sess?.kind === 'stage') this.ui.showLeague(t);
    else if (sess?.kind === 'arcade') this.ui.showArcade();
    else this.ui.showTitle();
  }

  // ------------------------------------------------------------ internals

  private resolveQuality(): QualityLevel {
    const q = this.save.settings.quality;
    return q === 'auto' ? autoQuality() : q;
  }

  private setAccent(color: string): void {
    const root = document.documentElement.style;
    root.setProperty('--accent', color);
    root.setProperty('--accent-2', lighten(color, 0.45));
  }

  private skinLook(id: string): SnakeLook {
    const k = getSkin(id);
    return { colors: k.colors, metal: k.metal, rough: k.rough, glow: k.glow, iridescence: k.iridescence };
  }

  private looksFor(game: Game): SnakeLook[] {
    return game.snakes.map((s, i) =>
      s.isPlayer ? this.skinLook(this.save.skin) : { colors: RIVAL_COLORS[(i - 1) % 3], metal: 0.35, rough: 0.3, glow: 0.45, iridescence: 0.2 },
    );
  }

  private applySettings(): void {
    const st = this.save.settings;
    this.save.name = cleanName(this.save.name);
    this.renderer.setQuality(this.resolveQuality());
    this.renderer.setCameraMode(st.camera);
    this.renderer.shakeEnabled = st.shake;
    this.audio.setVolumes(st.music, st.sfx);
    this.persist();
  }

  private startDemo(): void {
    const t = Math.max(0, this.menuTier);
    this.game = new Game(demoConfig(DEMO_ARENAS[t], randomSeed()));
    this.renderer.attach(this.game, this.looksFor(this.game), { intro: false, orbit: true });
    this.demoRestart = 0;
  }

  private showHud(banner: boolean): void {
    if (!this.game) return;
    const st = this.save.settings;
    const touch = st.dpad === 'on' || (st.dpad === 'auto' && (navigator.maxTouchPoints ?? 0) > 0 && matchMedia('(pointer: coarse)').matches);
    this.ui.showHud(this.game, this.hudTitle, this.hudSubtitle, touch, st.showFps, banner);
  }

  private begin(cfg: GameConfig, tier: number, title: string, subtitle: string): void {
    this.audio.unlock();
    this.game = new Game(cfg);
    this.renderer.setTheme(themeFor(TIERS[tier].id));
    this.setAccent(TIERS[tier].color);
    this.renderer.attach(this.game, this.looksFor(this.game), { intro: true, orbit: false });
    this.hudTitle = title;
    this.hudSubtitle = subtitle;
    this.showHud(true);
    this.input.gameplay = true;
    this.phase = 'countdown';
    this.countdownLeft = 3;
    this.countdownShown = 0;
    this.audio.playMusic(tier, 1);
  }

  private autoPause(): void {
    if (this.phase === 'playing' || this.phase === 'countdown') this.pause();
  }

  private onAction(a: InputAction): void {
    switch (a.type) {
      case 'dir':
        if (this.game && (this.phase === 'playing' || this.phase === 'countdown')) {
          this.game.queueTurn(a.dir);
          this.audio.turn();
        }
        break;
      case 'pause':
        if (this.phase === 'paused') this.resume();
        else this.pause();
        break;
      case 'back':
        if (this.phase === 'playing' || this.phase === 'countdown') this.pause();
        else if (this.phase === 'paused') this.resume();
        else this.ui.back();
        break;
      case 'confirm': {
        const el = (document.activeElement as HTMLElement | null) ?? document.querySelector<HTMLElement>('[data-autofocus]');
        if (el && el.tagName === 'BUTTON') el.click();
        break;
      }
      case 'nav':
        this.moveFocus(a.dir === 0 || a.dir === 3 ? -1 : 1);
        break;
      case 'mute':
        this.audio.setMuted(!this.audio.isMuted);
        this.ui.toast(this.audio.isMuted ? 'Sound off' : 'Sound on');
        break;
      case 'restart':
        if (this.phase === 'results' || this.phase === 'paused') this.restart();
        break;
    }
  }

  private moveFocus(step: number): void {
    const items = Array.from(document.querySelectorAll<HTMLElement>('#ui button:not([disabled]), #ui input'));
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = items[(i + step + items.length) % items.length] ?? items[0];
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  }

  private onGameEvents(events: GameEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'eat':
          if (e.snake === 0) {
            this.audio.eat(e.streak);
            const p = this.renderer.project(e.cell, 1.1);
            if (p) this.ui.popup(p.x, p.y, `+${e.points}`, e.streak >= 3 ? 'var(--star)' : '#fff');
            if (e.streak >= 3) this.ui.toast(`Combo ×${e.streak}`, e.streak >= 5 ? 'gold' : '');
            this.audio.setIntensity(e.streak >= 3 ? 2 : 1);
          } else this.audio.rivalEat();
          break;
        case 'bonus':
          if (e.snake === 0) {
            this.audio.bonus();
            const p = this.renderer.project(e.cell, 1.3);
            if (p) this.ui.popup(p.x, p.y, `+${e.points}`, 'var(--star)');
            this.ui.toast('Bonus gem', 'gold');
          }
          break;
        case 'bonusSpawn':
          this.audio.bonusSpawn();
          break;
        case 'die':
          if (e.snake === 0) this.audio.die();
          else {
            this.audio.rivalDie();
            this.ui.toast(`${RIVAL_NAMES[(e.snake - 1) % 3]} crashed`);
          }
          break;
        case 'teleport':
          if (e.snake === 0) this.audio.teleport();
          break;
        case 'hazardWarn':
          this.audio.hazardWarn();
          break;
        case 'hazardSolid':
          this.audio.hazardImpact();
          break;
        case 'comboBreak':
          if (e.snake === 0) {
            this.audio.comboBreak();
            this.audio.setIntensity(1);
          }
          break;
        default:
          break;
      }
    }
  }

  private finishGame(): void {
    const g = this.game!;
    const r = g.result!;
    const s = this.save;
    const sess = this.session!;
    this.phase = 'results';
    this.input.gameplay = false;
    this.audio.setIntensity(0);
    let model: ResultsModel;
    if (sess.kind === 'stage') {
      const stage = sess.stage;
      const out = applyStageResult(s, stage, s.difficulty, r);
      this.persist();
      const tier = TIERS[stage.tier];
      let title: string;
      let note = '';
      if (out.promoted) {
        title = stage.tier + 1 < TIERS.length ? `Promoted to ${TIERS[stage.tier + 1].name}` : 'Grand Champion';
        note = stage.tier + 1 < TIERS.length ? `The ${TIERS[stage.tier + 1].name} League is open.` : 'You have conquered every tier of the league.';
      } else if (r.success) {
        title = stage.index === 4 ? 'Qualifier won' : 'Stage clear';
        if (out.qualifierUnlocked) note = `The ${tier.name} Qualifier is now open.`;
        else if (r.stars < 3) {
          const nextT = stage.stars[r.stars];
          if (nextT) note = `Score ${nextT.toLocaleString('en-US')} for the next star.`;
        }
      } else {
        const rival = r.rivalFood.indexOf(Math.max(...r.rivalFood));
        title =
          r.reason === 'rivalWon' ? 'Out-raced' : r.reason === 'outOfTime' || r.reason === 'timeUp' ? 'Time up' : 'Crashed';
        if (r.reason === 'rivalWon' && rival >= 0) note = `${RIVAL_NAMES[rival]} reached ${stage.target} first.`;
        else if (stage.kind === 'score') note = `You need ${stage.stars[0].toLocaleString('en-US')} points to clear this stage.`;
        else if (r.deathCause === 'hazard') note = 'Watch for the glowing squares: debris lands there.';
        else if (r.deathCause === 'headon') note = 'Head-on collisions take out both snakes.';
      }
      const rows: Array<[string, string]> = [
        ['Food points', r.foodPoints.toLocaleString('en-US')],
        ['Bonus gems', r.bonusPoints.toLocaleString('en-US')],
      ];
      if (r.timeBonus) rows.push(['Time bonus', r.timeBonus.toLocaleString('en-US')]);
      if (r.clearBonus) rows.push(['Survival bonus', r.clearBonus.toLocaleString('en-US')]);
      rows.push(['Best combo', `×${Math.min(5, Math.max(1, r.bestStreak))}`]);
      rows.push(['Length', String(r.length)]);
      if (stage.kind === 'race') rows.push(['Placement', `${r.rank} of ${r.rivalFood.length + 1}`]);
      if (out.lp) rows.push([`League points (×${DIFFICULTIES[s.difficulty].points})`, out.lp.toLocaleString('en-US')]);
      if (out.newBest && r.success) rows.push(['Personal best', 'New record']);
      model = {
        title,
        tone: out.promoted ? 'promo' : r.success ? 'win' : 'lose',
        subtitle: `${tier.name} League · ${stage.name} · ${DIFFICULTIES[s.difficulty].name}`,
        stars: r.stars,
        score: r.score,
        rows,
        unlock: out.skinUnlocked ? getSkin(out.skinUnlocked) : null,
        note,
        next: !!out.next && r.success,
        arcadeTable: null,
      };
      this.ui.nextStage = out.next;
      if (out.promoted) {
        this.audio.promote();
        this.renderer.celebrate(TIERS[Math.min(stage.tier + 1, TIERS.length - 1)].color);
      } else if (r.success) this.audio.win();
      else this.audio.lose();
      for (let i = 0; i < r.stars; i++) window.setTimeout(() => this.audio.star(i), 350 + i * 250);
    } else {
      const key = arcadeKey(s.arcadeArena, s.difficulty, s.arcadeRivals);
      const out = applyArcadeResult(s, key, r);
      this.persist();
      const d = DIFFICULTIES[s.difficulty];
      model = {
        title: out.best ? 'New high score' : 'Game over',
        tone: out.best ? 'promo' : 'lose',
        subtitle: `Arcade · ${getArena(s.arcadeArena).name} · ${d.name}`,
        stars: null,
        score: r.score,
        rows: [
          ['Food eaten', String(r.food)],
          ['Length', String(r.length)],
          ['Best combo', `×${Math.min(5, Math.max(1, r.bestStreak))}`],
          ['Survived', `${Math.floor(r.time)} s`],
          ['Difficulty multiplier', `×${d.points}`],
        ],
        unlock: out.skinsUnlocked.length ? getSkin(out.skinsUnlocked[0]) : null,
        note: out.rank > 0 ? `Placed #${out.rank} on this table.` : '',
        next: false,
        arcadeTable: { key, rank: out.rank },
      };
      this.ui.nextStage = null;
      if (out.best) {
        this.audio.win();
        this.renderer.celebrate(TIERS[Math.min(s.tier, TIERS.length - 1)].color);
      } else this.audio.lose();
    }
    this.ui.showResults(model);
  }

  private loopErrors = 0;

  private readonly loop = (now: number): void => {
    try {
      this.step(now);
    } catch (err) {
      // Keep the game alive; report the first few problems only.
      if (this.loopErrors++ < 3) console.error(err);
    }
    requestAnimationFrame(this.loop);
  };

  private step(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (dt > 0) this.fps = this.fps * 0.92 + (1 / dt) * 0.08;
    this.input.pollGamepads();
    const g = this.game;

    if (g) {
      switch (this.phase) {
        case 'menu':
          g.update(dt);
          this.renderer.handleEvents(g.drainEvents());
          if (g.over) {
            this.demoRestart += dt;
            if (this.demoRestart > 1.8) this.startDemo();
          }
          break;
        case 'countdown': {
          this.countdownLeft -= dt;
          const n = Math.ceil(this.countdownLeft);
          if (n !== this.countdownShown && n > 0) {
            this.countdownShown = n;
            this.ui.countdown(n);
            this.audio.countdown(n);
          }
          if (this.countdownLeft <= 0) {
            this.ui.countdown(0);
            this.audio.countdown(0);
            this.phase = 'playing';
          }
          this.ui.updateHud(g, this.fps);
          break;
        }
        case 'playing': {
          g.update(dt);
          const events = g.drainEvents();
          this.renderer.handleEvents(events);
          this.onGameEvents(events);
          this.ui.updateHud(g, this.fps);
          if (g.over) {
            this.phase = 'ending';
            this.endTimer = g.result?.deathCause ? 1.5 : 0.9;
            this.input.gameplay = false;
          }
          break;
        }
        case 'ending':
          this.endTimer -= dt;
          if (this.endTimer <= 0) this.finishGame();
          break;
        default:
          break;
      }
    }

    this.renderer.frame(dt);
    this.adaptQuality(dt);
  }

  /** In Auto mode, step graphics down if frames stay slow for a few seconds. */
  private adaptQuality(dt: number): void {
    if (this.save.settings.quality !== 'auto' || document.hidden) return;
    if (this.renderer.frameMs > 34) this.slowFor += dt;
    else this.slowFor = Math.max(0, this.slowFor - dt * 0.5);
    if (this.slowFor > 3) {
      this.slowFor = 0;
      const i = QUALITY_ORDER.indexOf(this.renderer.quality);
      if (i > 0) this.renderer.setQuality(QUALITY_ORDER[i - 1]);
    }
  }
}

function boot(): void {
  const stage = document.getElementById('stage')!;
  const ui = document.getElementById('ui')!;
  const bootEl = document.getElementById('boot');
  try {
    const app = new App(stage, ui);
    // Test hook for automated browser checks (only with ?debug in the URL).
    if (new URLSearchParams(location.search).has('debug')) (window as unknown as { __serpent: App }).__serpent = app;
    requestAnimationFrame(() => requestAnimationFrame(() => bootEl?.classList.add('hide')));
    window.setTimeout(() => bootEl?.remove(), 1200);
  } catch (err) {
    console.error(err);
    if (bootEl) {
      bootEl.querySelector('.boot-sub')!.textContent =
        'This browser could not start 3D graphics (WebGL 2). Try a current version of Chrome, Edge, Firefox or Safari.';
    }
  }
}

boot();
