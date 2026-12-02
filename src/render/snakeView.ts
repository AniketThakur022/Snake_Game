import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PointLight,
  SphereGeometry,
  type Vector3,
} from 'three';
import { DX, DY, type Arena, type Dir } from '../core/arena';
import type { Snake } from '../core/game';

export interface SnakeLook {
  colors: readonly [string, string, string];
  metal: number;
  rough: number;
  glow: number;
  iridescence: number;
}

interface Piece {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  len: number;
  /** True when the next piece does not start where this one ends (wrap or portal). */
  jump: boolean;
}

interface Sample {
  x: number;
  z: number;
  /** 0 at the head, 1 at the tail. */
  t: number;
  /** Distance from the tail, so skin details travel with the body. */
  q: number;
  /** Starts a new run (the path jumped here). */
  brk: boolean;
}

const BODY_Y = 0.4;
const RADIUS = 0.4;
/** Skins describe glow on a 0-1 scale; this keeps bodies solid rather than blown out. */
const GLOW_SCALE = 0.3;
const CAP_RINGS = 4;

/**
 * Glossy reptile skin: per-vertex colour glow, procedural bump-mapped scales
 * with darker, rougher seams, a dorsal stripe and a smooth clear coat on top.
 */
function skinMaterial(look: SnakeLook, head: boolean): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: !head,
    metalness: look.metal,
    roughness: look.rough,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    iridescence: look.iridescence,
    iridescenceIOR: 1.6,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 640,
  });
  const glow = { value: look.glow * GLOW_SCALE };
  m.userData.glow = glow;
  if (head) m.defines = { SNAKE_HEAD: '' };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSkinUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uGlow;
        varying vec2 vSkinUv;
        vec2 skinCoord() {
          #ifdef SNAKE_HEAD
            return vec2(vSkinUv.y * 6.0, vSkinUv.x * 15.0);
          #else
            return vec2(vSkinUv.x * 5.0, vSkinUv.y * 14.0);
          #endif
        }
        float scaleHeight(vec2 sp) {
          sp.x += mod(floor(sp.y), 2.0) * 0.5;
          vec2 f = fract(sp) - 0.5;
          float d = length(f * vec2(1.0, 1.1));
          return smoothstep(0.58, 0.08, d);
        }
        vec3 skinPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
          vec3 sx = normalize(dFdx(surfPos));
          vec3 sy = normalize(dFdy(surfPos));
          vec3 r1 = cross(sy, surfNorm);
          vec3 r2 = cross(surfNorm, sx);
          float det = dot(sx, r1) * faceDir;
          vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
          return normalize(abs(det) * surfNorm - grad);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 skinSp = skinCoord();
        float skinH = scaleHeight(skinSp);
        #ifdef SNAKE_HEAD
          float dorsal = 0.0;
        #else
          float dorsal = smoothstep(0.07, 0.0, abs(vSkinUv.y - 0.25));
        #endif
        diffuseColor.rgb *= mix(0.5, 1.08, skinH) * (1.0 + 0.3 * dorsal);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (1.0 - skinH) * 0.35, 0.04, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 sdx = dFdx(skinSp);
          vec2 sdy = dFdy(skinSp);
          float hx = scaleHeight(skinSp + sdx) - skinH;
          float hy = scaleHeight(skinSp + sdy) - skinH;
          normal = skinPerturb(-vViewPosition, normal, vec2(hx, hy) * 0.9, faceDirection);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        #ifdef USE_COLOR
          totalEmissiveRadiance += vColor.rgb * uGlow * (0.6 + 0.4 * skinH);
        #endif`,
      );
  };
  return m;
}

/** A tube whose vertices are rebuilt every frame along the snake's path. */
class Tube {
  readonly mesh: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  private readonly geo = new BufferGeometry();
  private ringCap = 0;
  private pos = new Float32Array(0);
  private nor = new Float32Array(0);
  private col = new Float32Array(0);
  private uv = new Float32Array(0);
  private idx = new Uint32Array(0);
  private ring = 0;
  private index = 0;

  constructor(
    material: MeshPhysicalMaterial,
    private readonly radial: number,
    shadows: boolean,
  ) {
    this.allocate(256);
    this.mesh = new Mesh(this.geo, material);
    this.mesh.castShadow = shadows;
    this.mesh.frustumCulled = false;
  }

