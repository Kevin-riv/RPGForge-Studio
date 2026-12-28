import { CHARACTER_CLASSES } from './classes';
import { DEFAULT_ITEMS } from './defaultItems';
import { DEFAULT_SKILL_NODES } from './defaultSkills';
import { RPGForgeState } from '../types/rpg';

export interface RPGPreset {
  id: string;
  name: string;
  tagline: string;
  description: string;
  state: RPGForgeState;
}

export const RPG_PRESETS: RPGPreset[] = [
  {
    id: 'hero_dawn',
    name: 'Hero of the Dawn',
    tagline: 'Balanced Paladin / Warrior tank with radiant aura and heavy armor',
    description: 'Equipped with Dawnbreaker Greatsword, Aegis of the Lionheart, and Dragonscale Cuirass.',
    state: {
      characterName: 'Aethelgard',
      characterClass: CHARACTER_CLASSES[3], // Paladin
      attributes: {
        strength: 22,
        dexterity: 10,
        vitality: 26,
        intelligence: 10,
        wisdom: 20,
        agility: 8,
      },
      progression: {
        level: 5,
        experience: 240,
        experienceToNext: 850,
        attributePoints: 5,
        skillPoints: 3,
        curve: 'quadratic',
      },
      equipment: {
        head: DEFAULT_ITEMS.find((i) => i.id === 'head_crown') || null,
        chest: DEFAULT_ITEMS.find((i) => i.id === 'chest_dragonscale') || null,
        mainHand: DEFAULT_ITEMS.find((i) => i.id === 'wpn_dawnbreaker') || null,
        offHand: DEFAULT_ITEMS.find((i) => i.id === 'off_aegis') || null,
        gloves: DEFAULT_ITEMS.find((i) => i.id === 'gloves_colossus') || null,
        boots: DEFAULT_ITEMS.find((i) => i.id === 'boots_windstrider') || null,
        ring1: DEFAULT_ITEMS.find((i) => i.id === 'ring_burning_sun') || null,
        ring2: DEFAULT_ITEMS.find((i) => i.id === 'ring_shadow_band') || null,
        amulet: DEFAULT_ITEMS.find((i) => i.id === 'amulet_heart') || null,
      },
      inventory: [
        DEFAULT_ITEMS.find((i) => i.id === 'con_potion_hp')!,
        DEFAULT_ITEMS.find((i) => i.id === 'con_potion_mp')!,
        DEFAULT_ITEMS.find((i) => i.id === 'con_tonic_berserk')!,
        DEFAULT_ITEMS.find((i) => i.id === 'wpn_pyroclasm')!,
      ].filter(Boolean),
      gold: 1450,
      skillNodes: DEFAULT_SKILL_NODES.map((node) => {
        if (node.id === 'd_smite') return { ...node, currentRank: 3 };
        if (node.id === 'd_blessing') return { ...node, currentRank: 2 };
        if (node.id === 'd_holy_light') return { ...node, currentRank: 1 };
        if (node.id === 'm_heavy_strike') return { ...node, currentRank: 2 };
        if (node.id === 'm_iron_skin') return { ...node, currentRank: 1 };
        return node;
      }),
      activeTab: 'character',
    },
  },
  {
    id: 'pyro_sage',
    name: 'Infernal Archmage',
    tagline: 'Devastating spellcaster armed with Meteor Swarm and Pyroclysm Staff',
    description: 'High intelligence, huge mana pool, massive elemental fire bursts.',
    state: {
      characterName: 'Valeria Ignis',
      characterClass: CHARACTER_CLASSES[1], // Mage
      attributes: {
        strength: 7,
        dexterity: 10,
        vitality: 14,
        intelligence: 32,
        wisdom: 24,
        agility: 12,
      },
      progression: {
        level: 6,
        experience: 620,
        experienceToNext: 1100,
        attributePoints: 8,
        skillPoints: 4,
        curve: 'exponential',
      },
      equipment: {
        head: DEFAULT_ITEMS.find((i) => i.id === 'head_crown') || null,
        chest: DEFAULT_ITEMS.find((i) => i.id === 'chest_robe') || null,
        mainHand: DEFAULT_ITEMS.find((i) => i.id === 'wpn_pyroclasm') || null,
        offHand: DEFAULT_ITEMS.find((i) => i.id === 'off_orb') || null,
        gloves: null,
        boots: DEFAULT_ITEMS.find((i) => i.id === 'boots_windstrider') || null,
        ring1: DEFAULT_ITEMS.find((i) => i.id === 'ring_burning_sun') || null,
        ring2: null,
        amulet: null,
      },
      inventory: [
        DEFAULT_ITEMS.find((i) => i.id === 'con_potion_mp')!,
        DEFAULT_ITEMS.find((i) => i.id === 'con_potion_hp')!,
      ].filter(Boolean),
      gold: 980,
      skillNodes: DEFAULT_SKILL_NODES.map((node) => {
        if (node.id === 's_firebolt') return { ...node, currentRank: 4 };
        if (node.id === 's_frost_shield') return { ...node, currentRank: 2 };
        if (node.id === 's_chain_lightning') return { ...node, currentRank: 2 };
        if (node.id === 's_arcane_mastery') return { ...node, currentRank: 2 };
        if (node.id === 's_meteor_storm') return { ...node, currentRank: 1 };
        return node;
      }),
      activeTab: 'skills',
    },
  },
  {
    id: 'starter_recruit',
    name: 'Novice Adventurer',
    tagline: 'Level 1 blank slate ready for custom progression and testing',
    description: 'Fresh character with unallocated points and basic equipment.',
    state: {
      characterName: 'Kaelen',
      characterClass: CHARACTER_CLASSES[0], // Warrior
      attributes: {
        strength: 18,
        dexterity: 10,
        vitality: 16,
        intelligence: 6,
        wisdom: 8,
        agility: 9,
      },
      progression: {
        level: 1,
        experience: 0,
        experienceToNext: 150,
        attributePoints: 10,
        skillPoints: 3,
        curve: 'quadratic',
      },
      equipment: {
        head: null,
        chest: null,
        mainHand: DEFAULT_ITEMS.find((i) => i.id === 'wpn_iron_sword') || null,
        offHand: null,
        gloves: null,
        boots: null,
        ring1: null,
        ring2: null,
        amulet: null,
      },
      inventory: [
        DEFAULT_ITEMS.find((i) => i.id === 'con_potion_hp')!,
        DEFAULT_ITEMS.find((i) => i.id === 'head_iron_helm')!,
      ].filter(Boolean),
      gold: 150,
      skillNodes: DEFAULT_SKILL_NODES,
      activeTab: 'character',
    },
  },
];
