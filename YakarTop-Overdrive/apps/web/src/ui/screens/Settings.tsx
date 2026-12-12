import { useEffect, useState } from 'react';
import type { QualityLevel } from '@yt/game-engine/render';
import { useApp, updateSettings, toast, errText, logout } from '../store';
import { api, audio, uiSound, ensureAudio, clientKind, desktop, VERSION, SERVER_URL } from '../services';
import { DEFAULT_SETTINGS, teamColors, type ClientSettings } from '../settings';
import { DEFAULT_BINDINGS, keyLabel, type BindAction } from '../../game/input';
import { Button, Panel, ScreenHeader, Tabs, Slider, Toggle, Segmented, Field, Modal } from '../components';

type Tab = 'graphics' | 'audio' | 'controls' | 'gameplay' | 'account';

const QUALITY_INFO: Record<QualityLevel, string> = {
  low: 'Gölgeler kapalı, düşük çözünürlük ölçeği, sade efektler. Entegre grafik ve eski donanım için.',
  medium: 'Temel gölgeler, kontur ve bloom açık, azaltılmış parçacık. Dizüstü ekran kartları için.',
  high: 'Tam kontur, yumuşak gölgeler, bloom ve hız çizgileri. Orta sınıf masaüstü kartlar için önerilir.',
  ultra: 'En yüksek gölge çözünürlüğü, MSAA, tam parçacık yoğunluğu. Güçlü ekran kartları için.',
};

const ACTION_GROUPS: { title: string; actions: [BindAction, string][] }[] = [
  { title: 'Hareket', actions: [['forward', 'İleri'], ['back', 'Geri'], ['left', 'Sol'], ['right', 'Sağ'], ['Jump', 'Zıpla / duvar zıplaması'], ['Sprint', 'Koş (basılı tut)'], ['Dash', 'Atılma'], ['Slide', 'Kayma'], ['Dodge', 'Kaçınma']] },
  { title: 'Top', actions: [['Throw', 'Fırlat (basılı tut: şarj)'], ['Catch', 'Yakala / blok'], ['Pass', 'Takım arkadaşına pas']] },
  { title: 'Yetenekler', actions: [['Ab1', 'Yetenek 1'], ['Ab2', 'Yetenek 2'], ['Ab3', 'Yetenek 3'], ['Ult', 'Ultimate']] },
  { title: 'Arayüz', actions: [['scoreboard', 'Skor tablosu'], ['menu', 'Duraklat / menü'], ['chat', 'Sohbet'], ['emote', 'İfade']] },
];
/** Varsayılanda aynı tuşu paylaşması amaçlanan eylemler (Shift: basılı koş, dokun atıl) */
const SHARED_OK: [BindAction, BindAction][] = [['Sprint', 'Dash']];
const sharedOk = (a: BindAction, b: BindAction) => SHARED_OK.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

const PAD_LEGEND: [string, string][] = [
  ['Sol çubuk', 'Hareket'], ['Sağ çubuk', 'Kamera / nişan'], ['A / Çarpı', 'Zıpla'], ['B / Daire', 'Kaçınma'], ['X / Kare', 'Kayma'], ['Y / Üçgen', 'Pas'],
  ['RT', 'Fırlat (şarj)'], ['LT', 'Yakala'], ['LB', 'Yetenek 1'], ['RB', 'Yetenek 2'], ['D-pad ↑', 'Yetenek 3'], ['D-pad ↓', 'Ultimate'], ['Sol çubuk basma', 'Koş / atılma'], ['Start', 'Menü'], ['Select', 'Skor tablosu'],
];

