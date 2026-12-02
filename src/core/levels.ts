import { Arena, DOWN, LEFT, RIGHT, UP, type ArenaDef, type Dir } from './arena';
import type { GameConfig, ObjectiveKind } from './game';

// ---------------------------------------------------------------- arenas

/** Small drawing helper so arenas can be described with symmetric shapes. */
class Painter {
  private g: string[][];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.g = Array.from({ length: h }, () => Array<string>(w).fill('.'));
  }

  set(x: number, y: number, ch: string): this {
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.g[y][x] = ch;
    return this;
  }

  rect(x: number, y: number, w: number, h: number, ch = '#'): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, ch);
    return this;
  }

  /** Rectangle plus its mirror images in all four quadrants. */
  quad(x: number, y: number, w: number, h: number): this {
    this.rect(x, y, w, h);
    this.rect(this.w - x - w, y, w, h);
    this.rect(x, this.h - y - h, w, h);
    this.rect(this.w - x - w, this.h - y - h, w, h);
    return this;
  }

  /** Rectangle plus its point reflection through the centre. */
  pair(x: number, y: number, w: number, h: number): this {
    this.rect(x, y, w, h);
    this.rect(this.w - x - w, this.h - y - h, w, h);
    return this;
  }

  clear(x: number, y: number, w = 1, h = 1): this {
    return this.rect(x, y, w, h, '.');
  }

  each(fn: (x: number, y: number) => string | null): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const ch = fn(x, y);
        if (ch) this.g[y][x] = ch;
      }
    }
    return this;
  }

  rows(): string[] {
    return this.g.map((r) => r.join(''));
  }
}

const W = 24;
const H = 18;

/** Standard start positions used by most arenas. */
function starts(p: Painter): Painter {
  return p.set(5, 8, '@').set(18, 9, '1').set(12, 3, '2').set(11, 14, '3');
}
const STD_RIVAL_DIRS: readonly Dir[] = [LEFT, DOWN, UP];

function def(
  id: string,
  name: string,
  wrap: boolean,
  p: Painter,
  blurb: string,
  playerDir: Dir = RIGHT,
  rivalDirs: readonly Dir[] = STD_RIVAL_DIRS,
): ArenaDef {
  return { id, name, wrap, map: p.rows(), playerDir, rivalDirs, blurb };
}

