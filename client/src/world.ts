import {
  CLASSES,
  SERVER_PORT,
  applyMove,
  type ClientMsg,
  type GameEvent,
  type InputMsg,
  type MoveState,
  type NutrientSnap,
  type PlayerSnap,
  type ServerMsg,
  type StateMsg,
} from '@petri/shared';

export function serverUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const host = import.meta.env.DEV ? `${location.hostname}:${SERVER_PORT}` : location.host;
  return `${proto}://${host}`;
}

export class Net {
  private ws: WebSocket;
  constructor(onMsg: (m: ServerMsg) => void, onOpen: () => void, onClose: () => void) {
    this.ws = new WebSocket(serverUrl());
    this.ws.onopen = onOpen;
    this.ws.onclose = onClose;
    this.ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  }
  send(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
}

const INTERP_DELAY = 100; // ms behind the newest snapshot for remote entities

export interface Pose {
  x: number;
  y: number;
  angle: number;
}

export interface Effect {
  ev: GameEvent;
  start: number;
}

/** Client-side copy of the match: snapshot buffer, own-cell prediction, transient effects. */
export class ClientWorld {
  myId = '';
  latest: StateMsg | null = null;
  private snaps: { at: number; s: StateMsg }[] = [];
  nutrients: NutrientSnap[] = [];
  effects: Effect[] = [];
  private pending: InputMsg[] = [];
  private seq = 0;
  pred: MoveState = { x: 0, y: 0, dashLeft: 0, dashCd: 0, dashDx: 1, dashDy: 0 };
  /** visual offset that smooths out reconciliation corrections */
  visOff = { x: 0, y: 0 };

  me(): PlayerSnap | undefined {
    return this.latest?.players.find((p) => p.id === this.myId);
  }

  private canPredict(me: PlayerSnap | undefined): me is PlayerSnap {
    return !!me && !!this.latest && this.latest.phase === 'playing' && me.alive && !me.fx.held && !me.fx.latched;
  }

  private speed(me: PlayerSnap): number {
    let s = CLASSES[me.cls].speed;
    if (me.fx.slowed) s *= 0.4;
    if (me.fx.holding) s *= 0.5;
    return s;
  }

  onState(s: StateMsg): void {
    const now = performance.now();
    this.latest = s;
    this.snaps.push({ at: now, s });
    while (this.snaps.length > 12) this.snaps.shift();
    if (s.nutrients) this.nutrients = s.nutrients;
    for (const ev of s.events) this.effects.push({ ev, start: now });

    // reconcile own cell: start from the server's authoritative state, replay unacknowledged inputs
    const me = this.me();
    if (!me) return;
    const old = { x: this.pred.x, y: this.pred.y };
    this.pred = { x: me.x, y: me.y, dashLeft: me.dashLeft, dashCd: me.cd.dash, dashDx: me.dashDx, dashDy: me.dashDy };
    if (this.canPredict(me)) {
      this.pending = this.pending.filter((i) => i.seq > me.lastSeq);
      const r = CLASSES[me.cls].radius;
      for (const i of this.pending) applyMove(this.pred, i, this.speed(me), r, me.team, s);
    } else {
      this.pending = [];
    }
    const jump = Math.hypot(old.x - this.pred.x, old.y - this.pred.y);
    if (jump < 150) {
      this.visOff.x += old.x - this.pred.x;
      this.visOff.y += old.y - this.pred.y;
    } else {
      this.visOff.x = this.visOff.y = 0;
    }
  }

  /** Build this frame's input, apply it locally, and return it for sending. */
  step(dt: number, raw: Omit<InputMsg, 't' | 'seq' | 'dt'>): InputMsg {
    const msg: InputMsg = { t: 'input', seq: ++this.seq, dt, ...raw };
    const me = this.me();
    if (this.canPredict(me) && this.latest) {
      applyMove(this.pred, msg, this.speed(me), CLASSES[me.cls].radius, me.team, this.latest);
      this.pending.push(msg);
    }
    const decay = Math.pow(0.0005, dt); // ~ fade out in a few hundred ms
    this.visOff.x *= decay;
    this.visOff.y *= decay;
    return msg;
  }

  /** Own position as drawn on screen. */
  myPose(): Pose | null {
    const me = this.me();
    if (!me) return null;
    return { x: this.pred.x + this.visOff.x, y: this.pred.y + this.visOff.y, angle: me.angle };
  }

  /** Interpolated poses for everything with an id (players, minions, projectiles). */
  interpolated(): Map<string, Pose> {
    const out = new Map<string, Pose>();
    if (this.snaps.length === 0) return out;
    const t = performance.now() - INTERP_DELAY;
    let a = this.snaps[0];
    let b = this.snaps[this.snaps.length - 1];
    for (let i = 0; i < this.snaps.length - 1; i++) {
      if (this.snaps[i].at <= t && this.snaps[i + 1].at >= t) {
        a = this.snaps[i];
        b = this.snaps[i + 1];
        break;
      }
    }
    const span = b.at - a.at;
    const k = span > 0 ? Math.min(1, Math.max(0, (t - a.at) / span)) : 1;
    const put = (list: { id: string; x: number; y: number; angle?: number }[], prev: Map<string, { x: number; y: number; angle?: number }>) => {
      for (const e of list) {
        const p = prev.get(e.id);
        if (!p) {
          out.set(e.id, { x: e.x, y: e.y, angle: e.angle ?? 0 });
          continue;
        }
        out.set(e.id, {
          x: p.x + (e.x - p.x) * k,
          y: p.y + (e.y - p.y) * k,
          angle: lerpAngle(p.angle ?? 0, e.angle ?? 0, k),
        });
      }
    };
    const idx = <T extends { id: string }>(l: T[]) => new Map(l.map((e) => [e.id, e]));
    put(b.s.players, idx(a.s.players));
    put(b.s.minions, idx(a.s.minions));
    put(
      b.s.projs.map((p) => ({ ...p, angle: Math.atan2(p.vy, p.vx) })),
      idx(a.s.projs.map((p) => ({ ...p, angle: Math.atan2(p.vy, p.vx) }))),
    );
    return out;
  }
}

function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
