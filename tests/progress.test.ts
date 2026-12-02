import { describe, expect, it } from 'vitest';
import type { GameResult } from '../src/core/game';
import { STAGES, TIERS, getStage, tierStages } from '../src/core/levels';
import {
  applyArcadeResult,
  applyStageResult,
  arcadeKey,
  cleanName,
  defaultSave,
  isArenaUnlocked,
  isChampion,
  isStageUnlocked,
  qualifierStatus,
  sanitizeSave,
  totalStars,
} from '../src/core/progress';

function result(over: Partial<GameResult> = {}): GameResult {
  return {
    success: true,
    reason: 'goal',
    score: 500,
    stars: 3,
    foodPoints: 400,
    bonusPoints: 0,
    timeBonus: 100,
    clearBonus: 0,
    food: 20,
    length: 24,
    time: 60,
    bestStreak: 4,
    rank: 1,
    rivalFood: [],
    deathCause: null,
    ...over,
  };
}

describe('league progression', () => {
  it('starts with only the first Bronze stage open', () => {
    const s = defaultSave();
    const open = STAGES.filter((st) => isStageUnlocked(s, st)).map((st) => st.id);
    expect(open).toEqual(['b1']);
  });

  it('opens stages in order as they are cleared', () => {
    const s = defaultSave();
    applyStageResult(s, getStage('b1'), 2, result({ stars: 1 }));
    expect(isStageUnlocked(s, getStage('b2'))).toBe(true);
    expect(isStageUnlocked(s, getStage('b3'))).toBe(false);
  });

  it('does not open anything on a failed attempt', () => {
    const s = defaultSave();
    const out = applyStageResult(s, getStage('b1'), 2, result({ success: false, stars: 0 }));
    expect(out.stars).toBe(0);
    expect(isStageUnlocked(s, getStage('b2'))).toBe(false);
    expect(s.stages.b1.plays).toBe(1);
    expect(s.stages.b1.clears).toBe(0);
  });

  it('gates the qualifier behind clears and a star total', () => {
    const s = defaultSave();
    const regular = tierStages(0).slice(0, 4);
    for (const st of regular) applyStageResult(s, st, 2, result({ stars: 1 }));
    const q = qualifierStatus(s, 0);
    expect(q.cleared).toBe(4);
    expect(q.stars).toBe(4);
    expect(q.unlocked).toBe(TIERS[0].qualify <= 4);
    const out = applyStageResult(s, regular[0], 2, result({ stars: 3 }));
    expect(qualifierStatus(s, 0).stars).toBe(6);
    expect(qualifierStatus(s, 0).unlocked).toBe(true);
    expect(out.qualifierUnlocked).toBe(true);
  });

  it('keeps the best stars and score per stage', () => {
    const s = defaultSave();
    applyStageResult(s, getStage('b1'), 2, result({ stars: 3, score: 600 }));
    const out = applyStageResult(s, getStage('b1'), 2, result({ stars: 1, score: 200 }));
    expect(s.stages.b1.stars).toBe(3);
    expect(s.stages.b1.best).toBe(600);
    expect(out.newBest).toBe(false);
  });

  it('promotes on a qualifier win and awards the tier skin', () => {
    const s = defaultSave();
    for (const st of tierStages(0).slice(0, 4)) applyStageResult(s, st, 2, result({ stars: 2 }));
    const out = applyStageResult(s, getStage('bq'), 2, result({ stars: 1 }));
    expect(out.promoted).toBe(true);
    expect(out.skinUnlocked).toBe(TIERS[0].skin);
    expect(s.tier).toBe(1);
    expect(out.next?.id).toBe('s1');
    expect(isStageUnlocked(s, getStage('s1'))).toBe(true);
  });

  it('crowns a champion after the final qualifier', () => {
    const s = defaultSave();
    for (let t = 0; t < TIERS.length; t++) {
      for (const st of tierStages(t)) applyStageResult(s, st, 2, result({ stars: 3 }));
    }
    expect(isChampion(s)).toBe(true);
    expect(totalStars(s)).toBe(STAGES.length * 3);
    for (const t of TIERS) expect(s.skins).toContain(t.skin);
  });

  it('records league points scaled by difficulty', () => {
    const s = defaultSave();
    const easy = applyStageResult(s, getStage('b1'), 0, result({ score: 400 }));
    const hard = applyStageResult(s, getStage('b1'), 3, result({ score: 400 }));
    expect(hard.lp).toBeGreaterThan(easy.lp);
    expect(s.stages.b1.lp).toBe(hard.lp);
    expect(s.stages.b1.bestDiff).toBe(3);
  });

  it('opens arcade arenas as the league reaches them', () => {
    const s = defaultSave();
    expect(isArenaUnlocked(s, 'horizon')).toBe(true);
    expect(isArenaUnlocked(s, 'pillars')).toBe(false);
    applyStageResult(s, getStage('b1'), 2, result({ stars: 1 }));
    applyStageResult(s, getStage('b2'), 2, result({ stars: 1 }));
    expect(isArenaUnlocked(s, 'pillars')).toBe(true);
  });
});

