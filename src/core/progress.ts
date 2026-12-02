import type { GameResult } from './game';
import { ARENA_DEFS, DEFAULT_DIFFICULTY, DIFFICULTIES, SKINS, STAGES, TIERS, tierStages, type StageDef } from './levels';

export type Quality = 'auto' | 'low' | 'medium' | 'high' | 'ultra';
export type CameraMode = 'cinematic' | 'top';
export type DpadMode = 'auto' | 'on' | 'off';

export interface Settings {
  quality: Quality;
  camera: CameraMode;
  music: number;
  sfx: number;
  shake: boolean;
  dpad: DpadMode;
  showFps: boolean;
}

export interface StageRecord {
  stars: number;
  best: number;
  /** Hardest difficulty index the stage was cleared on (-1 = never). */
  bestDiff: number;
  /** Best league points earned on the stage. */
  lp: number;
  plays: number;
  clears: number;
}

export interface ArcadeScore {
  score: number;
  length: number;
  name: string;
  date: number;
}

export interface SaveData {
  v: 1;
  name: string;
  /** Highest unlocked tier index. Equal to TIERS.length once the final qualifier is won. */
  tier: number;
  stages: Record<string, StageRecord>;
  skin: string;
  skins: string[];
  arcade: Record<string, ArcadeScore[]>;
  stats: { games: number; food: number; seconds: number; bestLength: number; bestArcade: number };
  difficulty: number;
  arcadeArena: string;
  arcadeRivals: number;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  camera: 'cinematic',
  music: 0.5,
  sfx: 0.8,
  shake: true,
  dpad: 'auto',
  showFps: false,
};

export const ARCADE_TABLE_SIZE = 10;

export function defaultSave(): SaveData {
  return {
    v: 1,
    name: 'PLAYER',
    tier: 0,
    stages: {},
    skin: 'viper',
    skins: ['viper'],
    arcade: {},
    stats: { games: 0, food: 0, seconds: 0, bestLength: 0, bestArcade: 0 },
    difficulty: DEFAULT_DIFFICULTY,
    arcadeArena: 'horizon',
    arcadeRivals: 0,
    settings: { ...DEFAULT_SETTINGS },
  };
}

// ---------------------------------------------------------------- validation

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const int = (v: unknown, def: number, min: number, max: number): number => Math.round(num(v, def, min, max));
const pick = <T extends string>(v: unknown, options: readonly T[], def: T): T =>
  typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : def;

/** Accepts anything (corrupt storage, older versions) and returns a valid save. */
export function sanitizeSave(raw: unknown): SaveData {
  const s = defaultSave();
  if (!isObj(raw)) return s;
  if (typeof raw.name === 'string') s.name = cleanName(raw.name);
  s.tier = int(raw.tier, 0, 0, TIERS.length);
  if (isObj(raw.stages)) {
    for (const st of STAGES) {
      const r = raw.stages[st.id];
      if (!isObj(r)) continue;
      s.stages[st.id] = {
        stars: int(r.stars, 0, 0, 3),
        best: int(r.best, 0, 0, 1e9),
        bestDiff: int(r.bestDiff, -1, -1, DIFFICULTIES.length - 1),
        lp: int(r.lp, 0, 0, 1e9),
        plays: int(r.plays, 0, 0, 1e9),
        clears: int(r.clears, 0, 0, 1e9),
      };
    }
  }
  if (Array.isArray(raw.skins)) {
    for (const id of raw.skins) if (typeof id === 'string' && SKINS.some((k) => k.id === id) && !s.skins.includes(id)) s.skins.push(id);
  }
  if (typeof raw.skin === 'string' && s.skins.includes(raw.skin)) s.skin = raw.skin;
  if (isObj(raw.arcade)) {
    for (const [key, list] of Object.entries(raw.arcade)) {
      if (!Array.isArray(list)) continue;
      const clean: ArcadeScore[] = [];
      for (const e of list) {
        if (!isObj(e)) continue;
        clean.push({
          score: int(e.score, 0, 0, 1e9),
          length: int(e.length, 0, 0, 1e6),
          name: typeof e.name === 'string' ? cleanName(e.name) : 'PLAYER',
          date: int(e.date, 0, 0, 1e15),
        });
      }
      clean.sort((a, b) => b.score - a.score);
      s.arcade[key] = clean.slice(0, ARCADE_TABLE_SIZE);
    }
  }
  if (isObj(raw.stats)) {
    s.stats.games = int(raw.stats.games, 0, 0, 1e9);
    s.stats.food = int(raw.stats.food, 0, 0, 1e12);
    s.stats.seconds = num(raw.stats.seconds, 0, 0, 1e12);
    s.stats.bestLength = int(raw.stats.bestLength, 0, 0, 1e6);
    s.stats.bestArcade = int(raw.stats.bestArcade, 0, 0, 1e9);
  }
  s.difficulty = int(raw.difficulty, DEFAULT_DIFFICULTY, 0, DIFFICULTIES.length - 1);
  if (typeof raw.arcadeArena === 'string' && ARENA_DEFS.some((a) => a.id === raw.arcadeArena)) s.arcadeArena = raw.arcadeArena;
  s.arcadeRivals = int(raw.arcadeRivals, 0, 0, 3);
  if (isObj(raw.settings)) {
    const r = raw.settings;
    s.settings = {
      quality: pick(r.quality, ['auto', 'low', 'medium', 'high', 'ultra'] as const, 'auto'),
      camera: pick(r.camera, ['cinematic', 'top'] as const, 'cinematic'),
      music: num(r.music, DEFAULT_SETTINGS.music, 0, 1),
      sfx: num(r.sfx, DEFAULT_SETTINGS.sfx, 0, 1),
      shake: typeof r.shake === 'boolean' ? r.shake : DEFAULT_SETTINGS.shake,
      dpad: pick(r.dpad, ['auto', 'on', 'off'] as const, 'auto'),
      showFps: typeof r.showFps === 'boolean' ? r.showFps : false,
    };
  }
  // Skins earned by promotions are always granted, even if the list was lost.
  for (let t = 0; t < Math.min(s.tier, TIERS.length); t++) {
    if (!s.skins.includes(TIERS[t].skin)) s.skins.push(TIERS[t].skin);
  }
  return s;
}

