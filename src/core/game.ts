import { Arena, DIRS, opposite, RIGHT, type Dir, type StartPos } from './arena';
import { aiDecide, createBrain, type AiBrain } from './ai';
import { Rng } from './rng';

export type ObjectiveKind = 'score' | 'grow' | 'survive' | 'race' | 'endless';

export interface ObjectiveSpec {
  kind: ObjectiveKind;
  /** Seconds. 0 means no clock (endless). */
  timeLimit: number;
  /** grow: length to reach. race: food needed to win. */
  target: number;
  /**
   * Score thresholds for one, two and three stars. For score attack the first
   * threshold is the clear line; for other objectives clearing gives one star.
   */
  stars: readonly [number, number, number];
}

export interface SpeedSpec {
  /** Cells per second at the start. */
  base: number;
  /** Added per food the player eats. */
  perFood: number;
  /** Added per second survived. */
  perSecond: number;
  max: number;
}

export interface HazardSpec {
  /** Seconds between new warning markers. */
  interval: number;
  /** Seconds a marker blinks before it becomes a wall. */
  warn: number;
  /** Most hazard walls on the field at once. */
  max: number;
}

export interface GameConfig {
  arena: Arena;
  objective: ObjectiveSpec;
  speed: SpeedSpec;
  rivals: number;
  rivalSkill: number;
  /** Seconds before a crashed rival returns; 0 = never. */
  rivalRespawn: number;
  foodCount: number;
  /** Spawn a bonus gem after every N player food (0 = never). */
  bonusEvery: number;
  bonusDuration: number;
  hazards: HazardSpec | null;
  startLength: number;
  /** Multiplies every point award (arcade uses it to reward harder difficulties). */
  pointScale: number;
  seed: number;
  /** When set, the player snake is steered by the AI at this skill (attract mode, tests). */
  autopilot: number | null;
}

export const FOOD_POINTS = 10;
export const MAX_COMBO = 5;
export const BONUS_BASE = 50;
export const BONUS_RANGE = 100;
export const TIME_BONUS_PER_SEC = 10;
export const SURVIVE_BONUS = 250;

export type DeathCause = 'wall' | 'self' | 'snake' | 'headon' | 'hazard';

export type EndReason = 'timeUp' | 'goal' | 'crashed' | 'rivalWon' | 'survived' | 'outOfTime';

export interface GameResult {
  success: boolean;
  reason: EndReason;
  score: number;
  stars: number;
  foodPoints: number;
  bonusPoints: number;
  timeBonus: number;
  clearBonus: number;
  food: number;
  length: number;
  time: number;
  bestStreak: number;
  /** Placement among all snakes by food eaten (1 = first). */
  rank: number;
  rivalFood: number[];
  deathCause: DeathCause | null;
}

export type GameEvent =
  | { type: 'eat'; snake: number; cell: number; points: number; streak: number }
  | { type: 'bonus'; snake: number; cell: number; points: number }
  | { type: 'bonusSpawn'; cell: number; duration: number }
  | { type: 'bonusExpire'; cell: number }
  | { type: 'foodSpawn'; cell: number }
  | { type: 'die'; snake: number; cause: DeathCause; body: number[] }
  | { type: 'respawn'; snake: number }
  | { type: 'teleport'; snake: number; from: number; to: number }
  | { type: 'hazardWarn'; cell: number }
  | { type: 'hazardSolid'; cell: number }
  | { type: 'comboBreak'; snake: number }
  | { type: 'end'; result: GameResult };

export interface Food {
  cell: number;
  /** Tick on which it appeared. */
  born: number;
}

export interface Bonus {
  cell: number;
  spawnTime: number;
  expires: number;
}

