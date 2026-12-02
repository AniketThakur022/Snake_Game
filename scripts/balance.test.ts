/// <reference types="node" />
// Balance report: a bot "player" plays every league stage many times and we
// summarise clear rates and scores, then suggest star thresholds.
// Run with: npm run balance   (env: BALANCE_RUNS, BALANCE_DIFF, BALANCE_SKILL, BALANCE_ONLY)
import { writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { Game } from '../src/core/game';
import { STAGES, stageConfig, type StageDef } from '../src/core/levels';

const RUNS = Number(process.env.BALANCE_RUNS ?? 24);
const DIFF = Number(process.env.BALANCE_DIFF ?? 2);
const SKILL = Number(process.env.BALANCE_SKILL ?? 0.6);
const ONLY = process.env.BALANCE_ONLY;

function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

const round = (x: number, step: number) => Math.max(step, Math.round(x / step) * step);

/**
 * Star thresholds relative to the bot, which plays with a human-like pause after
 * each meal. Score attack with rivals uses the upper half of its results because
 * the bot often crashes early there.
 */
function suggest(st: StageDef, scores: number[], winScores: number[]): [number, number, number] {
  switch (st.kind) {
    case 'score': {
      const base = st.rivals ? (quantile(scores, 0.5) + quantile(scores, 0.75)) / 2 : quantile(scores, 0.5);
      return [round(base * 0.3, 10), round(base * 0.6, 10), round(base * 0.9, 10)];
    }
    case 'survive': {
      const m = quantile(winScores, 0.5);
      return [0, round(m * 0.5, 10), round(m * 0.75, 10)];
    }
    default: {
      const m = quantile(winScores, 0.5);
      return [0, round(m * 0.78, 10), round(m * 0.92, 10)];
    }
  }
}

const suggestions: Record<string, [number, number, number]> = {};

test('balance report', () => {
  const lines: string[] = [`difficulty=${DIFF} runs=${RUNS} bot skill=${SKILL}`];
  lines.push('stage  kind      clear   p25   p50   p75  (wins only p50)  deaths(wall/self/snake/headon/hazard)  suggested');
  for (const st of STAGES) {
    if (ONLY && !ONLY.split(',').includes(st.id)) continue;
    const scores: number[] = [];
    const winScores: number[] = [];
    const deaths: Record<string, number> = { wall: 0, self: 0, snake: 0, headon: 0, hazard: 0 };
    let clears = 0;
    for (let r = 0; r < RUNS; r++) {
      const cfg = stageConfig(st, DIFF, 1000 + r * 7919);
      cfg.autopilot = SKILL;
      const g = new Game(cfg);
      let guard = 0;
      while (!g.over && guard++ < 200_000) g.update(1 / 60);
      const res = g.result!;
      if (res.success) {
        clears++;
        winScores.push(res.score);
      }
      if (res.deathCause) deaths[res.deathCause]++;
      scores.push(res.score);
    }
    const sug = suggest(st, scores, winScores);
    suggestions[st.id] = sug;
    lines.push(
      `${st.id.padEnd(6)} ${st.kind.padEnd(8)} ${String(Math.round((100 * clears) / RUNS)).padStart(4)}%  ` +
        `${String(quantile(scores, 0.25)).padStart(5)} ${String(quantile(scores, 0.5)).padStart(5)} ${String(quantile(scores, 0.75)).padStart(5)}` +
        `  (${String(quantile(winScores, 0.5)).padStart(5)})          ` +
        `${Object.values(deaths).join('/').padEnd(16)}                     [${sug.join(', ')}]  now [${st.stars.join(', ')}]`,
    );
  }
  console.log(lines.join('\n'));
  if (process.env.BALANCE_OUT) writeFileSync(process.env.BALANCE_OUT, JSON.stringify(suggestions, null, 1));
});
