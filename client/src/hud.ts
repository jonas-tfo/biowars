import {
  BUY_RANGE,
  CLASSES,
  CLASS_IDS,
  MAX_RINGS,
  RING_HP,
  TEAM_COLORS,
  TEAM_NAMES,
  ringCost,
  type ClassId,
  type LobbyPlayer,
  type Phase,
  type StateMsg,
} from '@petri/shared';

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;

export interface LobbyActions {
  pick(cls: ClassId): void;
  ready(on: boolean): void;
  addBot(): void;
  removeBot(): void;
  rename(name: string): void;
  toggleView(): void;
}

export function renderLobby(
  el: HTMLElement,
  room: string,
  myId: string,
  players: LobbyPlayer[],
  message: string,
  view: '2d' | '3d',
  actions: LobbyActions,
): void {
  const me = players.find((p) => p.id === myId);
  const hasBot = players.some((p) => p.bot);
  const slot = (team: 0 | 1) => {
    const p = players.find((x) => x.team === team);
    const c = hex(TEAM_COLORS[team]);
    if (!p) return `<div class="slot" style="--c:${c}"><div class="who">${TEAM_NAMES[team]}</div><div class="meta">Waiting for a challenger…</div></div>`;
    return `<div class="slot" style="--c:${c}"><div class="who">${esc(p.name)}${p.id === myId ? ' (you)' : ''}${p.bot ? ' 🤖' : ''}</div>
      <div class="meta">${TEAM_NAMES[team]} · ${CLASSES[p.cls].name} · ${p.ready ? '✅ ready' : '… picking'}</div></div>`;
  };
  const cards = CLASS_IDS.map((id) => {
    const d = CLASSES[id];
    const ab = (k: string, a: { name: string; desc: string; cooldown: number }) =>
      `<li><kbd>${k}</kbd><b>${a.name}</b> <span class="desc">${a.cooldown}s · ${a.desc}</span></li>`;
    return `<div class="card ${me?.cls === id ? 'sel' : ''}" data-cls="${id}" style="--c:${hex(d.color)}">
      <h3><span class="dot"></span>${d.name}</h3>
      <div class="role">${d.role}</div>
      <div class="blurb">${d.blurb}</div>
      <div class="stats">HP ${d.hp} · Speed ${d.speed} · Size ${d.radius}</div>
      <ul>${ab('LMB', d.fire)}${ab('Q', d.q)}${ab('E', d.e)}${ab('R', d.r)}
      <li><kbd>★</kbd><b>${d.passive.name}</b> <span class="desc">${d.passive.desc}</span></li></ul>
    </div>`;
  }).join('');

  el.innerHTML = `<div class="lobby">
    <h1>Petri <span>PvP</span></h1>
    <div class="sub">Two colonies, one dish. Destroy the enemy colony core, and grow biofilm to protect your own.</div>
    <div class="row">
      <span>Room <b>${esc(room)}</b></span>
      <button id="copy">Copy invite link</button>
      <button id="view">View: ${view === '3d' ? '3D (third person)' : '2D (top-down)'}</button>
      <label>Name <input id="name" maxlength="16" value="${esc(me?.name ?? '')}"></label>
      ${players.length < 2 ? '<button id="bot">Practice vs bot</button>' : hasBot ? '<button id="rmbot">Remove bot</button>' : ''}
    </div>
    <div class="slots">${slot(0)}${slot(1)}</div>
    <div class="classes">${cards}</div>
    <div class="row" style="margin-top:18px">
      <button id="ready" class="primary ${me?.ready ? 'on' : ''}">${me?.ready ? 'Ready ✓ (click to cancel)' : 'Ready'}</button>
      <span class="msg">${esc(message || (players.length < 2 ? 'Share the invite link or add a bot to start.' : 'The match starts when both players are ready.'))}</span>
    </div>
    <div class="help"><kbd>WASD</kbd>move · <kbd>Mouse</kbd>aim/look (click to capture in 3D, <kbd>Esc</kbd> releases) · <kbd>LMB</kbd>attack · <kbd>Q</kbd><kbd>E</kbd><kbd>R</kbd>abilities · <kbd>Space</kbd>dash · <kbd>B</kbd>grow a biofilm ring (near your core) · <kbd>V</kbd>first/third person · <kbd>M</kbd>switch 2D/3D</div>
  </div>`;

  el.querySelectorAll<HTMLElement>('.card').forEach((c) => (c.onclick = () => actions.pick(c.dataset.cls as ClassId)));
  $<HTMLButtonElement>(el, '#ready').onclick = () => actions.ready(!me?.ready);
  $<HTMLButtonElement>(el, '#copy').onclick = (e) => {
    navigator.clipboard?.writeText(location.href);
    (e.target as HTMLButtonElement).textContent = 'Copied!';
  };
  const bot = el.querySelector<HTMLButtonElement>('#bot');
  if (bot) bot.onclick = actions.addBot;
  $<HTMLButtonElement>(el, '#view').onclick = actions.toggleView;
  const rm = el.querySelector<HTMLButtonElement>('#rmbot');
  if (rm) rm.onclick = actions.removeBot;
  const name = $<HTMLInputElement>(el, '#name');
  name.onchange = () => actions.rename(name.value.trim());
}

/** In-game HUD: built once, then updated with cheap text/style changes every frame. */
export class Hud {
  private built = false;
  constructor(private el: HTMLElement) {}

