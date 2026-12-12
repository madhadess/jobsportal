"""
Saç üretimi: kafa kubbesi (kapak) + stile özgü tutamlar.

Tutamlar Catmull-Rom yolları boyunca incelen yassı konilerdir. Uzun saçlarda (arka perde, at kuyruğu,
örgü) köşeler kök→uç boyunca head → hair1 → hair2 kemiklerine dağıtılır; istemci bu kemiklere
yay-sönüm (spring) ikincil hareketi uygular.
"""
import math
import random
from mathutils import Vector
from yt_mesh import Part, loft, ellipsoid, catmull, lerp, smoothstep


def _filter_faces(part, keep):
    """keep(face_center) False olan yüzleri at, kullanılmayan köşeleri sıkıştır."""
    faces = [f for f in part.faces if keep(sum((part.verts[i] for i in f), Vector()) / len(f))]
    used = sorted({i for f in faces for i in f})
    remap = {o: n for n, o in enumerate(used)}
    part.verts = [part.verts[i] for i in used]
    part.faces = [tuple(remap[i] for i in f) for f in faces]
    return part


class HairBuilder:
    def __init__(self, skel, head, spec, seed):
        self.skel = skel
        self.head = head
        self.hh = head.hh
        self.c = head.c
        self.spec = spec
        h = spec['model']['hair']
        self.style = h['style']
        self.vol = h['volume']
        self.len = h['length']
        self.rng = random.Random(seed)
        self.parts = []

    # Kafa yüzeyine göre nokta: küresel açılar (theta: tepeden, phi: +X'ten başlayarak, -Y = ön = phi -90°)
    def surf(self, theta, phi, lift=1.0):
        rx, ry, rz = self.head.r
        v = Vector((math.sin(theta) * math.cos(phi) * rx, math.sin(theta) * math.sin(phi) * ry, math.cos(theta) * rz))
        v = self.head.deform(v)
        n = Vector((v.x / rx ** 2, v.y / ry ** 2, v.z / rz ** 2)).normalized()
        return self.c + v * lift, n

    def cap(self, front_z=0.2, back_z=-0.36, side_z=-0.1, lift=1.07, mat='hair'):
        """Kafa kubbesi: önde alın çizgisi, yanlarda kulak üstü, arkada ense."""
        rx, ry, rz = self.head.r
        part = Part('hair_cap', mat, ('rigid', 'head'))
        L = lift * (0.96 + 0.06 * self.vol)
        ellipsoid(part, self.c, (rx * L, ry * L, rz * L), segs=28, rings=18,
                  deform=lambda v: self.head.deform(v / L) * L)
        hh = self.hh
        c = self.c

        def keep(p):
            d = p - c
            # yöne göre hairline yüksekliği: ön (-Y) front_z, yan side_z, arka back_z
            ang = math.atan2(d.y, d.x)  # -π/2 = ön
            fr = max(0.0, -math.sin(ang))
            bk = max(0.0, math.sin(ang))
            zl = (front_z * fr ** 2 + back_z * bk ** 1.5 + side_z * (1 - fr ** 2) * (1 - bk ** 1.5)) * hh
            return d.z > zl
        _filter_faces(part, keep)
        self.parts.append(part)
        return part

    def strand(self, pts, r0, flat=0.55, mat='hair', segs=6, bind=None, tip_mat=None, tip_frac=0.35, r1=0.0, sharp=1.6):
        part = Part('strand', mat, bind or ('rigid', 'head'))
        path = catmull(pts, 5)
        rings = loft(part, path, lambda u: ((r0 * (1 - u) ** (1 / sharp) + 0.0006) if r1 == 0 else lerp(r0, r1, u), ((r0 * (1 - u) ** (1 / sharp) + 0.0006) if r1 == 0 else lerp(r0, r1, u)) * flat),
                     segs=segs, cap_start=True, cap_end=False, up_hint=(0, 0, 1))
        if tip_mat:
            n_rings = len(rings)
            cut = int(n_rings * (1 - tip_frac))
            fm = {}
            for fi, f in enumerate(part.faces):
                # yüzün ait olduğu halka: en küçük köşe indeksinden
                ring_i = min(f) // segs
                if ring_i >= cut:
                    fm[fi] = tip_mat
            part.face_mats = fm
        part._rings = rings
        self.parts.append(part)
        return part

    def long_weights(self, part, start_z=None):
        """Uzun tutam köşelerini kök→uç parametresine göre head/hair1/hair2'ye dağıt."""
        rings = part._rings
        n = len(rings)
        w = [None] * len(part.verts)
        for ri, ring in enumerate(rings):
            u = ri / max(1, n - 1)
            if u < 0.25:
                ww = {'head': 1.0}
            elif u < 0.6:
                t = (u - 0.25) / 0.35
                ww = {'head': 1 - t, 'hair1': t}
            else:
                t = min(1.0, (u - 0.6) / 0.4)
                ww = {'hair1': 1 - t, 'hair2': t}
            for vi in ring:
                w[vi] = ww
        for i in range(len(w)):
            if w[i] is None:
                w[i] = {'head': 1.0}
        part.bind = ('perv',)
        part.vweights = w

    def spike(self, theta, phi, length, out=0.6, up=0.0, back=0.0, side=0.0, droop=0.0, r=None, curl=0.0, tip_mat=None, segs=7, flat=0.42, long=False):
        """Kafa yüzeyinden çıkan tek tutam: normal + yön bileşenleri, yerçekimi sarkması."""
        p0, n = self.surf(theta, phi, 0.98)
        hh = self.hh
        d = (n * out + Vector((side, back, up))).normalized()
        L = length * hh
        r = r if r is not None else hh * 0.085 * self.vol
        pts = [p0 - n * hh * 0.03]
        for i in range(1, 5):
            t = i / 4
            off = d * (L * t) + Vector((0, 0, -droop * L * t * t)) + n.cross(d).normalized() * (curl * L * math.sin(math.pi * t) * 0.4)
            pts.append(p0 + off)
        s = self.strand(pts, r, flat=flat, tip_mat=tip_mat, segs=segs)
        if long:
            self.long_weights(s)
        return s

    def back_curtain(self, n, length, width=1.0, wave=0.0, spread=1.0, phi_range=(20, 160), r_mul=1.0, theta=1.25, tip_mat=None):
        """Arka uzun saç perdesi: kafanın arkasından aşağı inen geniş yassı tutamlar."""
        hh = self.hh
        out = []
        for i in range(n):
            t = i / max(1, n - 1)
            phi = math.radians(lerp(phi_range[0], phi_range[1], t))
            p0, nrm = self.surf(theta, phi, 0.99)
            L = length * hh
            pts = [p0 - nrm * hh * 0.02]
            outward = Vector((math.cos(phi), math.sin(phi), 0)) * spread
            for k in range(1, 6):
                u = k / 5
                z = -L * u
                bulge = outward * (hh * 0.12 * math.sin(math.pi * min(1, u * 1.4)) + hh * 0.06 * u)
                wv = Vector((math.cos(phi + math.pi / 2), math.sin(phi + math.pi / 2), 0)) * (wave * hh * 0.08 * math.sin(u * 7 + i))
                pts.append(p0 + Vector((0, hh * 0.05 * u, z)) + bulge + wv)
            s = self.strand(pts, hh * 0.085 * width * r_mul, flat=0.35, segs=6, tip_mat=tip_mat)
            self.long_weights(s)
            out.append(s)
        return out

    def bangs(self, n, length, sweep=0.0, spread=0.32, blunt=False, z0=0.17, r=0.07, cover=None):
        """Alın perçemi: alın çizgisinden aşağı/yana inen tutamlar."""
        hh = self.hh
        out = []
        for i in range(n):
            t = (i / max(1, n - 1)) * 2 - 1
            fx = t * spread
            theta = math.radians(lerp(30, 62, 1 - abs(t) * 0.3))
            phi = math.radians(-90 + t * 55)
            p0, nrm = self.surf(theta, phi, 1.02)
            L = length * hh * (1.0 if blunt else lerp(0.8, 1.15, self.rng.random()))
            if cover is not None and (t * cover) > 0.2:
                L *= 1.6
            pts = [p0 - nrm * hh * 0.02]
            for k in range(1, 5):
                u = k / 4
                fwd = Vector((0, -hh * 0.08 * math.sin(math.pi * u * 0.6), 0))
                pts.append(p0 + fwd + Vector((sweep * hh * 0.25 * u + t * hh * 0.05 * u, 0, -L * u)))
            s = self.strand(pts, hh * r * self.vol, flat=0.4, segs=6, sharp=(4.0 if blunt else 1.4))
            out.append(s)
        return out

    def bun(self, pos, rad, mat='hair'):
        part = Part('bun', mat, ('rigid', 'head'))
        ellipsoid(part, pos, (rad, rad, rad * 0.9), segs=14, rings=10)
        self.parts.append(part)
        return part

    def build(self):
        st = self.style
        hh = self.hh
        V, Ln = self.vol, self.len
        R = self.rng
        tip = 'hair_tip'
        if st == 'spiky_short':
            self.cap(front_z=0.22, back_z=-0.3, side_z=-0.02)
            for i in range(12):
                th = math.radians(lerp(25, 100, (i % 4) / 3) + R.uniform(-8, 8))
                ph = math.radians(lerp(-20, 200, i / 11) + R.uniform(-10, 10))
                self.spike(th, ph, R.uniform(0.34, 0.5) * (0.6 + Ln) * V, out=0.85, up=0.35, back=0.55, droop=0.12, r=hh * 0.115 * V, curl=R.uniform(-0.35, 0.35))
            for i in range(5):
                t = i / 4 * 2 - 1
                self.spike(math.radians(36 + abs(t) * 10), math.radians(-90 + t * 48), 0.34 * V, out=0.35, up=-0.55, back=-0.3, side=t * 0.45, droop=0.12, r=hh * 0.1, curl=t * 0.4)
            for sx in (1, -1):
                self.spike(math.radians(85), math.radians(-90 + sx * 80), 0.32, out=0.2, up=-1.0, side=0.0, r=hh * 0.05)
        elif st == 'wild_flame':
            self.cap(front_z=0.24, back_z=-0.28, side_z=0.0)
            for i in range(13):
                th = math.radians(R.uniform(10, 80))
                ph = math.radians(R.uniform(-80, 260))
                self.spike(th, ph, R.uniform(0.6, 0.95) * V, out=0.55, up=0.95, back=0.4, curl=R.uniform(-0.5, 0.5), r=hh * 0.1 * V, tip_mat=tip, segs=7)
            for i in range(8):
                ph = math.radians(R.uniform(100, 240))
                self.spike(math.radians(R.uniform(70, 110)), ph, R.uniform(0.4, 0.6) * V, out=0.8, up=0.3, back=0.6, r=hh * 0.08, tip_mat=tip)
            for i in range(5):
                t = i / 4 * 2 - 1
                self.spike(math.radians(35), math.radians(-90 + t * 45), 0.38, out=0.4, up=0.6, back=-0.2, side=t * 0.3, r=hh * 0.07, tip_mat=tip)
        elif st == 'hime_long':
            self.cap(front_z=0.26, back_z=-0.4, side_z=0.05, lift=1.06)
            self.bangs(9, 0.3, spread=0.3, blunt=True, r=0.062)
            for sx in (1, -1):  # yan perçemler (hime kesimi): yanakta düz kesim
                p0, n = self.surf(math.radians(70), math.radians(-90 + sx * 62), 1.02)
                pts = [p0, p0 + Vector((sx * hh * 0.03, -hh * 0.02, -hh * 0.35)), p0 + Vector((sx * hh * 0.035, -hh * 0.01, -hh * 0.62))]
                self.strand(pts, hh * 0.07, flat=0.35, sharp=5.0)
            self.back_curtain(11, 2.9 * Ln + 0.4, width=1.0, spread=0.6, phi_range=(5, 175))
        elif st == 'shadow_bangs':
            self.cap(front_z=0.2, back_z=-0.34, side_z=-0.05)
            self.bangs(7, 0.46, sweep=-0.7, spread=0.34, cover=-1, r=0.07)
            for i in range(12):
                ph = math.radians(R.uniform(20, 200))
                self.spike(math.radians(R.uniform(60, 115)), ph, R.uniform(0.4, 0.7) * Ln + 0.25, out=0.5, up=-0.5, back=0.6, droop=0.2, r=hh * 0.07, curl=R.uniform(-0.3, 0.3))
            for i in range(5):
                self.spike(math.radians(R.uniform(15, 45)), math.radians(R.uniform(30, 150)), 0.35, out=0.7, up=0.4, back=0.5, r=hh * 0.065)
        elif st == 'high_ponytail':
            self.cap(front_z=0.24, back_z=-0.32, side_z=0.0, lift=1.04)
            self.bangs(6, 0.3, sweep=0.35, spread=0.3, r=0.06)
            for sx in (1, -1):
                p0, n = self.surf(math.radians(72), math.radians(-90 + sx * 66), 1.02)
                self.strand([p0, p0 + Vector((sx * hh * 0.02, -hh * 0.03, -hh * 0.3)), p0 + Vector((sx * hh * 0.05, -hh * 0.02, -hh * 0.5))], hh * 0.045, flat=0.4)
            base, n = self.surf(math.radians(40), math.radians(95), 1.05)
            self.ponytail_base = base
            self.bun(base, hh * 0.08)
            for i in range(8):
                a = 2 * math.pi * i / 8
                off = Vector((math.cos(a), 0, math.sin(a))) * hh * 0.05
                L = hh * (1.5 + 1.6 * Ln) * R.uniform(0.85, 1.05)
                pts = [base + off * 0.5, base + off + Vector((0, hh * 0.3, hh * 0.1)), base + off * 1.4 + Vector((0, hh * 0.45, -L * 0.35)),
                       base + off * 1.2 + Vector((0, hh * 0.4, -L * 0.7)), base + off * 0.6 + Vector((0, hh * 0.32, -L))]
                s = self.strand(pts, hh * 0.08, flat=0.6, segs=6)
                self.long_weights(s)
        elif st == 'cropped_band':
            self.cap(front_z=0.26, back_z=-0.28, side_z=0.02, lift=1.025)
            for i in range(24):
                th = math.radians(R.uniform(5, 95))
                ph = math.radians(R.uniform(-90, 270))
                self.spike(th, ph, R.uniform(0.07, 0.12) * V, out=1.0, up=0.2, back=0.2, r=hh * 0.045, segs=5)
        elif st == 'windswept_bob':
            self.cap(front_z=0.22, back_z=-0.36, side_z=-0.08)
            for i in range(14):
                ph = math.radians(lerp(-40, 220, i / 13))
                th = math.radians(R.uniform(45, 85))
                self.spike(th, ph, R.uniform(0.45, 0.62) * (0.6 + Ln), out=0.4, up=-0.65, side=0.55, back=0.2, droop=0.15, r=hh * 0.085 * V, curl=0.4)
            self.bangs(6, 0.34, sweep=0.9, spread=0.3, r=0.065)
            for i in range(4):
                self.spike(math.radians(R.uniform(20, 50)), math.radians(R.uniform(-30, 60)), 0.32, out=0.6, up=0.6, side=0.8, r=hh * 0.06, curl=0.6)
        elif st == 'topknot':
            self.cap(front_z=0.25, back_z=-0.32, side_z=0.02, lift=1.035)
            top, n = self.surf(math.radians(12), math.radians(90), 1.04)
            self.bun(top + Vector((0, 0, hh * 0.05)), hh * 0.1)
            for i in range(5):
                a = R.uniform(-0.3, 0.3)
                pts = [top + Vector((a * hh * 0.1, 0, hh * 0.1)), top + Vector((a * hh * 0.15, hh * 0.25, hh * 0.08)), top + Vector((a * hh * 0.2, hh * 0.45, -hh * 0.3)), top + Vector((a * hh * 0.2, hh * 0.5, -hh * (0.6 + Ln)))]
                s = self.strand(pts, hh * 0.06, flat=0.5)
                self.long_weights(s)
            for sx in (1, -1):
                p0, n = self.surf(math.radians(40), math.radians(-90 + sx * 30), 1.02)
                self.strand([p0, p0 + Vector((sx * hh * 0.12, -hh * 0.08, -hh * 0.2)), p0 + Vector((sx * hh * 0.16, -hh * 0.06, -hh * 0.62))], hh * 0.045, flat=0.4)
        elif st == 'twin_buns':
            self.cap(front_z=0.24, back_z=-0.34, side_z=-0.04, lift=1.04)
            self.bangs(7, 0.3, spread=0.3, r=0.06)
            for sx in (1, -1):
                bp, n = self.surf(math.radians(32), math.radians(90 - sx * 70), 1.06)
                bp = bp + n * hh * 0.06
                self.bun(bp, hh * 0.115)
                for i in range(3):
                    pts = [bp + Vector((sx * hh * 0.05, hh * 0.05, -hh * 0.05)), bp + Vector((sx * hh * (0.12 + i * 0.03), hh * 0.12, -hh * 0.3)), bp + Vector((sx * hh * (0.14 + i * 0.04), hh * 0.15, -hh * (0.5 + Ln * 0.5)))]
                    s = self.strand(pts, hh * 0.05, flat=0.5)
                    self.long_weights(s)
        elif st == 'side_braid':
            self.cap(front_z=0.24, back_z=-0.36, side_z=-0.06)
            self.bangs(5, 0.33, sweep=-0.4, spread=0.28, r=0.065)
            for i in range(9):
                ph = math.radians(lerp(0, 180, i / 8))
                self.spike(math.radians(R.uniform(70, 100)), ph, 0.4, out=0.35, up=-0.9, back=0.3, droop=0.1, r=hh * 0.08)
            # örgü: sol omuzdan öne
            start, n = self.surf(math.radians(95), math.radians(30), 1.0)
            ch = self.skel.J['chest']
            end = Vector((self.skel.shoulder_x * 0.55, -self.skel.H * 0.07, self.skel.z_chest - self.skel.H * 0.04 - Ln * self.skel.H * 0.06))
            path = catmull([start, start + Vector((hh * 0.05, -hh * 0.1, -hh * 0.3)), end.lerp(start, 0.4) + Vector((hh * 0.05, -hh * 0.15, 0)), end], 3)
            braid = Part('braid', 'hair', ('perv',))
            ws = []
            for i, p in enumerate(path):
                u = i / (len(path) - 1)
                n0 = len(braid.verts)
                ellipsoid(braid, p + Vector((math.sin(i * 1.7) * hh * 0.015, 0, 0)), (hh * 0.065 * lerp(1, 0.7, u),) * 2 + (hh * 0.075,), segs=10, rings=6)
                wz = {'head': 1.0} if u < 0.3 else {'head': 1 - (u - 0.3) / 0.7, 'chest': (u - 0.3) / 0.7}
                ws += [wz] * (len(braid.verts) - n0)
            tie = len(braid.verts)
            braid.vweights = ws
            self.parts.append(braid)
        elif st == 'feral_mane':
            self.cap(front_z=0.2, back_z=-0.3, side_z=-0.02, lift=1.08)
            for i in range(26):
                th = math.radians(R.uniform(15, 120))
                ph = math.radians(R.uniform(-40, 220))
                longish = ph > math.radians(30) and ph < math.radians(150)
                L = R.uniform(0.6, 1.0) * (0.5 + Ln) * V * (1.3 if longish else 0.8)
                self.spike(th, ph, L, out=0.9, up=0.1, back=0.7, droop=0.45, r=hh * 0.11 * V, curl=R.uniform(-0.6, 0.6), tip_mat=tip, long=longish)
            for i in range(6):
                t = i / 5 * 2 - 1
                self.spike(math.radians(30 + abs(t) * 15), math.radians(-90 + t * 50), 0.45, out=0.5, up=0.2, back=-0.3, side=t * 0.5, droop=0.3, r=hh * 0.08, tip_mat=tip)
        elif st == 'wavy_long':
            self.cap(front_z=0.24, back_z=-0.4, side_z=0.0, lift=1.06)
            # orta ayrım perçem
            for sx in (1, -1):
                for i in range(3):
                    p0, n = self.surf(math.radians(28 + i * 8), math.radians(-90 + sx * (8 + i * 16)), 1.03)
                    pts = [p0, p0 + Vector((sx * hh * 0.12, -hh * 0.1, -hh * 0.15)), p0 + Vector((sx * hh * 0.2, -hh * 0.06, -hh * 0.4)), p0 + Vector((sx * hh * 0.24, -hh * 0.02, -hh * (0.55 + i * 0.1)))]
                    self.strand(pts, hh * 0.06, flat=0.4)
            self.back_curtain(12, 2.8 * Ln + 0.4, width=1.05, wave=1.0, spread=0.85, phi_range=(-10, 190))
        else:
            self.cap()
        return self.parts