export class Snake {
  body: number[] = [];
  /** Cell the tail left on the last tick (equals the tail when the snake grew). */
  prevTail = -1;
  dir: Dir = RIGHT;
  queue: Dir[] = [];
  grow = 0;
  alive = true;
  respawnIn = 0;
  food = 0;
  score = 0;
  foodPoints = 0;
  bonusPoints = 0;
  streak = 0;
  bestStreak = 0;
  comboLeft = 0;
  comboWindow = 1;
  deaths = 0;
  /** Tick of the last meal (AI snakes pause briefly after eating). */
  lastMeal = 0;
  /** Next head cell chosen during the current tick. */
  next = -1;
  ateThisTick = false;

  constructor(
    readonly id: number,
    readonly isPlayer: boolean,
    readonly brain: AiBrain | null,
  ) {}

  get head(): number {
    return this.body[0];
  }

  get length(): number {
    return this.body.length;
  }
}

export function computeStars(o: ObjectiveSpec, score: number, success: boolean): number {
  if (!success || o.kind === 'endless') return 0;
  const [s1, s2, s3] = o.stars;
  if (o.kind === 'score') return score >= s3 ? 3 : score >= s2 ? 2 : score >= s1 ? 1 : 0;
  return score >= s3 ? 3 : score >= s2 ? 2 : 1;
}

export class Game {
  readonly arena: Arena;
  readonly rng: Rng;
  readonly snakes: Snake[] = [];
  readonly player: Snake;
  foods: Food[] = [];
  bonus: Bonus | null = null;
  /** Walls plus solidified hazards. */
  readonly staticBlocked: Uint8Array;
  readonly hazardSolid: Uint8Array;
  /** Warning cells -> time they solidify. */
  readonly hazardWarn = new Map<number, number>();
  hazardCount = 0;
  time = 0;
  ticks = 0;
  acc = 0;
  over = false;
  result: GameResult | null = null;

  private events: GameEvent[] = [];
  private nextHazard = Infinity;
  private readonly occ: Uint16Array;
  private readonly occupied: Uint8Array;
  private readonly distBuf: Int32Array;
  private readonly cellBuf: Int32Array;

  constructor(readonly cfg: GameConfig) {
    const A = cfg.arena;
    this.arena = A;
    this.rng = new Rng(cfg.seed);
    this.staticBlocked = new Uint8Array(A.blocks);
    this.hazardSolid = new Uint8Array(A.size);
    this.occ = new Uint16Array(A.size);
    this.occupied = new Uint8Array(A.size);
    this.distBuf = new Int32Array(A.size);
    this.cellBuf = new Int32Array(A.size);

    this.player = new Snake(0, true, cfg.autopilot != null ? createBrain(cfg.autopilot) : null);
    this.place(this.player, A.playerStart);
    this.snakes.push(this.player);
    const rivals = Math.min(cfg.rivals, A.rivalStarts.length);
    for (let k = 0; k < rivals; k++) {
      const r = new Snake(k + 1, false, createBrain(cfg.rivalSkill));
      this.place(r, A.rivalStarts[k]);
      this.snakes.push(r);
    }
    for (let i = 0; i < Math.max(1, cfg.foodCount); i++) this.spawnFood();
    if (cfg.hazards) this.nextHazard = cfg.hazards.interval;
  }

  // ---------------------------------------------------------------- queries

  get speed(): number {
    const s = this.cfg.speed;
    return Math.min(s.max, s.base + s.perFood * this.player.food + s.perSecond * this.time);
  }

  get interval(): number {
    return 1 / this.speed;
  }

  /** Fraction of the way to the next tick, for smooth rendering. */
  get alpha(): number {
    return Math.min(1, Math.max(0, this.acc / this.interval));
  }

  get rivals(): Snake[] {
    return this.snakes.filter((s) => !s.isPlayer);
  }

  timeLeft(): number {
    const lim = this.cfg.objective.timeLimit;
    return lim > 0 ? Math.max(0, lim - this.time) : Infinity;
  }

