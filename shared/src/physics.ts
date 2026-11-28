import { DASH_CD, DASH_MULT, DASH_TIME, DISH_R, WALL_THICK, coreBlockRadius, RING_HP } from './constants';
import { collideObstacles } from './map';

export interface Vec {
  x: number;
  y: number;
}

export interface WallLike {
  team: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CoreLike {
  team: number;
  x: number;
  y: number;
  shieldMax: number;
}

export interface MoveWorld {
  walls: WallLike[];
  cores: CoreLike[];
}

export interface MoveState {
  x: number;
  y: number;
  dashLeft: number;
  dashCd: number;
  dashDx: number;
  dashDy: number;
}

export interface MoveInput {
  mx: number;
  my: number;
  dash: boolean;
  dt: number;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function closestOnSegment(px: number, py: number, s: WallLike): Vec {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - s.x1) * dx + (py - s.y1) * dy) / len2, 0, 1);
  return { x: s.x1 + dx * t, y: s.y1 + dy * t };
}

export function coreRings(c: CoreLike): number {
  return Math.round(c.shieldMax / RING_HP);
}

/** Push a circle out of enemy walls, cores and the dish rim. */
export function collideWorld(p: Vec, r: number, team: number, world: MoveWorld): void {
  for (const w of world.walls) {
    if (w.team === team) continue;
    const c = closestOnSegment(p.x, p.y, w);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const d = Math.hypot(dx, dy);
    const min = r + WALL_THICK / 2;
    if (d < min) {
      if (d > 0.001) {
        p.x = c.x + (dx / d) * min;
        p.y = c.y + (dy / d) * min;
      } else {
        // exactly on the segment: push along its normal
        const sx = w.x2 - w.x1;
        const sy = w.y2 - w.y1;
        const sl = Math.hypot(sx, sy) || 1;
        p.x = c.x + (-sy / sl) * min;
        p.y = c.y + (sx / sl) * min;
      }
    }
  }
  for (const core of world.cores) {
    if (core.team === team) continue; // your own base lets you through
    const dx = p.x - core.x;
    const dy = p.y - core.y;
    const d = Math.hypot(dx, dy);
    const min = r + coreBlockRadius(coreRings(core));
    if (d < min) {
      const nx = d > 0.001 ? dx / d : 1;
      const ny = d > 0.001 ? dy / d : 0;
      p.x = core.x + nx * min;
      p.y = core.y + ny * min;
    }
  }
  collideObstacles(p, r);
  const d = Math.hypot(p.x, p.y);
  const max = DISH_R - r;
  if (d > max) {
    p.x = (p.x / d) * max;
    p.y = (p.y / d) * max;
  }
}

/**
 * Deterministic movement step shared by server and client prediction.
 * `speed` must already include slow/holding modifiers.
 */
export function applyMove(
  s: MoveState,
  inp: MoveInput,
  speed: number,
  radius: number,
  team: number,
  world: MoveWorld,
): void {
  const dt = clamp(inp.dt, 0, 0.1);
  let mx = inp.mx;
  let my = inp.my;
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }
  s.dashCd = Math.max(0, s.dashCd - dt);
  if (inp.dash && s.dashCd <= 0) {
    if (len > 0.01) {
      const dl = Math.hypot(mx, my) || 1;
      s.dashDx = mx / dl;
      s.dashDy = my / dl;
    }
    s.dashLeft = DASH_TIME;
    s.dashCd = DASH_CD;
  }
  let vx: number;
  let vy: number;
  if (s.dashLeft > 0) {
    vx = s.dashDx * speed * DASH_MULT;
    vy = s.dashDy * speed * DASH_MULT;
    s.dashLeft = Math.max(0, s.dashLeft - dt);
  } else {
    // low Reynolds number: no inertia, velocity is just the push
    vx = mx * speed;
    vy = my * speed;
    if (len > 0.01) {
      const dl = Math.hypot(mx, my);
      s.dashDx = mx / dl;
      s.dashDy = my / dl;
    }
  }
  s.x += vx * dt;
  s.y += vy * dt;
  collideWorld(s, radius, team, world);
}
