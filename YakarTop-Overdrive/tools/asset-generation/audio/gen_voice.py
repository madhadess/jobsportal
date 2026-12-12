"""
YAKAR TOP: OVERDRIVE — karakter seslendirme üretici (Türkçe + İngilizce paket).

Model: Piper 'en_US-libritts_r-medium' (MIT model, LibriTTS-R veri kümesi CC BY 4.0, 904 konuşmacı).
- Her karaktere, ölçülen perde/parlaklık ve Whisper anlaşılırlık puanına göre ayrı bir konuşmacı atanır.
- Türkçe paket: espeak-ng 'tr' fonemleri → modelin bildiği fonemlere eşleme (voicelib.TR_MAP).
  Büyük harfli İngilizce ulti adları (THUNDERSTORM vb.) İngilizce fonemlenir.
- İngilizce paket: lines_en.json çevirileri, doğal İngilizce fonemleme.
- Her replik için 3 çekim üretilir; Whisper ile en düşük karakter hata oranlı (CER) çekim seçilir.
- Hafif karakter işlemesi (EQ, doygunluk, element rengi); anlaşılırlığı bozacak efekt uygulanmaz.

Çıktı: assets/audio/voice/<dil>/<karakter>/<replik>_<n>.ogg|mp3, assets/audio/voice-manifest.json,
       tests/reports/voice-intelligibility.json (ölçülen CER değerleri)
Kullanım: python3 gen_voice.py [--chars rai,kaen] [--langs tr,en] [--takes 3]
"""
from __future__ import annotations

import argparse
import json
import re
import time
from math import gcd
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

import synth as S
from check_voice import cer, transcribe
from voicelib import TurkishVoice

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT = ROOT / 'assets' / 'audio'

# Konuşmacı ataması: select_speakers.py ölçümlerinden (cache/speaker_scores.json) seçildi.
# Kriter: cinsiyet (F0), karakterin tını tanımına uyan perde/parlaklık, düşük CER, karakterler arası ayırt edilebilirlik.
SPEAKERS: dict[str, int] = {}


def load_speakers() -> dict[str, int]:
    p = HERE / 'speaker_assignment.json'
    return {k: int(v['speaker']) for k, v in json.loads(p.read_text()).items()}