export const ARENA_DEFS: readonly ArenaDef[] = [
  def('horizon', 'Horizon', true, starts(new Painter(W, H)), 'Open field. Edges wrap around.'),
  def('proving', 'Proving Ground', false, starts(new Painter(W, H)), 'Walled square. Touch the edge and you are out.'),
  def('pillars', 'Four Pillars', false, starts(new Painter(W, H).quad(5, 3, 3, 3)), 'Four stone pillars break the lines.'),
  def(
    'crossroads',
    'Crossroads',
    true,
    new Painter(W, H)
      .rect(4, 8, 6, 2)
      .rect(14, 8, 6, 2)
      .rect(11, 2, 2, 4)
      .rect(11, 12, 2, 4)
      .set(6, 5, '@')
      .set(17, 12, '1')
      .set(16, 4, '2')
      .set(7, 13, '3'),
    'A broken cross in a wrapping field.',
    RIGHT,
    [LEFT, DOWN, UP],
  ),
  def(
    'gateway',
    'Gateway',
    true,
    starts(
      new Painter(W, H)
        .rect(0, 0, 10, 1)
        .rect(14, 0, 10, 1)
        .rect(0, 17, 10, 1)
        .rect(14, 17, 10, 1)
        .rect(0, 0, 1, 7)
        .rect(0, 11, 1, 7)
        .rect(23, 0, 1, 7)
        .rect(23, 11, 1, 7)
        .quad(6, 4, 2, 2),
    ),
    'Walls with four gates that wrap to the far side.',
  ),
  def(
    'parallels',
    'Parallels',
    false,
    new Painter(W, H)
      .rect(4, 5, 16, 1)
      .rect(4, 12, 16, 1)
      .set(5, 8, '@')
      .set(18, 9, '1')
      .set(20, 2, '2')
      .set(3, 15, '3'),
    'Two long rails split the arena into lanes.',
    RIGHT,
    [LEFT, LEFT, RIGHT],
  ),
  def(
    'vortex',
    'Vortex',
    false,
    new Painter(W, H)
      .rect(4, 4, 8, 1)
      .rect(18, 2, 1, 7)
      .rect(12, 13, 8, 1)
      .rect(5, 9, 1, 7)
      .set(9, 8, '@')
      .set(14, 9, '1')
      .set(13, 6, '2')
      .set(10, 11, '3'),
    'Four arms spin around the centre.',
    RIGHT,
    [LEFT, DOWN, UP],
  ),
  def(
    'chambers',
    'Chambers',
    false,
    new Painter(W, H)
      .rect(11, 0, 1, 18)
      .rect(0, 8, 24, 1)
      .clear(11, 3, 1, 2)
      .clear(11, 13, 1, 2)
      .clear(4, 8, 2, 1)
      .clear(17, 8, 2, 1)
      .set(6, 5, '@')
      .set(17, 12, '1')
      .set(19, 4, '2')
      .set(4, 13, '3'),
    'Four rooms joined by narrow doors.',
    RIGHT,
    [LEFT, DOWN, UP],
  ),
  def(
    'lattice',
    'Lattice',
    true,
    starts(new Painter(W, H).each((x, y) => (x % 4 === 2 && y % 4 === 2 ? '#' : null))),
    'A grid of posts. Edges wrap.',
  ),
  def(
    'wormhole',
    'Wormhole',
    false,
    new Painter(W, H)
      .rect(10, 8, 4, 2)
      .set(3, 3, 'A')
      .set(20, 14, 'A')
      .set(20, 3, 'B')
      .set(3, 14, 'B')
      .set(5, 8, '@')
      .set(18, 9, '1')
      .set(12, 4, '2')
      .set(11, 13, '3'),
    'Paired portals fold the corners together.',
  ),
  def(
    'serpentine',
    'Serpentine',
    false,
    new Painter(W, H)
      .rect(6, 0, 1, 11)
      .rect(12, 7, 1, 11)
      .rect(18, 0, 1, 11)
      .set(3, 14, '@')
      .set(21, 14, '1')
      .set(9, 3, '2')
      .set(15, 14, '3'),
    'Long walls force a winding route.',
    RIGHT,
    [UP, DOWN, UP],
  ),
  def(
    'citadel',
    'Citadel',
    false,
    new Painter(W, H)
      .rect(8, 5, 8, 1)
      .rect(8, 12, 8, 1)
      .rect(8, 5, 1, 8)
      .rect(15, 5, 1, 8)
      .clear(11, 5, 2, 1)
      .clear(11, 12, 2, 1)
      .clear(8, 8, 1, 2)
      .clear(15, 8, 1, 2)
      .quad(3, 2, 2, 2)
      .set(3, 8, '@')
      .set(20, 9, '1')
      .set(11, 2, '2')
      .set(12, 15, '3'),
    'A walled keep with four gates. Food inside is risky.',
    RIGHT,
    [LEFT, RIGHT, LEFT],
  ),
  def(
    'prism',
    'Prism',
    true,
    new Painter(W, H)
      .each((x, y) => {
        const dx = Math.abs(x - 11.5);
        const dy = Math.abs(y - 8.5);
        if (dx + dy !== 7) return null;
        return dy <= 1 || dx <= 1 ? null : '#';
      })
      .set(8, 8, '@')
      .set(15, 9, '1')
      .set(11, 1, '2')
      .set(12, 16, '3'),
    'A diamond ring with four open tips. Edges wrap.',
    RIGHT,
    [LEFT, RIGHT, LEFT],
  ),
  def(
    'labyrinth',
    'Labyrinth',
    false,
    new Painter(W, H)
      .quad(2, 2, 7, 1)
      .quad(2, 2, 1, 5)
      .quad(6, 5, 5, 1)
      .rect(11, 7, 2, 4)
      .pair(6, 8, 1, 2)
      .set(4, 9, '@')
      .set(19, 8, '1')
      .set(12, 1, '2')
      .set(11, 16, '3'),
    'Corners, corridors and a centre block.',
    UP,
    [DOWN, LEFT, RIGHT],
  ),
  def(
    'singularity',
    'Singularity',
    true,
    new Painter(W, H)
      .rect(11, 8, 2, 2)
      .rect(9, 4, 6, 1)
      .rect(9, 13, 6, 1)
      .rect(7, 7, 1, 4)
      .rect(16, 7, 1, 4)
      .set(4, 4, 'A')
      .set(19, 13, 'A')
      .set(19, 4, 'B')
      .set(4, 13, 'B')
      .set(5, 11, '@')
      .set(18, 6, '1')
      .set(12, 2, '2')
      .set(11, 15, '3'),
    'Orbiting walls, two portal pairs, wrapping edges.',
    RIGHT,
    [LEFT, LEFT, RIGHT],
  ),
  def(
    'archipelago',
    'Archipelago',
    true,
    new Painter(W, H)
      .quad(3, 3, 2, 2)
      .quad(9, 1, 2, 1)
      .quad(1, 8, 1, 2)
      .rect(11, 8, 2, 2)
      .pair(7, 6, 1, 2)
      .set(5, 8, '@')
      .set(18, 9, '1')
      .set(12, 4, '2')
      .set(11, 13, '3'),
    'Scattered islands in a wrapping sea.',
  ),
  def(
    'crown',
    'The Crown',
    false,
    new Painter(W, H)
      .quad(4, 3, 4, 1)
      .quad(4, 3, 1, 3)
      .quad(10, 6, 1, 1)
      .rect(11, 2, 2, 2)
      .rect(11, 14, 2, 2)
      .set(3, 9, '@')
      .set(20, 8, '1')
      .set(9, 1, '2')
      .set(14, 16, '3'),
    'The final stage. Brackets, posts and a crowded centre.',
    UP,
    [DOWN, RIGHT, LEFT],
  ),
];

