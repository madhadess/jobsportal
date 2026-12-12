"""
YAKAR TOP: OVERDRIVE — ses efekti üretici.

Her efekt synth.py ilkel öğeleriyle sıfırdan sentezlenir (örnek/sample yok).
Çıktı: assets/audio/sfx/<ad>.mp3 + .ogg, assets/audio/ambience/<ad>.* ve assets/audio/sfx-manifest.json
Kullanım: python3 gen_sfx.py [--only ad1,ad2] [--wav-dir cache/wav]
"""
from __future__ import annotations

import argparse
import json
import zlib
import math
import time
from pathlib import Path

import numpy as np

import synth as S
from synth import SR

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'assets' / 'audio'
REG: dict[str, dict] = {}


def sfx(name: str, cat: str = 'sfx', variants: int = 1, loop: bool = False, gain_db: float = 0.0):
    def deco(fn):
        REG[name] = {'fn': fn, 'cat': cat, 'variants': variants, 'loop': loop, 'gain_db': gain_db}
        return fn
    return deco


# ============================================================ yardımcı yapı taşları

def over(*xs):
    """Farklı uzunluktaki sinyalleri baştan hizalayıp toplar."""
    n = max(len(x) for x in xs)
    out = np.zeros(n)
    for x in xs:
        out[:len(x)] += x
    return out


def thump(f0=150, f1=50, dur=0.25, k=10):
    return S.osc('sine', S.exp_curve(f0, f1, S.n_samples(dur)), dur) * S.perc(dur, 0.001, k)


def click(dur=0.012, fc=3500):
    return S.filt(S.noise(dur, 'white'), 'bp', fc, q=1.2) * S.perc(dur, 0.0005, 6) * 3


def whoosh(dur=0.3, f0=600, f1=3000, q=1.5, color='pink', shape=None):
    n = S.n_samples(dur)
    x = S.noise(dur, color)
    x = S.filt(x, 'bp', S.exp_curve(f0, f1, n), q=q)
    env = shape if shape is not None else np.sin(np.linspace(0, np.pi, n)) ** 1.5
    return x * env * 3


def riser(dur=1.2, f0=200, f1=4000):
    n = S.n_samples(dur)
    x = S.filt(S.noise(dur, 'white'), 'bp', S.exp_curve(f0, f1, n), q=2.5) * 2.5
    tone = S.supersaw(S.exp_curve(f0 / 2, f1 / 6, n), dur, voices=5) * 0.25
    env = np.linspace(0, 1, n) ** 2
    return (x + S.filt(tone, 'lp', S.exp_curve(400, 9000, n))) * env


def boom(dur=1.2, f0=90, f1=30, dist=2.5):
    sub = S.osc('sine', S.exp_curve(f0, f1, S.n_samples(dur)), dur) * S.perc(dur, 0.002, 4)
    crack = S.filt(S.noise(min(dur, 0.25), 'white'), 'lp', 3500) * S.perc(min(dur, 0.25), 0.0005, 10)
    body = S.filt(S.noise(dur, 'brown'), 'lp', S.exp_curve(1200, 120, S.n_samples(dur))) * S.perc(dur, 0.003, 5) * 1.5
    x = sub
    x[:len(crack)] += crack * 0.8
    x += body
    return S.drive(x, dist)


def bell(f, dur=1.2, ratio=3.5, idx=3.0, k=5):
    n = S.n_samples(dur)
    return S.fm(f, ratio, S.exp_curve(idx, 0.2, n), dur) * S.perc(dur, 0.001, k)


def chime_seq(notes, step=0.07, dur=0.9, ratio=3.01, idx=2.0, gain=0.5):
    total = step * len(notes) + dur
    out = np.zeros(S.n_samples(total))
    for i, m in enumerate(notes):
        S.mix_at(out, bell(S.mtof(m), dur, ratio, idx, 6), i * step, gain)
    return out


def crackle(dur=0.6, density=180, fc=4000):
    n = S.n_samples(dur)
    out = np.zeros(n)
    k = int(density * dur)
    for _ in range(k):
        i = S.rng().integers(0, n - 200)
        L = int(S.rng().integers(20, 160))
        out[i:i + L] += S.rng().uniform(-1, 1) * np.exp(-np.linspace(0, 6, L)) * S.rng().uniform(0.3, 1)
    return S.filt(out, 'hp', fc * 0.4)


def zap(dur=0.35, f0=2400, f1=120):
    n = S.n_samples(dur)
    x = S.osc('saw', S.exp_curve(f0, f1, n) * (1 + 0.08 * np.sin(np.arange(n) / SR * 2 * np.pi * 60)), dur)
    return S.resonant_lp(x, S.exp_curve(6000, 400, n), 0.5) * S.perc(dur, 0.001, 5) * 0.6


def bubbles(dur=1.0, rate=14, f=(300, 900)):
    out = np.zeros(S.n_samples(dur))
    for _ in range(int(rate * dur)):
        d = S.rng().uniform(0.03, 0.09)
        fc = S.rng().uniform(*f)
        b = S.osc('sine', S.exp_curve(fc, fc * 2.2, S.n_samples(d)), d) * S.perc(d, 0.002, 5)
        S.mix_at(out, b, S.rng().uniform(0, dur - d), S.rng().uniform(0.2, 0.6))
    return out


def stereo_spread(x, amount=0.4):
    return S.widen(x, amount)


def seamless(x: np.ndarray, length: float, cf: float = 2.0) -> np.ndarray:
    """length saniyelik kesintisiz döngü: sondaki fazlalık başa çapraz geçişle eklenir."""
    L = S.n_samples(length)
    c = S.n_samples(cf)
    y = x[:L].copy()
    tail = x[L:L + c]
    m = len(tail)
    ramp = np.linspace(0, 1, m)
    if y.ndim == 2:
        ramp = ramp[:, None]
    y[:m] = y[:m] * ramp + tail * (1 - ramp)
    return y


# ============================================================ top ve atış

@sfx('throw_light', variants=3)
def _(v):
    x = whoosh(0.28, 700 + v * 80, 3200, 1.4) * 0.9
    x[:S.n_samples(0.06)] += thump(140, 70, 0.06, 8) * 0.5
    return stereo_spread(x, 0.2)


