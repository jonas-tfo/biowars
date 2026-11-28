import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import {
  CLASSES,
  CORE_R,
  DISH_R,
  NUTRIENT_R,
  RING_HP,
  RING_SPACING,
  TEAM_COLORS,
  OBSTACLES,
  WALL_THICK,
  type ClassId,
  type CoreSnap,
  type MinionSnap,
  type PlayerSnap,
  type ProjSnap,
  type WallSnap,
  type ZoneSnap,
} from '@petri/shared';
import type { ClientWorld, Pose } from './world';

const TAU = Math.PI * 2;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** Points of a wobbling blob outline. */
function blob(x: number, y: number, r: number, t: number, seed: number, amp: number, lobes: number, n = 28): number[] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const w =
      1 +
      amp * Math.sin(a * lobes + t * 1.7 + seed * 10) +
      amp * 0.5 * Math.sin(a * (lobes + 2) - t * 2.3 + seed * 20);
    pts.push(x + Math.cos(a) * r * w, y + Math.sin(a) * r * w);
  }
  return pts;
}

/** Rounded rod (superellipse) rotated by `ang`, for bacteria. */
function rod(x: number, y: number, len: number, wid: number, ang: number, t: number, seed: number, n = 32): number[] {
  const pts: number[] = [];
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const wob = 1 + 0.04 * Math.sin(a * 3 + t * 2 + seed * 7);
    const lx = Math.sign(c) * Math.pow(Math.abs(c), 0.55) * len * wob;
    const ly = Math.sign(s) * Math.pow(Math.abs(s), 0.55) * wid * wob;
    pts.push(x + lx * ca - ly * sa, y + lx * sa + ly * ca);
  }
  return pts;
}

function offset(pts: number[], dx: number, dy: number): number[] {
  return pts.map((v, i) => v + (i % 2 === 0 ? dx : dy));
}

