import { describe, expect, it } from 'vitest';
import { UP } from '../src/core/arena';
import { Game } from '../src/core/game';
import { demoConfig } from '../src/core/levels';
import { makeConfig, open } from './helpers';

describe('AI', () => {
  it('turns away from a wall when one side is open', () => {
    // Head at the top-right corner pocket: straight and up are walls, only down is open.
    const map = ['#####', '#..@#', '#...#', '#####'];
    for (let seed = 1; seed <= 20; seed++) {
      const g = new Game(makeConfig(map, { autopilot: 0.1, startLength: 2, seed }));
      g.foods = [];
      g.tick();
      expect(g.player.alive).toBe(true);
    }
  });

  it('hunts food efficiently in the open', () => {
    const g = new Game(makeConfig(open(24, 18), { autopilot: 0.9, seed: 5 }, { wrap: true }));
    for (let i = 0; i < 600 && !g.over; i++) g.tick();
    expect(g.player.food).toBeGreaterThanOrEqual(25);
  });

  it('keeps an attract-mode game running for a long time', () => {
    const g = new Game(demoConfig('horizon', 11));
    let ticks = 0;
    while (!g.over && ticks < 2000) {
      g.tick();
      ticks++;
    }
    expect(ticks).toBeGreaterThan(300);
  });

  it('does not reverse into its own neck', () => {
    const g = new Game(makeConfig(open(10, 10, [5, 5]), { autopilot: 0.5, seed: 3 }, { dir: UP, wrap: true }));
    for (let i = 0; i < 200 && !g.over; i++) {
      const neck = g.player.body[1];
      g.tick();
      if (g.player.alive) expect(g.player.head).not.toBe(neck);
    }
  });
});