@sfx('throw_heavy', variants=2)
def _(v):
    d = 0.6
    x = whoosh(d, 300, 2400, 1.2, 'pink', shape=S.perc(d, 0.01, 3)) * 1.2
    x += thump(110, 38, d, 6) * 0.9
    x += S.filt(crackle(d, 90, 6000), 'hp', 3000) * 0.25 * S.perc(d, 0.01, 4)
    return S.reverb(S.drive(x, 1.6), 0.5, wet=0.18)


@sfx('throw_curve', variants=2)
def _(v):
    d = 0.5
    n = S.n_samples(d)
    fc = 1400 * (1 + 0.6 * np.sin(np.linspace(0, 3 * np.pi, n) + v))
    x = S.filt(S.noise(d, 'pink'), 'bp', fc, q=3) * np.sin(np.linspace(0, np.pi, n)) * 3
    t = np.arange(n) / SR
    pan = np.sin(2 * np.pi * 2.2 * t)
    return np.stack([x * (1 - pan) * 0.7, x * (1 + pan) * 0.7], axis=1)


@sfx('pass', variants=2)
def _(v):
    return whoosh(0.2, 900 + v * 120, 2600, 1.6) * 0.7


@sfx('ball_flyby', variants=3)
def _(v):
    d = 0.55
    n = S.n_samples(d)
    t = np.linspace(-1, 1, n)
    dop = 1.25 - 0.5 * (0.5 + 0.5 * np.tanh(t * 3))  # Doppler: yaklaşırken yüksek, uzaklaşırken alçak
    x = S.filt(S.noise(d, 'pink'), 'bp', 1800 * dop, q=4) * np.exp(-(t * 2.2) ** 2) * 3
    tone = S.osc('sine', 520 * dop * (1 + v * 0.07), d) * np.exp(-(t * 2.5) ** 2) * 0.25
    pan = np.tanh(t * 2.5)
    y = x + tone
    return np.stack([y * (1 - pan * 0.8), y * (1 + pan * 0.8)], axis=1) * 0.7


@sfx('hit_light', variants=3)
def _(v):
    d = 0.32
    x = thump(190 + v * 15, 60, d, 9) * 1.1
    x[:S.n_samples(0.015)] += click(0.015, 2500 + v * 400) * 0.9
    x += S.filt(S.noise(d, 'white'), 'lp', 2600) * S.perc(d, 0.0005, 18) * 0.7
    return S.reverb(S.drive(x, 2.0), 0.35, wet=0.12)


@sfx('hit_heavy', variants=3)
def _(v):
    d = 0.75
    x = thump(160 + v * 10, 34, d, 5) * 1.3
    x[:S.n_samples(0.02)] += click(0.02, 1800) * 1.2
    x += S.filt(S.noise(d, 'white'), 'lp', S.exp_curve(6000, 300, S.n_samples(d))) * S.perc(d, 0.0005, 9) * 1.0
    x += bell(S.mtof(40 + v), d, 1.41, 4, 9) * 0.25
    return S.reverb(S.drive(x, 3.0), 0.55, wet=0.2)


@sfx('hit_shield', variants=2)
def _(v):
    d = 0.9
    x = bell(620 + v * 40, d, 2.76, 5, 6) * 0.6 + bell(930 + v * 30, d, 1.97, 3, 7) * 0.35
    x[:S.n_samples(0.02)] += click(0.02, 4000)
    return S.reverb(x, 0.6, wet=0.3)


@sfx('bounce_floor', variants=3)
def _(v):
    d = 0.22
    x = thump(240 + v * 20, 110, d, 12) * 0.9
    x += S.filt(S.noise(d, 'pink'), 'lp', 1500) * S.perc(d, 0.0005, 25) * 0.6
    return x


@sfx('bounce_wall', variants=3)
def _(v):
    d = 0.2
    x = thump(320 + v * 25, 140, d, 14) * 0.7
    x[:S.n_samples(0.012)] += click(0.012, 3000 + v * 500) * 1.2
    return S.reverb(x, 0.4, wet=0.15)


@sfx('catch', variants=3)
def _(v):
    d = 0.18
    slap = S.filt(S.noise(d, 'white'), 'bp', 1600 + v * 200, q=0.9) * S.perc(d, 0.0005, 22) * 2.2
    return slap + thump(130, 70, d, 14) * 0.8


@sfx('perfect_catch')
def _(v):
    d = 1.2
    x = np.zeros(S.n_samples(d))
    S.mix_at(x, S.filt(S.noise(0.15, 'white'), 'bp', 1800, q=0.9) * S.perc(0.15, 0.0005, 18) * 2.4, 0)
    S.mix_at(x, thump(150, 60, 0.3, 9), 0, 0.9)
    S.mix_at(x, chime_seq([84, 88, 91, 96], 0.045, 0.8, 3.01, 1.6, 0.35), 0.02)
    return S.reverb(x, 0.7, wet=0.3, width=1)


@sfx('parry')
def _(v):
    d = 0.9
    x = bell(880, d, 1.414, 6, 5) * 0.5 + bell(1320, d, 2.0, 3, 6) * 0.3
    x[:S.n_samples(0.02)] += click(0.02, 5000) * 1.5
    x += thump(200, 80, d, 10) * 0.6
    return S.reverb(S.drive(x, 1.5), 0.6, wet=0.25)


@sfx('counter_ready')
def _(v):
    return S.reverb(chime_seq([79, 86, 91], 0.06, 0.5, 2.0, 1.2, 0.4), 0.5, wet=0.25)


@sfx('steal')
def _(v):
    x = whoosh(0.18, 2500, 900, 2) * 0.8
    y = np.zeros(S.n_samples(0.4))
    S.mix_at(y, x, 0)
    S.mix_at(y, S.karplus(S.mtof(76), 0.3, 0.99, 0.8) * 0.6, 0.08)
    return y


@sfx('pickup', variants=2)
def _(v):
    y = np.zeros(S.n_samples(0.35))
    S.mix_at(y, S.filt(S.noise(0.06, 'pink'), 'lp', 2000) * S.perc(0.06, 0.001, 10), 0, 0.8)
    S.mix_at(y, bell(S.mtof(84 + v * 3), 0.3, 2.0, 1.0, 9), 0.03, 0.3)
    return y


