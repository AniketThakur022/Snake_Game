import { describe, expect, it } from 'vitest';
import { Game } from '../src/core/game';
import { DIFFICULTIES, STAGES, stageConfig } from '../src/core/levels';

/** Plays a stage with the AI steering the player snake. */
function play(stageIndex: number, difficulty: number, skill: number, seed: number) {
  const cfg = stageConfig(STAGES[stageIndex], difficulty, seed);
  cfg.autopilot = skill;
  const g = new Game(cfg);
  let guard = 0;
  while (!g.over && guard++ < 100_000) g.update(1 / 60);
  return g.result!;
}

describe('every league stage is beatable', () => {
  STAGES.forEach((st, i) => {
    it(`${st.id} ${st.name} can be cleared by a strong bot on Normal`, () => {
      const runs = 8;
      let clears = 0;
      for (let r = 0; r < runs; r++) if (play(i, 2, 0.85, 500 + r * 101).success) clears++;
      // Races carry real risk; everything else should be a routine clear for a strong bot.
      expect(clears).toBeGreaterThanOrEqual(st.kind === 'race' ? 2 : 6);
    });
  });

  it('gives slower difficulties more time on the clock', () => {
    const casual = stageConfig(STAGES[0], 0, 1).objective.timeLimit;
    const apex = stageConfig(STAGES[0], DIFFICULTIES.length - 1, 1).objective.timeLimit;
    expect(casual).toBeGreaterThan(apex);
  });
});
