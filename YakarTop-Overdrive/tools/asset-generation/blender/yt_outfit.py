"""
Kıyafetler, ayakkabılar ve aksesuarlar.

Kıyafet kabukları gövde/uzuv loft profillerinin büyütülmüş kopyalarıdır; bu sayede aynı kemik
zincirlerine aynı şekilde bağlanır ve animasyonda gövdeyle birlikte doğal deforme olur.
Açık yüzeyler (açık ceket, etek, pelerin) iki katmanlı üretilir (ters normallerle), böylece
ters-kabuk kontur çizgisi her iki yüzde de doğru çalışır.
"""
import math
from mathutils import Vector, Matrix
from yt_mesh import Part, loft, ellipsoid, catmull, lerp, smoothstep, box, rounded_box, disc
from yt_body import build_torso, build_arm, build_leg, limb_scale, arm_path, leg_path


def vertex_normals(part):
    acc = [Vector((0, 0, 0)) for _ in part.verts]
    for f in part.faces:
        a, b, c = part.verts[f[0]], part.verts[f[1]], part.verts[f[2]]
        n = (b - a).cross(c - a)
        for i in f:
            acc[i] += n
    return [n.normalized() if n.length > 1e-12 else Vector((0, 0, 1)) for n in acc]


def double_side(part, offset):
    """Açık levhayı iki yüzlü yapar: ters yönlü ikinci katman normal boyunca içe kaydırılır."""
    ns = vertex_normals(part)
    n0 = len(part.verts)
    for i in range(n0):
        part.verts.append(part.verts[i] - ns[i] * offset)
    extra = [tuple(reversed([i + n0 for i in f])) for f in part.faces]
    fm = dict(part.face_mats)
    nf = len(part.faces)
    for k, v in list(fm.items()):
        fm[k + nf] = v
    part.faces += extra
    part.face_mats = fm
    if part.bind[0] == 'perv' and part.vweights:
        part.vweights = part.vweights + part.vweights[:n0]
    return part


def tag_faces(part, fn, mat):
    """Yüz merkezine göre malzeme ataması (manşet, taban, şerit...)."""
    for fi, f in enumerate(part.faces):
        c = sum((part.verts[i] for i in f), Vector()) / len(f)
        if fn(c):
            part.face_mats[fi] = mat


