import { useState, type CSSProperties } from 'react';
import { COSMETIC_TYPE_NAME, RARITY_COLOR, getCharacter, type CosmeticDef, type CosmeticType } from '@yt/shared';
import { useApp, toast, errText, refreshUser } from '../store';
import { api, uiSound } from '../services';
import { Button, ScreenHeader, Tabs, useLoad, LoadState, RarityTag, Coins, Modal, Empty } from '../components';
import { swatch } from './Collection';

type ShopItem = CosmeticDef & { owned: boolean; featured: boolean; effectivePrice: number };

export function ShopScreen() {
  const user = useApp((s) => s.user);
  const shop = useLoad(() => api.get<{ items: ShopItem[]; battlePassCost: number }>('/shop'), [user?.id]);
  const [tab, setTab] = useState<'featured' | CosmeticType>('featured');
  const [confirm, setConfirm] = useState<ShopItem | null>(null);
  const [busy, setBusy] = useState(false);
  const items = shop.data?.items ?? [];
  const list = tab === 'featured' ? items.filter((i) => i.featured || i.rarity === 'legendary') : items.filter((i) => i.type === tab);
  const types = [...new Set(items.map((i) => i.type))];

  const buy = async (it: ShopItem) => {
    setBusy(true);
    try {
      await api.post('/shop/buy', { cosmeticId: it.id });
      uiSound('ui_purchase');
      toast(`${it.name} satın alındı`, 'ok');
      await refreshUser();
      shop.reload();
      setConfirm(null);
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="screen">
      <ScreenHeader title="Mağaza" sub="Yalnızca kozmetik — hiçbir ürün oyun içi güç sağlamaz" right={user && !user.guest ? <Coins value={user.coins} size={20} /> : undefined} />
      {user?.guest && <div className="motd" style={{ marginBottom: 14 }}>Misafir hesaplar mağazadan alışveriş yapamaz. Ana sayfadan hesabını kalıcı hale getirebilirsin.</div>}
      <Tabs tabs={[{ id: 'featured', label: 'Öne çıkanlar', icon: 'star' }, ...types.map((t) => ({ id: t, label: COSMETIC_TYPE_NAME[t] }))]} value={tab} onChange={setTab} />
      <LoadState loading={shop.loading} error={shop.error} onRetry={shop.reload}>
        {list.length ? (
          <div className="items">
            {list.map((it) => (
              <div key={it.id} className={`item${it.owned ? ' owned' : ''}${it.featured ? ' featured' : ''}`} style={{ '--rc': RARITY_COLOR[it.rarity] } as CSSProperties}>
                <div className="swatch">{swatch(it).map((c, i) => <i key={i} style={{ background: c }} />)}</div>
                <h4>{it.name}</h4>
                <span className="small dim">{COSMETIC_TYPE_NAME[it.type]}{it.character ? ` · ${getCharacter(it.character).name}` : ''}</span>
                <p>{it.description}</p>
                <div className="foot">
                  <RarityTag rarity={it.rarity} />
                  {it.owned ? <span className="small win">Sahipsin</span> : <Button variant="gold" disabled={!user || user.guest || (user.coins < it.effectivePrice)} onClick={() => setConfirm(it)}><Coins value={it.effectivePrice} size={14} /></Button>}
                </div>
              </div>
            ))}
          </div>
        ) : <Empty>Bu kategoride ürün yok.</Empty>}
      </LoadState>
      <p className="small dim" style={{ marginTop: 18 }}>Overdrive Coin yalnızca maç oynayarak, seviye atlayarak ve sezon bileti ödülleriyle kazanılır. Gerçek para ile satış bu sürümde yoktur.</p>
      {confirm && (
        <Modal title="Satın alma onayı" onClose={() => setConfirm(null)} actions={<><Button onClick={() => setConfirm(null)}>Vazgeç</Button><Button variant="gold" disabled={busy} onClick={() => void buy(confirm)}>Satın al</Button></>}>
          <p><b>{confirm.name}</b> ({COSMETIC_TYPE_NAME[confirm.type]}) için <Coins value={confirm.effectivePrice} /> harcanacak.</p>
          <p className="small dim">Kalan bakiye: {((user?.coins ?? 0) - confirm.effectivePrice).toLocaleString('tr-TR')}</p>
        </Modal>
      )}
    </div>
  );
}
