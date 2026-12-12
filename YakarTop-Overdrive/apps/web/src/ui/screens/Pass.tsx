import { useState } from 'react';
import { COSMETIC_MAP, COSMETIC_TYPE_NAME, type BattlePassTier } from '@yt/shared';
import { useApp, toast, errText, refreshUser } from '../store';
import { api, uiSound } from '../services';
import { Button, ScreenHeader, useLoad, LoadState, Bar, Coins, Modal, useNow } from '../components';
import { Icon } from '../icons';

interface PassState { season: { id: number; name: string; endsAt: string }; xp: number; tier: number; xpPerTier: number; premium: boolean; claimed: string[]; tiers: BattlePassTier[] }

export function PassScreen() {
  const user = useApp((s) => s.user);
  const pass = useLoad(() => api.get<PassState>('/battlepass'), [user?.id]);
  const shop = useLoad(() => api.get<{ battlePassCost: number }>('/shop'), []);
  const [buyOpen, setBuyOpen] = useState(false);
  const now = useNow(60000);
  const p = pass.data;

  const claim = async (tier: number, track: 'free' | 'premium') => {
    try { await api.post('/battlepass/claim', { tier, track }); uiSound('ui_reward'); toast(`Kademe ${tier} ödülü alındı`, 'ok'); pass.reload(); void refreshUser(); } catch (e) { toast(errText(e), 'error'); }
  };
  const buyPremium = async () => {
    try { await api.post('/battlepass/premium'); uiSound('ui_purchase'); toast('Premium bilet açıldı', 'ok'); setBuyOpen(false); pass.reload(); void refreshUser(); } catch (e) { toast(errText(e), 'error'); }
  };
  const daysLeft = p?.season.endsAt ? Math.max(0, Math.ceil((new Date(p.season.endsAt).getTime() - now) / 86400000)) : null;

  const rewardView = (r: BattlePassTier['free'], tier: number, track: 'free' | 'premium') => {
    if (!r || !p) return <div className={`reward${track === 'premium' ? ' premium' : ''}`} style={{ opacity: 0.25 }}>—</div>;
    const key = `${tier}:${track}`;
    const claimed = p.claimed.includes(key);
    const reached = p.tier >= tier;
    const can = reached && !claimed && (track === 'free' || p.premium);
    const cos = r.kind === 'cosmetic' ? COSMETIC_MAP[String(r.value)] : null;
    return (
      <div className={`reward${track === 'premium' ? ' premium' : ''}${can ? ' claimable' : ''}${claimed ? ' claimed' : ''}${!reached || (track === 'premium' && !p.premium) ? ' locked' : ''}`} onClick={() => can && void claim(tier, track)} title={can ? 'Ödülü al' : ''}>
        {r.kind === 'coins' ? <><Icon name="coin" size={26} color="#ffd23f" /><b>{r.value}</b></> : <><Icon name="star" size={24} color="#b45cff" /><b>{cos?.name ?? String(r.value)}</b><span className="dim">{cos ? COSMETIC_TYPE_NAME[cos.type] : ''}</span></>}
        {claimed && <span className="win small">Alındı</span>}
        {can && <span className="small" style={{ color: 'var(--ok)' }}>Al</span>}
      </div>
    );
  };

  return (
    <div className="screen">
      <ScreenHeader title="Sezon Bileti" sub={p ? `${p.season.name}${daysLeft != null ? ` · ${daysLeft} gün kaldı` : ''}` : 'Yükleniyor'}
        right={p && !p.premium ? <Button variant="gold" icon="star" disabled={!user || user.guest} onClick={() => setBuyOpen(true)}>Premium'a yükselt</Button> : p?.premium ? <span className="rarity" style={{ color: 'var(--gold)', borderColor: 'var(--gold)' }}>Premium</span> : undefined} />
      <LoadState loading={pass.loading} error={pass.error} onRetry={pass.reload}>
        {p && (
          <>
            <div className="panel" style={{ marginBottom: 16 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontFamily: 'var(--display)', fontSize: 22 }}>Kademe {p.tier} / {p.tiers.length}</b><span className="dim">{p.xp % p.xpPerTier} / {p.xpPerTier} XP</span></div>
              <Bar value={p.xp % p.xpPerTier} max={p.xpPerTier} color="linear-gradient(90deg,#ffb000,#ffd23f)" />
              <p className="small dim" style={{ margin: '8px 0 0' }}>Her maç XP kazandırır (galibiyet, eleme, yakalama ve MVP bonuslarıyla). Ücretsiz yol herkese açıktır; premium yol yalnızca kozmetik ve coin ödülleri içerir.</p>
            </div>
            <div className="pass-track">
              {p.tiers.map((t) => (
                <div key={t.tier} className={`tier${p.tier >= t.tier ? ' reached' : ''}`}>
                  <div className="num">{t.tier}</div>
                  {rewardView(t.free, t.tier, 'free')}
                  {rewardView(t.premium, t.tier, 'premium')}
                </div>
              ))}
            </div>
            <div className="row small dim"><span style={{ width: 128 }} />Üst satır: ücretsiz · Alt satır: premium</div>
          </>
        )}
      </LoadState>
      {buyOpen && (
        <Modal title="Premium sezon bileti" onClose={() => setBuyOpen(false)} actions={<><Button onClick={() => setBuyOpen(false)}>Vazgeç</Button><Button variant="gold" disabled={(user?.coins ?? 0) < (shop.data?.battlePassCost ?? 1e9)} onClick={() => void buyPremium()}>Aç</Button></>}>
          <p>Premium yol bu sezon boyunca açık kalır ve geçmiş kademelerin premium ödüllerini de alabilirsin.</p>
          <p>Bedel: <Coins value={shop.data?.battlePassCost ?? 0} /> · Bakiyen: <Coins value={user?.coins ?? 0} /></p>
        </Modal>
      )}
    </div>
  );
}
