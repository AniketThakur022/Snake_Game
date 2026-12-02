import { describe, expect, it } from 'vitest';
import { DIRS, opposite } from '../src/core/arena';
import {
  ARENA_DEFS,
  DIFFICULTIES,
  SKINS,
  STAGES,
  TIERS,
  getArena,
  stageConfig,
  tierStages,
} from '../src/core/levels';

const START_LENGTH = 4;

describe('arenas', () => {
  for (const def of ARENA_DEFS) {
    describe(def.id, () => {
      const a = getArena(def.id);

      it('has a player start and three rival starts', () => {
        expect(a.rivalStarts.length).toBe(3);
      });

      it('is one connected region', () => {
        const dist = a.distances(a.playerStart.cell, a.blocks);
        for (let c = 0; c < a.size; c++) {
          if (!a.blocks[c]) expect(dist[c], `cell ${a.cx(c)},${a.cy(c)} unreachable`).toBeGreaterThanOrEqual(0);
        }
      });

      it('places every starting snake on open floor without overlap, facing open runway', () => {
        const used = new Set<number>();
        for (const s of [a.playerStart, ...a.rivalStarts]) {
          let c = s.cell;
          for (let i = 0; i < START_LENGTH; i++) {
            expect(c, 'body runs off the grid').toBeGreaterThanOrEqual(0);
            expect(a.blocks[c], 'body on a wall').toBe(0);
            expect(a.isPortal(c), 'body on a portal').toBe(false);
            expect(used.has(c), 'bodies overlap').toBe(false);
            used.add(c);
            c = a.neighbor(c, opposite(s.dir));
          }
          let ahead = s.cell;
          for (let i = 0; i < 3; i++) {
            ahead = a.step(ahead, s.dir);
            expect(ahead, 'runway off the grid').toBeGreaterThanOrEqual(0);
            expect(a.blocks[ahead], `runway blocked at ${a.cx(ahead)},${a.cy(ahead)}`).toBe(0);
          }
        }
      });

      it('keeps portal exits open and portals well apart', () => {
        for (const [p, q] of a.portals) {
          for (const cell of [p, q]) {
            for (const d of DIRS) {
              const n = a.neighbor(cell, d);
              expect(n).toBeGreaterThanOrEqual(0);
              expect(a.blocks[n]).toBe(0);
              expect(a.isPortal(n)).toBe(false);
            }
          }
          const dx = Math.abs(a.cx(p) - a.cx(q));
          const dy = Math.abs(a.cy(p) - a.cy(q));
          expect(dx + dy).toBeGreaterThanOrEqual(6);
        }
      });
    });
  }
});

describe('league data', () => {
  it('has seven tiers of four stages plus a qualifier', () => {
    expect(TIERS.length).toBe(7);
    for (let t = 0; t < TIERS.length; t++) {
      const list = tierStages(t);
      expect(list.map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
      expect(list[4].kind).toBe('race');
    }
  });

  it('uses unique stage ids and known arenas', () => {
    const ids = new Set(STAGES.map((s) => s.id));
    expect(ids.size).toBe(STAGES.length);
    for (const s of STAGES) expect(ARENA_DEFS.some((a) => a.id === s.arena)).toBe(true);
  });

  it('has ascending star thresholds and sensible targets', () => {
    for (const s of STAGES) {
      const [a, b, c] = s.stars;
      expect(b, s.id).toBeGreaterThan(a);
      expect(c, s.id).toBeGreaterThan(b);
      if (s.kind === 'grow') expect(s.target!, s.id).toBeGreaterThan(START_LENGTH);
      if (s.kind === 'race') expect(s.target!, s.id).toBeGreaterThan(0);
      if (s.kind === 'score') expect(a, s.id).toBeGreaterThan(0);
      expect((s.rivals ?? 0) <= 3, s.id).toBe(true);
    }
  });

  it('asks for a reachable number of qualifier stars', () => {
    for (const t of TIERS) expect(t.qualify).toBeLessThanOrEqual(12);
  });

  it('grants a distinct skin for every promotion', () => {
    const skins = TIERS.map((t) => t.skin);
    expect(new Set(skins).size).toBe(skins.length);
    for (const id of skins) expect(SKINS.some((k) => k.id === id)).toBe(true);
  });

  it('scales speed and clocks with difficulty', () => {
    for (let i = 1; i < DIFFICULTIES.length; i++) {
      expect(DIFFICULTIES[i].speed).toBeGreaterThan(DIFFICULTIES[i - 1].speed);
      expect(DIFFICULTIES[i].points).toBeGreaterThan(DIFFICULTIES[i - 1].points);
    }
    const st = STAGES[0];
    const casual = stageConfig(st, 0, 1);
    const apex = stageConfig(st, DIFFICULTIES.length - 1, 1);
    expect(casual.objective.timeLimit).toBeGreaterThan(apex.objective.timeLimit);
    expect(apex.speed.base).toBeGreaterThan(casual.speed.base);
  });
});