describe('arcade', () => {
  it('keeps a sorted top ten and reports placement', () => {
    const s = defaultSave();
    const key = arcadeKey('horizon', 2, 0);
    for (let i = 1; i <= 12; i++) applyArcadeResult(s, key, result({ score: i * 10 }), i);
    expect(s.arcade[key].length).toBe(10);
    expect(s.arcade[key][0].score).toBe(120);
    const out = applyArcadeResult(s, key, result({ score: 55 }), 99);
    expect(out.rank).toBe(8); // behind 120, 110, 100, 90, 80, 70, 60
    expect(out.best).toBe(false);
    const low = applyArcadeResult(s, key, result({ score: 1 }), 100);
    expect(low.rank).toBe(0);
  });

  it('unlocks arcade skins at their score', () => {
    const s = defaultSave();
    const out = applyArcadeResult(s, arcadeKey('horizon', 2, 0), result({ score: 1600 }));
    expect(out.skinsUnlocked.sort()).toEqual(['shadow', 'toxic']);
  });
});

describe('save validation', () => {
  it('recovers from garbage', () => {
    for (const raw of [null, 42, 'x', [], { tier: 'high' }, { stages: { b1: 'nope' } }]) {
      const s = sanitizeSave(raw);
      expect(s.tier).toBe(0);
      expect(s.skin).toBe('viper');
    }
  });

  it('clamps out-of-range values and drops unknown entries', () => {
    const s = sanitizeSave({
      tier: 99,
      stages: { b1: { stars: 9, best: -5, bestDiff: 40, lp: 10, plays: 1, clears: 1 }, zz: { stars: 3 } },
      skins: ['viper', 'bogus', 'toxic'],
      skin: 'bogus',
      difficulty: -3,
      settings: { quality: 'potato', music: 7, sfx: -1, camera: 'top' },
    });
    expect(s.tier).toBe(TIERS.length);
    expect(s.stages.b1.stars).toBe(3);
    expect(s.stages.b1.best).toBe(0);
    expect(s.stages.zz).toBeUndefined();
    expect(s.skins).toContain('toxic');
    expect(s.skins).not.toContain('bogus');
    expect(s.skin).toBe('viper');
    expect(s.difficulty).toBe(0);
    expect(s.settings.quality).toBe('auto');
    expect(s.settings.music).toBe(1);
    expect(s.settings.sfx).toBe(0);
    expect(s.settings.camera).toBe('top');
    // a champion keeps every promotion skin
    for (const t of TIERS) expect(s.skins).toContain(t.skin);
  });

  it('round-trips through JSON', () => {
    const s = defaultSave();
    applyStageResult(s, getStage('b1'), 2, result());
    expect(sanitizeSave(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('cleans player names', () => {
    expect(cleanName('  ace<script>  ')).toBe('ACESCRIPT');
    expect(cleanName('')).toBe('PLAYER');
    expect(cleanName('averyveryverylongname')).toHaveLength(12);
  });
});