class Outfit:
    def __init__(self, skel, head, spec):
        self.skel = skel
        self.head = head
        self.spec = spec
        self.m = spec['model']
        self.parts = []
        self.H = skel.H
        # Gövde malzemeleri: kıyafetin altında kalan bölgeler
        self.body_mats = {'torso': 'skin', 'arms': 'skin', 'legs': 'skin', 'upper_legs': None}

    def add(self, p):
        self.parts.append(p)
        return p

    # ─────────────────────────── ÜST ───────────────────────────
    def top(self):
        t = self.m['top']
        sk, H = self.skel, self.H
        if t == 'jacket_open':
            self.body_mats['torso'] = 'inner'
            j = build_torso(sk, 'primary', scale=1.1, add=H * 0.004, z0=sk.z_hip - H * 0.04, open_front=0.42, name='jacket')
            tag_faces(j, lambda c: c.z < sk.z_hip - H * 0.02, 'secondary')
            self.add(double_side(j, H * 0.004))
            for s in ('L', 'R'):
                a = self.add(build_arm(sk, s, 'primary', scale=1.22, add=H * 0.004, u0=0.0, u1=0.88, flare=0.12, name=f'sleeve.{s}'))
                hand_z = sk.J[f'hand.{s}'].z
                tag_faces(a, lambda c, hz=hand_z: c.z < hz + H * 0.04, 'secondary')
            self.collar(H * 0.05, 'secondary', open_front=True)
        elif t == 'kimono_top':
            self.body_mats['torso'] = 'inner'
            k = self.add(build_torso(sk, 'primary', scale=1.1, add=H * 0.004, z0=sk.z_hip - H * 0.02, name='kimono'))
            self.lapel()
            for s in ('L', 'R'):
                self.add(build_arm(sk, s, 'primary', scale=1.3, add=H * 0.006, u0=0.0, u1=0.84, flare=1.35, name=f'kimono_sleeve.{s}'))
                sl = self.parts[-1]
                double_side(sl, H * 0.003)
            self.sash()
        elif t == 'bodysuit':
            self.body_mats['torso'] = 'primary'
            self.body_mats['arms'] = 'primary'
            self.suit_lines()
            self.collar(H * 0.03, 'secondary', open_front=False, tight=True)
        elif t == 'coat_long':
            self.body_mats['torso'] = 'inner'
            c = self.add(build_torso(sk, 'primary', scale=1.12, add=H * 0.005, z0=sk.z_waist - H * 0.04, name='coat'))
            tag_faces(c, lambda p: abs(p.x) < H * 0.012 and p.y < 0, 'secondary')
            for s in ('L', 'R'):
                a = self.add(build_arm(sk, s, 'primary', scale=1.25, add=H * 0.004, u0=0.0, u1=0.9, flare=0.35, name=f'coat_sleeve.{s}'))
                hz = sk.J[f'hand.{s}'].z
                tag_faces(a, lambda p, hz=hz: p.z < hz + H * 0.03, 'accent')
            self.coat_skirt(sk.z_waist - H * 0.03, sk.z_knee + H * 0.02, flare=1.55, open_front=0.22, mat='primary', trim='secondary')
            self.fur_collar()
        elif t == 'armor_heavy':
            self.body_mats['torso'] = 'inner'
            self.body_mats['arms'] = 'inner'
            a = self.add(build_torso(sk, 'primary', scale=1.12, add=H * 0.008, z0=sk.z_hip - H * 0.03, name='armor_under'))
            # göğüs plakası, karın plakaları, sırt plakası
            zc = sk.z_chest - H * 0.02
            p = Part('chest_plate', 'metal', ('chain', ['spine', 'chest'], {'blend': 0.3}))
            rounded_box(p, (0, -H * 0.06, zc), (sk.shoulder_x * 1.65, H * 0.06, H * 0.13), segs=12, rings=8, power=0.4)
            self.add(p)
            for i in range(3):
                q = Part(f'ab{i}', 'metal', ('chain', ['hips', 'spine'], {'blend': 0.3}))
                rounded_box(q, (0, -H * 0.055, sk.z_waist + H * 0.04 - i * H * 0.035), (H * 0.13 - i * H * 0.008, H * 0.03, H * 0.03), segs=10, rings=6, power=0.45)
                self.add(q)
            bp = Part('back_plate', 'metal', ('chain', ['spine', 'chest'], {'blend': 0.3}))
            rounded_box(bp, (0, H * 0.065, zc), (sk.shoulder_x * 1.5, H * 0.05, H * 0.15), segs=12, rings=8, power=0.4)
            self.add(bp)
            for s in ('L', 'R'):
                self.add(build_arm(sk, s, 'primary', scale=1.2, add=H * 0.006, u0=0.0, u1=0.5, name=f'armor_sleeve.{s}'))
            self.collar(H * 0.045, 'metal', open_front=False, tight=False)
        elif t == 'crop_jacket':
            self.body_mats['torso'] = 'skin'
            self.crop_top()
            j = build_torso(sk, 'primary', scale=1.12, add=H * 0.005, z0=sk.z_chest - H * 0.055, open_front=0.5, name='crop_jacket')
            tag_faces(j, lambda c: c.z < sk.z_chest - H * 0.045, 'secondary')
            self.add(double_side(j, H * 0.004))
            for s in ('L', 'R'):
                a = self.add(build_arm(sk, s, 'primary', scale=1.25, add=H * 0.004, u0=0.0, u1=0.55, flare=0.25, name=f'crop_sleeve.{s}'))
            self.collar(H * 0.05, 'secondary', open_front=True)
        elif t == 'hoodie':
            self.body_mats['torso'] = 'primary'
            h = self.add(build_torso(sk, 'primary', scale=1.12, add=H * 0.006, z0=sk.z_hip - H * 0.05, name='hoodie'))
            tag_faces(h, lambda c: c.z < sk.z_hip - H * 0.035, 'secondary')
            for s in ('L', 'R'):
                a = self.add(build_arm(sk, s, 'primary', scale=1.24, add=H * 0.005, u0=0.0, u1=0.92, name=f'hood_sleeve.{s}'))
                hz = sk.J[f'hand.{s}'].z
                tag_faces(a, lambda c, hz=hz: c.z < hz + H * 0.025, 'secondary')
            self.hood()
            pk = Part('pocket', 'secondary', ('chain', ['hips', 'spine'], {'blend': 0.3}))
            rounded_box(pk, (0, -H * 0.068, sk.z_waist - H * 0.03), (H * 0.12, H * 0.015, H * 0.05), segs=10, rings=6, power=0.35)
            self.add(pk)
        elif t == 'vest_wraps':
            self.body_mats['torso'] = 'skin'
            self.wraps_torso()
            v = build_torso(sk, 'primary', scale=1.12, add=H * 0.005, z0=sk.z_waist - H * 0.02, open_front=0.62, name='vest')
            tag_faces(v, lambda c: c.z > sk.z_shoulder - H * 0.01, 'secondary')
            self.add(double_side(v, H * 0.004))
            self.collar(H * 0.04, 'secondary', open_front=True)

    def collar(self, height, mat, open_front=True, tight=False):
        sk, H = self.skel, self.H
        z0 = sk.z_neck - H * 0.012
        r = H * (0.042 if not tight else 0.03)
        p = Part('collar', mat, ('chain', ['chest', 'neck'], {'blend': 0.3}))
        arc = (math.pi / 2 + 0.7, math.pi / 2 - 0.7 + 2 * math.pi) if open_front else None
        loft(p, [Vector((0, 0.008, z0)), Vector((0, 0.01, z0 + height))], lambda u: (r * lerp(1.0, 1.18, u), r * lerp(1.0, 1.15, u)), segs=16, cap_start=False, cap_end=False, open_arc=arc)
        if open_front:
            double_side(p, H * 0.003)
        else:
            double_side(p, H * 0.003)
        self.add(p)

    def lapel(self):
        """Kimono yakası: göğüste çapraz kesişen iki şerit."""
        sk, H = self.skel, self.H
        for sx, mat in ((1, 'secondary'), (-1, 'secondary')):
            p = Part(f'lapel{sx}', mat, ('chain', ['spine', 'chest', 'neck'], {'blend': 0.3}))
            pts = []
            for i in range(9):
                t = i / 8
                z = lerp(sk.z_neck + H * 0.005, sk.z_waist - H * 0.01, t)
                x = sx * lerp(H * 0.035, -H * 0.03, smoothstep(0, 1, t))
                pts.append((x, z))
            # yüzeye yakın konum: gövde kabuğu önü
            from yt_mesh import strip
            pp = []
            for x, z in pts:
                d = H * 0.075 if z < sk.z_chest else H * 0.07
                pp.append(Vector((x, -(d * 1.1 + H * 0.006), z)))
            strip(p, pp, lambda u: H * 0.028, lambda q: (0, -1, 0))
            double_side(p, H * 0.002)
            self.add(p)

    def sash(self, mat='accent'):
        sk, H = self.skel, self.H
        p = Part('sash', mat, ('chain', ['hips', 'spine'], {'blend': 0.4}))
        z = sk.z_waist - H * 0.01
        loft(p, [Vector((0, 0.004, z - H * 0.03)), Vector((0, 0.004, z + H * 0.03))], lambda u: (H * 0.092 * (1.25 if sk.build == 'heavy' else 1.0), H * 0.068), segs=20, cap_start=False, cap_end=False)
        double_side(p, H * 0.003)
        self.add(p)
        # arkada düğüm
        k = Part('sash_knot', mat, ('rigid', 'hips'))
        ellipsoid(k, (0, H * 0.075, z), (H * 0.05, H * 0.025, H * 0.03), segs=10, rings=6)
        self.add(k)

    def suit_lines(self):
        """Tulum üzerindeki parlayan yan çizgiler (gövde + kol + bacak)."""
        sk, H = self.skel, self.H
        for s, sx in (('L', 1), ('R', -1)):
            p = Part(f'suitline.{s}', 'emissive', ('chain', ['hips', 'spine', 'chest'], {'blend': 0.3}))
            pts = [Vector((sx * (sk.hip_x + H * 0.05) * 1.02, 0, sk.z_hip)), Vector((sx * H * 0.078, 0, sk.z_waist)), Vector((sx * sk.shoulder_x * 0.76, 0, sk.z_chest - H * 0.03)), Vector((sx * sk.shoulder_x * 0.92, 0, sk.z_shoulder - H * 0.01))]
            pts = [q + Vector((sx * H * 0.004, 0, 0)) for q in pts]
            from yt_mesh import strip
            strip(p, catmull(pts, 4), lambda u: H * 0.01, lambda q: (sx, 0, 0))
            double_side(p, H * 0.001)
            self.add(p)

    def coat_skirt(self, z0, z1, flare=1.5, open_front=0.25, mat='primary', trim=None):
        sk, H = self.skel, self.H
        p = Part('coat_skirt', mat, ('zfall', [(z0, {'hips': 1.0}), (sk.z_crotch, {'hips': 0.8, 'thigh.L': 0.1, 'thigh.R': 0.1}), (z1, {'hips': 0.5, 'thigh.L': 0.25, 'thigh.R': 0.25})]))
        rx0 = sk.hip_x + H * 0.06
        n = 10
        path = [Vector((0, 0.006, lerp(z0, z1, i / (n - 1)))) for i in range(n)]
        arc = (math.pi / 2 + open_front, math.pi / 2 - open_front + 2 * math.pi)
        loft(p, path, lambda u: (rx0 * lerp(1.0, flare, u ** 0.9), H * 0.072 * lerp(1.0, flare * 1.05, u ** 0.9)), segs=22, cap_start=False, cap_end=False, open_arc=arc)
        # zfall bağlaması: bacak tarafına göre L/R ağırlık
        p.bind = ('zfall', None, {
            'L': [(z0, {'hips': 1.0}), (sk.z_crotch, {'hips': 0.75, 'thigh.L': 0.25}), (z1, {'hips': 0.35, 'thigh.L': 0.65})],
            'R': [(z0, {'hips': 1.0}), (sk.z_crotch, {'hips': 0.75, 'thigh.R': 0.25}), (z1, {'hips': 0.35, 'thigh.R': 0.65})]})
        if trim:
            tag_faces(p, lambda c: c.z < z1 + H * 0.02, trim)
        double_side(p, H * 0.004)
        self.add(p)

    def fur_collar(self):
        sk, H = self.skel, self.H
        p = Part('fur', 'secondary', ('chain', ['chest', 'neck'], {'blend': 0.3}))
        z = sk.z_neck - H * 0.005
        segs = 18
        for k in range(segs):
            a = 2 * math.pi * k / segs
            c = Vector((math.cos(a) * H * 0.05, math.sin(a) * H * 0.045 + 0.006, z))
            ellipsoid(p, c, (H * 0.02, H * 0.02, H * 0.018), segs=8, rings=5)
        self.add(p)

    def crop_top(self):
        sk, H = self.skel, self.H
        t = build_torso(sk, 'inner', scale=1.035, add=H * 0.002, z0=sk.z_chest - H * 0.06, z1=sk.z_shoulder + H * 0.004, name='crop_top')
        self.add(double_side(t, H * 0.002))

    def wraps_torso(self):
        sk, H = self.skel, self.H
        for i in range(5):
            z = sk.z_waist + H * 0.01 + i * H * 0.024
            t = build_torso(sk, 'inner', scale=1.03, add=H * 0.002, z0=z, z1=z + H * 0.017, name=f'wrap{i}', segs=16)
            self.add(double_side(t, H * 0.002))

    def hood(self):
        """İndirilmiş kapüşon: ense ve sırt üstünde kıvrık kumaş."""
        sk, H = self.skel, self.H
        p = Part('hood', 'primary', ('chain', ['chest', 'neck'], {'blend': 0.35}))
        c = Vector((0, H * 0.06, sk.z_neck - H * 0.005))
        ellipsoid(p, c, (H * 0.075, H * 0.05, H * 0.045), segs=16, rings=10, deform=lambda v: Vector((v.x, v.y + (0.4 * H * 0.05 if v.z > 0 else 0) * (1 - abs(v.x) / (H * 0.075)), v.z)))
        self.add(p)
        # kordonlar
        for sx in (1, -1):
            d = Part(f'cord{sx}', 'secondary', ('chain', ['chest'], {}))
            a = Vector((sx * H * 0.025, -H * 0.06, sk.z_neck - H * 0.01))
            loft(d, [a, a + Vector((0, -H * 0.012, -H * 0.04)), a + Vector((sx * H * 0.004, -H * 0.014, -H * 0.08))], lambda u: (H * 0.003, H * 0.003), segs=5)
            self.add(d)

    # ─────────────────────────── ALT ───────────────────────────
    def bottom(self):
        b = self.m['bottom']
        sk, H = self.skel, self.H
        if b in ('pants', 'cargo'):
            sc = 1.18 if b == 'pants' else 1.32
            self.body_mats['legs'] = 'pants'
            hip = self.add(build_torso(sk, 'pants', scale=1.06, add=H * 0.004, z0=sk.z_crotch - H * 0.012, z1=sk.z_waist - H * 0.005, name='pants_hip'))
            for s in ('L', 'R'):
                lg = self.add(build_leg(sk, s, 'pants', scale=sc, add=H * 0.004, u0=0.0, u1=0.94, flare=0.08, name=f'pants.{s}'))
                if b == 'cargo':
                    sx = 1 if s == 'L' else -1
                    pk = Part(f'cargo_pocket.{s}', 'pants', ('chain', [f'thigh.{s}', f'shin.{s}'], {}))
                    J = sk.J
                    pc = J[f'thigh.{s}'].lerp(J[f'shin.{s}'], 0.55) + Vector((sx * H * 0.05 * limb_scale(sk) * 1.3, 0, 0))
                    rounded_box(pk, pc, (H * 0.022, H * 0.06, H * 0.07), segs=8, rings=6, power=0.4)
                    self.add(pk)
            self.waistband()
        elif b == 'shorts':
            hip = self.add(build_torso(sk, 'pants', scale=1.06, add=H * 0.004, z0=sk.z_crotch - H * 0.012, z1=sk.z_waist - H * 0.005, name='shorts_hip'))
            for s in ('L', 'R'):
                self.add(build_leg(sk, s, 'pants', scale=1.3, add=H * 0.004, u0=0.0, u1=0.3, flare=0.15, name=f'shorts.{s}'))
            self.waistband()
        elif b == 'skirt_pleated':
            self.body_mats['upper_legs'] = 'inner'
            self.add(build_torso(sk, 'inner', scale=1.04, add=H * 0.003, z0=sk.z_crotch - H * 0.012, z1=sk.z_waist - H * 0.005, name='under_shorts'))
            for s in ('L', 'R'):
                self.add(build_leg(sk, s, 'inner', scale=1.12, add=H * 0.003, u0=0.0, u1=0.16, name=f'under.{s}'))
            self.skirt()
            self.waistband()
            self.socks()
        elif b == 'hakama':
            self.body_mats['legs'] = 'secondary'
            self.add(build_torso(sk, 'secondary', scale=1.1, add=H * 0.005, z0=sk.z_crotch - H * 0.012, z1=sk.z_waist, name='hakama_hip'))
            for s in ('L', 'R'):
                lg = build_leg(sk, s, 'secondary', scale=1.45, add=H * 0.006, u0=0.0, u1=0.97, flare=1.25, name=f'hakama.{s}')
                self.add(double_side(lg, H * 0.004))
            self.waistband('accent')
        elif b == 'tights':
            self.body_mats['legs'] = 'secondary'
            hip = self.add(build_torso(sk, 'primary', scale=1.05, add=H * 0.003, z0=sk.z_crotch - H * 0.012, z1=sk.z_waist - H * 0.01, name='tights_hip'))
            self.waistband()

    def waistband(self, mat=None):
        sk, H = self.skel, self.H
        if 'belt' in self.m['accessories']:
            return
        t = build_torso(sk, mat or 'secondary', scale=1.1, add=H * 0.006, z0=sk.z_waist - H * 0.03, z1=sk.z_waist - H * 0.008, name='waistband', segs=18)
        self.add(double_side(t, H * 0.002))

    def skirt(self):
        sk, H = self.skel, self.H
        z0 = sk.z_waist - H * 0.01
        z1 = lerp(sk.z_crotch, sk.z_knee, 0.38)
        n = 8
        path = [Vector((0, 0.006, lerp(z0, z1, i / (n - 1)))) for i in range(n)]
        rx0 = sk.hip_x + H * 0.056
        p = Part('skirt', 'primary', ('zfall', None, {
            'L': [(z0, {'hips': 1.0}), (sk.z_crotch, {'hips': 0.7, 'thigh.L': 0.3}), (z1, {'hips': 0.45, 'thigh.L': 0.55})],
            'R': [(z0, {'hips': 1.0}), (sk.z_crotch, {'hips': 0.7, 'thigh.R': 0.3}), (z1, {'hips': 0.45, 'thigh.R': 0.55})]}))
        pleats = 14
        loft(p, path, lambda u: (rx0 * lerp(1.0, 1.55, u), H * 0.066 * lerp(1.0, 1.6, u)), segs=pleats * 2, cap_start=False, cap_end=False,
             shape_fn=lambda u, a: 1.0 + 0.06 * u * (1 if (int(round(a / (math.pi / pleats))) % 2) else -1))
        tag_faces(p, lambda c: c.z < z1 + H * 0.015, 'secondary')
        double_side(p, H * 0.004)
        self.add(p)

    def socks(self):
        sk, H = self.skel, self.H
        for s in ('L', 'R'):
            self.add(build_leg(sk, s, 'leg', scale=1.04, add=H * 0.002, u0=0.42, u1=0.96, name=f'sock.{s}'))

    # ─────────────────────────── AYAKKABI ───────────────────────────
    def shoes(self):
        sh = self.m['shoes']
        sk, H = self.skel, self.H
        for s, sx in (('L', 1), ('R', -1)):
            J = sk.J
            an = J[f'foot.{s}']
            toe = J[f'toe_end.{s}']
            heel = Vector((an.x, an.y + H * 0.035, H * 0.03))
            mid = Vector((an.x, (an.y + toe.y) * 0.5, H * 0.04))
            tip = Vector((toe.x, toe.y + H * 0.01, H * 0.022))
            w = H * 0.034 * (1.15 if sk.build == 'heavy' else 1.0)
            hgt = H * 0.03
            if sh == 'heels_boots':
                heel = heel + Vector((0, 0, H * 0.012))
            p = Part(f'shoe.{s}', 'accent' if sh == 'sneakers' else 'primary', ('chain', [f'foot.{s}', f'toe.{s}'], {'blend': 0.25, 'pre': f'shin.{s}', 'pre_blend': 0.3}))
            pts = catmull([heel, Vector((an.x, an.y, H * 0.045)), mid, tip], 4)

            def rf(u):
                ww = w * (0.85 + 0.25 * math.sin(math.pi * min(1, u * 1.2)))
                hh = hgt * lerp(1.15, 0.65, u)
                return ww, hh
            loft(p, pts, rf, segs=14, cap_start=True, cap_end=True, up_hint=(0, 0, 1))
            for i, v in enumerate(p.verts):
                if v.z < 0.002:
                    p.verts[i] = Vector((v.x, v.y, 0.002))
            sole_mat = 'sole'
            tag_faces(p, lambda c: c.z < H * 0.012, sole_mat)
            if sh == 'sneakers':
                tag_faces(p, lambda c: c.z > H * 0.045 and c.y < an.y, 'secondary')  # dil/bağcık bölgesi
            self.add(p)
            if sh in ('boots', 'armored', 'heels_boots'):
                top = 0.55 if sh != 'heels_boots' else 0.42
                bt = self.add(build_leg(sk, s, 'primary', scale=1.22, add=H * 0.004, u0=top, u1=0.985, flare=0.0, name=f'boot.{s}'))
                tag_faces(bt, lambda c: c.z > lerp(sk.z_knee, sk.z_ankle, top - 0.5 + 0.06) - H * 0.002 and False, 'secondary')
                if sh == 'armored':
                    kn = J[f'shin.{s}']
                    pl = Part(f'shinplate.{s}', 'metal', ('chain', [f'shin.{s}'], {}))
                    rounded_box(pl, kn.lerp(an, 0.4) + Vector((0, -H * 0.04, 0)), (H * 0.06, H * 0.03, H * 0.14), segs=10, rings=6, power=0.4)
                    self.add(pl)
                    kp = Part(f'kneepad.{s}', 'metal', ('chain', [f'thigh.{s}', f'shin.{s}'], {}))
                    ellipsoid(kp, kn + Vector((0, -H * 0.035, 0)), (H * 0.035, H * 0.025, H * 0.035), segs=10, rings=6)
                    self.add(kp)
                    tp = Part(f'toecap.{s}', 'metal', ('chain', [f'toe.{s}'], {}))
                    ellipsoid(tp, tip + Vector((0, H * 0.012, H * 0.008)), (w * 0.9, H * 0.025, H * 0.022), segs=10, rings=6)
                    self.add(tp)
            elif sh == 'tabi':
                for k in range(4):
                    u = 0.72 + k * 0.06
                    self.add(build_leg(sk, s, 'secondary', scale=1.1, add=H * 0.003, u0=u, u1=u + 0.035, name=f'tabiwrap{k}.{s}'))

    # ─────────────────────────── AKSESUARLAR ───────────────────────────
    def accessories(self, hair_parts):
        sk, H, hd = self.skel, self.H, self.head
        hh = hd.hh
        c = hd.c
        for acc in self.m['accessories']:
            if acc == 'scarf':
                p = Part('scarf', 'accent', ('chain', ['chest', 'neck'], {'blend': 0.4}))
                z = sk.z_neck - H * 0.002
                loft(p, [Vector((0, 0.008, z - H * 0.02)), Vector((0, 0.008, z + H * 0.025))], lambda u: (H * 0.05, H * 0.048), segs=18, cap_start=False, cap_end=False,
                     shape_fn=lambda u, a: 1.0 + 0.05 * math.sin(a * 5))
                double_side(p, H * 0.004)
                self.add(p)
                # arkaya uçuşan iki uç (cape zincirine bağlı → istemcide yay hareketi)
                for k, sx in enumerate((1, -1)):
                    t = Part(f'scarf_tail{k}', 'accent', ('perv',))
                    a0 = Vector((sx * H * 0.02, H * 0.05, z))
                    pts = [a0, a0 + Vector((sx * H * 0.02, H * 0.06, -H * 0.06)), a0 + Vector((sx * H * 0.05, H * 0.12, -H * 0.16)), a0 + Vector((sx * H * 0.07, H * 0.16, -H * 0.26))]
                    rings = loft(t, catmull(pts, 3), lambda u: (H * 0.026 * lerp(1, 0.8, u), H * 0.005), segs=6, cap_start=True, cap_end=True, up_hint=(0, 1, 0))
                    ws = []
                    nr = len(rings)
                    for ri, ring in enumerate(rings):
                        u = ri / max(1, nr - 1)
                        ws.extend([{'chest': 1 - u, 'cape1': u * 0.6, 'cape2': u * 0.4}] * len(ring))
                    while len(ws) < len(t.verts):
                        ws.append({'chest': 0.3, 'cape1': 0.4, 'cape2': 0.3})
                    t.vweights = ws
                    self.add(t)
            elif acc == 'headphones':
                for sx in (1, -1):
                    p = Part(f'phone{sx}', 'secondary', ('rigid', 'head'))
                    cc = c + Vector((sx * hd.r[0] * 1.02, hh * 0.02, -hh * 0.03))
                    loft(p, [cc - Vector((sx * hh * 0.02, 0, 0)), cc + Vector((sx * hh * 0.06, 0, 0))], lambda u: (hh * 0.13, hh * 0.13), segs=16, up_hint=(0, 0, 1))
                    self.add(p)
                    g = Part(f'phoneglow{sx}', 'emissive', ('rigid', 'head'))
                    disc(g, cc + Vector((sx * hh * 0.062, 0, 0)), (sx, 0, 0), hh * 0.08, hh * 0.08, segs=16)
                    self.add(g)
                band = Part('phoneband', 'secondary', ('rigid', 'head'))
                pts = []
                for k in range(11):
                    a = math.pi * k / 10
                    pts.append(c + Vector((math.cos(a) * hd.r[0] * 1.12, hh * 0.04, math.sin(a) * hd.r[2] * 1.12 - hh * 0.02)))
                loft(band, pts, lambda u: (hh * 0.03, hh * 0.012), segs=8, up_hint=(0, 1, 0))
                self.add(band)
            elif acc == 'visor':
                p = Part('visor', 'visor', ('rigid', 'head'))
                pts = []
                for k in range(13):
                    a = math.radians(-160 + 140 * k / 12)
                    pts.append(c + Vector((math.cos(a) * hd.r[0] * 1.12, math.sin(a) * hd.r[1] * 1.0 - hh * 0.04, -hh * 0.06)))
                loft(p, pts, lambda u: (hh * 0.012, hh * 0.075), segs=6, up_hint=(0, 0, 1))
                self.add(p)
            elif acc == 'horns':
                for sx in (1, -1):
                    p = Part(f'horn{sx}', 'horn', ('rigid', 'head'))
                    b0, n = (c + Vector((sx * hh * 0.18, -hh * 0.18, hh * 0.38)), None)
                    pts = [b0, b0 + Vector((sx * hh * 0.08, -hh * 0.02, hh * 0.18)), b0 + Vector((sx * hh * 0.18, hh * 0.04, hh * 0.32)), b0 + Vector((sx * hh * 0.22, hh * 0.14, hh * 0.4))]
                    loft(p, catmull(pts, 4), lambda u: (hh * 0.06 * (1 - u) ** 0.9 + 0.001, hh * 0.06 * (1 - u) ** 0.9 + 0.001), segs=10, cap_start=True, cap_end=False)
                    self.add(p)
            elif acc == 'shoulder_pad':
                for s, sx in (('L', 1), ('R', -1)):
                    p = Part(f'pad.{s}', 'metal', ('mix', {f'upper_arm.{s}': 0.6, f'shoulder.{s}': 0.4}))
                    sp = sk.J[f'upper_arm.{s}']
                    ellipsoid(p, sp + Vector((sx * H * 0.01, 0, H * 0.02)), (H * 0.07, H * 0.075, H * 0.05), segs=14, rings=8, z_min=-H * 0.012)
                    self.add(p)
                    tr = Part(f'padtrim.{s}', 'accent', ('mix', {f'upper_arm.{s}': 0.6, f'shoulder.{s}': 0.4}))
                    ellipsoid(tr, sp + Vector((sx * H * 0.01, 0, H * 0.012)), (H * 0.073, H * 0.078, H * 0.012), segs=14, rings=4)
                    self.add(tr)
            elif acc == 'gauntlets':
                for s in ('L', 'R'):
                    g = self.add(build_arm(sk, s, 'metal', scale=1.45, add=H * 0.006, u0=0.62, u1=0.98, flare=0.2, name=f'gauntlet.{s}'))
                    tag_faces(g, lambda q, s=s: (q - sk.J[f'hand.{s}']).length < H * 0.03, 'accent')
                    kn = Part(f'knuckle.{s}', 'metal', ('rigid', f'hand.{s}'))
                    he = sk.J[f'hand_end.{s}']
                    wr = sk.J[f'hand.{s}']
                    rounded_box(kn, wr.lerp(he, 0.6) + Vector((0, -H * 0.012, 0)), (H * 0.04, H * 0.02, H * 0.035), segs=8, rings=6, power=0.4)
                    self.add(kn)
            elif acc == 'belt':
                b = build_torso(sk, 'belt', scale=1.12, add=H * 0.007, z0=sk.z_waist - H * 0.032, z1=sk.z_waist - H * 0.008, name='belt', segs=20)
                self.add(double_side(b, H * 0.002))
                bk = Part('buckle', 'metal', ('chain', ['hips', 'spine'], {}))
                rounded_box(bk, (0, -H * 0.07 * (1.2 if sk.build == 'heavy' else 1.0), sk.z_waist - H * 0.02), (H * 0.04, H * 0.01, H * 0.03), segs=8, rings=6, power=0.3)
                self.add(bk)
            elif acc == 'cape':
                p = Part('cape', 'cape', ('perv',))
                z0 = sk.z_shoulder + H * 0.005
                z1 = sk.z_knee - H * 0.02
                n = 9
                path = [Vector((0, H * 0.065 + H * 0.06 * (i / (n - 1)) ** 1.5, lerp(z0, z1, i / (n - 1)))) for i in range(n)]
                rings = loft(p, path, lambda u: (sk.shoulder_x * lerp(1.05, 1.5, u), H * 0.06 * lerp(1.0, 0.4, u)), segs=16, cap_start=False, cap_end=False,
                             open_arc=(math.pi + 0.25, 2 * math.pi - 0.25), up_hint=(0, -1, 0))
                ws = []
                for ri, ring in enumerate(rings):
                    u = ri / (len(rings) - 1)
                    if u < 0.15:
                        w = {'chest': 1.0}
                    elif u < 0.55:
                        t = (u - 0.15) / 0.4
                        w = {'chest': 1 - t, 'cape1': t}
                    else:
                        t = (u - 0.55) / 0.45
                        w = {'cape1': 1 - t, 'cape2': t}
                    ws.extend([w] * len(ring))
                p.vweights = ws
                tag_faces(p, lambda q: q.z < z1 + H * 0.03, 'accent')
                double_side(p, H * 0.004)
                self.add(p)
            elif acc == 'mask_lower':
                p = Part('mask', 'mask', ('rigid', 'head'))
                rx, ry, rz = hd.r
                L = 1.04
                ellipsoid(p, c, (rx * L, ry * L, rz * L), segs=24, rings=16, deform=lambda v: hd.deform(v / L) * L)
                from yt_hair import _filter_faces
                _filter_faces(p, lambda q: (q - c).z < -hh * 0.14 and (q - c).y < hh * 0.22)
                self.add(p)
                ln = Part('maskline', 'emissive', ('rigid', 'head'))
                pts = [c + Vector((math.cos(math.radians(a)) * rx * 1.07, math.sin(math.radians(a)) * ry * 1.0, -hh * 0.2)) for a in range(-160, -15, 15)]
                loft(ln, pts, lambda u: (hh * 0.006, hh * 0.006), segs=5)
                self.add(ln)
            elif acc == 'hair_ribbon':
                base = None
                for hp in hair_parts:
                    if hp.name == 'bun':
                        base = sum(hp.verts, Vector()) / len(hp.verts)
                        break
                if base is None:
                    base = c + Vector((0, hh * 0.45, hh * 0.2))
                for sx in (1, -1):
                    p = Part(f'ribbon{sx}', 'accent', ('rigid', 'head'))
                    ellipsoid(p, base + Vector((sx * hh * 0.12, hh * 0.05, hh * 0.04)), (hh * 0.11, hh * 0.035, hh * 0.07), segs=10, rings=6)
                    self.add(p)
                    t = Part(f'ribbontail{sx}', 'accent', ('rigid', 'head'))
                    loft(t, [base + Vector((sx * hh * 0.02, hh * 0.06, 0)), base + Vector((sx * hh * 0.08, hh * 0.1, -hh * 0.2)), base + Vector((sx * hh * 0.1, hh * 0.12, -hh * 0.35))],
                         lambda u: (hh * 0.04, hh * 0.008), segs=6, up_hint=(0, 1, 0))
                    self.add(t)
            elif acc == 'halo':
                p = Part('halo', 'emissive', ('rigid', 'head'))
                cc = c + Vector((0, hh * 0.05, hd.r[2] + hh * 0.22))
                pts = [cc + Vector((math.cos(2 * math.pi * k / 24) * hh * 0.32, math.sin(2 * math.pi * k / 24) * hh * 0.32, 0)) for k in range(25)]
                loft(p, pts, lambda u: (hh * 0.022, hh * 0.022), segs=8, cap_start=False, cap_end=False)
                self.add(p)
            elif acc == 'clock_emblem':
                for sy, nm in ((-1, 'f'), (1, 'b')):
                    p = Part(f'clock_{nm}', 'metal', ('chain', ['chest'], {}))
                    cc = Vector((0, sy * H * 0.088, sk.z_chest - H * 0.01)) if nm == 'b' else Vector((sk.shoulder_x * 0.35, -H * 0.083, sk.z_chest))
                    disc(p, cc, (0, sy, 0), H * 0.03, H * 0.03, segs=20)
                    self.add(p)
                    g = Part(f'clockhands_{nm}', 'emissive', ('chain', ['chest'], {}))
                    for ang, L in ((0.6, 0.022), (2.2, 0.015)):
                        a = cc + Vector((0, sy * H * 0.003, 0))
                        b = a + Vector((math.cos(ang) * H * L, 0, math.sin(ang) * H * L))
                        from yt_mesh import strip
                        strip(g, [a, b], lambda u: H * 0.003, lambda q, sy=sy: (0, sy, 0))
                    self.add(g)
            elif acc == 'coat_tails':
                for sx in (1, -1):
                    p = Part(f'tail{sx}', 'primary', ('perv',))
                    a0 = Vector((sx * H * 0.05, H * 0.07, sk.z_waist - H * 0.02))
                    pts = [a0, a0 + Vector((sx * H * 0.015, H * 0.03, -H * 0.12)), a0 + Vector((sx * H * 0.03, H * 0.05, -H * 0.24))]
                    rings = loft(p, catmull(pts, 3), lambda u: (H * 0.04 * lerp(1, 0.7, u), H * 0.005), segs=6, up_hint=(0, 1, 0))
                    ws = []
                    for ri, ring in enumerate(rings):
                        u = ri / (len(rings) - 1)
                        ws.extend([{'hips': 1 - u * 0.6, f'thigh.{"L" if sx > 0 else "R"}': u * 0.6}] * len(ring))
                    while len(ws) < len(p.verts):
                        ws.append({'hips': 0.5, f'thigh.{"L" if sx > 0 else "R"}': 0.5})
                    p.vweights = ws
                    tag_faces(p, lambda q: q.z < a0.z - H * 0.2, 'accent')
                    self.add(p)
            elif acc == 'wrist_wraps':
                for s in ('L', 'R'):
                    for k in range(3):
                        u = 0.8 + k * 0.055
                        self.add(build_arm(sk, s, 'wrap', scale=1.12, add=H * 0.003, u0=u, u1=u + 0.04, name=f'wwrap{k}.{s}'))
            elif acc == 'goggles':
                gz = hh * 0.3
                for sx in (1, -1):
                    p = Part(f'goggle{sx}', 'metal', ('rigid', 'head'))
                    cc = c + Vector((sx * hh * 0.16, -hd.r[1] * 0.88, gz))
                    loft(p, [cc + Vector((0, hh * 0.04, 0)), cc - Vector((0, hh * 0.03, 0))], lambda u: (hh * 0.09, hh * 0.075), segs=14, up_hint=(0, 0, 1))
                    self.add(p)
                    l = Part(f'lens{sx}', 'visor', ('rigid', 'head'))
                    disc(l, cc - Vector((0, hh * 0.032, 0)), (0, -1, 0), hh * 0.075, hh * 0.062, segs=14)
                    self.add(l)
                st = Part('goggle_strap', 'secondary', ('rigid', 'head'))
                pts = [c + Vector((math.cos(math.radians(a)) * hd.r[0] * 1.1, math.sin(math.radians(a)) * hd.r[1] * 1.1, gz)) for a in range(-60, 241, 15)]
                loft(st, pts, lambda u: (hh * 0.012, hh * 0.035), segs=6, up_hint=(0, 0, 1))
                self.add(st)
            elif acc == 'ear_fins':
                for sx in (1, -1):
                    p = Part(f'fin{sx}', 'accent', ('rigid', 'head'))
                    b0 = c + Vector((sx * hd.r[0] * 0.95, hh * 0.02, 0))
                    pts = [b0, b0 + Vector((sx * hh * 0.08, hh * 0.1, hh * 0.05)), b0 + Vector((sx * hh * 0.12, hh * 0.22, hh * 0.12))]
                    loft(p, catmull(pts, 3), lambda u: (hh * 0.006, hh * 0.09 * (1 - u) + 0.002), segs=6, up_hint=(1, 0, 0))
                    self.add(p)
            elif acc == 'crown_tiara':
                p = Part('tiara', 'metal', ('rigid', 'head'))
                tz = hh * 0.28
                for k in range(9):
                    a = math.radians(-150 + 120 * k / 8)
                    base = c + Vector((math.cos(a) * hd.r[0] * 1.08, math.sin(a) * hd.r[1] * 1.04, tz))
                    hgt = hh * (0.14 if k == 4 else 0.07 + 0.03 * (1 - abs(k - 4) / 4))
                    loft(p, [base, base + Vector((0, 0, hgt))], lambda u, hgt=hgt: (hh * 0.022 * (1 - u) + 0.001, hh * 0.008 * (1 - u) + 0.001), segs=4, cap_end=False)
                gem = Part('tiara_gem', 'emissive', ('rigid', 'head'))
                ellipsoid(gem, c + Vector((0, -hd.r[1] * 1.06, tz + hh * 0.04)), (hh * 0.025, hh * 0.012, hh * 0.035), segs=8, rings=5)
                self.add(p)
                self.add(gem)
            elif acc == 'shell_charm':
                p = Part('charm', 'accent', ('chain', ['chest'], {}))
                cc = Vector((0, -H * 0.075, sk.z_chest + H * 0.02))
                pts = []
                for k in range(9):
                    a = math.pi * (0.1 + 0.8 * k / 8)
                    pts.append((math.cos(a) * H * 0.018, math.sin(a) * H * 0.02 - H * 0.008))
                from yt_mesh import polygon
                polygon(p, pts + [(0, -H * 0.012)], cc, (1, 0, 0), (0, 0, 1))
                self.add(p)
                ch = Part('charm_cord', 'secondary', ('chain', ['chest', 'neck'], {}))
                cpts = [Vector((math.cos(math.radians(a)) * H * 0.045, math.sin(math.radians(a)) * H * 0.04 + 0.006, sk.z_neck - H * 0.02 - (H * 0.035 if -150 < a < -30 else 0) * math.sin(math.radians(-a)))) for a in range(-180, 1, 15)]
                loft(ch, cpts, lambda u: (H * 0.002, H * 0.002), segs=4)
                self.add(ch)
            elif acc == 'arm_blades':
                for s, sx in (('L', 1), ('R', -1)):
                    p = Part(f'blade.{s}', 'blade', ('chain', [f'forearm.{s}'], {}))
                    el, wr = sk.J[f'forearm.{s}'], sk.J[f'hand.{s}']
                    out = Vector((sx, 0.3, 0)).normalized() * H * 0.03
                    pts = [el.lerp(wr, 0.15) + out, el.lerp(wr, 0.6) + out * 1.5, wr + out * 1.2 + (wr - el).normalized() * H * 0.06]
                    loft(p, catmull(pts, 3), lambda u: (H * 0.003, H * 0.02 * math.sin(math.pi * min(1, u * 1.1)) + 0.001), segs=6, up_hint=(0, 0, 1))
                    self.add(p)
            elif acc == 'chest_core':
                p = Part('core', 'emissive', ('chain', ['spine', 'chest'], {}))
                ellipsoid(p, (0, -H * 0.093, sk.z_chest - H * 0.02), (H * 0.025, H * 0.012, H * 0.025), segs=12, rings=6)
                self.add(p)

    def headband(self):
        """cropped_band saç stilinin kafa bandı."""
        hd, H = self.head, self.H
        c, hh = hd.c, hd.hh
        p = Part('headband', 'accent', ('rigid', 'head'))
        z = hh * 0.2
        pts = [c + Vector((math.cos(math.radians(a)) * hd.r[0] * 1.07, math.sin(math.radians(a)) * hd.r[1] * 1.07, z + (0.01 * hh if a > 0 else 0))) for a in range(-180, 181, 12)]
        loft(p, pts, lambda u: (hh * 0.01, hh * 0.05), segs=6, cap_start=False, cap_end=False, up_hint=(0, 0, 1))
        self.add(p)
        for k, sx in enumerate((1, -1)):
            t = Part(f'bandtail{k}', 'accent', ('rigid', 'head'))
            a0 = c + Vector((sx * hh * 0.05, hd.r[1] * 1.05, z))
            loft(t, [a0, a0 + Vector((sx * hh * 0.08, hh * 0.15, -hh * 0.15)), a0 + Vector((sx * hh * 0.12, hh * 0.25, -hh * 0.35))], lambda u: (hh * 0.045, hh * 0.006), segs=6, up_hint=(0, 1, 0))
            self.add(t)
