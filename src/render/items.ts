import {
  AdditiveBlending,
  Color,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Game } from '../core/game';
import type { Theme } from './themes';

const glowShader = (color: Color) =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uColor: { value: color }, uStrength: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - r), 2.2) * uStrength;
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });

class FoodOrb {
  readonly group = new Group();
  readonly core: Mesh<IcosahedronGeometry, MeshStandardMaterial>;
  readonly shell: Mesh<IcosahedronGeometry, MeshBasicMaterial>;
  readonly ring: Mesh<TorusGeometry, MeshBasicMaterial>;
  readonly glow: Mesh<PlaneGeometry, ShaderMaterial>;
  cell = -1;
  born = 0;
  /** Time the orb was eaten; it lingers until the head reaches it. */
  eatenAt = -1;
  linger = 0;

  constructor(color: Color) {
    this.core = new Mesh(new IcosahedronGeometry(0.22, 2), new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5, roughness: 0.2 }));
    this.shell = new Mesh(
      new IcosahedronGeometry(0.36, 0),
      new MeshBasicMaterial({ color: color.clone(), wireframe: true, transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false }),
    );
    this.ring = new Mesh(new TorusGeometry(0.42, 0.02, 6, 40), new MeshBasicMaterial({ color: color.clone().multiplyScalar(1.4) }));
    this.ring.rotation.x = Math.PI / 2.4;
    this.glow = new Mesh(new PlaneGeometry(2.2, 2.2), glowShader(color.clone()));
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.position.y = 0.02;
    this.group.add(this.core, this.shell, this.ring);
  }

  setColor(c: Color): void {
    this.core.material.color.copy(c);
    this.core.material.emissive.copy(c);
    this.shell.material.color.copy(c);
    this.ring.material.color.copy(c).multiplyScalar(1.4);
    this.glow.material.uniforms.uColor.value.copy(c);
  }
}

/** Food orbs, the bonus gem and hazard debris. */
export class ItemsView {
  readonly group = new Group();
  private readonly foodColor = new Color();
  private readonly bonusColor = new Color();
  private readonly hazardColor = new Color();
  private readonly orbs: FoodOrb[] = [];
  private readonly lights: PointLight[] = [];
  private readonly bonus: Group;
  private readonly bonusGem: Mesh<OctahedronGeometry, MeshPhysicalMaterial>;
  private readonly bonusTimer: Mesh<RingGeometry, ShaderMaterial>;
  private readonly bonusGlow: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly warnMarks: Array<{ plate: Mesh<PlaneGeometry, MeshBasicMaterial>; rock: Mesh<SphereGeometry, MeshStandardMaterial> }> = [];
  private readonly solid: InstancedMesh;
  private readonly solidMat: MeshStandardMaterial;
  private readonly solidBorn = new Map<number, number>();
  private readonly m4 = new Matrix4();
  private readonly v3 = new Vector3();

