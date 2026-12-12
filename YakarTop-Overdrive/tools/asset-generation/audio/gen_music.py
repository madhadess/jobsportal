"""
YAKAR TOP: OVERDRIVE — prosedürel müzik besteci + sentezleyici.

Her parça; tempo, ton/dizi, akor yürüyüşü, bölüm yapısı, davul kalıpları ve enstrüman
seçiminden oluşan bir "tarif"ten üretilir. Melodiler tohumlu rastgelelikle, akor tonlarına
dayalı motif + varyasyon (A A' B A'') mantığıyla bestelenir. Tüm enstrümanlar synth.py ile
sıfırdan sentezlenir; harici örnek veya MIDI kullanılmaz.

Döngüler kusursuzdur: notalar yalnızca [0, L) içinde çalınır, yankı/sönüm kuyrukları
parça başına eklenir (sürekli çalmayla birebir aynı sonuç).

Kullanım: python3 gen_music.py [--only menu,neon_tokyo]
"""
from __future__ import annotations

import argparse
import json
import time
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

import synth as S
from synth import SR

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'assets' / 'music'

SCALES = {
    'minor': [0, 2, 3, 5, 7, 8, 10], 'dorian': [0, 2, 3, 5, 7, 9, 10], 'phrygian': [0, 1, 3, 5, 7, 8, 10],
    'major': [0, 2, 4, 5, 7, 9, 11], 'harmonic': [0, 2, 3, 5, 7, 8, 11], 'lydian': [0, 2, 4, 6, 7, 9, 11],
    'mixolydian': [0, 2, 4, 5, 7, 9, 10],
}


def degree_note(root: int, scale: list[int], deg: int) -> int:
    o, i = divmod(deg, len(scale))
    return root + scale[i] + 12 * o


def chord(root: int, scale: list[int], deg: int, size: int = 3, inv: int = 0) -> list[int]:
    notes = [degree_note(root, scale, deg + 2 * k) for k in range(size)]
    for _ in range(inv):
        notes = notes[1:] + [notes[0] + 12]
    return notes


# ============================================================ enstrümanlar (nota → ses)

def kick(v=1.0, tone=1.0, d=0.45):
    n = S.n_samples(d)
    body = S.osc('sine', S.exp_curve(165 * tone, 44 * tone, n, 2), d) * S.perc(d, 0.001, 6)
    clk = S.filt(S.noise(0.01), 'hp', 2000) * S.perc(0.01, 0.0003, 6) * 0.6
    body[:len(clk)] += clk
    return S.drive(body * 1.1, 1.6) * v


def snare(v=1.0, d=0.28, tone=190):
    n = S.n_samples(d)
    t = S.osc('sine', S.exp_curve(tone * 1.3, tone, n), d) * S.perc(d, 0.001, 14) * 0.6
    nz = S.filt(S.noise(d), 'bp', 2200, q=0.7) * S.perc(d, 0.001, 9) * 1.4
    return (t + nz) * v


def clap(v=1.0, d=0.35):
    out = np.zeros(S.n_samples(d))
    for i, off in enumerate((0.0, 0.011, 0.022)):
        S.mix_at(out, S.filt(S.noise(0.02), 'bp', 1500, q=1) * S.perc(0.02, 0.0005, 5) * 1.5, off)
    S.mix_at(out, S.filt(S.noise(d - 0.03), 'bp', 1400, q=0.8) * S.perc(d - 0.03, 0.001, 8) * 0.9, 0.03)
    return out * v


def hat(v=1.0, open_=False):
    d = 0.32 if open_ else 0.06
    x = S.filt(S.noise(d), 'hp', 7500) * 0.9 + S.filt(S.fm(820, 1.47, 6, d), 'hp', 6000) * 0.25
    return x * S.perc(d, 0.0005, 6 if open_ else 12) * v


def tom(v=1.0, f=110, d=0.5):
    n = S.n_samples(d)
    return (S.osc('sine', S.exp_curve(f * 1.6, f, n), d) * S.perc(d, 0.001, 6) + S.filt(S.noise(d), 'bp', 900, q=1) * S.perc(d, 0.001, 20) * 0.4) * v


def taiko(v=1.0, f=70, d=0.9):
    n = S.n_samples(d)
    body = S.osc('sine', S.exp_curve(f * 1.5, f, n, 2), d) * S.perc(d, 0.002, 4.5)
    skin = S.filt(S.noise(0.12), 'lp', 900) * S.perc(0.12, 0.001, 6)
    body[:len(skin)] += skin * 0.8
    return S.drive(body, 1.4) * v


def shaker(v=1.0):
    d = 0.08
    return S.filt(S.noise(d), 'bp', 6000, q=1.2) * S.adsr(d, 0.01, 0.03, 0.3, 0.03) * v