@sfx('feint')
def _(v):
    y = whoosh(0.16, 1200, 2400, 1.8) * 0.6
    z = np.zeros(S.n_samples(0.35))
    S.mix_at(z, y, 0)
    S.mix_at(z, S.osc('square', S.exp_curve(700, 520, S.n_samples(0.12)), 0.12) * S.perc(0.12, 0.002, 4) * 0.12, 0.12)
    return z


@sfx('charge')
def _(v):
    d = 1.3
    n = S.n_samples(d)
    tone = S.supersaw(S.exp_curve(110, 330, n), d, voices=5, detune=0.12)
    tone = S.resonant_lp(tone, S.exp_curve(300, 5000, n), 0.4) * 0.35
    shimmer = S.filt(S.noise(d, 'white'), 'bp', S.exp_curve(1000, 8000, n), q=3) * 0.6
    env = np.linspace(0.2, 1, n) ** 1.5
    return S.widen((tone + shimmer) * env, 0.5)


@sfx('charge_full')
def _(v):
    return S.reverb(chime_seq([91, 98], 0.04, 0.5, 3.5, 2.5, 0.5), 0.4, wet=0.2)


@sfx('clash')
def _(v):
    d = 0.6
    x = click(0.03, 6000) * 2
    x = np.pad(x, (0, S.n_samples(d) - len(x)))
    x += crackle(d, 120, 5000) * S.perc(d, 0.001, 6) * 0.8
    x += thump(260, 90, d, 9) * 0.7
    return S.reverb(S.drive(x, 2), 0.5, wet=0.2)


# ============================================================ hareket

@sfx('dash', variants=2)
def _(v):
    d = 0.35
    n = S.n_samples(d)
    x = S.filt(S.noise(d, 'pink'), 'lp', S.exp_curve(9000, 500, n)) * S.perc(d, 0.003, 5) * 1.6
    x += zap(d, 1600 + v * 200, 300) * 0.25
    return S.widen(x, 0.4)


@sfx('roll', variants=2)
def _(v):
    d = 0.45
    x = S.filt(S.noise(d, 'pink'), 'bp', 900, q=0.8) * np.sin(np.linspace(0, np.pi, S.n_samples(d))) * 1.3
    x += thump(110, 60, d, 9) * 0.5
    return x


@sfx('slide')
def _(v):
    d = 0.7
    n = S.n_samples(d)
    x = S.filt(S.noise(d, 'white'), 'bp', S.exp_curve(2800, 1400, n), q=1.2) * S.adsr(d, 0.02, 0.1, 0.8, 0.25) * 1.2
    return x


@sfx('jump', variants=2)
def _(v):
    return whoosh(0.18, 500, 1800 + v * 200, 1.3) * 0.6 + thump(120, 80, 0.18, 14) * 0.3


@sfx('air_jump')
def _(v):
    d = 0.35
    x = whoosh(d, 800, 3500, 2.5) * 0.7
    x += bell(S.mtof(79), d, 1.0, 0.5, 8) * 0.12
    return S.widen(x, 0.5)


@sfx('land', variants=3)
def _(v):
    d = 0.25
    return thump(100 + v * 10, 45, d, 12) * 1.0 + S.filt(S.noise(d, 'pink'), 'lp', 1200) * S.perc(d, 0.001, 14) * 0.7


@sfx('wall_jump')
def _(v):
    d = 0.3
    x = thump(170, 70, d, 13) * 0.9
    x[:S.n_samples(0.012)] += click(0.012, 2200)
    x += whoosh(d, 700, 2600, 1.5) * 0.5
    return x


@sfx('dodge', variants=2)
def _(v):
    return whoosh(0.2, 2000 + v * 300, 700, 1.6) * 0.7


@sfx('footstep', variants=5, gain_db=-6)
def _(v):
    d = 0.12
    x = thump(90 + v * 8, 55, d, 18) * 0.8
    x += S.filt(S.noise(d, 'pink'), 'bp', 1100 + v * 120, q=1.0) * S.perc(d, 0.0008, 20) * 0.9
    return x


@sfx('footstep_snow', variants=3, gain_db=-6)
def _(v):
    d = 0.16
    g = crackle(d, 600, 2500) * 0.5 + S.filt(S.noise(d, 'white'), 'bp', 2500, q=0.8) * 0.8
    return g * S.adsr(d, 0.005, 0.04, 0.5, 0.08)


@sfx('footstep_metal', variants=3, gain_db=-6)
def _(v):
    d = 0.2
    return thump(120, 70, d, 18) * 0.6 + bell(410 + v * 37, d, 2.3, 1.2, 14) * 0.25


# ============================================================ element yetenekleri

