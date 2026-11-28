import type { WebSocket } from 'ws';
import {
  BUY_RANGE,
  CLASSES,
  CORE_HP,
  CORE_POS,
  COUNTDOWN,
  DISH_R,
  KILL_REWARD,
  MATCH_TIME,
  MAX_RINGS,
  NUTRIENT_COUNT,
  NUTRIENT_R,
  NUTRIENT_VALUE,
  PASSIVE_INCOME,
  RESPAWN_TIME,
  RING_HP,
  SHIELD_REGEN,
  SHIELD_REGEN_DELAY,
  START_RINGS,
  TAG_MULT,
  TICK_RATE,
  WALL_THICK,
  applyMove,
  closestOnSegment,
  pointBlocked,
  collideWorld,
  coreBlockRadius,
  coreRings,
  ringCost,
  type ClassId,
  type ClientMsg,
  type CoreSnap,
  type GameEvent,
  type InputMsg,
  type LobbyPlayer,
  type MinionKind,
  type MoveState,
  type NutrientSnap,
  type Phase,
  type ProjKind,
  type ServerMsg,
  type StateMsg,
  type Team,
  type ZoneKind,
} from '@petri/shared';
import { botThink } from './bot';

let idCounter = 1;
const uid = (p: string) => p + (idCounter++).toString(36);
const r1 = (v: number) => Math.round(v * 10) / 10;

export interface Player extends MoveState {
  id: string;
  name: string;
  team: Team;
  ws: WebSocket | null;
  bot: boolean;
  cls: ClassId;
  ready: boolean;
  angle: number;
  hp: number;
  nutrients: number;
  alive: boolean;
  respawnAt: number;
  mx: number;
  my: number;
  aimX: number;
  aimY: number;
  fire: boolean;
  edges: { q: boolean; e: boolean; r: boolean; buy: boolean };
  cd: { fire: number; q: number; e: number; r: number };
  slowUntil: number;
  invulnUntil: number;
  taggedUntil: number;
  heldBy: string | null;
  heldUntil: number;
  holding: string | null;
  latchedTo: string | null;
  latchUntil: number;
  infectedBy: string | null;
  infectedUntil: number;
  lastSeq: number;
  walls: string[];
}

export interface Core {
  team: Team;
  x: number;
  y: number;
  hp: number;
  shield: number;
  shieldMax: number;
  lastHit: number;
}

interface Minion {
  id: string;
  team: Team;
  owner: string;
  kind: MinionKind;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  r: number;
  expires: number;
  nextAttack: number;
  dirX: number;
  dirY: number;
}

interface Proj {
  id: string;
  team: Team;
  owner: string;
  kind: ProjKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  bioMult: number;
  expires: number;
}

interface Zone {
  id: string;
  team: Team;
  owner: string;
  kind: ZoneKind;
  x: number;
  y: number;
  r: number;
  expires: number;
}

interface Wall {
  id: string;
  team: Team;
  owner: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hp: number;
  maxHp: number;
  expires: number;
}

interface Nutrient {
  id: number;
  x: number;
  y: number;
}

/** Something that can take damage: player, minion, wall or core. */
type Target =
  | { k: 'player'; p: Player }
  | { k: 'minion'; m: Minion }
  | { k: 'wall'; w: Wall }
  | { k: 'core'; c: Core };

interface HitOpts {
  bioMult?: number;
  cone?: { ang: number; half: number };
  exclude?: string;
  onPlayer?: (p: Player) => void;
}

export class Room {
  readonly id: string;
  players: Player[] = [];
  phase: Phase = 'lobby';
  time = 0;
  phaseEnd = 0;
  winner: number | null = null;
  message = '';
  cores: Core[] = [];
  minions: Minion[] = [];
  projs: Proj[] = [];
  zones: Zone[] = [];
  walls: Wall[] = [];
  nutrients: Nutrient[] = [];
  nutrientsDirty = true;
  nextNutrientId = 1;
  events: GameEvent[] = [];
  lobbyDirty = true;

  constructor(id: string) {
    this.id = id;
    this.resetWorld();
  }

  get empty(): boolean {
    return this.players.every((p) => p.bot);
  }

  // ---------------------------------------------------------------- lobby

  private freeTeam(): Team | null {
    const taken = new Set(this.players.map((p) => p.team));
    if (!taken.has(0)) return 0;
    if (!taken.has(1)) return 1;
    return null;
  }