def to48k(x: np.ndarray, sr: int) -> np.ndarray:
    g = gcd(sr, S.SR)
    return resample_poly(x, S.SR // g, sr // g)


def is_grunt(text: str) -> bool:
    letters = re.sub(r'[^A-Za-zÇĞİÖŞÜçğıöşü]', '', text)
    return len(letters) <= 4


def clean_text(text: str) -> str:
    t = text.replace('...', ',').replace('…', ',').strip()
    if not re.search(r'[A-Za-zÇĞİÖŞÜçğıöşü]', t):
        return 'Hm!'
    return t


class Voicer:
    def __init__(self):
        self.tv = TurkishVoice()

    def synth(self, text: str, lang: str, speaker: int, ls: float) -> np.ndarray:
        tv = self.tv
        text = clean_text(text)
        if lang == 'en':
            return self._synth_ph(tv.ph.phonemize('en-us', text), speaker, ls)
        # Türkçe: "— BÜYÜK HARF İNGİLİZCE" parçalarını ayır
        parts = re.split(r'\s*[—–-]\s*(?=[A-Z][A-Z ]{3,}[!.]?$)', text)
        out = []
        for i, p in enumerate(parts):
            if i > 0 and p.upper() == p:
                out.append(self._synth_ph(tv.ph.phonemize('en-us', p.title()), speaker, ls * 0.95))
            else:
                out.append(self._synth_ph(tv.phonemes(p), speaker, ls))
        return np.concatenate(out)

    def _synth_ph(self, sents, speaker, ls):
        from piper_tts import SynthesisConfig
        tv = self.tv
        cfg = SynthesisConfig(speaker_id=speaker, length_scale=ls, noise_scale=0.55, noise_w_scale=0.8, normalize_audio=False)
        chunks = []
        for seq in sents:
            seq = [c for c in seq if c in tv.idmap]
            if not seq:
                continue
            a = tv.voice.phoneme_ids_to_audio(tv.voice.phonemes_to_ids(seq), cfg)
            a = a[0] if isinstance(a, tuple) else a
            chunks.append(np.asarray(a, dtype=np.float32).reshape(-1))
            chunks.append(np.zeros(int(tv.sr * 0.07), dtype=np.float32))
        return np.concatenate(chunks) if chunks else np.zeros(100, dtype=np.float32)


def character_fx(x: np.ndarray, info: dict, line: str) -> np.ndarray:
    """48 kHz mono → stereo, hafif tını ve element rengi."""
    timbre = info['voice']['timbre']
    el = info['element']
    x = S.filt(x, 'hp', 80)
    if timbre == 'bright':
        x = S.eq_shelf(x, 0.95, 1.35, 2500)
    elif timbre == 'deep':
        x = S.eq_shelf(x, 1.3, 0.85, 350)
    elif timbre == 'soft':
        x = S.filt(x, 'lp', 7500) * 1.0
    elif timbre == 'husky':
        x = S.filt(x, 'lp', 6500) + S.filt(S.noise(len(x) / S.SR, 'pink'), 'bp', 3000, q=1) * np.abs(x).max() * 0.02 * (np.abs(x) > 0.02)
    elif timbre == 'rough':
        x = S.drive(x * 1.5, 1.6) * 0.8
    elif timbre == 'cool':
        x = S.eq_shelf(x, 1.0, 1.15, 4000)
    # element rengi (düşük karışım)
    if el == 'tech':
        t = np.arange(len(x)) / S.SR
        x = x * 0.85 + x * np.sin(2 * np.pi * 70 * t) * 0.15
    elif el == 'shadow':
        x = x + S.delay_line(S.filt(x, 'hp', 1500), 0.018) * 0.25
    elif el == 'blood':
        x = S.drive(x * 1.2, 1.3)
    st = S.to_stereo(x)
    if line == 'ultimate':
        st = S.reverb(st, 0.75, wet=0.28)
        st = S.to_stereo(S.echo(st.mean(axis=1), 0.19, 0.3, 0.3, 3, 4000))
    elif el in ('spirit', 'light', 'ice'):
        st = S.reverb(st, 0.5, wet=0.12)
    else:
        st = S.reverb(st, 0.3, wet=0.06)
    return st


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--chars', default='')
    ap.add_argument('--langs', default='tr,en')
    ap.add_argument('--takes', type=int, default=3)
    ap.add_argument('--fresh', action='store_true', help='seçilen dillerin önceki kayıt/rapor girdilerini sil')
    a = ap.parse_args()
    data = json.loads((HERE / 'cache' / 'lines_tr.json').read_text())
    en = json.loads((HERE / 'lines_en.json').read_text())
    spk = load_speakers()
    chars = a.chars.split(',') if a.chars else list(data)
    langs = a.langs.split(',')
    v = Voicer()
    mpath = OUT / 'voice-manifest.json'
    manifest = json.loads(mpath.read_text()) if mpath.exists() else {'generator': 'tools/asset-generation/audio/gen_voice.py', 'model': 'piper en_US-libritts_r-medium (MIT) / LibriTTS-R (CC BY 4.0)', 'packs': {}}
    rpath = ROOT / 'tests' / 'reports' / 'voice-intelligibility.json'
    report = json.loads(rpath.read_text()) if rpath.exists() else {'method': 'faster-whisper small (int8, CPU), dil zorlamalı transkripsiyon; CER = karakter düzeyi Levenshtein / referans uzunluğu', 'lines': {}}
    t0 = time.time()
    for lang in langs:
        if a.fresh:
            manifest['packs'].pop(lang, None)
            report['lines'] = {k: r for k, r in report['lines'].items() if not k.startswith(lang + '/')}
        pack = manifest['packs'].setdefault(lang, {})
        for cid in chars:
            info = data[cid]
            src = info['lines'] if lang == 'tr' else en[cid]
            speaker = spk[cid]
            rate = info['voice']['rate']
            base_ls = 1.12 / (rate ** 0.5) if lang == 'tr' else 1.0 / (rate ** 0.5)
            cpack = pack.setdefault(cid, {'speaker': speaker, 'lines': {}})
            cpack['speaker'] = speaker
            for line, texts in src.items():
                files = []
                for i, text in enumerate(texts):
                    grunt = is_grunt(text)
                    takes = 1 if grunt else a.takes
                    best, best_c, best_h = None, 9.0, ''
                    for k in range(takes):
                        ls = base_ls * (1.0, 1.06, 0.95)[k % 3]
                        audio = v.synth(text, lang, speaker, ls)
                        if grunt:
                            best, best_c, best_h = audio, -1.0, ''
                            break
                        h = transcribe(audio, v.tv.sr, lang)
                        c = cer(text, h)
                        if c < best_c:
                            best, best_c, best_h = audio, c, h
                        if c <= 0.05:
                            break
                    x = to48k(best, v.tv.sr)
                    x = S.trim(x, -50)
                    st = character_fx(x, info, line)
                    st = S.fade(st, 0.003, 0.03)
                    st = S.loudness_normalize(st, -18.0, -1.0)
                    name = f'{line}_{i + 1}'
                    wav = HERE / 'cache' / 'voice' / lang / cid / f'{name}.wav'
                    S.write_wav(wav, st)
                    S.encode(wav, OUT / 'voice' / lang / cid / name, kbps_mp3=96, ogg_q=3)
                    files.append({'file': f'voice/{lang}/{cid}/{name}', 'text': text, 'durationSec': round(len(st) / S.SR, 2)})
                    report['lines'][f'{lang}/{cid}/{name}'] = {'text': text, 'heard': best_h, 'cer': None if grunt else round(best_c, 3), 'grunt': grunt}
                    print(f'  [{lang}] {cid:6s} {name:12s} cer={"  -  " if grunt else f"{best_c:.2f}"}  {text}  =>  {best_h}', flush=True)
                cpack['lines'][line] = files
            mpath.write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
            rpath.parent.mkdir(parents=True, exist_ok=True)
            rpath.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    # özet
    for lang in ('tr', 'en'):
        vals = [r['cer'] for k, r in report['lines'].items() if k.startswith(lang + '/') and r['cer'] is not None]
        if vals:
            report[f'summary_{lang}'] = {'lines': len(vals), 'meanCER': round(float(np.mean(vals)), 3), 'medianCER': round(float(np.median(vals)), 3),
                                         'under0.2': round(float(np.mean(np.array(vals) < 0.2)), 3)}
    rpath.parent.mkdir(parents=True, exist_ok=True)
    rpath.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print('özet:', {k: v for k, v in report.items() if k.startswith('summary')}, f'{time.time() - t0:.0f}s')


if __name__ == '__main__':
    main()