  private allocate(rings: number): void {
    this.ringCap = rings;
    const verts = rings * (this.radial + 1);
    this.pos = new Float32Array(verts * 3);
    this.nor = new Float32Array(verts * 3);
    this.col = new Float32Array(verts * 3);
    this.uv = new Float32Array(verts * 2);
    this.idx = new Uint32Array(rings * this.radial * 6);
    const attr = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('normal', attr(this.nor, 3));
    this.geo.setAttribute('color', attr(this.col, 3));
    this.geo.setAttribute('uv', attr(this.uv, 2));
    this.geo.setIndex(new BufferAttribute(this.idx, 1).setUsage(DynamicDrawUsage));
  }

  ensure(rings: number): void {
    if (rings > this.ringCap) this.allocate(Math.max(rings, this.ringCap * 2));
  }

  begin(): void {
    this.ring = 0;
    this.index = 0;
  }

  /**
   * Adds one ring around (cx, cy, cz). (tx, tz) is the unit travel direction on
   * the floor plane. `along`/`shrink` bend the ring into a rounded end cap.
   */
  addRing(
    cx: number, cy: number, cz: number, tx: number, tz: number,
    r: number, c: Color, u: number, along: number, shrink: number, connect: boolean,
  ): void {
    const R = this.radial;
    const base = this.ring * (R + 1);
    const sx = -tz; // side = travel x up
    const sz = tx;
    for (let k = 0; k <= R; k++) {
      const a = (k / R) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      let nx = ca * sx * shrink + tx * along;
      let ny = sa * shrink;
      let nz = ca * sz * shrink + tz * along;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const i3 = (base + k) * 3;
      this.pos[i3] = cx + (ca * sx * shrink + tx * along) * r;
      this.pos[i3 + 1] = cy + sa * shrink * r * 0.94;
      this.pos[i3 + 2] = cz + (ca * sz * shrink + tz * along) * r;
      this.nor[i3] = nx;
      this.nor[i3 + 1] = ny;
      this.nor[i3 + 2] = nz;
      this.col[i3] = c.r;
      this.col[i3 + 1] = c.g;
      this.col[i3 + 2] = c.b;
      const i2 = (base + k) * 2;
      this.uv[i2] = u;
      this.uv[i2 + 1] = k / R;
    }
    if (connect && this.ring > 0) {
      const prev = base - (R + 1);
      for (let k = 0; k < R; k++) {
        const a = prev + k;
        const b = prev + k + 1;
        const c2 = base + k;
        const d = base + k + 1;
        this.idx[this.index++] = a;
        this.idx[this.index++] = b;
        this.idx[this.index++] = c2;
        this.idx[this.index++] = b;
        this.idx[this.index++] = d;
        this.idx[this.index++] = c2;
      }
    }
    this.ring++;
  }

