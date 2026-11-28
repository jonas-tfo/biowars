import type { ClassId } from './types';

export interface AbilityDef {
  name: string;
  desc: string;
  cooldown: number;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  role: string;
  blurb: string;
  hp: number;
  speed: number;
  radius: number;
  color: number;
  fire: AbilityDef;
  q: AbilityDef;
  e: AbilityDef;
  r: AbilityDef;
  passive: { name: string; desc: string };
}

export const CLASSES: Record<ClassId, ClassDef> = {
  bacterium: {
    id: 'bacterium',
    name: 'Bacterium',
    role: 'Builder / Tank',
    blurb: 'A sturdy rod that walls off the dish and poisons anything that comes close.',
    hp: 220,
    speed: 230,
    radius: 30,
    color: 0x7ee06a,
    fire: { name: 'Toxin Spit', desc: 'Shoots a toxin globule.', cooldown: 0.5 },
    q: { name: 'Biofilm Wall', desc: 'Grows a wall at the cursor that blocks enemies and their shots for 12s.', cooldown: 10 },
    e: { name: 'Antibiotic Cloud', desc: 'Releases a cloud that damages enemies inside for 4s. Phages take half damage.', cooldown: 12 },
    r: { name: 'Binary Fission', desc: 'Splits off a clone that fights alongside you for 10s.', cooldown: 18 },
    passive: { name: 'Matrix Builder', desc: 'Biofilm rings cost 20 instead of 30.' },
  },
  phage: {
    id: 'phage',
    name: 'Phage',
    role: 'Assassin / Base-breaker',
    blurb: 'A fragile virus that latches onto cells and turns them into more phages.',
    hp: 120,
    speed: 300,
    radius: 18,
    color: 0xc58cff,
    fire: { name: 'Tail Fiber Stab', desc: 'Melee stab. Depolymerase enzymes deal 2.5x damage to biofilm.', cooldown: 0.45 },
    q: { name: 'Inject', desc: 'Latches onto a nearby enemy and drains it for 3s. If the target dies within 5s, it bursts into mini-phages.', cooldown: 9 },
    e: { name: 'Lysis Burst', desc: 'While latched: bursts the host for big damage and splashes nearby enemies. Otherwise: a small burst around you.', cooldown: 7 },
    r: { name: 'Capsid Shell', desc: 'Invulnerable for 1.5s, but you cannot attack.', cooldown: 14 },
    passive: { name: 'Obligate Parasite', desc: 'Cannot eat nutrients. Earns nutrients from damage dealt to enemies instead.' },
  },
  immune: {
    id: 'immune',
    name: 'Macrophage',
    role: 'Bruiser / Control',
    blurb: 'An immune cell that grabs, nets and marks intruders, and fights best near home.',
    hp: 260,
    speed: 210,
    radius: 36,
    color: 0xd9f1ff,
    fire: { name: 'Lysozyme Glob', desc: 'Throws a slow, heavy enzyme glob.', cooldown: 0.7 },
    q: { name: 'Phagocytose', desc: 'Engulfs a nearby enemy and holds it for 2s while digesting it. Double damage to phages; minions die instantly.', cooldown: 12 },
    e: { name: 'NET Trap', desc: 'Casts a sticky net at the cursor that slows enemies by 60% for 4s.', cooldown: 10 },
    r: { name: 'Antibody Tag', desc: 'Fires an antibody. Tagged enemies take 35% more damage for 6s.', cooldown: 14 },
    passive: { name: 'Home Tissue', desc: 'Regenerates health near your own colony core.' },
  },
};

export const CLASS_IDS: ClassId[] = ['bacterium', 'phage', 'immune'];
