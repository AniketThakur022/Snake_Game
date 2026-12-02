import { DOWN, LEFT, RIGHT, UP, type Arena, type Dir } from '../core/arena';
import type { Game } from '../core/game';
import {
  ARENA_DEFS,
  DIFFICULTIES,
  OBJECTIVE_LABEL,
  RIVAL_COLORS,
  RIVAL_NAMES,
  SKINS,
  STAGES,
  TIERS,
  describeObjective,
  getArena,
  getSkin,
  stageClock,
  tierStages,
  type SkinDef,
  type StageDef,
} from '../core/levels';
import {
  MAX_STARS,
  arcadeKey,
  isArenaUnlocked,
  isChampion,
  isSkinUnlocked,
  isStageUnlocked,
  isTierUnlocked,
  qualifierStatus,
  totalLP,
  totalStars,
  type SaveData,
} from '../core/progress';
import { PORTAL_COLORS } from '../render/themes';

export interface UiHost {
  readonly save: SaveData;
  readonly persistent: boolean;
  click(): void;
  playStage(stage: StageDef): void;
  playArcade(): void;
  previewTier(t: number): void;
  previewSkin(id: string): void;
  setSkin(id: string): void;
  settingsChanged(): void;
  resetProgress(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  pressDir(d: Dir): void;
  persist(): void;
  toggleFullscreen(): void;
}

export interface ResultsModel {
  title: string;
  tone: 'win' | 'lose' | 'promo';
  subtitle: string;
  stars: number | null;
  score: number;
  rows: Array<[string, string]>;
  unlock: SkinDef | null;
  note: string;
  next: boolean;
  arcadeTable: { key: string; rank: number } | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const clock = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

const ICON = {
  star: '<path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z"/>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  arrow: (rot: number) => `<svg viewBox="0 0 24 24" fill="currentColor" style="transform:rotate(${rot}deg)"><path d="M12 5l7 9H5z"/></svg>`,
  kind: {
    score: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M13 2L4 14h6l-1 8 9-12h-6z"/></svg>',
    grow: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 18l8-6 8 6M4 11l8-6 8 6"/></svg>',
    survive: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z"/></svg>',
    race: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M5 21V3h2v1h11l-2 4 2 4H7v9z"/></svg>',
  } as Record<string, string>,
};

function starsHtml(n: number, big = false): string {
  let s = `<span class="stars${big ? ' big' : ''}" role="img" aria-label="${n} of 3 stars">`;
  for (let i = 0; i < 3; i++) s += `<svg viewBox="0 0 24 24" class="${i < n ? 'star-on' : 'star-off'}">${ICON.star}</svg>`;
  return s + '</span>';
}

function tierBadge(t: number, size = 46): string {
  const tier = TIERS[t];
  const id = `tb${t}${size}`;
  return `<svg class="badge" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset=".45" stop-color="${tier.color}"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient></defs>
    <path d="M24 3l18 10.5v21L24 45 6 34.5v-21z" fill="url(#${id})" stroke="${tier.color}" stroke-width="1.5"/>
    <path d="M24 9l13 7.5v15L24 39l-13-7.5v-15z" fill="none" stroke="rgba(255,255,255,.35)"/>
    <text x="24" y="30.5" text-anchor="middle" font-family="Russo One, sans-serif" font-size="17" fill="#160c05">${tier.name[0]}</text></svg>`;
}

function skinSwatch(s: SkinDef): string {
  return `<div class="swatch" style="background:linear-gradient(90deg, ${s.colors[0]}, ${s.colors[1]} 55%, ${s.colors[2]})"></div>`;
}

function skinRequirement(s: SkinDef): string {
  switch (s.unlock.kind) {
    case 'default':
      return 'Starter skin';
    case 'tier':
      return `Win the ${TIERS[s.unlock.tier].name} Qualifier`;
    case 'arcade':
      return `Score ${fmt(s.unlock.score)} in Arcade`;
  }
}

/** Draws an arena layout as a small picture. */
export function drawMinimap(canvas: HTMLCanvasElement, arena: Arena, accent: string, rivals = 0): void {
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 240;
  const cell = Math.max(2, Math.floor((cssW * scale) / (arena.width + 2)));
  canvas.width = cell * (arena.width + 2);
  canvas.height = cell * (arena.height + 2);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#0a0b12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  for (let x = 0; x <= arena.width; x++) {
    ctx.beginPath();
    ctx.moveTo((x + 1) * cell + 0.5, cell);
    ctx.lineTo((x + 1) * cell + 0.5, (arena.height + 1) * cell);
    ctx.stroke();
  }
  for (let y = 0; y <= arena.height; y++) {
    ctx.beginPath();
    ctx.moveTo(cell, (y + 1) * cell + 0.5);
    ctx.lineTo((arena.width + 1) * cell, (y + 1) * cell + 0.5);
    ctx.stroke();
  }
  ctx.fillStyle = accent;
  if (!arena.wrap) {
    ctx.fillRect(0, 0, canvas.width, cell);
    ctx.fillRect(0, canvas.height - cell, canvas.width, cell);
    ctx.fillRect(0, 0, cell, canvas.height);
    ctx.fillRect(canvas.width - cell, 0, cell, canvas.height);
  } else {
    ctx.setLineDash([cell * 0.6, cell * 0.6]);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(1, cell * 0.25);
    ctx.strokeRect(cell * 0.5, cell * 0.5, canvas.width - cell, canvas.height - cell);
    ctx.setLineDash([]);
  }
  for (let i = 0; i < arena.size; i++) {
    if (arena.blocks[i]) ctx.fillRect((arena.cx(i) + 1) * cell, (arena.cy(i) + 1) * cell, cell, cell);
  }
  arena.portals.forEach(([a, b], k) => {
    ctx.fillStyle = PORTAL_COLORS[k % PORTAL_COLORS.length];
    for (const c of [a, b]) {
      ctx.beginPath();
      ctx.arc((arena.cx(c) + 1.5) * cell, (arena.cy(c) + 1.5) * cell, cell * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  const dot = (c: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc((arena.cx(c) + 1.5) * cell, (arena.cy(c) + 1.5) * cell, cell * 0.5, 0, Math.PI * 2);
    ctx.fill();
  };
  dot(arena.playerStart.cell, '#5dffa8');
  for (let r = 0; r < Math.min(rivals, arena.rivalStarts.length); r++) dot(arena.rivalStarts[r].cell, RIVAL_COLORS[r][1]);
}

export class UI {
  private backAction: (() => void) | null = null;
  private hud: {
    root: HTMLElement;
    score: HTMLElement;
    combo: HTMLElement;
    comboText: HTMLElement;
    comboBar: HTMLElement;
    goal: HTMLElement;
    time: HTMLElement;
    timeBox: HTMLElement;
    toasts: HTMLElement;
    countdown: HTMLElement;
    fps: HTMLElement | null;
    last: Record<string, string>;
  } | null = null;
  leagueTier = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: UiHost,
  ) {}

  /** Esc / gamepad B. */
  back(): boolean {
    const dlg = this.root.querySelector('.dialog-back');
    if (dlg) {
      dlg.remove();
      return true;
    }
    if (this.backAction) {
      this.host.click();
      this.backAction();
      return true;
    }
    return false;
  }

  private mount(html: string, back: (() => void) | null, actions: Record<string, (el: HTMLElement) => void>): HTMLElement {
    this.hud = null;
    this.root.innerHTML = html;
    this.backAction = back;
    this.bind(this.root, actions);
    const first = this.root.querySelector<HTMLElement>('[data-autofocus]');
    first?.focus({ preventScroll: true });
    return this.root;
  }

  private bind(scope: HTMLElement, actions: Record<string, (el: HTMLElement) => void>): void {
    scope.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
      const name = el.dataset.act!;
      const fn = actions[name];
      if (!fn) return;
      el.addEventListener('click', () => {
        if (el.hasAttribute('disabled') || el.classList.contains('locked')) return;
        this.host.click();
        fn(el);
      });
    });
  }

  private header(title: string, sub = ''): string {
    return `<div class="head"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button>
      <div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
  }

  // ------------------------------------------------------------ title

  showTitle(): void {
    const s = this.host.save;
    const tier = Math.min(s.tier, TIERS.length - 1);
    const rank = isChampion(s) ? 'Grand Champion' : `${TIERS[tier].name} League`;
    this.mount(
      `<div class="screen">
        <div class="title-wrap">
          <div>
            <h1 class="logo"><span class="l1">SERPENT</span><span class="l2">LEAGUE</span></h1>
            <p class="tagline">The keypad classic, rebuilt as a 3D league. Climb seven tiers, qualify against rival snakes and rule the grid.</p>
            <div class="profile">
              ${tierBadge(tier, 40)}
              <span class="chip">Rank <b>${rank}</b></span>
              <span class="chip">Stars <b>${totalStars(s)}/${MAX_STARS}</b></span>
              <span class="chip">League points <b>${fmt(totalLP(s))}</b></span>
            </div>
            ${this.host.persistent ? '' : '<p class="storage-note">This browser is not keeping saved data, so progress lasts until the page closes.</p>'}
          </div>
          <div class="panel menu">
            <button class="btn primary" data-act="league" data-autofocus>League <small>${isChampion(s) ? 'All tiers cleared' : `Tier ${tier + 1} of ${TIERS.length}`}</small></button>
            <button class="btn" data-act="arcade">Arcade <small>Endless, high scores</small></button>
            <button class="btn" data-act="skins">Skins <small>${s.skins.length}/${SKINS.length} unlocked</small></button>
            <button class="btn" data-act="settings">Settings <small>Graphics, sound, controls</small></button>
            <button class="btn" data-act="help">How to play</button>
          </div>
        </div>
      </div>`,
      null,
      {
        league: () => this.showLeague(Math.min(s.tier, TIERS.length - 1)),
        arcade: () => this.showArcade(),
        skins: () => this.showSkins(),
        settings: () => this.showSettings(() => this.showTitle()),
        help: () => this.showHelp(),
      },
    );
  }

  // ------------------------------------------------------------ league

  showLeague(t = this.leagueTier): void {
    const s = this.host.save;
    this.leagueTier = t;
    this.host.previewTier(t);
    const tier = TIERS[t];
    const unlocked = isTierUnlocked(s, t);
    const q = qualifierStatus(s, t);
    const tabs = TIERS.map((tt, i) => {
      const open = isTierUnlocked(s, i);
      const st = tierStages(i).reduce((a, x) => a + (s.stages[x.id]?.stars ?? 0), 0);
      return `<button class="tier-tab${i === t ? ' active' : ''}${open ? '' : ' locked'}" style="--tc:${tt.color}" data-act="tier" data-tier="${i}" aria-pressed="${i === t}">
        ${tierBadge(i)}<span>${tt.name}</span><small>${open ? `${st}/15 stars` : 'Locked'}</small></button>`;
    }).join('');
    const cards = tierStages(t).map((st, i) => {
      const open = isStageUnlocked(s, st);
      const rec = s.stages[st.id];
      const isQ = st.index === 4;
      let lock = '';
      if (!open) {
        if (!unlocked) lock = `Win the ${TIERS[Math.max(0, t - 1)].name} Qualifier`;
        else if (isQ) lock = `Clear all four stages and earn ${q.needed} stars (${q.stars}/${q.needed})`;
        else lock = 'Clear the previous stage';
      }
      return `<button class="card${isQ ? ' qualifier' : ''}${open ? '' : ' locked'}" style="animation-delay:${i * 40}ms" data-act="stage" data-stage="${st.id}" ${open ? '' : 'aria-disabled="true"'}>
        <span class="num">${isQ ? 'QUALIFIER' : `STAGE ${i + 1}`}</span>
        <span class="name">${esc(st.name)}</span>
        <span class="kind">${ICON.kind[st.kind]} ${OBJECTIVE_LABEL[st.kind]}${st.rivals ? ` · ${st.rivals} rival${st.rivals > 1 ? 's' : ''}` : ''}</span>
        ${open ? starsHtml(rec?.stars ?? 0) : `<span class="lock">${ICON.lock} ${lock}</span>`}
        ${rec && rec.best > 0 ? `<span class="best">Best ${fmt(rec.best)}${rec.bestDiff >= 0 ? ` · ${DIFFICULTIES[rec.bestDiff].name}` : ''}</span>` : ''}
      </button>`;
    }).join('');
    const promoted = s.tier > t;
    const pct = Math.min(100, (q.stars / 12) * 100);
    this.mount(
      `<div class="screen scroll"><div class="panel wide">
        ${this.header('League', 'Clear stages to earn stars. Enough stars open the Qualifier; win it to move up a tier.')}
        <div class="tiers" role="tablist">${tabs}</div>
        <div class="tier-info">
          <div><span class="eyebrow">${tier.name.toUpperCase()} LEAGUE</span><h3>${esc(tier.motto)}</h3></div>
          <div style="min-width:220px">
            <div class="row between" style="font-size:14px;margin-bottom:6px"><span>${q.stars}/12 stars</span><span>${promoted ? 'Qualified' : `Qualifier needs ${q.needed}`}</span></div>
            <div class="meter"><i style="width:${pct}%"></i></div>
          </div>
        </div>
        <div class="stages">${cards}</div>
      </div></div>`,
      () => this.showTitle(),
      {
        back: () => this.showTitle(),
        tier: (el) => this.showLeague(Number(el.dataset.tier)),
        stage: (el) => {
          const st = STAGES.find((x) => x.id === el.dataset.stage);
          if (st && isStageUnlocked(s, st)) this.showBriefing(st);
        },
      },
    );
    this.root.querySelector<HTMLElement>('.tier-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  private difficultyPicker(selected: number): string {
    return `<div class="diffs" role="radiogroup" aria-label="Difficulty">${DIFFICULTIES.map(
      (d, i) => `<button class="diff${i === selected ? ' active' : ''}" role="radio" aria-checked="${i === selected}" data-act="diff" data-diff="${i}">${d.name}</button>`,
    ).join('')}</div>`;
  }

  private difficultyNote(i: number): string {
    const d = DIFFICULTIES[i];
    return `${d.blurb} Speed ${d.speed.toFixed(1)}–${d.max.toFixed(0)} cells/s · ×${d.points} league points.`;
  }

  showBriefing(stage: StageDef): void {
    const s = this.host.save;
    const tier = TIERS[stage.tier];
    const arena = getArena(stage.arena);
    const rec = s.stages[stage.id];
    const render = () => {
      const diff = s.difficulty;
      const t = stageClock(stage, diff);
      const th =
        stage.kind === 'score'
          ? stage.stars.map((v, i) => `<div class="threshold">${starsHtml(i + 1)}<b>${fmt(v)} pts</b></div>`).join('')
          : `<div class="threshold">${starsHtml(1)}<b>${stage.kind === 'race' ? 'Win the race' : stage.kind === 'grow' ? `Reach length ${stage.target}` : 'Survive'}</b></div>` +
            stage.stars.slice(1).map((v, i) => `<div class="threshold">${starsHtml(i + 2)}<b>and ${fmt(v)} pts</b></div>`).join('');
      this.mount(
        `<div class="screen scroll"><div class="panel wide">
          ${this.header(esc(stage.name), `${tier.name} League · ${stage.index === 4 ? 'Qualifier' : `Stage ${stage.index + 1}`} · ${OBJECTIVE_LABEL[stage.kind]}`)}
          <div class="brief">
            <div>
              <p class="obj">${esc(describeObjective(stage, diff))}</p>
              <dl class="facts">
                <dt>Arena</dt><dd>${esc(arena.name)} · ${arena.wrap ? 'edges wrap' : 'walled'}</dd>
                <dt>Clock</dt><dd>${clock(t)}</dd>
                ${stage.rivals ? `<dt>Rivals</dt><dd>${RIVAL_NAMES.slice(0, stage.rivals).join(', ')}</dd>` : ''}
                ${stage.hazard ? `<dt>Hazards</dt><dd>Falling debris every ${stage.hazard.every}s</dd>` : ''}
                ${rec && rec.best > 0 ? `<dt>Your best</dt><dd>${fmt(rec.best)} · ${rec.stars} star${rec.stars === 1 ? '' : 's'}</dd>` : ''}
              </dl>
              <div class="thresholds">${th}</div>
            </div>
            <div>
              <canvas class="minimap" aria-label="Arena layout"></canvas>
              <h3 style="margin-top:16px">Difficulty</h3>
              ${this.difficultyPicker(diff)}
              <p class="diff-note">${this.difficultyNote(diff)}</p>
              <button class="btn primary center" data-act="start" data-autofocus>Start</button>
            </div>
          </div>
        </div></div>`,
        () => this.showLeague(stage.tier),
        {
          back: () => this.showLeague(stage.tier),
          diff: (el) => {
            s.difficulty = Number(el.dataset.diff);
            this.host.persist();
            render();
          },
          start: () => this.host.playStage(stage),
        },
      );
      const c = this.root.querySelector<HTMLCanvasElement>('.minimap');
      if (c) drawMinimap(c, arena, tier.color, stage.rivals ?? 0);
    };
    render();
  }

  // ------------------------------------------------------------ arcade

  showArcade(): void {
    const s = this.host.save;
    const accent = TIERS[Math.min(s.tier, TIERS.length - 1)].color;
    if (!isArenaUnlocked(s, s.arcadeArena)) s.arcadeArena = 'horizon';
    const render = () => {
      const key = arcadeKey(s.arcadeArena, s.difficulty, s.arcadeRivals);
      const table = s.arcade[key] ?? [];
      const arenas = ARENA_DEFS.map((a) => {
        const open = isArenaUnlocked(s, a.id);
        return `<button class="arena-pick${a.id === s.arcadeArena ? ' active' : ''}${open ? '' : ' locked'}" data-act="arena" data-arena="${a.id}" aria-pressed="${a.id === s.arcadeArena}">
          <canvas data-map="${a.id}"></canvas><span>${open ? esc(a.name) : `${ICON.lock} ${esc(a.name)}`}</span></button>`;
      }).join('');
      const rows = table.length
        ? table.map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.name)}</td><td class="num">${fmt(e.length)}</td><td class="num">${fmt(e.score)}</td></tr>`).join('')
        : '<tr><td colspan="4" style="color:var(--muted)">No scores yet for this setup.</td></tr>';
      this.mount(
        `<div class="screen scroll"><div class="panel wide">
          ${this.header('Arcade', 'Endless classic snake. Food speeds you up; harder difficulties multiply every point.')}
          <div class="brief">
            <div>
              <h3>Arena</h3>
              <div class="arenas">${arenas}</div>
              <p class="diff-note" style="margin-top:10px">More arenas open as you progress through the League.</p>
            </div>
            <div>
              <h3>Difficulty</h3>
              ${this.difficultyPicker(s.difficulty)}
              <p class="diff-note">${this.difficultyNote(s.difficulty)}</p>
              <div class="row between" style="margin-bottom:16px"><h3 style="margin:0">Rivals</h3>
                <div class="seg" role="radiogroup" aria-label="Rivals">${[0, 1, 2, 3].map((n) => `<button class="${n === s.arcadeRivals ? 'active' : ''}" data-act="rivals" data-n="${n}" role="radio" aria-checked="${n === s.arcadeRivals}">${n}</button>`).join('')}</div>
              </div>
              <button class="btn primary center" data-act="play" data-autofocus>Play</button>
              <h3 style="margin-top:20px">High scores</h3>
              <table class="scores"><thead><tr><th>#</th><th>Name</th><th class="num">Length</th><th class="num">Score</th></tr></thead><tbody>${rows}</tbody></table>
            </div>
          </div>
        </div></div>`,
        () => this.showTitle(),
        {
          back: () => this.showTitle(),
          arena: (el) => {
            s.arcadeArena = el.dataset.arena!;
            this.host.persist();
            render();
          },
          diff: (el) => {
            s.difficulty = Number(el.dataset.diff);
            this.host.persist();
            render();
          },
          rivals: (el) => {
            s.arcadeRivals = Number(el.dataset.n);
            this.host.persist();
            render();
          },
          play: () => this.host.playArcade(),
        },
      );
      this.root.querySelectorAll<HTMLCanvasElement>('canvas[data-map]').forEach((c) => drawMinimap(c, getArena(c.dataset.map!), accent));
    };
    render();
  }