export function cleanName(name: string): string {
  const n = name.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 12).toUpperCase();
  return n || 'PLAYER';
}

// ---------------------------------------------------------------- league rules

export function stageRecord(s: SaveData, id: string): StageRecord | undefined {
  return s.stages[id];
}

export function isTierUnlocked(s: SaveData, t: number): boolean {
  return t >= 0 && t < TIERS.length && t <= s.tier;
}

export function isChampion(s: SaveData): boolean {
  return s.tier >= TIERS.length;
}

/** Stars earned on the four regular stages of a tier. */
export function tierStars(s: SaveData, t: number): number {
  return tierStages(t)
    .filter((st) => st.index < 4)
    .reduce((sum, st) => sum + (s.stages[st.id]?.stars ?? 0), 0);
}

export interface QualifierStatus {
  cleared: number;
  stars: number;
  needed: number;
  unlocked: boolean;
}

export function qualifierStatus(s: SaveData, t: number): QualifierStatus {
  const regular = tierStages(t).filter((st) => st.index < 4);
  const cleared = regular.filter((st) => (s.stages[st.id]?.stars ?? 0) > 0).length;
  const stars = tierStars(s, t);
  const needed = TIERS[t].qualify;
  return { cleared, stars, needed, unlocked: isTierUnlocked(s, t) && cleared === regular.length && stars >= needed };
}

export function isStageUnlocked(s: SaveData, stage: StageDef): boolean {
  if (!isTierUnlocked(s, stage.tier)) return false;
  if (stage.index === 0) return true;
  if (stage.index < 4) {
    const prev = tierStages(stage.tier)[stage.index - 1];
    return (s.stages[prev.id]?.stars ?? 0) > 0;
  }
  return qualifierStatus(s, stage.tier).unlocked;
}

export function totalStars(s: SaveData): number {
  return STAGES.reduce((sum, st) => sum + (s.stages[st.id]?.stars ?? 0), 0);
}

export const MAX_STARS = STAGES.length * 3;

export function totalLP(s: SaveData): number {
  return STAGES.reduce((sum, st) => sum + (s.stages[st.id]?.lp ?? 0), 0);
}

export function isSkinUnlocked(s: SaveData, id: string): boolean {
  return s.skins.includes(id);
}

/** Arcade arenas open up as the league reaches them. */
export function isArenaUnlocked(s: SaveData, arena: string): boolean {
  if (arena === 'horizon' || arena === 'proving') return true;
  return STAGES.some((st) => st.arena === arena && isStageUnlocked(s, st));
}

export interface StageOutcome {
  stars: number;
  prevStars: number;
  newBest: boolean;
  firstClear: boolean;
  lp: number;
  promoted: boolean;
  skinUnlocked: string | null;
  qualifierUnlocked: boolean;
  next: StageDef | null;
}

