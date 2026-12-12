export type CosmeticType = 'costume' | 'hair' | 'ball' | 'trail' | 'throw_fx' | 'victory' | 'card' | 'emote' | 'intro';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export const RARITY_COLOR: Record<Rarity, string> = { common: '#b8c2d6', rare: '#4fa8ff', epic: '#b45cff', legendary: '#ffb347' };
export const COSMETIC_TYPE_NAME: Record<CosmeticType, string> = {
  costume: 'Kostüm', hair: 'Saç Modeli', ball: 'Top Görünümü', trail: 'Enerji İzi', throw_fx: 'Atış Efekti', victory: 'Zafer Animasyonu', card: 'Profil Kartı', emote: 'Emote', intro: 'Giriş Animasyonu',
};

export interface CosmeticDef {
  id: string; type: CosmeticType; name: string; rarity: Rarity; price: number; character?: string; description: string;
  /** Görsel parametreler: renkler, desen, efekt stili. Rekabetçi güç üzerinde ETKİSİ YOKTUR. */
  visual: Record<string, string | number>;
  source: 'shop' | 'battlepass' | 'default' | 'event';
}

const costume = (character: string, id: string, name: string, rarity: Rarity, price: number, colors: Record<string, string>, description: string): CosmeticDef =>
  ({ id: `costume_${character}_${id}`, type: 'costume', name, rarity, price, character, description, visual: colors, source: 'shop' });

