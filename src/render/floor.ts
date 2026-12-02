import {
  Color,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Vector2,
  Vector4,
  type Texture,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { Theme } from './themes';

const MAX_PULSES = 6;

/**
 * Arena floor: a lit, shadow-receiving surface with a neon grid, shockwave
 * pulses and (on higher quality) a blurred real-time reflection.
 */
export class Floor {
  readonly mesh: Mesh<PlaneGeometry, MeshStandardMaterial>;
  private reflector: Reflector | null = null;
  private readonly material: MeshStandardMaterial;
  private readonly uniforms = {
    uTime: { value: 0 },
    uSize: { value: new Vector2() },
    uGrid: { value: new Color() },
    uAccent: { value: new Color() },
    uGridStrength: { value: 0.5 },
    uWrap: { value: 0 },
    uPulses: { value: Array.from({ length: MAX_PULSES }, () => new Vector4(0, 0, -99, 0)) },
    uReflect: { value: 0.28 },
    tReflect: { value: null as Texture | null },
    uTexMatrix: { value: new Matrix4() },
  };
  private pulseIndex = 0;

  constructor(width: number, height: number, wrap: boolean, reflectionSize: Vector2 | null) {
    const geo = new PlaneGeometry(width + 70, height + 70, 1, 1);
    this.uniforms.uSize.value.set(width, height);
    this.uniforms.uWrap.value = wrap ? 1 : 0;
    this.material = new MeshStandardMaterial({ color: 0x0b0b0e, roughness: 0.62, metalness: 0.25 });
    if (reflectionSize) this.material.defines = { USE_FLOOR_REFLECTION: '' };
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform mat4 uTexMatrix;
          varying vec3 vFloorPos;
          varying vec4 vReflUv;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vFloorPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vReflUv = uTexMatrix * vec4(transformed, 1.0);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform vec2 uSize;
          uniform vec3 uGrid;
          uniform vec3 uAccent;
          uniform float uGridStrength;
          uniform float uWrap;
          uniform vec4 uPulses[${MAX_PULSES}];
          uniform float uReflect;
          uniform sampler2D tReflect;
          varying vec3 vFloorPos;
          varying vec4 vReflUv;
          float floorGrid(vec2 p, float w) {
            vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(1e-4));
            return 1.0 - min(min(g.x, g.y) / w, 1.0);
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 fp = vFloorPos.xz + uSize * 0.5;
          vec2 inBox = step(vec2(0.0), fp) * step(fp, uSize);
          float inside = inBox.x * inBox.y;
          vec2 outV = max(max(-fp, fp - uSize), vec2(0.0));
          float outDist = length(outV);
          float checker = mod(floor(fp.x) + floor(fp.y), 2.0);
          diffuseColor.rgb *= mix(0.45, 1.0 + 0.1 * checker, inside);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          {
            float line = floorGrid(fp, 1.15);
            float pulse = 0.0;
            for (int i = 0; i < ${MAX_PULSES}; i++) {
              vec4 P = uPulses[i];
              float t = uTime - P.z;
              if (t < 0.0 || t > 1.6 || P.w <= 0.0) continue;
              float d = distance(vFloorPos.xz, P.xy);
              float ring = exp(-pow((d - t * 10.0) * 1.3, 2.0)) * (1.0 - t / 1.6);
              pulse += ring * P.w;
            }
            pulse = min(pulse, 1.5);
            float gridMask = inside * uGridStrength + (1.0 - inside) * uGridStrength * 0.22 * exp(-outDist * 0.3);
            vec3 lineCol = mix(uGrid, uAccent, clamp(pulse, 0.0, 1.0));
            totalEmissiveRadiance += lineCol * line * (gridMask * 0.8 + pulse * 1.4);
            totalEmissiveRadiance += uAccent * pulse * 0.05 * inside;
            float sd = inside > 0.5 ? min(min(fp.x, fp.y), min(uSize.x - fp.x, uSize.y - fp.y)) : -outDist;
            float shimmer = 0.75 + 0.25 * sin(uTime * 3.0 + (fp.x + fp.y) * 0.6);
            float border = exp(-abs(sd) * 7.0) * mix(0.9, 1.6 * shimmer, uWrap);
            totalEmissiveRadiance += uAccent * border;
            #ifdef USE_FLOOR_REFLECTION
              vec4 ruv = vReflUv;
              vec3 refl = vec3(0.0);
              float bs = 0.006 * ruv.w;
              refl += textureProj(tReflect, ruv).rgb * 0.36;
              refl += textureProj(tReflect, ruv + vec4(bs, bs * 0.5, 0.0, 0.0)).rgb * 0.16;
              refl += textureProj(tReflect, ruv + vec4(-bs, -bs * 0.5, 0.0, 0.0)).rgb * 0.16;
              refl += textureProj(tReflect, ruv + vec4(-bs * 0.5, bs, 0.0, 0.0)).rgb * 0.16;
              refl += textureProj(tReflect, ruv + vec4(bs * 0.5, -bs, 0.0, 0.0)).rgb * 0.16;
              totalEmissiveRadiance += refl * uReflect * mix(0.25, 1.0, inside);
            #endif
          }`,
        );
    };
    this.mesh = new Mesh(geo, this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.receiveShadow = true;

    if (reflectionSize) {
      const r = new Reflector(geo, {
        textureWidth: Math.max(64, Math.floor(reflectionSize.x)),
        textureHeight: Math.max(64, Math.floor(reflectionSize.y)),
        clipBias: 0.003,
        multisample: 0,
      });
      // The reflector only renders the mirrored view; the floor material draws it.
      const reflMaterial = r.material as unknown as { uniforms: { textureMatrix: { value: Matrix4 } } };
      this.uniforms.uTexMatrix.value = reflMaterial.uniforms.textureMatrix.value;
      this.uniforms.tReflect.value = r.getRenderTarget().texture;
      (r.material as { dispose(): void }).dispose();
      r.material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      r.rotation.x = -Math.PI / 2;
      r.position.y = 0.001;
      r.renderOrder = -10;
      // Hide the floor itself while the mirrored view is drawn (it lies on the mirror plane).
      const mirror = r.onBeforeRender;
      r.onBeforeRender = (...args: Parameters<typeof mirror>) => {
        this.mesh.visible = false;
        try {
          mirror.apply(r, args);
        } finally {
          this.mesh.visible = true;
        }
      };
      this.reflector = r;
    }
  }

  /** Objects to add to the scene. */
  get objects(): Mesh[] {
    return this.reflector ? [this.reflector, this.mesh] : [this.mesh];
  }

  setTheme(t: Theme): void {
    this.material.color.set(t.floor);
    this.uniforms.uGrid.value.set(t.grid);
    this.uniforms.uAccent.value.set(t.accent);
    this.uniforms.uGridStrength.value = t.gridStrength;
  }

  pulse(x: number, z: number, strength: number, time: number): void {
    this.uniforms.uPulses.value[this.pulseIndex].set(x, z, time, strength);
    this.pulseIndex = (this.pulseIndex + 1) % MAX_PULSES;
  }

  update(time: number): void {
    this.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.reflector?.dispose();
  }
}
