#!/usr/bin/env python3
"""
Seslendirme için kullanılan açık lisanslı TTS modelini indirir ve SHA-256 ile doğrular.
Modeller depoya girmez (.gitignore); bu betik aynı dosyaları yeniden üretilebilir şekilde getirir.

  Piper en_US-libritts_r-medium  — model kodu/ağırlık: MIT (rhasspy/piper-voices), eğitim verisi LibriTTS-R: CC BY 4.0
  faster-whisper "small"          — yalnızca anlaşılırlık ölçümü (check_voice.py) için; ilk kullanımda
                                    huggingface.co/Systran/faster-whisper-small adresinden otomatik iner (MIT).
Kullanım: python3 tools/asset-generation/audio/fetch_models.py
"""
import hashlib
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = HERE / 'models'
BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/'
FILES = {
    'en_US-libritts_r-medium.onnx': ('10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195', 78580914),
    'en_US-libritts_r-medium.onnx.json': ('b471dc60d2d8335e819c393d196d6fbf792817f40051257b269878505bc9afb3', 20123),
}


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    MODELS.mkdir(parents=True, exist_ok=True)
    ok = True
    for name, (digest, size) in FILES.items():
        dst = MODELS / name
        if dst.exists() and dst.stat().st_size == size and sha256(dst) == digest:
            print(f'✔ {name} (önbellekte, doğrulandı)')
            continue
        print(f'↓ {name} indiriliyor…')
        tmp = dst.with_suffix(dst.suffix + '.part')
        urllib.request.urlretrieve(BASE + name, tmp)
        got = sha256(tmp)
        if got != digest:
            tmp.unlink(missing_ok=True)
            print(f'✘ {name}: SHA-256 uyuşmuyor ({got})', file=sys.stderr)
            ok = False
            continue
        tmp.replace(dst)
        print(f'✔ {name} ({dst.stat().st_size} bayt, SHA-256 doğrulandı)')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