  // ------------------------------------------------------------ skins

  showSkins(): void {
    const s = this.host.save;
    const render = () => {
      const cards = SKINS.map((k) => {
        const open = isSkinUnlocked(s, k.id);
        return `<button class="skin${k.id === s.skin ? ' active' : ''}${open ? '' : ' locked'}" data-act="skin" data-skin="${k.id}" aria-pressed="${k.id === s.skin}">
          ${skinSwatch(k)}<b>${open ? '' : ICON.lock} ${esc(k.name)}</b><small>${k.id === s.skin ? 'Equipped' : open ? 'Tap to equip' : skinRequirement(k)}</small></button>`;
      }).join('');
      this.mount(
        `<div class="screen scroll"><div class="panel wide">
          ${this.header('Skins', 'Every promotion unlocks a new skin. The arena behind this panel shows the one you pick.')}
          <div class="skins">${cards}</div>
        </div></div>`,
        () => this.showTitle(),
        {
          back: () => this.showTitle(),
          skin: (el) => {
            const id = el.dataset.skin!;
            if (!isSkinUnlocked(s, id)) return;
            this.host.setSkin(id);
            render();
          },
        },
      );
    };
    render();
  }

  // ------------------------------------------------------------ settings

  showSettings(back: () => void): void {
    const s = this.host.save;
    const st = s.settings;
    const seg = (name: string, value: string, options: Array<[string, string]>) =>
      `<div class="seg" role="radiogroup">${options.map(([v, label]) => `<button class="${v === value ? 'active' : ''}" data-act="${name}" data-v="${v}" role="radio" aria-checked="${v === value}">${label}</button>`).join('')}</div>`;
    const render = () => {
      this.mount(
        `<div class="screen scroll"><div class="panel narrow" style="margin:auto">
          ${this.header('Settings')}
          <div class="settings">
            <div class="setting"><label>Graphics<small>Auto lowers detail if frames drop</small></label>${seg('quality', st.quality, [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High'], ['ultra', 'Ultra']])}</div>
            <div class="setting"><label>Camera</label>${seg('camera', st.camera, [['cinematic', 'Cinematic'], ['top', 'Top-down']])}</div>
            <div class="setting"><label for="mus">Music</label><input id="mus" type="range" min="0" max="1" step="0.05" value="${st.music}"></div>
            <div class="setting"><label for="sfx">Sound effects</label><input id="sfx" type="range" min="0" max="1" step="0.05" value="${st.sfx}"></div>
            <div class="setting"><label>Screen shake</label>${seg('shake', String(st.shake), [['true', 'On'], ['false', 'Off']])}</div>
            <div class="setting"><label>Touch pad<small>On-screen arrows; you can always swipe</small></label>${seg('dpad', st.dpad, [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']])}</div>
            <div class="setting"><label>Frame counter</label>${seg('fps', String(st.showFps), [['true', 'On'], ['false', 'Off']])}</div>
            <div class="setting"><label for="pname">Player name<small>Shown in Arcade high scores</small></label><input id="pname" type="text" maxlength="12" value="${esc(s.name)}" autocomplete="off"></div>
            <div class="row"><button class="btn small" data-act="fullscreen">Toggle fullscreen</button><button class="btn small danger" data-act="reset">Reset progress</button></div>
          </div>
        </div></div>`,
        back,
        {
          back,
          quality: (el) => { st.quality = el.dataset.v as typeof st.quality; this.changed(render); },
          camera: (el) => { st.camera = el.dataset.v as typeof st.camera; this.changed(render); },
          shake: (el) => { st.shake = el.dataset.v === 'true'; this.changed(render); },
          dpad: (el) => { st.dpad = el.dataset.v as typeof st.dpad; this.changed(render); },
          fps: (el) => { st.showFps = el.dataset.v === 'true'; this.changed(render); },
          fullscreen: () => this.host.toggleFullscreen(),
          reset: () =>
            this.confirm('Reset all progress?', 'Stars, tiers, skins and high scores will be cleared. Settings stay.', 'Reset', () => {
              this.host.resetProgress();
              render();
            }),
        },
      );
      const mus = this.root.querySelector<HTMLInputElement>('#mus')!;
      const sfx = this.root.querySelector<HTMLInputElement>('#sfx')!;
      mus.addEventListener('input', () => { st.music = Number(mus.value); this.host.settingsChanged(); });
      sfx.addEventListener('input', () => { st.sfx = Number(sfx.value); this.host.settingsChanged(); });
      sfx.addEventListener('change', () => this.host.click());
      const name = this.root.querySelector<HTMLInputElement>('#pname')!;
      name.addEventListener('change', () => {
        s.name = name.value;
        this.host.settingsChanged();
      });
    };
    render();
  }

