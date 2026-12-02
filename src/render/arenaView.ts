import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Arena } from '../core/arena';
import { PORTAL_COLORS, type Theme } from './themes';

export const WALL_HEIGHT = 0.85;

/** Glowing outline that sits on the top edges of a block. */
function capGeometry(size: number, strip: number, thickness: number): BufferGeometry {
  const half = size / 2;
  const parts = [
    new BoxGeometry(size, thickness, strip).translate(0, 0, half - strip / 2),
    new BoxGeometry(size, thickness, strip).translate(0, 0, -half + strip / 2),
    new BoxGeometry(strip, thickness, size - strip * 2).translate(half - strip / 2, 0, 0),
    new BoxGeometry(strip, thickness, size - strip * 2).translate(-half + strip / 2, 0, 0),
  ];
  const merged = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Static scenery of one arena: wall blocks, border, wrap gates and portals. */
export class ArenaView {
  readonly group = new Group();
  private readonly walls: InstancedMesh;
  private readonly caps: InstancedMesh;
  private readonly wallMat: MeshStandardMaterial;
  private readonly capMat: MeshBasicMaterial;
  private readonly curtain: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  private readonly portals: Array<{ disc: Mesh<CircleGeometry, ShaderMaterial>; ring: Mesh; x: number; z: number; color: Color }> = [];
  readonly portalSpots: Array<{ x: number; z: number; color: Color }> = [];

  constructor(readonly arena: Arena, shadows: boolean) {
    const W = arena.width;
    const H = arena.height;
    const cells: Array<[number, number, boolean]> = [];
    for (let i = 0; i < arena.size; i++) if (arena.blocks[i]) cells.push([arena.cx(i), arena.cy(i), false]);
    if (!arena.wrap) {
      for (let x = -1; x <= W; x++) {
        cells.push([x, -1, true]);
        cells.push([x, H, true]);
      }
      for (let y = 0; y < H; y++) {
        cells.push([-1, y, true]);
        cells.push([W, y, true]);
      }
    }

    this.wallMat = new MeshStandardMaterial({ color: 0x555555, roughness: 0.3, metalness: 0.7 });
    this.capMat = new MeshBasicMaterial({ color: 0xffffff });
    const block = new RoundedBoxGeometry(0.94, WALL_HEIGHT, 0.94, 3, 0.1);
    this.walls = new InstancedMesh(block, this.wallMat, Math.max(1, cells.length));
    this.caps = new InstancedMesh(capGeometry(0.9, 0.07, 0.05), this.capMat, Math.max(1, cells.length));
    const m = new Matrix4();
    const p = new Vector3();
    cells.forEach(([x, y, border], i) => {
      p.set(x - W / 2 + 0.5, WALL_HEIGHT / 2, y - H / 2 + 0.5);
      m.makeTranslation(p.x, border ? WALL_HEIGHT / 2 - 0.08 : p.y, p.z);
      this.walls.setMatrixAt(i, m);
      m.makeTranslation(p.x, (border ? WALL_HEIGHT - 0.08 : WALL_HEIGHT) + 0.005, p.z);
      this.caps.setMatrixAt(i, m);
    });
    this.walls.count = cells.length;
    this.caps.count = cells.length;
    this.walls.castShadow = shadows;
    this.walls.receiveShadow = shadows;
    this.group.add(this.walls, this.caps);

    if (arena.wrap) this.curtain = this.buildCurtain();
    if (this.curtain) this.group.add(this.curtain);

    arena.portals.forEach(([a, b], k) => {
      const color = new Color(PORTAL_COLORS[k % PORTAL_COLORS.length]);
      for (const c of [a, b]) {
        const x = arena.cx(c) - W / 2 + 0.5;
        const z = arena.cy(c) - H / 2 + 0.5;
        const disc = new Mesh(
          new CircleGeometry(0.5, 48),
          new ShaderMaterial({
            transparent: true,
            depthWrite: false,
            blending: AdditiveBlending,
            uniforms: { uTime: { value: 0 }, uColor: { value: color.clone().multiplyScalar(1.6) }, uSeed: { value: k * 1.7 + (c === a ? 0 : 3.1) } },
            vertexShader: /* glsl */ `
              varying vec2 vUv;
              void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: /* glsl */ `
              uniform float uTime;
              uniform vec3 uColor;
              uniform float uSeed;
              varying vec2 vUv;
              void main() {
                vec2 p = vUv - 0.5;
                float r = length(p) * 2.0;
                float a = atan(p.y, p.x);
                float swirl = 0.5 + 0.5 * sin(a * 3.0 + r * 10.0 - uTime * 5.0 + uSeed);
                float core = smoothstep(1.0, 0.0, r);
                float rim = smoothstep(0.75, 0.95, r) * smoothstep(1.0, 0.95, r);
                float v = core * (0.25 + 0.75 * swirl) * 0.9 + rim * 1.5;
                gl_FragColor = vec4(uColor * v, v);
              }`,
          }),
        );
        disc.rotation.x = -Math.PI / 2;
        disc.position.set(x, 0.025, z);
        const ring = new Mesh(new TorusGeometry(0.44, 0.035, 8, 48), new MeshBasicMaterial({ color: color.clone().multiplyScalar(2.2) }));
        ring.position.set(x, 0.32, z);
        ring.rotation.x = Math.PI / 2;
        this.group.add(disc, ring);
        this.portals.push({ disc, ring, x, z, color });
        this.portalSpots.push({ x, z, color });
      }
    });
  }

  /** Shimmering curtains on open edges of a wrapping arena show where snakes pass through. */
  private buildCurtain(): Mesh<BufferGeometry, ShaderMaterial> | null {
    const A = this.arena;
    const W = A.width;
    const H = A.height;
    const pos: number[] = [];
    const uv: number[] = [];
    const h = 0.75;
    const quad = (x0: number, z0: number, x1: number, z1: number, u0: number) => {
      pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, 0, z0, x1, h, z1, x0, h, z0);
      uv.push(u0, 0, u0 + 1, 0, u0 + 1, 1, u0, 0, u0 + 1, 1, u0, 1);
    };
    for (let x = 0; x < W; x++) {
      const X0 = x - W / 2;
      if (!A.blocks[A.idx(x, 0)]) quad(X0, -H / 2, X0 + 1, -H / 2, x);
      if (!A.blocks[A.idx(x, H - 1)]) quad(X0, H / 2, X0 + 1, H / 2, x);
    }
    for (let y = 0; y < H; y++) {
      const Z0 = y - H / 2;
      if (!A.blocks[A.idx(0, y)]) quad(-W / 2, Z0, -W / 2, Z0 + 1, y);
      if (!A.blocks[A.idx(W - 1, y)]) quad(W / 2, Z0, W / 2, Z0 + 1, y);
    }
    if (!pos.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    return new Mesh(
      g,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uColor: { value: new Color() } },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uColor;
          varying vec2 vUv;
          void main() {
            float fade = pow(1.0 - vUv.y, 2.2);
            float bands = 0.55 + 0.45 * sin(vUv.x * 2.2 - uTime * 2.4);
            float scan = 0.5 + 0.5 * sin(vUv.y * 40.0 - uTime * 6.0);
            float a = fade * (0.35 * bands + 0.15 * scan);
            gl_FragColor = vec4(uColor * a, a);
          }`,
      }),
    );
  }

  setTheme(t: Theme): void {
    this.wallMat.color.set(t.wall);
    this.wallMat.metalness = t.wallMetal;
    this.wallMat.roughness = t.wallRough;
    this.wallMat.emissive.set(t.wallGlow).multiplyScalar(0.06);
    this.capMat.color.set(t.wallGlow).multiplyScalar(1.7);
    if (this.curtain) this.curtain.material.uniforms.uColor.value.set(t.accent).multiplyScalar(1.4);
  }

  update(time: number): void {
    if (this.curtain) this.curtain.material.uniforms.uTime.value = time;
    for (const p of this.portals) {
      p.disc.material.uniforms.uTime.value = time;
      p.ring.rotation.z = time * 1.5;
      p.ring.position.y = 0.3 + Math.sin(time * 2.2 + p.x) * 0.06;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      (mesh.material as { dispose?: () => void } | undefined)?.dispose?.();
    });
  }
}