const arenaCache = new Map<string, Arena>();

export function getArena(id: string): Arena {
  let a = arenaCache.get(id);
  if (!a) {
    const d = ARENA_DEFS.find((x) => x.id === id);
    if (!d) throw new Error(`Unknown arena ${id}`);
    a = new Arena(d);
    arenaCache.set(id, a);
  }
  return a;
}

// ---------------------------------------------------------------- difficulty

export interface DifficultyDef {
  id: string;
  name: string;
  /** Starting speed in cells per second. */
  speed: number;
  /** Speed gained per food. */
  ramp: number;
  max: number;
  /** Multiplier on stage clocks (slower settings get longer). */
  timeScale: number;
  /** League-point and arcade score multiplier. */
  points: number;
  /** Added to the stage's rival skill. */
  rivalBoost: number;
  bonusTime: number;
  blurb: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'casual', name: 'Casual', speed: 5.2, ramp: 0.04, max: 7.5, timeScale: 1.3, points: 0.5, rivalBoost: -0.3, bonusTime: 9, blurb: 'Slow and forgiving. Learn the arenas.' },
  { id: 'easy', name: 'Easy', speed: 6.2, ramp: 0.05, max: 9, timeScale: 1.15, points: 0.75, rivalBoost: -0.15, bonusTime: 8, blurb: 'A gentle pace with patient rivals.' },
  { id: 'normal', name: 'Normal', speed: 7.5, ramp: 0.06, max: 11, timeScale: 1, points: 1, rivalBoost: 0, bonusTime: 7, blurb: 'The intended challenge.' },
  { id: 'hard', name: 'Hard', speed: 9, ramp: 0.07, max: 13, timeScale: 0.9, points: 1.4, rivalBoost: 0.1, bonusTime: 6, blurb: 'Quicker snakes and sharper rivals.' },
  { id: 'expert', name: 'Expert', speed: 10.5, ramp: 0.08, max: 15, timeScale: 0.82, points: 1.8, rivalBoost: 0.18, bonusTime: 5.5, blurb: 'Little time to think.' },
  { id: 'insane', name: 'Insane', speed: 12.5, ramp: 0.09, max: 17, timeScale: 0.75, points: 2.4, rivalBoost: 0.26, bonusTime: 5, blurb: 'Reflexes only.' },
  { id: 'nightmare', name: 'Nightmare', speed: 14.5, ramp: 0.1, max: 19.5, timeScale: 0.7, points: 3.2, rivalBoost: 0.34, bonusTime: 4.5, blurb: 'Rivals rarely slip.' },
  { id: 'apex', name: 'Apex', speed: 17, ramp: 0.12, max: 23, timeScale: 0.65, points: 4.5, rivalBoost: 0.42, bonusTime: 4, blurb: 'The fastest snake in the league.' },
];