  private changed(render: () => void): void {
    this.host.settingsChanged();
    render();
  }

  // ------------------------------------------------------------ help

  showHelp(): void {
    this.mount(
      `<div class="screen scroll"><div class="panel wide">
        ${this.header('How to play')}
        <div class="help">
          <section><h3>Controls</h3>
            <p><kbd>Arrows</kbd> <kbd>WASD</kbd> or the keypad layout <kbd>2</kbd> <kbd>4</kbd> <kbd>6</kbd> <kbd>8</kbd> steer.</p>
            <p>On touch screens, swipe anywhere or use the on-screen pad. Gamepads work too.</p>
            <p><kbd>P</kbd> or <kbd>Space</kbd> pauses, <kbd>M</kbd> mutes, <kbd>R</kbd> restarts.</p></section>
          <section><h3>The basics</h3><ul>
            <li>Eat orbs to grow and score. Each one makes you a little faster.</li>
            <li>Hitting a wall, debris, another snake or yourself ends the run.</li>
            <li>On wrapping arenas the glowing edges carry you to the far side.</li>
            <li>Portals swap you to their twin, keeping your direction.</li></ul></section>
          <section><h3>Combos and gems</h3><ul>
            <li>Reach the next orb quickly to build a combo, up to ×5 points.</li>
            <li>Every fifth orb drops a bonus gem. Grab it before its ring runs out.</li></ul></section>
          <section><h3>Stage types</h3><ul>
            <li><b>Score Attack</b>: beat the target before the clock ends.</li>
            <li><b>Growth</b>: reach the length; time left becomes points.</li>
            <li><b>Survival</b>: dodge falling debris until the clock ends.</li>
            <li><b>Race</b>: be first to the food target against rival snakes.</li></ul></section>
          <section><h3>Tiers and qualifying</h3><ul>
            <li>Seven tiers from Bronze to Legend, each faster than the last.</li>
            <li>Stars from the four stages open the tier's Qualifier race.</li>
            <li>Win it to be promoted and unlock a new skin.</li></ul></section>
          <section><h3>Difficulty</h3><ul>
            <li>Eight levels from Casual to Apex change speed, rival skill and the clock.</li>
            <li>Harder settings multiply your league points and arcade scores.</li></ul></section>
        </div>
      </div></div>`,
      () => this.showTitle(),
      { back: () => this.showTitle() },
    );
  }

