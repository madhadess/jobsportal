import { useState, type CSSProperties } from 'react';
import { CHARACTERS, getCharacter } from '@yt/shared';
import { useApp, navigate, upgrade, errText, logout } from '../store';
import { api, hub } from '../services';
import { Button, Panel, Portrait, useLoad, Bar, Modal, Spinner, Empty } from '../components';
import { ElementIcon, Icon, ELEMENT_NAME } from '../icons';
import { ShowcaseCanvas } from '../ShowcaseCanvas';

interface NewsItem { id: number; title: string; body: string; kind: string; pinned: number; created_at: string }

export function HomeScreen() {
  const user = useApp((s) => s.user);
  const offline = useApp((s) => s.offline);
  const motd = useApp((s) => s.motd);
  const maintenance = useApp((s) => s.maintenance);
  const party = useApp((s) => s.party);
  const status = useApp((s) => s.status);
  const [charId, setCharId] = useState(user?.favoriteChar ?? 'rai');
  const [pose, setPose] = useState<'idle' | 'victory'>('idle');
  const [upg, setUpg] = useState(false);
  const def = getCharacter(charId);
  const news = useLoad(() => (offline ? Promise.resolve([] as NewsItem[]) : api.get<NewsItem[]>('/news')), [offline]);
  const pass = useLoad(() => (user && !user.guest ? api.get<{ tier: number; xp: number; xpPerTier: number; premium: boolean; season: { name: string } }>('/battlepass') : Promise.resolve(null)), [user?.id]);

  return (
    <div className="screen">
      <div className="home">
        <div className="home-hero" style={{ '--c1': def.palette.emissive } as CSSProperties}>
          <ShowcaseCanvas chars={[charId]} pose={pose} focus="full" yaw={0.4} />
          <div className="hero-switch">
            {CHARACTERS.map((c) => (
              <button key={c.id} className={c.id === charId ? 'on' : ''} title={c.name} onClick={() => { setCharId(c.id); setPose('idle'); }}><Portrait id={c.id} /></button>
            ))}
          </div>
          <div className="hero-ui">
            <div className="hero-char" style={{ '--c1': def.palette.emissive } as CSSProperties}>
              <div className="row" style={{ gap: 8, color: def.palette.emissive }}><ElementIcon el={def.element} size={20} /><b style={{ fontFamily: 'var(--display)', letterSpacing: 2 }}>{ELEMENT_NAME[def.element].toUpperCase()} · {def.role.toUpperCase()}</b></div>
              <h2>{def.name}</h2>
              <p>{def.title}</p>
              <p className="quote">“{def.quote}”</p>
              <div className="row" style={{ marginTop: 12 }}>
                <Button icon="info" onClick={() => navigate({ id: 'collection', char: def.id })}>Karakter detayı</Button>
                <Button icon="star" onClick={() => setPose((p) => (p === 'idle' ? 'victory' : 'idle'))}>{pose === 'idle' ? 'Zafer pozu' : 'Bekleme'}</Button>
              </div>
            </div>
            <div className="hero-play">
              <Button variant="primary" big icon="play" onClick={() => navigate({ id: 'play' })}>OYNA</Button>
              {status && <span className="small dim">{status.season.name}{status.activeMatches ? ` · ${status.activeMatches} canlı maç` : ''}</span>}
            </div>
          </div>
        </div>

        <aside className="home-side">
          {maintenance?.enabled && <div className="motd maint"><b>Bakım duyurusu:</b> {maintenance.message}</div>}
          {motd && <div className="motd">{motd}</div>}
          {offline && (
            <Panel title="Çevrimdışı mod">
              <p className="dim small" style={{ marginTop: 0 }}>Sunucuya bağlı değilsin. Botlara karşı maç, antrenman ve parkur yerel olarak çalışır; ilerleme ve dereceler kaydedilmez.</p>
              <Button icon="profile" onClick={() => navigate({ id: 'login' })}>Giriş ekranına dön</Button>
            </Panel>
          )}
          {user?.guest && (
            <Panel title="Misafir hesap">
              <p className="dim small" style={{ marginTop: 0 }}>İlerlemeni kaybetme: kullanıcı adı ve şifre belirleyerek hesabını kalıcı yap. Dereceli maçlar ve mağaza kalıcı hesaplara açıktır.</p>
              <Button variant="accent" onClick={() => setUpg(true)}>Hesabı kalıcı yap</Button>
            </Panel>
          )}
          {user && !user.guest && (
            <Panel title="İlerleme">
              <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontFamily: 'var(--display)' }}>Seviye {user.level}</b><span className="small dim">{user.xp} / {user.xpToNext} XP</span></div>
              <Bar value={user.xp} max={Math.max(1, user.xpToNext)} thin />
              {pass.data && (
                <div style={{ marginTop: 12, cursor: 'pointer' }} onClick={() => navigate({ id: 'pass' })}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><span className="small"><Icon name="pass" size={14} /> {pass.data.season.name} bileti{pass.data.premium ? ' (Premium)' : ''}</span><b className="small">Kademe {pass.data.tier}</b></div>
                  <Bar value={pass.data.xp % pass.data.xpPerTier} max={pass.data.xpPerTier} thin color="linear-gradient(90deg,#ffb000,#ffd23f)" />
                </div>
              )}
            </Panel>
          )}
          {user && (
            <Panel title="Parti" right={party ? <Button variant="plain" icon="logout" onClick={() => hub.partyLeave()}>Ayrıl</Button> : <Button variant="plain" icon="plus" onClick={() => navigate({ id: 'social' })}>Davet et</Button>}>
              {party ? party.members.map((m) => (
                <div key={m.userId} className="party-member">
                  {m.leader && <Icon name="crown" size={15} color="var(--gold)" />}
                  <b>{m.name}</b>
                  <span className="lvl">Sv. {m.level}</span>
                  {party.leader === user.id && m.userId !== user.id && <Button variant="plain" icon="close" onClick={() => hub.partyKick(m.userId)} aria-label="Partiden çıkar" />}
                </div>
              )) : <p className="dim small" style={{ margin: 0 }}>Arkadaşlarını davet ederek birlikte sıraya girebilirsin. Parti lideri sıraya girdiğinde tüm parti aynı takımda eşleşir.</p>}
            </Panel>
          )}
          <Panel title="Haberler" style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
            {news.loading ? <Spinner /> : news.data && news.data.length ? news.data.map((n) => (
              <div className="news-item" key={n.id}><b>{n.pinned ? <Icon name="flag" size={13} color="var(--gold)" style={{ marginRight: 6 }} /> : null}{n.title}</b><p>{n.body}</p><span className="small dim">{new Date(n.created_at).toLocaleDateString('tr-TR')}</span></div>
            )) : <Empty>{offline ? 'Çevrimdışı modda haber yok.' : news.error ?? 'Henüz duyuru yok.'}</Empty>}
          </Panel>
          {user && <Button variant="plain" icon="logout" onClick={() => void logout()}>Çıkış yap</Button>}
        </aside>
      </div>
      {upg && <UpgradeModal onClose={() => setUpg(false)} />}
    </div>
  );
}

function UpgradeModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [email, setEmail] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Hesabı kalıcı yap" onClose={onClose} actions={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={busy || !name || !pass} onClick={async () => { setBusy(true); setErr(''); try { await upgrade(name, pass, email); onClose(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } }}>Kaydet</Button>
    </>}>
      <div className="col">
        <p className="dim small" style={{ margin: 0 }}>Misafir hesabındaki seviye, XP ve kozmetikler korunur.</p>
        <input className="input" placeholder="Kullanıcı adı" value={name} onChange={(e) => setName(e.target.value)} maxLength={16} />
        <input className="input" type="email" placeholder="E-posta (isteğe bağlı)" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="input" type="password" placeholder="Şifre (en az 8 karakter, harf + rakam)" value={pass} onChange={(e) => setPass(e.target.value)} />
        <div className="form-err">{err}</div>
      </div>
    </Modal>
  );
}
