import { describe, expect, it } from 'vitest';
import { DOWN, LEFT, RIGHT, UP } from '../src/core/arena';
import { Game, computeStars, FOOD_POINTS, SURVIVE_BONUS, TIME_BONUS_PER_SEC } from '../src/core/game';
import { makeConfig, open } from './helpers';

function idx(g: Game, x: number, y: number): number {
  return g.arena.idx(x, y);
}

function xy(g: Game, c: number): [number, number] {
  return [g.arena.cx(c), g.arena.cy(c)];
}

describe('movement', () => {
  it('moves one cell per tick and keeps its length', () => {
    const g = new Game(makeConfig(open(10, 5, [4, 2])));
    g.foods = [];
    expect(g.player.body.map((c) => xy(g, c))).toEqual([[4, 2], [3, 2], [2, 2]]);
    g.tick();
    expect(xy(g, g.player.head)).toEqual([5, 2]);
    expect(g.player.length).toBe(3);
    expect(xy(g, g.player.prevTail)).toEqual([2, 2]);
  });

  it('advances by time using the speed', () => {
    const g = new Game(makeConfig(open(30, 5, [4, 2])));
    g.foods = [];
    for (let i = 0; i < 10; i++) g.update(0.05); // 0.5 s at 10 cells/s
    expect(g.ticks).toBe(5);
  });

  it('ignores reversing into itself', () => {
    const g = new Game(makeConfig(open(10, 5, [4, 2])));
    g.foods = [];
    g.queueTurn(LEFT);
    g.tick();
    expect(xy(g, g.player.head)).toEqual([5, 2]);
    expect(g.player.alive).toBe(true);
  });

  it('buffers quick turns so a U-turn takes two ticks', () => {
    const g = new Game(makeConfig(open(10, 6, [4, 3])));
    g.foods = [];
    g.queueTurn(UP);
    g.queueTurn(LEFT);
    g.tick();
    expect(xy(g, g.player.head)).toEqual([4, 2]);
    g.tick();
    expect(xy(g, g.player.head)).toEqual([3, 2]);
    expect(g.player.alive).toBe(true);
  });

  it('wraps around the edges on wrapping arenas', () => {
    const g = new Game(makeConfig(open(10, 5, [8, 2]), {}, { wrap: true }));
    g.foods = [];
    g.tick();
    g.tick();
    expect(xy(g, g.player.head)).toEqual([0, 2]);
    expect(g.arena.link(idx(g, 9, 2), idx(g, 0, 2))).toEqual({ kind: 'wrap', dir: RIGHT });
  });

  it('crashes into the edge of walled arenas', () => {
    const g = new Game(makeConfig(open(10, 5, [9, 2])));
    g.foods = [];
    g.tick();
    expect(g.over).toBe(true);
    expect(g.result?.deathCause).toBe('wall');
    expect(g.result?.reason).toBe('crashed');
  });

  it('crashes into wall blocks', () => {
    const g = new Game(makeConfig(['.....', '..@#.', '.....']));
    g.foods = [];
    g.tick();
    expect(g.player.alive).toBe(false);
    expect(g.result?.deathCause).toBe('wall');
  });

  it('may move into the cell its tail is leaving', () => {
    const g = new Game(makeConfig(open(6, 6, [1, 1]), { startLength: 4 }));
    g.foods = [];
    const p = g.player;
    p.body = [idx(g, 1, 1), idx(g, 2, 1), idx(g, 2, 2), idx(g, 1, 2)];
    p.dir = DOWN;
    g.tick();
    expect(p.alive).toBe(true);
    expect(xy(g, p.head)).toEqual([1, 2]);
  });

  it('dies when biting its own body', () => {
    const g = new Game(makeConfig(open(6, 6, [1, 1]), { startLength: 4 }));
    g.foods = [];
    const p = g.player;
    p.body = [idx(g, 1, 1), idx(g, 2, 1), idx(g, 2, 2), idx(g, 1, 2)];
    p.grow = 1; // tail stays put this tick
    p.dir = DOWN;
    g.tick();
    expect(p.alive).toBe(false);
    expect(g.result?.deathCause).toBe('self');
  });
});

describe('portals', () => {
  it('enters one portal and leaves through its partner', () => {
    const map = ['..........', '.@A.......', '..........', '.......A..', '..........'];
    const g = new Game(makeConfig(map, { startLength: 2 }));
    g.foods = [];
    g.tick();
    expect(xy(g, g.player.head)).toEqual([2, 1]);
    g.tick();
    expect(xy(g, g.player.head)).toEqual([8, 3]);
    const ev = g.drainEvents().find((e) => e.type === 'teleport');
    expect(ev).toBeTruthy();
    expect(g.arena.link(idx(g, 2, 1), idx(g, 8, 3))).toEqual({ kind: 'portal', dir: RIGHT });
  });
});