  // ------------------------------------------------------------ dialog

  confirm(title: string, body: string, yes: string, onYes: () => void): void {
    const wrap = document.createElement('div');
    wrap.className = 'dialog-back';
    wrap.innerHTML = `<div class="panel narrow" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3><p style="color:#dcd7e8">${esc(body)}</p>
      <div class="row end"><button class="btn small" data-act="no">Cancel</button><button class="btn small primary" data-act="yes">${esc(yes)}</button></div></div>`;
    this.root.appendChild(wrap);
    this.bind(wrap, {
      no: () => wrap.remove(),
      yes: () => {
        wrap.remove();
        onYes();
      },
    });
    wrap.querySelector<HTMLElement>('[data-act="no"]')?.focus();
  }

  // ------------------------------------------------------------ HUD

  showHud(game: Game, title: string, subtitle: string, touchPad: boolean, showFps: boolean, banner = true): void {
    const dirs: Array<[string, Dir, number]> = [['u', UP, 0], ['l', LEFT, -90], ['r', RIGHT, 90], ['d', DOWN, 180]];
    this.mount(
      `<div class="hud">
        <div class="hud-top">
          <div class="hud-box hud-score"><span class="l">SCORE</span><span class="v" id="h-score">0</span>
            <div class="combo off" id="h-combo"><span id="h-combo-t">×1</span><span class="bar"><i id="h-combo-b" style="width:0%"></i></span></div></div>
          <div class="hud-box hud-goal" id="h-goal"></div>
          <div class="hud-right">
            <div class="hud-box hud-time" id="h-timebox"><span class="l" id="h-time-l">TIME</span><div class="v" id="h-time">0:00</div></div>
            <button class="icon-btn pause-btn" data-act="pause" aria-label="Pause">${ICON.pause}</button>
          </div>
        </div>
        <div class="hud-bottom"><span class="chip">${esc(subtitle)}</span></div>
        <div class="toasts" id="h-toasts"></div>
        <div class="countdown" id="h-count"></div>
        ${banner ? `<div class="stage-banner" id="h-banner"><b>${esc(title)}</b><span>${esc(subtitle)}</span></div>` : ''}
        ${touchPad ? `<div class="dpad">${dirs.map(([c, , rot]) => `<button class="${c}" data-dir="${c}" aria-label="Move">${ICON.arrow(rot)}</button>`).join('')}</div>` : ''}
        ${showFps ? '<div class="fps" id="h-fps"></div>' : ''}
      </div>`,
      null,
      { pause: () => this.host.pause() },
    );
    const q = <T extends HTMLElement>(id: string) => this.root.querySelector<T>(`#${id}`)!;
    this.hud = {
      root: this.root.querySelector('.hud')!,
      score: q('h-score'),
      combo: q('h-combo'),
      comboText: q('h-combo-t'),
      comboBar: q('h-combo-b'),
      goal: q('h-goal'),
      time: q('h-time'),
      timeBox: q('h-timebox'),
      toasts: q('h-toasts'),
      countdown: q('h-count'),
      fps: this.root.querySelector<HTMLElement>('#h-fps'),
      last: {},
    };
    this.root.querySelectorAll<HTMLButtonElement>('.dpad button').forEach((b) => {
      const d = dirs.find(([c]) => c === b.dataset.dir)![1];
      const fire = (e: Event) => {
        e.preventDefault();
        this.host.pressDir(d);
      };
      b.addEventListener('touchstart', fire, { passive: false });
      b.addEventListener('mousedown', fire);
    });
    if (game.cfg.objective.timeLimit <= 0) q('h-time-l').textContent = 'LENGTH';
    window.setTimeout(() => this.root.querySelector('#h-banner')?.remove(), 2600);
    this.updateHud(game, 0);
  }