def element_cast(el: str, d: float = 0.55) -> np.ndarray:
    n = S.n_samples(d)
    rise = np.linspace(0, 1, n) ** 1.6
    if el == 'lightning':
        x = crackle(d, 260, 3000) * 0.9 + S.filt(S.noise(d), 'bp', S.exp_curve(600, 5000, n), q=3) * 0.8
    elif el == 'fire':
        x = S.filt(S.noise(d, 'brown'), 'lp', S.exp_curve(300, 4000, n)) * 1.4 + crackle(d, 90, 2500) * 0.4
    elif el == 'ice':
        x = sum(bell(f, d, 3.01, 2, 4) for f in (1760, 2217, 2637)) * 0.25 + S.filt(S.noise(d), 'hp', 6000) * 0.3
    elif el == 'shadow':
        x = whoosh(d, 3000, 200, 1.5)[::-1] * 0.8 + S.osc('saw', 55, d) * 0.15
        x = S.filt(x, 'lp', 2500)
    elif el == 'light':
        x = S.supersaw(S.mtof(84), d, 7, 0.1) * 0.25 + bell(S.mtof(96), d, 2.0, 1.0, 3) * 0.3
    elif el == 'gravity':
        x = S.osc('sine', S.exp_curve(40, 110, n), d) * 0.9 + S.filt(S.noise(d, 'brown'), 'lp', 300) * 0.6
    elif el == 'wind':
        x = S.filt(S.noise(d, 'pink'), 'bp', S.exp_curve(400, 2500, n), q=5) * 2.0
    elif el == 'time':
        x = np.zeros(n)
        for i in range(6):
            S.mix_at(x, click(0.01, 4500) * 0.8, i * d / 6)
        x += S.osc('sine', S.exp_curve(300, 1200, n), d) * 0.15
    elif el == 'tech':
        x = np.zeros(n)
        for i in range(8):
            f = S.mtof(72 + (i * 5) % 12 + 12 * (i // 4))
            S.mix_at(x, S.osc('square', f, d / 8) * S.perc(d / 8, 0.001, 3) * 0.25, i * d / 8)
        x = S.bitcrush(x, 6, 3)
    elif el == 'spirit':
        x = whoosh(d, 500, 1500, 3) * 0.6 + sum(S.osc('sine', S.mtof(m), d) for m in (79, 86, 91)) * 0.08
    elif el == 'blood':
        x = np.zeros(n)
        for t0 in (0.0, 0.18, d * 0.6):
            S.mix_at(x, thump(70, 40, 0.2, 10), t0, 0.9)
        x += S.drive(S.osc('saw', 46, d), 3) * 0.08
    elif el == 'water':
        x = bubbles(d, 30, (400, 1300)) * 0.9 + S.filt(S.noise(d, 'pink'), 'bp', 1200, q=1) * 0.4
    else:
        x = S.filt(S.noise(d), 'bp', S.exp_curve(400, 3000, n), q=2) * 0.9
    return S.widen(x * rise, 0.4)


def element_impact(el: str) -> np.ndarray:
    if el == 'lightning':
        d = 0.9
        x = zap(0.4, 3000, 90) * 1.2
        x = np.pad(x, (0, S.n_samples(d) - len(x)))
        x += crackle(d, 160, 3500) * S.perc(d, 0.001, 4) * 0.8 + boom(d, 120, 40, 2) * 0.5
    elif el == 'fire':
        d = 1.1
        x = boom(d, 80, 30, 2.5) * 0.8 + S.filt(S.noise(d, 'brown'), 'lp', S.exp_curve(5000, 400, S.n_samples(d))) * S.perc(d, 0.005, 3) * 1.3
        x += crackle(d, 120, 2500) * S.perc(d, 0.01, 2) * 0.5
    elif el == 'ice':
        d = 1.0
        x = np.zeros(S.n_samples(d))
        for _ in range(16):
            S.mix_at(x, bell(S.rng().uniform(1800, 5200), 0.3, S.rng().uniform(2.5, 4.5), 2, 10) * 0.2, S.rng().uniform(0, 0.25))
        x += S.filt(S.noise(d), 'hp', 3000) * S.perc(d, 0.001, 9) * 0.8 + thump(200, 60, d, 8) * 0.6
    elif el == 'shadow':
        d = 1.0
        x = boom(d, 60, 25, 2) * 0.7 + S.filt(S.noise(d, 'pink'), 'bp', 400, q=2) * S.perc(d, 0.01, 3) * 0.9
        x += S.osc('saw', S.exp_curve(220, 55, S.n_samples(d)), d) * S.perc(d, 0.01, 4) * 0.12
    elif el == 'light':
        d = 1.4
        x = chime_seq([84, 91, 96, 100, 103], 0.03, 1.2, 2.0, 1.4, 0.3) [:S.n_samples(d)]
        x = np.pad(x, (0, max(0, S.n_samples(d) - len(x))))
        x += boom(d, 110, 50, 1.5) * 0.4
    elif el == 'gravity':
        d = 1.3
        x = S.osc('sine', S.exp_curve(120, 22, S.n_samples(d)), d) * S.perc(d, 0.002, 2.5) * 1.2
        x += S.filt(S.noise(d, 'brown'), 'lp', 250) * S.perc(d, 0.01, 3)
        x = S.drive(x, 2)
    elif el == 'wind':
        d = 1.0
        x = whoosh(d, 3500, 300, 2.5, 'pink', shape=S.perc(d, 0.01, 3)) * 1.6 + thump(150, 60, d, 8) * 0.4
    elif el == 'time':
        d = 1.2
        n = S.n_samples(d)
        x = S.osc('saw', S.exp_curve(400, 40, n), d) * 0.2  # tape-stop
        x = S.filt(x, 'lp', S.exp_curve(5000, 200, n)) * S.perc(d, 0.002, 2)
        x += bell(S.mtof(88), d, 1.0, 0.3, 4) * 0.3
    elif el == 'tech':
        d = 0.8
        x = S.bitcrush(boom(d, 140, 50, 2) + zap(d, 1200, 200) * 0.5, 5, 4) * 0.8
    elif el == 'spirit':
        d = 1.2
        x = whoosh(d, 1500, 400, 2, 'pink', shape=S.perc(d, 0.02, 3)) + chime_seq([79, 83, 86, 91], 0.05, 1.0, 1.5, 1.0, 0.25)[:S.n_samples(d)]
    elif el == 'blood':
        d = 1.0
        x = S.drive(boom(d, 70, 28, 3) + S.osc('saw', S.exp_curve(110, 40, S.n_samples(d)), d) * S.perc(d, 0.01, 3) * 0.3, 2.5)
    elif el == 'water':
        d = 1.0
        x = S.filt(S.noise(d, 'white'), 'lp', S.exp_curve(7000, 600, S.n_samples(d))) * S.perc(d, 0.002, 5) * 1.2 + bubbles(d, 40, (300, 1200)) * 0.6
    else:
        d = 0.8
        x = boom(d, 110, 40, 2)
    return S.reverb(x, 0.65, wet=0.25)


for _el in ('lightning', 'fire', 'ice', 'shadow', 'light', 'gravity', 'wind', 'time', 'tech', 'spirit', 'blood', 'water', 'none'):
    sfx(f'cast_{_el}')(lambda v, e=_el: element_cast(e))
    sfx(f'impact_{_el}')(lambda v, e=_el: element_impact(e))


@sfx('ultimate_start')
def _(v):
    d = 1.6
    x = riser(d, 150, 6000)
    x = np.pad(x, (0, S.n_samples(0.4)))
    S.mix_at(x, boom(0.4, 140, 60, 2) * 0.6, d - 0.05)
    return S.reverb(S.widen(x, 0.6), 0.75, wet=0.25)


@sfx('ultimate_impact')
def _(v):
    d = 2.4
    x = boom(d, 75, 22, 3.5) * 1.1
    x += S.filt(S.noise(d, 'white'), 'lp', S.exp_curve(9000, 200, S.n_samples(d))) * S.perc(d, 0.001, 5) * 0.9
    x += crackle(d, 80, 3000) * S.perc(d, 0.02, 2) * 0.4
    return S.reverb(S.widen(x, 0.5), 0.9, wet=0.35)


@sfx('shield_up')
def _(v):
    d = 0.8
    n = S.n_samples(d)
    x = S.supersaw(S.exp_curve(220, 440, n), d, 5, 0.15) * 0.25
    x = S.filt(x, 'lp', S.exp_curve(500, 6000, n)) * S.adsr(d, 0.15, 0.2, 0.6, 0.3)
    x += bell(S.mtof(88), d, 2.0, 1.5, 5) * 0.25
    return S.reverb(S.widen(x, 0.5), 0.6, wet=0.3)


@sfx('shield_break')
def _(v):
    d = 1.0
    x = np.zeros(S.n_samples(d))
    for _ in range(24):
        S.mix_at(x, bell(S.rng().uniform(2000, 7000), 0.25, S.rng().uniform(2.1, 5.3), 2.5, 12) * 0.18, S.rng().uniform(0, 0.15))
    x += S.filt(S.noise(d), 'hp', 2500) * S.perc(d, 0.0005, 8) * 0.9 + thump(240, 80, d, 9) * 0.5
    return S.reverb(x, 0.6, wet=0.25)


@sfx('heal')
def _(v):
    x = chime_seq([72, 76, 79, 84, 88], 0.07, 0.9, 1.0, 0.6, 0.35)
    pad = S.supersaw(S.mtof(60), len(x) / SR, 5, 0.08) * 0.12 * S.adsr(len(x) / SR, 0.2, 0.3, 0.5, 0.5)
    return S.reverb(S.widen(x + S.filt(pad, 'lp', 2500), 0.5), 0.7, wet=0.35)


@sfx('explode', variants=2)
def _(v):
    return S.reverb(boom(1.6, 85 + v * 10, 25, 3), 0.8, wet=0.3)


@sfx('blink')
def _(v):
    d = 0.4
    n = S.n_samples(d)
    x = S.osc('sine', S.exp_curve(300, 3500, n), d) * S.perc(d, 0.002, 5) * 0.4
    x += whoosh(d, 4000, 600, 3) * 0.6
    return S.widen(S.reverb(x, 0.5, wet=0.2), 0.6)


@sfx('chain')
def _(v):
    d = 0.6
    x = crackle(d, 300, 4000) * 0.8 + zap(d, 900, 600) * 0.4
    return S.widen(x * S.adsr(d, 0.01, 0.1, 0.8, 0.2), 0.5)


@sfx('zone_on')
def _(v):
    d = 1.0
    n = S.n_samples(d)
    x = S.osc('saw', 82.4, d) * 0.2 + S.osc('saw', 82.4 * 1.007, d) * 0.2
    x = S.filt(x, 'lp', S.exp_curve(200, 1800, n)) * S.adsr(d, 0.25, 0.3, 0.7, 0.4)
    x += S.filt(S.noise(d), 'bp', 3000, q=3) * 0.2 * S.adsr(d, 0.3, 0.2, 0.5, 0.4)
    return S.widen(x, 0.4)


@sfx('wall_break', variants=2)
def _(v):
    d = 1.2
    x = np.zeros(S.n_samples(d))
    for _ in range(40):
        g = S.filt(S.noise(0.08, 'pink'), 'bp', S.rng().uniform(300, 2500), q=2) * S.perc(0.08, 0.001, 9)
        S.mix_at(x, g, S.rng().uniform(0, 0.6) ** 1.5, S.rng().uniform(0.2, 0.9))
    x += boom(d, 90, 35, 2) * 0.6
    return S.reverb(x, 0.6, wet=0.25)


@sfx('elim')
def _(v):
    d = 1.6
    x = np.zeros(S.n_samples(d))
    S.mix_at(x, S.drive(thump(180, 30, 0.8, 4) * 1.3, 2.5), 0)
    S.mix_at(x, click(0.03, 3000) * 2, 0)
    tone = S.supersaw(S.exp_curve(S.mtof(64), S.mtof(52), S.n_samples(1.2)), 1.2, 5, 0.1) * 0.2
    S.mix_at(x, S.filt(tone, 'lp', 2500) * S.perc(1.2, 0.01, 2.5), 0.08)
    return S.reverb(S.widen(x, 0.4), 0.8, wet=0.3)


@sfx('status_slow')
def _(v):
    d = 0.6
    return S.filt(S.osc('saw', S.exp_curve(300, 120, S.n_samples(d)), d), 'lp', 900) * S.perc(d, 0.01, 3) * 0.3


@sfx('status_burn')
def _(v):
    d = 0.7
    return (crackle(d, 140, 2500) * 0.6 + S.filt(S.noise(d, 'brown'), 'lp', 1200) * 0.5) * S.adsr(d, 0.05, 0.1, 0.7, 0.3)


@sfx('status_stun')
def _(v):
    return S.reverb(chime_seq([88, 91, 88, 91], 0.09, 0.4, 3.0, 1.5, 0.25), 0.4, wet=0.2)


# ============================================================ oyun akışı

@sfx('countdown_tick', cat='ui')
def _(v):
    d = 0.35
    x = S.osc('square', 880, d) * S.perc(d, 0.002, 7) * 0.25 + bell(880, d, 2, 0.8, 7) * 0.3
    return S.reverb(x, 0.4, wet=0.15)


@sfx('countdown_go', cat='ui')
def _(v):
    d = 1.0
    x = sum(S.supersaw(S.mtof(m), d, 5, 0.12) for m in (69, 76, 81)) * 0.2 * S.adsr(d, 0.005, 0.2, 0.6, 0.5)
    x = S.filt(x, 'lp', 7000) + boom(d, 120, 50, 1.5) * 0.4
    return S.reverb(S.widen(x, 0.4), 0.6, wet=0.25)


@sfx('round_start')
def _(v):
    d = 1.6
    n = S.n_samples(d)
    chord = [57, 64, 69, 73]
    x = sum(S.osc('saw', S.mtof(m) * (1 + 0.002 * i), d) for i, m in enumerate(chord)) * 0.15
    x = S.resonant_lp(x, S.exp_curve(400, 4500, n), 0.3) * S.adsr(d, 0.08, 0.3, 0.7, 0.6)  # pirinç benzeri açılış
    x += boom(d, 100, 40, 1.5) * 0.5
    return S.reverb(S.widen(x, 0.5), 0.75, wet=0.3)


@sfx('round_end')
def _(v):
    d = 1.8
    x = np.zeros(S.n_samples(d))
    for i, ch in enumerate(([69, 76, 81], [67, 74, 79], [64, 72, 76])):
        seg = sum(S.osc('tri', S.mtof(m), 0.6) for m in ch) * 0.2 * S.adsr(0.6, 0.01, 0.2, 0.6, 0.25)
        S.mix_at(x, seg, i * 0.32)
    return S.reverb(S.widen(x, 0.4), 0.7, wet=0.3)


@sfx('sudden_death')
def _(v):
    d = 2.0
    n = S.n_samples(d)
    t = np.arange(n) / SR
    f = 600 + 300 * np.sin(2 * np.pi * 1.5 * t)
    x = S.osc('saw', f, d) * 0.25
    x = S.filt(x, 'lp', 2500) * S.adsr(d, 0.05, 0.2, 0.8, 0.5)
    x += boom(d, 70, 30, 2) * 0.5
    return S.reverb(S.widen(x, 0.4), 0.7, wet=0.25)


@sfx('zone_shrink')
def _(v):
    d = 1.2
    x = np.zeros(S.n_samples(d))
    for i in range(3):
        S.mix_at(x, S.osc('square', 440, 0.18) * S.perc(0.18, 0.002, 3) * 0.2, i * 0.3)
    x += S.filt(S.noise(d, 'brown'), 'lp', 200) * 0.4
    return S.reverb(x, 0.6, wet=0.25)


@sfx('checkpoint', cat='ui')
def _(v):
    return S.reverb(chime_seq([76, 81, 88], 0.06, 0.7, 2.0, 1.0, 0.4), 0.5, wet=0.25)


@sfx('target_hit', cat='ui')
def _(v):
    return S.reverb(over(bell(S.mtof(91), 0.6, 3.5, 2, 6) * 0.6, click(0.01, 5000)), 0.4, wet=0.2)


@sfx('parkour_done', cat='ui')
def _(v):
    x = chime_seq([72, 76, 79, 84, 88, 91, 96], 0.07, 1.2, 1.0, 0.8, 0.3)
    return S.reverb(S.widen(x, 0.5), 0.7, wet=0.3)


@sfx('jumppad')
def _(v):
    d = 0.5
    n = S.n_samples(d)
    x = S.osc('sine', S.exp_curve(120, 620, n), d) * S.perc(d, 0.002, 4) * 0.6
    x += whoosh(d, 600, 4000, 2) * 0.6
    return x


@sfx('steam_vent')
def _(v):
    d = 1.4
    return S.filt(S.noise(d, 'white'), 'hp', 1800) * S.adsr(d, 0.05, 0.2, 0.7, 0.6) * 0.9


@sfx('lava_bubble', variants=3)
def _(v):
    d = 0.5
    return S.filt(bubbles(d, 8, (80, 220)), 'lp', 900) * 1.4


@sfx('crowd_cheer', variants=2)
def _(v):
    d = 3.5
    n = S.n_samples(d)
    x = np.zeros(n)
    for _ in range(36):  # ayrı "ses" kaynakları: bant geçiren gürültü + rastgele genlik modülasyonu
        fc = S.rng().uniform(350, 1600)
        vd = S.filt(S.noise(d, 'pink'), 'bp', fc, q=6) * 3
        am = 0.5 + 0.5 * np.sin(2 * np.pi * S.rng().uniform(2, 6) * np.arange(n) / SR + S.rng().uniform(0, 6))
        x += vd * am * S.rng().uniform(0.3, 1)
    for _ in range(10):  # "huu" kaymaları
        dd = S.rng().uniform(0.6, 1.4)
        f0 = S.rng().uniform(250, 500)
        w = S.osc('saw', S.exp_curve(f0, f0 * 1.5, S.n_samples(dd)), dd) * np.sin(np.linspace(0, np.pi, S.n_samples(dd))) * 0.06
        S.mix_at(x, S.filt(w, 'lp', 1500), S.rng().uniform(0, d - dd))
    env = S.adsr(d, 0.3, 0.6, 0.7, 1.4)
    return S.reverb(x * env / 12, 0.85, wet=0.35, width=1)


# ============================================================ arayüz

@sfx('ui_hover', cat='ui', gain_db=-8)
def _(v):
    return over(S.osc('sine', 1900, 0.04) * S.perc(0.04, 0.001, 8) * 0.4, click(0.006, 6000) * 0.2)


@sfx('ui_click', cat='ui')
def _(v):
    x = S.osc('sine', S.exp_curve(1400, 900, S.n_samples(0.07)), 0.07) * S.perc(0.07, 0.001, 7) * 0.6
    x[:S.n_samples(0.006)] += click(0.006, 4000) * 0.5
    return x


@sfx('ui_back', cat='ui')
def _(v):
    return S.osc('sine', S.exp_curve(900, 500, S.n_samples(0.1)), 0.1) * S.perc(0.1, 0.001, 6) * 0.6


@sfx('ui_confirm', cat='ui')
def _(v):
    x = np.zeros(S.n_samples(0.4))
    S.mix_at(x, bell(S.mtof(79), 0.3, 2.0, 1.0, 7) * 0.5, 0)
    S.mix_at(x, bell(S.mtof(86), 0.3, 2.0, 1.0, 7) * 0.5, 0.08)
    return S.reverb(x, 0.3, wet=0.15)


@sfx('ui_error', cat='ui')
def _(v):
    d = 0.3
    x = (S.osc('square', 180, d) + S.osc('square', 190, d)) * 0.12 * S.adsr(d, 0.005, 0.05, 0.8, 0.08)
    return S.filt(x, 'lp', 2500)


@sfx('ui_notify', cat='ui')
def _(v):
    return S.reverb(chime_seq([84, 91], 0.09, 0.6, 2.0, 1.0, 0.45), 0.5, wet=0.2)


@sfx('ui_open', cat='ui')
def _(v):
    return whoosh(0.22, 600, 3000, 2) * 0.45


@sfx('ui_close', cat='ui')
def _(v):
    return whoosh(0.2, 3000, 600, 2) * 0.4


@sfx('ui_toggle', cat='ui')
def _(v):
    return over(click(0.01, 3000) * 0.6, S.osc('sine', 1200, 0.03) * S.perc(0.03, 0.001, 6) * 0.3)


@sfx('ui_type', cat='ui', variants=3, gain_db=-10)
def _(v):
    return click(0.008, 2500 + v * 600) * 0.5


@sfx('ui_queue_found', cat='ui')
def _(v):
    x = chime_seq([72, 79, 84, 88, 91], 0.06, 1.0, 1.0, 0.7, 0.35)
    x = np.pad(x, (0, 0))
    S.mix_at(x, whoosh(0.5, 400, 4000, 2) * 0.5, 0)
    return S.reverb(S.widen(x, 0.5), 0.7, wet=0.3)


@sfx('ui_levelup', cat='ui')
def _(v):
    d = 2.0
    x = np.zeros(S.n_samples(d))
    for i, ch in enumerate(([60, 64, 67], [65, 69, 72], [67, 71, 74], [72, 76, 79, 84])):
        L = 0.9 if i == 3 else 0.25
        seg = sum(S.supersaw(S.mtof(m), L, 5, 0.1) for m in ch) * 0.12 * S.adsr(L, 0.005, 0.1, 0.7, 0.2 if i < 3 else 0.6)
        S.mix_at(x, S.filt(seg, 'lp', 6000), i * 0.16)
    return S.reverb(S.widen(x, 0.5), 0.7, wet=0.3)


@sfx('ui_rankup', cat='ui')
def _(v):
    x = np.zeros(S.n_samples(3.0))
    S.mix_at(x, riser(0.8, 300, 5000) * 0.5, 0)
    for i, ch in enumerate(([62, 66, 69], [64, 68, 71], [69, 73, 76, 81])):
        L = 1.4 if i == 2 else 0.3
        seg = sum(S.supersaw(S.mtof(m), L, 7, 0.12) for m in ch) * 0.11 * S.adsr(L, 0.005, 0.15, 0.7, 0.3 if i < 2 else 0.9)
        S.mix_at(x, seg, 0.8 + i * 0.2)
    S.mix_at(x, boom(1.0, 110, 45, 1.5) * 0.5, 1.2)
    return S.reverb(S.widen(x, 0.5), 0.8, wet=0.3)


@sfx('ui_purchase', cat='ui')
def _(v):
    x = chime_seq([88, 93, 100], 0.05, 0.7, 4.0, 1.2, 0.35)
    x += np.pad(crackle(0.4, 60, 6000) * 0.2, (0, len(x) - S.n_samples(0.4)))
    return S.reverb(x, 0.5, wet=0.25)


@sfx('ui_select_char', cat='ui')
def _(v):
    x = np.zeros(S.n_samples(1.0))
    S.mix_at(x, whoosh(0.3, 500, 3500, 2) * 0.6, 0)
    S.mix_at(x, boom(0.7, 120, 45, 2) * 0.6, 0.22)
    S.mix_at(x, bell(S.mtof(84), 0.6, 2.0, 1.2, 5) * 0.25, 0.22)
    return S.reverb(S.widen(x, 0.4), 0.6, wet=0.25)


@sfx('ui_reward', cat='ui')
def _(v):
    x = chime_seq([76, 80, 83, 88, 92, 95], 0.06, 1.2, 3.0, 1.5, 0.3)
    return S.reverb(S.widen(x, 0.6), 0.8, wet=0.35)


# ============================================================ ortam döngüleri (kesintisiz)

LOOP = 24.0


@sfx('amb_rain_city', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    rain = S.filt(S.noise(d, 'pink'), 'hp', 900) * 0.5 + S.filt(S.noise(d, 'white'), 'bp', 5000, q=0.6) * 0.15
    drops = np.zeros(n)
    for _ in range(int(d * 22)):
        dd = 0.03
        f = S.rng().uniform(1500, 4500)
        S.mix_at(drops, S.osc('sine', S.exp_curve(f, f * 0.7, S.n_samples(dd)), dd) * S.perc(dd, 0.001, 10), S.rng().uniform(0, d - dd), S.rng().uniform(0.02, 0.1))
    hum = S.filt(S.noise(d, 'brown'), 'lp', 160) * 0.5 + S.osc('sine', 55, d) * 0.03
    x = S.to_stereo(rain + drops * 0.6 + hum)
    # uzaktan geçen hover araçlar (Doppler'lı filtreli testere)
    for k in range(3):
        t0 = 3 + k * 7.5
        dd = 4.0
        m = S.n_samples(dd)
        tt = np.linspace(-1, 1, m)
        car = S.osc('saw', 95 * (1.15 - 0.3 * (0.5 + 0.5 * np.tanh(tt * 3))), dd)
        car = S.filt(car, 'lp', 700) * np.exp(-(tt * 1.8) ** 2) * 0.12
        pan = np.tanh(tt * 2) * (1 if k % 2 else -1)
        S.mix_at(x, np.stack([car * (1 - pan), car * (1 + pan)], axis=1), t0)
    return seamless(S.reverb(x, 0.7, wet=0.2), LOOP)


@sfx('amb_wind_high', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    t = np.arange(n) / SR
    gust = 0.55 + 0.45 * np.sin(2 * np.pi * t / 6.0) * np.sin(2 * np.pi * t / 2.3 + 1)
    fc = 500 + 600 * (0.5 + 0.5 * np.sin(2 * np.pi * t / 4.8))
    l = S.filt(S.noise(d, 'pink'), 'bp', fc, q=2.5) * gust * 2
    r = S.filt(S.noise(d, 'pink'), 'bp', fc * 1.15, q=2.5) * gust[::-1] * 2
    x = np.stack([l, r], axis=1)
    # uzak rüzgâr çanları (pentatonik)
    for _ in range(9):
        m = int(S.rng().choice([74, 76, 79, 81, 84, 86]))
        S.mix_at(x, S.to_stereo(bell(S.mtof(m), 2.0, 3.01, 1.0, 3) * 0.05, S.rng().uniform(-0.7, 0.7)), S.rng().uniform(0, d - 2))
    return seamless(S.reverb(x, 0.8, wet=0.3), LOOP)


@sfx('amb_lava_rumble', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    t = np.arange(n) / SR
    rumble = S.filt(S.noise(d, 'brown'), 'lp', 140) * (0.8 + 0.2 * np.sin(2 * np.pi * t / 5)) * 1.2
    b = bubbles(d, 5, (60, 200))
    b = S.filt(b, 'lp', 700) * 0.9
    hiss = S.filt(S.noise(d, 'white'), 'hp', 3000) * 0.04
    crack = crackle(d, 12, 2000) * 0.25
    x = S.widen(rumble + b + hiss + crack, 0.5)
    return seamless(S.reverb(x, 0.8, wet=0.25), LOOP)


@sfx('amb_blizzard', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    t = np.arange(n) / SR
    howl_f = 380 + 220 * np.sin(2 * np.pi * t / 7) + 80 * np.sin(2 * np.pi * t / 1.7)
    howl = S.filt(S.noise(d, 'pink'), 'bp', howl_f, q=8) * 2.5
    gust = 0.6 + 0.4 * np.sin(2 * np.pi * t / 5.5)
    snow = S.filt(S.noise(d, 'white'), 'hp', 2500) * 0.18
    x = np.stack([howl * gust + snow, S.delay_line(howl, 0.03) * gust[::-1] + snow * 0.9], axis=1)
    return seamless(S.reverb(x, 0.85, wet=0.3), LOOP)


@sfx('amb_crowd', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    x = np.zeros(n)
    for _ in range(40):
        fc = S.rng().uniform(300, 1400)
        vd = S.filt(S.noise(d, 'pink'), 'bp', fc, q=5) * 3
        am = 0.6 + 0.4 * np.sin(2 * np.pi * S.rng().uniform(0.3, 2.5) * np.arange(n) / SR + S.rng().uniform(0, 6))
        x += vd * am
    x = x / 18
    st = S.widen(x, 0.6)
    for k in range(4):  # ara sıra coşku dalgaları
        S.mix_at(st, REG['crowd_cheer']['fn'](k % 2) * 0.35, 2 + k * 5.5)
    return seamless(S.reverb(st, 0.9, wet=0.3), LOOP)


@sfx('amb_lab_hum', cat='ambience', loop=True)
def _(v):
    d = LOOP + 2
    n = S.n_samples(d)
    hum = S.osc('sine', 60, d) * 0.08 + S.osc('sine', 120, d) * 0.05 + S.osc('sine', 180, d) * 0.02
    air = S.filt(S.noise(d, 'pink'), 'lp', 900) * 0.35
    x = S.widen(hum + air, 0.4)
    for _ in range(7):
        m = int(S.rng().choice([84, 88, 91, 96]))
        S.mix_at(x, S.to_stereo(S.osc('sine', S.mtof(m), 0.08) * S.perc(0.08, 0.002, 5) * 0.06, S.rng().uniform(-0.6, 0.6)), S.rng().uniform(0, d - 1))
    return seamless(S.reverb(x, 0.6, wet=0.25), LOOP)


# ============================================================ derleme

TARGET_RMS = {'sfx': -17.0, 'ui': -20.0, 'ambience': -24.0}


def render_all(only: set[str] | None, wav_dir: Path) -> dict:
    manifest = {'generator': 'tools/asset-generation/audio/gen_sfx.py', 'sampleRate': SR, 'formats': ['ogg', 'mp3'], 'sounds': {}}
    t0 = time.time()
    for name, meta in REG.items():
        if only and name not in only:
            continue
        files = []
        for v in range(meta['variants']):
            S.seed(zlib.crc32(name.encode()) + v * 7919)
            x = meta['fn'](v)
            x = S.to_stereo(np.asarray(x, dtype=float))
            if not np.isfinite(x).all():
                raise RuntimeError(f'{name}: NaN/Inf')
            x = x - x.mean(axis=0)  # DC sapmasını kaldır
            x = S.filt(x, 'hp', 28)  # alt-ses gürlemesini temizle (hoparlör koruma)
            if not meta['loop']:
                x = S.trim(x, -66)
                x = S.fade(x, 0.001, min(0.05, len(x) / SR * 0.2))
            x = S.loudness_normalize(x, TARGET_RMS[meta['cat']] + meta['gain_db'], -1.0)
            sub = 'ambience' if meta['cat'] == 'ambience' else 'sfx'
            base = name if meta['variants'] == 1 else f'{name}_{v + 1}'
            wav = wav_dir / f'{base}.wav'
            S.write_wav(wav, x)
            S.encode(wav, OUT / sub / base, kbps_mp3=160 if sub == 'sfx' else 128, ogg_q=5 if sub == 'sfx' else 4)
            files.append(f'{sub}/{base}')
        manifest['sounds'][name] = {'category': meta['cat'], 'variants': files, 'loop': meta['loop'], 'durationSec': round(len(x) / SR, 3)}
        print(f'  {name:22s} {meta["cat"]:9s} x{meta["variants"]}  {len(x) / SR:5.2f}s  rms {S.rms_db(x):6.1f} dB', flush=True)
    print(f'toplam {len(manifest["sounds"])} ses, {time.time() - t0:.1f} s')
    return manifest


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--wav-dir', default=str(Path(__file__).parent / 'cache' / 'wav'))
    a = ap.parse_args()
    only = set(a.only.split(',')) if a.only else None
    m = render_all(only, Path(a.wav_dir))
    if not only:
        (OUT / 'sfx-manifest.json').write_text(json.dumps(m, ensure_ascii=False, indent=1))