  private makePlayer(name: string, team: Team, ws: WebSocket | null, bot: boolean, cls: ClassId): Player {
    return {
      id: uid('p'),
      name: name.slice(0, 16) || 'Cell',
      team,
      ws,
      bot,
      cls,
      ready: bot,
      x: 0,
      y: 0,
      dashLeft: 0,
      dashCd: 0,
      dashDx: 1,
      dashDy: 0,
      angle: 0,
      hp: CLASSES[cls].hp,
      nutrients: 0,
      alive: true,
      respawnAt: 0,
      mx: 0,
      my: 0,
      aimX: 0,
      aimY: 0,
      fire: false,
      edges: { q: false, e: false, r: false, buy: false },
      cd: { fire: 0, q: 0, e: 0, r: 0 },
      slowUntil: 0,
      invulnUntil: 0,
      taggedUntil: 0,
      heldBy: null,
      heldUntil: 0,
      holding: null,
      latchedTo: null,
      latchUntil: 0,
      infectedBy: null,
      infectedUntil: 0,
      lastSeq: 0,
      walls: [],
    };
  }

  addClient(ws: WebSocket, name: string): Player | null {
    const team = this.freeTeam();
    if (team === null) return null;
    const p = this.makePlayer(name, team, ws, false, 'bacterium');
    this.players.push(p);
    this.toLobby(`${p.name} joined.`);
    return p;
  }

  private addBot(): void {
    const team = this.freeTeam();
    if (team === null || this.phase !== 'lobby') return;
    const classes: ClassId[] = ['bacterium', 'phage', 'immune'];
    const cls = classes[Math.floor(Math.random() * classes.length)];
    this.players.push(this.makePlayer(`Bot ${CLASSES[cls].name}`, team, null, true, cls));
    this.lobbyDirty = true;
  }

  removePlayer(id: string): void {
    const p = this.players.find((x) => x.id === id);
    this.players = this.players.filter((x) => x.id !== id);
    if (p && !p.bot && this.phase !== 'lobby') this.toLobby(`${p.name} left the dish.`);
    this.lobbyDirty = true;
  }

  private toLobby(message: string): void {
    this.phase = 'lobby';
    this.winner = null;
    this.message = message;
    for (const p of this.players) if (!p.bot) p.ready = false;
    this.resetWorld();
    this.lobbyDirty = true;
  }

  onMessage(p: Player, msg: ClientMsg): void {
    switch (msg.t) {
      case 'pick':
        if (this.phase === 'lobby' && CLASSES[msg.cls]) {
          p.cls = msg.cls;
          this.lobbyDirty = true;
        }
        break;
      case 'ready':
        if (this.phase === 'lobby') {
          p.ready = !!msg.ready;
          this.lobbyDirty = true;
        }
        break;
      case 'name':
        p.name = String(msg.name).slice(0, 16) || p.name;
        this.lobbyDirty = true;
        break;
      case 'addBot':
        this.addBot();
        break;
      case 'removeBot':
        if (this.phase === 'lobby') {
          this.players = this.players.filter((x) => !x.bot);
          this.lobbyDirty = true;
        }
        break;
      case 'rematch':
        if (this.phase === 'over') this.toLobby('Rematch? Pick your class.');
        break;
      case 'input':
        this.applyInput(p, msg);
        break;
    }
  }

  // ---------------------------------------------------------------- world

  private resetWorld(): void {
    this.cores = CORE_POS.map((pos, i) => ({
      team: i as Team,
      x: pos.x,
      y: pos.y,
      hp: CORE_HP,
      shield: START_RINGS * RING_HP,
      shieldMax: START_RINGS * RING_HP,
      lastHit: -99,
    }));
    this.minions = [];
    this.projs = [];
    this.zones = [];
    this.walls = [];
    this.nutrients = [];
    this.nutrientsDirty = true;
    for (let i = 0; i < NUTRIENT_COUNT; i++) this.spawnNutrient();
    for (const p of this.players) this.spawnPlayer(p, true);
  }

  private spawnPlayer(p: Player, fresh: boolean): void {
    const core = CORE_POS[p.team];
    const dir = core.x < 0 ? 1 : -1;
    p.x = core.x + dir * 170;
    p.y = core.y + (Math.random() - 0.5) * 60;
    p.angle = dir > 0 ? 0 : Math.PI;
    p.dashDx = dir;
    p.dashDy = 0;
    p.dashLeft = 0;
    p.hp = CLASSES[p.cls].hp;
    p.alive = true;
    p.heldBy = p.holding = p.latchedTo = p.infectedBy = null;
    p.slowUntil = p.invulnUntil = p.taggedUntil = 0;
    if (fresh) {
      p.nutrients = 0;
      p.cd = { fire: 0, q: 0, e: 0, r: 0 };
      p.dashCd = 0;
      p.walls = [];
    }
  }

  private spawnNutrient(): void {
    for (let tries = 0; tries < 20; tries++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * (DISH_R - 40);
      const x = Math.cos(a) * d;
      const y = Math.sin(a) * d;
      if (CORE_POS.some((c) => Math.hypot(c.x - x, c.y - y) < 200) || pointBlocked(x, y, NUTRIENT_R + 8)) continue;
      this.nutrients.push({ id: this.nextNutrientId++, x, y });
      this.nutrientsDirty = true;
      return;
    }
  }

