import { useState, type CSSProperties } from 'react';
import { CHARACTERS, COSMETICS, COSMETIC_TYPE_NAME, RARITY_COLOR, getCharacter, type CosmeticDef, type LoadoutCosmetics } from '@yt/shared';
import { useApp, toast, errText, refreshUser } from '../store';
import { api } from '../services';
import { Button, Panel, Portrait, ScreenHeader, Tabs, useLoad, RarityTag } from '../components';
import { CharacterInfo } from '../CharacterSelect';
import { ShowcaseCanvas } from '../ShowcaseCanvas';

type Inv = { items: (CosmeticDef & { source: string; acquiredAt: string })[]; loadouts: Record<string, LoadoutCosmetics> };
const SLOT_FIELD: Record<string, keyof LoadoutCosmetics> = { costume: 'costume', hair: 'hair', ball: 'ballSkin', trail: 'trail', throw_fx: 'throwFx', victory: 'victory', card: 'card', emote: 'emote', intro: 'intro' };

export function swatch(c: CosmeticDef): string[] {
  const v = c.visual;
  return ['primary', 'secondary', 'accent', 'emissive', 'hair', 'color', 'color2', 'bg'].map((k) => v[k]).filter((x): x is string => typeof x === 'string' && x.startsWith('#')).slice(0, 4);
}

