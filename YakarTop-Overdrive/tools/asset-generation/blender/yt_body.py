"""
Gövde, kafa ve anime yüz geometrisi.

Yüz özellikleri (göz akı, iris, gözbebeği, parlama, kirpik çizgisi, kaş, ağız, işaretler)
kafa yüzeyine ışın atılarak (BVH) oturtulan ince katmanlardır; doku gerektirmez ve her çözünürlükte keskindir.
"""
import math
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from yt_mesh import Part, loft, ellipsoid, catmull, lerp, smoothstep


def limb_scale(skel):
    return 0.72 + 0.56 * skel.limb


def build_torso(skel, mat='skin', scale=1.0, add=0.0, z0=None, z1=None, open_front=None, name='torso', segs=18, chest_mul=1.0):
    """Gövde loft'u. scale/add ile kıyafet kabukları da aynı profilden türetilir."""
    H = skel.H
    J = skel.J
    b = skel.build
    waist_k = {'slim': 0.068, 'athletic': 0.074, 'heavy': 0.094, 'petite': 0.064, 'lean': 0.068}[b]
    chest_d = {'slim': 0.06, 'athletic': 0.068, 'heavy': 0.082, 'petite': 0.056, 'lean': 0.06}[b]
    # (z, rx, ry) profil anahtarları
    keys = [
        (skel.z_crotch - H * 0.01, skel.hip_x * 1.05, H * 0.05),
        (skel.z_hip, skel.hip_x + H * 0.05, H * 0.062),
        (skel.z_waist, H * waist_k, H * 0.054),
        (skel.z_chest - H * 0.03, skel.shoulder_x * 0.74, H * chest_d),
        (skel.z_shoulder - H * 0.012, skel.shoulder_x * 0.92, H * chest_d * 0.86),
        (skel.z_shoulder + H * 0.012, skel.shoulder_x * 0.62, H * 0.05),
        (skel.z_neck + H * 0.004, H * 0.034, H * 0.032),
    ]
    za = keys[0][0] if z0 is None else z0
    zb = keys[-1][0] if z1 is None else z1
    n = 22
    path = [Vector((0, 0.004, lerp(za, zb, i / (n - 1)))) for i in range(n)]

    def prof(z):
        if z <= keys[0][0]:
            return keys[0][1], keys[0][2]
        for (z0_, rx0, ry0), (z1_, rx1, ry1) in zip(keys, keys[1:]):
            if z0_ <= z <= z1_:
                t = smoothstep(0, 1, (z - z0_) / (z1_ - z0_))
                return lerp(rx0, rx1, t), lerp(ry0, ry1, t)
        return keys[-1][1], keys[-1][2]

    def rf(u):
        z = lerp(za, zb, u)
        rx, ry = prof(z)
        return rx * scale + add, ry * scale + add

    zc = skel.z_chest - H * 0.035

    def shape(u, ang):
        z = lerp(za, zb, u)
        m = 1.0
        front = max(0.0, math.sin(ang))   # -Y = ön
        back = max(0.0, -math.sin(ang))
        # göğüs kafesi önde biraz dolgun, sırt düz; kürek kemikleri hafif
        m *= 1.0 + 0.05 * front * math.exp(-((z - zc) / (H * 0.06)) ** 2)
        if skel.female:
            m *= 1.0 + 0.11 * chest_mul * (front ** 3) * math.exp(-((z - zc) / (H * 0.045)) ** 2)
        m *= 1.0 - 0.06 * back * math.exp(-((z - skel.z_waist) / (H * 0.06)) ** 2)
        # kalçada arka dolgunluk
        m *= 1.0 + 0.06 * back * math.exp(-((z - skel.z_hip) / (H * 0.05)) ** 2)
        return m

    part = Part(name, mat, ('chain', ['hips', 'spine', 'chest', 'neck'], {'blend': 0.3}))
    arc = None
    if open_front:
        # ön ortada açıklık: ang ∈ (π/2 - a, π/2 + a) üretilmez
        a = open_front
        arc = (math.pi / 2 + a, math.pi / 2 - a + 2 * math.pi)
    loft(part, path, rf, segs=segs, cap_start=(open_front is None and z0 is None), cap_end=False, up_hint=(0, -1, 0), shape_fn=shape, open_arc=arc)
    return part