  get moveWorld() {
    return { walls: this.walls, cores: this.cores };
  }

  playerById(id: string | null): Player | undefined {
    return id ? this.players.find((p) => p.id === id) : undefined;
  }

  enemyCore(team: Team): Core {
    return this.cores[team === 0 ? 1 : 0];
  }

  ownCore(team: Team): Core {
    return this.cores[team];
  }

  // ---------------------------------------------------------------- input

  private canAct(p: Player): boolean {
    return this.phase === 'playing' && p.alive && !p.heldBy;
  }

  speedOf(p: Player): number {
    let s = CLASSES[p.cls].speed;
    if (p.slowUntil > this.time) s *= 0.4;
    if (p.holding) s *= 0.5;
    return s;
  }

  applyInput(p: Player, inp: InputMsg): void {
    if (typeof inp.seq !== 'number') return;
    p.lastSeq = inp.seq;
    p.aimX = Number(inp.ax) || 0;
    p.aimY = Number(inp.ay) || 0;
    p.fire = !!inp.fire;
    p.mx = Number(inp.mx) || 0;
    p.my = Number(inp.my) || 0;
    if (inp.q) p.edges.q = true;
    if (inp.e) p.edges.e = true;
    if (inp.r) p.edges.r = true;
    if (inp.buy) p.edges.buy = true;
    if (!this.canAct(p) || p.latchedTo) return;
    applyMove(
      p,
      { mx: p.mx, my: p.my, dash: !!inp.dash, dt: Number(inp.dt) || 0 },
      this.speedOf(p),
      CLASSES[p.cls].radius,
      p.team,
      this.moveWorld,
    );
  }

  // ---------------------------------------------------------------- tick

  tick(): void {
    const dt = 1 / TICK_RATE;
    this.time += dt;

    if (this.phase === 'lobby') {
      const humans = this.players.filter((p) => !p.bot);
      if (this.players.length === 2 && humans.length > 0 && this.players.every((p) => p.ready)) {
        this.resetWorld();
        this.phase = 'countdown';
        this.phaseEnd = this.time + COUNTDOWN;
        this.message = '';
        this.lobbyDirty = true;
      }
    } else if (this.phase === 'countdown') {
      if (this.time >= this.phaseEnd) {
        this.phase = 'playing';
        this.phaseEnd = this.time + MATCH_TIME;
      }
    } else if (this.phase === 'playing') {
      this.simulate(dt);
      if (this.time >= this.phaseEnd && this.phase === 'playing') {
        const score = this.cores.map((c) => c.hp + c.shield);
        this.endMatch(score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1);
      }
    }

    if (this.lobbyDirty) {
      this.lobbyDirty = false;
      this.broadcast(this.lobbyMsg());
    }
    if (this.phase !== 'lobby') this.broadcast(this.stateMsg());
    this.events = [];
  }

  private endMatch(winner: number): void {
    this.phase = 'over';
    this.winner = winner;
    this.lobbyDirty = true;
  }

  private simulate(dt: number): void {
    const now = this.time;

    for (const p of this.players) {
      if (p.bot) botThink(this, p, dt);
    }

    for (const p of this.players) {
      if (!p.alive) {
        if (now >= p.respawnAt) {
          this.spawnPlayer(p, false);
          this.events.push({ k: 'spawn', x: p.x, y: p.y, team: p.team });
        }
        continue;
      }
      const def = CLASSES[p.cls];
      p.nutrients += PASSIVE_INCOME * dt;
      if (!p.latchedTo && !p.heldBy) p.angle = Math.atan2(p.aimY - p.y, p.aimX - p.x);

      if (p.cls === 'immune' && Math.hypot(p.x - this.ownCore(p.team).x, p.y - this.ownCore(p.team).y) < 450) {
        p.hp = Math.min(def.hp, p.hp + 5 * dt);
      }

      if (this.canAct(p)) {
        if (p.fire && now >= p.cd.fire && !(p.cls === 'phage' && (p.invulnUntil > now || p.latchedTo))) {
          p.cd.fire = now + def.fire.cooldown;
          this.basicAttack(p);
        }
        if (p.edges.q && now >= p.cd.q && this.abilityQ(p)) p.cd.q = now + def.q.cooldown;
        if (p.edges.e && now >= p.cd.e && this.abilityE(p)) p.cd.e = now + def.e.cooldown;
        if (p.edges.r && now >= p.cd.r && this.abilityR(p)) p.cd.r = now + def.r.cooldown;
        if (p.edges.buy) this.buyRing(p);
      }
      p.edges.q = p.edges.e = p.edges.r = p.edges.buy = false;

      // nutrient pickup
      if (p.cls !== 'phage') {
        const reach = def.radius + NUTRIENT_R + 4;
        const before = this.nutrients.length;
        this.nutrients = this.nutrients.filter((n) => {
          if (Math.hypot(n.x - p.x, n.y - p.y) < reach) {
            p.nutrients += NUTRIENT_VALUE;
            return false;
          }
          return true;
        });
        if (this.nutrients.length !== before) this.nutrientsDirty = true;
      }
    }

    this.updateHolds(dt);
    this.separatePlayers();
    this.updateMinions(dt);
    this.updateProjectiles(dt);
    this.updateZones(dt);

    // walls
    this.walls = this.walls.filter((w) => {
      if (w.hp <= 0 || now >= w.expires) {
        this.events.push({ k: 'burst', x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2, r: 60, team: w.team });
        const owner = this.playerById(w.owner);
        if (owner) owner.walls = owner.walls.filter((id) => id !== w.id);
        return false;
      }
      return true;
    });

    // biofilm regrowth
    for (const c of this.cores) {
      if (now - c.lastHit > SHIELD_REGEN_DELAY) c.shield = Math.min(c.shieldMax, c.shield + SHIELD_REGEN * dt);
    }

    while (this.nutrients.length < NUTRIENT_COUNT && Math.random() < 0.5) this.spawnNutrient();
  }