export const DEFAULT_DIFFICULTY = 2;

// ---------------------------------------------------------------- tiers

export interface TierDef {
  id: string;
  name: string;
  /** Speed multiplier applied on top of the difficulty. */
  speed: number;
  /** Stars needed across the four regular stages to unlock the qualifier. */
  qualify: number;
  color: string;
  motto: string;
  /** Skin awarded for winning this tier's qualifier. */
  skin: string;
}

export const TIERS: readonly TierDef[] = [
  { id: 'bronze', name: 'Bronze', speed: 1.0, qualify: 6, color: '#e39a5f', motto: 'Every champion starts here.', skin: 'copper' },
  { id: 'silver', name: 'Silver', speed: 1.04, qualify: 7, color: '#c3d0de', motto: 'Rivals arrive. Food is no longer yours alone.', skin: 'quicksilver' },
  { id: 'gold', name: 'Gold', speed: 1.08, qualify: 7, color: '#f5c84c', motto: 'Tighter arenas, quicker hunts.', skin: 'aurum' },
  { id: 'platinum', name: 'Platinum', speed: 1.12, qualify: 8, color: '#79e6ea', motto: 'Portals bend the board.', skin: 'glacier' },
  { id: 'diamond', name: 'Diamond', speed: 1.16, qualify: 8, color: '#93a9ff', motto: 'Mazes and crowded races.', skin: 'prism' },
  { id: 'master', name: 'Master', speed: 1.2, qualify: 9, color: '#ff5a72', motto: 'Only clean runs survive.', skin: 'inferno' },
  { id: 'legend', name: 'Legend', speed: 1.25, qualify: 9, color: '#ef8bff', motto: 'The last climb.', skin: 'nebula' },
];

// ---------------------------------------------------------------- stages

export interface StageDef {
  id: string;
  tier: number;
  /** 0-3 regular stages, 4 = qualifier. */
  index: number;
  name: string;
  arena: string;
  kind: Exclude<ObjectiveKind, 'endless'>;
  /** Base clock in seconds at Normal (score, survive, grow and race). */
  time: number;
  /** grow: length to reach; race: food to win. */
  target?: number;
  rivals?: number;
  rivalSkill?: number;
  food?: number;
  hazard?: { every: number; max: number };
  stars: readonly [number, number, number];
}

type StageInput = Omit<StageDef, 'tier' | 'index' | 'id'>;

function tier(t: number, list: readonly StageInput[]): StageDef[] {
  const prefix = TIERS[t].id[0];
  return list.map((s, i) => ({ ...s, tier: t, index: i, id: `${prefix}${i < 4 ? i + 1 : 'q'}` }));
}