def arm_path(skel, s, start_in=0.6, end='wrist'):
    J = skel.J
    sp = J[f'upper_arm.{s}']
    el = J[f'forearm.{s}']
    wr = J[f'hand.{s}']
    inward = Vector((-(1 if s == 'L' else -1) * skel.H * 0.03 * start_in, 0, skel.H * 0.004))
    pts = [sp + inward, sp, sp.lerp(el, 0.5), el, el.lerp(wr, 0.5), wr]
    if end == 'elbow':
        pts = pts[:4]
    return pts


def build_arm(skel, s, mat='skin', scale=1.0, add=0.0, u0=0.0, u1=1.0, flare=0.0, name=None, segs=12):
    H = skel.H
    ls = limb_scale(skel)
    heavy = 1.18 if skel.build == 'heavy' else 1.0
    pts = catmull(arm_path(skel, s), 4)
    # u0..u1 aralığını kes
    n = len(pts)
    i0, i1 = int(round(u0 * (n - 1))), int(round(u1 * (n - 1)))
    if i1 <= i0:
        i1 = min(n - 1, i0 + 1)
        i0 = i1 - 1
    pts = pts[i0:i1 + 1]

    def rf(u):
        g = lerp(u0, u1, u)
        # omuz → pazı → dirsek → ön kol → bilek
        r = H * ls * heavy * (0.03 * (1 - smoothstep(0.0, 0.18, g)) + 0.026 * smoothstep(0.0, 0.18, g))
        r *= 1.0 + 0.12 * math.exp(-((g - 0.28) / 0.1) ** 2)     # pazı
        r *= 1.0 - 0.18 * math.exp(-((g - 0.55) / 0.07) ** 2)    # dirsek
        r *= 1.0 + 0.08 * math.exp(-((g - 0.66) / 0.08) ** 2)    # ön kol
        r *= lerp(1.0, 0.62, smoothstep(0.62, 1.0, g))           # bileğe incelme
        r = r * scale + add
        r *= 1.0 + flare * smoothstep(0.6, 1.0, u) ** 1.5
        return r, r * 0.92

    part = Part(name or f'arm.{s}', mat, ('chain', [f'upper_arm.{s}', f'forearm.{s}', f'hand.{s}'], {'blend': 0.22, 'pre': f'shoulder.{s}', 'pre_blend': 0.25}))
    loft(part, pts, rf, segs=segs, cap_start=(u0 == 0), cap_end=(u1 >= 0.999 and flare == 0), up_hint=(0, -1, 0))
    return part


def build_hand(skel, s, mat='skin', fist=0.35):
    """Eldiven-benzeri stilize el: avuç + birleşik parmak bloğu + başparmak."""
    H = skel.H
    J = skel.J
    wr = J[f'hand.{s}']
    he = J[f'hand_end.{s}']
    d = (he - wr).normalized()
    sx = 1 if s == 'L' else -1
    ls = limb_scale(skel)
    w = H * 0.024 * (0.9 + 0.2 * ls)
    part = Part(f'hand.{s}', mat, ('rigid', f'hand.{s}'))
    # avuç + parmaklar tek loft, ucu yuvarlak; parmaklar hafif kıvrık (doğal duruş)
    fwd = Vector((0, -1, 0))
    curl = fwd * (H * 0.012 * fist)
    pts = [wr - d * H * 0.004, wr + d * H * 0.02, wr + d * H * 0.042 + curl * 0.4, wr + d * H * 0.06 + curl, wr + d * H * 0.07 + curl * 1.5]

    def rf(u):
        ww = w * lerp(0.75, 1.0, smoothstep(0, 0.3, u)) * lerp(1.0, 0.82, smoothstep(0.6, 1.0, u))
        return ww, ww * 0.42

    # Çerçeve: avuç genişliği karakterin önü-arkası yönünde değil, yana doğru olsun
    loft(part, pts, rf, segs=10, cap_start=True, cap_end=True, up_hint=(0, -1, 0))
    # başparmak
    tb = wr + d * H * 0.016 + Vector((0, -H * 0.012, 0))
    tpts = [tb, tb + Vector((sx * H * 0.004, -H * 0.014, -H * 0.006)), tb + d * H * 0.012 + Vector((0, -H * 0.02, -H * 0.006))]
    loft(part, catmull(tpts, 3), lambda u: (H * 0.0075 * lerp(1, 0.75, u), H * 0.0065 * lerp(1, 0.75, u)), segs=8, cap_start=True, cap_end=True)
    return part