  /** Manhattan distance, shortest way round on wrapping arenas. */
  gridDistance(a: number, b: number): number {
    const A = this.arena;
    let dx = Math.abs(A.cx(a) - A.cx(b));
    let dy = Math.abs(A.cy(a) - A.cy(b));
    if (A.wrap) {
      dx = Math.min(dx, A.width - dx);
      dy = Math.min(dy, A.height - dy);
    }
    return dx + dy;
  }

  hasFood(cell: number): boolean {
    for (const f of this.foods) if (f.cell === cell) return true;
    return false;
  }

  /**
   * Cells an AI must treat as solid this tick: walls, hazards (solid or about
   * to be), and snake bodies except tails that will slide away.
   */
  fillBlocked(out: Uint8Array): Uint8Array {
    out.set(this.staticBlocked);
    for (const c of this.hazardWarn.keys()) out[c] = 1;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const n = s.grow > 0 ? s.body.length : s.body.length - 1;
      for (let i = 0; i < n; i++) out[s.body[i]] = 1;
    }
    return out;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ---------------------------------------------------------------- input

  queueTurn(d: Dir): void {
    const p = this.player;
    if (this.over || !p.alive || p.brain) return;
    const last = p.queue.length ? p.queue[p.queue.length - 1] : p.dir;
    if (d === last || d === opposite(last)) return;
    if (p.queue.length < 3) p.queue.push(d);
  }

  // ---------------------------------------------------------------- simulation

  update(dt: number): void {
    if (this.over) return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.time += dt;
    this.updateTimers(dt);
    if (this.over) return;
    this.acc += dt;
    let guard = 0;
    while (!this.over && this.acc >= this.interval && guard++ < 8) {
      this.acc -= this.interval;
      this.tick();
    }
    if (!this.over) this.checkClock();
  }

  tick(): void {
    if (this.over) return;
    const A = this.arena;
    this.ticks++;

    for (const s of this.snakes) {
      if (!s.alive) continue;
      s.ateThisTick = false;
      if (s.brain) s.dir = aiDecide(this, s, s.brain);
      else {
        while (s.queue.length) {
          const d = s.queue.shift()!;
          if (d !== opposite(s.dir) && d !== s.dir) {
            s.dir = d;
            break;
          }
        }
      }
    }

    const movers: Snake[] = [];
    const dying: Array<[Snake, DeathCause]> = [];
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const nh = A.step(s.head, s.dir);
      if (nh < 0 || A.blocks[nh]) dying.push([s, 'wall']);
      else if (this.hazardSolid[nh]) dying.push([s, 'hazard']);
      else {
        s.next = nh;
        movers.push(s);
      }
    }

    const occ = this.occ;
    occ.fill(0);
    for (const [s] of dying) for (const c of s.body) occ[c]++;
    for (const s of movers) {
      occ[s.next]++;
      const keep = s.grow > 0 ? s.body.length : s.body.length - 1;
      for (let i = 0; i < keep; i++) occ[s.body[i]]++;
    }

    const survivors: Snake[] = [];
    for (const s of movers) {
      if (occ[s.next] > 1) dying.push([s, this.classifyCrash(s, movers)]);
      else survivors.push(s);
    }

    for (const s of survivors) {
      const from = s.head;
      s.body.unshift(s.next);
      if (s.grow > 0) {
        s.grow--;
        s.prevTail = s.body[s.body.length - 1];
      } else {
        s.prevTail = s.body.pop()!;
      }
      if (A.isPortal(from)) this.emit({ type: 'teleport', snake: s.id, from, to: A.portalPartner[from] });
    }

    for (const [s, cause] of dying) this.kill(s, cause);

    for (const s of survivors) if (s.alive && !this.over) this.tryEat(s);

    for (const s of this.snakes) {
      if (!s.alive || s.ateThisTick || s.comboLeft <= 0) continue;
      s.comboLeft--;
      if (s.comboLeft === 0 && s.streak > 0) {
        s.streak = 0;
        this.emit({ type: 'comboBreak', snake: s.id });
      }
    }

