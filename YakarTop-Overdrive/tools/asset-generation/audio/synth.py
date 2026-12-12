"""
YAKAR TOP: OVERDRIVE — çevrimdışı ses sentez kütüphanesi (numpy + scipy).

Tüm efektler, müzik ve ortam sesleri bu modüldeki ilkel öğelerle sıfırdan üretilir:
osilatörler (aşırı örneklemeli bant sınırlı saw/kare), FM, Karplus-Strong, gürültü renkleri,
zarflar, zamanla değişen filtreler, distorsiyon, chorus, Schroeder/Freeverb tarzı yankı,
stereo yerleştirme ve normalizasyon. Harici örnek (sample) kullanılmaz.
"""
from __future__ import annotations

import math
import subprocess
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
_rng = np.random.default_rng(1)


def seed(s: int) -> None:
    global _rng
    _rng = np.random.default_rng(s)


def rng() -> np.random.Generator:
    return _rng


def n_samples(dur: float) -> int:
    return max(1, int(round(dur * SR)))


def tvec(dur: float) -> np.ndarray:
    return np.arange(n_samples(dur)) / SR


def as_curve(v, n: int) -> np.ndarray:
    """Sabit veya (zaman, değer) noktalarından n uzunlukta eğri üretir."""
    if isinstance(v, (int, float)):
        return np.full(n, float(v))
    v = np.asarray(v, dtype=float)
    if v.ndim == 1 and len(v) == n:
        return v
    pts = np.asarray(v, dtype=float).reshape(-1, 2)
    t = np.arange(n) / SR
    return np.interp(t, pts[:, 0], pts[:, 1])


def exp_curve(a: float, b: float, n: int, k: float = 4.0) -> np.ndarray:
    """a→b üstel geçiş (frekans süpürmeleri için doğal)."""
    x = np.linspace(0, 1, n)
    if a > 0 and b > 0:
        return a * (b / a) ** (x ** (1 / max(0.2, k / 4)))
    return a + (b - a) * x


# ---------------------------------------------------------------- osilatörler

def phase_from_freq(freq: np.ndarray, sr: int = SR, phase0: float = 0.0) -> np.ndarray:
    return phase0 + np.cumsum(freq) / sr


def osc(kind: str, freq, dur: float, phase0: float = 0.0, pw: float = 0.5) -> np.ndarray:
    """Bant sınırlı osilatör. saw/square/tri 4x aşırı örnekleme + polifaz decimation ile aliasing'i bastırır."""
    n = n_samples(dur)
    if kind == 'sine':
        f = as_curve(freq, n)
        return np.sin(2 * np.pi * phase_from_freq(f, SR, phase0))
    os_ = 4
    f = np.repeat(as_curve(freq, n), os_)
    ph = phase_from_freq(f, SR * os_, phase0) % 1.0
    if kind == 'saw':
        x = 2 * ph - 1
    elif kind == 'square':
        x = np.where(ph < pw, 1.0, -1.0)
    elif kind == 'tri':
        x = 4 * np.abs(ph - 0.5) - 1
    else:
        raise ValueError(kind)
    y = signal.resample_poly(x, 1, os_)
    return y[:n]


def supersaw(freq, dur: float, voices: int = 7, detune: float = 0.18, mix: float = 0.75) -> np.ndarray:
    """Ayrık ayarlı çoklu saw (trance/synthwave pad ve lead dokusu)."""
    n = n_samples(dur)
    f = as_curve(freq, n)
    out = np.zeros(n)
    offs = np.linspace(-1, 1, voices)
    for i, o in enumerate(offs):
        cents = o * detune * 100 * (0.6 + 0.4 * abs(o))
        g = 1.0 if i == voices // 2 else mix
        out += g * osc('saw', f * 2 ** (cents / 1200), dur, phase0=_rng.random())
    return out / (1 + mix * (voices - 1)) * 1.6


def fm(carrier, ratio: float, index, dur: float, feedback: float = 0.0) -> np.ndarray:
    """İki operatörlü FM (çan, metal, elektrikli piyano, bas)."""
    n = n_samples(dur)
    fc = as_curve(carrier, n)
    idx = as_curve(index, n)
    mph = phase_from_freq(fc * ratio)
    mod = np.sin(2 * np.pi * mph)
    if feedback:
        mod = np.sin(2 * np.pi * mph + feedback * mod)
    return np.sin(2 * np.pi * phase_from_freq(fc) + idx * mod)


