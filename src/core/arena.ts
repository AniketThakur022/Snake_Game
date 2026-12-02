/** Grid directions. Screen "up" is -y. */
export type Dir = 0 | 1 | 2 | 3;
export const UP: Dir = 0;
export const RIGHT: Dir = 1;
export const DOWN: Dir = 2;
export const LEFT: Dir = 3;
export const DIRS: readonly Dir[] = [UP, RIGHT, DOWN, LEFT];
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

export function opposite(d: Dir): Dir {
  return ((d + 2) & 3) as Dir;
}

/**
 * ASCII arena description.
 *  '#' wall block       '.' floor
 *  '@' player head      '1'..'3' rival heads
 *  'A'..'D' portal pairs (each letter appears exactly twice)
 * Without `wrap`, leaving the grid is a crash. With `wrap`, the snake
 * re-enters on the opposite side; '#' cells on the edge act as walls.
 */
export interface ArenaDef {
  id: string;
  name: string;
  wrap: boolean;
  map: readonly string[];
  playerDir?: Dir;
  rivalDirs?: readonly Dir[];
  blurb?: string;
}

export interface StartPos {
  cell: number;
  dir: Dir;
}

export type LinkKind = 'adjacent' | 'wrap' | 'portal';

export interface LinkInfo {
  kind: LinkKind;
  dir: Dir;
}

export class Arena {
  readonly id: string;
  readonly name: string;
  readonly blurb: string;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly wrap: boolean;
  /** 1 where a static wall block sits. */
  readonly blocks: Uint8Array;
  /** Partner cell for portal cells, -1 elsewhere. */
  readonly portalPartner: Int32Array;
  readonly portals: Array<[number, number]> = [];
  readonly playerStart: StartPos;
  readonly rivalStarts: StartPos[] = [];
  /** Number of non-wall, non-portal cells. */
  readonly floorCount: number;

  constructor(def: ArenaDef) {
    const rows = def.map;
    if (rows.length === 0) throw new Error(`Arena ${def.id}: empty map`);
    const width = rows[0].length;
    for (const r of rows) {
      if (r.length !== width) throw new Error(`Arena ${def.id}: ragged row "${r}"`);
    }
    this.id = def.id;
    this.name = def.name;
    this.blurb = def.blurb ?? '';
    this.width = width;
    this.height = rows.length;
    this.size = width * rows.length;
    this.wrap = def.wrap;
    this.blocks = new Uint8Array(this.size);
    this.portalPartner = new Int32Array(this.size).fill(-1);

    let player = -1;
    const rivals: Array<{ n: number; cell: number }> = [];
    const portalCells = new Map<string, number[]>();

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < width; x++) {
        const ch = rows[y][x];
        const i = y * width + x;
        if (ch === '#') this.blocks[i] = 1;
        else if (ch === '@') player = i;
        else if (ch >= '1' && ch <= '9') rivals.push({ n: Number(ch), cell: i });
        else if (ch >= 'A' && ch <= 'Z') {
          const list = portalCells.get(ch) ?? [];
          list.push(i);
          portalCells.set(ch, list);
        } else if (ch !== '.') throw new Error(`Arena ${def.id}: unknown tile "${ch}"`);
      }
    }
    if (player < 0) throw new Error(`Arena ${def.id}: missing player start`);
    this.playerStart = { cell: player, dir: def.playerDir ?? RIGHT };
    rivals.sort((a, b) => a.n - b.n);
    rivals.forEach((r, k) => this.rivalStarts.push({ cell: r.cell, dir: def.rivalDirs?.[k] ?? LEFT }));

    for (const [letter, cells] of portalCells) {
      if (cells.length !== 2) throw new Error(`Arena ${def.id}: portal ${letter} needs exactly 2 cells`);
      const [a, b] = cells;
      this.portalPartner[a] = b;
      this.portalPartner[b] = a;
      this.portals.push([a, b]);
    }

    let floor = 0;
    for (let i = 0; i < this.size; i++) if (!this.blocks[i] && this.portalPartner[i] < 0) floor++;
    this.floorCount = floor;
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  cx(i: number): number {
    return i % this.width;
  }

  cy(i: number): number {
    return (i / this.width) | 0;
  }

  /** Neighbouring cell in direction d (wrapping if enabled), or -1 when off-grid. Ignores portals. */
  neighbor(i: number, d: Dir): number {
    let x = (i % this.width) + DX[d];
    let y = ((i / this.width) | 0) + DY[d];
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
      if (!this.wrap) return -1;
      x = (x + this.width) % this.width;
      y = (y + this.height) % this.height;
    }
    return y * this.width + x;
  }

  /** Movement step. A snake standing in a portal leaves through its partner. */
  step(i: number, d: Dir): number {
    const p = this.portalPartner[i];
    return this.neighbor(p >= 0 ? p : i, d);
  }

  isPortal(i: number): boolean {
    return this.portalPartner[i] >= 0;
  }

  /** How a snake travelled from `from` to `to` in one step (used to draw wraps and portals). */
  link(from: number, to: number): LinkInfo | null {
    for (const d of DIRS) {
      if (this.step(from, d) !== to) continue;
      if (this.portalPartner[from] >= 0) return { kind: 'portal', dir: d };
      const dx = Math.abs(this.cx(from) - this.cx(to));
      const dy = Math.abs(this.cy(from) - this.cy(to));
      return { kind: dx + dy === 1 ? 'adjacent' : 'wrap', dir: d };
    }
    return null;
  }

  /** Shortest path lengths from `from` over cells where `blocked` is 0 (BFS, honours wrap and portals). */
  distances(from: number, blocked: Uint8Array, out?: Int32Array): Int32Array {
    const dist = out ?? new Int32Array(this.size);
    dist.fill(-1);
    const queue = new Int32Array(this.size);
    let head = 0;
    let tail = 0;
    dist[from] = 0;
    queue[tail++] = from;
    while (head < tail) {
      const c = queue[head++];
      for (const d of DIRS) {
        const n = this.step(c, d);
        if (n < 0 || dist[n] >= 0 || blocked[n]) continue;
        dist[n] = dist[c] + 1;
        queue[tail++] = n;
      }
    }
    return dist;
  }
}
