import { useEffect, useRef, useState, type ReactNode, type CSSProperties, type ButtonHTMLAttributes } from 'react';
import { getCharacter, rankFromMmr, RARITY_COLOR, type Rarity } from '@yt/shared';
import { ASSET_BASE, uiSound, type UiSoundName } from './services';
import { Icon, RankIcon, type UiIconName } from './icons';
import { back, useApp, setState, type Toast } from './store';

type BtnVariant = 'primary' | 'accent' | 'ghost' | 'danger' | 'gold' | 'plain';

export function Button({ variant = 'ghost', icon, children, sound = 'ui_click', className, big, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; icon?: UiIconName; sound?: UiSoundName | null; big?: boolean }) {
  return (
    <button
      {...rest}
      className={`btn btn-${variant}${big ? ' btn-big' : ''}${className ? ` ${className}` : ''}`}
      onMouseEnter={(e) => { if (!rest.disabled) uiSound('ui_hover'); rest.onMouseEnter?.(e); }}
      onClick={(e) => { if (rest.disabled) return; if (sound) uiSound(sound); rest.onClick?.(e); }}
    >
      {icon && <Icon name={icon} size={big ? 22 : 17} />}
      {children !== undefined && <span>{children}</span>}
    </button>
  );
}

export function Panel({ title, children, className, style, right }: { title?: ReactNode; children: ReactNode; className?: string; style?: CSSProperties; right?: ReactNode }) {
  return (
    <section className={`panel${className ? ` ${className}` : ''}`} style={style}>
      {title !== undefined && <header className="panel-h"><h3>{title}</h3>{right}</header>}
      {children}
    </section>
  );
}

export function ScreenHeader({ title, sub, right, onBack }: { title: string; sub?: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <header className="screen-h">
      <Button variant="plain" icon="back" onClick={onBack ?? back} sound={null} className="back-btn" aria-label="Geri" />
      <div className="screen-title"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      <div className="screen-h-right">{right}</div>
    </header>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode; icon?: UiIconName; badge?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`tabs${className ? ` ${className}` : ''}`} role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={`tab${t.id === value ? ' on' : ''}`}
          onMouseEnter={() => uiSound('ui_hover')} onClick={() => { if (t.id !== value) { uiSound('ui_click'); onChange(t.id); } }}>
          {t.icon && <Icon name={t.icon} size={16} />}<span>{t.label}</span>{!!t.badge && <i className="badge">{t.badge}</i>}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, children, onClose, wide, actions }: { title: ReactNode; children: ReactNode; onClose?: () => void; wide?: boolean; actions?: ReactNode }) {
  useEffect(() => {
    uiSound('ui_open');
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && onClose) { uiSound('ui_close'); onClose(); } }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal>
        <header className="modal-h"><h2>{title}</h2>{onClose && <Button variant="plain" icon="close" onClick={onClose} sound="ui_close" aria-label="Kapat" />}</header>
        <div className="modal-b">{children}</div>
        {actions && <footer className="modal-f">{actions}</footer>}
      </div>
    </div>
  );
}

export function Slider({ value, min = 0, max = 1, step = 0.01, onChange, format }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <input type="range" min={min} max={max} step={step} value={value} style={{ '--p': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))} onMouseUp={() => uiSound('ui_toggle')} />
      <output>{format ? format(value) : `${Math.round(pct)}%`}</output>
    </div>
  );
}

export function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button className={`toggle${value ? ' on' : ''}`} role="switch" aria-checked={value} aria-label={label} onClick={() => { uiSound('ui_toggle'); onChange(!value); }}>
      <i />
    </button>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o.id)} className={o.id === value ? 'on' : ''} onClick={() => { if (o.id !== value) { uiSound('ui_toggle'); onChange(o.id); } }}>{o.label}</button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="field" role="group" aria-label={label}><span className="field-l">{label}{hint && <small>{hint}</small>}</span><span className="field-c">{children}</span></div>;
}

export function Bar({ value, max = 1, color, label, thin }: { value: number; max?: number; color?: string; label?: ReactNode; thin?: boolean }) {
  const p = Math.max(0, Math.min(1, value / max));
  return (
    <div className={`bar${thin ? ' thin' : ''}`}>
      <div className="bar-fill" style={{ width: `${p * 100}%`, background: color }} />
      {label !== undefined && <span className="bar-l">{label}</span>}
    </div>
  );
}

export function Spinner({ size = 28 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Yükleniyor" />;
}

export function Coins({ value, size = 16 }: { value: number; size?: number }) {
  return <span className="coins"><Icon name="coin" size={size} color="#ffd23f" />{value.toLocaleString('tr-TR')}</span>;
}

export function RarityTag({ rarity }: { rarity: Rarity }) {
  const n = { common: 'Sıradan', rare: 'Nadir', epic: 'Destansı', legendary: 'Efsanevi' }[rarity];
  return <span className="rarity" style={{ color: RARITY_COLOR[rarity], borderColor: RARITY_COLOR[rarity] }}>{n}</span>;
}

export function RankBadge({ mmr, size = 28, label = true, placement }: { mmr: number; size?: number; label?: boolean; placement?: boolean }) {
  const r = rankFromMmr(mmr);
  if (placement) return <span className="rank-badge dim"><RankIcon id="bronze" color="#6b7099" size={size} />{label && <span>Yerleştirme</span>}</span>;
  return <span className="rank-badge" style={{ color: r.color }}><RankIcon id={r.id} color={r.color} size={size} division={r.division} />{label && <span>{r.label}</span>}</span>;
}

const portraitOk = new Map<string, boolean>();
/** Karakter portresi (assets/ui/portraits/<id>_face.png; vitrin oluşturucusuyla üretildi). */
export function Portrait({ id, kind = 'face', size, className, style }: { id: string; kind?: 'face' | 'full'; size?: number; className?: string; style?: CSSProperties }) {
  const def = getCharacter(id);
  const src = `${ASSET_BASE}ui/portraits/${id}_${kind}.webp`;
  const [ok, setOk] = useState(portraitOk.get(src) ?? true);
  return (
    <div className={`portrait p-${kind}${className ? ` ${className}` : ''}`} style={{ width: size, height: kind === 'face' ? size : undefined, '--c1': def.palette.emissive, '--c2': def.palette.secondary, ...style } as CSSProperties}>
      {ok ? <img src={src} alt={def.name} draggable={false} onError={() => { portraitOk.set(src, false); setOk(false); }} /> : <span className="portrait-fallback">{def.name.slice(0, 2)}</span>}
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t: Toast) => (
        <div key={t.id} className={`toast t-${t.kind}`}>
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}

/** Geri sayım metni (mm:ss) */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}
export const mmss = (sec: number): string => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Asenkron veri yükleme kancası (yeniden yükleme fonksiyonu döner). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    setLoading(true);
    fn().then((d) => { if (alive.current) { setData(d); setError(null); } }).catch((e: Error) => { if (alive.current) setError(e.message === 'Failed to fetch' ? 'Sunucuya ulaşılamadı' : e.message); }).finally(() => { if (alive.current) setLoading(false); });
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, loading, reload: () => setN((x) => x + 1) };
}

export function LoadState({ loading, error, onRetry, children }: { loading: boolean; error: string | null; onRetry?: () => void; children: ReactNode }) {
  if (loading) return <div className="loadstate"><Spinner /></div>;
  if (error) return <div className="loadstate err"><p>{error}</p>{onRetry && <Button onClick={onRetry} icon="replay">Tekrar dene</Button>}</div>;
  return <>{children}</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