def leg_path(skel, s):
    J = skel.J
    hp = J[f'thigh.{s}']
    kn = J[f'shin.{s}']
    an = J[f'foot.{s}']
    top = hp + Vector((0, 0, skel.H * 0.03))
    return [top, hp, hp.lerp(kn, 0.5), kn, kn.lerp(an, 0.35), kn.lerp(an, 0.7), an]


def build_leg(skel, s, mat='skin', scale=1.0, add=0.0, u0=0.0, u1=1.0, flare=0.0, name=None, segs=14, wide_bottom=1.0):
    H = skel.H
    ls = limb_scale(skel)
    heavy = 1.15 if skel.build == 'heavy' else 1.0
    pts = catmull(leg_path(skel, s), 4)
    n = len(pts)
    i0, i1 = int(round(u0 * (n - 1))), int(round(u1 * (n - 1)))
    if i1 <= i0:
        i1 = min(n - 1, i0 + 1)
        i0 = i1 - 1
    pts = pts[i0:i1 + 1]

    def rf(u):
        g = lerp(u0, u1, u)
        r = H * heavy * (0.05 * ls * lerp(1.0, 0.62, smoothstep(0.05, 0.48, g)))
        r *= 1.0 - 0.1 * math.exp(-((g - 0.5) / 0.06) ** 2)               # diz
        r *= 1.0 + 0.16 * math.exp(-((g - 0.64) / 0.08) ** 2)              # baldır
        r *= lerp(1.0, 0.6, smoothstep(0.7, 1.0, g))                       # bilek
        r = r * scale + add
        r *= 1.0 + flare * smoothstep(0.0, 1.0, u) ** 1.3
        return r * wide_bottom ** u, r * 0.95

    part = Part(name or f'leg.{s}', mat, ('chain', [f'thigh.{s}', f'shin.{s}', f'foot.{s}'], {'blend': 0.18, 'pre': 'hips', 'pre_blend': 0.22}))
    loft(part, pts, rf, segs=segs, cap_start=(u0 == 0), cap_end=(u1 >= 0.999 and flare == 0), up_hint=(0, -1, 0))
    return part


def build_neck(skel, mat='skin'):
    H = skel.H
    J = skel.J
    a = Vector((0, 0.006, skel.z_neck - H * 0.03))
    b = Vector((0, 0.004, skel.z_head_base + skel.head_h * 0.2))
    part = Part('neck', mat, ('chain', ['neck', 'head'], {'blend': 0.3, 'pre': 'chest'}))
    r = H * 0.022 * (1.25 if skel.build == 'heavy' else 1.0)
    loft(part, [a, a.lerp(b, 0.5), b], lambda u: (r * lerp(1.15, 0.95, u), r * lerp(1.05, 0.92, u)), segs=12, cap_start=False, cap_end=False)
    return part