  private set(key: string, el: HTMLElement, value: string, html = false): void {
    const h = this.hud!;
    if (h.last[key] === value) return;
    h.last[key] = value;
    if (html) el.innerHTML = value;
    else el.textContent = value;
  }

  updateHud(game: Game, fps: number): void {
    const h = this.hud;
    if (!h) return;
    const p = game.player;
    const o = game.cfg.objective;
    this.set('score', h.score, fmt(p.score));
    const mult = Math.min(p.streak, 5);
    const comboOn = p.comboLeft > 0 && p.streak > 0;
    this.set('comboT', h.comboText, `×${Math.max(1, Math.min(mult + (comboOn ? 1 : 0), 5))}`);
    h.combo.classList.toggle('off', !comboOn);
    const w = comboOn ? Math.round((p.comboLeft / Math.max(1, p.comboWindow)) * 100) : 0;
    this.set('comboW', h.comboBar, String(w));
    h.comboBar.style.width = `${w}%`;

    if (o.timeLimit > 0) {
      const left = game.timeLeft();
      this.set('time', h.time, clock(left));
      h.timeBox.classList.toggle('low', left <= 10 && o.kind !== 'survive');
    } else {
      this.set('time', h.time, String(p.length));
    }

    let goal = '';
    switch (o.kind) {
      case 'score': {
        const next = o.stars.find((v) => p.score < v);
        const got = o.stars.filter((v) => p.score >= v).length;
        goal = `<div class="t">SCORE ATTACK</div><div class="v">${next !== undefined ? `Next star at ${fmt(next)}` : 'All stars earned'}</div><div class="goal-stars">${starsHtml(got)}</div>`;
        break;
      }
      case 'grow':
        goal = `<div class="t">GROW</div><div class="v">Length ${Math.min(o.target, p.length + p.grow)} / ${o.target}</div>`;
        break;
      case 'survive':
        goal = `<div class="t">SURVIVE</div><div class="v">${clock(game.timeLeft())} to go</div>`;
        break;
      case 'race': {
        const rows = game.snakes.map((sn, i) => {
          const color = sn.isPlayer ? 'var(--good)' : RIVAL_COLORS[(i - 1) % 3][1];
          const name = sn.isPlayer ? 'You' : RIVAL_NAMES[(i - 1) % 3];
          return `<div class="race-row${sn.alive ? '' : ' dead'}"><span style="color:${color}">${name}</span><span class="track"><i style="width:${Math.min(100, (sn.food / o.target) * 100)}%;background:${color}"></i></span><span>${sn.food}</span></div>`;
        }).join('');
        goal = `<div class="t">RACE TO ${o.target}</div><div class="race">${rows}</div>`;
        break;
      }
      case 'endless':
        goal = `<div class="t">ARCADE</div><div class="v">Speed ${game.speed.toFixed(1)}</div>`;
        break;
    }
    this.set('goal', h.goal, goal, true);
    if (h.fps) this.set('fps', h.fps, `${Math.round(fps)} fps`);
  }

