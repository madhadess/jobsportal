"""
Karakter portreleri: oyunun kendi vitrin oluşturucusuyla (CharacterShowcase, portre modu) şeffaf arka planlı çekim yapar,
kırpar/küçültür ve WebP olarak kaydeder.
 - <id>_face.webp (512×512): baş kemiğini takip eden yakın plan, bekleme pozu
 - <id>_full.webp (576×768): tam boy zafer pozu (karakter kartları ve seçim ekranı)
Gereksinim: çalışan bir web önizleme sunucusu (pnpm --filter @yt/web build && vite preview --port 4173) ve Playwright.
Kullanım: python3 tools/asset-generation/ui/portraits.py [--url http://localhost:4173]
"""
import argparse, json, subprocess
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
TMP = ROOT / 'renders' / 'tmp' / 'portraits'
OUT = ROOT / 'assets' / 'ui' / 'portraits'
IDS = ['rai', 'kaen', 'yuki', 'kage', 'akari', 'goran', 'sora', 'ren', 'mika', 'zen', 'oni', 'nami']


def capture(url: str, query: str, prefix: str, size: str, pose: str, interval: float):
    each = f'window.__yt.show([{json.dumps(IDS)}[$i]], "{pose}")'
    subprocess.run(['node', str(ROOT / 'tools/render-check/capture.mjs'), f'{url}/?dev=showcase&chars=rai&portrait=1&{query}', str(TMP / prefix),
                    '--size', size, '--wait', '2', '--shots', str(len(IDS)), '--interval', str(interval), '--transparent', '--each', each], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', default='http://localhost:4173')
    ap.add_argument('--skip-capture', action='store_true')
    a = ap.parse_args()
    TMP.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    if not a.skip_capture:
        capture(a.url, 'yaw=0.2&hd=1.3&hdy=-0.03', 'face', '1024x1024', 'idle', 1.2)
        capture(a.url, 'yaw=0.3&hd=3.4&hdy=-0.5', 'bust', '768x1024', 'victory', 2.5)
    for i, cid in enumerate(IDS):
        Image.open(TMP / f'face_{i}.png').convert('RGBA').resize((512, 512), Image.LANCZOS).save(OUT / f'{cid}_face.webp', 'WEBP', quality=88, method=6)
        Image.open(TMP / f'bust_{i}.png').convert('RGBA').resize((576, 768), Image.LANCZOS).save(OUT / f'{cid}_full.webp', 'WEBP', quality=86, method=6)
    print('tamam:', len(IDS) * 2, 'portre →', OUT)


if __name__ == '__main__':
    main()
