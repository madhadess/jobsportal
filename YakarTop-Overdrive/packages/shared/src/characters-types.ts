import type { AbilityDef, PassiveDef } from './abilities';
import type { Element, VoiceLine } from './types';

export type ThrowStyle = 'overhand_whip' | 'sidearm_spin' | 'jump_spike' | 'underhand_flick' | 'spin_360' | 'two_hand_heave' | 'iai_draw' | 'palm_strike' | 'tech_snap' | 'shotput' | 'dance_twirl' | 'wave_whip';
export type CatchStyle = 'two_hand_chest' | 'one_hand_snatch' | 'spin_catch' | 'palm_absorb' | 'hug_heavy' | 'backhand_flip' | 'kneel_scoop' | 'blade_parry';
export type VictoryStyle = 'fist_lightning' | 'flame_roar' | 'curtsy_snow' | 'vanish_pose' | 'prayer_glow' | 'ground_pound' | 'wind_spin' | 'sheath_bow' | 'peace_hologram' | 'meditate_float' | 'horn_flex' | 'wave_dance';
export type IdleStyle = 'bouncy_boxer' | 'proud_stance' | 'elegant_still' | 'crouched_ninja' | 'gentle_sway' | 'heavy_breath' | 'floaty' | 'iai_ready' | 'fidget_tech' | 'zen_balance' | 'feral_hunch' | 'flowing_wave';
export type RunStyle = 'sprinter' | 'brawler' | 'elegant' | 'ninja' | 'bouncy' | 'heavy' | 'glide' | 'samurai' | 'skippy' | 'calm' | 'feral' | 'fluid';

export type HairStyle = 'spiky_short' | 'wild_flame' | 'hime_long' | 'shadow_bangs' | 'high_ponytail' | 'cropped_band' | 'windswept_bob' | 'topknot' | 'twin_buns' | 'side_braid' | 'feral_mane' | 'wavy_long';
export type TopStyle = 'jacket_open' | 'kimono_top' | 'bodysuit' | 'coat_long' | 'armor_heavy' | 'crop_jacket' | 'hoodie' | 'vest_wraps';
export type BottomStyle = 'pants' | 'shorts' | 'skirt_pleated' | 'hakama' | 'tights' | 'cargo';
export type ShoeStyle = 'sneakers' | 'boots' | 'armored' | 'tabi' | 'heels_boots';
export type Accessory = 'scarf' | 'headphones' | 'visor' | 'horns' | 'shoulder_pad' | 'gauntlets' | 'belt' | 'cape' | 'mask_lower' | 'hair_ribbon' | 'halo' | 'clock_emblem' | 'coat_tails' | 'wrist_wraps' | 'goggles' | 'ear_fins' | 'crown_tiara' | 'shell_charm' | 'arm_blades' | 'chest_core';

export interface ModelSpec {
  height: number;          // metre
  build: 'slim' | 'athletic' | 'heavy' | 'petite' | 'lean';
  shoulder: number;        // 0..1 genişlik ölçeği
  hip: number;
  limb: number;            // kol/bacak kalınlığı ölçeği
  headScale: number;
  hair: { style: HairStyle; volume: number; length: number };
  top: TopStyle;
  bottom: BottomStyle;
  shoes: ShoeStyle;
  accessories: Accessory[];
  face: { eye: 'sharp' | 'round' | 'narrow' | 'droopy' | 'fierce' | 'calm'; brow: 'angry' | 'soft' | 'flat' | 'raised'; mouth: 'grin' | 'smile' | 'neutral' | 'smirk' | 'fang'; mark?: 'scar' | 'tattoo_lines' | 'star' | 'tear_mark' | 'none'; lashes: boolean };
}

export interface CharacterPalette {
  primary: string; secondary: string; accent: string; emissive: string;
  hair: string; hairShade: string; skin: string; eye: string; eye2: string; outline: string;
}

export interface CharacterStats {
  speedMul: number; throwPowerMul: number; chargeRateMul: number; catchRadiusMul: number; energyRegenMul: number; dashMul: number;
}

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  role: string;
  element: Element;
  difficulty: 1 | 2 | 3;
  age: number;
  origin: string;
  personality: string;
  lore: string;
  quote: string;
  stats: CharacterStats;
  palette: CharacterPalette;
  model: ModelSpec;
  anim: { throw: ThrowStyle; catch: CatchStyle; victory: VictoryStyle; idle: IdleStyle; run: RunStyle; handed: 'R' | 'L'; energy: number };
  voice: { pitch: number; rate: number; timbre: 'bright' | 'deep' | 'soft' | 'husky' | 'cool' | 'rough'; gender: 'f' | 'm'; lines: Record<VoiceLine, string[]> };
  passive: PassiveDef;
  abilities: [AbilityDef, AbilityDef, AbilityDef, AbilityDef];
}
