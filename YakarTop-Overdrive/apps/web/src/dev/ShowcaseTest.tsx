import { useEffect, useRef } from 'react';
import { CharacterShowcase } from '@yt/game-engine/render';

/**
 * Geliştirici vitrin sayfası: ?dev=showcase&chars=rai,kaen&focus=full|bust|face&pose=idle|victory|intro&yaw=0.35&transparent=1
 * Karakter kalitesini kontrol etmek ve portre/yükleme ekranı görselleri üretmek için (window.__yt).
 */
export function ShowcaseTest() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const chars = (q.get('chars') ?? 'rai').split(',').filter(Boolean);
    const transparent = q.get('transparent') === '1';
    const sc = new CharacterShowcase(canvas.current!, { transparent, preserveDrawingBuffer: true, bloom: q.get('bloom') !== '0' });
    sc.focus = (q.get('focus') ?? 'full') as 'full' | 'bust' | 'face';
    sc.yaw = sc.targetYaw = Number(q.get('yaw') ?? 0.35);
    let ready = false, raf = 0, last = performance.now();
    const resize = () => sc.resize(innerWidth, innerHeight, 1);
    resize();
    void sc.show(chars, (q.get('pose') ?? 'idle') as 'idle').then(() => { ready = true; });
    const loop = () => { const now = performance.now(); sc.render(Math.min(0.1, (now - last) / 1000)); last = now; raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    (window as unknown as Record<string, unknown>).__yt = { sc, ready: () => ready, stats: () => null, show: async (ids: string[], pose = 'idle') => { ready = false; await sc.show(ids, pose as 'idle'); ready = true; } };
    window.addEventListener('resize', resize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); sc.dispose(); };
  }, []);
  return <canvas ref={canvas} style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', display: 'block', background: 'transparent' }} />;
}
