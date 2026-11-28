import { CLASSES, MAX_RINGS, RING_HP, lineBlocked, ringCost } from '@petri/shared';
import { findPath } from './nav';
import type { Player, Room } from './room';

interface BotMemory {
  path: { x: number; y: number }[];
  repathAt: number;
  goalX: number;
  goalY: number;
}
const memory = new WeakMap<Player, BotMemory>();

/** A simple practice opponent: chase, fight, retreat when hurt, spend nutrients on biofilm. */
export function botThink(room: Room, p: Player, dt: number): void {
  if (!p.alive) return;
  const t = room.time;
  const def = CLASSES[p.cls];
  const own = room.ownCore(p.team);
  const enemyCore = room.enemyCore(p.team);
  const enemy = room.players.find((o) => o.team !== p.team && o.alive);

  const hurt = p.hp < def.hp * 0.3;
  const wantsBiofilm = p.nutrients >= ringCost(p.cls) + 10 && own.shieldMax < MAX_RINGS * RING_HP;

  let tx: number;
  let ty: number;
  let desired: number;
  if (hurt || wantsBiofilm) {
    tx = own.x;
    ty = own.y;
    desired = 160;
  } else if (enemy && Math.hypot(enemy.x - p.x, enemy.y - p.y) < 800) {
    tx = enemy.x;
    ty = enemy.y;
    desired = p.cls === 'bacterium' ? 360 : p.cls === 'immune' ? 90 : 20;
  } else {
    tx = enemyCore.x;
    ty = enemyCore.y;
    desired = p.cls === 'phage' ? 100 : 260;
  }

  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = Math.hypot(dx, dy) || 1;
  let mx = 0;
  let my = 0;
  const clear = !lineBlocked(p.x, p.y, tx, ty, def.radius * 0.8);

  if (clear) {
    // direct line: keep the preferred fighting distance and strafe
    if (d > desired) {
      mx = dx / d;
      my = dy / d;
    } else if (d < desired * 0.6) {
      mx = -dx / d;
      my = -dy / d;
    }
    const strafe = Math.sin(t * 1.3 + p.team * 2) * 0.6;
    mx += (-dy / d) * strafe;
    my += (dx / d) * strafe;
  } else {
    // something is in the way: follow an A* path around the obstacles
    let mem = memory.get(p);
    if (!mem || t >= mem.repathAt || Math.hypot(mem.goalX - tx, mem.goalY - ty) > 120 || mem.path.length === 0) {
      mem = { path: findPath(p.x, p.y, tx, ty), repathAt: t + 0.7, goalX: tx, goalY: ty };
      memory.set(p, mem);
    }
    while (mem.path.length > 1 && Math.hypot(mem.path[0].x - p.x, mem.path[0].y - p.y) < 30) mem.path.shift();
    const wp = mem.path[0];
    const wx = wp.x - p.x;
    const wy = wp.y - p.y;
    const wd = Math.hypot(wx, wy) || 1;
    mx = wx / wd;
    my = wy / wd;
  }

  const aimAt = enemy && Math.hypot(enemy.x - p.x, enemy.y - p.y) < 700 ? enemy : enemyCore;
  const aimD = Math.hypot(aimAt.x - p.x, aimAt.y - p.y);
  const canSee = !lineBlocked(p.x, p.y, aimAt.x, aimAt.y, 4);
  const roll = (chance: number) => Math.random() < chance * dt * 20;
  const nearEnemy = !!enemy && canSee && Math.hypot(enemy.x - p.x, enemy.y - p.y) < 400;

  room.applyInput(p, {
    t: 'input',
    seq: p.lastSeq + 1,
    dt,
    mx,
    my,
    ax: aimAt.x,
    ay: aimAt.y,
    fire: canSee && aimD < (p.cls === 'phage' ? 160 : 650),
    dash: roll(0.01) && d > 400 && clear,
    q: nearEnemy && roll(0.05),
    e: (nearEnemy || p.latchedTo !== null) && roll(0.04),
    r: (nearEnemy || (aimAt === enemyCore && canSee)) && roll(0.02),
    buy: wantsBiofilm,
  });
}
