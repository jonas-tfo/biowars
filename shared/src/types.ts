export type ClassId = 'bacterium' | 'phage' | 'immune';
export type Team = 0 | 1;
export type Phase = 'lobby' | 'countdown' | 'playing' | 'over';

/** One movement/input step sent by the client (also produced by bots). */
export interface InputMsg {
  t: 'input';
  seq: number;
  dt: number;
  mx: number;
  my: number;
  ax: number;
  ay: number;
  fire: boolean;
  dash: boolean;
  q: boolean;
  e: boolean;
  r: boolean;
  buy: boolean;
}

export type ClientMsg =
  | { t: 'join'; room: string; name: string }
  | { t: 'pick'; cls: ClassId }
  | { t: 'ready'; ready: boolean }
  | { t: 'name'; name: string }
  | { t: 'addBot' }
  | { t: 'removeBot' }
  | { t: 'rematch' }
  | InputMsg;

export interface LobbyPlayer {
  id: string;
  name: string;
  team: Team;
  cls: ClassId;
  ready: boolean;
  bot: boolean;
}

export interface PlayerSnap {
  id: string;
  name: string;
  team: Team;
  cls: ClassId;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  nutrients: number;
  alive: boolean;
  respawnIn: number;
  /** seconds until ready */
  cd: { fire: number; q: number; e: number; r: number; dash: number };
  dashLeft: number;
  dashDx: number;
  dashDy: number;
  fx: {
    slowed: boolean;
    invuln: boolean;
    held: boolean;
    holding: boolean;
    latched: boolean;
    tagged: boolean;
    infected: boolean;
  };
  lastSeq: number;
}

export interface CoreSnap {
  team: Team;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  shield: number;
  shieldMax: number;
}

export type MinionKind = 'clone' | 'miniphage';
export interface MinionSnap {
  id: string;
  team: Team;
  kind: MinionKind;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
}

export type ProjKind = 'toxin' | 'lysozyme' | 'antibody';
export interface ProjSnap {
  id: string;
  team: Team;
  kind: ProjKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export type ZoneKind = 'cloud' | 'net';
export interface ZoneSnap {
  id: string;
  team: Team;
  kind: ZoneKind;
  x: number;
  y: number;
  r: number;
  left: number;
}

export interface WallSnap {
  id: string;
  team: Team;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hp: number;
  maxHp: number;
}

export interface NutrientSnap {
  id: number;
  x: number;
  y: number;
}

export type EventKind = 'burst' | 'lysis' | 'hit' | 'death' | 'grab' | 'buy' | 'pickup' | 'stab' | 'spawn';
export interface GameEvent {
  k: EventKind;
  x: number;
  y: number;
  r?: number;
  team?: Team;
  ang?: number;
}

export interface StateMsg {
  t: 'state';
  phase: Phase;
  countdown: number;
  timeLeft: number;
  winner: number | null;
  players: PlayerSnap[];
  cores: CoreSnap[];
  minions: MinionSnap[];
  projs: ProjSnap[];
  zones: ZoneSnap[];
  walls: WallSnap[];
  /** only present when the set of nutrients changed */
  nutrients?: NutrientSnap[];
  events: GameEvent[];
}

export type ServerMsg =
  | { t: 'welcome'; id: string; room: string }
  | { t: 'full' }
  | { t: 'lobby'; phase: Phase; players: LobbyPlayer[]; message: string }
  | StateMsg;
