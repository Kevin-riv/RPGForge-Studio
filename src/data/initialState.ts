import { RPG_PRESETS } from './presets';
import { RPGForgeState } from '../types/rpg';

export const INITIAL_STATE: RPGForgeState = JSON.parse(JSON.stringify(RPG_PRESETS[0].state));