class Head:
    """Kafa: anime oranlı deforme elipsoit + kulaklar + burun; yüz katmanları için BVH."""

    def __init__(self, skel):
        self.skel = skel
        hh = skel.head_h
        self.hh = hh
        self.c = Vector((0, 0.004, skel.z_head_base + hh * 0.5))
        self.r = (hh * 0.40, hh * 0.43, hh * 0.52)

    def deform(self, v):
        rx, ry, rz = self.r
        t = -v.z / rz if v.z < 0 else 0.0
        # V-çene: alt yarıda X daralır, ön çene hafif öne
        v = Vector(v)
        v.x *= 1.0 - 0.5 * (t ** 1.25)
        if v.y < 0:
            v.y *= 0.9 - 0.15 * t   # yüz düzlemi daha yassı
            v.y -= rz * 0.04 * t     # çene ucu
        else:
            v.y *= 1.04 + 0.06 * (1 - t)  # arka kafa dolgun
        if v.z > 0:
            v.z *= 1.0 + 0.04 * (v.z / rz)
        v.z += -rz * 0.06 * (t ** 2)  # çene biraz aşağı
        return v

    def build(self, mat='skin'):
        part = Part('head', mat, ('rigid', 'head'))
        ellipsoid(part, self.c, self.r, segs=28, rings=20, deform=self.deform)
        self.head_part = part
        self.bvh = BVHTree.FromPolygons([v for v in part.verts], [f for f in part.faces])
        # kulaklar
        hh = self.hh
        for sx in (1, -1):
            ear = Part(f'ear.{sx}', mat, ('rigid', 'head'))
            ellipsoid(ear, self.c + Vector((sx * self.r[0] * 0.93, hh * 0.02, -hh * 0.02)), (hh * 0.03, hh * 0.07, hh * 0.1), segs=10, rings=6)
            yield ear
        # burun (küçük kama)
        nose = Part('nose', mat, ('rigid', 'head'))
        p = self.project(0.0, -0.06)
        if p:
            ellipsoid(nose, p[0] + p[1] * (hh * 0.005), (hh * 0.022, hh * 0.03, hh * 0.04), segs=8, rings=6,
                      deform=lambda v: Vector((v.x * (0.6 if v.z > 0 else 1.0), v.y - (0 if v.z > 0 else hh * 0.012), v.z)))
            yield nose
        yield part

    def project(self, fx, fz):
        """Yüz düzlemi koordinatı (hh biriminde, x sağa(+X), z göz-merkez yüksekliğinden) → (nokta, normal)."""
        hh = self.hh
        x = fx * hh
        z = self.c.z + fz * hh
        hit = self.bvh.ray_cast(Vector((x, -2.0, z)), Vector((0, 1, 0)), 5.0)
        if hit[0] is None:
            return None
        return hit[0], hit[1]


def face_layer(head, name, mat, pts2d, eps, bind, cx=0.0, cz=0.0, fan=True):
    """2B poligonu yüz yüzeyine yansıtır (yelpaze üçgenleme, dışa bakan yüzler)."""
    part = Part(name, mat, bind)
    ctr = head.project(cx, cz)
    pts3 = []
    for (x, z) in pts2d:
        pr = head.project(x, z)
        if pr is None:
            continue
        pts3.append(pr[0] + pr[1] * (eps * head.hh))
    if len(pts3) < 3 or ctr is None:
        return part
    ci = part.add_vert(ctr[0] + ctr[1] * (eps * head.hh))
    ids = [part.add_vert(p) for p in pts3]
    for k in range(len(ids)):
        a, b = ids[k], ids[(k + 1) % len(ids)]
        # dışa bakan yönelim
        n = (part.verts[a] - part.verts[ci]).cross(part.verts[b] - part.verts[ci])
        if n.dot(ctr[1]) < 0:
            part.faces.append((ci, b, a))
        else:
            part.faces.append((ci, a, b))
    return part


def face_strip(head, name, mat, pts2d, widths, eps, bind):
    """Yüz yüzeyinde kalınlığı değişen çizgi (kirpik, kaş, ağız çizgisi, iz)."""
    part = Part(name, mat, bind)
    n = len(pts2d)
    L, R = [], []
    for i, (x, z) in enumerate(pts2d):
        x0, z0 = pts2d[max(0, i - 1)]
        x1, z1 = pts2d[min(n - 1, i + 1)]
        tx, tz = x1 - x0, z1 - z0
        tl = math.hypot(tx, tz) or 1.0
        nx, nz = -tz / tl, tx / tl
        w = widths(i / (n - 1)) * 0.5 if callable(widths) else widths * 0.5
        a = head.project(x + nx * w, z + nz * w)
        b = head.project(x - nx * w, z - nz * w)
        if a is None or b is None:
            return part
        L.append(part.add_vert(a[0] + a[1] * (eps * head.hh)))
        R.append(part.add_vert(b[0] + b[1] * (eps * head.hh)))
        last_n = a[1]
    for i in range(n - 1):
        f = (L[i], R[i], R[i + 1], L[i + 1])
        v = part.verts
        nn = (v[f[1]] - v[f[0]]).cross(v[f[2]] - v[f[0]])
        if nn.dot(last_n) < 0:
            f = tuple(reversed(f))
        part.faces.append(f)
    return part


