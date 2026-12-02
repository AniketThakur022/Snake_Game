import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFShadowMap,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Game, GameEvent } from '../core/game';
import type { CameraMode } from '../core/progress';
import { ArenaView } from './arenaView';
import { CameraRig } from './camera';
import { Floor } from './floor';
import { ItemsView } from './items';
import { Particles } from './particles';
import { Post } from './post';
import { qualityPreset, type QualityLevel, type QualityPreset } from './quality';
import { Sky } from './sky';
import { SnakeView, type SnakeLook } from './snakeView';
import type { Theme } from './themes';

export interface AttachOptions {
  intro: boolean;
  orbit: boolean;
}

/** Owns the WebGL context and draws whatever game it is attached to. */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly rig = new CameraRig();
  private readonly webgl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly hemi = new HemisphereLight(0xffffff, 0x222222, 0.5);
  private readonly key = new DirectionalLight(0xffffff, 2.2);
  private readonly rim = new DirectionalLight(0xffffff, 0.9);
  private readonly envMap: Texture;
  private readonly particles = new Particles(5000);
  private post: Post | null = null;
  private preset: QualityPreset;
  private theme: Theme;
  private sky: Sky | null = null;
  private floor: Floor | null = null;
  private arenaView: ArenaView | null = null;
  private items: ItemsView | null = null;
  private snakes: SnakeView[] = [];
  private looks: SnakeLook[] = [];
  private game: Game | null = null;
  private time = 0;
  private width = 1;
  private height = 1;
  private readonly tmp = new Vector3();
  private readonly tmpColor = new Color();
  private trailAcc = 0;
  private portalAcc = 0;
  shakeEnabled = true;
  /** Rolling average frame time in ms (for adaptive quality). */
  frameMs = 16;

  constructor(
    private readonly container: HTMLElement,
    quality: QualityLevel,
    theme: Theme,
  ) {
    this.webgl = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    this.webgl.toneMapping = ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.05;
    this.webgl.outputColorSpace = SRGBColorSpace;
    this.webgl.shadowMap.type = PCFShadowMap;
    this.canvas = this.webgl.domElement;
    this.canvas.className = 'stage-canvas';
    container.appendChild(this.canvas);

    const pmrem = new PMREMGenerator(this.webgl);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envMap;

    this.key.position.set(-9, 20, 11);
    this.key.castShadow = true;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.025;
    this.rim.position.set(4, 7, -16);
    this.scene.add(this.hemi, this.key, this.key.target, this.rim, this.particles.points);

    this.theme = theme;
    this.preset = qualityPreset(quality, window.devicePixelRatio);
    this.applyPreset();
    this.setTheme(theme);

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.resize();
  }

  get quality(): QualityLevel {
    return this.preset.level;
  }

  setQuality(level: QualityLevel): void {
    if (level === this.preset.level) return;
    this.preset = qualityPreset(level, window.devicePixelRatio);
    this.applyPreset();
    if (this.game) this.attach(this.game, this.looks, { intro: false, orbit: this.rig.orbit });
    this.resize();
  }

  private applyPreset(): void {
    const p = this.preset;
    this.webgl.setPixelRatio(p.pixelRatio);
    this.webgl.shadowMap.enabled = p.shadows;
    this.key.castShadow = p.shadows;
    this.key.shadow.mapSize.set(p.shadowSize, p.shadowSize);
    this.key.shadow.map?.dispose();
    this.key.shadow.map = null;
    this.particles.density = p.particles;
    this.post?.dispose();
    this.post = p.post ? new Post(this.webgl, this.scene, this.rig.camera, p.msaa, p.bloom) : null;
    this.post?.setBloom(this.theme?.bloom ?? 1);
  }

  setTheme(t: Theme): void {
    this.theme = t;
    this.scene.fog = new FogExp2(t.fog, t.fogDensity);
    this.scene.background = new Color(t.skyBottom);
    this.scene.environmentIntensity = t.envIntensity;
    this.hemi.color.set(t.hemiSky);
    this.hemi.groundColor.set(t.hemiGround);
    this.hemi.intensity = t.hemiIntensity;
    this.key.color.set(t.key);
    this.key.intensity = t.keyIntensity;
    this.rim.color.set(t.accent);
    this.post?.setBloom(t.bloom);
    this.sky?.setTheme(t);
    this.floor?.setTheme(t);
    this.arenaView?.setTheme(t);
    this.items?.setTheme(t);
  }

  setCameraMode(mode: CameraMode): void {
    this.rig.setMode(mode);
  }

  /** Builds the scene for a game (arena, snakes, items). */
  attach(game: Game, looks: SnakeLook[], opts: AttachOptions): void {
    this.detach();
    this.game = game;
    this.looks = looks;
    const A = game.arena;
    const p = this.preset;

    this.sky = new Sky(A.width, A.height, Math.round(260 * p.particles));
    this.scene.add(this.sky.group);
    const refl = p.reflections ? new Vector2(this.width * p.pixelRatio * p.reflectionScale, this.height * p.pixelRatio * p.reflectionScale) : null;
    this.floor = new Floor(A.width, A.height, A.wrap, refl);
    this.scene.add(...this.floor.objects);
    this.arenaView = new ArenaView(A, p.shadows);
    this.scene.add(this.arenaView.group);
    this.items = new ItemsView(game, p.pointLights ? 3 : 0, p.shadows);
    this.scene.add(this.items.group);
    this.snakes = game.snakes.map((_, i) => {
      const v = new SnakeView(looks[i] ?? looks[0], p.spacing, p.sphere, p.pointLights && i < 4, p.shadows);
      v.spawn(this.time);
      this.scene.add(v.group);
      return v;
    });

    const span = Math.max(A.width, A.height) / 2 + 3;
    const cam = this.key.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 1;
    cam.far = 60;
    cam.updateProjectionMatrix();

    this.rig.orbit = opts.orbit;
    this.rig.setArena(A.width, A.height);
    if (opts.intro) this.rig.intro();
    this.particles.clear();
    this.setTheme(this.theme);
    this.resize();
  }

  detach(): void {
    for (const v of this.snakes) {
      this.scene.remove(v.group);
      v.dispose();
    }
    this.snakes = [];
    if (this.items) {
      this.scene.remove(this.items.group);
      this.items.dispose();
      this.items = null;
    }
    if (this.arenaView) {
      this.scene.remove(this.arenaView.group);
      this.arenaView.dispose();
      this.arenaView = null;
    }
    if (this.floor) {
      this.scene.remove(...this.floor.objects);
      this.floor.dispose();
      this.floor = null;
    }
    if (this.sky) {
      this.scene.remove(this.sky.group);
      this.sky.dispose();
      this.sky = null;
    }
    this.game = null;
  }

  setLook(index: number, look: SnakeLook): void {
    this.looks[index] = look;
    this.snakes[index]?.setLook(look);
  }

  private cellWorld(c: number, y = 0.45): Vector3 {
    const A = this.game!.arena;
    return this.tmp.set(A.cx(c) - A.width / 2 + 0.5, y, A.cy(c) - A.height / 2 + 0.5);
  }

  /** Screen position (CSS pixels) of a grid cell, for floating labels. */
  project(cell: number, lift = 1): { x: number; y: number } | null {
    if (!this.game) return null;
    const v = this.cellWorld(cell, lift).project(this.rig.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  private shake(amount: number): void {
    if (this.shakeEnabled) this.rig.shake(amount);
  }

  /** Turns simulation events into particles, shockwaves, flashes and shakes. */
  handleEvents(events: GameEvent[]): void {
    const g = this.game;
    if (!g || !this.floor || !this.items) return;
    const t = this.theme;
    for (const e of events) {
      switch (e.type) {
        case 'eat': {
          const p = this.cellWorld(e.cell, 0.5);
          this.items.eat(e.cell, this.time, g.interval * 0.9);
          const c = this.tmpColor.set(t.food);
          this.particles.burst(p.x, p.y, p.z, c, { count: 26 + e.streak * 6, speed: 4.5, size: 0.22, life: 0.8, gravity: 5, lift: 2, spread: 0.9 });
          this.floor.pulse(p.x, p.z, 0.8 + e.streak * 0.12, this.time);
          if (e.snake === 0) this.shake(0.08 + e.streak * 0.02);
          break;
        }
        case 'bonus': {
          const p = this.cellWorld(e.cell, 0.6);
          const c = this.tmpColor.set(t.bonus);
          this.particles.burst(p.x, p.y, p.z, c, { count: 80, speed: 7, size: 0.3, life: 1.2, gravity: 6, lift: 4, spread: 1 });
          this.floor.pulse(p.x, p.z, 1.6, this.time);
          if (e.snake === 0) this.shake(0.25);
          break;
        }
        case 'bonusSpawn': {
          const p = this.cellWorld(e.cell, 0.4);
          this.particles.burst(p.x, p.y, p.z, this.tmpColor.set(t.bonus), { count: 30, speed: 3, size: 0.2, life: 0.9, lift: 3, spread: 0.3 });
          this.floor.pulse(p.x, p.z, 0.7, this.time);
          break;
        }
        case 'bonusExpire': {
          const p = this.cellWorld(e.cell, 0.5);
          this.particles.burst(p.x, p.y, p.z, this.tmpColor.set('#888899'), { count: 24, speed: 2, size: 0.18, life: 0.7, lift: 1 });
          break;
        }
        case 'foodSpawn': {
          const p = this.cellWorld(e.cell, 0.3);
          this.particles.burst(p.x, p.y, p.z, this.tmpColor.set(t.food), { count: 10, speed: 2, size: 0.16, life: 0.6, lift: 2.5, spread: 0.2 });
          break;
        }
        case 'die': {
          const look = this.looks[e.snake] ?? this.looks[0];
          const head = new Color(look.colors[0]);
          const mid = new Color(look.colors[1]);
          const tail = new Color(look.colors[2]);
          e.body.forEach((cell, i) => {
            const k = e.body.length > 1 ? i / (e.body.length - 1) : 0;
            const col = k < 0.5 ? head.clone().lerp(mid, k * 2) : mid.clone().lerp(tail, (k - 0.5) * 2);
            const p = this.cellWorld(cell, 0.4);
            this.particles.burst(p.x, p.y, p.z, col, { count: i === 0 ? 40 : 9, speed: i === 0 ? 7 : 4.5, size: 0.26, life: 1.4, gravity: 7, lift: 3.5 });
          });
          if (e.body.length) {
            const p = this.cellWorld(e.body[0]);
            this.floor.pulse(p.x, p.z, 1.8, this.time);
          }
          if (e.snake === 0) {
            this.shake(0.85);
            this.post?.flashScreen(this.tmpColor.set('#ff2244'), 0.35);
          } else this.shake(0.22);
          if (this.snakes[e.snake]) this.snakes[e.snake].visible = false;
          break;
        }
        case 'respawn': {
          const v = this.snakes[e.snake];
          if (v) {
            v.visible = true;
            v.spawn(this.time);
          }
          const s = g.snakes[e.snake];
          if (s?.body.length) {
            const p = this.cellWorld(s.body[0], 0.3);
            const look = this.looks[e.snake] ?? this.looks[0];
            this.particles.burst(p.x, p.y, p.z, this.tmpColor.set(look.colors[1]), { count: 40, speed: 3.5, size: 0.22, life: 0.8, lift: 3, spread: 0.25 });
          }
          break;
        }
        case 'teleport': {
          for (const c of [e.from, e.to]) {
            const p = this.cellWorld(c, 0.3);
            this.particles.burst(p.x, p.y, p.z, this.tmpColor.set(t.accent), { count: 22, speed: 3, size: 0.2, life: 0.6, lift: 3, spread: 0.3 });
            this.floor.pulse(p.x, p.z, 0.6, this.time);
          }
          break;
        }
        case 'hazardSolid': {
          const p = this.cellWorld(e.cell, 0.4);
          this.particles.burst(p.x, p.y, p.z, this.tmpColor.set(t.hazard), { count: 36, speed: 5, size: 0.24, life: 0.9, gravity: 9, lift: 4 });
          this.floor.pulse(p.x, p.z, 1, this.time);
          this.shake(0.12);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Celebration burst over the arena (promotions, records). */
  celebrate(color: string): void {
    const c = new Color(color);
    for (let i = 0; i < 6; i++) {
      const x = (Math.random() - 0.5) * 16;
      const z = (Math.random() - 0.5) * 10;
      this.particles.burst(x, 3 + Math.random() * 3, z, c, { count: 50, speed: 6, size: 0.3, life: 1.6, gravity: 3 });
    }
    this.post?.flashScreen(c, 0.25);
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    this.webgl.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.post?.setSize(w, h, this.preset.pixelRatio);
    this.rig.resize(w / h);
    const scale = (h * this.preset.pixelRatio) / (2 * Math.tan((this.rig.camera.fov * Math.PI) / 360));
    this.particles.setScale(scale);
    this.sky?.setScale(scale, this.preset.pixelRatio);
  }

  frame(dtRaw: number): void {
    const dt = Math.min(0.1, Math.max(0, dtRaw));
    this.time += dt;
    this.frameMs = this.frameMs * 0.95 + dtRaw * 1000 * 0.05;
    const g = this.game;
    let head: Vector3 | null = null;
    if (g) {
      const alpha = g.over ? 1 : g.alpha;
      g.snakes.forEach((s, i) => {
        const v = this.snakes[i];
        if (!v) return;
        if (!s.alive && s.isPlayer) v.visible = false;
        v.update(g.arena, s, alpha, this.time, dt);
      });
      const pv = this.snakes[0];
      if (pv && g.player.alive) head = pv.headWorld(new Vector3());
      this.items?.update(this.time);
      this.arenaView?.update(this.time);

      // Glowing trail behind the player's head.
      if (head && g.player.alive) {
        this.trailAcc += dt * 40 * this.preset.particles;
        const c = this.tmpColor.set((this.looks[0] ?? this.looks[0]).colors[1]);
        while (this.trailAcc >= 1) {
          this.trailAcc -= 1;
          this.particles.emit(
            head.x + (Math.random() - 0.5) * 0.3, 0.25 + Math.random() * 0.3, head.z + (Math.random() - 0.5) * 0.3,
            (Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6,
            c, 0.12 + Math.random() * 0.08, 0.5 + Math.random() * 0.3, 0, 2,
          );
        }
      }
      // Portals breathe sparks.
      if (this.arenaView?.portalSpots.length) {
        this.portalAcc += dt * 18 * this.preset.particles;
        while (this.portalAcc >= 1) {
          this.portalAcc -= 1;
          const s = this.arenaView.portalSpots[Math.floor(Math.random() * this.arenaView.portalSpots.length)];
          const a = Math.random() * Math.PI * 2;
          this.particles.emit(s.x + Math.cos(a) * 0.4, 0.05, s.z + Math.sin(a) * 0.4, 0, 1.4 + Math.random(), 0, s.color, 0.14, 0.9, 0, 0.5);
        }
      }
    }
    this.rig.update(dt, this.time, head);
    this.sky?.update(this.time, dt);
    this.floor?.update(this.time);
    this.particles.update(dt);
    if (this.post) this.post.render(dt, this.time);
    else this.webgl.render(this.scene, this.rig.camera);
  }
}