export function CollectionScreen({ initial }: { initial?: string }) {
  const user = useApp((s) => s.user);
  const [id, setId] = useState(initial ?? user?.favoriteChar ?? 'rai');
  const [tab, setTab] = useState<'about' | 'abilities' | 'loadout'>('about');
  const def = getCharacter(id);
  const registered = !!user && !user.guest;
  const inv = useLoad(() => (user ? api.get<Inv>('/inventory') : Promise.resolve(null)), [user?.id]);
  const loadout = inv.data?.loadouts[id] ?? {};

  const equip = async (field: keyof LoadoutCosmetics, value: string | null) => {
    try {
      const next = await api.put<LoadoutCosmetics>(`/loadout/${id}`, { [field]: value });
      inv.reload();
      toast(value ? 'Donatıldı' : 'Varsayılana döndü', 'ok');
      void next;
    } catch (e) { toast(errText(e), 'error'); }
  };
  const setFavorite = async () => {
    try { await api.put('/me/profile', { favoriteChar: id }); await refreshUser(); toast(`${def.name} favori karakterin oldu`, 'ok'); } catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <div className="screen">
      <ScreenHeader title="Karakterler" sub="12 savaşçı · her biri 1 pasif, 3 aktif yetenek ve 1 ulti" right={user && <Button icon="star" disabled={user.favoriteChar === id} onClick={() => void setFavorite()}>{user.favoriteChar === id ? 'Favori' : 'Favori yap'}</Button>} />
      <div className="coll">
        <div className="coll-list">
          {CHARACTERS.map((c) => (
            <button key={c.id} className={c.id === id ? 'on' : ''} title={`${c.name} · ${c.title}`} onClick={() => setId(c.id)}><Portrait id={c.id} /></button>
          ))}
        </div>
        <div className="col" style={{ minWidth: 0 }}>
          <div className="coll-detail">
            <div className="panel" style={{ position: 'relative', minHeight: 460, padding: 0, overflow: 'hidden', '--c1': def.palette.emissive } as CSSProperties}>
              <ShowcaseCanvas chars={[id]} pose="idle" focus="full" yaw={0.35} />
              <div style={{ position: 'absolute', left: 14, bottom: 12, pointerEvents: 'none' }}>
                <h2 style={{ fontSize: 38, fontStyle: 'italic', textShadow: `0 0 24px ${def.palette.emissive}` }}>{def.name}</h2>
                <div style={{ color: def.palette.emissive, fontFamily: 'var(--display)' }}>{def.title}</div>
              </div>
            </div>
            <div className="col" style={{ minWidth: 0 }}>
              <Tabs tabs={[{ id: 'about', label: 'Hikâye' }, { id: 'abilities', label: 'Yetenekler' }, { id: 'loadout', label: 'Görünüm' }]} value={tab} onChange={setTab} />
              {tab === 'about' && (
                <Panel>
                  <div className="grid2" style={{ gap: 8, marginBottom: 12 }}>
                    <div><span className="dim small">Yaş</span><div><b>{def.age}</b></div></div>
                    <div><span className="dim small">Köken</span><div><b>{def.origin}</b></div></div>
                    <div style={{ gridColumn: '1 / -1' }}><span className="dim small">Kişilik</span><div>{def.personality}</div></div>
                  </div>
                  <p className="lore">{def.lore}</p>
                  <p style={{ color: def.palette.emissive, fontStyle: 'italic', margin: 0 }}>“{def.quote}”</p>
                </Panel>
              )}
              {tab === 'abilities' && <Panel><CharacterInfo id={id} /></Panel>}
              {tab === 'loadout' && (
                <Panel>
                  {!user ? <p className="dim">Görünümleri donatmak için giriş yapmalısın.</p> : (
                    <div className="col" style={{ gap: 16 }}>
                      {(['costume', 'ball', 'trail', 'throw_fx', 'victory', 'intro', 'emote', 'card'] as const).map((type) => {
                        const field = SLOT_FIELD[type]!;
                        const owned = (inv.data?.items ?? []).filter((c) => c.type === type && (!c.character || c.character === id));
                        const defaults = COSMETICS.filter((c) => c.type === type && c.source === 'default');
                        const all = [...defaults, ...owned.filter((o) => !defaults.some((d) => d.id === o.id))];
                        const cur = loadout[field];
                        return (
                          <div key={type}>
                            <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontFamily: 'var(--display)' }}>{COSMETIC_TYPE_NAME[type]}</b>{cur && <Button variant="plain" onClick={() => void equip(field, null)}>Varsayılan</Button>}</div>
                            <div className="items" style={{ marginTop: 6 }}>
                              {type === 'costume' && <CosItem name="Orijinal" desc="Karakterin imza kıyafeti." colors={[def.palette.primary, def.palette.secondary, def.palette.accent, def.palette.hair]} rarity="common" equipped={!cur} onEquip={() => void equip(field, null)} />}
                              {all.map((c) => <CosItem key={c.id} name={c.name} desc={c.description} colors={swatch(c)} rarity={c.rarity} equipped={cur === c.id || (!cur && c.source === 'default')} onEquip={c.source === 'default' ? () => void equip(field, null) : () => void equip(field, c.id)} />)}
                            </div>
                            {!all.length && type !== 'costume' && <p className="small dim">Bu türde ürünün yok.</p>}
                          </div>
                        );
                      })}
                      {!registered && <p className="small dim">Misafir hesaplar mağazadan ürün alamaz; sezon bileti ödülleri alınabilir.</p>}
                    </div>
                  )}
                </Panel>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CosItem({ name, desc, colors, rarity, equipped, onEquip }: { name: string; desc: string; colors: string[]; rarity: CosmeticDef['rarity']; equipped: boolean; onEquip: () => void }) {
  return (
    <div className={`item${equipped ? ' equipped' : ''}`} style={{ '--rc': RARITY_COLOR[rarity] } as CSSProperties}>
      <div className="swatch">{(colors.length ? colors : ['#2a2f5a', '#1a1d3c']).map((c, i) => <i key={i} style={{ background: c }} />)}</div>
      <h4>{name}</h4>
      <p>{desc}</p>
      <div className="foot"><RarityTag rarity={rarity} />{equipped ? <span className="small" style={{ color: 'var(--accent)' }}>Donatıldı</span> : <Button onClick={onEquip}>Donat</Button>}</div>
    </div>
  );
}