  private build(): void {
    this.el.innerHTML = `
      <div class="top">
        <div class="corebar" style="--c:${hex(TEAM_COLORS[0])}"><div class="label"><span>${TEAM_NAMES[0]}</span><span id="c0t"></span></div>
          <div class="bar"><div id="c0hp"></div></div><div class="bar shield"><div id="c0sh"></div></div></div>
        <div class="timer" id="timer"></div>
        <div class="corebar" style="--c:${hex(TEAM_COLORS[1])}"><div class="label"><span>${TEAM_NAMES[1]}</span><span id="c1t"></span></div>
          <div class="bar"><div id="c1hp"></div></div><div class="bar shield"><div id="c1sh"></div></div></div>
      </div>
      <div class="buy hidden" id="buy"></div>
      <div class="status" id="status"></div>
      <div class="bottom">
        <div class="vitals"><div class="name" id="vname"></div>
          <div class="bar" id="vbar"><div id="vhp"></div></div>
          <div class="nut" id="vnut"></div></div>
        <div class="abilities">${['fire', 'q', 'e', 'r', 'dash']
          .map((k) => `<div class="ab" id="ab-${k}"><div class="key">${{ fire: 'LMB', q: 'Q', e: 'E', r: 'R', dash: 'SPACE' }[k]}</div><div class="nm"></div><div class="cd hidden"></div></div>`)
          .join('')}</div>
      </div>
      <div class="hudhelp">WASD move · Mouse aim<br>B near your core: grow biofilm<br>V camera · M 2D/3D</div>`;
    this.built = true;
  }

  update(s: StateMsg, myId: string, myPos: { x: number; y: number } | null): void {
    if (!this.built) this.build();
    const el = this.el;
    const set = (id: string, text: string) => {
      const n = el.querySelector('#' + id);
      if (n && n.textContent !== text) n.textContent = text;
    };
    const width = (id: string, frac: number) => {
      const n = el.querySelector<HTMLElement>('#' + id);
      if (n) n.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    };
    for (const c of s.cores) {
      width(`c${c.team}hp`, c.hp / c.maxHp);
      width(`c${c.team}sh`, c.shieldMax ? c.shield / c.shieldMax : 0);
      set(`c${c.team}t`, `${c.hp} HP · ${Math.ceil(c.shield / RING_HP)}/${Math.round(c.shieldMax / RING_HP)} rings`);
    }
    const tl = Math.ceil(s.timeLeft);
    set('timer', s.phase === 'playing' ? `${Math.floor(tl / 60)}:${String(tl % 60).padStart(2, '0')}` : '');

    const me = s.players.find((p) => p.id === myId);
    if (!me) return;
    const def = CLASSES[me.cls];
    set('vname', `${me.name} · ${def.name}`);
    const vbar = el.querySelector<HTMLElement>('#vbar');
    vbar?.style.setProperty('--c', hex(TEAM_COLORS[me.team]));
    width('vhp', me.hp / me.maxHp);
    set('vnut', `🧪 ${me.nutrients} nutrients${me.cls === 'phage' ? ' (earned by damaging enemies)' : ''}`);

    const names = { fire: def.fire.name, q: def.q.name, e: def.e.name, r: def.r.name, dash: 'Dash' };
    for (const k of ['fire', 'q', 'e', 'r', 'dash'] as const) {
      const box = el.querySelector<HTMLElement>(`#ab-${k}`);
      if (!box) continue;
      const nm = box.querySelector('.nm')!;
      if (nm.textContent !== names[k]) nm.textContent = names[k];
      const cdEl = box.querySelector<HTMLElement>('.cd')!;
      const left = me.cd[k];
      cdEl.classList.toggle('hidden', left <= 0.05 || k === 'fire');
      cdEl.textContent = left >= 1 ? String(Math.ceil(left)) : left.toFixed(1);
    }

    // biofilm purchase prompt
    const core = s.cores[me.team];
    const buy = el.querySelector<HTMLElement>('#buy')!;
    const near = myPos && Math.hypot(core.x - myPos.x, core.y - myPos.y) < BUY_RANGE;
    if (near && me.alive && s.phase === 'playing') {
      const cost = ringCost(me.cls);
      const full = core.shieldMax >= MAX_RINGS * RING_HP;
      buy.classList.remove('hidden');
      const text = full ? 'Biofilm at max thickness' : me.nutrients >= cost ? `Press B to grow a biofilm ring (${cost} 🧪)` : `Biofilm ring costs ${cost} 🧪, gather more nutrients`;
      if (buy.textContent !== text) buy.textContent = text;
    } else buy.classList.add('hidden');

    const st: string[] = [];
    if (me.fx.slowed) st.push('Stuck in a net');
    if (me.fx.held) st.push('Engulfed!');
    if (me.fx.latched) st.push('Latched on: press E to lyse');
    if (me.fx.holding) st.push('Digesting prey');
    if (me.fx.tagged) st.push('Tagged by antibodies (+35% damage)');
    if (me.fx.infected) st.push('Infected: if you die, phages burst out');
    if (me.fx.invuln) st.push('Capsid shell');
    set('status', st.join(' · '));
  }
}

export function bannerFor(phase: Phase, s: StateMsg | null, myTeam: number | undefined, respawnIn: number): { html: string; over: boolean } | null {
  if (!s) return null;
  if (phase === 'countdown') return { html: `${Math.ceil(s.countdown)}<small>Inoculating the dish…</small>`, over: false };
  if (phase === 'over') {
    const w = s.winner;
    const title = w === -1 ? 'Draw' : w === myTeam ? 'Your colony prevails' : 'Your colony was overrun';
    return { html: `${title}<small>${w === -1 ? 'Both colonies survived the experiment.' : `${TEAM_NAMES[w ?? 0]} wins.`}</small><button id="rematch" class="primary">Back to lobby</button>`, over: true };
  }
  if (phase === 'playing' && respawnIn > 0) return { html: `Lysed<small>Regrowing in ${Math.ceil(respawnIn)}…</small>`, over: false };
  return null;
}
