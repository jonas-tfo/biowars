import { CLASSES, CORE_R, DISH_R, OBSTACLES, TEAM_COLORS } from '@petri/shared';
import type { ClientWorld } from './world';

const hex = (c: number, a = 1) => `rgba(${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}, ${a})`;

/** Top-down overview for the 3D view: terrain, cores, cells, and your facing. */
export function drawMinimap(canvas: HTMLCanvasElement, w: ClientWorld, yaw: number): void {
  const ctx = canvas.getContext('2d');
  const s = w.latest;
  if (!ctx || !s) return;
  const size = canvas.width;
  const k = (size / 2 - 4) / DISH_R;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.scale(k, k);

  ctx.fillStyle = 'rgba(20, 50, 58, 0.85)';
  ctx.beginPath();
  ctx.arc(0, 0, DISH_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2 / k;
  ctx.strokeStyle = 'rgba(200, 240, 250, 0.5)';
  ctx.stroke();

  for (const o of OBSTACLES) {
    ctx.fillStyle = o.kind === 'bubble' ? 'rgba(200,240,255,0.35)' : o.kind === 'crystal' ? 'rgba(160,215,255,0.8)' : o.kind === 'debris' ? 'rgba(140,110,80,0.9)' : 'rgba(90,150,130,0.95)';
    if (o.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = o.t;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(o.x1, o.y1);
      ctx.lineTo(o.x2, o.y2);
      ctx.stroke();
    }
  }
  for (const wl of s.walls) {
    ctx.strokeStyle = 'rgba(111, 207, 127, 0.9)';
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.moveTo(wl.x1, wl.y1);
    ctx.lineTo(wl.x2, wl.y2);
    ctx.stroke();
  }
  for (const c of s.cores) {
    ctx.fillStyle = hex(TEAM_COLORS[c.team], 0.9);
    ctx.beginPath();
    ctx.arc(c.x, c.y, CORE_R * 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const m of s.minions) {
    ctx.fillStyle = hex(TEAM_COLORS[m.team], 0.9);
    ctx.fillRect(m.x - 12, m.y - 12, 24, 24);
  }
  const pose = w.myPose();
  for (const p of s.players) {
    if (!p.alive) continue;
    const mine = p.id === w.myId;
    const x = mine && pose ? pose.x : p.x;
    const y = mine && pose ? pose.y : p.y;
    if (mine) {
      // view cone
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, 420, yaw - 0.6, yaw + 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = hex(TEAM_COLORS[p.team]);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(34, CLASSES[p.cls].radius * 1.6), 0, Math.PI * 2);
    ctx.fill();
    if (mine) {
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }
}