  private updateHolds(dt: number): void {
    const now = this.time;
    for (const p of this.players) {
      // macrophage holding a victim
      if (p.holding) {
        const v = this.playerById(p.holding);
        if (!v || !v.alive || !p.alive || now >= p.heldUntil || v.heldBy !== p.id) {
          this.release(p);
        } else {
          const off = CLASSES[p.cls].radius * 0.55;
          v.x = p.x + Math.cos(p.angle) * off;
          v.y = p.y + Math.sin(p.angle) * off;
          this.damagePlayer(v, (v.cls === 'phage' ? 28 : 14) * dt, p);
        }
      }
      // phage latched onto a host
      if (p.latchedTo) {
        const h = this.playerById(p.latchedTo);
        if (!h || !h.alive || !p.alive || now >= p.latchUntil || p.heldBy) {
          p.latchedTo = null;
        } else {
          const ang = Math.atan2(p.y - h.y, p.x - h.x);
          const d = CLASSES[h.cls].radius + CLASSES[p.cls].radius * 0.4;
          p.x = h.x + Math.cos(ang) * d;
          p.y = h.y + Math.sin(ang) * d;
          p.angle = ang + Math.PI;
          p.nutrients += 4 * dt;
          this.damagePlayer(h, 18 * dt, p);
        }
      }
    }
  }

  private release(holder: Player): void {
    const v = this.playerById(holder.holding);
    if (v && v.heldBy === holder.id) {
      v.heldBy = null;
      if (v.alive) {
        // spit out
        v.x += Math.cos(holder.angle) * 60;
        v.y += Math.sin(holder.angle) * 60;
        collideWorld(v, CLASSES[v.cls].radius, v.team, this.moveWorld);
      }
    }
    holder.holding = null;
  }