def karplus(freq: float, dur: float, decay: float = 0.996, bright: float = 0.5) -> np.ndarray:
    """Karplus-Strong tel (koto/harp/pluck)."""
    n = n_samples(dur)
    period = max(2, int(SR / freq))
    buf = _rng.uniform(-1, 1, period)
    # parlaklık: başlangıç gürültüsünü yumuşat
    if bright < 1:
        b, a = signal.butter(1, min(0.99, 0.05 + bright * 0.9))
        buf = signal.lfilter(b, a, buf)
    out = np.empty(n)
    # vektörel: blok blok ilerle (her blok bir periyot)
    cur = buf.copy()
    pos = 0
    while pos < n:
        m = min(period, n - pos)
        out[pos:pos + m] = cur[:m]
        nxt = decay * 0.5 * (cur + np.roll(cur, -1))
        cur = nxt
        pos += m
    return out


# ---------------------------------------------------------------- gürültü

def noise(dur: float, color: str = 'white') -> np.ndarray:
    n = n_samples(dur)
    w = _rng.standard_normal(n)
    if color == 'white':
        return w / 3
    if color == 'pink':
        b = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
        a = [1, -2.494956002, 2.017265875, -0.522189400]
        return signal.lfilter(b, a, w) / 0.6 / 3
    if color == 'brown':
        y = np.cumsum(w)
        y = signal.lfilter([1, -1], [1, -0.995], y)
        return y / (np.max(np.abs(y)) + 1e-9)
    raise ValueError(color)


# ---------------------------------------------------------------- zarflar

def adsr(dur: float, a: float = 0.005, d: float = 0.1, s: float = 0.7, r: float = 0.1, curve: float = 3.0) -> np.ndarray:
    n = n_samples(dur)
    na, nd, nr = n_samples(a), n_samples(d), n_samples(r)
    ns = max(0, n - na - nd - nr)
    att = np.linspace(0, 1, na) ** 0.8
    dec = s + (1 - s) * np.exp(-curve * np.linspace(0, 1, nd))
    sus = np.full(ns, s)
    rel = s * np.exp(-curve * 1.5 * np.linspace(0, 1, nr))
    e = np.concatenate([att, dec, sus, rel])
    if len(e) < n:
        e = np.pad(e, (0, n - len(e)))
    return e[:n]


def perc(dur: float, a: float = 0.002, k: float = 8.0) -> np.ndarray:
    """Vurmalı zarf: hızlı atak + üstel sönüm (k: süre başına sönüm hızı)."""
    n = n_samples(dur)
    t = np.arange(n) / n
    na = n_samples(a)
    e = np.exp(-k * t)
    if na > 1:
        e[:na] *= np.linspace(0, 1, na)
    return e


def fade(x: np.ndarray, fin: float = 0.002, fout: float = 0.01) -> np.ndarray:
    x = x.copy()
    a, b = n_samples(fin), n_samples(fout)
    if a > 1:
        x[:a] *= np.linspace(0, 1, a)[:, None] if x.ndim == 2 else np.linspace(0, 1, a)
    if b > 1:
        x[-b:] *= np.linspace(1, 0, b)[:, None] if x.ndim == 2 else np.linspace(1, 0, b)
    return x


# ---------------------------------------------------------------- filtreler

def _sos(kind: str, fc, q: float = 0.707):
    fc = float(np.clip(fc, 20, SR * 0.45))
    if kind in ('lp', 'hp'):
        return signal.butter(2, fc, btype='low' if kind == 'lp' else 'high', fs=SR, output='sos')
    if kind == 'bp':
        bw = fc / max(0.3, q)
        lo, hi = max(20, fc - bw / 2), min(SR * 0.45, fc + bw / 2)
        return signal.butter(1, [lo, hi], btype='band', fs=SR, output='sos')
    raise ValueError(kind)


def filt(x: np.ndarray, kind: str, fc, q: float = 0.707, order: int = 1) -> np.ndarray:
    """Sabit veya zamanla değişen (eğri) filtre. Değişkense 128 örneklik bloklarla durum korunarak işlenir."""
    if isinstance(fc, (int, float)):
        sos = _sos(kind, fc, q)
        y = x
        for _ in range(order):
            y = signal.sosfilt(sos, y, axis=0)
        return y
    curve = as_curve(fc, len(x))
    y = np.zeros_like(x)
    blk = 128
    zi = None
    for i in range(0, len(x), blk):
        sos = _sos(kind, curve[i], q)
        if zi is None:
            zi = np.zeros((sos.shape[0], 2) + x.shape[1:])
        seg, zi = signal.sosfilt(sos, x[i:i + blk], axis=0, zi=zi)
        y[i:i + blk] = seg
    if order > 1:
        return filt(y, kind, fc, q, order - 1)
    return y