  countdown(n: number): void {
    const h = this.hud;
    if (!h) return;
    h.countdown.innerHTML = `<span>${n > 0 ? n : 'GO'}</span>`;
    if (n <= 0) window.setTimeout(() => h.countdown && (h.countdown.innerHTML = ''), 900);
  }

  toast(text: string, kind: '' | 'gold' | 'bad' = ''): void {
    const h = this.hud;
    if (!h) return;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    h.toasts.appendChild(el);
    while (h.toasts.children.length > 3) h.toasts.firstElementChild?.remove();
    el.addEventListener('animationend', () => el.remove());
  }

  popup(x: number, y: number, text: string, color: string): void {
    const h = this.hud;
    if (!h) return;
    const el = document.createElement('div');
    el.className = 'pop';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = color;
    el.textContent = text;
    h.root.appendChild(el);
    el.addEventListener('animationend', () => el.remove());
  }

  // ------------------------------------------------------------ pause & results

  showPause(title: string): void {
    this.mount(
      `<div class="screen center"><div class="panel narrow menu">
        <div class="head"><div><span class="eyebrow">PAUSED</span><h2>${esc(title)}</h2></div></div>
        <button class="btn primary" data-act="resume" data-autofocus>Resume</button>
        <button class="btn" data-act="restart">Restart</button>
        <button class="btn" data-act="settings">Settings</button>
        <button class="btn" data-act="quit">Quit to menu</button>
      </div></div>`,
      () => this.host.resume(),
      {
        resume: () => this.host.resume(),
        restart: () => this.host.restart(),
        settings: () => this.showSettings(() => this.showPause(title)),
        quit: () => this.host.quit(),
      },
    );
  }

