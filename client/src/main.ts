import './style.css';
import { CORE_POS, type LobbyPlayer, type Phase, type ServerMsg } from '@petri/shared';
import { Hud, bannerFor, renderLobby } from './hud';
import { Input } from './input';
import { drawMinimap } from './minimap';
import { Renderer } from './render';
import { Renderer3D } from './render3d';
import { ClientWorld, Net } from './world';

export type ViewMode = '2d' | '3d';

const params = new URLSearchParams(location.search);
let roomId = params.get('room');
if (!roomId) {
  roomId = Math.random().toString(36).slice(2, 7);
  params.set('room', roomId);
  history.replaceState(null, '', `${location.pathname}?${params}`);
}
const storedName = localStorage.getItem('petri-name') || `Cell-${Math.floor(Math.random() * 900 + 100)}`;

const $ = (id: string) => document.getElementById(id)!;
const lobbyEl = $('lobby');
const hudEl = $('hud');
const bannerEl = $('banner');
const gameEl = $('game');
const overlay3d = $('overlay3d');
const lockHint = $('lockhint');
const minimap = $('minimap') as HTMLCanvasElement;

const world = new ClientWorld();
const renderer = new Renderer();
const r3 = new Renderer3D($('labels'));
const hud = new Hud(hudEl);
const input = new Input(gameEl);

let view: ViewMode = localStorage.getItem('petri-view') === '2d' ? '2d' : '3d';
let phase: Phase = 'lobby';
let lobbyPlayers: LobbyPlayer[] = [];
let lobbyMessage = '';
let lastBanner = '';
let booted = false; // the 2D renderer initialises asynchronously; lobby messages can arrive first

const net = new Net(
  onMessage,
  () => net.send({ t: 'join', room: roomId!, name: storedName }),
  () => {
    lobbyEl.classList.remove('hidden');
    lobbyEl.innerHTML = '<div class="lobby"><h1>Connection lost</h1><div class="sub">The server went away. <button onclick="location.reload()">Reconnect</button></div></div>';
  },
);

function setView(v: ViewMode): void {
  view = v;
  localStorage.setItem('petri-view', v);
  if (booted) renderer.app.canvas.style.display = v === '2d' ? '' : 'none';
  r3.canvas.style.display = v === '3d' ? '' : 'none';
  $('labels').style.display = v === '3d' ? '' : 'none';
  overlay3d.classList.toggle('hidden', v !== '3d' || phase === 'lobby');
  input.wantsLock = v === '3d' && phase !== 'lobby';
  if (v === '2d') input.releaseLock();
  if (phase === 'lobby') showLobby();
}

function showLobby(): void {
  renderLobby(lobbyEl, roomId!, world.myId, lobbyPlayers, lobbyMessage, view, {
    pick: (cls) => net.send({ t: 'pick', cls }),
    ready: (ready) => net.send({ t: 'ready', ready }),
    addBot: () => net.send({ t: 'addBot' }),
    removeBot: () => net.send({ t: 'removeBot' }),
    rename: (name) => {
      if (!name) return;
      localStorage.setItem('petri-name', name);
      net.send({ t: 'name', name });
    },
    toggleView: () => setView(view === '3d' ? '2d' : '3d'),
  });
}

function onMessage(m: ServerMsg): void {
  switch (m.t) {
    case 'welcome':
      world.myId = m.id;
      break;
    case 'full':
      lobbyEl.innerHTML = `<div class="lobby"><h1>Dish is full</h1><div class="sub">Room "${roomId}" already has two players. <button onclick="location.href=location.pathname">Start a new room</button></div></div>`;
      break;
    case 'lobby': {
      const prev = phase;
      phase = m.phase;
      lobbyPlayers = m.players;
      lobbyMessage = m.message;
      const inLobby = phase === 'lobby';
      lobbyEl.classList.toggle('hidden', !inLobby);
      hudEl.classList.toggle('hidden', inLobby);
      input.enabled = !inLobby;
      if (inLobby) input.releaseLock();
      if (prev === 'lobby' && !inLobby) {
        const me = m.players.find((p) => p.id === world.myId);
        if (me) {
          renderer.snapCamera(CORE_POS[me.team]);
          r3.faceTeam(me.team);
        }
      }
      setView(view);
      break;
    }
    case 'state':
      phase = m.phase;
      world.onState(m);
      break;
  }
}

// view keys are local only and never sent to the server
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT' || e.repeat || e.metaKey || e.ctrlKey) return;
  if (e.code === 'KeyM') setView(view === '3d' ? '2d' : '3d');
  if (e.code === 'KeyV' && view === '3d') r3.toggleCamera();
});

await renderer.init(gameEl);
booted = true;
gameEl.appendChild(r3.canvas);
setView(view);

let last = performance.now();
function loop(): void {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const me = world.me();
  const pose = world.myPose();
  const playing = phase !== 'lobby' && !!world.latest;

  let aim: { x: number; y: number };
  let mv = input.move();
  if (view === '3d') {
    const look = input.takeLook();
    r3.look(look.dx, look.dy);
    aim = r3.frame(world, dt);
    // WASD is relative to where you look: W = forward, D = right
    const fwd = -mv.my;
    const right = mv.mx;
    const c = Math.cos(r3.yaw);
    const s = Math.sin(r3.yaw);
    mv = { mx: c * fwd - s * right, my: s * fwd + c * right };
    if (playing) drawMinimap(minimap, world, r3.yaw);
    lockHint.classList.toggle('hidden', input.locked || phase !== 'playing');
  } else {
    input.takeLook();
    const focus = me?.alive && pose ? pose : me ? CORE_POS[me.team] : { x: 0, y: 0 };
    aim = renderer.updateCamera(focus, dt, { x: input.mouseX, y: input.mouseY });
    renderer.draw(world, phase === 'playing' ? aim : null);
    renderer.app.render();
  }

  if (playing) {
    const msg = world.step(dt, {
      mx: mv.mx,
      my: mv.my,
      ax: aim.x,
      ay: aim.y,
      fire: input.mouseDown && (view === '2d' || input.locked),
      ...input.takeEdges(),
    });
    net.send(msg);
    hud.update(world.latest!, world.myId, pose);
  }

  const b = bannerFor(phase, world.latest, me?.team, me && !me.alive ? me.respawnIn : 0);
  const html = b?.html ?? '';
  if (html !== lastBanner) {
    lastBanner = html;
    bannerEl.innerHTML = html;
    bannerEl.classList.toggle('hidden', !b);
    bannerEl.classList.toggle('over', !!b?.over);
    const btn = bannerEl.querySelector<HTMLButtonElement>('#rematch');
    if (btn) btn.onclick = () => net.send({ t: 'rematch' });
    if (b?.over) input.releaseLock();
  }
}
loop();
