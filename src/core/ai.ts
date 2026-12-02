import { DIRS, opposite, type Dir } from './arena';
import type { Game, Snake } from './game';

/** Tunable behaviour of a computer-controlled snake. */
export interface AiBrain {
  skill: number;
  /** Chance per tick of taking a random (but not instantly fatal) turn. */
  mistake: number;
  /** Ticks before a newly spawned food is noticed, and ticks spent idling after a meal. */
  reaction: number;
  /** Check there is room to survive before committing to a path. */
  safety: boolean;
  /** Avoid squares another head could also enter this tick. */
  avoidHeads: boolean;
  /** Skip food an opponent is clearly about to take. */
  contest: boolean;
  reset(): void;
}

export function createBrain(skill: number): AiBrain {
  const k = Math.min(1, Math.max(0, skill));
  return {
    skill: k,
    mistake: 0.004 + 0.16 * Math.pow(1 - k, 1.6),
    reaction: Math.round(2 + 11 * (1 - k)),
    safety: k >= 0.3,
    avoidHeads: k >= 0.5,
    contest: k >= 0.7,
    reset() {},
  };
}

// Scratch buffers shared by all AI decisions (the simulation is single-threaded).
let bufSize = 0;
let blocked = new Uint8Array(0);
let dist = new Int32Array(0);
let first = new Int8Array(0);
let queue = new Int32Array(0);
let stamp = new Int32Array(0);
let gen = 0;

function ensure(size: number): void {
  if (bufSize === size) return;
  bufSize = size;
  blocked = new Uint8Array(size);
  dist = new Int32Array(size);
  first = new Int8Array(size);
  queue = new Int32Array(size);
  stamp = new Int32Array(size);
  gen = 0;
}

/** Count open cells reachable from `start` (stops at `limit`). */
function floodCount(game: Game, start: number, limit: number): number {
  const A = game.arena;
  gen++;
  if (gen > 2_000_000_000) {
    stamp.fill(0);
    gen = 1;
  }
  let head = 0;
  let tail = 0;
  stamp[start] = gen;
  queue[tail++] = start;
  let count = 0;
  while (head < tail) {
    const c = queue[head++];
    count++;
    if (count >= limit) return count;
    for (const d of DIRS) {
      const n = A.step(c, d);
      if (n < 0 || blocked[n] || stamp[n] === gen) continue;
      stamp[n] = gen;
      queue[tail++] = n;
    }
  }
  return count;
}

/** Room left after stepping into `cell` (the cell itself counts as occupied by our new head). */
function roomAfter(game: Game, cell: number, limit: number): number {
  const was = blocked[cell];
  blocked[cell] = 1;
  let best = 0;
  for (const d of DIRS) {
    const n = game.arena.step(cell, d);
    if (n < 0 || blocked[n]) continue;
    best = Math.max(best, floodCount(game, n, limit));
    if (best >= limit) break;
  }
  blocked[cell] = was;
  return best;
}

/**
 * How likely another head is to enter `cell` this tick: going straight is the
 * likeliest move, so a cell straight ahead of a head counts triple.
 */
function headRisk(game: Game, self: Snake, cell: number): number {
  const A = game.arena;
  let risk = 0;
  for (const o of game.snakes) {
    if (o === self || !o.alive) continue;
    for (const d of DIRS) {
      if (d === opposite(o.dir)) continue;
      if (A.step(o.head, d) === cell) risk += d === o.dir ? 3 : 1;
    }
  }
  return risk;
}

export function aiDecide(game: Game, s: Snake, brain: AiBrain): Dir {
  const A = game.arena;
  ensure(A.size);
  game.fillBlocked(blocked);
  const head = s.head;
  const back = opposite(s.dir);

  let options: Dir[] = [];
  for (const d of DIRS) {
    if (d === back) continue;
    const n = A.step(head, d);
    if (n >= 0 && !blocked[n]) options.push(d);
  }
  if (options.length === 0) return s.dir;

  if (brain.avoidHeads && options.length > 1) {
    const risks = options.map((d) => headRisk(game, s, A.step(head, d)));
    const least = Math.min(...risks);
    options = options.filter((_, i) => risks[i] === least);
  }

  if (options.length > 1 && game.rng.chance(brain.mistake)) {
    // A slip: any non-fatal move, though a careful snake still avoids dead ends.
    const pick = game.rng.pick(options);
    if (!brain.safety || roomAfter(game, A.step(head, pick), s.length + 2) >= s.length + 2) return pick;
  }

  // Breadth-first search from the head, remembering the first move of each route.
  dist.fill(-1);
  let qh = 0;
  let qt = 0;
  for (const d of options) {
    const n = A.step(head, d);
    if (dist[n] >= 0) continue;
    dist[n] = 1;
    first[n] = d;
    queue[qt++] = n;
  }
  while (qh < qt) {
    const c = queue[qh++];
    for (const d of DIRS) {
      const n = A.step(c, d);
      if (n < 0 || blocked[n] || dist[n] >= 0) continue;
      dist[n] = dist[c] + 1;
      first[n] = first[c];
      queue[qt++] = n;
    }
  }

  let target = -1;
  let bestScore = Infinity;
  const idle = game.ticks - s.lastMeal < brain.reaction;
  for (const f of idle ? [] : game.foods) {
    if (game.ticks - f.born < brain.reaction) continue;
    const d = dist[f.cell];
    if (d < 0) continue;
    let score = d;
    if (brain.contest) {
      for (const o of game.snakes) {
        if (o === s || !o.alive) continue;
        if (game.gridDistance(o.head, f.cell) + 1 < d) {
          score += 12;
          break;
        }
      }
    }
    if (score < bestScore) {
      bestScore = score;
      target = f.cell;
    }
  }
  const b = game.bonus;
  if (!idle && b && dist[b.cell] >= 0 && dist[b.cell] <= 4 + 8 * brain.skill && dist[b.cell] - 3 < bestScore) {
    target = b.cell;
  }

  const need = s.length + 2;
  if (target >= 0) {
    const d = first[target] as Dir;
    if (!brain.safety || roomAfter(game, A.step(head, d), need) >= need) return d;
  }

  // No safe route to food: take the move that keeps the most space, preferring straight on.
  let best = options[0];
  let bestRoom = -1;
  const cap = Math.max(need * 2, 64);
  for (const d of options) {
    const room = roomAfter(game, A.step(head, d), cap) + (d === s.dir ? 0.5 : 0);
    if (room > bestRoom) {
      bestRoom = room;
      best = d;
    }
  }
  return best;
}