def bass_saw(m, d, v=1.0, cut=900, res=0.5, sub=0.6):
    n = S.n_samples(d)
    f = S.mtof(m)
    x = S.osc('saw', f, d) * 0.6 + S.osc('saw', f * 1.004, d) * 0.4
    env_f = cut * 0.25 + cut * np.exp(-np.linspace(0, 6, n))
    x = S.resonant_lp(x, env_f, res) * 0.8
    x += S.osc('sine', f, d) * sub
    return x * S.adsr(d, 0.003, 0.08, 0.8, 0.05) * v


def bass_fm(m, d, v=1.0, idx=2.5):
    n = S.n_samples(d)
    return S.fm(S.mtof(m), 1.0, S.exp_curve(idx, 0.4, n), d) * S.adsr(d, 0.002, 0.15, 0.7, 0.06) * v + S.osc('sine', S.mtof(m), d) * 0.4 * S.adsr(d, 0.003, 0.1, 0.8, 0.05) * v


def bass_dist(m, d, v=1.0):
    f = S.mtof(m)
    x = S.osc('square', f, d, pw=0.3) * 0.5 + S.osc('saw', f / 2, d) * 0.5
    x = S.drive(S.filt(x, 'lp', 1400), 3.0) * 0.6
    return S.filt(x, 'lp', 2200) * S.adsr(d, 0.003, 0.05, 0.85, 0.05) * v


def pluck(m, d, v=1.0, bright=2500):
    n = S.n_samples(d)
    x = S.osc('saw', S.mtof(m), d) * 0.5 + S.osc('square', S.mtof(m) * 1.003, d) * 0.3
    x = S.filt(x, 'lp', bright * 0.15 + bright * np.exp(-np.linspace(0, 9, n)), order=2)
    return x * S.perc(d, 0.002, 5) * v


def ks(m, d, v=1.0, decay=0.996, bright=0.6):
    return S.karplus(S.mtof(m), d, decay, bright) * v


def pad(notes, d, v=1.0, cut=2400, attack=0.6, voices=5, det=0.14):
    x = sum(S.supersaw(S.mtof(m), d, voices, det) for m in notes) / max(1, len(notes)) ** 0.5
    x = S.filt(x, 'lp', cut, order=2) * S.adsr(d, attack, 0.5, 0.75, min(1.0, d * 0.35))
    return S.chorus(x * 0.45 * v, 0.003, 0.4, 0.4)


def choir(notes, d, v=1.0, vowel='a'):
    form = {'a': (800, 1150), 'o': (500, 900), 'u': (350, 700), 'e': (500, 1700)}[vowel]
    x = sum(S.supersaw(S.mtof(m), d, 5, 0.1) for m in notes) / max(1, len(notes)) ** 0.5
    y = S.filt(x, 'bp', form[0], q=5) * 1.6 + S.filt(x, 'bp', form[1], q=6) * 1.0
    return S.chorus(y * S.adsr(d, 0.5, 0.4, 0.8, 0.6) * 0.8 * v, 0.004, 0.3, 0.5)


def epiano(m, d, v=1.0):
    n = S.n_samples(d)
    x = S.fm(S.mtof(m), 1.0, S.exp_curve(1.8, 0.2, n), d) * 0.7 + S.fm(S.mtof(m), 14.0, S.exp_curve(0.6, 0.0, n), d) * 0.12
    return x * S.perc(d, 0.003, 3.5) * v


def bell_lead(m, d, v=1.0):
    n = S.n_samples(d)
    return S.fm(S.mtof(m), 3.5, S.exp_curve(2.2, 0.3, n), d) * S.perc(d, 0.002, 3) * v


def lead_saw(m, d, v=1.0, vib=0.2, cut=4500):
    n = S.n_samples(d)
    t = np.arange(n) / SR
    vibr = 1 + 0.004 * vib * np.sin(2 * np.pi * 5.5 * t) * np.clip(t / 0.25, 0, 1)
    f = S.mtof(m) * vibr
    x = S.osc('saw', f, d) * 0.5 + S.osc('square', f * 1.005, d, pw=0.4) * 0.35
    x = S.filt(x, 'lp', cut, order=2)
    return x * S.adsr(d, 0.01, 0.12, 0.75, 0.08) * v


def lead_super(m, d, v=1.0, cut=6000):
    x = S.supersaw(S.mtof(m), d, 7, 0.16)
    return S.filt(x, 'lp', cut, order=2) * S.adsr(d, 0.01, 0.15, 0.8, 0.12) * 0.6 * v


def flute(m, d, v=1.0):
    n = S.n_samples(d)
    t = np.arange(n) / SR
    f = S.mtof(m) * (1 + 0.006 * np.sin(2 * np.pi * 5.0 * t) * np.clip((t - 0.15) / 0.3, 0, 1))
    tone = S.osc('sine', f, d) + 0.18 * S.osc('sine', f * 2, d) + 0.05 * S.osc('sine', f * 3, d)
    breath = S.filt(S.noise(d), 'bp', S.mtof(m) * 2, q=2) * 0.25
    return (tone * 0.6 + breath) * S.adsr(d, 0.06, 0.1, 0.85, 0.12) * v