export function SettingsScreen() {
  const s = useApp((st) => st.settings);
  const user = useApp((st) => st.user);
  const [tab, setTab] = useState<Tab>('graphics');
  const set = <K extends keyof ClientSettings>(k: K, patch: Partial<ClientSettings[K]>) =>
    updateSettings((cur) => ({ ...cur, [k]: { ...(cur[k] as object), ...patch } }));
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  return (
    <div className="screen">
      <ScreenHeader title="Ayarlar" sub={user && !user.guest ? 'Ayarların hesabınla eşitlenir ve her cihazda geçerli olur.' : 'Ayarlar bu cihazda saklanır.'}
        right={<Button variant="danger" onClick={() => { updateSettings((cur) => resetSection(cur, tab)); toast('Bu bölüm varsayılana döndürüldü', 'info'); }}>Bölümü sıfırla</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'graphics', label: 'Grafik', icon: 'monitor' }, { id: 'audio', label: 'Ses', icon: 'volume' },
        { id: 'controls', label: 'Kontroller', icon: 'keyboard' }, { id: 'gameplay', label: 'Oynanış', icon: 'gamepad' },
        { id: 'account', label: 'Hesap', icon: 'profile' },
      ]} />
      <div className="settings-body">
        {tab === 'graphics' && (
          <div className="grid2">
            <Panel title="Görüntü kalitesi">
              <Segmented options={(['low', 'medium', 'high', 'ultra'] as QualityLevel[]).map((q) => ({ id: q, label: { low: 'Düşük', medium: 'Orta', high: 'Yüksek', ultra: 'Ultra' }[q] }))}
                value={s.graphics.quality} onChange={(q) => set('graphics', { quality: q })} />
              <p className="small dim">{QUALITY_INFO[s.graphics.quality]}</p>
              <Field label="Görüş alanı (FOV)"><Slider min={60} max={110} step={1} value={s.graphics.fov} onChange={(v) => set('graphics', { fov: v })} format={(v) => `${v}°`} /></Field>
              <Field label="Kamera sarsıntısı"><Slider min={0} max={1.5} step={0.05} value={s.graphics.shake} onChange={(v) => set('graphics', { shake: v })} format={pct} /></Field>
            </Panel>
            <Panel title="Ekran bilgisi ve erişilebilirlik">
              <Toggle label="FPS göstergesi" value={s.graphics.showFps} onChange={(v) => set('graphics', { showFps: v })} />
              <Toggle label="Ağ bilgisi (ping, paket kaybı)" value={s.graphics.showNet} onChange={(v) => set('graphics', { showNet: v })} />
              <Toggle label="Parlamaları ve ekran flaşlarını azalt" value={s.graphics.reduceFlashes} onChange={(v) => set('graphics', { reduceFlashes: v })} />
              <Field label="Renk körlüğü modu (takım renkleri)">
                <Segmented options={[{ id: 'off' as const, label: 'Kapalı' }, { id: 'deutan' as const, label: 'Kırmızı-yeşil' }, { id: 'tritan' as const, label: 'Mavi-sarı' }]}
                  value={s.graphics.colorblind} onChange={(v) => set('graphics', { colorblind: v })} />
              </Field>
              <div className="row small">
                {teamColors(s.graphics.colorblind).map((c, i) => <span key={i} className="row" style={{ gap: 6 }}><span className="dot" style={{ background: c, width: 14, height: 14 }} />{i === 0 ? 'Senin takımın' : 'Rakip takım'}</span>)}
              </div>
            </Panel>
          </div>
        )}

        {tab === 'audio' && (
          <div className="grid2">
            <Panel title="Ses seviyeleri">
              {([['master', 'Ana ses'], ['music', 'Müzik'], ['sfx', 'Efektler'], ['voice', 'Karakter sesleri'], ['ambience', 'Ortam'], ['ui', 'Arayüz']] as const).map(([k, l]) => (
                <Field key={k} label={l}><Slider value={s.audio[k]} onChange={(v) => set('audio', { [k]: v })} format={pct} /></Field>
              ))}
              <Toggle label="Tüm sesleri kapat" value={s.audio.muted} onChange={(v) => set('audio', { muted: v })} />
            </Panel>
            <Panel title="Seslendirme ve konumsal ses">
              <Field label="Karakter seslendirme dili" hint="Seslendirmeler bu proje için sentezlendi. Ölçülen anlaşılırlık: İngilizce satırların %94'ü, Türkçe satırların %32'si otomatik konuşma tanımada %20 altı hata ile anlaşıldı; bu yüzden varsayılan İngilizcedir. Altyazılar her zaman Türkçedir.">
                <Segmented options={[{ id: 'en' as const, label: 'English' }, { id: 'tr' as const, label: 'Türkçe (deneysel)' }]} value={s.audio.voiceLang} onChange={(v) => set('audio', { voiceLang: v })} />
              </Field>
              <Toggle label="Altyazılar" value={s.audio.subtitles} onChange={(v) => set('audio', { subtitles: v })} />
              <Field label="Konumsal ses" hint="HRTF kulaklıkla en iyi sonucu verir; hoparlörde stereo önerilir.">
                <Segmented options={[{ id: 'hrtf' as const, label: 'HRTF (kulaklık)' }, { id: 'stereo' as const, label: 'Stereo' }]} value={s.audio.spatial} onChange={(v) => set('audio', { spatial: v })} />
              </Field>
              <div className="row">
                <Button icon="volume" onClick={() => uiSound('ui_confirm')}>Arayüz sesi dene</Button>
                <Button icon="mic" onClick={() => { ensureAudio(); audio.speak('rai', 'select', { priority: 2 }); }}>Ses dene</Button>
              </div>
            </Panel>
          </div>
        )}

        {tab === 'controls' && <ControlsTab s={s} set={set} />}

        {tab === 'gameplay' && (
          <div className="grid2">
            <Panel title="Nişangâh ve geri bildirim">
              <Field label="Nişangâh şekli">
                <Segmented options={[{ id: 'dot' as const, label: 'Nokta' }, { id: 'cross' as const, label: 'Artı' }, { id: 'circle' as const, label: 'Halka' }]} value={s.gameplay.crosshair} onChange={(v) => set('gameplay', { crosshair: v })} />
              </Field>
              <Field label="Nişangâh rengi">
                <div className="row">
                  {['#ffffff', '#45f0ff', '#5dff9a', '#ffd23f', '#ff3d8a'].map((c) => (
                    <button key={c} className={`swatch-btn ${s.gameplay.crosshairColor === c ? 'on' : ''}`} style={{ background: c }} onClick={() => set('gameplay', { crosshairColor: c })} aria-label={c} />
                  ))}
                  <input type="color" value={s.gameplay.crosshairColor} onChange={(e) => set('gameplay', { crosshairColor: e.target.value })} />
                  <div className={`crosshair-preview ch-${s.gameplay.crosshair}`} style={{ color: s.gameplay.crosshairColor }}><i /></div>
                </div>
              </Field>
              <Toggle label="Hasar sayıları" value={s.gameplay.damageNumbers} onChange={(v) => set('gameplay', { damageNumbers: v })} />
              <Toggle label="Oyun alanına tıklayınca fareyi kilitle" value={s.gameplay.autoLockOnClick} onChange={(v) => set('gameplay', { autoLockOnClick: v })} />
            </Panel>
            <Panel title="Sohbet ve bağlantı">
              <Field label="Maç içi sohbet">
                <Segmented options={[{ id: 'all' as const, label: 'Herkes' }, { id: 'team' as const, label: 'Yalnız takım' }, { id: 'off' as const, label: 'Kapalı' }]} value={s.gameplay.chat} onChange={(v) => set('gameplay', { chat: v })} />
              </Field>
              <RegionPicker value={s.region} onChange={(r) => updateSettings((cur) => ({ ...cur, region: r }))} />
            </Panel>
          </div>
        )}

        {tab === 'account' && <AccountTab />}
      </div>
    </div>
  );
}