describe('food and scoring', () => {
  it('eats, scores and grows one segment on the following tick', () => {
    const g = new Game(makeConfig(open(12, 5, [4, 2])));
    g.foods = [{ cell: idx(g, 5, 2), born: 0 }];
    g.tick();
    expect(g.player.food).toBe(1);
    expect(g.player.score).toBe(FOOD_POINTS);
    expect(g.player.length).toBe(3);
    expect(g.foods.length).toBe(1); // a replacement spawned
    g.foods = [];
    g.tick();
    expect(g.player.length).toBe(4);
  });

  it('builds a combo when food is eaten quickly', () => {
    const g = new Game(makeConfig(open(16, 5, [3, 2])));
    g.foods = [{ cell: idx(g, 4, 2), born: 0 }];
    g.tick();
    g.foods = [{ cell: idx(g, 6, 2), born: g.ticks }];
    g.tick();
    g.tick();
    expect(g.player.streak).toBe(2);
    expect(g.player.score).toBe(FOOD_POINTS + FOOD_POINTS * 2);
  });

  it('drops the combo when the window runs out', () => {
    const g = new Game(makeConfig(open(40, 5, [3, 2]), {}, { wrap: true }));
    g.foods = [{ cell: idx(g, 4, 2), born: 0 }];
    g.tick();
    g.foods = [];
    for (let i = 0; i < 60; i++) g.tick();
    expect(g.player.streak).toBe(0);
    expect(g.drainEvents().some((e) => e.type === 'comboBreak')).toBe(true);
  });

  it('never spawns food on snakes, walls or portals', () => {
    const map = ['............', '.##......A..', '............', '..@.....##..', '..A.........', '............'];
    const g = new Game(makeConfig(map, { autopilot: 0.9, foodCount: 3, rivals: 0, seed: 7 }, { wrap: true }));
    for (let i = 0; i < 3000 && !g.over; i++) {
      g.tick();
      for (const f of g.foods) {
        expect(g.arena.blocks[f.cell]).toBe(0);
        expect(g.arena.isPortal(f.cell)).toBe(false);
        for (const s of g.snakes) if (s.alive) expect(s.body.includes(f.cell)).toBe(false);
      }
    }
  });

  it('awards a bonus gem every few foods', () => {
    const g = new Game(makeConfig(open(20, 5, [2, 2]), { bonusEvery: 2 }));
    g.foods = [{ cell: idx(g, 3, 2), born: 0 }];
    g.tick();
    g.foods = [{ cell: idx(g, 4, 2), born: g.ticks }];
    g.tick();
    expect(g.bonus).not.toBeNull();
    g.bonus = { cell: idx(g, 5, 2), spawnTime: g.time, expires: g.time + 5 };
    g.foods = [];
    g.tick();
    expect(g.player.bonusPoints).toBe(150);
    expect(g.bonus).toBeNull();
  });
});

describe('rivals', () => {
  it('kills both snakes in a head-on collision', () => {
    const map = ['###########', '#...@.1...#', '###########'];
    const g = new Game(makeConfig(map, { rivals: 1, rivalSkill: 0.9 }, { rivalDirs: [LEFT] }));
    g.foods = [];
    g.tick();
    expect(g.player.alive).toBe(false);
    expect(g.rivals[0].alive).toBe(false);
    expect(g.result?.deathCause).toBe('headon');
  });

  it('respawns crashed rivals after a delay', () => {
    const map = ['###########', '#...@.1...#', '###########'];
    const g = new Game(makeConfig(map, { rivals: 1, rivalRespawn: 1, startLength: 3 }, { rivalDirs: [LEFT] }));
    const r = g.rivals[0];
    // Kill only the rival by parking the player out of the way first.
    g.player.body = [idx(g, 1, 1)];
    r.body = [idx(g, 9, 1), idx(g, 8, 1), idx(g, 7, 1)];
    r.dir = RIGHT;
    g.tick();
    expect(r.alive).toBe(false);
    expect(Number.isFinite(r.respawnIn)).toBe(true);
  });
});

