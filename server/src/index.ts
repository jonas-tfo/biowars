import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { SERVER_PORT, TICK_RATE, type ClientMsg, type ServerMsg } from '@petri/shared';
import { Room, type Player } from './room';

const PORT = Number(process.env.PORT) || SERVER_PORT;
const DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));
const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

// Serves the built client (npm run build) so production runs on a single port.
const http = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('Petri PvP server running. Start the client with `npm run dev`.');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server: http });
const rooms = new Map<string, Room>();

wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null;
  let player: Player | null = null;
  const send = (m: ServerMsg) => ws.readyState === 1 && ws.send(JSON.stringify(m));

  ws.on('message', (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'join') {
      if (player) return;
      const id = String(msg.room || 'lobby').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'lobby';
      room = rooms.get(id) ?? new Room(id);
      rooms.set(id, room);
      player = room.addClient(ws, String(msg.name || 'Cell'));
      if (!player) {
        send({ t: 'full' });
        ws.close();
        return;
      }
      send({ t: 'welcome', id: player.id, room: id });
      room.markNutrientsDirty();
      console.log(`[${id}] ${player.name} joined (${room.players.length}/2)`);
      return;
    }
    if (room && player) room.onMessage(player, msg);
  });

  ws.on('close', () => {
    if (!room || !player) return;
    room.removePlayer(player.id);
    console.log(`[${room.id}] ${player.name} left`);
    if (room.empty) rooms.delete(room.id);
  });
});

setInterval(() => {
  for (const room of rooms.values()) {
    try {
      room.tick();
    } catch (err) {
      console.error(`[${room.id}] tick error`, err);
    }
  }
}, 1000 / TICK_RATE);

http.listen(PORT, () => console.log(`Petri PvP server on http://localhost:${PORT}`));