  end(): void {
    this.geo.setDrawRange(0, this.index);
    for (const name of ['position', 'normal', 'color', 'uv']) {
      const a = this.geo.getAttribute(name) as BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.ring * (this.radial + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    const ix = this.geo.getIndex()!;
    ix.clearUpdateRanges();
    ix.addUpdateRange(0, this.index);
    ix.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
  }
}

/** Draws one snake: a smooth scaled tube along its interpolated path plus a head with eyes. */
export class SnakeView {
  readonly group = new Group();
  private readonly tube: Tube;
  private readonly bodyMat: MeshPhysicalMaterial;
  private readonly head = new Group();
  private readonly headMesh: Mesh<SphereGeometry, MeshPhysicalMaterial>;
  private readonly eyes: Group[] = [];
  private readonly tongue: Group;
  private readonly light: PointLight | null;
  private readonly colors: [Color, Color, Color] = [new Color(), new Color(), new Color()];
  private readonly pieces: Piece[] = [];
  private readonly samples: Sample[] = [];
  private sx = new Float32Array(0);
  private sz = new Float32Array(0);
  private tx = new Float32Array(0);
  private tz = new Float32Array(0);
  private yaw = 0;
  private hasYaw = false;
  private blinkAt = 2 + Math.random() * 3;
  private tongueAt = 1 + Math.random() * 3;
  private spawnTime = -10;
  visible = true;
  private readonly c = new Color();

  constructor(
    look: SnakeLook,
    private readonly spacing: number,
    detail: [number, number],
    withLight: boolean,
    shadows: boolean,
  ) {
    this.bodyMat = skinMaterial(look, false);
    this.tube = new Tube(this.bodyMat, Math.max(8, detail[0]), shadows);
    this.group.add(this.tube.mesh);

    const headGeo = new SphereGeometry(1, 36, 26);
    headGeo.rotateX(Math.PI / 2);
    this.headMesh = new Mesh(headGeo, skinMaterial(look, true));
    this.headMesh.scale.set(0.5, 0.38, 0.6);
    this.headMesh.position.set(0, 0.02, 0.05);
    this.headMesh.castShadow = shadows;
    this.head.add(this.headMesh);

    const eyeWhite = new MeshStandardMaterial({ color: 0xfffbe8, emissive: 0xfff6d0, emissiveIntensity: 0.35, roughness: 0.15 });
    const pupil = new MeshStandardMaterial({ color: 0x040404, roughness: 0.05, metalness: 0.1 });
    for (const side of [-1, 1]) {
      const eye = new Group();
      const white = new Mesh(new SphereGeometry(0.13, 18, 14), eyeWhite);
      const dot = new Mesh(new SphereGeometry(0.075, 14, 10), pupil);
      dot.scale.set(0.55, 1, 1);
      dot.position.set(0.03 * side, 0.05, 0.085);
      eye.add(white, dot);
      // Sits proud of the head surface so the eyes read from the overhead camera.
      eye.position.set(0.25 * side, 0.3, 0.27);
      this.eyes.push(eye);
      this.head.add(eye);
    }

    this.tongue = new Group();
    const tongueMat = new MeshStandardMaterial({ color: 0xff2d55, emissive: 0xff2d55, emissiveIntensity: 0.9 });
    const stem = new Mesh(new ConeGeometry(0.025, 0.32, 6), tongueMat);
    stem.rotation.x = Math.PI / 2;
    stem.position.z = 0.16;
    this.tongue.add(stem);
    for (const side of [-1, 1]) {
      const fork = new Mesh(new ConeGeometry(0.018, 0.12, 5), tongueMat);
      fork.rotation.set(Math.PI / 2, 0, side * 0.5);
      fork.position.set(side * 0.03, 0, 0.36);
      this.tongue.add(fork);
    }
    this.tongue.position.set(0, -0.06, 0.55);
    this.tongue.scale.setScalar(0.001);
    this.head.add(this.tongue);

    // The light lives on the group and is dimmed (never hidden) so the scene's
    // light count stays constant and shaders are not recompiled mid-game.
    this.light = withLight ? new PointLight(0xffffff, 0, 7, 2) : null;
    if (this.light) this.group.add(this.light);
    this.group.add(this.head);
    this.setLook(look);
  }

  setLook(look: SnakeLook): void {
    look.colors.forEach((hex, i) => this.colors[i].set(hex));
    for (const mat of [this.bodyMat, this.headMesh.material]) {
      mat.metalness = look.metal;
      mat.roughness = look.rough;
      mat.iridescence = look.iridescence;
      (mat.userData.glow as { value: number }).value = look.glow * GLOW_SCALE;
    }
    this.headMesh.material.color.copy(this.colors[0]);
    this.headMesh.material.emissive.copy(this.colors[0]).multiplyScalar(look.glow * GLOW_SCALE * 0.8);
    this.light?.color.copy(this.colors[1]);
  }

  /** Brief grow-in effect after (re)spawning. */
  spawn(time: number): void {
    this.spawnTime = time;
  }

  private pos(arena: Arena, c: number): [number, number] {
    return [arena.cx(c) - arena.width / 2 + 0.5, arena.cy(c) - arena.height / 2 + 0.5];
  }

  private push(ax: number, az: number, bx: number, bz: number, len: number): void {
    if (len <= 1e-6) return;
    this.pieces.push({ ax, az, bx, bz, len, jump: false });
  }

  /** Adds the part of one step (from -> to) between s = hi and s = lo, walking head to tail. */
  private addLink(arena: Arena, from: number, to: number, hi: number, lo: number): Dir | null {
    const L = arena.link(from, to);
    if (hi - lo <= 1e-6) return L?.dir ?? null;
    const [fx, fz] = this.pos(arena, from);
    const [tx, tz] = this.pos(arena, to);
    if (!L || L.kind === 'adjacent') {
      const dx = tx - fx;
      const dz = tz - fz;
      this.push(fx + dx * hi, fz + dz * hi, fx + dx * lo, fz + dz * lo, hi - lo);
      return L?.dir ?? null;
    }
    const ddx = DX[L.dir];
    const ddz = DY[L.dir];
    if (L.kind === 'wrap') {
      if (lo >= 0.5) {
        this.push(tx - ddx * (1 - hi), tz - ddz * (1 - hi), tx - ddx * (1 - lo), tz - ddz * (1 - lo), hi - lo);
      } else if (hi <= 0.5) {
        this.push(fx + ddx * hi, fz + ddz * hi, fx + ddx * lo, fz + ddz * lo, hi - lo);
      } else {
        this.push(tx - ddx * (1 - hi), tz - ddz * (1 - hi), tx - ddx * 0.5, tz - ddz * 0.5, hi - 0.5);
        this.push(fx + ddx * 0.5, fz + ddz * 0.5, fx + ddx * lo, fz + ddz * lo, 0.5 - lo);
      }
    } else {
      const [bx, bz] = this.pos(arena, arena.portalPartner[from]);
      this.push(bx + ddx * hi, bz + ddz * hi, bx + ddx * lo, bz + ddz * lo, hi - lo);
    }
    return L.dir;
  }

  update(arena: Arena, s: Snake, alpha: number, time: number, dt: number): void {
    const show = this.visible && s.body.length > 0;
    this.tube.mesh.visible = show;
    this.head.visible = show;
    if (this.light) this.light.intensity = 0;
    if (!show) return;

    const b = s.body;
    const m = b.length;
    this.pieces.length = 0;
    let headDir: Dir = s.dir;
    if (m >= 2) {
      const d0 = this.addLink(arena, b[1], b[0], alpha, 0);
      if (d0 !== null) headDir = d0;
      for (let i = 1; i < m - 1; i++) this.addLink(arena, b[i + 1], b[i], 1, 0);
      if (s.prevTail >= 0 && s.prevTail !== b[m - 1]) this.addLink(arena, s.prevTail, b[m - 1], 1, alpha);
    }
    const P = this.pieces.length;
    for (let j = 0; j < P - 1; j++) {
      const p = this.pieces[j];
      const q = this.pieces[j + 1];
      p.jump = Math.abs(p.bx - q.ax) + Math.abs(p.bz - q.az) > 1e-3;
    }

    const grow = Math.min(1, Math.max(0, (time - this.spawnTime) / 0.45));
    const spawnScale = grow < 1 ? 1 - Math.pow(1 - grow, 3) : 1;
    let headX: number;
    let headZ: number;
    if (P) {
      headX = this.pieces[0].ax;
      headZ = this.pieces[0].az;
    } else {
      [headX, headZ] = this.pos(arena, b[0]);
    }

    // Sample the path at even arc-length steps; jumps start a new run.
    let total = 0;
    for (const p of this.pieces) total += p.len;
    const S = this.samples;
    S.length = 0;
    if (P) {
      const steps = Math.max(1, Math.ceil(total / this.spacing));
      let pi = 0;
      let acc = 0;
      for (let k = 0; k <= steps; k++) {
        const arc = (k / steps) * total;
        while (pi < P - 1 && acc + this.pieces[pi].len < arc - 1e-9) {
          const p = this.pieces[pi];
          if (p.jump) {
            const endArc = acc + p.len;
            const nxt = this.pieces[pi + 1];
            S.push({ x: p.bx, z: p.bz, t: endArc / total, q: total - endArc, brk: false });
            S.push({ x: nxt.ax, z: nxt.az, t: endArc / total, q: total - endArc, brk: true });
          }
          acc += p.len;
          pi++;
        }
        const p = this.pieces[pi];
        const f = Math.min(1, Math.max(0, (arc - acc) / p.len));
        S.push({ x: p.ax + (p.bx - p.ax) * f, z: p.az + (p.bz - p.az) * f, t: arc / total, q: total - arc, brk: false });
      }
    }

    // Round off grid corners with a small moving average inside each run.
    const n = S.length;
    if (this.sx.length < n) {
      this.sx = new Float32Array(n * 2);
      this.sz = new Float32Array(n * 2);
      this.tx = new Float32Array(n * 2);
      this.tz = new Float32Array(n * 2);
    }
    const runs: Array<[number, number]> = [];
    let runStart = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && !S[i].brk) continue;
      runs.push([runStart, i]);
      runStart = i;
    }
    for (const [a, e] of runs) {
      for (let j = a; j < e; j++) {
        if (j === a || j === e - 1) {
          this.sx[j] = S[j].x;
          this.sz[j] = S[j].z;
          continue;
        }
        let wx = 0;
        let wz = 0;
        let ws = 0;
        for (let o = -2; o <= 2; o++) {
          const k = j + o;
          if (k < a || k >= e) continue;
          const w = 3 - Math.abs(o);
          wx += S[k].x * w;
          wz += S[k].z * w;
          ws += w;
        }
        this.sx[j] = wx / ws;
        this.sz[j] = wz / ws;
      }
      // Travel direction at each sample (points run head -> tail).
      let lx: number = DX[headDir];
      let lz: number = DY[headDir];
      for (let j = a; j < e; j++) {
        const i0 = Math.max(a, j - 1);
        const i1 = Math.min(e - 1, j + 1);
        let dx = this.sx[i0] - this.sx[i1];
        let dz = this.sz[i0] - this.sz[i1];
        const l = Math.hypot(dx, dz);
        if (l > 1e-5) {
          dx /= l;
          dz /= l;
          lx = dx;
          lz = dz;
        } else {
          dx = lx;
          dz = lz;
        }
        this.tx[j] = dx;
        this.tz[j] = dz;
      }
    }

    this.tube.ensure(n + runs.length * (CAP_RINGS * 2 + 2) + 4);
    this.tube.begin();
    for (const [a, e] of runs) this.buildRun(a, e, time, spawnScale);
    this.tube.end();

    // Head placement and orientation.
    const targetYaw = Math.atan2(DX[headDir], DY[headDir]);
    if (!this.hasYaw) {
      this.yaw = targetYaw;
      this.hasYaw = true;
    } else {
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 22);
    }
    const bob = Math.sin(time * 6) * 0.02;
    this.head.position.set(headX, BODY_Y + 0.04 + bob, headZ);
    this.head.rotation.set(0, this.yaw, 0);
    this.head.scale.setScalar(spawnScale);

