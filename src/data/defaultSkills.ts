import { SkillNode } from '../types/rpg';

export const DEFAULT_SKILL_NODES: SkillNode[] = [
  // ==================== MARTIAL BRANCH ====================
  {
    id: 'm_heavy_strike',
    name: 'Heavy Strike',
    description: 'A crushing overhead blow that deals 140% physical damage with a chance to stagger foes.',
    icon: 'Swords',
    branch: 'martial',
    tier: 1,
    type: 'active',
    maxRank: 5,
    currentRank: 1,
    position: { x: 120, y: 100 },
    prerequisites: [],
    requiredBranchPoints: 0,
    manaCost: 15,
    cooldown: 0,
    effects: {
      damageMultiplier: 1.4,
      damageType: 'physical',
      statusEffect: 'stunned',
      statusChance: 0.15,
      statusDuration: 1,
    },
    gdscriptSnippet: `@export var skill_name: String = "Heavy Strike"
func execute(caster, target):
    var dmg = caster.stats.physical_attack * (1.2 + rank * 0.2)
    target.take_damage(dmg, "physical")
    if randf() < (0.10 + rank * 0.05):
        target.apply_status("stunned", 1)`,
  },
  {
    id: 'm_iron_skin',
    name: 'Iron Skin',
    description: 'Hardens muscles to withstand punishing blows. Grants +6 Physical Defense per rank.',
    icon: 'ShieldAlert',
    branch: 'martial',
    tier: 2,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 70, y: 230 },
    prerequisites: ['m_heavy_strike'],
    requiredBranchPoints: 1,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        physicalDefense: 8,
        vitality: 2,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.physical_defense += rank * 8
    character.stats.vitality += rank * 2`,
  },
  {
    id: 'm_cleave',
    name: 'Whirlwind Cleave',
    description: 'Swings your weapon in a full 360-degree arc, dealing 180% physical damage.',
    icon: 'RefreshCw',
    branch: 'martial',
    tier: 2,
    type: 'active',
    maxRank: 3,
    currentRank: 0,
    position: { x: 170, y: 230 },
    prerequisites: ['m_heavy_strike'],
    requiredBranchPoints: 1,
    manaCost: 28,
    cooldown: 2,
    effects: {
      damageMultiplier: 1.8,
      damageType: 'physical',
      statusEffect: 'bleeding',
      statusChance: 0.35,
      statusDuration: 3,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.physical_attack * (1.5 + rank * 0.3)
    target.take_damage(dmg, "physical")
    target.apply_bleed(dmg * 0.15, 3)`,
  },
  {
    id: 'm_berserker',
    name: 'Berserker Bloodlust',
    description: 'Channels primal fury, permanently increasing Critical Multiplier and Strength.',
    icon: 'Zap',
    branch: 'martial',
    tier: 3,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 120, y: 360 },
    prerequisites: ['m_iron_skin', 'm_cleave'],
    requiredBranchPoints: 4,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        strength: 5,
        critMultiplier: 0.15,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.strength += rank * 5
    character.stats.crit_multiplier += rank * 0.15`,
  },
  {
    id: 'm_colossus',
    name: "Titan's Cataclysm",
    description: 'Leaps high into the sky and crashes earthward with colossal force. Deals 350% physical devastation.',
    icon: 'Flame',
    branch: 'martial',
    tier: 4,
    type: 'active',
    maxRank: 1,
    currentRank: 0,
    position: { x: 120, y: 490 },
    prerequisites: ['m_berserker'],
    requiredBranchPoints: 7,
    manaCost: 50,
    cooldown: 4,
    effects: {
      damageMultiplier: 3.5,
      damageType: 'physical',
      statusEffect: 'stunned',
      statusChance: 0.7,
      statusDuration: 2,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.physical_attack * 3.5
    target.take_damage(dmg, "physical")
    target.apply_status("stunned", 2)
    CameraShaker.shake(0.5, 30.0)`,
  },

  // ==================== SORCERY BRANCH ====================
  {
    id: 's_firebolt',
    name: 'Pyroclastic Bolt',
    description: 'Launches a searing projectile of compressed fire dealing 150% flame damage and igniting the target.',
    icon: 'Sparkles',
    branch: 'sorcery',
    tier: 1,
    type: 'active',
    maxRank: 5,
    currentRank: 1,
    position: { x: 360, y: 100 },
    prerequisites: [],
    requiredBranchPoints: 0,
    manaCost: 20,
    cooldown: 0,
    effects: {
      damageMultiplier: 1.5,
      damageType: 'fire',
      statusEffect: 'burning',
      statusChance: 0.5,
      statusDuration: 3,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.magic_power * (1.3 + rank * 0.2)
    target.take_damage(dmg, "fire")
    target.apply_burn(dmg * 0.2, 3)`,
  },
  {
    id: 's_frost_shield',
    name: 'Glacial Barrier',
    description: 'Surrounds the caster with crystalline ice, adding +10 Magic Defense and +35 Max MP.',
    icon: 'ShieldCheck',
    branch: 'sorcery',
    tier: 2,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 310, y: 230 },
    prerequisites: ['s_firebolt'],
    requiredBranchPoints: 1,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        magicDefense: 10,
        maxMp: 35,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.magic_defense += rank * 10
    character.stats.max_mana += rank * 35`,
  },
  {
    id: 's_chain_lightning',
    name: 'Arc Lightning',
    description: 'Discharges crackling volt chains dealing 190% lightning damage with a high chance of critical shock.',
    icon: 'Zap',
    branch: 'sorcery',
    tier: 2,
    type: 'active',
    maxRank: 3,
    currentRank: 0,
    position: { x: 410, y: 230 },
    prerequisites: ['s_firebolt'],
    requiredBranchPoints: 1,
    manaCost: 35,
    cooldown: 2,
    effects: {
      damageMultiplier: 1.9,
      damageType: 'lightning',
      statusEffect: 'stunned',
      statusChance: 0.25,
      statusDuration: 1,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.magic_power * (1.6 + rank * 0.3)
    target.take_damage(dmg, "lightning")`,
  },
  {
    id: 's_arcane_mastery',
    name: 'Arcane Overchannel',
    description: 'Passive mastery amplifying spell throughput. Grants +6 Intelligence and +5% Cooldown Reduction.',
    icon: 'BookOpen',
    branch: 'sorcery',
    tier: 3,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 360, y: 360 },
    prerequisites: ['s_frost_shield', 's_chain_lightning'],
    requiredBranchPoints: 4,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        intelligence: 6,
        cooldownReduction: 5,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.intelligence += rank * 6
    character.stats.cooldown_reduction += rank * 5.0`,
  },
  {
    id: 's_meteor_storm',
    name: 'Apocalyptic Meteor',
    description: 'Summons an astral meteor from the void, crashing onto target dealing 420% catastrophic spell damage.',
    icon: 'Sun',
    branch: 'sorcery',
    tier: 4,
    type: 'active',
    maxRank: 1,
    currentRank: 0,
    position: { x: 360, y: 490 },
    prerequisites: ['s_arcane_mastery'],
    requiredBranchPoints: 7,
    manaCost: 75,
    cooldown: 5,
    effects: {
      damageMultiplier: 4.2,
      damageType: 'fire',
      statusEffect: 'burning',
      statusChance: 1.0,
      statusDuration: 4,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.magic_power * 4.2
    target.take_damage(dmg, "fire")
    target.apply_burn(dmg * 0.3, 4)`,
  },

  // ==================== ROGUE BRANCH ====================
  {
    id: 'r_quick_slash',
    name: 'Viper Strike',
    description: 'A swift surgical dagger thrust targeting vitals for 130% physical damage with heightened critical chance.',
    icon: 'Crosshair',
    branch: 'rogue',
    tier: 1,
    type: 'active',
    maxRank: 5,
    currentRank: 1,
    position: { x: 600, y: 100 },
    prerequisites: [],
    requiredBranchPoints: 0,
    manaCost: 14,
    cooldown: 0,
    effects: {
      damageMultiplier: 1.3,
      damageType: 'physical',
      statusEffect: 'bleeding',
      statusChance: 0.4,
      statusDuration: 2,
    },
    gdscriptSnippet: `func execute(caster, target):
    var crit_boost = 0.20
    var dmg = caster.stats.physical_attack * (1.1 + rank * 0.2)
    target.take_damage(dmg, "physical", crit_boost)`,
  },
  {
    id: 'r_evasion',
    name: 'Shadow Reflexes',
    description: 'Hones instinctual perception, granting +4% Dodge Chance and +3 Agility per rank.',
    icon: 'Wind',
    branch: 'rogue',
    tier: 2,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 550, y: 230 },
    prerequisites: ['r_quick_slash'],
    requiredBranchPoints: 1,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        dodgeChance: 4,
        agility: 3,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.dodge_chance += rank * 4.0
    character.stats.agility += rank * 3`,
  },
  {
    id: 'r_venom_coat',
    name: 'Toxic Envenom',
    description: 'Coats blades in virulent scorpion venom dealing 160% poison damage and inflicting deadly poisoning.',
    icon: 'Biohazard',
    branch: 'rogue',
    tier: 2,
    type: 'active',
    maxRank: 3,
    currentRank: 0,
    position: { x: 650, y: 230 },
    prerequisites: ['r_quick_slash'],
    requiredBranchPoints: 1,
    manaCost: 22,
    cooldown: 2,
    effects: {
      damageMultiplier: 1.6,
      damageType: 'void',
      statusEffect: 'poisoned',
      statusChance: 0.8,
      statusDuration: 3,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.physical_attack * (1.3 + rank * 0.3)
    target.take_damage(dmg, "void")
    target.apply_poison(dmg * 0.25, 3)`,
  },
  {
    id: 'r_assassins_mark',
    name: "Assassin's Focus",
    description: 'Increases base Critical Strike Chance by +5% and increases Initiative by +12.',
    icon: 'Eye',
    branch: 'rogue',
    tier: 3,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 600, y: 360 },
    prerequisites: ['r_evasion', 'r_venom_coat'],
    requiredBranchPoints: 4,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        critChance: 5,
        initiative: 12,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.crit_chance += rank * 5.0
    character.stats.initiative += rank * 12`,
  },
  {
    id: 'r_shadow_dance',
    name: 'Phantom Execution',
    description: 'Vanishes into thin mist and strikes five vital nerve points simultaneously. Deals 380% armor-ignoring damage.',
    icon: 'Ghost',
    branch: 'rogue',
    tier: 4,
    type: 'active',
    maxRank: 1,
    currentRank: 0,
    position: { x: 600, y: 490 },
    prerequisites: ['r_assassins_mark'],
    requiredBranchPoints: 7,
    manaCost: 45,
    cooldown: 4,
    effects: {
      damageMultiplier: 3.8,
      damageType: 'physical',
      statusEffect: 'bleeding',
      statusChance: 1.0,
      statusDuration: 4,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.physical_attack * 3.8
    target.take_true_damage(dmg)
    target.apply_bleed(dmg * 0.3, 4)`,
  },

  // ==================== DIVINE BRANCH ====================
  {
    id: 'd_smite',
    name: 'Radiant Smite',
    description: 'Infuses weapon with solar light dealing 145% holy damage and shielding caster for 15% of damage dealt.',
    icon: 'SunMedium',
    branch: 'divine',
    tier: 1,
    type: 'active',
    maxRank: 5,
    currentRank: 1,
    position: { x: 840, y: 100 },
    prerequisites: [],
    requiredBranchPoints: 0,
    manaCost: 18,
    cooldown: 0,
    effects: {
      damageMultiplier: 1.45,
      damageType: 'holy',
      statusEffect: 'shielded',
      statusChance: 0.5,
      statusDuration: 2,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.magic_power * (1.2 + rank * 0.25)
    target.take_damage(dmg, "holy")
    caster.apply_shield(dmg * 0.25, 2)`,
  },
  {
    id: 'd_blessing',
    name: 'Sanctified Vigor',
    description: 'Divine grace fortifies the soul. Increases Vitality by +4 and Health Regen by +2.5 HP/turn.',
    icon: 'Heart',
    branch: 'divine',
    tier: 2,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 790, y: 230 },
    prerequisites: ['d_smite'],
    requiredBranchPoints: 1,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        vitality: 4,
        healthRegen: 2.5,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.vitality += rank * 4
    character.stats.health_regen += rank * 2.5`,
  },
  {
    id: 'd_holy_light',
    name: 'Healing Benediction',
    description: 'Channels celestial grace to restore 220% of magic power as instant HP and purges negative debuffs.',
    icon: 'Sparkle',
    branch: 'divine',
    tier: 2,
    type: 'active',
    maxRank: 3,
    currentRank: 0,
    position: { x: 890, y: 230 },
    prerequisites: ['d_smite'],
    requiredBranchPoints: 1,
    manaCost: 32,
    cooldown: 3,
    effects: {
      healMultiplier: 2.2,
      statusEffect: 'shielded',
      statusChance: 0.6,
      statusDuration: 2,
    },
    gdscriptSnippet: `func execute(caster, target):
    var heal = caster.stats.magic_power * (1.8 + rank * 0.4)
    caster.restore_health(heal)
    caster.cleanse_debuffs()`,
  },
  {
    id: 'd_retribution',
    name: 'Righteous Retribution',
    description: 'Retaliates against attackers. Grants +8 Wisdom and +15 Physical Defense.',
    icon: 'Shield',
    branch: 'divine',
    tier: 3,
    type: 'passive',
    maxRank: 3,
    currentRank: 0,
    position: { x: 840, y: 360 },
    prerequisites: ['d_blessing', 'd_holy_light'],
    requiredBranchPoints: 4,
    manaCost: 0,
    cooldown: 0,
    effects: {
      statModifiers: {
        wisdom: 8,
        physicalDefense: 15,
      },
    },
    gdscriptSnippet: `func apply_passive(character):
    character.stats.wisdom += rank * 8
    character.stats.physical_defense += rank * 15`,
  },
  {
    id: 'd_avatar',
    name: 'Divine Ascension',
    description: 'Invokes an avatar of pure radiance. Emits blinding wrath dealing 320% holy burst damage and granting immortality aura.',
    icon: 'Crown',
    branch: 'divine',
    tier: 4,
    type: 'active',
    maxRank: 1,
    currentRank: 0,
    position: { x: 840, y: 490 },
    prerequisites: ['d_retribution'],
    requiredBranchPoints: 7,
    manaCost: 65,
    cooldown: 5,
    effects: {
      damageMultiplier: 3.2,
      damageType: 'holy',
      healMultiplier: 1.5,
      statusEffect: 'empowered',
      statusChance: 1.0,
      statusDuration: 3,
    },
    gdscriptSnippet: `func execute(caster, target):
    var dmg = caster.stats.magic_power * 3.2
    target.take_damage(dmg, "holy")
    caster.restore_health(caster.stats.magic_power * 1.5)
    caster.apply_status("empowered", 3)`,
  },
];