describe('objectives', () => {
  it('score attack keeps the score after a crash', () => {
    const g = new Game(
      makeConfig(open(8, 3, [5, 1]), { objective: { kind: 'score', timeLimit: 60, target: 0, stars: [10, 20, 30] } }),
    );
    g.foods = [{ cell: idx(g, 6, 1), born: 0 }];
    g.tick();
    g.foods = [];
    g.tick();
    g.tick();
    expect(g.over).toBe(true);
    expect(g.result?.success).toBe(true);
    expect(g.result?.stars).toBe(1);
    expect(g.result?.reason).toBe('crashed');
  });

  it('score attack ends on the clock', () => {
    const g = new Game(
      makeConfig(open(30, 3, [2, 1]), { objective: { kind: 'score', timeLimit: 1, target: 0, stars: [10, 20, 30] } }, { wrap: true }),
    );
    g.foods = [];
    for (let i = 0; i < 30 && !g.over; i++) g.update(0.05);
    expect(g.over).toBe(true);
    expect(g.result?.reason).toBe('timeUp');
    expect(g.result?.success).toBe(false);
  });

  it('growth completes the moment the target length is secured, with a time bonus', () => {
    const g = new Game(
      makeConfig(open(12, 5, [4, 2]), { objective: { kind: 'grow', timeLimit: 30, target: 4, stars: [0, 1e9, 1e9] } }),
    );
    g.foods = [{ cell: idx(g, 5, 2), born: 0 }];
    g.update(0.1);
    expect(g.over).toBe(true);
    expect(g.result?.success).toBe(true);
    expect(g.result?.reason).toBe('goal');
    expect(g.result?.timeBonus).toBe(29 * TIME_BONUS_PER_SEC);
    expect(g.result?.stars).toBe(1);
  });

  it('survival succeeds when the clock runs out', () => {
    const g = new Game(
      makeConfig(open(16, 16), { autopilot: 0.9, objective: { kind: 'survive', timeLimit: 1, target: 0, stars: [0, 1e9, 1e9] } }, { wrap: true }),
    );
    for (let i = 0; i < 40 && !g.over; i++) g.update(0.05);
    expect(g.result?.success).toBe(true);
    expect(g.result?.reason).toBe('survived');
    expect(g.result?.clearBonus).toBe(SURVIVE_BONUS);
  });

  it('races are won by reaching the food target first', () => {
    const g = new Game(
      makeConfig(open(12, 5, [4, 2]), { objective: { kind: 'race', timeLimit: 60, target: 1, stars: [0, 1e9, 1e9] } }),
    );
    g.foods = [{ cell: idx(g, 5, 2), born: 0 }];
    g.tick();
    expect(g.result?.success).toBe(true);
    expect(g.result?.rank).toBe(1);
  });

  it('races are lost when time runs out without a lead', () => {
    const g = new Game(
      makeConfig(open(40, 3, [2, 1]), { objective: { kind: 'race', timeLimit: 0.5, target: 5, stars: [0, 1e9, 1e9] } }, { wrap: true }),
    );
    g.foods = [];
    for (let i = 0; i < 20 && !g.over; i++) g.update(0.05);
    expect(g.result?.success).toBe(false);
    expect(g.result?.reason).toBe('outOfTime');
  });

  it('computes stars per objective', () => {
    const score = { kind: 'score' as const, timeLimit: 60, target: 0, stars: [100, 200, 300] as const };
    expect(computeStars(score, 99, false)).toBe(0);
    expect(computeStars(score, 150, true)).toBe(1);
    expect(computeStars(score, 300, true)).toBe(3);
    const race = { kind: 'race' as const, timeLimit: 60, target: 5, stars: [0, 200, 300] as const };
    expect(computeStars(race, 10, true)).toBe(1);
    expect(computeStars(race, 250, true)).toBe(2);
    expect(computeStars(race, 999, false)).toBe(0);
  });
});

describe('hazards', () => {
  it('warns, then solidifies, without ever splitting the arena', () => {
    const g = new Game(
      makeConfig(open(14, 12), { autopilot: 0.9, hazards: { interval: 0.4, warn: 0.4, max: 12 }, seed: 3 }, { wrap: true }),
    );
    let warned = 0;
    for (let i = 0; i < 400 && !g.over; i++) {
      g.update(0.05);
      for (const e of g.drainEvents()) if (e.type === 'hazardWarn') warned++;
      // every open cell must stay reachable from every other
      let start = -1;
      let openCells = 0;
      for (let c = 0; c < g.arena.size; c++) {
        if (g.staticBlocked[c]) continue;
        openCells++;
        if (start < 0) start = c;
      }
      const dist = g.arena.distances(start, g.staticBlocked);
      let reached = 0;
      for (let c = 0; c < g.arena.size; c++) if (dist[c] >= 0) reached++;
      expect(reached).toBe(openCells);
    }
    expect(warned).toBeGreaterThan(0);
    expect(g.hazardCount).toBeGreaterThan(0);
    expect(g.hazardCount).toBeLessThanOrEqual(12);
  });
});

describe('determinism', () => {
  it('replays identically from the same seed', () => {
    const run = () => {
      const g = new Game(makeConfig(open(20, 14), { autopilot: 0.7, rivals: 0, seed: 99, foodCount: 2 }, { wrap: true }));
      for (let i = 0; i < 600 && !g.over; i++) g.update(1 / 60);
      return [g.player.score, g.player.food, g.ticks, g.player.head];
    };
    expect(run()).toEqual(run());
  });
});