    // Blinking and tongue flicks.
    let eyeY = 1;
    if (time > this.blinkAt) {
      const k = (time - this.blinkAt) / 0.14;
      eyeY = k < 1 ? Math.abs(1 - 2 * k) : 1;
      if (k >= 1) this.blinkAt = time + 2.5 + Math.random() * 3.5;
    }
    for (const e of this.eyes) e.scale.set(1, Math.max(0.1, eyeY), 1);
    let tongue = 0.001;
    if (time > this.tongueAt) {
      const k = (time - this.tongueAt) / 0.32;
      tongue = k < 1 ? Math.sin(k * Math.PI) : 0.001;
      if (k >= 1) this.tongueAt = time + 1.8 + Math.random() * 3.2;
    }
    this.tongue.scale.set(1, 1, Math.max(0.001, tongue));
    if (this.light) {
      this.light.position.set(headX, 2.3, headZ);
      this.light.intensity = (2.2 + Math.sin(time * 4) * 0.3) * spawnScale;
    }
  }

  private radiusAt(t: number, q: number, spawnScale: number): number {
    const band = Math.cos(q * Math.PI * 2);
    return RADIUS * (1 - 0.55 * Math.pow(t, 1.8)) * (1 + 0.025 * band) * spawnScale;
  }

  private colorAt(t: number, q: number): Color {
    if (t < 0.5) this.c.copy(this.colors[0]).lerp(this.colors[1], t * 2);
    else this.c.copy(this.colors[1]).lerp(this.colors[2], (t - 0.5) * 2);
    return this.c.multiplyScalar(1 + 0.1 * Math.cos(q * Math.PI * 2));
  }

  private heightAt(i: number, r: number, time: number): number {
    const s = this.samples[i];
    return BODY_Y * (r / RADIUS) * 0.92 + 0.03 + Math.sin(time * 6 - s.q * 1.4) * 0.02 * (1 - s.t);
  }

  /** Emits rings for samples [a, e) with rounded caps at both ends. */
  private buildRun(a: number, e: number, time: number, spawnScale: number): void {
    if (e - a < 2) return;
    const S = this.samples;
    const cap = (i: number, sign: number, first: boolean) => {
      const r = this.radiusAt(S[i].t, S[i].q, spawnScale);
      const col = this.colorAt(S[i].t, S[i].q);
      const y = this.heightAt(i, r, time);
      for (let k = 1; k <= CAP_RINGS; k++) {
        const kk = sign > 0 ? CAP_RINGS + 1 - k : k;
        const phi = (kk / CAP_RINGS) * (Math.PI / 2) * 0.96;
        this.tube.addRing(this.sx[i], y, this.sz[i], this.tx[i], this.tz[i], r, col, S[i].q, sign * Math.sin(phi), Math.cos(phi), !(first && k === 1));
      }
    };
    cap(a, 1, true);
    for (let i = a; i < e; i++) {
      const r = this.radiusAt(S[i].t, S[i].q, spawnScale);
      this.tube.addRing(this.sx[i], this.heightAt(i, r, time), this.sz[i], this.tx[i], this.tz[i], r, this.colorAt(S[i].t, S[i].q), S[i].q, 0, 1, true);
    }
    cap(e - 1, -1, false);
  }

  headWorld(out: Vector3): Vector3 {
    return out.copy(this.head.position);
  }

  dispose(): void {
    this.tube.dispose();
    this.bodyMat.dispose();
    this.head.traverse((o) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      (mesh.material as { dispose?: () => void } | undefined)?.dispose?.();
    });
  }
}