def sub_drop(d=1.0, v=1.0):
    n = S.n_samples(d)
    return S.osc('sine', S.exp_curve(90, 30, n), d) * S.perc(d, 0.003, 3) * v


def noise_riser(d=2.0, v=1.0):
    n = S.n_samples(d)
    return S.filt(S.noise(d), 'bp', S.exp_curve(300, 8000, n), q=2) * np.linspace(0, 1, n) ** 2 * 2 * v


def crash(v=1.0, d=2.0):
    x = S.filt(S.noise(d), 'hp', 4000) * 0.6 + S.filt(S.fm(560, 1.53, 8, d), 'hp', 3000) * 0.3
    return x * S.perc(d, 0.001, 3) * v


# ============================================================ besteci

@dataclass
class Section:
    name: str
    bars: int
    layers: set[str]
    energy: float = 1.0


@dataclass
class Recipe:
    id: str
    title: str
    bpm: float
    root: int
    scale: str
    progression: list[int]          # her eleman bir bar (derece, 0 tabanlı)
    sections: list[Section]
    drums: dict[str, str]           # 16'lık kalıplar: x = vuruş, o = vurgulu, - = hayalet
    inst: dict[str, str]            # rol → enstrüman adı
    swing: float = 0.0
    melody_range: tuple[int, int] = (0, 9)
    seed: int = 1
    master_rms: float = -15.5
    reverb: float = 0.7
    lead_octave: int = 12
    chord_size: int = 3
    pentatonic_lead: bool = False
    arp_pattern: str = 'up'
    extra: dict = field(default_factory=dict)


