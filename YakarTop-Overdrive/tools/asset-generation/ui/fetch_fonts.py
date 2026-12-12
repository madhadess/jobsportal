"""
Açık lisanslı (SIL Open Font License 1.1) yazı tiplerini indirir ve yerel olarak paketler.
 - Exo 2 (gövde metni), Chakra Petch (başlık/gösterge) — Google Fonts deposundan.
 - Yalnızca Latin + Latin Genişletilmiş alt kümeleri (Türkçe: ç ğ ı İ ö ş ü) tutulur.
 - Lisans metinleri (OFL.txt) yazı tipleriyle birlikte kaydedilir.
Çıktı: assets/ui/fonts/*.woff2, assets/ui/fonts/fonts.css, assets/ui/fonts/LICENSE-*.txt
Kullanım: python3 tools/asset-generation/ui/fetch_fonts.py
"""
import hashlib, json, re, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'assets' / 'ui' / 'fonts'
CSS_URL = 'https://fonts.googleapis.com/css2?family=Exo+2:ital,wght@0,400..800;1,700..900&family=Chakra+Petch:ital,wght@0,600;0,700;1,700&display=swap'
LICENSES = {'Exo2': 'https://raw.githubusercontent.com/google/fonts/main/ofl/exo2/OFL.txt',
            'ChakraPetch': 'https://raw.githubusercontent.com/google/fonts/main/ofl/chakrapetch/OFL.txt'}
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
KEEP = ('U+0000-00FF', 'U+0100-02BA')


def get(url: str) -> bytes:
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=30).read()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    css = get(CSS_URL).decode()
    out, files = [], {}
    for block in re.findall(r'@font-face\s*{[^}]+}', css):
        rng = re.search(r'unicode-range:\s*([^;]+);', block).group(1)
        if not rng.startswith(KEEP):
            continue
        fam = re.search(r"font-family:\s*'([^']+)'", block).group(1)
        style = re.search(r'font-style:\s*(\w+)', block).group(1)
        weight = re.search(r'font-weight:\s*([\d ]+);', block).group(1).strip()
        url = re.search(r'url\((https://[^)]+)\)', block).group(1)
        sub = 'latin' if rng.startswith(KEEP[0]) else 'latin-ext'
        name = f"{fam.replace(' ', '')}-{style}-{weight.replace(' ', '_')}-{sub}.woff2"
        if name not in files:
            data = get(url)
            (OUT / name).write_bytes(data)
            files[name] = {'source': url, 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}
        out.append(block.replace(url, name))
    (OUT / 'fonts.css').write_text('/* Otomatik üretildi: tools/asset-generation/ui/fetch_fonts.py — SIL OFL 1.1 */\n' + '\n'.join(out) + '\n')
    for k, u in LICENSES.items():
        (OUT / f'LICENSE-{k}.txt').write_text(get(u).decode())
    (OUT / 'fonts-manifest.json').write_text(json.dumps({'license': 'SIL Open Font License 1.1', 'files': files}, indent=1))
    print(len(files), 'dosya')


if __name__ == '__main__':
    main()