  showResults(m: ResultsModel): void {
    const s = this.host.save;
    let table = '';
    if (m.arcadeTable) {
      const list = s.arcade[m.arcadeTable.key] ?? [];
      table = `<h3>High scores</h3><table class="scores"><thead><tr><th>#</th><th>Name</th><th class="num">Length</th><th class="num">Score</th></tr></thead><tbody>${
        list.map((e, i) => `<tr class="${i + 1 === m.arcadeTable!.rank ? 'me' : ''}"><td>${i + 1}</td><td>${esc(e.name)}</td><td class="num">${fmt(e.length)}</td><td class="num">${fmt(e.score)}</td></tr>`).join('') ||
        '<tr><td colspan="4">No scores yet.</td></tr>'
      }</tbody></table>`;
    }
    this.mount(
      `<div class="screen scroll"><div class="panel narrow" style="margin:auto">
        <span class="eyebrow">${esc(m.subtitle)}</span>
        <div class="results-title ${m.tone}">${esc(m.title)}</div>
        ${m.stars !== null ? starsHtml(m.stars, true) : ''}
        <div class="big-score">${fmt(m.score)}</div>
        <table class="breakdown">${m.rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
        ${m.unlock ? `<div class="unlock">${skinSwatch(m.unlock)}<div><b>New skin: ${esc(m.unlock.name)}</b><br><small>Equip it from the Skins menu.</small></div></div>` : ''}
        ${m.note ? `<p style="color:#dcd7e8;margin:0 0 16px">${esc(m.note)}</p>` : ''}
        ${table}
        <div class="row" style="margin-top:16px">
          ${m.next ? '<button class="btn primary grow center" data-act="next" data-autofocus>Next stage</button>' : ''}
          <button class="btn ${m.next ? '' : 'primary '}grow center" data-act="retry" ${m.next ? '' : 'data-autofocus'}>${m.arcadeTable ? 'Play again' : 'Retry'}</button>
          <button class="btn grow center" data-act="menu">${m.arcadeTable ? 'Arcade menu' : 'League'}</button>
        </div>
      </div></div>`,
      () => this.host.quit(),
      {
        next: () => this.host.playStage(this.nextStage!),
        retry: () => this.host.restart(),
        menu: () => this.host.quit(),
      },
    );
  }

  nextStage: StageDef | null = null;
}

export function skinName(id: string): string {
  return getSkin(id).name;
}
