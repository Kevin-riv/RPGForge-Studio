import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCharacterRecord,
  createDefaultProject,
  createHistoryState,
  getActiveCharacter,
  matchWardrobeToRpgState,
  parseProjectJson,
  pushProjectHistory,
  redoProjectHistory,
  sanitizeProject,
  serializeProjectJson,
  undoProjectHistory,
} from '../src/services/projectStore';
import { DEFAULT_WARDROBE_CONFIG } from '../src/engine/procedural/wardrobe/clothingGenerator';
import { PROJECT_SCHEMA_VERSION } from '../src/types/project';

describe('Project Store (Update 4 v0.65)', () => {
  it('createDefaultProject seeds two contrasting characters with linked appearance and skin presets', () => {
    const project = createDefaultProject();
    assert.equal(project.schemaVersion, PROJECT_SCHEMA_VERSION);
    assert.equal(project.characters.length, 2);
    assert.notEqual(
      project.characters[0].rpgState.characterClass.id,
      project.characters[1].rpgState.characterClass.id
    );
    assert.ok(project.sharedLibrary.skinPresets.length >= 3);
    const active = getActiveCharacter(project);
    assert.equal(active.id, project.activeCharacterId);
    assert.ok(active.appearance.bodyPresetId);
    assert.ok(active.appearance.skinParams.colorHex.startsWith('#'));
  });

  it('sanitizeProject migrates legacy single-character RPGForgeState JSON and normalizes skin-studio tab', () => {
    const baseline = createDefaultProject();
    const legacyState = {
      ...baseline.characters[0].rpgState,
      characterName: 'Legacy Hero',
      activeTab: 'skin-studio',
    };
    const migrated = sanitizeProject(legacyState);
    assert.equal(migrated.schemaVersion, PROJECT_SCHEMA_VERSION);
    assert.equal(migrated.activeTab, 'foundry');
    assert.equal(getActiveCharacter(migrated).name, 'Legacy Hero');
    assert.equal(getActiveCharacter(migrated).rpgState.activeTab, 'foundry');
  });

  it('sanitizeProject normalizes skin-studio tab inside a full project payload and clamps invalid fields', () => {
    const base = createDefaultProject();
    const raw = {
      ...base,
      activeTab: 'skin-studio',
      activeCharacterId: 'missing_id',
      characters: [
        {
          ...base.characters[0],
          appearance: {
            ...base.characters[0].appearance,
            armAbductionDeg: 99,
            quadLod: 'invalid-lod',
          },
        },
      ],
    };
    const sanitized = sanitizeProject(raw);
    assert.equal(sanitized.activeTab, 'foundry');
    assert.equal(sanitized.activeCharacterId, base.characters[0].id);
    assert.equal(sanitized.characters[0].appearance.armAbductionDeg, 34);
    assert.equal(sanitized.characters[0].appearance.quadLod, 'hero-high');
  });

  it('matchWardrobeToRpgState maps Paladin/Dragonscale, Mage/Robe, and Rogue/Leather archetypes', () => {
    const paladin = createCharacterRecord('Sir Test', 'paladin');
    paladin.rpgState.equipment.chest = {
      id: 'chest_1',
      name: 'Dragonscale Plate',
      slot: 'chest',
      rarity: 'epic',
      levelReq: 5,
      value: 500,
      weight: 12,
      icon: 'shield',
      description: 'Heavy scale armor.',
      bonuses: { defense: 18 },
    };
    const paladinWardrobe = matchWardrobeToRpgState(paladin.rpgState, DEFAULT_WARDROBE_CONFIG);
    assert.equal(paladinWardrobe.top, 'plate-cuirass');

    const mage = createCharacterRecord('Lyra', 'mage');
    mage.rpgState.equipment.chest = {
      id: 'chest_2',
      name: 'Starlight Robe',
      slot: 'chest',
      rarity: 'rare',
      levelReq: 3,
      value: 250,
      weight: 2,
      icon: 'sparkles',
      description: 'Woven cloth robe.',
      bonuses: { maxMana: 40 },
    };
    const mageWardrobe = matchWardrobeToRpgState(mage.rpgState, DEFAULT_WARDROBE_CONFIG);
    assert.equal(mageWardrobe.top, 'arcane-robe');

    const rogue = createCharacterRecord('Vex', 'rogue');
    rogue.rpgState.equipment.chest = {
      id: 'chest_3',
      name: 'Shadow Leather Vest',
      slot: 'chest',
      rarity: 'uncommon',
      levelReq: 2,
      value: 120,
      weight: 4,
      icon: 'feather',
      description: 'Supple dark leather.',
      bonuses: { critChance: 4 },
    };
    const rogueWardrobe = matchWardrobeToRpgState(rogue.rpgState, DEFAULT_WARDROBE_CONFIG);
    assert.equal(rogueWardrobe.top, 'ranger-vest');
  });

  it('serializeProjectJson and parseProjectJson round-trip projects and reject malformed JSON', () => {
    const project = createDefaultProject();
    project.name = 'Portable Saga';
    const json = serializeProjectJson(project);
    const parsed = parseProjectJson(json);
    assert.equal(parsed.name, 'Portable Saga');
    assert.equal(parsed.characters.length, 2);
    assert.equal(parsed.schemaVersion, PROJECT_SCHEMA_VERSION);

    assert.throws(() => parseProjectJson('{"hello":"world"}'));
    assert.throws(() => parseProjectJson('not json'));
  });

  it('history stack enforces immutability, maxEntries truncation, undo/redo, and clears future on push', () => {
    const base = createDefaultProject();
    const v1 = { ...base, name: 'V1' };
    const v2 = { ...base, name: 'V2' };
    const v3 = { ...base, name: 'V3' };
    const v4 = { ...base, name: 'V4' };

    let history = createHistoryState(2);
    history = pushProjectHistory(history, v1);
    history = pushProjectHistory(history, v2);
    history = pushProjectHistory(history, v3);

    // maxEntries = 2 keeps only [v2, v3]
    assert.equal(history.past.length, 2);
    assert.equal(history.past[0].name, 'V2');
    assert.equal(history.past[1].name, 'V3');

    // Verify snapshot immutability against external mutation
    v3.name = 'MUTATED';
    assert.equal(history.past[1].name, 'V3');

    const undone = undoProjectHistory(history, v4);
    assert.ok(undone);
    assert.equal(undone.project.name, 'V3');
    assert.equal(undone.history.future.length, 1);
    assert.equal(undone.history.future[0].name, 'V4');

    const redone = redoProjectHistory(undone.history, undone.project);
    assert.ok(redone);
    assert.equal(redone.project.name, 'V4');
    assert.equal(redone.history.future.length, 0);

    // Pushing after undo clears future
    const branched = pushProjectHistory(undone.history, { ...base, name: 'Branch' });
    assert.equal(branched.future.length, 0);

    // Redo when empty returns null
    assert.equal(redoProjectHistory(branched, v4), null);
    // Undo when empty returns null
    assert.equal(undoProjectHistory(createHistoryState(2), v4), null);
  });
});