  constructor(
    private readonly game: Game,
    lights: number,
    shadows: boolean,
  ) {
    for (let i = 0; i < lights; i++) {
      // Fixed pool, always present: changing light counts would recompile shaders.
      const l = new PointLight(0xffffff, 0, 6, 2);
      this.lights.push(l);
      this.group.add(l);
    }

    this.bonus = new Group();
    this.bonusGem = new Mesh(
      new OctahedronGeometry(0.34, 0),
      new MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.15, emissiveIntensity: 1.3, clearcoat: 1, iridescence: 0.6 }),
    );
    this.bonusGem.scale.set(1, 1.35, 1);
    this.bonusGem.castShadow = shadows;
    this.bonusTimer = new Mesh(
      new RingGeometry(0.5, 0.6, 64),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { uColor: { value: new Color() }, uProgress: { value: 1 } },
        vertexShader: /* glsl */ `
          varying vec2 vPos;
          void main() { vPos = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uProgress;
          varying vec2 vPos;
          void main() {
            float a = atan(vPos.x, vPos.y) / 6.2831853 + 0.5;
            float on = step(a, uProgress);
            float v = mix(0.12, 1.4, on);
            gl_FragColor = vec4(uColor * v, v);
          }`,
      }),
    );
    this.bonusTimer.rotation.x = -Math.PI / 2;
    this.bonusTimer.position.y = 0.03;
    this.bonusGlow = new Mesh(new PlaneGeometry(2.6, 2.6), glowShader(new Color()));
    this.bonusGlow.rotation.x = -Math.PI / 2;
    this.bonusGlow.position.y = 0.021;
    this.bonus.add(this.bonusGem, this.bonusTimer, this.bonusGlow);
    this.bonus.visible = false;
    this.group.add(this.bonus);

    this.solidMat = new MeshStandardMaterial({ color: 0x1a1414, roughness: 0.55, metalness: 0.3 });
    this.solid = new InstancedMesh(new RoundedBoxGeometry(0.9, 0.75, 0.9, 2, 0.14), this.solidMat, game.arena.size);
    this.solid.count = 0;
    this.solid.castShadow = shadows;
    this.solid.receiveShadow = shadows;
    this.group.add(this.solid);
  }

  setTheme(t: Theme): void {
    this.foodColor.set(t.food);
    this.bonusColor.set(t.bonus);
    this.hazardColor.set(t.hazard);
    for (const o of this.orbs) o.setColor(this.foodColor);
    this.bonusGem.material.color.copy(this.bonusColor);
    this.bonusGem.material.emissive.copy(this.bonusColor);
    this.bonusTimer.material.uniforms.uColor.value.copy(this.bonusColor);
    this.bonusGlow.material.uniforms.uColor.value.copy(this.bonusColor);
    this.solidMat.emissive.copy(this.hazardColor).multiplyScalar(0.35);
    for (const w of this.warnMarks) {
      w.plate.material.color.copy(this.hazardColor);
      w.rock.material.emissive.copy(this.hazardColor);
    }
  }

  private worldX(c: number): number {
    return this.game.arena.cx(c) - this.game.arena.width / 2 + 0.5;
  }

  private worldZ(c: number): number {
    return this.game.arena.cy(c) - this.game.arena.height / 2 + 0.5;
  }

  /** Marks an orb as eaten; it shrinks away once the head visually arrives. */
  eat(cell: number, time: number, delay: number): void {
    const orb = this.orbs.find((o) => o.cell === cell && o.eatenAt < 0);
    if (orb) {
      orb.eatenAt = time;
      orb.linger = delay;
    }
  }

  update(time: number): void {
    const g = this.game;
    // Food orbs: match views to cells.
    const live = new Set(g.foods.map((f) => f.cell));
    for (const o of this.orbs) {
      if (o.cell < 0) continue;
      const gone = o.eatenAt >= 0 ? time - o.eatenAt > o.linger : !live.has(o.cell);
      if (gone) {
        o.cell = -1;
        o.eatenAt = -1;
        o.group.visible = false;
        o.glow.visible = false;
      }
    }
    for (const f of g.foods) {
      if (this.orbs.some((o) => o.cell === f.cell && o.eatenAt < 0)) continue;
      let orb = this.orbs.find((o) => o.cell < 0);
      if (!orb) {
        orb = new FoodOrb(this.foodColor.clone());
        this.orbs.push(orb);
        this.group.add(orb.group, orb.glow);
      }
      orb.cell = f.cell;
      orb.born = time;
      orb.eatenAt = -1;
      orb.group.visible = true;
      orb.glow.visible = true;
      orb.group.position.set(this.worldX(f.cell), 0.5, this.worldZ(f.cell));
      orb.glow.position.set(orb.group.position.x, 0.02, orb.group.position.z);
    }
    let li = 0;
    for (const o of this.orbs) {
      if (o.cell < 0) continue;
      const age = time - o.born;
      let s = age < 0.5 ? 1 + Math.sin(age * 12) * Math.exp(-age * 7) * 0.6 - Math.exp(-age * 14) : 1;
      if (o.eatenAt >= 0) s *= Math.max(0, 1 - (time - o.eatenAt) / Math.max(0.05, o.linger));
      o.group.scale.setScalar(Math.max(0.001, s));
      o.group.position.y = 0.5 + Math.sin(time * 3 + o.cell) * 0.07;
      o.core.rotation.y = time * 1.4;
      o.shell.rotation.set(time * 0.7, time * 1.1, 0);
      o.ring.rotation.z = time * 2;
      o.glow.material.uniforms.uStrength.value = 0.55 * s;
      if (li < this.lights.length) {
        const l = this.lights[li++];
        l.color.copy(this.foodColor);
        l.position.set(o.group.position.x, 1.7, o.group.position.z);
        l.intensity = 2.4 * s;
      }
    }

    // Bonus gem with countdown ring.
    const b = g.bonus;
    this.bonus.visible = !!b;
    if (b) {
      const left = Math.max(0, b.expires - g.time);
      const frac = left / Math.max(0.01, b.expires - b.spawnTime);
      const blink = left < 2 ? (Math.sin(time * 22) > 0 ? 1 : 0.35) : 1;
      this.bonus.position.set(this.worldX(b.cell), 0, this.worldZ(b.cell));
      this.bonusGem.position.y = 0.62 + Math.sin(time * 4) * 0.08;
      this.bonusGem.rotation.y = time * (2 + (1 - frac) * 6);
      this.bonusGem.material.emissiveIntensity = 1.1 * blink;
      this.bonusTimer.material.uniforms.uProgress.value = frac;
      this.bonusGlow.material.uniforms.uStrength.value = 0.7 * blink;
      if (li < this.lights.length) {
        const l = this.lights[li++];
        l.color.copy(this.bonusColor);
        l.position.set(this.bonus.position.x, 1.8, this.bonus.position.z);
        l.intensity = 3 * blink;
      }
    }
    for (; li < this.lights.length; li++) this.lights[li].intensity = 0;

    // Hazard warnings: a marked square and a falling ember.
    const warn = g.cfg.hazards?.warn ?? 1.5;
    let wi = 0;
    for (const [cell, at] of g.hazardWarn) {
      if (wi >= this.warnMarks.length) {
        const plate = new Mesh(
          new PlaneGeometry(0.92, 0.92),
          new MeshBasicMaterial({ color: this.hazardColor.clone(), transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false }),
        );
        plate.rotation.x = -Math.PI / 2;
        const rock = new Mesh(new SphereGeometry(0.22, 12, 10), new MeshStandardMaterial({ color: 0x220a05, emissive: this.hazardColor.clone(), emissiveIntensity: 2.5 }));
        this.group.add(plate, rock);
        this.warnMarks.push({ plate, rock });
      }
      const w = this.warnMarks[wi++];
      const k = Math.min(1, Math.max(0, 1 - (at - g.time) / warn));
      const x = this.worldX(cell);
      const z = this.worldZ(cell);
      w.plate.visible = true;
      w.rock.visible = true;
      w.plate.position.set(x, 0.035, z);
      w.plate.material.opacity = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(time * (8 + k * 14)));
      w.rock.position.set(x, 0.45 + (1 - k * k) * 9, z);
    }
    for (; wi < this.warnMarks.length; wi++) {
      this.warnMarks[wi].plate.visible = false;
      this.warnMarks[wi].rock.visible = false;
    }

    // Solid hazards pop up when they land.
    let n = 0;
    const A = g.arena;
    for (let c = 0; c < A.size; c++) {
      if (!g.hazardSolid[c]) continue;
      if (!this.solidBorn.has(c)) this.solidBorn.set(c, time);
      const age = time - this.solidBorn.get(c)!;
      const s = age < 0.3 ? 0.4 + 0.6 * Math.sin((age / 0.3) * Math.PI * 0.5) : 1;
      this.v3.set(this.worldX(c), 0.375 * s, this.worldZ(c));
      this.m4.makeScale(1, s, 1).setPosition(this.v3);
      this.solid.setMatrixAt(n++, this.m4);
    }
    this.solid.count = n;
    this.solid.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      (mesh.material as { dispose?: () => void } | undefined)?.dispose?.();
    });
  }
}
