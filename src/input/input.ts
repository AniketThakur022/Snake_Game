import { DOWN, LEFT, RIGHT, UP, type Dir } from '../core/arena';

export type InputAction =
  | { type: 'dir'; dir: Dir }
  | { type: 'pause' }
  | { type: 'confirm' }
  | { type: 'back' }
  | { type: 'mute' }
  | { type: 'restart' }
  /** Menu focus movement (arrow keys / D-pad outside gameplay). */
  | { type: 'nav'; dir: Dir };

const KEY_DIRS: Record<string, Dir> = {
  ArrowUp: UP,
  KeyW: UP,
  Digit8: UP,
  Numpad8: UP,
  ArrowDown: DOWN,
  KeyS: DOWN,
  Digit2: DOWN,
  Numpad2: DOWN,
  ArrowLeft: LEFT,
  KeyA: LEFT,
  Digit4: LEFT,
  Numpad4: LEFT,
  ArrowRight: RIGHT,
  KeyD: RIGHT,
  Digit6: RIGHT,
  Numpad6: RIGHT,
};

/**
 * Keyboard (arrows, WASD and the 2/4/6/8 keypad layout), swipes, an optional
 * on-screen pad and gamepads all feed the same action stream.
 */
export class Input {
  onAction: (a: InputAction) => void = () => undefined;
  /** When false, directions are not emitted (menus keep their own controls). */
  gameplay = false;
  private touchStart: { x: number; y: number; id: number } | null = null;
  private padPrev: boolean[] = [];
  private stickDir: Dir | null = null;

  constructor(surface: HTMLElement) {
    window.addEventListener('keydown', (e) => this.onKey(e));
    surface.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false });
    surface.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
    surface.addEventListener('touchend', () => (this.touchStart = null));
    surface.addEventListener('touchcancel', () => (this.touchStart = null));
  }

  private emit(a: InputAction): void {
    this.onAction(a);
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    const dir = KEY_DIRS[e.code];
    if (dir !== undefined && this.gameplay) {
      e.preventDefault();
      if (!e.repeat) this.emit({ type: 'dir', dir });
      return;
    }
    if (dir !== undefined && e.code.startsWith('Arrow')) {
      e.preventDefault();
      this.emit({ type: 'nav', dir });
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case 'Escape':
      case 'KeyP':
        e.preventDefault();
        this.emit({ type: e.code === 'Escape' ? 'back' : 'pause' });
        break;
      case 'Space':
        if (this.gameplay) {
          e.preventDefault();
          this.emit({ type: 'pause' });
        }
        break;
      case 'KeyM':
        this.emit({ type: 'mute' });
        break;
      case 'KeyR':
        this.emit({ type: 'restart' });
        break;
      default:
        break;
    }
  }

  private onTouchStart(e: TouchEvent): void {
    if (!this.gameplay) return;
    const t = e.changedTouches[0];
    this.touchStart = { x: t.clientX, y: t.clientY, id: t.identifier };
    e.preventDefault();
  }

  private onTouchMove(e: TouchEvent): void {
    if (!this.gameplay || !this.touchStart) return;
    e.preventDefault();
    let t: Touch | null = null;
    for (const c of Array.from(e.changedTouches)) if (c.identifier === this.touchStart.id) t = c;
    if (!t) return;
    const dx = t.clientX - this.touchStart.x;
    const dy = t.clientY - this.touchStart.y;
    const min = Math.max(18, Math.min(window.innerWidth, window.innerHeight) * 0.035);
    if (Math.abs(dx) < min && Math.abs(dy) < min) return;
    const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? RIGHT : LEFT) : dy > 0 ? DOWN : UP;
    this.emit({ type: 'dir', dir });
    // Chain swipes without lifting the finger.
    this.touchStart = { x: t.clientX, y: t.clientY, id: t.identifier };
  }

  /** Called by the on-screen pad. */
  press(dir: Dir): void {
    if (this.gameplay) this.emit({ type: 'dir', dir });
  }

  private gamepadsBlocked = false;

  /** Polls gamepads once per frame (D-pad, left stick, Start, A, B). */
  pollGamepads(): void {
    if (this.gamepadsBlocked) return;
    let pads: ReadonlyArray<Gamepad | null> = [];
    try {
      pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    } catch {
      // Sandboxed frames may forbid the Gamepad API.
      this.gamepadsBlocked = true;
      return;
    }
    const pad = Array.from(pads).find((p) => p && p.connected);
    if (!pad) return;
    const pressed = pad.buttons.map((b) => b.pressed);
    const edge = (i: number) => pressed[i] && !this.padPrev[i];
    if (!this.gameplay) {
      if (edge(12)) this.emit({ type: 'nav', dir: UP });
      if (edge(13)) this.emit({ type: 'nav', dir: DOWN });
      if (edge(14)) this.emit({ type: 'nav', dir: LEFT });
      if (edge(15)) this.emit({ type: 'nav', dir: RIGHT });
    } else {
      if (edge(12)) this.emit({ type: 'dir', dir: UP });
      if (edge(13)) this.emit({ type: 'dir', dir: DOWN });
      if (edge(14)) this.emit({ type: 'dir', dir: LEFT });
      if (edge(15)) this.emit({ type: 'dir', dir: RIGHT });
      const [ax = 0, ay = 0] = pad.axes;
      let stick: Dir | null = null;
      if (Math.max(Math.abs(ax), Math.abs(ay)) > 0.55) stick = Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? RIGHT : LEFT) : ay > 0 ? DOWN : UP;
      if (stick !== null && stick !== this.stickDir) this.emit({ type: 'dir', dir: stick });
      this.stickDir = stick;
    }
    if (edge(9)) this.emit({ type: 'pause' });
    if (edge(0)) this.emit({ type: 'confirm' });
    if (edge(1)) this.emit({ type: 'back' });
    this.padPrev = pressed;
  }
}