export function applyStageResult(s: SaveData, stage: StageDef, difficulty: number, r: GameResult): StageOutcome {
  const qualifier = tierStages(stage.tier).find((x) => x.index === 4)!;
  const qualifierWasOpen = isStageUnlocked(s, qualifier);
  const rec: StageRecord = s.stages[stage.id] ?? { stars: 0, best: 0, bestDiff: -1, lp: 0, plays: 0, clears: 0 };
  const prevStars = rec.stars;
  const firstClear = r.success && rec.clears === 0;
  const lp = r.success ? Math.round(r.score * DIFFICULTIES[difficulty].points) : 0;
  rec.plays++;
  let newBest = false;
  if (r.success) {
    rec.clears++;
    rec.stars = Math.max(rec.stars, r.stars);
    rec.bestDiff = Math.max(rec.bestDiff, difficulty);
    rec.lp = Math.max(rec.lp, lp);
    if (r.score > rec.best) {
      newBest = true;
      rec.best = r.score;
    }
  }
  s.stages[stage.id] = rec;

  s.stats.games++;
  s.stats.food += r.food;
  s.stats.seconds += r.time;
  s.stats.bestLength = Math.max(s.stats.bestLength, r.length);

  let promoted = false;
  let skinUnlocked: string | null = null;
  if (stage.index === 4 && r.success && s.tier === stage.tier) {
    s.tier = stage.tier + 1;
    promoted = true;
    const skin = TIERS[stage.tier].skin;
    if (!s.skins.includes(skin)) {
      s.skins.push(skin);
      skinUnlocked = skin;
    }
  }

  const list = tierStages(stage.tier);
  let next: StageDef | null = null;
  if (stage.index < 4) {
    const cand = list[stage.index + 1];
    if (cand && isStageUnlocked(s, cand)) next = cand;
  } else if (stage.tier + 1 < TIERS.length && isTierUnlocked(s, stage.tier + 1)) {
    next = tierStages(stage.tier + 1)[0];
  }

  return {
    stars: r.stars,
    prevStars,
    newBest,
    firstClear,
    lp,
    promoted,
    skinUnlocked,
    qualifierUnlocked: !qualifierWasOpen && isStageUnlocked(s, qualifier),
    next,
  };
}

// ---------------------------------------------------------------- arcade

export function arcadeKey(arena: string, difficulty: number, rivals: number): string {
  return `${arena}|${difficulty}|${rivals}`;
}

export interface ArcadeOutcome {
  /** 1-based position in the table, 0 if it did not place. */
  rank: number;
  best: boolean;
  skinsUnlocked: string[];
}

export function applyArcadeResult(s: SaveData, key: string, r: GameResult, now = Date.now()): ArcadeOutcome {
  const table = s.arcade[key] ?? [];
  const entry: ArcadeScore = { score: r.score, length: r.length, name: s.name, date: now };
  const best = table.length === 0 || r.score > table[0].score;
  let rank = 0;
  if (r.score > 0) {
    table.push(entry);
    table.sort((a, b) => b.score - a.score || a.date - b.date);
    const pos = table.indexOf(entry);
    if (pos < ARCADE_TABLE_SIZE) rank = pos + 1;
    s.arcade[key] = table.slice(0, ARCADE_TABLE_SIZE);
  }
  s.stats.games++;
  s.stats.food += r.food;
  s.stats.seconds += r.time;
  s.stats.bestLength = Math.max(s.stats.bestLength, r.length);
  s.stats.bestArcade = Math.max(s.stats.bestArcade, r.score);
  const skinsUnlocked: string[] = [];
  for (const k of SKINS) {
    if (k.unlock.kind === 'arcade' && r.score >= k.unlock.score && !s.skins.includes(k.id)) {
      s.skins.push(k.id);
      skinsUnlocked.push(k.id);
    }
  }
  return { rank, best: best && r.score > 0, skinsUnlocked };
}

// ---------------------------------------------------------------- storage

const STORAGE_KEY = 'serpent-league/save/v1';

/** Persists the save in localStorage when the browser allows it; otherwise keeps it in memory. */
export class SaveStore {
  data: SaveData;
  persistent = false;

  constructor() {
    this.data = defaultSave();
    try {
      const ls = globalThis.localStorage;
      if (!ls) return;
      const raw = ls.getItem(STORAGE_KEY);
      this.data = sanitizeSave(raw ? JSON.parse(raw) : null);
      ls.setItem(STORAGE_KEY, JSON.stringify(this.data));
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
  }

  save(): void {
    if (!this.persistent) return;
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      this.persistent = false;
    }
  }

  reset(): void {
    const settings = this.data.settings;
    const name = this.data.name;
    this.data = defaultSave();
    this.data.settings = settings;
    this.data.name = name;
    this.save();
  }
}