def ellipse_pts(cx, cz, rx, rz, n=18, rot=0.0, squash_top=1.0, squash_bot=1.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        x, z = math.cos(a) * rx, math.sin(a) * rz
        z *= squash_top if z > 0 else squash_bot
        xr = x * math.cos(rot) - z * math.sin(rot)
        zr = x * math.sin(rot) + z * math.cos(rot)
        pts.append((cx + xr, cz + zr))
    return pts


EYE_SHAPES = {
    # genişlik, yükseklik (hh), üst kapak eğimi (dış köşe yukarı +), alt kapak düzlüğü, dış köşe düşüklüğü
    'sharp': (0.17, 0.095, 0.22, 0.55, 0.0),
    'round': (0.165, 0.135, 0.05, 0.85, 0.0),
    'narrow': (0.17, 0.06, 0.16, 0.5, 0.0),
    'droopy': (0.165, 0.10, -0.12, 0.7, 0.03),
    'fierce': (0.175, 0.085, 0.35, 0.45, 0.0),
    'calm': (0.16, 0.085, 0.02, 0.6, 0.01),
}


def build_face(head, spec, pal):
    """Gözler, kaşlar, ağız ve yüz işaretleri. Gözler 'eye.L/R' kemiğine bağlı (kırpma animasyonu)."""
    f = spec['model']['face']
    parts = []
    ew, eh, tilt, lowflat, droop = EYE_SHAPES[f['eye']]
    ez = -0.06 + 0.42 - 0.5  # göz merkezi: kafa merkezinden (hh) — Skeleton ile uyumlu
    ez = 0.42 - 0.5
    for side, sx in (('L', 1), ('R', -1)):
        ex = 0.2 * sx
        bind = ('rigid', f'eye.{side}')
        # Göz akı: üst kenar kavisli ve eğik, alt kenar daha düz
        white = []
        N = 20
        for k in range(N):
            a = 2 * math.pi * k / N
            x = math.cos(a) * ew / 2
            z = math.sin(a) * eh / 2
            if z > 0:
                z *= 1.0
                z += tilt * eh * (x * sx) / ew * 0.9   # dış köşe yukarı/aşağı
            else:
                z *= lowflat
                z += droop * (x * sx / (ew / 2)) * -0.5 * (1 if x * sx > 0 else 0)
            white.append((ex + x, ez + z))
        parts.append(face_layer(head, f'eyewhite.{side}', 'eye_white', white, 0.012, bind, ex, ez))
        # İris (dikey elips), iç gradyan, gözbebeği, parlamalar
        irz = min(0.068, eh * 0.62)
        irx = min(0.052, ew * 0.34)
        icx, icz = ex + sx * 0.004, ez - 0.004
        parts.append(face_layer(head, f'iris.{side}', 'iris', ellipse_pts(icx, icz, irx, irz, 20), 0.018, bind, icx, icz))
        parts.append(face_layer(head, f'iris2.{side}', 'iris2', ellipse_pts(icx, icz - irz * 0.32, irx * 0.78, irz * 0.5, 16), 0.022, bind, icx, icz - irz * 0.32))
        parts.append(face_layer(head, f'pupil.{side}', 'pupil', ellipse_pts(icx, icz + irz * 0.05, irx * 0.4, irz * 0.5, 14), 0.026, bind, icx, icz + irz * 0.05))
        hx, hz = icx - sx * irx * 0.35, icz + irz * 0.42
        parts.append(face_layer(head, f'hl1.{side}', 'highlight', ellipse_pts(hx, hz, irx * 0.32, irz * 0.26, 10), 0.03, bind, hx, hz))
        hx2, hz2 = icx + sx * irx * 0.4, icz - irz * 0.48
        parts.append(face_layer(head, f'hl2.{side}', 'highlight', ellipse_pts(hx2, hz2, irx * 0.14, irz * 0.11, 8), 0.03, bind, hx2, hz2))
        # Üst kirpik çizgisi (kalın, dış köşede kalkık)
        lash = []
        M = 14
        for k in range(M):
            t = k / (M - 1)
            x = lerp(-ew / 2 * 1.02, ew / 2 * 1.12, t)  # iç → dış (yerel)
            a = math.acos(max(-1, min(1, x / (ew / 2 * 1.02)))) if abs(x) <= ew / 2 * 1.02 else 0.0
            z = math.sin(a) * eh / 2 + tilt * eh * x / ew * 0.9 + 0.006
            if x > ew / 2:
                z += (x - ew / 2) * (1.6 if f['lashes'] else 0.8)
            lash.append((ex + sx * x, ez + z))
        lw = 0.022 if f['lashes'] else 0.016
        parts.append(face_strip(head, f'lash.{side}', 'lash', lash, lambda u: lw * (0.45 + 0.9 * math.sin(math.pi * min(1, u * 1.15)) ** 0.6), 0.034, bind))
        if f['lashes']:
            # dış köşede iki kirpik ucu
            for j in range(2):
                bx = ex + sx * (ew / 2 * (0.82 + j * 0.2))
                bz = ez + eh / 2 * (0.75 - j * 0.25) + tilt * eh * 0.45
                tip = [(bx, bz), (bx + sx * 0.03, bz + 0.022 - j * 0.012)]
                parts.append(face_strip(head, f'lashtip{j}.{side}', 'lash', tip, lambda u: 0.012 * (1 - u) + 0.002, 0.034, bind))
        # Alt kapak (kısa ince çizgi dış tarafta)
        low = [(ex + sx * (ew * 0.05), ez - eh / 2 * lowflat - 0.004), (ex + sx * ew * 0.42, ez - eh / 2 * lowflat * 0.6 - 0.002)]
        parts.append(face_strip(head, f'lowlid.{side}', 'lash', low, lambda u: 0.006 * (0.5 + u), 0.03, bind))
        # Kaş
        bz = ez + eh / 2 + 0.07
        brow = f['brow']
        bpts = []
        for k in range(8):
            t = k / 7
            x = lerp(0.04, 0.2, t)
            if brow == 'angry':
                z = bz + lerp(-0.035, 0.03, t) + 0.01 * math.sin(math.pi * t)
            elif brow == 'soft':
                z = bz + 0.02 * math.sin(math.pi * t) - 0.01 * t
            elif brow == 'raised':
                z = bz + 0.025 + 0.03 * math.sin(math.pi * t * 0.9)
            else:
                z = bz + 0.004 * math.sin(math.pi * t)
            bpts.append((sx * (0.2 - 0.16 + x) if True else 0, z))
        bpts = [(sx * (0.03 + lerp(0.0, 0.2, k / 7)), z) for k, (_, z) in enumerate(bpts)]
        bw = 0.026 if brow in ('angry', 'flat') else 0.018
        parts.append(face_strip(head, f'brow.{side}', 'brow', bpts, lambda u: bw * (1.0 - 0.6 * u), 0.03, ('rigid', 'head')))
    # Ağız
    mz = -0.3
    m = f['mouth']
    hb = ('rigid', 'head')
    if m == 'grin':
        shape = [(-0.09, mz + 0.012), (-0.05, mz - 0.03), (0.0, mz - 0.042), (0.05, mz - 0.03), (0.09, mz + 0.012), (0.0, mz + 0.006)]
        parts.append(face_layer(head, 'mouth', 'mouth', shape, 0.014, hb, 0.0, mz - 0.012))
        teeth = [(-0.07, mz + 0.008), (0.07, mz + 0.008), (0.05, mz - 0.006), (-0.05, mz - 0.006)]
        parts.append(face_layer(head, 'teeth', 'teeth', teeth, 0.02, hb, 0.0, mz + 0.002))
    elif m == 'fang':
        shape = [(-0.06, mz + 0.004), (0.0, mz - 0.026), (0.06, mz + 0.004), (0.0, mz + 0.0)]
        parts.append(face_layer(head, 'mouth', 'mouth', shape, 0.014, hb, 0.0, mz - 0.008))
        parts.append(face_layer(head, 'fang', 'teeth', [(0.022, mz + 0.002), (0.042, mz + 0.0), (0.032, mz - 0.022)], 0.02, hb, 0.032, mz - 0.006))
    elif m == 'smile':
        pts = [(x, mz + 0.03 * (x / 0.07) ** 2 - 0.01) for x in [-0.07 + 0.14 * k / 9 for k in range(10)]]
        parts.append(face_strip(head, 'mouth', 'mouth', pts, lambda u: 0.012 * (0.5 + math.sin(math.pi * u)), 0.014, hb))
    elif m == 'smirk':
        pts = [(x, mz + (0.025 * (x / 0.06) if x > 0 else 0.004 * (x / 0.06)) - 0.004) for x in [-0.05 + 0.11 * k / 9 for k in range(10)]]
        parts.append(face_strip(head, 'mouth', 'mouth', pts, lambda u: 0.011 * (0.5 + math.sin(math.pi * u)), 0.014, hb))
    else:
        pts = [(-0.045, mz), (0.0, mz - 0.003), (0.045, mz)]
        parts.append(face_strip(head, 'mouth', 'mouth', pts, lambda u: 0.01 * (0.4 + math.sin(math.pi * u)), 0.014, hb))
    # Yanak allığı (yalnızca kirpikli/yuvarlak gözlü karakterlerde, çok hafif)
    if f['lashes'] or f['eye'] == 'round':
        for sx in (1, -1):
            parts.append(face_layer(head, f'blush.{sx}', 'blush', ellipse_pts(sx * 0.24, -0.2, 0.06, 0.025, 12), 0.01, hb, sx * 0.24, -0.2))
    # Yüz işaretleri
    mark = f.get('mark', 'none')
    if mark == 'scar':
        parts.append(face_strip(head, 'scar', 'mark', [(-0.3, -0.02), (-0.22, -0.1), (-0.14, -0.2)], lambda u: 0.016 * math.sin(math.pi * u) + 0.004, 0.012, hb))
        for t in (0.35, 0.65):
            x, z = lerp(-0.3, -0.14, t), lerp(-0.02, -0.2, t)
            parts.append(face_strip(head, f'scarx{t}', 'mark', [(x - 0.025, z - 0.015), (x + 0.025, z + 0.015)], 0.008, 0.013, hb))
    elif mark == 'tattoo_lines':
        for sx in (1, -1):
            for j in range(2):
                y0 = -0.16 - j * 0.045
                parts.append(face_strip(head, f'tat{sx}{j}', 'mark', [(sx * 0.38, y0), (sx * 0.27, y0 - 0.012)], lambda u: 0.016 * (1 - u * 0.8), 0.012, hb))
    elif mark == 'star':
        cx, cz = 0.27, -0.14
        pts = []
        for k in range(10):
            a = math.pi / 2 + 2 * math.pi * k / 10
            r = 0.032 if k % 2 == 0 else 0.013
            pts.append((cx + math.cos(a) * r, cz + math.sin(a) * r))
        parts.append(face_layer(head, 'star', 'mark', pts, 0.014, hb, cx, cz))
    elif mark == 'tear_mark':
        cx, cz = -0.25, -0.15
        pts = []
        for k in range(12):
            a = 2 * math.pi * k / 12
            r = 0.016
            x, z = math.cos(a) * r, math.sin(a) * r
            if z > 0:
                x *= 1 - z / r * 0.9
                z *= 1.9
            pts.append((cx + x, cz + z))
        parts.append(face_layer(head, 'tear', 'mark', pts, 0.014, hb, cx, cz))
    return [p for p in parts if p.faces]