export const STAGES: readonly StageDef[] = [
  ...tier(0, [
    { name: 'First Light', arena: 'horizon', kind: 'score', time: 60, stars: [340, 680, 1020] },
    { name: 'Boxed In', arena: 'proving', kind: 'grow', time: 90, target: 14, stars: [0, 730, 860] },
    { name: 'Pillar Run', arena: 'pillars', kind: 'score', time: 70, stars: [280, 560, 840] },
    { name: 'Rubble', arena: 'proving', kind: 'survive', time: 45, hazard: { every: 5, max: 14 }, stars: [0, 480, 720] },
    { name: 'Bronze Qualifier', arena: 'horizon', kind: 'race', time: 150, target: 10, rivals: 1, rivalSkill: 0.25, food: 1, stars: [0, 1090, 1290] },
  ]),
  ...tier(1, [
    { name: 'Crossfire', arena: 'crossroads', kind: 'score', time: 75, stars: [450, 900, 1350] },
    { name: 'Gate Crasher', arena: 'gateway', kind: 'grow', time: 100, target: 18, stars: [0, 910, 1080] },
    { name: 'Contested', arena: 'parallels', kind: 'score', time: 75, rivals: 1, rivalSkill: 0.35, food: 2, stars: [170, 350, 520] },
    { name: 'Hailstorm', arena: 'pillars', kind: 'survive', time: 60, hazard: { every: 4.5, max: 18 }, stars: [0, 580, 860] },
    { name: 'Silver Qualifier', arena: 'crossroads', kind: 'race', time: 150, target: 12, rivals: 2, rivalSkill: 0.25, food: 2, stars: [0, 1210, 1430] },
  ]),
  ...tier(2, [
    { name: 'Whirlpool', arena: 'vortex', kind: 'score', time: 75, stars: [310, 620, 940] },
    { name: 'Grand Hall', arena: 'chambers', kind: 'grow', time: 110, target: 22, stars: [0, 980, 1160] },
    { name: 'Gilded Lattice', arena: 'lattice', kind: 'score', time: 80, rivals: 1, rivalSkill: 0.45, food: 2, stars: [320, 650, 970] },
    { name: 'Meteor Field', arena: 'horizon', kind: 'survive', time: 60, hazard: { every: 3.5, max: 24 }, stars: [0, 890, 1340] },
    { name: 'Gold Qualifier', arena: 'gateway', kind: 'race', time: 150, target: 13, rivals: 2, rivalSkill: 0.3, food: 2, stars: [0, 1220, 1440] },
  ]),
  ...tier(3, [
    { name: 'Wormhole', arena: 'wormhole', kind: 'score', time: 80, stars: [500, 990, 1490] },
    { name: 'Switchback', arena: 'serpentine', kind: 'grow', time: 120, target: 24, stars: [0, 1020, 1200] },
    { name: 'Duel', arena: 'pillars', kind: 'race', time: 150, target: 12, rivals: 1, rivalSkill: 0.4, food: 1, stars: [0, 1030, 1210] },
    { name: 'Siege', arena: 'citadel', kind: 'survive', time: 70, hazard: { every: 4, max: 20 }, stars: [0, 740, 1110] },
    { name: 'Platinum Qualifier', arena: 'wormhole', kind: 'race', time: 150, target: 12, rivals: 3, rivalSkill: 0.35, food: 3, stars: [0, 1160, 1370] },
  ]),
  ...tier(4, [
    { name: 'Refraction', arena: 'prism', kind: 'score', time: 80, rivals: 2, rivalSkill: 0.5, food: 2, stars: [160, 310, 470] },
    { name: 'Lost Paths', arena: 'labyrinth', kind: 'grow', time: 130, target: 26, stars: [0, 1180, 1390] },
    { name: 'Shatterfall', arena: 'lattice', kind: 'survive', time: 75, hazard: { every: 3.2, max: 28 }, stars: [0, 1100, 1650] },
    { name: 'Head to Head', arena: 'archipelago', kind: 'race', time: 150, target: 13, rivals: 2, rivalSkill: 0.45, food: 2, stars: [0, 1200, 1420] },
    { name: 'Diamond Qualifier', arena: 'prism', kind: 'race', time: 150, target: 13, rivals: 3, rivalSkill: 0.4, food: 3, stars: [0, 1190, 1400] },
  ]),
  ...tier(5, [
    { name: 'Inferno', arena: 'citadel', kind: 'score', time: 85, rivals: 2, rivalSkill: 0.6, food: 2, stars: [130, 260, 380] },
    { name: 'Island Hopper', arena: 'archipelago', kind: 'grow', time: 140, target: 30, stars: [0, 1560, 1840] },
    { name: 'Firestorm', arena: 'vortex', kind: 'survive', time: 80, hazard: { every: 3, max: 26 }, stars: [0, 850, 1270] },
    { name: 'Gauntlet', arena: 'labyrinth', kind: 'race', time: 150, target: 12, rivals: 3, rivalSkill: 0.5, food: 3, stars: [0, 1190, 1410] },
    { name: 'Master Qualifier', arena: 'singularity', kind: 'race', time: 160, target: 14, rivals: 3, rivalSkill: 0.5, food: 3, stars: [0, 1260, 1480] },
  ]),
  ...tier(6, [
    { name: 'Event Horizon', arena: 'singularity', kind: 'score', time: 90, rivals: 2, rivalSkill: 0.7, food: 2, stars: [140, 280, 420] },
    { name: 'Infinite Coil', arena: 'wormhole', kind: 'grow', time: 150, target: 34, stars: [0, 1670, 1970] },
    { name: 'Supernova', arena: 'singularity', kind: 'survive', time: 90, hazard: { every: 2.6, max: 30 }, stars: [0, 1470, 2200] },
    { name: 'Apex Predators', arena: 'citadel', kind: 'race', time: 150, target: 12, rivals: 3, rivalSkill: 0.45, food: 3, stars: [0, 1200, 1410] },
    { name: 'Grand Final', arena: 'crown', kind: 'race', time: 170, target: 14, rivals: 3, rivalSkill: 0.5, food: 3, stars: [0, 1350, 1600] },
  ]),
];

