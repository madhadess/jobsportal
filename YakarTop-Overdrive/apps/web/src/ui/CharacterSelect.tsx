import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { CHARACTERS, getCharacter, type CharacterDef } from '@yt/shared';
import { Portrait, Bar } from './components';
import { AbilityIcon, PassiveIcon, ElementIcon, ELEMENT_NAME } from './icons';
import { ShowcaseCanvas } from './ShowcaseCanvas';
import { keyLabel } from '../game/input';
import { getState } from './store';
import { audio, uiSound } from './services';

const STAT_LABEL: [keyof CharacterDef['stats'], string][] = [
  ['speedMul', 'Hız'], ['throwPowerMul', 'Atış gücü'], ['chargeRateMul', 'Şarj hızı'], ['catchRadiusMul', 'Yakalama'], ['energyRegenMul', 'Enerji'], ['dashMul', 'Atılma'],
];

export function slotKey(slot: number): string {
  const b = getState().settings.input.bindings.keys;
  const k = [b.Ab1, b.Ab2, b.Ab3, b.Ult][slot]?.[0];
  return k ? keyLabel(k) : ['Q', 'E', 'F', 'R'][slot]!;
}

/** Karakter bilgi paneli: rol, element, zorluk, istatistikler, pasif ve 4 yetenek. */
export function CharacterInfo({ id, compact = false }: { id: string; compact?: boolean }) {
  const c = getCharacter(id);
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="row" style={{ gap: 8, color: c.palette.emissive }}><ElementIcon el={c.element} size={22} /><b style={{ fontFamily: 'var(--display)', letterSpacing: 1 }}>{ELEMENT_NAME[c.element]} · {c.role}</b></span>
        <span className="row small dim" title="Zorluk">Zorluk <span className="diff">{[1, 2, 3].map((d) => <i key={d} className={d <= c.difficulty ? 'on' : ''} />)}</span></span>
      </div>
      {!compact && (
        <div className="col" style={{ gap: 5 }}>
          {STAT_LABEL.map(([k, l]) => (
            <div className="stat-row" key={k}><span>{l}</span><Bar value={c.stats[k] - 0.7} max={0.6} thin color={c.palette.emissive} /><b>{Math.round(c.stats[k] * 100)}</b></div>
          ))}
        </div>
      )}
      <div className="ab">
        <PassiveIcon el={c.element} size={48} />
        <div><h4>{c.passive.name} <kbd>PASİF</kbd></h4><p>{c.passive.description}</p></div>
      </div>
      <div className="ab-list">
        {c.abilities.map((a) => (
          <div className="ab" key={a.id}>
            <AbilityIcon ability={a} size={48} />
            <div>
              <h4>{a.name} <kbd>{slotKey(a.slot)}</kbd>{a.slot === 3 && <kbd style={{ background: 'rgba(255,210,63,.3)' }}>ULTİ</kbd>}</h4>
              <p>{a.description}</p>
              {!compact && <div className="meta"><span>Bekleme {a.cooldownSec} sn</span>{a.energyCost > 0 && <span>Enerji {a.energyCost}</span>}{a.hpCost ? <span>Can {a.hpCost}</span> : null}{a.damage > 0 && <span>Hasar {a.damage}</span>}{a.range > 0 && <span>Menzil {a.range} m</span>}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface CharacterSelectProps {
  picked: string;
  onPick: (id: string) => void;
  locked: boolean;
  unavailable?: Record<string, string>;    // karakter → neden (ör. takım arkadaşı seçti)
  title: ReactNode;
  timer?: number | null;
  left: ReactNode;
  actions: ReactNode;
}

export function CharacterSelect({ picked, onPick, locked, unavailable = {}, title, timer, left, actions }: CharacterSelectProps) {
  const c = getCharacter(picked);
  useEffect(() => {
    // seçim sesi + karakter seçim repliği
    if (!audio.ctx) return;
    audio.speak(picked, 'select', { priority: 1, who: c.name });
  }, [picked, c.name]);
  return (
    <div className="select" style={{ '--c1': c.palette.emissive } as CSSProperties}>
      <aside className="select-left">{left}</aside>
      <div className="select-center">
        <ShowcaseCanvas chars={[picked]} pose={locked ? 'victory' : 'idle'} focus="full" yaw={0.3} />
        <div className="select-top">
          <h2>{title}</h2>
          {timer != null && <div className={`timer${timer <= 10 ? ' low' : ''}`}>{Math.max(0, Math.ceil(timer))}</div>}
        </div>
        <div className="char-name"><h1>{c.name}</h1><p>{c.title}</p></div>
        <div className="char-grid">
          {CHARACTERS.map((ch) => {
            const why = unavailable[ch.id];
            return (
              <button key={ch.id} className={`char-tile${ch.id === picked ? ' on' : ''}`} disabled={locked || (!!why && ch.id !== picked)} title={why ? `${ch.name} — ${why}` : `${ch.name} · ${ch.title}`}
                onMouseEnter={() => uiSound('ui_hover')} onClick={() => { if (ch.id !== picked) { uiSound('ui_select_char'); onPick(ch.id); } }}>
                <Portrait id={ch.id} />
                {why && <span className="taken">{why}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <aside className="select-right">
        <CharacterInfo id={picked} />
        <div className="col" style={{ marginTop: 'auto', paddingTop: 10 }}>{actions}</div>
      </aside>
    </div>
  );
}