class Composer:
    def __init__(self, r: Recipe):
        self.r = r
        self.rng = np.random.default_rng(r.seed)
        self.scale = SCALES[r.scale]
        self.beat = 60.0 / r.bpm
        self.bar = self.beat * 4
        self.step = self.beat / 4
        self.total_bars = sum(s.bars for s in r.sections)
        self.L = self.total_bars * self.bar
        tail = 4.0
        n = S.n_samples(self.L + tail)
        self.stems = {k: np.zeros((n, 2)) for k in ('drums', 'bass', 'harm', 'arp', 'lead', 'fx')}
        self.kicks: list[float] = []
        # giriş bölümü yalnızca ilk çalışta duyulur; döngü giriş sonrasından başlar
        first = r.sections[0]
        self.loop_start = first.bars * self.bar if first.name == 'intro' else 0.0

    # ---- yardımcılar
    def t_of(self, bar: int, step: float) -> float:
        sw = self.r.swing * self.step if int(step) % 2 == 1 else 0.0
        jitter = self.rng.normal(0, 0.002)
        return max(0.0, bar * self.bar + step * self.step + sw + jitter)

    def put(self, stem: str, x: np.ndarray, at: float, gain=1.0, pan=0.0):
        if at >= self.L:
            return  # döngü sınırı: yeni nota yok, yalnızca kuyruklar taşar
        S.mix_at(self.stems[stem], S.to_stereo(x, pan) if x.ndim == 1 else x, at, gain)

    def chord_at(self, bar: int) -> list[int]:
        deg = self.r.progression[bar % len(self.r.progression)]
        return chord(self.r.root, self.scale, deg, self.r.chord_size)

    # ---- katmanlar
    def drums(self, bar: int, sec: Section):
        d = self.r.drums
        L = sec.layers
        fill = (bar + 1) % 8 == 0 and 'fill' in L
        for key, fn in (('kick', 'kick'), ('snare', 'snare'), ('clap', 'clap'), ('hat', 'hat'), ('ohat', 'ohat'), ('perc', 'perc'), ('taiko', 'taiko'), ('shaker', 'shaker')):
            if key not in d or key not in L and not (key in ('hat', 'ohat', 'shaker') and 'hats' in L):
                continue
            pat = d[key]
            for i, ch in enumerate(pat):
                if ch == '.':
                    continue
                if fill and i >= 12 and key in ('kick', 'snare'):
                    continue
                vel = {'x': 0.8, 'o': 1.0, '-': 0.35}.get(ch, 0.8) * sec.energy * self.rng.uniform(0.9, 1.05)
                t = self.t_of(bar, i)
                if key == 'kick':
                    self.put('drums', kick(vel, self.r.extra.get('kick_tone', 1.0)), t)
                    self.kicks.append(t)
                elif key == 'snare':
                    self.put('drums', snare(vel), t, 0.75)
                elif key == 'clap':
                    self.put('drums', clap(vel), t, 0.7)
                elif key == 'hat':
                    self.put('drums', hat(vel * 0.55), t, 1.0, pan=0.25)
                elif key == 'ohat':
                    self.put('drums', hat(vel * 0.5, True), t, 1.0, pan=-0.2)
                elif key == 'perc':
                    self.put('drums', tom(vel, 100 + (i % 3) * 40), t, 0.6, pan=(i % 3 - 1) * 0.4)
                elif key == 'taiko':
                    self.put('drums', taiko(vel, 62 + (i % 2) * 18), t, 0.9)
                elif key == 'shaker':
                    self.put('drums', shaker(vel * 0.5), t, 1.0, pan=-0.35)
        if fill:  # bölüm sonu dolgusu
            for k, i in enumerate(range(12, 16)):
                t = self.t_of(bar, i)
                if 'taiko' in d:
                    self.put('drums', taiko(0.8 + k * 0.05, 90 - k * 8), t, 0.8)
                else:
                    self.put('drums', tom(0.7 + k * 0.08, 180 - k * 25), t, 0.7, pan=0.5 - k * 0.33)

    def bass(self, bar: int, sec: Section):
        ch = self.chord_at(bar)
        root = ch[0] - 24
        while root < 28:
            root += 12
        name = self.r.inst.get('bass', 'saw')
        pat = self.r.extra.get('bass_pattern', 'x.x.x.x.x.x.x.x.')
        for i, c in enumerate(pat):
            if c == '.':
                continue
            m = root + (12 if c == 'o' else 7 if c == '5' else 0)
            gap = next((j - i for j in range(i + 1, len(pat)) if pat[j] != '.'), len(pat) - i)
            dur = self.step * min(gap, 4) * 0.92
            if c == 'L':  # uzun nota
                m, dur = root, self.step * 8
            v = sec.energy * 0.9
            fn = {'saw': lambda: bass_saw(m, dur, v, cut=self.r.extra.get('bass_cut', 900)), 'fm': lambda: bass_fm(m, dur, v), 'dist': lambda: bass_dist(m, dur, v),
                  'sub': lambda: S.osc('sine', S.mtof(m), dur) * S.adsr(dur, 0.005, 0.1, 0.9, 0.05) * v}[name]
            self.put('bass', fn(), self.t_of(bar, i), 0.8)

    def harmony(self, bar: int, sec: Section):
        if bar % 2 == 1 and self.r.progression[bar % len(self.r.progression)] == self.r.progression[(bar - 1) % len(self.r.progression)]:
            return
        ch = self.chord_at(bar)
        notes = [m + self.r.extra.get('pad_oct', 0) for m in ch]
        name = self.r.inst.get('harm', 'pad')
        d = self.bar * (1.0 if name != 'epiano' else 1.0)
        if name == 'pad':
            self.put('harm', pad(notes, d + 0.4, sec.energy * 0.9, cut=self.r.extra.get('pad_cut', 2400)), self.t_of(bar, 0), 0.6)
        elif name == 'choir':
            self.put('harm', choir(notes, d + 0.5, sec.energy * 0.8, self.r.extra.get('vowel', 'a')), self.t_of(bar, 0), 0.55)
        elif name == 'epiano':
            for i in (0, 6, 10):
                self.put('harm', S.to_stereo(sum(epiano(m, self.beat * 2, 0.35) for m in notes), (i - 6) / 12), self.t_of(bar, i), 0.55)
        elif name == 'stab':
            for i in self.r.extra.get('stab_steps', (0, 3, 6, 10)):
                self.put('harm', S.to_stereo(sum(pluck(m, self.step * 2.5, 0.5, 3500) for m in notes)), self.t_of(bar, i), 0.5)

    def arp(self, bar: int, sec: Section):
        ch = self.chord_at(bar)
        notes = [m + 12 for m in ch] + [ch[0] + 24]
        pat = self.r.arp_pattern
        if pat == 'updown':
            seq = notes + notes[-2:0:-1]
        elif pat == 'random':
            seq = [notes[int(self.rng.integers(0, len(notes)))] for _ in range(8)]
        else:
            seq = notes
        name = self.r.inst.get('arp', 'pluck')
        rate = self.r.extra.get('arp_rate', 1)  # 1 = 16'lık, 2 = 8'lik
        for k, i in enumerate(range(0, 16, rate)):
            m = seq[k % len(seq)]
            dur = self.step * rate * 1.4
            v = sec.energy * (0.95 if i % 4 == 0 else 0.7)
            if name == 'pluck':
                x = pluck(m, dur, v, self.r.extra.get('arp_bright', 2500))
            elif name == 'ks':
                x = ks(m, dur * 3, v)
            elif name == 'bell':
                x = bell_lead(m + 12, dur * 3, v * 0.6)
            else:
                x = epiano(m, dur * 2, v)
            self.put('arp', x, self.t_of(bar, i), 0.45, pan=0.35 * np.sin(k * 1.3))

    # ---- melodi
    def compose_phrase(self, bars: int) -> list[tuple[float, float, int]]:
        """(adım, uzunluk adım, derece) listesi. Akor tonları vurgulu zamanlarda, geçiş notaları zayıf zamanlarda."""
        rhythms = [
            [(0, 3), (3, 3), (6, 2), (8, 4), (12, 4)],
            [(0, 2), (2, 2), (4, 4), (8, 2), (10, 2), (12, 4)],
            [(0, 6), (6, 2), (8, 6), (14, 2)],
            [(0, 4), (4, 2), (6, 2), (8, 8)],
            [(0, 1), (1, 1), (2, 2), (4, 2), (6, 2), (8, 3), (11, 5)],
            [(2, 2), (4, 2), (6, 4), (10, 2), (12, 4)],
        ]
        out = []
        lo, hi = self.r.melody_range
        cur = int(self.rng.integers(lo + 2, hi - 1))
        for b in range(bars):
            rh = rhythms[int(self.rng.integers(0, len(rhythms)))]
            for k, (st, ln) in enumerate(rh):
                strong = st % 4 == 0
                step = int(self.rng.choice([-2, -1, -1, 1, 1, 2, 0, 3, -3]))
                cur = int(np.clip(cur + step, lo, hi))
                if strong:  # akor tonuna çek (derece farkı çift → üçlü yığın üyesi)
                    deg = self.r.progression[b % len(self.r.progression)]
                    if (cur - deg) % 2 != 0:
                        cur += 1 if cur < hi else -1
                if b == bars - 1 and k == len(rh) - 1:  # cümle sonu: akor köküne in
                    deg = self.r.progression[b % len(self.r.progression)]
                    cur = deg + 7 * round((cur - deg) / 7)
                out.append((b * 16 + st, ln, cur))
        return out

    def melody_plan(self):
        """A A' B A'' yapısı: 2 barlık motif, varyasyonlar ve ikinci tema."""
        A = self.compose_phrase(2)
        B = self.compose_phrase(2)
        def vary(ph, amt):
            res = []
            for st, ln, dg in ph:
                if self.rng.random() < amt:
                    dg += int(self.rng.choice([-1, 1, 2]))
                res.append((st, ln, dg))
            return res
        return [A, vary(A, 0.3), B, vary(A, 0.5)]

    def lead(self, bar: int, sec: Section, plan, base_bar: int):
        rel = bar - base_bar
        ph = plan[(rel // 2) % 4]
        half = rel % 2
        name = self.r.inst.get('lead', 'saw')
        sc = SCALES['minor' if self.r.scale in ('minor', 'dorian', 'phrygian', 'harmonic') else 'major']
        for st, ln, dg in ph:
            if not (half * 16 <= st < half * 16 + 16):
                continue
            if self.r.pentatonic_lead:
                pent = [0, 2, 4, 7, 9] if self.r.scale in ('major', 'lydian', 'mixolydian') else [0, 3, 5, 7, 10]
                o, i = divmod(dg, 5)
                m = self.r.root + self.r.lead_octave + pent[i] + 12 * o
            else:
                m = degree_note(self.r.root + self.r.lead_octave, self.scale, dg)
            dur = ln * self.step * 0.95
            v = sec.energy * 0.85
            x = {'saw': lambda: lead_saw(m, dur, v), 'super': lambda: lead_super(m, dur, v), 'flute': lambda: flute(m, dur, v),
                 'bell': lambda: bell_lead(m, dur * 2.5, v * 0.7), 'ks': lambda: ks(m, dur * 3, v), 'epiano': lambda: epiano(m, dur * 2, v)}[name]()
            self.put('lead', x, self.t_of(bar, st - half * 16), 0.5)
        _ = sc

    def fx(self, bar: int, sec: Section, next_sec: Section | None, last_bar_of_sec: bool):
        if bar == 0 or (last_bar_of_sec is False and False):
            pass
        if last_bar_of_sec and next_sec and next_sec.energy > sec.energy:
            self.put('fx', noise_riser(self.bar, 0.35), self.t_of(bar, 0), 0.5)
        if 'crash' in sec.layers and bar == self.sec_start:
            self.put('fx', crash(0.5), self.t_of(bar, 0), 0.5)
            if 'kick' in sec.layers:
                self.put('fx', sub_drop(1.2, 0.6), self.t_of(bar, 0), 0.5)

    # ---- yürüt
    def render(self) -> np.ndarray:
        bar = 0
        plan = self.melody_plan()
        secs = self.r.sections
        for si, sec in enumerate(secs):
            self.sec_start = bar
            nxt = secs[si + 1] if si + 1 < len(secs) else secs[0]
            if 'lead2' in sec.layers:
                plan = self.melody_plan()
            for b in range(sec.bars):
                L = sec.layers
                if L & {'kick', 'snare', 'clap', 'hats', 'perc', 'taiko', 'hat'}:
                    self.drums(bar, sec)
                if 'bass' in L:
                    self.bass(bar, sec)
                if 'harm' in L:
                    self.harmony(bar, sec)
                if 'arp' in L:
                    self.arp(bar, sec)
                if 'lead' in L or 'lead2' in L:
                    self.lead(bar, sec, plan, self.sec_start)
                self.fx(bar, sec, nxt, b == sec.bars - 1)
                bar += 1
        return self.mixdown()

    def mixdown(self) -> np.ndarray:
        st = self.stems
        beats = np.array(self.kicks)
        sc_depth = self.r.extra.get('sidechain', 0.45)
        if len(beats):
            for k in ('bass', 'harm', 'arp'):
                st[k] = S.sidechain(st[k], beats, sc_depth * (0.7 if k == 'bass' else 1.0), 0.2)
        st['bass'] = S.filt(st['bass'], 'lp', 5000)
        st['lead'] = S.echo(st['lead'].mean(axis=1), self.beat * 0.75, 0.3, 0.25, 4, 3500)
        st['lead'] = S.widen(st['lead'], 0.25)
        send = st['harm'] * 0.5 + st['arp'] * 0.6 + st['lead'] * 0.6 + st['drums'] * 0.12 + st['fx'] * 0.5
        rev = S.reverb(send, self.r.reverb, damp=0.4, wet=1.0, width=1.0, predelay=0.02) - S.to_stereo(send.mean(axis=1)) * 0.5
        mix = st['drums'] * 1.0 + st['bass'] * 0.9 + st['harm'] * 0.7 + st['arp'] * 0.7 + st['lead'] * 0.85 + st['fx'] * 0.6 + rev * 0.45
        mix = S.filt(mix, 'hp', 28)
        # kusursuz döngü: L'den sonra taşan kuyruğu başa ekle
        Ln = S.n_samples(self.L)
        tail = mix[Ln:]
        out = mix[:Ln].copy()
        Ls = S.n_samples(self.loop_start)
        out[Ls:Ls + len(tail)] += tail[:max(0, min(len(tail), Ln - Ls))]
        # yumuşak bus sıkıştırma + sınırlayıcı
        out = S.drive(out / (np.max(np.abs(out)) + 1e-9) * 1.4, 1.3)
        return S.loudness_normalize(out, self.r.master_rms, -1.0)


# ============================================================ tarifler

def secs(*spec):
    return [Section(n, b, set(l.split()), e) for n, b, l, e in spec]


FULL = 'kick snare clap hats bass harm arp crash fill'
RECIPES: list[Recipe] = [
    Recipe('menu', 'Overdrive Ana Tema', 118, 61, 'minor', [0, 6, 5, 6, 0, 6, 5, 4],  # C#m: i VII VI VII ... V
           secs(('intro', 4, 'harm arp', 0.7), ('build', 4, 'harm arp kick hats bass', 0.85), ('theme', 8, FULL + ' lead', 1.0),
                ('break', 4, 'harm lead arp', 0.75), ('theme2', 8, FULL + ' lead2', 1.0), ('outro', 4, 'harm arp kick hats bass', 0.85)),
           {'kick': 'o...x...o...x...', 'snare': '....x.......x...', 'clap': '....x.......x...', 'hat': '..x...x...x...x.', 'ohat': '......-.......-.'},
           {'bass': 'saw', 'harm': 'pad', 'arp': 'pluck', 'lead': 'super'}, seed=11, melody_range=(2, 11), lead_octave=12,
           extra={'bass_pattern': 'x.xox.xox.xox.xo', 'arp_rate': 1, 'sidechain': 0.5}),
    Recipe('lobby', 'Soyunma Odası', 96, 65, 'dorian', [0, 3, 0, 3, 5, 4, 0, 4],
           secs(('a', 8, 'harm kick hats bass arp', 0.75), ('b', 8, 'harm kick hats bass arp lead', 0.85), ('c', 8, 'harm hats bass lead2 arp', 0.7), ('d', 8, 'harm kick hats bass arp', 0.8)),
           {'kick': 'x......-x.......', 'snare': '....x.......x...', 'hat': 'x.x.x.x.x.x.x.x.', 'shaker': '..x...x...x...x.'},
           {'bass': 'fm', 'harm': 'epiano', 'arp': 'bell', 'lead': 'epiano'}, swing=0.18, seed=23, melody_range=(3, 10), chord_size=4,
           extra={'bass_pattern': 'x.....x.x.......', 'arp_rate': 2, 'sidechain': 0.15}, master_rms=-17),
    Recipe('neon_tokyo', 'Neon Yağmuru', 112, 57, 'minor', [0, 5, 2, 6],  # Am F C G
           secs(('intro', 4, 'harm arp hats', 0.7), ('a', 8, 'kick snare hats bass harm arp crash fill', 0.9), ('b', 8, FULL + ' lead', 1.0),
                ('break', 4, 'harm arp lead', 0.7), ('c', 8, FULL + ' lead2', 1.0)),
           {'kick': 'o...x...o...x...', 'snare': '....o.......o...', 'hat': 'x-x-x-x-x-x-x-x-', 'ohat': '..............x.'},
           {'bass': 'saw', 'harm': 'pad', 'arp': 'pluck', 'lead': 'saw'}, seed=37, melody_range=(0, 9),
           extra={'bass_pattern': 'xxxxxxxxxxxxxxxx'.replace('x', 'x', 16), 'arp_rate': 1, 'arp_bright': 3200, 'bass_cut': 700, 'sidechain': 0.55}),
    Recipe('sky_temple', 'Bulut Mabedi', 92, 62, 'major', [0, 4, 5, 3, 0, 4, 3, 4],  # D: I V vi IV
           secs(('intro', 4, 'harm arp', 0.6), ('a', 8, 'taiko shaker harm arp bass', 0.8), ('b', 8, 'taiko shaker harm arp bass lead fill', 0.95),
                ('c', 4, 'harm lead', 0.65), ('d', 8, 'taiko shaker harm arp bass lead2 fill crash', 1.0)),
           {'taiko': 'o.....x...o.....', 'shaker': 'x-x-x-x-x-x-x-x-'},
           {'bass': 'sub', 'harm': 'choir', 'arp': 'ks', 'lead': 'flute'}, seed=41, melody_range=(2, 9), pentatonic_lead=True, chord_size=3,
           extra={'bass_pattern': 'L...............', 'arp_rate': 2, 'vowel': 'o', 'sidechain': 0.1}, reverb=0.85, master_rms=-16.5, arp_pattern='updown'),
    Recipe('volcanic_core', 'Döküm Kalbi', 140, 52, 'phrygian', [0, 0, 1, 0, 0, 0, 6, 5],  # E phrygian
           secs(('intro', 4, 'harm perc bass', 0.75), ('a', 8, 'kick snare hats bass harm perc crash fill', 0.95), ('b', 8, FULL + ' lead perc', 1.0),
                ('break', 4, 'harm perc lead', 0.75), ('c', 8, FULL + ' lead2 perc', 1.0)),
           {'kick': 'o..xo...o..xo.x.', 'snare': '....o.......o...', 'hat': 'x.x.x.x.x.x.x.x.', 'perc': '...x......x...x.'},
           {'bass': 'dist', 'harm': 'pad', 'arp': 'pluck', 'lead': 'saw'}, seed=53, melody_range=(0, 8),
           extra={'bass_pattern': 'x.xxx.xxx.xxx.xx', 'pad_cut': 1500, 'kick_tone': 0.9, 'sidechain': 0.4}, master_rms=-15),
    Recipe('frozen_kingdom', 'Kristal Saray', 100, 62, 'harmonic', [0, 3, 5, 4, 0, 3, 1, 4],  # Dm: i iv VI V
           secs(('intro', 4, 'harm arp', 0.6), ('a', 8, 'kick snare hats bass harm arp', 0.85), ('b', 8, 'kick snare hats bass harm arp lead crash fill', 1.0),
                ('c', 4, 'harm arp lead', 0.6), ('d', 8, 'kick snare hats bass harm arp lead2 fill', 1.0)),
           {'kick': 'o.......o..x....', 'snare': '........o.......', 'hat': 'x.x.x.xxx.x.x.xx', 'ohat': '......x.......x.'},
           {'bass': 'fm', 'harm': 'pad', 'arp': 'bell', 'lead': 'bell'}, seed=67, melody_range=(2, 10),
           extra={'bass_pattern': 'x.......x..x....', 'arp_rate': 2, 'pad_cut': 3200, 'sidechain': 0.3}, reverb=0.9, arp_pattern='updown'),
    Recipe('overdrive_stadium', 'Final Gecesi', 128, 66, 'minor', [5, 3, 0, 4],  # F#m: VI iv i v (marş havası)
           secs(('intro', 4, 'harm kick hats', 0.8), ('a', 8, 'kick clap hats bass harm arp crash fill', 0.95), ('b', 8, FULL + ' lead', 1.0),
                ('break', 4, 'harm lead arp', 0.7), ('c', 8, FULL + ' lead2', 1.0)),
           {'kick': 'o...o...o...o...', 'clap': '....o.......o...', 'snare': '....x.......x..-', 'hat': '..o...o...o...o.', 'ohat': '..x...x...x...x.'},
           {'bass': 'saw', 'harm': 'stab', 'arp': 'pluck', 'lead': 'super'}, seed=71, melody_range=(2, 10),
           extra={'bass_pattern': '..o...o...o...o.', 'stab_steps': (0, 3, 6, 10, 12), 'sidechain': 0.6, 'bass_cut': 1200}, master_rms=-14.5),
    Recipe('training', 'Laboratuvar Isınması', 88, 53, 'dorian', [0, 3, 6, 3],
           secs(('a', 8, 'kick snare hats bass harm', 0.7), ('b', 8, 'kick snare hats bass harm arp lead', 0.8), ('c', 8, 'hats bass harm lead2', 0.65), ('d', 8, 'kick snare hats bass harm arp', 0.75)),
           {'kick': 'o.....x...o.....', 'snare': '....x.......x...', 'hat': 'x-x-x-x-x-x-x-x-'},
           {'bass': 'fm', 'harm': 'epiano', 'arp': 'ks', 'lead': 'epiano'}, swing=0.22, seed=83, melody_range=(2, 9), chord_size=4,
           extra={'bass_pattern': 'x.....x...x.....', 'arp_rate': 2, 'sidechain': 0.1}, master_rms=-17.5),
]


def stinger(kind: str) -> np.ndarray:
    """Kısa müzikal vurgular (zafer, yenilgi, raund)."""
    S.seed(zlib.crc32(kind.encode()))
    if kind == 'victory':
        bpm, d = 132, 6.5
        b = 60 / bpm
        out = np.zeros((S.n_samples(d), 2))
        prog = [([66, 70, 73], 0, 1), ([68, 71, 75], 1, 1), ([69, 73, 76], 2, 1), ([71, 75, 78, 83], 3, 4)]
        for notes, beat, length in prog:
            seg = sum(lead_super(m, b * length * 0.98, 0.8) for m in notes) / 2
            S.mix_at(out, S.to_stereo(seg), beat * b)
            S.mix_at(out, S.to_stereo(kick(1.0)), beat * b)
        S.mix_at(out, crash(0.7), 3 * b)
        S.mix_at(out, S.to_stereo(sub_drop(1.5, 0.8)), 3 * b)
        S.mix_at(out, S.to_stereo(sum(bell_lead(m, 2.5, 0.25) for m in (90, 95))), 3 * b)
        S.mix_at(out, pad([59, 66, 71, 75], 4.0, 0.8, 3000, 0.3), 3 * b)
    elif kind == 'defeat':
        d = 5.5
        out = np.zeros((S.n_samples(d), 2))
        for i, notes in enumerate(([62, 65, 69], [60, 63, 67], [58, 62, 65], [57, 61, 64])):
            L = 2.4 if i == 3 else 0.9
            S.mix_at(out, pad(notes, L, 0.9, 1800, 0.08), i * 0.75)
        S.mix_at(out, S.to_stereo(sum(epiano(m, 3.0, 0.4) for m in (45, 57))), 2.25)
    elif kind == 'round_win':
        d = 2.8
        out = np.zeros((S.n_samples(d), 2))
        for i, m in enumerate((72, 76, 79, 84)):
            S.mix_at(out, S.to_stereo(lead_super(m, 0.5 if i < 3 else 1.6, 0.6)), i * 0.12)
        S.mix_at(out, S.to_stereo(kick(0.9)), 0.36)
        S.mix_at(out, crash(0.4), 0.36)
    else:  # round_lose
        d = 2.8
        out = np.zeros((S.n_samples(d), 2))
        for i, m in enumerate((67, 63, 60)):
            S.mix_at(out, S.to_stereo(lead_saw(m, 0.45 if i < 2 else 1.5, 0.6, cut=2500)), i * 0.22)
        S.mix_at(out, pad([48, 55, 63], 2.2, 0.6, 1500, 0.05), 0.44)
    out = S.reverb(out, 0.8, wet=0.35)
    out = S.fade(S.filt(out, 'hp', 28), 0.002, 0.6)
    return S.loudness_normalize(out, -15.5, -1.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--wav-dir', default=str(Path(__file__).parent / 'cache' / 'music'))
    a = ap.parse_args()
    only = set(a.only.split(',')) if a.only else None
    wd = Path(a.wav_dir)
    manifest = {'generator': 'tools/asset-generation/audio/gen_music.py', 'tracks': {}, 'stingers': {}}
    for r in RECIPES:
        if only and r.id not in only:
            continue
        t0 = time.time()
        S.seed(r.seed)
        c = Composer(r)
        x = c.render()
        wav = wd / f'{r.id}.wav'
        S.write_wav(wav, x)
        S.encode(wav, OUT / r.id, kbps_mp3=192, ogg_q=5)
        manifest['tracks'][r.id] = {'title': r.title, 'bpm': r.bpm, 'bars': c.total_bars, 'durationSec': round(len(x) / SR, 3), 'loop': True,
                                    'loopStartSec': round(c.loop_start, 4), 'loopEndSec': round(len(x) / SR, 3), 'key': f'{r.root}:{r.scale}', 'files': f'music/{r.id}'}
        print(f'  {r.id:18s} {r.bpm:5.0f} BPM {c.total_bars:3d} bar {len(x) / SR:6.1f}s  rms {S.rms_db(x):6.1f} dB  ({time.time() - t0:.1f}s)', flush=True)
    for k in ('victory', 'defeat', 'round_win', 'round_lose'):
        if only and f'stinger_{k}' not in only and only:
            continue
        x = stinger(k)
        wav = wd / f'stinger_{k}.wav'
        S.write_wav(wav, x)
        S.encode(wav, OUT / f'stinger_{k}', kbps_mp3=192, ogg_q=5)
        manifest['stingers'][k] = {'durationSec': round(len(x) / SR, 3), 'files': f'music/stinger_{k}'}
        print(f'  stinger_{k:10s} {len(x) / SR:5.1f}s')
    if not only:
        (ROOT / 'assets' / 'audio' / 'music-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