def resonant_lp(x: np.ndarray, fc, res: float = 0.6) -> np.ndarray:
    """Rezonanslı alçak geçiren (synth bas/lead 'acid' rengi): LP + aynı frekansta dar bant vurgusu."""
    lp = filt(x, 'lp', fc, order=2)
    bp = filt(x, 'bp', fc, q=4 + res * 10)
    return lp + bp * res * 1.2


def eq_shelf(x: np.ndarray, low_gain: float = 1.0, high_gain: float = 1.0, split: float = 600) -> np.ndarray:
    lo = filt(x, 'lp', split)
    hi = x - lo
    return lo * low_gain + hi * high_gain


# ---------------------------------------------------------------- efektler

def drive(x: np.ndarray, amount: float = 2.0) -> np.ndarray:
    return np.tanh(x * amount) / np.tanh(amount)


def bitcrush(x: np.ndarray, bits: int = 8, down: int = 1) -> np.ndarray:
    q = 2 ** (bits - 1)
    y = np.round(x * q) / q
    if down > 1:
        y = np.repeat(y[::down], down, axis=0)[:len(x)]
    return y


def delay_line(x: np.ndarray, d) -> np.ndarray:
    """Kesirli, zamanla değişebilen gecikme (saniye)."""
    n = len(x)
    dd = as_curve(d, n) * SR
    idx = np.arange(n) - dd
    return np.interp(idx, np.arange(n), x, left=0.0, right=0.0)


def echo(x: np.ndarray, t: float = 0.25, fb: float = 0.35, mix: float = 0.3, taps: int = 6, damp: float = 4000) -> np.ndarray:
    y = x.copy()
    d = n_samples(t)
    cur = x
    for i in range(1, taps + 1):
        cur = filt(np.concatenate([np.zeros(d), cur[:-d]]) if d < len(cur) else np.zeros_like(cur), 'lp', damp)
        y = y + cur * (fb ** i) * mix / fb
    return y


def chorus(x: np.ndarray, depth: float = 0.003, rate: float = 0.8, mix: float = 0.5) -> np.ndarray:
    """Mono → stereo chorus."""
    n = len(x)
    t = np.arange(n) / SR
    l = delay_line(x, 0.012 + depth * np.sin(2 * np.pi * rate * t))
    r = delay_line(x, 0.014 + depth * np.sin(2 * np.pi * rate * t + 1.9))
    return np.stack([x * (1 - mix) + l * mix, x * (1 - mix) + r * mix], axis=1)


def _comb(x, d, g, damp):
    """Sönümlü geri beslemeli tarak: y[n] = x[n] + g * lp(y)[n-d]. d uzunluklu bloklarla vektörel (O(N))."""
    n = len(x)
    y = np.zeros(n)
    b, a = [1 - damp], [1, -damp]
    zi = np.zeros(1)
    prev_lp = np.zeros(d)
    for s0 in range(0, n, d):
        m = min(d, n - s0)
        y[s0:s0 + m] = x[s0:s0 + m] + g * prev_lp[:m]
        prev_lp, zi = signal.lfilter(b, a, np.pad(y[s0:s0 + m], (0, d - m)), zi=zi)
    return y


def _allpass(x, d, g=0.5):
    """Schroeder tüm geçiren: y[n] = -g x[n] + x[n-d] + g y[n-d] (blok vektörel)."""
    n = len(x)
    y = np.zeros(n)
    px = np.zeros(d)
    py = np.zeros(d)
    for s0 in range(0, n, d):
        m = min(d, n - s0)
        xb = x[s0:s0 + m]
        y[s0:s0 + m] = -g * xb + px[:m] + g * py[:m]
        px = np.pad(xb, (0, d - m))
        py = np.pad(y[s0:s0 + m], (0, d - m))
    return y


def reverb(x: np.ndarray, size: float = 0.8, damp: float = 0.35, wet: float = 0.3, width: float = 1.0, predelay: float = 0.01) -> np.ndarray:
    """Freeverb tarzı stereo yankı. Girdi mono veya stereo; çıktı stereo."""
    mono = x.mean(axis=1) if x.ndim == 2 else x
    pd = n_samples(predelay)
    src = np.concatenate([np.zeros(pd), mono])[:len(mono)] * 0.5
    combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
    aps = [556, 441, 341, 225]
    scale = SR / 44100
    g = 0.7 + 0.28 * size
    outs = []
    for spread in (0, 23):
        acc = np.zeros_like(src)
        for c in combs:
            acc += _comb(src, int((c + spread) * scale), g, damp)
        for a_ in aps:
            acc = _allpass(acc, int((a_ + spread) * scale))
        outs.append(acc / len(combs) * 2.0)
    l, r = outs
    w1 = (1 + width) / 2
    w2 = (1 - width) / 2
    wl, wr = l * w1 + r * w2, r * w1 + l * w2
    dry = to_stereo(x)
    return dry * (1 - wet * 0.5) + np.stack([wl, wr], axis=1) * wet