function resetSection(cur: ClientSettings, tab: Tab): ClientSettings {
  const d = structuredClone(DEFAULT_SETTINGS);
  if (tab === 'graphics') return { ...cur, graphics: d.graphics };
  if (tab === 'audio') return { ...cur, audio: d.audio };
  if (tab === 'controls') return { ...cur, input: d.input };
  if (tab === 'gameplay') return { ...cur, gameplay: d.gameplay, region: null };
  return cur;
}

function ControlsTab({ s, set }: { s: ClientSettings; set: <K extends keyof ClientSettings>(k: K, patch: Partial<ClientSettings[K]>) => void }) {
  const [capture, setCapture] = useState<{ action: BindAction; slot: number } | null>(null);
  const [pads, setPads] = useState<string[]>([]);
  const keys = s.input.bindings.keys;

  useEffect(() => {
    const scan = () => setPads(Array.from(navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p).map((p) => p.id));
    scan();
    window.addEventListener('gamepadconnected', scan); window.addEventListener('gamepaddisconnected', scan);
    return () => { window.removeEventListener('gamepadconnected', scan); window.removeEventListener('gamepaddisconnected', scan); };
  }, []);

  useEffect(() => {
    if (!capture) return;
    const assign = (code: string | null) => {
      const next = structuredClone(keys);
      const list = [...(next[capture.action] ?? [])];
      if (code === null) list.splice(capture.slot, 1);
      else {
        // çakışma: başka eylemde aynı tuş varsa oradan kaldır (izinli ortak çiftler hariç)
        for (const a of Object.keys(next) as BindAction[]) {
          if (a !== capture.action && !sharedOk(a, capture.action)) next[a] = next[a].filter((c) => c !== code);
        }
        list[capture.slot] = code;
      }
      next[capture.action] = [...new Set(list.filter(Boolean))];
      set('input', { bindings: { keys: next } });
      setCapture(null);
      uiSound('ui_confirm');
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'Escape' && capture.action !== 'menu') { setCapture(null); return; }
      if (e.code === 'Backspace' || e.code === 'Delete') { assign(null); return; }
      assign(e.code);
    };
    const onMouse = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); assign(`Mouse${e.button}`); };
    const noCtx = (e: Event) => e.preventDefault();
    // tıklamanın kendisini yakalamamak için bir kare beklenir
    const t = setTimeout(() => { window.addEventListener('mousedown', onMouse, true); }, 50);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('contextmenu', noCtx, true);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey, true); window.removeEventListener('mousedown', onMouse, true); window.removeEventListener('contextmenu', noCtx, true); };
  }, [capture, keys, set]);

  const missing = ACTION_GROUPS.flatMap((g) => g.actions).filter(([a]) => !keys[a]?.length).map(([, l]) => l);

  return (
    <div className="grid2" style={{ alignItems: 'start' }}>
      <Panel title="Tuş atamaları" right={<Button variant="plain" onClick={() => set('input', { bindings: structuredClone(DEFAULT_BINDINGS) })}>Varsayılan tuşlar</Button>}>
        <p className="small dim" style={{ marginTop: 0 }}>Bir kutuya tıkla, ardından tuşa ya da fare düğmesine bas. Esc vazgeçer, Backspace atamayı siler. Aynı tuş başka bir eylemdeyse oradan kaldırılır.</p>
        {missing.length > 0 && <p className="small" style={{ color: 'var(--warn)' }}>Atanmamış eylemler: {missing.join(', ')}</p>}
        {ACTION_GROUPS.map((g) => (
          <div key={g.title} className="bind-group">
            <h4>{g.title}</h4>
            {g.actions.map(([a, label]) => (
              <div className="bind-row" key={a}>
                <span>{label}</span>
                {[0, 1].map((slot) => {
                  const code = keys[a]?.[slot];
                  const active = capture?.action === a && capture.slot === slot;
                  const shared = code ? (Object.keys(keys) as BindAction[]).filter((o) => o !== a && keys[o].includes(code)) : [];
                  return (
                    <button key={slot} className={`bind-key ${active ? 'capturing' : ''} ${code ? '' : 'empty'}`}
                      title={shared.length ? 'Bu tuş bilerek başka bir eylemle paylaşılıyor' : undefined}
                      onClick={() => setCapture({ action: a, slot: Math.min(slot, keys[a]?.length ?? 0) })}>
                      {active ? 'Tuşa bas…' : code ? keyLabel(code) : '—'}{shared.length ? ' *' : ''}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ))}
      </Panel>
      <div className="col" style={{ gap: 16 }}>
        <Panel title="Fare">
          <Field label="Fare hassasiyeti"><Slider min={0.3} max={8} step={0.05} value={s.input.sensitivity} onChange={(v) => set('input', { sensitivity: v })} format={(v) => v.toFixed(2)} /></Field>
          <Toggle label="Dikey ekseni ters çevir" value={s.input.invertY} onChange={(v) => set('input', { invertY: v })} />
        </Panel>
        <Panel title="Oyun kumandası">
          <p className="small" style={{ marginTop: 0, color: pads.length ? 'var(--ok)' : 'var(--dim)' }}>{pads.length ? `Bağlı: ${pads.join(', ')}` : 'Bağlı kumanda yok. Bir kumanda bağlayıp herhangi bir tuşuna bas.'}</p>
          <Field label="Kamera hassasiyeti"><Slider min={0.5} max={8} step={0.1} value={s.input.gamepadSensitivity} onChange={(v) => set('input', { gamepadSensitivity: v })} format={(v) => v.toFixed(1)} /></Field>
          <Field label="Ölü bölge"><Slider min={0.03} max={0.4} step={0.01} value={s.input.deadzone} onChange={(v) => set('input', { deadzone: v })} format={(v) => `${Math.round(v * 100)}%`} /></Field>
          <Toggle label="Nişan yardımı (yalnızca kumanda)" value={s.input.aimAssist} onChange={(v) => set('input', { aimAssist: v })} />
          <table className="table small" style={{ marginTop: 8 }}><tbody>{PAD_LEGEND.map(([b, a]) => <tr key={b}><td className="dim">{b}</td><td>{a}</td></tr>)}</tbody></table>
        </Panel>
      </div>
    </div>
  );
}

function RegionPicker({ value, onChange }: { value: string | null; onChange: (r: string | null) => void }) {
  const status = useApp((s) => s.status);
  const [pings, setPings] = useState<Record<string, number | null>>({});
  const regions = status?.regions ?? [];
  useEffect(() => {
    let alive = true;
    for (const r of regions) {
      const t0 = performance.now();
      fetch(`${r.url}/api/ping`, { cache: 'no-store' }).then(() => { if (alive) setPings((p) => ({ ...p, [r.id]: Math.round(performance.now() - t0) })); })
        .catch(() => { if (alive) setPings((p) => ({ ...p, [r.id]: null })); });
    }
    return () => { alive = false; };
  }, [regions.map((r) => r.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Field label="Sunucu bölgesi" hint="Eşleştirme bu bölgedeki oyuncularla yapılır. Otomatik seçimde bağlandığın sunucunun bölgesi kullanılır.">
      <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Otomatik{status ? ` (${status.region.name})` : ''}</option>
        {regions.map((r) => <option key={r.id} value={r.id}>{r.name}{pings[r.id] !== undefined ? ` — ${pings[r.id] === null ? 'ulaşılamıyor' : `${pings[r.id]} ms`}` : ''}</option>)}
      </select>
    </Field>
  );
}

function AccountTab() {
  const user = useApp((s) => s.user);
  const offline = useApp((s) => s.offline);
  const [pw, setPw] = useState(false);
  return (
    <div className="grid2">
      <Panel title="Hesap">
        {user ? (
          <div className="col">
            <div><span className="dim small">Kullanıcı adı</span><br /><b>{user.username}</b>{user.guest && <span className="tag" style={{ marginLeft: 8 }}>Misafir</span>}</div>
            <div><span className="dim small">Hesap türü</span><br /><b>{user.role === 'admin' ? 'Yönetici' : user.role === 'moderator' ? 'Moderatör' : 'Oyuncu'}</b></div>
            <div className="row">
              {!user.guest && <Button icon="lock" onClick={() => setPw(true)}>Şifre değiştir</Button>}
              <Button variant="danger" icon="logout" onClick={() => void logout()}>Çıkış yap</Button>
            </div>
            {user.guest && <p className="small dim">Misafir hesabın bu cihaza bağlıdır. İlerlemeni kaybetmemek için ana sayfadan kalıcı hesaba dönüştür.</p>}
          </div>
        ) : <p className="dim">{offline ? 'Çevrimdışı moddasın. Sunucuya bağlanmak için çıkış yapıp yeniden giriş ekranına dön.' : 'Giriş yapılmadı.'}</p>}
        {offline && <Button icon="logout" onClick={() => void logout()}>Giriş ekranına dön</Button>}
      </Panel>
      <Panel title="Hakkında">
        <div className="col small">
          <div><span className="dim">Sürüm</span> {VERSION} ({clientKind === 'desktop' ? `masaüstü${desktop?.platform ? `, ${desktop.platform}` : ''}` : 'tarayıcı'})</div>
          <div><span className="dim">Sunucu</span> {SERVER_URL}</div>
          <div><span className="dim">Grafik</span> {rendererInfo()}</div>
          <p className="dim" style={{ margin: 0 }}>Tüm karakterler, arenalar, sesler, müzik ve seslendirmeler bu proje için üretilmiştir. Kullanılan açık kaynak yazı tipleri ve ses modelleri için lisans dosyalarına bakın.</p>
        </div>
      </Panel>
      {pw && <PasswordModal onClose={() => setPw(false)} />}
    </div>
  );
}

let glInfo: string | null = null;
function rendererInfo(): string {
  if (glInfo) return glInfo;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return (glInfo = 'WebGL2 desteklenmiyor');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    glInfo = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'WebGL2';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { glInfo = 'bilinmiyor'; }
  return glInfo;
}

function PasswordModal({ onClose }: { onClose: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (newPassword !== again) return setErr('Yeni şifreler eşleşmiyor');
    if (newPassword.length < 8 || !/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(newPassword) || !/\d/.test(newPassword)) return setErr('Şifre en az 8 karakter olmalı, harf ve rakam içermeli');
    try { await api.post('/auth/password', { oldPassword, newPassword }); toast('Şifren değiştirildi', 'ok'); onClose(); } catch (e) { setErr(errText(e)); uiSound('ui_error'); }
  };
  return (
    <Modal title="Şifre değiştir" onClose={onClose} actions={<><Button onClick={onClose}>Vazgeç</Button><Button variant="primary" onClick={() => void submit()}>Değiştir</Button></>}>
      <div className="col">
        <input className="input" type="password" autoComplete="current-password" placeholder="Mevcut şifre" value={oldPassword} onChange={(e) => setOld(e.target.value)} />
        <input className="input" type="password" autoComplete="new-password" placeholder="Yeni şifre" value={newPassword} onChange={(e) => setNew(e.target.value)} />
        <input className="input" type="password" autoComplete="new-password" placeholder="Yeni şifre (tekrar)" value={again} onChange={(e) => setAgain(e.target.value)} />
        {err && <div className="form-err">{err}</div>}
      </div>
    </Modal>
  );
}
