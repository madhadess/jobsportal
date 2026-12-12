"""Anlaşılırlık ölçümü: üretilen Türkçe replikleri Whisper (faster-whisper, 'small', CPU int8) ile
yazıya döker ve hedef metinle karakter hata oranını (CER) hesaplar. Ses dosyası yolu veya numpy dizisi alır."""
from __future__ import annotations
import re, unicodedata
from functools import lru_cache
import numpy as np

def norm(s: str) -> str:
    s = s.replace('İ', 'i').replace('I', 'ı').lower()
    s = unicodedata.normalize('NFC', s)
    s = re.sub(r"[^a-zçğıöşü ]", ' ', s)
    return re.sub(r'\s+', ' ', s).strip()

def cer(ref: str, hyp: str) -> float:
    r, h = norm(ref), norm(hyp)
    if not r:
        return 0.0
    d = list(range(len(h) + 1))
    for i, rc in enumerate(r, 1):
        prev, d[0] = d[0], i
        for j, hc in enumerate(h, 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (rc != hc))
            prev, d[j] = d[j], cur
    return d[len(h)] / len(r)

@lru_cache(1)
def model(size: str = 'small'):
    from faster_whisper import WhisperModel
    import os
    return WhisperModel(size, device='cpu', compute_type='int8', cpu_threads=os.cpu_count() or 4)

def transcribe(audio: np.ndarray, sr: int, lang: str = 'tr') -> str:
    if sr != 16000:
        from scipy.signal import resample_poly
        from math import gcd
        g = gcd(sr, 16000)
        audio = resample_poly(audio, 16000 // g, sr // g)
    segs, _ = model().transcribe(audio.astype(np.float32), language=lang, beam_size=2, vad_filter=False, condition_on_previous_text=False)
    return ' '.join(s.text for s in segs).strip()
