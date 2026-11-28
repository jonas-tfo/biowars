# Petri PvP

A browser PvP game: two microorganism colonies fight in one petri dish. Pick a class, collect nutrients, grow biofilm around your colony core, and destroy the enemy core.

## Run

```bash
npm install
npm run dev        # game server on :2567 + Vite client on http://localhost:5173
```

Open the page and share the invite link (`?room=xyz`) with a friend, or click **Practice vs bot**.
To play over a LAN, open `http://<your-ip>:5173/?room=xyz` on the other machine.

Production: `npm run build && npm start` serves the built client and the WebSocket server on port 2567 (or `PORT`).

## Controls

WASD to move · mouse to aim · LMB to attack · Q/E/R for abilities · Space to dash · B to grow a biofilm ring (near your own core)

**Views** (press M to switch, or use the button in the lobby; your choice is remembered):
- **3D** (default): over-the-shoulder camera. Click the game to capture the mouse for looking around, Esc releases it. WASD moves relative to where you look, and the crosshair is your aim. Press **V** for first person. While you are engulfed or latched on, the camera switches to third person automatically. A minimap sits top-left.
- **2D**: the original top-down view. WASD moves relative to the screen, and you aim with the mouse cursor.

## Map

The arena (`shared/src/map.ts`) is point-symmetric, so both colonies get the same terrain: a big air bubble in the centre, agar ridges forming lanes, salt crystals as cover near each base, and dead-cell debris. Obstacles block movement and shots. Bots route around them with grid A* pathfinding (`server/src/nav.ts`).

## Classes

| Class | Role | LMB | Q | E | R | Passive |
|---|---|---|---|---|---|---|
| Bacterium | Builder / tank | Toxin Spit | Biofilm Wall | Antibiotic Cloud | Binary Fission (clone) | Cheaper biofilm |
| Phage | Assassin / base-breaker | Tail Fiber Stab (2.5x vs biofilm) | Inject (latch + drain) | Lysis Burst | Capsid Shell (invulnerable) | Earns nutrients from damage instead of eating |
| Macrophage | Bruiser / control | Lysozyme Glob | Phagocytose (grab) | NET Trap (slow) | Antibody Tag (+35% damage taken) | Regenerates near own core |

## Layout

- `shared/`: constants, class definitions, message types, and the movement/collision code used by both server and client
- `server/`: authoritative 30 Hz simulation (`room.ts`), practice bot (`bot.ts`) with pathfinding (`nav.ts`), WebSocket + static server (`index.ts`)
- `client/`: Three.js 3D renderer (`render3d.ts`), PixiJS 2D renderer (`render.ts`), minimap (`minimap.ts`), prediction and interpolation (`world.ts`), HUD and lobby (`hud.ts`), input (`input.ts`)

Networking: the client predicts its own movement and replays unacknowledged inputs when a snapshot arrives. Other entities are interpolated about 100 ms behind the server.

Balance numbers live in `shared/src/constants.ts`, `shared/src/classes.ts` (stats and cooldowns), and the ability code in `server/src/room.ts`.
# biowars
# biowars
# biowars
