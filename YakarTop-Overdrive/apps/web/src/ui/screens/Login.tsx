import { useState, type FormEvent } from 'react';
import { useApp, login, register, guest, playOffline, retryServer, errText, getState, navigate } from '../store';
import { Button, Segmented, Spinner } from '../components';
import { Logo, Icon } from '../icons';
import { ShowcaseCanvas } from '../ShowcaseCanvas';
import { VERSION, SERVER_URL, ensureAudio } from '../services';

const LINEUP = [['rai', 'yuki', 'kaen'], ['kage', 'akari', 'goran'], ['sora', 'ren', 'mika'], ['zen', 'oni', 'nami']];

export function LoginScreen() {
  const server = useApp((s) => s.server);
  const status = useApp((s) => s.status);
  const user = useApp((s) => s.user);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState(getState().settings.lastName);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lineup] = useState(() => LINEUP[Math.floor(Math.random() * LINEUP.length)]!);

  const run = async (fn: () => Promise<void>) => {
    ensureAudio();
    setBusy(true); setErr('');
    try { await fn(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'register') {
      if (pass !== pass2) { setErr('Şifreler eşleşmiyor'); return; }
      if (pass.length < 8) { setErr('Şifre en az 8 karakter olmalı'); return; }
      void run(() => register(name.trim(), pass, email.trim()));
    } else void run(() => login(name.trim(), pass));
  };

  return (
    <div className="login">
      <div className="login-art">
        <ShowcaseCanvas chars={lineup} pose="idle" focus="full" yaw={0.25} interactive={false} />
        <div className="logo-wrap">
          <Logo width={460} />
          <div className="tagline">2189 · Overdrive Ligi'ne hoş geldin. Top senin elinde.</div>
        </div>
      </div>
      <div className="login-side">
        <form className="login-card" onSubmit={submit}>
          {user ? (
            <>
              <h2>Oturum açık</h2>
              <p className="dim">{user.username} olarak giriş yaptın.</p>
              <Button variant="primary" big type="button" onClick={() => navigate({ id: 'home' })}>Devam et</Button>
            </>
          ) : (
            <>
              <h2>{mode === 'login' ? 'Giriş yap' : 'Hesap oluştur'}</h2>
              {server === 'offline' && (
                <div className="server-state">
                  <Icon name="info" />
                  <div style={{ flex: 1 }}>Oyun sunucusuna ulaşılamıyor ({SERVER_URL}). Çevrimdışı modda botlara karşı, antrenmanda ve parkurda oynayabilirsin.</div>
                  <Button type="button" variant="plain" icon="replay" onClick={() => void run(async () => { if (!(await retryServer())) throw new Error('Sunucu hâlâ yanıt vermiyor'); })} aria-label="Tekrar dene" />
                </div>
              )}
              {status?.maintenance.enabled && <div className="server-state"><Icon name="info" /><div>Bakım: {status.maintenance.message}</div></div>}
              <Segmented options={[{ id: 'login', label: 'Giriş' }, { id: 'register', label: 'Kayıt ol' }]} value={mode} onChange={(m) => { setMode(m); setErr(''); }} />
              <input className="input" placeholder={mode === 'login' ? 'Kullanıcı adı veya e-posta' : 'Kullanıcı adı (3-16 karakter)'} value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={mode === 'register' ? 16 : 64} required disabled={server === 'offline'} />
              {mode === 'register' && <input className="input" type="email" placeholder="E-posta (isteğe bağlı, şifre kurtarma için)" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" disabled={server === 'offline'} />}
              <input className="input" type="password" placeholder="Şifre" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required disabled={server === 'offline'} />
              {mode === 'register' && <input className="input" type="password" placeholder="Şifre (tekrar)" value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="new-password" required disabled={server === 'offline'} />}
              <div className="form-err">{err}</div>
              <Button variant="primary" big type="submit" disabled={busy || server === 'offline' || !name || !pass}>{busy ? <Spinner size={18} /> : mode === 'login' ? 'Giriş yap' : 'Kayıt ol ve başla'}</Button>
              <div className="or">veya</div>
              <div className="row">
                <Button type="button" style={{ flex: 1 }} icon="profile" disabled={busy || server === 'offline'} onClick={() => void run(guest)}>Misafir olarak oyna</Button>
                <Button type="button" style={{ flex: 1 }} icon="bot" disabled={busy} onClick={() => { ensureAudio(); playOffline(); }}>Çevrimdışı</Button>
              </div>
              <p className="small dim" style={{ margin: 0 }}>Misafir hesaplar dereceli maç oynayamaz ve mağazadan alışveriş yapamaz; daha sonra kalıcı hesaba yükseltilebilir. Mağazadaki tüm ürünler yalnızca kozmetiktir.</p>
            </>
          )}
        </form>
      </div>
      <div className="footer-note">v{VERSION} · {status ? `${status.region.name} · ${status.online} çevrimiçi` : 'sunucu yok'}</div>
    </div>
  );
}