def to_stereo(x: np.ndarray, pan: float = 0.0) -> np.ndarray:
    if x.ndim == 2:
        return x
    a = (pan + 1) * np.pi / 4
    return np.stack([x * math.cos(a), x * math.sin(a)], axis=1) * math.sqrt(2)


def widen(x: np.ndarray, amount: float = 0.3) -> np.ndarray:
    """Haas tabanlı genişletme."""
    st = to_stereo(x)
    d = n_samples(0.008 * amount + 0.002)
    r = np.concatenate([np.zeros(d), st[:, 1]])[:len(st)]
    return np.stack([st[:, 0], st[:, 1] * (1 - amount) + r * amount], axis=1)


def sidechain(x: np.ndarray, beats: np.ndarray, depth: float = 0.6, release: float = 0.18) -> np.ndarray:
    """Vuruş anlarında ses kısma (pompalama)."""
    n = len(x)
    env = np.ones(n)
    rel = n_samples(release)
    shape = 1 - depth * np.exp(-np.linspace(0, 5, rel))
    for b in beats:
        i = int(b * SR)
        if i >= n:
            continue
        m = min(rel, n - i)
        env[i:i + m] = np.minimum(env[i:i + m], shape[:m])
    return x * (env[:, None] if x.ndim == 2 else env)


def mix_at(dst: np.ndarray, src: np.ndarray, at: float, gain: float = 1.0) -> None:
    i = int(round(at * SR))
    if i >= len(dst):
        return
    if src.ndim == 1 and dst.ndim == 2:
        src = to_stereo(src)
    m = min(len(src), len(dst) - i)
    dst[i:i + m] += src[:m] * gain


def normalize(x: np.ndarray, peak_db: float = -1.0) -> np.ndarray:
    p = np.max(np.abs(x)) + 1e-12
    return x * (10 ** (peak_db / 20) / p)


def rms_db(x: np.ndarray) -> float:
    return 20 * math.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)


def loudness_normalize(x: np.ndarray, target_rms_db: float = -16.0, peak_db: float = -1.0) -> np.ndarray:
    """RMS hedefine getirir, tepe değerini yumuşak sınırlayıcıyla korur."""
    g = 10 ** ((target_rms_db - rms_db(x)) / 20)
    y = x * g
    lim = 10 ** (peak_db / 20)
    over = np.abs(y) > lim * 0.8
    if over.any():
        y = np.where(over, np.sign(y) * (lim * 0.8 + (lim * 0.2) * np.tanh((np.abs(y) - lim * 0.8) / (lim * 0.2))), y)
    return y


def trim(x: np.ndarray, thresh_db: float = -60) -> np.ndarray:
    th = 10 ** (thresh_db / 20)
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    idx = np.where(a > th)[0]
    if not len(idx):
        return x
    return x[max(0, idx[0] - 32): idx[-1] + n_samples(0.02)]


# ---------------------------------------------------------------- notalar

NOTE = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11}


def midi(name: str) -> int:
    """'A4' → 69"""
    p, o = (name[:2], name[2:]) if len(name) > 2 and name[1] in '#b' else (name[:1], name[1:])
    return NOTE[p] + 12 * (int(o) + 1)


def mtof(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


# ---------------------------------------------------------------- dışa aktarma

def write_wav(path: Path, x: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    y = np.clip(x, -1, 1)
    wavfile.write(str(path), SR, (y * 32767).astype(np.int16))


def encode(wav: Path, out_base: Path, kbps_mp3: int = 160, ogg_q: int = 5, formats=('mp3', 'ogg')) -> list[Path]:
    """WAV → MP3 (evrensel) + OGG Vorbis (daha küçük, Chromium/Firefox/Electron)."""
    outs = []
    out_base.parent.mkdir(parents=True, exist_ok=True)
    for f in formats:
        o = out_base.with_suffix('.' + f)
        if f == 'mp3':
            cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', str(wav), '-codec:a', 'libmp3lame', '-b:a', f'{kbps_mp3}k', str(o)]
        else:
            cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', str(wav), '-codec:a', 'libvorbis', '-q:a', str(ogg_q), str(o)]
        subprocess.run(cmd, check=True)
        outs.append(o)
    return outs
