import { Color, HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** Lens finish: chromatic fringe, vignette, film grain and full-screen flashes. */
const FinishShader = {
  name: 'FinishShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.55 },
    uAberration: { value: 0.0025 },
    uGrain: { value: 0.025 },
    uResolution: { value: new Vector2(1, 1) },
    uFlash: { value: 0 },
    uFlashColor: { value: new Color(1, 0.2, 0.2) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uAberration;
    uniform float uGrain;
    uniform vec2 uResolution;
    uniform float uFlash;
    uniform vec3 uFlashColor;
    varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * uAberration * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;
      col *= 1.0 - uVignette * smoothstep(0.08, 0.6, r2);
      float n = fract(sin(dot(vUv * uResolution + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * uGrain * (0.4 + col);
      col += uFlashColor * uFlash;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export class Post {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  private readonly finish: ShaderPass;
  private flash = 0;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera, msaa: number, bloom: boolean) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: HalfFloatType, samples: msaa });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    // Threshold above 1 so only HDR emissives (orbs, neon caps, grid) bloom, not lit surfaces.
    this.bloom = new UnrealBloomPass(new Vector2(size.x / 2, size.y / 2), 0.7, 0.42, 1.0);
    this.bloom.enabled = bloom;
    this.composer.addPass(this.bloom);
    this.finish = new ShaderPass(FinishShader);
    this.composer.addPass(this.finish);
    this.composer.addPass(new OutputPass());
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.finish.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  setBloom(strength: number): void {
    this.bloom.strength = strength * 0.75;
  }

  flashScreen(color: Color, amount: number): void {
    this.finish.uniforms.uFlashColor.value.copy(color);
    this.flash = Math.max(this.flash, amount);
  }

  render(dt: number, time: number): void {
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.finish.uniforms.uFlash.value = this.flash;
    this.finish.uniforms.uTime.value = time;
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
    this.bloom.dispose();
  }
}
