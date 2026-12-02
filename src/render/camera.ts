import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraMode } from '../core/progress';

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Frames the arena for any screen shape, follows the action gently and shakes on impact. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(40, 1, 0.1, 600);
  mode: CameraMode = 'cinematic';
  orbit = false;
  private w = 24;
  private h = 18;
  private dist = 30;
  private elevation = 1;
  private trauma = 0;
  private introT = 1;
  private orbitAngle = 0;
  private readonly focus = new Vector3();
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  private readonly look = new Vector3();

  setArena(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.refit();
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.refit();
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.refit();
  }

  /** Sweep in from above when a stage starts. */
  intro(): void {
    this.introT = 0;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  private elevationFor(): number {
    const portrait = this.camera.aspect < 0.9;
    if (this.mode === 'top') return (86 * Math.PI) / 180;
    return ((portrait ? 70 : 57) * Math.PI) / 180;
  }

  /** Smallest distance at which the whole arena (plus a margin) is on screen. */
  private refit(): void {
    this.elevation = this.elevationFor();
    const cam = this.camera;
    const mx = this.w / 2 + 1.4;
    const mz = this.h / 2 + 1.4;
    const corners = [
      [-mx, 0, -mz], [mx, 0, -mz], [-mx, 0, mz], [mx, 0, mz],
      [-mx, 1, -mz], [mx, 1, -mz],
    ];
    let lo = 4;
    let hi = 400;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      this.place(cam, mid, this.elevation, 0, 0, 0);
      cam.updateMatrixWorld(true);
      let ok = true;
      for (const [x, y, z] of corners) {
        this.tmp.set(x, y, z).project(cam);
        if (Math.abs(this.tmp.x) > 0.95 || this.tmp.y > 0.8 || this.tmp.y < -0.93 || this.tmp.z > 1) {
          ok = false;
          break;
        }
      }
      if (ok) hi = mid;
      else lo = mid;
    }
    this.dist = hi;
  }

  private place(cam: PerspectiveCamera, dist: number, elev: number, yaw: number, fx: number, fz: number): void {
    const horiz = Math.cos(elev) * dist;
    cam.position.set(fx + Math.sin(yaw) * horiz, Math.sin(elev) * dist, fz + Math.cos(yaw) * horiz);
    // Aim slightly below centre so the far edge clears the HUD.
    this.look.set(fx, 0, fz - (this.mode === 'top' ? 0.6 : 0.2));
    cam.lookAt(this.look);
  }

  update(dt: number, time: number, head: Vector3 | null): void {
    if (this.introT < 1) this.introT = Math.min(1, this.introT + dt / 1.6);
    const k = easeOut(this.introT);

    this.desired.set(0, 0, 0);
    if (head && !this.orbit) this.desired.set(head.x * 0.08, 0, head.z * 0.08);
    const follow = 1 - Math.exp(-dt * 2.5);
    this.focus.lerp(this.desired, follow);

    let yaw = 0;
    let dist = this.dist;
    let elev = this.elevation;
    if (this.orbit) {
      this.orbitAngle += dt * 0.07;
      yaw = Math.sin(this.orbitAngle) * 0.55;
      dist *= 1.12;
      elev = Math.max(0.7, elev - 0.12) + Math.sin(time * 0.15) * 0.04;
    }
    yaw += (1 - k) * 0.9;
    dist *= 1 + (1 - k) * 0.7;
    elev = Math.min(1.5, elev + (1 - k) * 0.25);

    this.place(this.camera, dist, elev, yaw, this.focus.x, this.focus.z);

    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * 0.45;
      this.camera.position.x += s * Math.sin(time * 41.3);
      this.camera.position.y += s * Math.sin(time * 37.1 + 1.3) * 0.6;
      this.camera.position.z += s * Math.sin(time * 33.7 + 2.1);
      this.camera.rotation.z += s * 0.04 * Math.sin(time * 29.9);
      this.trauma = Math.max(0, this.trauma - dt * 1.7);
    }
  }
}
