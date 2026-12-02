import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial } from 'three';

export interface BurstOptions {
  count: number;
  speed: number;
  size: number;
  life: number;
  gravity?: number;
  drag?: number;
  /** Upward bias added to every particle's velocity. */
  lift?: number;
  /** Spread of the burst: 1 = sphere, 0 = flat ring on the floor plane. */
  spread?: number;
  jitter?: number;
}

/** Ring-buffer particle system drawn as one additive point cloud. */
export class Particles {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private cursor = 0;
  private live = 0;
  density = 1;

  constructor(max = 4000) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.baseSize = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('aColor', new BufferAttribute(this.col, 3));
    g.setAttribute('aSize', new BufferAttribute(this.size, 1));
    g.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));
    this.points = new Points(
      g,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { uScale: { value: 400 } },
        vertexShader: /* glsl */ `
          attribute vec3 aColor;
          attribute float aSize;
          attribute float aAlpha;
          uniform float uScale;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
            gl_Position = projectionMatrix * mv;
            vColor = aColor;
            vAlpha = aAlpha;
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            if (vAlpha <= 0.001) discard;
            float d = length(gl_PointCoord - 0.5);
            float core = smoothstep(0.5, 0.0, d);
            float a = core * core * vAlpha;
            gl_FragColor = vec4(vColor * (1.0 + core * 1.5), a);
          }`,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  setScale(scale: number): void {
    this.points.material.uniforms.uScale.value = scale;
  }

  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: Color, size: number, life: number, gravity = 0, drag = 1.5,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.col[i3] = color.r;
    this.col[i3 + 1] = color.g;
    this.col[i3 + 2] = color.b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.size[i] = size;
    this.alpha[i] = 1;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.live = Math.min(this.max, this.live + 1);
  }

  burst(x: number, y: number, z: number, color: Color, o: BurstOptions): void {
    const n = Math.max(1, Math.round(o.count * this.density));
    const spread = o.spread ?? 1;
    const jitter = o.jitter ?? 0.15;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const u = (Math.random() * 2 - 1) * spread;
      const r = Math.sqrt(1 - u * u);
      const sp = o.speed * (0.35 + Math.random() * 0.65);
      this.emit(
        x + (Math.random() - 0.5) * jitter,
        y + (Math.random() - 0.5) * jitter,
        z + (Math.random() - 0.5) * jitter,
        Math.cos(a) * r * sp,
        u * sp + (o.lift ?? 0),
        Math.sin(a) * r * sp,
        color,
        o.size * (0.6 + Math.random() * 0.8),
        o.life * (0.6 + Math.random() * 0.6),
        o.gravity ?? 0,
        o.drag ?? 1.6,
      );
    }
  }

  update(dt: number): void {
    if (this.live === 0) return;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) {
          this.alpha[i] = 0;
          this.size[i] = 0;
        }
        continue;
      }
      alive++;
      this.life[i] -= dt;
      const i3 = i * 3;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= k;
      this.vel[i3 + 1] = this.vel[i3 + 1] * k - this.grav[i] * dt;
      this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.pos[i3 + 1] < 0.03) {
        this.pos[i3 + 1] = 0.03;
        this.vel[i3 + 1] *= -0.35;
      }
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      this.alpha[i] = Math.min(1, t * 1.6);
      this.size[i] = this.baseSize[i] * (0.35 + 0.65 * t);
    }
    this.live = alive;
    const g = this.points.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('aColor') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('aSize') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('aAlpha') as BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
    this.live = 0;
    const g = this.points.geometry;
    (g.getAttribute('aSize') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('aAlpha') as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