export class Renderer {
  app = new Application();
  world = new Container();
  private bg = new Graphics();
  private g = new Graphics();
  private labels = new Container();
  private labelPool = new Map<string, Text>();
  private vignette!: Sprite;
  zoom = 1;
  cam = { x: 0, y: 0 };
  private prevPos = new Map<string, { x: number; y: number }>();

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ resizeTo: window, background: 0x05080b, antialias: true, resolution: devicePixelRatio, autoDensity: true, autoStart: false });
    parent.appendChild(this.app.canvas);
    this.world.addChild(this.bg, this.g, this.labels);
    this.app.stage.addChild(this.world);
    this.drawDish();
    this.vignette = new Sprite(this.makeVignette());
    this.app.stage.addChild(this.vignette);
    const fit = () => {
      this.vignette.width = innerWidth;
      this.vignette.height = innerHeight;
    };
    fit();
    addEventListener('resize', fit);
  }

  private makeVignette(): Texture {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d')!;
    const grd = ctx.createRadialGradient(256, 256, 120, 256, 256, 362);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(0.7, 'rgba(0,0,0,0.25)');
    grd.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 512, 512);
    return Texture.from(c);
  }

  /** Static agar dish: soft gradient, hemocytometer grid, debris, glass rim. */
  private drawDish(): void {
    const g = this.bg;
    for (let i = 24; i >= 0; i--) {
      const k = i / 24;
      g.circle(0, 0, DISH_R * (0.3 + 0.7 * k)).fill({ color: k > 0.85 ? 0x18323b : 0x0f222a, alpha: 0.12 + (1 - k) * 0.05 });
    }
    g.circle(0, 0, DISH_R).fill({ color: 0x0d1d24, alpha: 0.6 });
    const step = 120;
    for (let x = -DISH_R; x <= DISH_R; x += step) {
      const h = Math.sqrt(Math.max(0, DISH_R * DISH_R - x * x));
      g.moveTo(x, -h).lineTo(x, h);
      g.moveTo(-h, x).lineTo(h, x);
    }
    g.stroke({ width: 1, color: 0x6fb7c9, alpha: 0.07 });
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * DISH_R * 0.98;
      g.circle(Math.cos(a) * d, Math.sin(a) * d, 1 + rnd() * 3).fill({ color: 0x9ccfd8, alpha: 0.04 + rnd() * 0.06 });
    }
    for (const o of OBSTACLES) {
      if (o.shape === 'ridge') {
        g.moveTo(o.x1, o.y1).lineTo(o.x2, o.y2).stroke({ width: o.t, color: 0x2f5a52, alpha: 0.9, cap: 'round' });
        g.moveTo(o.x1, o.y1).lineTo(o.x2, o.y2).stroke({ width: o.t * 0.35, color: 0x5d9483, alpha: 0.5, cap: 'round' });
      } else if (o.kind === 'bubble') {
        g.circle(o.x, o.y, o.r).fill({ color: 0xbfefff, alpha: 0.08 }).stroke({ width: 3, color: 0xd8f4fb, alpha: 0.55 });
        g.circle(o.x - o.r * 0.35, o.y - o.r * 0.35, o.r * 0.22).fill({ color: 0xffffff, alpha: 0.25 });
      } else if (o.kind === 'crystal') {
        const pts: number[] = [];
        for (let i = 0; i < 6; i++) pts.push(o.x + Math.cos((i / 6) * TAU) * o.r, o.y + Math.sin((i / 6) * TAU) * o.r);
        g.poly(pts, true).fill({ color: 0x9fd8ff, alpha: 0.35 }).stroke({ width: 2, color: 0xe6f7ff, alpha: 0.8 });
      } else {
        const pts = blob(o.x, o.y, o.r, 0, o.x * 0.01, 0.15, 4, 18);
        g.poly(pts, true).fill({ color: 0x5a4a3a, alpha: 0.75 }).stroke({ width: 2, color: 0x8c7660, alpha: 0.8 });
      }
    }
    g.circle(0, 0, DISH_R).stroke({ width: 18, color: 0x9fd3e0, alpha: 0.12 });
    g.circle(0, 0, DISH_R + 9).stroke({ width: 2, color: 0xd8f4fb, alpha: 0.35 });
    g.circle(0, 0, DISH_R - 12).stroke({ width: 1, color: 0xd8f4fb, alpha: 0.15 });
  }

  /** Camera follows `focus`; returns the world point under the mouse. */
  updateCamera(focus: { x: number; y: number }, dt: number, mouse: { x: number; y: number }): { x: number; y: number } {
    this.zoom = Math.max(innerWidth, innerHeight) / 1700;
    const k = 1 - Math.pow(0.001, dt);
    this.cam.x += (focus.x - this.cam.x) * k;
    this.cam.y += (focus.y - this.cam.y) * k;
    this.world.scale.set(this.zoom);
    this.world.position.set(innerWidth / 2 - this.cam.x * this.zoom, innerHeight / 2 - this.cam.y * this.zoom);
    return { x: (mouse.x - this.world.position.x) / this.zoom, y: (mouse.y - this.world.position.y) / this.zoom };
  }

  snapCamera(p: { x: number; y: number }): void {
    this.cam.x = p.x;
    this.cam.y = p.y;
  }

  draw(w: ClientWorld, aim: { x: number; y: number } | null): void {
    const s = w.latest;
    const g = this.g;
    g.clear();
    if (!s) return;
    const t = performance.now() / 1000;
    const poses = w.interpolated();
    const myPose = w.myPose();

    for (const n of w.nutrients) {
      const pulse = 0.7 + 0.3 * Math.sin(t * 3 + n.id);
      g.circle(n.x, n.y, NUTRIENT_R * 2.2).fill({ color: 0xffc94d, alpha: 0.08 * pulse });
      g.circle(n.x, n.y, NUTRIENT_R * 0.8).fill({ color: 0xffd479, alpha: 0.85 * pulse });
    }

    for (const z of s.zones) this.drawZone(z, t);
    for (const c of s.cores) this.drawCore(c, t);
    for (const wl of s.walls) this.drawWall(wl, t);
    for (const m of s.minions) this.drawMinion(m, poses.get(m.id) ?? m, t);

    const used = new Set<string>();
    for (const p of s.players) {
      if (!p.alive) continue;
      const pose = p.id === w.myId && myPose ? myPose : poses.get(p.id) ?? p;
      if (p.id === w.myId && aim) pose.angle = Math.atan2(aim.y - pose.y, aim.x - pose.x);
      this.drawPlayer(p, pose, t, p.id === w.myId);
      used.add(p.id);
      let label = this.labelPool.get(p.id);
      if (!label) {
        label = new Text({ text: '', style: { fontFamily: 'system-ui', fontSize: 15, fill: 0xffffff, fontWeight: '600' }, resolution: 2 });
        label.anchor.set(0.5, 1);
        this.labels.addChild(label);
        this.labelPool.set(p.id, label);
      }
      label.text = p.name;
      label.style.fill = TEAM_COLORS[p.team];
      label.position.set(pose.x, pose.y - CLASSES[p.cls].radius - 18);
      label.visible = true;
    }
    for (const [id, l] of this.labelPool) if (!used.has(id)) l.visible = false;

    for (const pr of s.projs) this.drawProj(pr, poses.get(pr.id) ?? pr);
    this.drawEffects(w);

    if (aim && myPose) {
      const me = w.me();
      if (me?.alive) {
        g.circle(aim.x, aim.y, 10).stroke({ width: 1.5, color: TEAM_COLORS[me.team], alpha: 0.6 });
        g.moveTo(aim.x - 16, aim.y).lineTo(aim.x - 5, aim.y).moveTo(aim.x + 5, aim.y).lineTo(aim.x + 16, aim.y);
        g.moveTo(aim.x, aim.y - 16).lineTo(aim.x, aim.y - 5).moveTo(aim.x, aim.y + 5).lineTo(aim.x, aim.y + 16);
        g.stroke({ width: 1.5, color: TEAM_COLORS[me.team], alpha: 0.6 });
      }
    }
  }

  // ------------------------------------------------------------ entities

  private outline(pts: number[], color: number, width = 2.5): void {
    // fake chromatic aberration, like a cheap microscope lens
    this.g.poly(offset(pts, 1.6, 0), true).stroke({ width, color: 0xff3355, alpha: 0.22 });
    this.g.poly(offset(pts, -1.6, 0), true).stroke({ width, color: 0x33ddff, alpha: 0.22 });
    this.g.poly(pts, true).stroke({ width, color, alpha: 0.95 });
  }

  private hpBar(x: number, y: number, w: number, frac: number, color: number): void {
    this.g.roundRect(x - w / 2, y, w, 5, 2).fill({ color: 0x000000, alpha: 0.5 });
    this.g.roundRect(x - w / 2, y, w * Math.max(0, frac), 5, 2).fill({ color, alpha: 0.9 });
  }

  private drawPlayer(p: PlayerSnap, pose: Pose, t: number, mine: boolean): void {
    const g = this.g;
    const def = CLASSES[p.cls];
    const r = def.radius;
    const team = TEAM_COLORS[p.team];
    const seed = hash(p.id);
    const { x, y, angle } = pose;

    // dash streak
    const prev = this.prevPos.get(p.id);
    if (prev) {
      const sp = Math.hypot(x - prev.x, y - prev.y);
      if (sp > 9) {
        for (let i = 1; i <= 3; i++) {
          g.circle(x - (x - prev.x) * i * 1.2, y - (y - prev.y) * i * 1.2, r * (1 - i * 0.2)).fill({ color: def.color, alpha: 0.12 / i });
        }
      }
    }
    this.prevPos.set(p.id, { x, y });

    if (mine) g.circle(x, y, r + 14).fill({ color: team, alpha: 0.06 });
    this.drawBody(p.cls, x, y, r, angle, t, seed, team);

    if (p.fx.invuln) {
      const hex: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + t;
        hex.push(x + Math.cos(a) * (r + 12), y + Math.sin(a) * (r + 12));
      }
      g.poly(hex, true).fill({ color: 0xc58cff, alpha: 0.15 }).stroke({ width: 3, color: 0xe7ccff, alpha: 0.9 });
    }
    if (p.fx.slowed) {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU + t * 0.5;
        g.moveTo(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3).lineTo(x + Math.cos(a + 0.4) * (r + 10), y + Math.sin(a + 0.4) * (r + 10));
      }
      g.stroke({ width: 1.5, color: 0xffffff, alpha: 0.6 });
    }
    if (p.fx.tagged) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + t * 2;
        const ax = x + Math.cos(a) * (r + 10);
        const ay = y + Math.sin(a) * (r + 10);
        this.antibody(ax, ay, a + Math.PI, 7, 0xff4d6d);
      }
    }
    if (p.fx.infected) g.circle(x, y, r + 4).stroke({ width: 2, color: 0xc58cff, alpha: 0.4 + 0.3 * Math.sin(t * 8) });

    this.hpBar(x, y - r - 14, Math.max(44, r * 1.8), p.hp / p.maxHp, team);
  }

  private drawBody(cls: ClassId, x: number, y: number, r: number, angle: number, t: number, seed: number, team: number): void {
    const g = this.g;
    const color = CLASSES[cls].color;
    if (cls === 'bacterium') {
      // flagella trailing behind
      const bx = x - Math.cos(angle) * r * 1.1;
      const by = y - Math.sin(angle) * r * 1.1;
      for (let f = -1; f <= 1; f += 2) {
        g.moveTo(bx, by);
        for (let i = 1; i <= 10; i++) {
          const d = i * 5;
          const wv = Math.sin(t * 12 + i * 0.9 + f) * 5 * (i / 10);
          const px = bx - Math.cos(angle) * d + -Math.sin(angle) * (wv + f * i * 1.2);
          const py = by - Math.sin(angle) * d + Math.cos(angle) * (wv + f * i * 1.2);
          g.lineTo(px, py);
        }
      }
      g.stroke({ width: 1.5, color, alpha: 0.6 });
      const pts = rod(x, y, r * 1.2, r * 0.68, angle, t, seed);
      g.poly(pts, true).fill({ color, alpha: 0.35 });
      g.poly(rod(x, y, r * 0.85, r * 0.35, angle, t, seed + 0.3), true).fill({ color, alpha: 0.35 });
      this.outline(pts, team);
    } else if (cls === 'phage') {
      // tail and legs point away from aim, head toward aim
      const hx = x + Math.cos(angle) * r * 0.35;
      const hy = y + Math.sin(angle) * r * 0.35;
      const tx = x - Math.cos(angle) * r * 1.5;
      const ty = y - Math.sin(angle) * r * 1.5;
      g.moveTo(hx, hy).lineTo(tx, ty).stroke({ width: 5, color, alpha: 0.85 });
      for (let i = -1; i <= 1; i++) {
        for (const side of [-1, 1]) {
          const la = angle + Math.PI + side * (0.9 + i * 0.35) + Math.sin(t * 6 + i) * 0.1;
          g.moveTo(tx, ty).lineTo(tx + Math.cos(la) * r * 0.9, ty + Math.sin(la) * r * 0.9);
        }
      }
      g.stroke({ width: 1.5, color, alpha: 0.8 });
      const hex: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = angle + (i / 6) * TAU + Math.PI / 6;
        hex.push(hx + Math.cos(a) * r, hy + Math.sin(a) * r);
      }
      g.poly(hex, true).fill({ color, alpha: 0.45 });
      g.circle(hx, hy, r * 0.4).fill({ color: 0xffffff, alpha: 0.25 });
      this.outline(hex, team);
    } else {
      const pts = blob(x, y, r, t, seed, 0.09, 5, 36);
      g.poly(pts, true).fill({ color, alpha: 0.28 });
      // lobed nucleus
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + t * 0.3;
        g.circle(x + Math.cos(a) * r * 0.22, y + Math.sin(a) * r * 0.22, r * 0.25).fill({ color: 0x7aa7d8, alpha: 0.4 });
      }
      for (let i = 0; i < 6; i++) {
        const a = seed * 10 + i * 1.3 + t * 0.4;
        g.circle(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, 2.5).fill({ color: 0xffffff, alpha: 0.35 });
      }
      this.outline(pts, team);
    }
  }

  private antibody(x: number, y: number, ang: number, s: number, color: number): void {
    const g = this.g;
    const ex = x + Math.cos(ang) * s;
    const ey = y + Math.sin(ang) * s;
    g.moveTo(x - Math.cos(ang) * s, y - Math.sin(ang) * s).lineTo(ex, ey);
    g.moveTo(ex, ey).lineTo(ex + Math.cos(ang + 0.7) * s, ey + Math.sin(ang + 0.7) * s);
    g.moveTo(ex, ey).lineTo(ex + Math.cos(ang - 0.7) * s, ey + Math.sin(ang - 0.7) * s);
    g.stroke({ width: 2, color, alpha: 0.95 });
  }

  private drawCore(c: CoreSnap, t: number): void {
    const g = this.g;
    const team = TEAM_COLORS[c.team];
    const rings = Math.round(c.shieldMax / RING_HP);
    const alive = c.shield / RING_HP;
    // biofilm rings, outermost first
    for (let i = rings - 1; i >= 0; i--) {
      const rr = CORE_R + (i + 1) * RING_SPACING;
      const fill = Math.max(0, Math.min(1, alive - i));
      if (fill <= 0) {
        g.circle(c.x, c.y, rr).stroke({ width: 1, color: 0x8fe39a, alpha: 0.12 });
        continue;
      }
      const pts = blob(c.x, c.y, rr, t * 0.4, i * 0.37, 0.025, 7, 48);
      g.poly(pts, true).stroke({ width: RING_SPACING - 2, color: 0x6fcf7f, alpha: 0.12 + 0.22 * fill });
    }
    const pulse = 1 + 0.03 * Math.sin(t * 2 + c.team);
    const body = blob(c.x, c.y, CORE_R * pulse, t, c.team * 0.5, 0.05, 6, 48);
    g.circle(c.x, c.y, CORE_R * 1.6).fill({ color: team, alpha: 0.05 });
    g.poly(body, true).fill({ color: team, alpha: 0.25 });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + t * 0.2 * (c.team ? -1 : 1);
      g.circle(c.x + Math.cos(a) * CORE_R * 0.55, c.y + Math.sin(a) * CORE_R * 0.55, 9).fill({ color: team, alpha: 0.35 });
    }
    g.circle(c.x, c.y, CORE_R * 0.32).fill({ color: 0xffffff, alpha: 0.15 });
    this.outline(body, team, 3);
    const top = c.y - CORE_R - rings * RING_SPACING - 22;
    this.hpBar(c.x, top, 140, c.hp / c.maxHp, team);
    if (c.shieldMax > 0) this.hpBar(c.x, top + 8, 140, c.shield / c.shieldMax, 0x8fe39a);
  }

  private drawWall(w: WallSnap, t: number): void {
    const g = this.g;
    const frac = w.hp / w.maxHp;
    const team = TEAM_COLORS[w.team];
    g.moveTo(w.x1, w.y1).lineTo(w.x2, w.y2).stroke({ width: WALL_THICK, color: 0x6fcf7f, alpha: 0.25 + 0.3 * frac, cap: 'round' });
    g.moveTo(w.x1, w.y1).lineTo(w.x2, w.y2).stroke({ width: WALL_THICK * 0.4, color: 0xb6f0bd, alpha: 0.2 * frac, cap: 'round' });
    // embedded cells
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const x = w.x1 + (w.x2 - w.x1) * k;
      const y = w.y1 + (w.y2 - w.y1) * k;
      g.circle(x + Math.sin(t + i) * 2, y + Math.cos(t * 1.3 + i) * 2, 4).fill({ color: team, alpha: 0.5 * frac + 0.1 });
    }
  }

  private drawMinion(m: MinionSnap, pose: { x: number; y: number; angle?: number }, t: number): void {
    const team = TEAM_COLORS[m.team];
    const seed = hash(m.id);
    if (m.kind === 'clone') {
      this.drawBody('bacterium', pose.x, pose.y, 16, pose.angle ?? m.angle, t, seed, team);
      this.hpBar(pose.x, pose.y - 26, 30, m.hp / m.maxHp, team);
    } else {
      const a = pose.angle ?? m.angle;
      const hex: number[] = [];
      for (let i = 0; i < 6; i++) {
        const ha = a + (i / 6) * TAU;
        hex.push(pose.x + Math.cos(ha) * 8, pose.y + Math.sin(ha) * 8);
      }
      this.g.moveTo(pose.x, pose.y).lineTo(pose.x - Math.cos(a) * 16, pose.y - Math.sin(a) * 16).stroke({ width: 2, color: 0xc58cff, alpha: 0.8 });
      this.g.poly(hex, true).fill({ color: 0xc58cff, alpha: 0.6 }).stroke({ width: 1.5, color: team });
    }
  }

  private drawProj(pr: ProjSnap, pose: { x: number; y: number; angle?: number }): void {
    const g = this.g;
    if (pr.kind === 'antibody') {
      this.antibody(pose.x, pose.y, pose.angle ?? 0, 10, 0xff4d6d);
      g.circle(pose.x, pose.y, 14).fill({ color: 0xff4d6d, alpha: 0.12 });
      return;
    }
    const color = pr.kind === 'toxin' ? 0xc8f25a : 0xbfefff;
    const r = pr.kind === 'toxin' ? 6 : 9;
    g.circle(pose.x, pose.y, r * 2.4).fill({ color, alpha: 0.12 });
    g.circle(pose.x, pose.y, r).fill({ color, alpha: 0.9 });
    g.circle(pose.x, pose.y, r + 1.5).stroke({ width: 1.5, color: TEAM_COLORS[pr.team], alpha: 0.8 });
  }

  private drawZone(z: ZoneSnap, t: number): void {
    const g = this.g;
    const fade = Math.min(1, z.left / 0.5);
    if (z.kind === 'cloud') {
      g.circle(z.x, z.y, z.r).fill({ color: 0xb8e04a, alpha: 0.12 * fade });
      g.circle(z.x, z.y, z.r).stroke({ width: 2, color: 0xd8ff6a, alpha: 0.35 * fade });
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + t * (0.6 + (i % 3) * 0.2);
        const d = z.r * (0.25 + 0.65 * ((i * 37) % 10) / 10);
        g.circle(z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, 5).fill({ color: 0xd8ff6a, alpha: 0.35 * fade });
      }
    } else {
      g.circle(z.x, z.y, z.r).fill({ color: 0xffffff, alpha: 0.05 * fade });
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        g.moveTo(z.x, z.y).lineTo(z.x + Math.cos(a) * z.r, z.y + Math.sin(a) * z.r);
      }
      for (const k of [0.35, 0.65, 1]) g.circle(z.x, z.y, z.r * k);
      g.stroke({ width: 1.5, color: 0xffffff, alpha: 0.45 * fade });
    }
  }

  private drawEffects(w: ClientWorld): void {
    const g = this.g;
    const now = performance.now();
    w.effects = w.effects.filter((f) => now - f.start < 600);
    for (const f of w.effects) {
      const k = (now - f.start) / 600;
      const ev = f.ev;
      const color = ev.team !== undefined ? TEAM_COLORS[ev.team] : 0xffffff;
      switch (ev.k) {
        case 'hit':
          g.circle(ev.x, ev.y, 6 + k * 14).stroke({ width: 2, color: 0xffffff, alpha: 1 - k });
          break;
        case 'stab': {
          const a = ev.ang ?? 0;
          g.moveTo(ev.x, ev.y).lineTo(ev.x + Math.cos(a) * 85, ev.y + Math.sin(a) * 85).stroke({ width: 3, color: 0xe7ccff, alpha: (1 - k) * 0.8 });
          g.arc(ev.x, ev.y, 80, a - 0.8, a + 0.8).stroke({ width: 2, color: 0xe7ccff, alpha: (1 - k) * 0.5 });
          break;
        }
        case 'lysis':
        case 'burst':
        case 'death':
          g.circle(ev.x, ev.y, (ev.r ?? 60) * (0.3 + k)).stroke({ width: 4 * (1 - k) + 1, color: ev.k === 'lysis' ? 0xc58cff : color, alpha: 1 - k });
          if (ev.k !== 'burst') g.circle(ev.x, ev.y, (ev.r ?? 60) * k * 0.8).fill({ color: ev.k === 'lysis' ? 0xc58cff : color, alpha: (1 - k) * 0.15 });
          break;
        case 'grab':
          g.circle(ev.x, ev.y, 50 * (1 - k) + 20).stroke({ width: 3, color, alpha: 1 - k });
          break;
        case 'buy':
          g.circle(ev.x, ev.y, (ev.r ?? 100) + k * 40).stroke({ width: 6, color: 0x8fe39a, alpha: 1 - k });
          break;
        case 'spawn':
          g.circle(ev.x, ev.y, 10 + k * 50).stroke({ width: 2, color, alpha: (1 - k) * 0.7 });
          break;
        case 'pickup':
          break;
      }
    }
  }
}
