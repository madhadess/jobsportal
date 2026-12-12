import { useEffect, useRef } from 'react';
import { CharacterShowcase } from '@yt/game-engine/render';
import { ASSET_BASE } from './services';

type Pose = 'idle' | 'victory' | 'emote' | 'intro' | 'defeat';

/**
 * 3D karakter vitrini (gerçek zamanlı toon render). Fareyle sürükleyerek döndürülebilir.
 * Sekme görünmezken render durur; bileşen kaldırılınca WebGL bağlamı serbest bırakılır.
 */
export function ShowcaseCanvas({ chars, pose = 'idle', focus = 'full', autoRotate = 0, yaw = 0.35, className, interactive = true, quality = 1 }: {
  chars: string[]; pose?: Pose; focus?: 'full' | 'bust' | 'face'; autoRotate?: number; yaw?: number; className?: string; interactive?: boolean; quality?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const scRef = useRef<CharacterShowcase | null>(null);
  const key = chars.join(',');

  useEffect(() => {
    // Her bağlama için yeni tuval: kaldırılınca bağlam zorla serbest bırakılır (StrictMode çift bağlamada da güvenli)
    const c = document.createElement('canvas');
    c.style.cssText = `position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;${interactive ? 'cursor:grab;' : ''}`;
    host.current!.appendChild(c);
    let sc: CharacterShowcase;
    try {
      sc = new CharacterShowcase(c, { assetBase: `${ASSET_BASE}characters/`, msaa: quality >= 1 ? 4 : 0, bloom: true });
    } catch { c.remove(); return; } // WebGL yok: vitrin gösterilmez
    scRef.current = sc;
    sc.yaw = sc.targetYaw = yaw;
    let raf = 0, last = performance.now(), visible = true;
    const resize = () => { const r = c.getBoundingClientRect(); sc.resize(Math.max(1, r.width), Math.max(1, r.height), Math.min(2, (window.devicePixelRatio || 1) * quality)); };
    const ro = new ResizeObserver(resize);
    ro.observe(c);
    resize();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (visible) sc.render(dt);
    };
    raf = requestAnimationFrame(loop);
    const vis = () => { visible = document.visibilityState === 'visible'; };
    document.addEventListener('visibilitychange', vis);
    // sürükleyerek döndürme
    let drag: number | null = null;
    const down = (e: PointerEvent) => { if (!interactive) return; drag = e.clientX; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (drag === null) return; sc.targetYaw += (e.clientX - drag) * 0.012; drag = e.clientX; };
    const up = () => { drag = null; };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', vis);
      sc.dispose();
      sc.renderer.forceContextLoss();
      c.remove();
      scRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { const sc = scRef.current; if (sc) { sc.focus = focus; sc.autoRotate = autoRotate; } }, [focus, autoRotate]);
  useEffect(() => { const sc = scRef.current; if (sc && chars.length) void sc.show(chars, pose); }, [key, pose]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className={className} style={{ position: 'absolute', inset: 0 }} />;
}
