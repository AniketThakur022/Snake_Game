import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import type { Theme } from './themes';

const NOISE = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i + vec3(0, 0, 0)), hash3(i + vec3(1, 0, 0)), f.x),
                   mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
                   mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise3(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return v;
  }
`;

/** Sky dome with nebula, twinkling stars, drifting dust and distant orbital rings. */
export class Sky {
  readonly group = new Group();
  private readonly dome: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly stars: Points<BufferGeometry, ShaderMaterial>;
  private readonly motes: Points<BufferGeometry, ShaderMaterial>;
  private readonly moteVel: Float32Array;
  private readonly rings: Mesh<TorusGeometry, MeshBasicMaterial>[] = [];
  private readonly half: { x: number; z: number };

  constructor(arenaW: number, arenaH: number, moteCount: number) {
    this.half = { x: arenaW * 0.75 + 6, z: arenaH * 0.75 + 6 };

    this.dome = new Mesh(
      new SphereGeometry(180, 48, 24),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        uniforms: {
          uTop: { value: new Color() },
          uHorizon: { value: new Color() },
          uBottom: { value: new Color() },
          uNebA: { value: new Color() },
          uNebB: { value: new Color() },
          uTime: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uTop;
          uniform vec3 uHorizon;
          uniform vec3 uBottom;
          uniform vec3 uNebA;
          uniform vec3 uNebB;
          uniform float uTime;
          varying vec3 vDir;
          ${NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;
            vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
                               : mix(uHorizon, uBottom, pow(clamp(-h, 0.0, 1.0), 0.45));
            float n = fbm(d * 2.2 + vec3(0.0, uTime * 0.004, uTime * 0.002));
            float n2 = fbm(d * 4.5 - vec3(uTime * 0.003, 0.0, 0.0));
            float up = smoothstep(-0.15, 0.35, h);
            col += uNebA * pow(max(n - 0.42, 0.0) * 2.2, 2.0) * 0.75 * up;
            col += uNebB * pow(max(n2 - 0.52, 0.0) * 2.6, 3.0) * 0.55 * up;
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.renderOrder = -100;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);

    // Stars on the upper part of the dome.
    const starCount = 1600;
    const sp = new Float32Array(starCount * 3);
    const ss = new Float32Array(starCount);
    const sph = new Float32Array(starCount);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random() * 2 - 1;
      const y = 0.05 + Math.abs(u) * 0.95;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      sp.set([Math.cos(a) * r * 160, y * 160, Math.sin(a) * r * 160], i * 3);
      ss[i] = Math.random() < 0.08 ? 2.6 + Math.random() * 2 : 0.9 + Math.random() * 1.4;
      sph[i] = Math.random() * 100;
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(sp, 3));
    sg.setAttribute('aSize', new BufferAttribute(ss, 1));
    sg.setAttribute('aPhase', new BufferAttribute(sph, 1));
    this.stars = new Points(
      sg,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uPixel: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute float aSize;
          attribute float aPhase;
          uniform float uTime;
          uniform float uPixel;
          varying float vA;
          void main() {
            vA = 0.55 + 0.45 * sin(uTime * (0.8 + fract(aPhase) * 2.5) + aPhase);
            gl_PointSize = aSize * uPixel;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying float vA;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(vec3(1.0, 0.97, 0.92) * a * a * vA, 1.0);
          }`,
      }),
    );
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -99;
    this.group.add(this.stars);

    // Dust motes drifting above the arena.
    const mp = new Float32Array(moteCount * 3);
    this.moteVel = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      mp.set([(Math.random() * 2 - 1) * this.half.x, 0.3 + Math.random() * 9, (Math.random() * 2 - 1) * this.half.z], i * 3);
      this.moteVel.set([(Math.random() - 0.5) * 0.25, 0.12 + Math.random() * 0.25, (Math.random() - 0.5) * 0.25], i * 3);
    }
    const mg = new BufferGeometry();
    mg.setAttribute('position', new BufferAttribute(mp, 3));
    this.motes = new Points(
      mg,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { uColor: { value: new Color() }, uScale: { value: 400 } },
        vertexShader: /* glsl */ `
          uniform float uScale;
          varying float vFade;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = 0.09 * uScale / -mv.z;
            vFade = smoothstep(0.2, 1.5, position.y) * (1.0 - smoothstep(6.0, 9.5, position.y));
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying float vFade;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(uColor * a * a * 0.55 * vFade, 1.0);
          }`,
      }),
    );
    this.motes.frustumCulled = false;
    this.group.add(this.motes);

    // Distant orbital rings for scale and depth.
    const specs = [
      { r: 34, tube: 0.16, tilt: [1.25, 0.2], speed: 0.03 },
      { r: 46, tube: 0.22, tilt: [1.45, -0.35], speed: -0.02 },
      { r: 60, tube: 0.3, tilt: [1.1, 0.6], speed: 0.012 },
    ];
    for (const s of specs) {
      const ring = new Mesh(
        new TorusGeometry(s.r, s.tube, 8, 160),
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      ring.rotation.set(s.tilt[0], s.tilt[1], 0);
      ring.position.y = -6;
      ring.userData.speed = s.speed;
      this.rings.push(ring);
      this.group.add(ring);
    }
  }

  setTheme(t: Theme): void {
    const u = this.dome.material.uniforms;
    u.uTop.value.set(t.skyTop);
    u.uHorizon.value.set(t.skyHorizon);
    u.uBottom.value.set(t.skyBottom);
    u.uNebA.value.set(t.nebulaA);
    u.uNebB.value.set(t.nebulaB);
    this.motes.material.uniforms.uColor.value.set(t.motes);
    const glow = new Color(t.accent);
    this.rings.forEach((r, i) => {
      r.material.color.copy(glow).multiplyScalar(i === 0 ? 1.6 : 0.9);
    });
  }

  setScale(pointScale: number, pixelRatio: number): void {
    this.motes.material.uniforms.uScale.value = pointScale;
    this.stars.material.uniforms.uPixel.value = pixelRatio;
  }

  update(time: number, dt: number): void {
    this.dome.material.uniforms.uTime.value = time;
    this.stars.material.uniforms.uTime.value = time;
    const pos = this.motes.geometry.getAttribute('position') as BufferAttribute;
    const p = pos.array as Float32Array;
    const v = this.moteVel;
    for (let i = 0; i < p.length; i += 3) {
      p[i] += v[i] * dt;
      p[i + 1] += v[i + 1] * dt;
      p[i + 2] += v[i + 2] * dt;
      if (p[i + 1] > 9.5) {
        p[i + 1] = 0.2;
        p[i] = (Math.random() * 2 - 1) * this.half.x;
        p[i + 2] = (Math.random() * 2 - 1) * this.half.z;
      }
    }
    pos.needsUpdate = true;
    for (const r of this.rings) r.rotation.z += (r.userData.speed as number) * dt;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      (m.material as { dispose?: () => void } | undefined)?.dispose?.();
    });
  }
}
