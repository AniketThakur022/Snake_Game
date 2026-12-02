import { Arena, RIGHT, type Dir } from '../src/core/arena';
import type { GameConfig } from '../src/core/game';

export function makeConfig(
  map: string[],
  over: Partial<GameConfig> = {},
  opts: { wrap?: boolean; dir?: Dir; rivalDirs?: Dir[] } = {},
): GameConfig {
  const arena = new Arena({
    id: 'test',
    name: 'Test',
    wrap: opts.wrap ?? false,
    map,
    playerDir: opts.dir ?? RIGHT,
    rivalDirs: opts.rivalDirs,
  });
  return {
    arena,
    objective: { kind: 'endless', timeLimit: 0, target: 0, stars: [0, 0, 0] },
    speed: { base: 10, perFood: 0, perSecond: 0, max: 10 },
    rivals: 0,
    rivalSkill: 0.5,
    rivalRespawn: 0,
    foodCount: 1,
    bonusEvery: 0,
    bonusDuration: 5,
    hazards: null,
    startLength: 3,
    pointScale: 1,
    seed: 1,
    autopilot: null,
    ...over,
  };
}

export function open(w: number, h: number, at: [number, number] = [Math.floor(w / 2), Math.floor(h / 2)]): string[] {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let r = '';
    for (let x = 0; x < w; x++) r += x === at[0] && y === at[1] ? '@' : '.';
    rows.push(r);
  }
  return rows;
}
