export const SERVER_PORT = 2567;
export const TICK_RATE = 30;

export const DISH_R = 1200;
export const CORE_POS = [
  { x: -850, y: 0 },
  { x: 850, y: 0 },
] as const;
export const CORE_R = 70;
export const CORE_HP = 800;

/** Biofilm: each ring is an extra layer of shield HP around the core. */
export const RING_HP = 150;
export const MAX_RINGS = 6;
export const START_RINGS = 1;
export const RING_SPACING = 12;
export const RING_COST = 30;
export const RING_COST_BACTERIUM = 20;
export const BUY_RANGE = 340;
export const SHIELD_REGEN = 8; // per second
export const SHIELD_REGEN_DELAY = 4; // seconds without damage

export const NUTRIENT_COUNT = 70;
export const NUTRIENT_VALUE = 3;
export const NUTRIENT_R = 7;
export const PASSIVE_INCOME = 0.6; // nutrients per second

export const RESPAWN_TIME = 5;
export const KILL_REWARD = 15;
export const MATCH_TIME = 600;
export const COUNTDOWN = 3;

export const DASH_TIME = 0.18;
export const DASH_MULT = 3.2;
export const DASH_CD = 4;

export const WALL_THICK = 26;
export const TAG_MULT = 1.35;

export const TEAM_COLORS = [0x4fd6ff, 0xff7a45] as const;
export const TEAM_NAMES = ['Cyan colony', 'Amber colony'] as const;

export function coreBlockRadius(rings: number): number {
  return CORE_R + rings * RING_SPACING;
}

export function ringCost(cls: string): number {
  return cls === 'bacterium' ? RING_COST_BACTERIUM : RING_COST;
}