export const COSMETICS: CosmeticDef[] = [
  costume('rai', 'storm_rider', 'Fırtına Kuryesi', 'rare', 900, { primary: '#1d2a5c', secondary: '#7ff3ff', accent: '#ffffff', hair: '#e8f9ff' }, 'Gece kuryesi ceketi, buz mavisi şimşek desenleri.'),
  costume('rai', 'golden_volt', 'Altın Volt', 'legendary', 2400, { primary: '#2a1d05', secondary: '#ffcf3a', accent: '#fff6c2', emissive: '#ffd23f', hair: '#fff2a8' }, 'Şampiyonluk kupasından dökülmüş altın zırh.'),
  costume('kaen', 'blue_flame', 'Mavi Alev', 'epic', 1500, { primary: '#0f2a5c', secondary: '#1a1830', accent: '#6fd0ff', emissive: '#4fb8ff', hair: '#5fb8ff' }, 'En sıcak alev mavidir.'),
  costume('yuki', 'midnight_frost', 'Gece Ayazı', 'rare', 900, { primary: '#1b2340', secondary: '#9fe8ff', accent: '#dfe8ff', hair: '#c7d6ff' }, 'Kuzey ışıklarıyla süslenmiş gece kıyafeti.'),
  costume('kage', 'crimson_moon', 'Kızıl Ay', 'epic', 1500, { primary: '#1a0508', secondary: '#5c0f1a', accent: '#ff4d4d', emissive: '#ff2340', hair: '#3a0a12' }, 'Kızıl ay gecesinin gölgesi.'),
  costume('akari', 'sakura', 'Sakura Festivali', 'rare', 900, { primary: '#ffe6f0', secondary: '#ff8fc8', accent: '#ffffff', hair: '#ffc2dc' }, 'Bahar festivali yukatası.'),
  costume('goran', 'obsidian', 'Obsidyen Kale', 'epic', 1500, { primary: '#141418', secondary: '#3a3040', accent: '#ff6a3d', emissive: '#ff6a3d' }, 'Volkanik camdan zırh plakaları.'),
  costume('sora', 'sunset_glider', 'Gün Batımı Süzülücüsü', 'rare', 900, { primary: '#fff0e0', secondary: '#ff8a5c', accent: '#ffd25a', hair: '#ffb38a' }, 'Akşam kervanlarının renkleri.'),
  costume('ren', 'white_hour', 'Beyaz Saat', 'legendary', 2400, { primary: '#f4f6ff', secondary: '#1b2440', accent: '#ffd23f', emissive: '#ffd23f', hair: '#e6ecff' }, 'Chronos-9 bekçilerinin tören kıyafeti.'),
  costume('mika', 'retro_wave', 'Retro Dalga', 'epic', 1500, { primary: '#2a0f44', secondary: '#ffd23f', accent: '#ff4fa8', hair: '#ffd23f' }, '1980\'lerin dijital nostaljisi.'),
  costume('zen', 'night_monk', 'Gece Rahibi', 'rare', 900, { primary: '#1c1a24', secondary: '#7a5cff', accent: '#ffd23f', emissive: '#a48bff' }, 'Gece meditasyonunun sessizliği.'),
  costume('oni', 'white_demon', 'Ak İblis', 'legendary', 2400, { primary: '#f2efe8', secondary: '#2a2a2a', accent: '#36d6ff', emissive: '#36d6ff', hair: '#1a1a1a' }, 'Efsanevi ak iblisin maskesi.'),
  costume('nami', 'coral_reef', 'Mercan Resifi', 'rare', 900, { primary: '#ff8a6b', secondary: '#ffe0c2', accent: '#2fd8ff', hair: '#ff6b8a' }, 'Resiflerin canlı renkleri.'),
  { id: 'ball_classic', type: 'ball', name: 'Lig Standardı', rarity: 'common', price: 0, description: 'Resmi Overdrive maç topu.', visual: { color: '#ffffff', color2: '#ff3d6e', pattern: 'stripes' }, source: 'default' },
  { id: 'ball_neon_grid', type: 'ball', name: 'Neon Izgara', rarity: 'rare', price: 600, description: 'Parlayan ızgara desenli top.', visual: { color: '#14112a', color2: '#2ff3ff', pattern: 'grid' }, source: 'shop' },
  { id: 'ball_magma', type: 'ball', name: 'Magma Çekirdeği', rarity: 'epic', price: 1100, description: 'Çatlaklarından lav sızan top.', visual: { color: '#2a0a04', color2: '#ff6a1f', pattern: 'cracks' }, source: 'shop' },
  { id: 'ball_galaxy', type: 'ball', name: 'Galaksi', rarity: 'legendary', price: 1800, description: 'İçinde yıldızlar dönen top.', visual: { color: '#0b0620', color2: '#b45cff', pattern: 'stars' }, source: 'shop' },
  { id: 'trail_default', type: 'trail', name: 'Standart İz', rarity: 'common', price: 0, description: 'Elemente göre renklenen iz.', visual: { style: 'ribbon' }, source: 'default' },
  { id: 'trail_comet', type: 'trail', name: 'Kuyruklu Yıldız', rarity: 'rare', price: 700, description: 'Parıltılı kuyruklu yıldız izi.', visual: { style: 'sparkle', color: '#ffe66b' }, source: 'shop' },
  { id: 'trail_rainbow', type: 'trail', name: 'Prizma', rarity: 'epic', price: 1200, description: 'Gökkuşağı renklerinde iz.', visual: { style: 'rainbow' }, source: 'shop' },
  { id: 'trail_glitch', type: 'trail', name: 'Glitch', rarity: 'legendary', price: 1800, description: 'Dijital bozulma efekti.', visual: { style: 'glitch', color: '#45f0ff' }, source: 'battlepass' },
  { id: 'throwfx_default', type: 'throw_fx', name: 'Standart', rarity: 'common', price: 0, description: 'Klasik atış patlaması.', visual: { style: 'burst' }, source: 'default' },
  { id: 'throwfx_sakura', type: 'throw_fx', name: 'Sakura Fırtınası', rarity: 'epic', price: 1000, description: 'Atışta kiraz yaprakları saçılır.', visual: { style: 'petals', color: '#ff9ed8' }, source: 'shop' },
  { id: 'throwfx_hex', type: 'throw_fx', name: 'Altıgen Kalkan', rarity: 'rare', price: 650, description: 'Altıgen enerji parçacıkları.', visual: { style: 'hex', color: '#45f0ff' }, source: 'shop' },
  { id: 'victory_default', type: 'victory', name: 'İmza Zafer', rarity: 'common', price: 0, description: 'Karaktere özel zafer pozu.', visual: { anim: 'signature' }, source: 'default' },
  { id: 'victory_spotlight', type: 'victory', name: 'Spot Işığı', rarity: 'epic', price: 1100, description: 'Spot ışıkları ve konfeti ile zafer.', visual: { anim: 'signature', fx: 'spotlight' }, source: 'shop' },
  { id: 'card_default', type: 'card', name: 'Çaylak Kartı', rarity: 'common', price: 0, description: 'Lige yeni katılanların kartı.', visual: { bg: '#1a2140', accent: '#45f0ff' }, source: 'default' },
  { id: 'card_neon', type: 'card', name: 'Neon Gece', rarity: 'rare', price: 400, description: 'Neon Tokyo silüeti.', visual: { bg: '#1a0a33', accent: '#ff2fb4' }, source: 'shop' },
  { id: 'card_champion', type: 'card', name: 'Şampiyon', rarity: 'legendary', price: 0, description: 'Turnuva şampiyonlarına özel.', visual: { bg: '#2a1d05', accent: '#ffd23f' }, source: 'event' },
  { id: 'emote_wave', type: 'emote', name: 'Selam', rarity: 'common', price: 0, description: 'Dostça el sallama.', visual: { anim: 'wave' }, source: 'default' },
  { id: 'emote_taunt', type: 'emote', name: 'Meydan Okuma', rarity: 'rare', price: 500, description: '"Gel bakalım" işareti.', visual: { anim: 'taunt' }, source: 'shop' },
  { id: 'emote_gg', type: 'emote', name: 'GG', rarity: 'common', price: 200, description: 'İyi oyundu!', visual: { anim: 'gg' }, source: 'shop' },
  { id: 'intro_default', type: 'intro', name: 'Arena Girişi', rarity: 'common', price: 0, description: 'Standart arena girişi.', visual: { anim: 'land' }, source: 'default' },
  { id: 'intro_thunder', type: 'intro', name: 'Gökten İniş', rarity: 'epic', price: 1300, description: 'Enerji sütunuyla arenaya iniş.', visual: { anim: 'land', fx: 'pillar' }, source: 'shop' },
];

export const COSMETIC_MAP: Record<string, CosmeticDef> = Object.fromEntries(COSMETICS.map((c) => [c.id, c]));

export interface BattlePassTier { tier: number; free?: { kind: 'coins' | 'cosmetic'; value: string | number }; premium?: { kind: 'coins' | 'cosmetic'; value: string | number } }
export function battlePassTiers(): BattlePassTier[] {
  const tiers: BattlePassTier[] = [];
  const premiumCos = ['trail_glitch', 'ball_galaxy', 'costume_rai_golden_volt', 'victory_spotlight', 'throwfx_sakura', 'intro_thunder'];
  for (let t = 1; t <= 40; t++) {
    tiers.push({
      tier: t,
      free: t % 2 === 0 ? { kind: 'coins', value: 100 + t * 5 } : undefined,
      premium: t % 7 === 0 ? { kind: 'cosmetic', value: premiumCos[(t / 7 - 1) % premiumCos.length]! } : { kind: 'coins', value: 150 + t * 8 },
    });
  }
  return tiers;
}