export function getStage(id: string): StageDef {
  const s = STAGES.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown stage ${id}`);
  return s;
}

export function tierStages(t: number): StageDef[] {
  return STAGES.filter((s) => s.tier === t);
}

export function stageClock(stage: StageDef, difficulty: number): number {
  const d = DIFFICULTIES[difficulty];
  // Survival is about lasting a fixed time, so its clock never stretches.
  return stage.kind === 'survive' ? stage.time : Math.round(stage.time * d.timeScale);
}

export function describeObjective(stage: StageDef, difficulty: number): string {
  const t = stageClock(stage, difficulty);
  switch (stage.kind) {
    case 'score':
      return `Score at least ${stage.stars[0]} points in ${t} seconds.`;
    case 'grow':
      return `Grow to length ${stage.target} within ${t} seconds.`;
    case 'survive':
      return `Stay alive for ${t} seconds while the arena fills with debris.`;
    case 'race': {
      const n = stage.rivals ?? 1;
      return `First to ${stage.target} food wins. ${n} rival${n > 1 ? 's' : ''} on the track.`;
    }
  }
}

export const OBJECTIVE_LABEL: Record<StageDef['kind'], string> = {
  score: 'Score Attack',
  grow: 'Growth',
  survive: 'Survival',
  race: 'Race',
};

export function stageConfig(stage: StageDef, difficulty: number, seed: number): GameConfig {
  const d = DIFFICULTIES[difficulty];
  const t = TIERS[stage.tier];
  const rivals = stage.rivals ?? 0;
  return {
    arena: getArena(stage.arena),
    objective: {
      kind: stage.kind,
      timeLimit: stageClock(stage, difficulty),
      target: stage.target ?? 0,
      stars: stage.stars,
    },
    speed: {
      base: d.speed * t.speed,
      perFood: d.ramp * t.speed,
      perSecond: stage.kind === 'survive' ? 0.035 * t.speed : 0,
      max: d.max * t.speed,
    },
    rivals,
    rivalSkill: Math.min(1, Math.max(0.05, (stage.rivalSkill ?? 0.5) + d.rivalBoost)),
    rivalRespawn: 2.5,
    foodCount: stage.food ?? 1,
    bonusEvery: 5,
    bonusDuration: d.bonusTime,
    hazards: stage.hazard ? { interval: stage.hazard.every, warn: 1.6, max: stage.hazard.max } : null,
    startLength: 4,
    pointScale: 1,
    seed,
    autopilot: null,
  };
}

// ---------------------------------------------------------------- arcade

export interface ArcadeOptions {
  arena: string;
  difficulty: number;
  rivals: number;
}

export function arcadeConfig(o: ArcadeOptions, seed: number): GameConfig {
  const d = DIFFICULTIES[o.difficulty];
  return {
    arena: getArena(o.arena),
    objective: { kind: 'endless', timeLimit: 0, target: 0, stars: [0, 0, 0] },
    speed: { base: d.speed, perFood: d.ramp, perSecond: 0, max: d.max },
    rivals: o.rivals,
    rivalSkill: Math.min(1, Math.max(0.05, 0.5 + d.rivalBoost)),
    rivalRespawn: 3,
    foodCount: o.rivals > 0 ? 2 : 1,
    bonusEvery: 5,
    bonusDuration: d.bonusTime,
    hazards: null,
    startLength: 4,
    pointScale: d.points,
    seed,
    autopilot: null,
  };
}

/** Attract-mode game that plays itself behind the menus. */
export function demoConfig(arena: string, seed: number): GameConfig {
  return {
    ...arcadeConfig({ arena, difficulty: DEFAULT_DIFFICULTY, rivals: 2 }, seed),
    autopilot: 0.85,
    rivalSkill: 0.6,
    foodCount: 3,
  };
}

// ---------------------------------------------------------------- skins

export interface SkinDef {
  id: string;
  name: string;
  /** Head, middle and tail colours. */
  colors: readonly [string, string, string];
  metal: number;
  rough: number;
  glow: number;
  iridescence: number;
  unlock: { kind: 'default' } | { kind: 'tier'; tier: number } | { kind: 'arcade'; score: number };
}

export const SKINS: readonly SkinDef[] = [
  { id: 'viper', name: 'Viper', colors: ['#5dffa8', '#16c79a', '#0b5e6b'], metal: 0.25, rough: 0.35, glow: 0.35, iridescence: 0, unlock: { kind: 'default' } },
  { id: 'copper', name: 'Copper Coil', colors: ['#ffc08a', '#d2703a', '#6b2d14'], metal: 0.85, rough: 0.3, glow: 0.2, iridescence: 0, unlock: { kind: 'tier', tier: 0 } },
  { id: 'quicksilver', name: 'Quicksilver', colors: ['#ffffff', '#b4c0cc', '#59636e'], metal: 1, rough: 0.12, glow: 0.15, iridescence: 0, unlock: { kind: 'tier', tier: 1 } },
  { id: 'aurum', name: 'Aurum', colors: ['#fff4b0', '#f2b632', '#9a5a0c'], metal: 1, rough: 0.22, glow: 0.25, iridescence: 0, unlock: { kind: 'tier', tier: 2 } },
  { id: 'glacier', name: 'Glacier', colors: ['#f0ffff', '#7fe3e8', '#22708f'], metal: 0.3, rough: 0.15, glow: 0.35, iridescence: 0.7, unlock: { kind: 'tier', tier: 3 } },
  { id: 'prism', name: 'Prism', colors: ['#ff8adf', '#7aa2ff', '#4dffd2'], metal: 0.4, rough: 0.12, glow: 0.45, iridescence: 1, unlock: { kind: 'tier', tier: 4 } },
  { id: 'inferno', name: 'Inferno', colors: ['#ffe27a', '#ff5a2a', '#7a0c1a'], metal: 0.2, rough: 0.4, glow: 0.85, iridescence: 0, unlock: { kind: 'tier', tier: 5 } },
  { id: 'nebula', name: 'Nebula', colors: ['#ffd6ff', '#b46bff', '#24166b'], metal: 0.35, rough: 0.2, glow: 0.65, iridescence: 0.6, unlock: { kind: 'tier', tier: 6 } },
  { id: 'toxic', name: 'Toxic', colors: ['#e2ff4a', '#6bd61f', '#174d10'], metal: 0.1, rough: 0.45, glow: 0.7, iridescence: 0, unlock: { kind: 'arcade', score: 600 } },
  { id: 'shadow', name: 'Shadow', colors: ['#8a8aa3', '#2a2a36', '#08080d'], metal: 0.6, rough: 0.3, glow: 0.12, iridescence: 0.3, unlock: { kind: 'arcade', score: 1500 } },
];

export function getSkin(id: string): SkinDef {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}

/** Colours for rival snakes, by rival number. */
export const RIVAL_COLORS: readonly (readonly [string, string, string])[] = [
  ['#ff8a9a', '#ff3355', '#6b0a1e'],
  ['#ffe08a', '#ffa21f', '#6b3a05'],
  ['#d9b3ff', '#9b5cff', '#2c0f6b'],
];
export const RIVAL_NAMES = ['Crimson', 'Amber', 'Violet'];
