"""
Piper TTS (LibriTTS-R çok konuşmacılı İngilizce model) ile Türkçe replik sentezi.

Model İngilizce eğitildiği için Türkçe metin espeak-ng 'tr' ile fonemlere çevrilir ve modelin
eğitimde gördüğü en yakın fonemlere eşlenir (ü→u, ö→ɜ, ı→ə, ğ→uzatma ...). Sonuç hafif aksanlı
ama anlaşılır Türkçedir; anlaşılırlık Whisper ile ölçülür (check_voice.py).
"""
from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np

warnings.filterwarnings('ignore')
from piper_tts import PiperVoice, SynthesisConfig  # noqa: E402
from piper_tts.phonemize_espeak import EspeakPhonemizer  # noqa: E402
from piper_tts.voice import ESPEAK_DATA_DIR  # noqa: E402

HERE = Path(__file__).resolve().parent
MODEL = HERE / 'models' / 'en_US-libritts_r-medium.onnx'

# Türkçeye özgü fonemler → İngilizce modelin eğitimde gördüğü karşılıklar
TR_MAP = {
    # Whisper CER A/B testiyle seçildi (12 replik x 2 konuşmacı; ortalama CER 0.56 → 0.40)
    'a': 'ɑ', 'e': 'ɛ', 'o': 'ɔ', 'ɯ': 'ɪ', 'ɣ': '', 'ɾ': 'ɹ', 'r': 'ɹ',
    'y': 'u', 'ø': 'ɜ', 'œ': 'ɜ', 'ɟ': 'ɡ', 'c': 'k', 'ɫ': 'l', 'β': 'v', 'ç': 'h',
}


class TurkishVoice:
    def __init__(self, model: Path = MODEL):
        self.voice = PiperVoice.load(str(model))
        self.cfg = json.loads(Path(str(model) + '.json').read_text())
        self.idmap = self.cfg['phoneme_id_map']
        self.sr = self.cfg['audio']['sample_rate']
        self.ph = EspeakPhonemizer(ESPEAK_DATA_DIR)
        self.unknown: set[str] = set()

    def phonemes(self, text: str) -> list[list[str]]:
        sents = self.ph.phonemize('tr', text)
        out = []
        for s in sents:
            seq = []
            for p in s:
                q = TR_MAP.get(p, p)
                for c in q:
                    if c in self.idmap:
                        seq.append(c)
                    else:
                        self.unknown.add(c)
            out.append(seq)
        return out

    def synth(self, text: str, speaker: int, length_scale: float = 1.0, noise_scale: float = 0.6, noise_w: float = 0.8) -> np.ndarray:
        cfg = SynthesisConfig(speaker_id=speaker, length_scale=length_scale, noise_scale=noise_scale, noise_w_scale=noise_w, normalize_audio=False)
        chunks = []
        for seq in self.phonemes(text):
            if not seq:
                continue
            ids = self.voice.phonemes_to_ids(seq)
            a = self.voice.phoneme_ids_to_audio(ids, cfg)
            a = a[0] if isinstance(a, tuple) else a
            chunks.append(np.asarray(a, dtype=np.float32).reshape(-1))
            chunks.append(np.zeros(int(self.sr * 0.08), dtype=np.float32))
        return np.concatenate(chunks) if chunks else np.zeros(1, dtype=np.float32)


def f0_track(x: np.ndarray, sr: int, fmin: float = 65, fmax: float = 420) -> np.ndarray:
    """Basit normalize otokorelasyon perde izleyici; sesli çerçevelerin F0 değerleri."""
    frame, hop = int(sr * 0.04), int(sr * 0.01)
    lo, hi = int(sr / fmax), int(sr / fmin)
    vals = []
    rms_all = np.sqrt(np.mean(x ** 2)) + 1e-9
    for i in range(0, len(x) - frame - hi, hop):
        f = x[i:i + frame + hi]
        if np.sqrt(np.mean(f[:frame] ** 2)) < rms_all * 0.5:
            continue
        a = f[:frame]
        best, bl = 0.0, 0
        e0 = np.dot(a, a)
        for lag in range(lo, hi):
            b = f[lag:lag + frame]
            r = np.dot(a, b) / (np.sqrt(e0 * np.dot(b, b)) + 1e-9)
            if r > best:
                best, bl = r, lag
        if best > 0.75:
            vals.append(sr / bl)
    return np.array(vals)


def centroid(x: np.ndarray, sr: int) -> float:
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    f = np.fft.rfftfreq(len(x), 1 / sr)
    return float((spec * f).sum() / (spec.sum() + 1e-9))