    this.checkGoals();
  }

  // ---------------------------------------------------------------- internals

  private emit(e: GameEvent): void {
    this.events.push(e);
  }

  private place(s: Snake, start: StartPos): void {
    const A = this.arena;
    s.body = [];
    let c = start.cell;
    for (let i = 0; i < this.cfg.startLength; i++) {
      s.body.push(c);
      const n = A.neighbor(c, opposite(start.dir));
      if (n < 0) break;
      c = n;
    }
    s.prevTail = s.body[s.body.length - 1];
    s.dir = start.dir;
  }

  private classifyCrash(s: Snake, movers: Snake[]): DeathCause {
    const keep = s.grow > 0 ? s.body.length : s.body.length - 1;
    for (let i = 0; i < keep; i++) if (s.body[i] === s.next) return 'self';
    for (const m of movers) if (m !== s && m.next === s.next) return 'headon';
    return 'snake';
  }

  private kill(s: Snake, cause: DeathCause): void {
    if (!s.alive) return;
    s.alive = false;
    s.deaths++;
    s.streak = 0;
    s.comboLeft = 0;
    this.emit({ type: 'die', snake: s.id, cause, body: s.body.slice() });
    if (s.isPlayer) {
      const o = this.cfg.objective;
      if (o.kind === 'score') this.finish(this.player.score >= o.stars[0], 'crashed', cause);
      else if (o.kind === 'endless') this.finish(true, 'crashed', cause);
      else this.finish(false, 'crashed', cause);
    } else {
      s.body = [];
      s.grow = 0;
      s.queue = [];
      s.respawnIn = this.cfg.rivalRespawn > 0 ? this.cfg.rivalRespawn : Infinity;
      s.brain?.reset();
    }
  }

  private tryEat(s: Snake): void {
    const h = s.head;
    const fi = this.foods.findIndex((f) => f.cell === h);
    if (fi >= 0) {
      this.foods.splice(fi, 1);
      s.food++;
      s.grow += 1;
      s.ateThisTick = true;
      s.lastMeal = this.ticks;
      s.streak = s.comboLeft > 0 ? s.streak + 1 : 1;
      const mult = Math.min(s.streak, MAX_COMBO);
      s.bestStreak = Math.max(s.bestStreak, s.streak);
      const pts = Math.round(FOOD_POINTS * mult * this.cfg.pointScale);
      s.score += pts;
      s.foodPoints += pts;
      this.emit({ type: 'eat', snake: s.id, cell: h, points: pts, streak: mult });
      this.spawnFood();
      this.setComboWindow(s);
      if (s.isPlayer && this.cfg.bonusEvery > 0 && s.food % this.cfg.bonusEvery === 0 && !this.bonus) {
        this.spawnBonus();
      }
    }
    const b = this.bonus;
    if (b && b.cell === h) {
      const frac = Math.min(1, Math.max(0, (b.expires - this.time) / (b.expires - b.spawnTime)));
      const pts = Math.round(((BONUS_BASE + BONUS_RANGE * frac) * this.cfg.pointScale) / 5) * 5;
      s.score += pts;
      s.bonusPoints += pts;
      this.bonus = null;
      this.emit({ type: 'bonus', snake: s.id, cell: h, points: pts });
    }
  }

  /** Combo window: ticks to reach the nearest food on a direct route, plus slack. */
  private setComboWindow(s: Snake): void {
    const dist = this.arena.distances(s.head, this.staticBlocked, this.distBuf);
    let best = Infinity;
    for (const f of this.foods) {
      const d = dist[f.cell];
      if (d >= 0 && d < best) best = d;
    }
    if (!Number.isFinite(best)) best = Math.round((this.arena.width + this.arena.height) / 2);
    const w = best + 4 + Math.ceil(best * 0.35);
    s.comboWindow = w;
    s.comboLeft = w;
  }

  private buildOccupancy(): Uint8Array {
    const o = this.occupied;
    o.fill(0);
    for (const s of this.snakes) {
      if (!s.alive) continue;
      for (const c of s.body) o[c] = 1;
    }
    return o;
  }

  /** Empty floor: not a wall, hazard, portal, snake, food or bonus. */
  private isOpenFloor(c: number, occupied: Uint8Array): boolean {
    return (
      !this.staticBlocked[c] &&
      !this.hazardWarn.has(c) &&
      !this.arena.isPortal(c) &&
      !occupied[c] &&
      !this.hasFood(c) &&
      this.bonus?.cell !== c
    );
  }

  private randomFreeCell(): number {
    const occupied = this.buildOccupancy();
    let n = 0;
    for (let c = 0; c < this.arena.size; c++) if (this.isOpenFloor(c, occupied)) this.cellBuf[n++] = c;
    return n === 0 ? -1 : this.cellBuf[this.rng.int(n)];
  }

  private spawnFood(): void {
    const cell = this.randomFreeCell();
    if (cell < 0) return;
    this.foods.push({ cell, born: this.ticks });
    this.emit({ type: 'foodSpawn', cell });
  }

  private spawnBonus(): void {
    const cell = this.randomFreeCell();
    if (cell < 0) return;
    this.bonus = { cell, spawnTime: this.time, expires: this.time + this.cfg.bonusDuration };
    this.emit({ type: 'bonusSpawn', cell, duration: this.cfg.bonusDuration });
  }

  private updateTimers(dt: number): void {
    if (this.bonus && this.time >= this.bonus.expires) {
      this.emit({ type: 'bonusExpire', cell: this.bonus.cell });
      this.bonus = null;
    }

    for (const s of this.snakes) {
      if (s.alive || s.isPlayer || !Number.isFinite(s.respawnIn)) continue;
      s.respawnIn -= dt;
      if (s.respawnIn <= 0) this.tryRespawn(s);
    }

    const hz = this.cfg.hazards;
    if (hz) {
      if (this.time >= this.nextHazard) {
        this.nextHazard += hz.interval;
        if (this.hazardCount + this.hazardWarn.size < hz.max) this.spawnHazard(hz.warn);
      }
      const occupied = this.buildOccupancy();
      for (const [c, at] of this.hazardWarn) {
        if (this.time < at || occupied[c]) continue;
        this.hazardWarn.delete(c);
        this.hazardSolid[c] = 1;
        this.staticBlocked[c] = 1;
        this.hazardCount++;
        this.emit({ type: 'hazardSolid', cell: c });
      }
    }
  }

  private spawnHazard(warn: number): void {
    const A = this.arena;
    const occupied = this.buildOccupancy();
    for (let attempt = 0; attempt < 40; attempt++) {
      const c = this.rng.int(A.size);
      if (!this.isOpenFloor(c, occupied)) continue;
      if (this.snakes.some((s) => s.alive && this.gridDistance(s.head, c) < 4)) continue;
      if (DIRS.some((d) => {
        const n = A.neighbor(c, d);
        return n >= 0 && A.isPortal(n);
      })) continue;
      if (!this.staysConnected(c)) continue;
      this.hazardWarn.set(c, this.time + warn);
      this.emit({ type: 'hazardWarn', cell: c });
      return;
    }
  }

  /** Would the open floor still be one connected region with `c` walled off? */
  private staysConnected(c: number): boolean {
    const A = this.arena;
    const blocked = new Uint8Array(this.staticBlocked);
    for (const w of this.hazardWarn.keys()) blocked[w] = 1;
    blocked[c] = 1;
    let start = -1;
    let open = 0;
    for (let i = 0; i < A.size; i++) {
      if (blocked[i]) continue;
      open++;
      if (start < 0) start = i;
    }
    if (start < 0) return false;
    const dist = A.distances(start, blocked, this.distBuf);
    let reached = 0;
    for (let i = 0; i < A.size; i++) if (dist[i] >= 0) reached++;
    return reached === open;
  }

  private tryRespawn(s: Snake): boolean {
    const A = this.arena;
    const len = this.cfg.startLength;
    const occupied = this.buildOccupancy();
    const p = this.player.alive ? this.player.head : -1;
    for (let attempt = 0; attempt < 150; attempt++) {
      const c = this.rng.int(A.size);
      const d = DIRS[this.rng.int(4)];
      if (p >= 0 && this.gridDistance(c, p) < 7) continue;
      const cells: number[] = [];
      let cur = c;
      let ok = true;
      for (let i = 0; i < len; i++) {
        if (cur < 0 || !this.isOpenFloor(cur, occupied) || cells.includes(cur)) {
          ok = false;
          break;
        }
        cells.push(cur);
        cur = A.neighbor(cur, opposite(d));
      }
      let ahead = c;
      for (let i = 0; i < 4 && ok; i++) {
        ahead = A.neighbor(ahead, d);
        if (ahead < 0 || this.staticBlocked[ahead] || occupied[ahead] || A.isPortal(ahead) || this.hazardWarn.has(ahead)) {
          ok = false;
        }
      }
      if (!ok) continue;
      s.body = cells;
      s.prevTail = cells[cells.length - 1];
      s.dir = d;
      s.alive = true;
      s.grow = 0;
      s.respawnIn = 0;
      s.streak = 0;
      s.comboLeft = 0;
      s.lastMeal = this.ticks;
      s.brain?.reset();
      this.emit({ type: 'respawn', snake: s.id });
      return true;
    }
    return false;
  }

  private checkGoals(): void {
    if (this.over) return;
    const o = this.cfg.objective;
    const p = this.player;
    if (o.kind === 'grow' && p.alive && p.length + p.grow >= o.target) this.finish(true, 'goal');
    else if (o.kind === 'race') {
      if (p.alive && p.food >= o.target) this.finish(true, 'goal');
      else if (this.rivals.some((r) => r.food >= o.target)) this.finish(false, 'rivalWon');
    }
  }

  private checkClock(): void {
    const o = this.cfg.objective;
    if (o.timeLimit <= 0 || this.time < o.timeLimit) return;
    const p = this.player;
    switch (o.kind) {
      case 'score':
        this.finish(p.score >= o.stars[0], 'timeUp');
        break;
      case 'survive':
        this.finish(true, 'survived');
        break;
      case 'grow':
        this.finish(false, 'outOfTime');
        break;
      case 'race': {
        const best = Math.max(0, ...this.rivals.map((r) => r.food));
        this.finish(p.food > best, p.food > best ? 'timeUp' : 'outOfTime');
        break;
      }
      case 'endless':
        break;
    }
  }

  private finish(success: boolean, reason: EndReason, cause: DeathCause | null = null): void {
    if (this.over) return;
    this.over = true;
    const o = this.cfg.objective;
    const p = this.player;
    let timeBonus = 0;
    let clearBonus = 0;
    if (success) {
      if ((o.kind === 'grow' || o.kind === 'race') && o.timeLimit > 0) {
        timeBonus = Math.round(Math.floor(Math.max(0, o.timeLimit - this.time)) * TIME_BONUS_PER_SEC * this.cfg.pointScale);
      }
      if (o.kind === 'survive') clearBonus = Math.round(SURVIVE_BONUS * this.cfg.pointScale);
    }
    p.score += timeBonus + clearBonus;
    const rivalFood = this.rivals.map((r) => r.food);
    const rank = 1 + rivalFood.filter((f) => f > p.food).length;
    this.result = {
      success,
      reason,
      score: p.score,
      stars: computeStars(o, p.score, success),
      foodPoints: p.foodPoints,
      bonusPoints: p.bonusPoints,
      timeBonus,
      clearBonus,
      food: p.food,
      length: p.length,
      time: this.time,
      bestStreak: p.bestStreak,
      rank,
      rivalFood,
      deathCause: cause,
    };
    this.emit({ type: 'end', result: this.result });
  }
}