  private separatePlayers(): void {
    const alive = this.players.filter((p) => p.alive);
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i];
        const b = alive[j];
        if (a.holding === b.id || b.holding === a.id || a.latchedTo === b.id || b.latchedTo === a.id) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const min = CLASSES[a.cls].radius + CLASSES[b.cls].radius;
        if (d < min) {
          const push = (min - d) / 2;
          a.x -= (dx / d) * push;
          a.y -= (dy / d) * push;
          b.x += (dx / d) * push;
          b.y += (dy / d) * push;
          collideWorld(a, CLASSES[a.cls].radius, a.team, this.moveWorld);
          collideWorld(b, CLASSES[b.cls].radius, b.team, this.moveWorld);
        }
      }
    }
  }

  // ---------------------------------------------------------------- damage

  damagePlayer(t: Player, amt: number, src: Player | undefined): void {
    if (!t.alive || amt <= 0 || t.invulnUntil > this.time) return;
    if (t.taggedUntil > this.time) amt *= TAG_MULT;
    t.hp -= amt;
    if (src && src.cls === 'phage' && src.team !== t.team) src.nutrients += amt / 5;
    if (t.hp <= 0) this.killPlayer(t, src);
  }

  private killPlayer(t: Player, src: Player | undefined): void {
    t.alive = false;
    t.hp = 0;
    t.respawnAt = this.time + RESPAWN_TIME;
    this.events.push({ k: 'death', x: t.x, y: t.y, r: CLASSES[t.cls].radius * 3, team: t.team });
    if (t.holding) this.release(t);
    const holder = this.playerById(t.heldBy);
    if (holder) holder.holding = null;
    t.heldBy = null;
    t.latchedTo = null;
    for (const p of this.players) if (p.latchedTo === t.id) p.latchedTo = null;
    if (src && src.team !== t.team) src.nutrients += KILL_REWARD;
    const phage = this.playerById(t.infectedBy);
    if (phage && t.infectedUntil > this.time) {
      for (let i = 0; i < 3; i++) this.spawnMinion(phage, 'miniphage', t.x, t.y, (i / 3) * Math.PI * 2);
    }
    t.infectedBy = null;
  }

  private damageCore(c: Core, amt: number, bioMult: number, src: Player | undefined): void {
    if (this.phase !== 'playing') return;
    c.lastHit = this.time;
    if (src && src.cls === 'phage') src.nutrients += amt / 8;
    let toShield = amt * bioMult;
    if (c.shield > 0) {
      if (toShield <= c.shield) {
        c.shield -= toShield;
        return;
      }
      toShield -= c.shield;
      c.shield = 0;
      amt = toShield / bioMult;
    }
    c.hp -= amt;
    if (c.hp <= 0) {
      c.hp = 0;
      this.events.push({ k: 'death', x: c.x, y: c.y, r: 300, team: c.team });
      this.endMatch(c.team === 0 ? 1 : 0);
    }
  }

  private damage(t: Target, amt: number, src: Player | undefined, bioMult = 1): void {
    switch (t.k) {
      case 'player':
        this.damagePlayer(t.p, amt, src);
        break;
      case 'minion':
        t.m.hp -= amt;
        break;
      case 'wall':
        t.w.hp -= amt * bioMult;
        if (src && src.cls === 'phage') src.nutrients += amt / 8;
        break;
      case 'core':
        this.damageCore(t.c, amt, bioMult, src);
        break;
    }
  }

  /** Distance from a point to the surface of a target (negative = inside). */
  private surfaceDist(t: Target, x: number, y: number): { d: number; px: number; py: number } {
    switch (t.k) {
      case 'player':
        return { d: Math.hypot(t.p.x - x, t.p.y - y) - CLASSES[t.p.cls].radius, px: t.p.x, py: t.p.y };
      case 'minion':
        return { d: Math.hypot(t.m.x - x, t.m.y - y) - t.m.r, px: t.m.x, py: t.m.y };
      case 'wall': {
        const c = closestOnSegment(x, y, t.w);
        return { d: Math.hypot(c.x - x, c.y - y) - WALL_THICK / 2, px: c.x, py: c.y };
      }
      case 'core':
        return {
          d: Math.hypot(t.c.x - x, t.c.y - y) - coreBlockRadius(coreRings(t.c)),
          px: t.c.x,
          py: t.c.y,
        };
    }
  }

  enemiesOf(team: Team): Target[] {
    const out: Target[] = [];
    for (const p of this.players) if (p.team !== team && p.alive) out.push({ k: 'player', p });
    for (const m of this.minions) if (m.team !== team) out.push({ k: 'minion', m });
    for (const w of this.walls) if (w.team !== team) out.push({ k: 'wall', w });
    for (const c of this.cores) if (c.team !== team) out.push({ k: 'core', c });
    return out;
  }

  private hitArea(team: Team, x: number, y: number, r: number, amt: number, src: Player | undefined, o: HitOpts = {}): number {
    let hits = 0;
    for (const t of this.enemiesOf(team)) {
      if (o.exclude && t.k === 'player' && t.p.id === o.exclude) continue;
      const s = this.surfaceDist(t, x, y);
      if (s.d > r) continue;
      if (o.cone && s.d > 0) {
        const a = Math.atan2(s.py - y, s.px - x);
        let diff = Math.abs(a - o.cone.ang) % (Math.PI * 2);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff > o.cone.half && t.k !== 'core') continue;
      }
      this.damage(t, amt, src, o.bioMult ?? 1);
      if (t.k === 'player' && o.onPlayer) o.onPlayer(t.p);
      hits++;
    }
    return hits;
  }

  // ---------------------------------------------------------------- abilities

  private aimPoint(p: Player, range: number): { x: number; y: number } {
    const dx = p.aimX - p.x;
    const dy = p.aimY - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= range) return { x: p.aimX, y: p.aimY };
    return { x: p.x + (dx / d) * range, y: p.y + (dy / d) * range };
  }

  private shoot(p: Player, kind: ProjKind, speed: number, life: number, dmg: number, r: number): void {
    const def = CLASSES[p.cls];
    const ca = Math.cos(p.angle);
    const sa = Math.sin(p.angle);
    this.projs.push({
      id: uid('j'),
      team: p.team,
      owner: p.id,
      kind,
      x: p.x + ca * (def.radius + 4),
      y: p.y + sa * (def.radius + 4),
      vx: ca * speed,
      vy: sa * speed,
      r,
      dmg,
      bioMult: 1,
      expires: this.time + life,
    });
  }

  private basicAttack(p: Player): void {
    switch (p.cls) {
      case 'bacterium':
        this.shoot(p, 'toxin', 620, 1.0, 12, 7);
        break;
      case 'immune':
        this.shoot(p, 'lysozyme', 480, 0.95, 17, 10);
        break;
      case 'phage': {
        const reach = 62;
        this.hitArea(p.team, p.x, p.y, CLASSES.phage.radius + reach, 18, p, {
          bioMult: 2.5,
          cone: { ang: p.angle, half: 0.8 },
        });
        this.events.push({ k: 'stab', x: p.x, y: p.y, ang: p.angle, team: p.team });
        break;
      }
    }
  }

  private nearestEnemyPlayer(p: Player, maxSurfaceDist: number): Player | undefined {
    let best: Player | undefined;
    let bestD = Infinity;
    for (const o of this.players) {
      if (o.team === p.team || !o.alive) continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y) - CLASSES[o.cls].radius - CLASSES[p.cls].radius;
      if (d < maxSurfaceDist && d < bestD) {
        best = o;
        bestD = d;
      }
    }
    return best;
  }

  private abilityQ(p: Player): boolean {
    const now = this.time;
    switch (p.cls) {
      case 'bacterium': {
        const pt = this.aimPoint(p, 260);
        const nx = -Math.sin(p.angle);
        const ny = Math.cos(p.angle);
        const w: Wall = {
          id: uid('w'),
          team: p.team,
          owner: p.id,
          x1: pt.x + nx * 100,
          y1: pt.y + ny * 100,
          x2: pt.x - nx * 100,
          y2: pt.y - ny * 100,
          hp: 180,
          maxHp: 180,
          expires: now + 12,
        };
        this.walls.push(w);
        p.walls.push(w.id);
        if (p.walls.length > 3) {
          const old = p.walls.shift();
          const ow = this.walls.find((x) => x.id === old);
          if (ow) ow.hp = 0;
        }
        this.events.push({ k: 'spawn', x: pt.x, y: pt.y, team: p.team });
        return true;
      }
      case 'phage': {
        const t = this.nearestEnemyPlayer(p, 70);
        if (!t || t.invulnUntil > now) return false;
        p.latchedTo = t.id;
        p.latchUntil = now + 3;
        t.infectedBy = p.id;
        t.infectedUntil = now + 5;
        this.events.push({ k: 'grab', x: t.x, y: t.y, team: p.team });
        return true;
      }
      case 'immune': {
        const reach = 55;
        // minions die instantly
        for (const m of this.minions) {
          if (m.team === p.team) continue;
          if (Math.hypot(m.x - p.x, m.y - p.y) - m.r - CLASSES.immune.radius < reach) {
            m.hp = 0;
            this.events.push({ k: 'grab', x: m.x, y: m.y, team: p.team });
            return true;
          }
        }
        const t = this.nearestEnemyPlayer(p, reach);
        if (!t || t.heldBy || t.invulnUntil > now) return false;
        // engulfing a latched phage pulls it off its host
        t.latchedTo = null;
        if (t.holding) this.release(t);
        t.heldBy = p.id;
        p.holding = t.id;
        p.heldUntil = now + 2;
        this.events.push({ k: 'grab', x: t.x, y: t.y, team: p.team });
        return true;
      }
    }
  }

  private abilityE(p: Player): boolean {
    const now = this.time;
    switch (p.cls) {
      case 'bacterium': {
        const pt = this.aimPoint(p, 380);
        this.zones.push({ id: uid('z'), team: p.team, owner: p.id, kind: 'cloud', x: pt.x, y: pt.y, r: 140, expires: now + 4 });
        return true;
      }
      case 'phage': {
        const host = this.playerById(p.latchedTo);
        if (host) {
          this.damagePlayer(host, 55, p);
          this.hitArea(p.team, host.x, host.y, 130, 25, p, { exclude: host.id, bioMult: 2 });
          this.events.push({ k: 'lysis', x: host.x, y: host.y, r: 130, team: p.team });
          p.latchedTo = null;
          const ang = Math.atan2(p.y - host.y, p.x - host.x);
          p.x += Math.cos(ang) * 80;
          p.y += Math.sin(ang) * 80;
          collideWorld(p, CLASSES.phage.radius, p.team, this.moveWorld);
        } else {
          this.hitArea(p.team, p.x, p.y, 110, 20, p, { bioMult: 2 });
          this.events.push({ k: 'lysis', x: p.x, y: p.y, r: 110, team: p.team });
        }
        return true;
      }
      case 'immune': {
        const pt = this.aimPoint(p, 420);
        this.zones.push({ id: uid('z'), team: p.team, owner: p.id, kind: 'net', x: pt.x, y: pt.y, r: 130, expires: now + 4 });
        return true;
      }
    }
  }

  private abilityR(p: Player): boolean {
    const now = this.time;
    switch (p.cls) {
      case 'bacterium':
        this.spawnMinion(p, 'clone', p.x, p.y, p.angle);
        return true;
      case 'phage':
        p.invulnUntil = now + 1.5;
        return true;
      case 'immune':
        this.shoot(p, 'antibody', 760, 0.9, 10, 9);
        return true;
    }
  }

  private buyRing(p: Player): void {
    const c = this.ownCore(p.team);
    const cost = ringCost(p.cls);
    if (Math.hypot(c.x - p.x, c.y - p.y) > BUY_RANGE) return;
    if (p.nutrients < cost || c.shieldMax >= MAX_RINGS * RING_HP) return;
    p.nutrients -= cost;
    c.shieldMax += RING_HP;
    c.shield = Math.min(c.shieldMax, c.shield + RING_HP);
    this.events.push({ k: 'buy', x: c.x, y: c.y, r: coreBlockRadius(coreRings(c)), team: c.team });
  }

  // ---------------------------------------------------------------- minions, projectiles, zones

  private spawnMinion(owner: Player, kind: MinionKind, x: number, y: number, ang: number): void {
    const clone = kind === 'clone';
    const m: Minion = {
      id: uid('m'),
      team: owner.team,
      owner: owner.id,
      kind,
      x: x + Math.cos(ang) * 30,
      y: y + Math.sin(ang) * 30,
      angle: ang,
      hp: clone ? 70 : 20,
      maxHp: clone ? 70 : 20,
      r: clone ? 18 : 9,
      expires: this.time + (clone ? 10 : 8),
      nextAttack: this.time + 0.5,
      dirX: Math.cos(ang),
      dirY: Math.sin(ang),
    };
    collideWorld(m, m.r, m.team, this.moveWorld);
    this.minions.push(m);
    this.events.push({ k: 'spawn', x: m.x, y: m.y, team: m.team });
  }

  private updateMinions(dt: number): void {
    const now = this.time;
    for (const m of this.minions) {
      const owner = this.playerById(m.owner);
      const clone = m.kind === 'clone';
      const sight = clone ? 500 : 700;
      // nearest enemy target (players and minions first, then core)
      let best: Target | undefined;
      let bestD = Infinity;
      for (const t of this.enemiesOf(m.team)) {
        if (t.k === 'wall') continue;
        const s = this.surfaceDist(t, m.x, m.y);
        const d = t.k === 'core' ? s.d + 150 : s.d;
        if (d < sight && d < bestD) {
          best = t;
          bestD = d;
        }
      }
      let tx = m.x + m.dirX * 100;
      let ty = m.y + m.dirY * 100;
      let surf = Infinity;
      if (best) {
        const s = this.surfaceDist(best, m.x, m.y);
        tx = s.px;
        ty = s.py;
        surf = s.d - m.r;
      } else if (!clone) {
        const ec = this.enemyCore(m.team);
        tx = ec.x;
        ty = ec.y;
      }
      const ang = Math.atan2(ty - m.y, tx - m.x);
      m.angle = ang;
      const speed = clone ? 200 : 330;
      const keepAway = clone ? 260 : 0;
      if (surf > keepAway) {
        m.x += Math.cos(ang) * speed * dt;
        m.y += Math.sin(ang) * speed * dt;
      }
      if (clone) collideWorld(m, m.r, m.team, this.moveWorld);
      else {
        // mini-phages slip through walls, but not into cores or out of the dish
        collideWorld(m, m.r, m.team, { walls: [], cores: this.cores });
      }

      if (best && now >= m.nextAttack) {
        if (clone && surf < 420) {
          m.nextAttack = now + 0.8;
          this.projs.push({
            id: uid('j'),
            team: m.team,
            owner: m.owner,
            kind: 'toxin',
            x: m.x,
            y: m.y,
            vx: Math.cos(ang) * 560,
            vy: Math.sin(ang) * 560,
            r: 6,
            dmg: 7,
            bioMult: 1,
            expires: now + 0.9,
          });
        } else if (!clone && surf < 8) {
          m.nextAttack = now + 0.5;
          this.damage(best, 6, owner, 2);
        }
      }
    }
    this.minions = this.minions.filter((m) => {
      if (m.hp <= 0 || now >= m.expires) {
        this.events.push({ k: 'burst', x: m.x, y: m.y, r: m.r * 2.5, team: m.team });
        return false;
      }
      return true;
    });
  }

  private updateProjectiles(dt: number): void {
    const now = this.time;
    this.projs = this.projs.filter((pr) => {
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (now >= pr.expires || Math.hypot(pr.x, pr.y) > DISH_R) return false;
      if (pointBlocked(pr.x, pr.y, pr.r * 0.5)) {
        this.events.push({ k: 'hit', x: pr.x, y: pr.y, team: pr.team });
        return false;
      }
      const src = this.playerById(pr.owner);
      for (const t of this.enemiesOf(pr.team)) {
        const s = this.surfaceDist(t, pr.x, pr.y);
        if (s.d > pr.r) continue;
        if (pr.kind === 'antibody' && t.k === 'player') t.p.taggedUntil = now + 6;
        this.damage(t, pr.dmg, src, pr.bioMult);
        this.events.push({ k: 'hit', x: pr.x, y: pr.y, team: pr.team });
        return false;
      }
      return true;
    });
  }

  private updateZones(dt: number): void {
    const now = this.time;
    this.zones = this.zones.filter((z) => now < z.expires);
    for (const z of this.zones) {
      const src = this.playerById(z.owner);
      if (z.kind === 'cloud') {
        for (const p of this.players) {
          if (p.team === z.team || !p.alive) continue;
          if (Math.hypot(p.x - z.x, p.y - z.y) < z.r + CLASSES[p.cls].radius * 0.5) {
            this.damagePlayer(p, (p.cls === 'phage' ? 7 : 14) * dt, src);
          }
        }
        for (const m of this.minions) {
          if (m.team !== z.team && Math.hypot(m.x - z.x, m.y - z.y) < z.r) m.hp -= 14 * dt;
        }
      } else {
        for (const p of this.players) {
          if (p.team === z.team || !p.alive) continue;
          if (Math.hypot(p.x - z.x, p.y - z.y) < z.r + CLASSES[p.cls].radius * 0.5) {
            p.slowUntil = Math.max(p.slowUntil, now + 0.25);
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- snapshots

  private lobbyMsg(): ServerMsg {
    const players: LobbyPlayer[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      cls: p.cls,
      ready: p.ready,
      bot: p.bot,
    }));
    return { t: 'lobby', phase: this.phase, players, message: this.message };
  }

  private stateMsg(): StateMsg {
    const now = this.time;
    const cd = (t: number) => r1(Math.max(0, t - now));
    const cores: CoreSnap[] = this.cores.map((c) => ({
      team: c.team,
      x: c.x,
      y: c.y,
      hp: Math.ceil(c.hp),
      maxHp: CORE_HP,
      shield: Math.ceil(c.shield),
      shieldMax: c.shieldMax,
    }));
    const msg: StateMsg = {
      t: 'state',
      phase: this.phase,
      countdown: this.phase === 'countdown' ? Math.max(0, this.phaseEnd - now) : 0,
      timeLeft: this.phase === 'playing' ? Math.max(0, this.phaseEnd - now) : 0,
      winner: this.winner,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        cls: p.cls,
        x: r1(p.x),
        y: r1(p.y),
        angle: r1(p.angle * 10) / 10,
        hp: Math.ceil(p.hp),
        maxHp: CLASSES[p.cls].hp,
        nutrients: Math.floor(p.nutrients),
        alive: p.alive,
        respawnIn: p.alive ? 0 : r1(p.respawnAt - now),
        cd: { fire: cd(p.cd.fire), q: cd(p.cd.q), e: cd(p.cd.e), r: cd(p.cd.r), dash: r1(p.dashCd) },
        dashLeft: p.dashLeft,
        dashDx: p.dashDx,
        dashDy: p.dashDy,
        fx: {
          slowed: p.slowUntil > now,
          invuln: p.invulnUntil > now,
          held: !!p.heldBy,
          holding: !!p.holding,
          latched: !!p.latchedTo,
          tagged: p.taggedUntil > now,
          infected: p.infectedUntil > now && !!p.infectedBy,
        },
        lastSeq: p.lastSeq,
      })),
      cores,
      minions: this.minions.map((m) => ({
        id: m.id,
        team: m.team,
        kind: m.kind,
        x: r1(m.x),
        y: r1(m.y),
        angle: r1(m.angle),
        hp: Math.ceil(m.hp),
        maxHp: m.maxHp,
      })),
      projs: this.projs.map((p) => ({ id: p.id, team: p.team, kind: p.kind, x: r1(p.x), y: r1(p.y), vx: p.vx, vy: p.vy })),
      zones: this.zones.map((z) => ({ id: z.id, team: z.team, kind: z.kind, x: z.x, y: z.y, r: z.r, left: r1(z.expires - now) })),
      walls: this.walls.map((w) => ({
        id: w.id,
        team: w.team,
        x1: r1(w.x1),
        y1: r1(w.y1),
        x2: r1(w.x2),
        y2: r1(w.y2),
        hp: Math.ceil(w.hp),
        maxHp: w.maxHp,
      })),
      events: this.events,
    };
    if (this.nutrientsDirty) {
      this.nutrientsDirty = false;
      msg.nutrients = this.nutrients.map((n): NutrientSnap => ({ id: n.id, x: r1(n.x), y: r1(n.y) }));
    }
    return msg;
  }

  /** Force the next state message to include nutrients (for newly joined clients). */
  markNutrientsDirty(): void {
    this.nutrientsDirty = true;
    this.lobbyDirty = true;
  }

  private broadcast(msg: ServerMsg): void {
    const data = JSON.stringify(msg);
    for (const p of this.players) {
      if (p.ws && p.ws.readyState === 1) p.ws.send(data);
    }
  }
}
