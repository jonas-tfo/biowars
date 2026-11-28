import { DISH_R, lineBlocked, pointBlocked } from '@petri/shared';

/**
 * Grid A* over the static obstacles, for bots. Obstacles are grown by MARGIN so the
 * largest cell fits through every path. Dynamic walls are ignored: collision slides around them.
 */
const CELL = 40;
const MARGIN = 42;
const N = Math.ceil((DISH_R * 2) / CELL);
const blocked = new Uint8Array(N * N);

const toCell = (v: number) => Math.max(0, Math.min(N - 1, Math.floor((v + DISH_R) / CELL)));
const center = (i: number) => i * CELL - DISH_R + CELL / 2;

for (let gy = 0; gy < N; gy++) {
  for (let gx = 0; gx < N; gx++) {
    blocked[gy * N + gx] = pointBlocked(center(gx), center(gy), MARGIN) ? 1 : 0;
  }
}

function nearestFree(gx: number, gy: number): number {
  if (!blocked[gy * N + gx]) return gy * N + gx;
  for (let r = 1; r < 12; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = gx + dx;
        const y = gy + dy;
        if (x >= 0 && y >= 0 && x < N && y < N && !blocked[y * N + x]) return y * N + x;
      }
    }
  }
  return gy * N + gx;
}

const SQRT2 = Math.SQRT2;
const NEIGH = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
] as const;

/** Waypoints from (x1,y1) towards (x2,y2), smoothed so each one is in straight line of sight. */
export function findPath(x1: number, y1: number, x2: number, y2: number): { x: number; y: number }[] {
  if (!lineBlocked(x1, y1, x2, y2, MARGIN - 8)) return [{ x: x2, y: y2 }];
  const start = nearestFree(toCell(x1), toCell(y1));
  const goal = nearestFree(toCell(x2), toCell(y2));
  const g = new Float32Array(N * N).fill(Infinity);
  const came = new Int32Array(N * N).fill(-1);
  const closed = new Uint8Array(N * N);
  const gx2 = goal % N;
  const gy2 = Math.floor(goal / N);
  const h = (i: number) => Math.hypot((i % N) - gx2, Math.floor(i / N) - gy2);
  // small binary heap of [f, index]
  const heap: number[][] = [];
  const push = (f: number, i: number) => {
    heap.push([f, i]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  g[start] = 0;
  push(h(start), start);
  while (heap.length) {
    const [, cur] = pop();
    if (cur === goal) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % N;
    const cy = Math.floor(cur / N);
    for (const [dx, dy, cost] of NEIGH) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const ni = ny * N + nx;
      if (blocked[ni] || closed[ni]) continue;
      // no corner cutting
      if (dx && dy && (blocked[cy * N + nx] || blocked[ny * N + cx])) continue;
      const ng = g[cur] + cost;
      if (ng < g[ni]) {
        g[ni] = ng;
        came[ni] = cur;
        push(ng + h(ni), ni);
      }
    }
  }
  if (came[goal] === -1 && goal !== start) return [{ x: x2, y: y2 }];
  const cells: { x: number; y: number }[] = [];
  for (let i = goal; i !== -1 && i !== start; i = came[i]) cells.push({ x: center(i % N), y: center(Math.floor(i / N)) });
  cells.reverse();
  cells.push({ x: x2, y: y2 });
  // string pulling: skip every waypoint we can already see past
  const out: { x: number; y: number }[] = [];
  let fx = x1;
  let fy = y1;
  let i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && lineBlocked(fx, fy, cells[j].x, cells[j].y, MARGIN - 8)) j--;
    out.push(cells[j]);
    fx = cells[j].x;
    fy = cells[j].y;
    i = j + 1;
  }
  return out;
}
