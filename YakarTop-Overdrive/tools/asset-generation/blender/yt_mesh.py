"""
YAKAR TOP: OVERDRIVE — prosedürel mesh yardımcıları (Blender 4.x, bpy + bmesh).

Tüm geometri bu modüldeki ilkel üreticilerle (loft/tüp, elipsoit, şerit, levha, koni...)
koddan üretilir; dışarıdan model, doku ya da hazır varlık kullanılmaz.

Koordinatlar Blender standardıdır: Z yukarı, karakter -Y yönüne bakar, karakterin solu +X.
Her parça bir `Part` olarak toplanır: köşeler, yüzler, malzeme yuvası ve ağırlık bağlama kuralı.
Parçalar en sonda tek bir mesh'te birleştirilir (tek çizim çağrısı / tek SkinnedMesh).
"""
import math
from mathutils import Vector, Matrix, Quaternion


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0 if e1 != e0 else 1e-6)))
    return t * t * (3 - 2 * t)


def hex_rgb(h):
    h = h.lstrip('#')
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    # sRGB → doğrusal (glTF baseColorFactor doğrusal uzaydadır)
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b))


class Part:
    """Birleştirilecek bir geometri parçası.

    bind: ('chain', [kemik adları], [eklem noktaları]) | ('rigid', kemik) | ('mix', {kemik: ağırlık})
          | ('perv', liste)  — köşe başına (kemik, ağırlık) listesi
    """

    def __init__(self, name, mat, bind):
        self.name = name
        self.mat = mat
        self.bind = bind
        self.verts = []
        self.faces = []
        self.vweights = None  # 'perv' için
        self.face_mats = {}   # yüz indeksi → malzeme (ör. saç uçları)
        self.no_outline = False

    def add_vert(self, v):
        self.verts.append(Vector(v))
        return len(self.verts) - 1

    def transform(self, m):
        self.verts = [m @ v for v in self.verts]
        return self

    def translate(self, d):
        d = Vector(d)
        self.verts = [v + d for v in self.verts]
        return self

    def mirrored_x(self, name, bind):
        p = Part(name, self.mat, bind)
        p.verts = [Vector((-v.x, v.y, v.z)) for v in self.verts]
        p.faces = [tuple(reversed(f)) for f in self.faces]
        return p


def frame_from_tangent(t, up_hint):
    """Teğet yönü için ortonormal çerçeve (normal, binormal)."""
    t = t.normalized()
    up = Vector(up_hint)
    if abs(t.dot(up)) > 0.95:
        up = Vector((0, 1, 0)) if abs(t.y) < 0.9 else Vector((1, 0, 0))
    n = up.cross(t).normalized()
    b = t.cross(n).normalized()
    return n, b


def catmull(points, samples_per_seg):
    """Catmull-Rom eğrisi boyunca örnek noktalar (uç noktaları dahil)."""
    pts = [Vector(p) for p in points]
    if len(pts) < 2:
        return pts
    ext = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def loft(part, path, radius_fn, segs=12, cap_start=True, cap_end=True, up_hint=(0, -1, 0), twist_fn=None,
         shape_fn=None, open_arc=None):
    """Bir yol boyunca eliptik kesitli tüp.

    radius_fn(u) -> (rx, ry): u ∈ [0,1] yol parametresi; rx çerçeve normali, ry binormal yönünde.
    shape_fn(u, ang) -> çarpan: kesit şekli modülasyonu (ör. pile, kas).
    open_arc: (a0, a1) radyan — yalnızca bu yay aralığı üretilir (açık ceket gibi levhalar).
    """
    path = [Vector(p) for p in path]
    n = len(path)
    # yay uzunluğu parametresi
    acc = [0.0]
    for i in range(1, n):
        acc.append(acc[-1] + (path[i] - path[i - 1]).length)
    total = acc[-1] if acc[-1] > 1e-9 else 1.0
    rings = []
    closed = open_arc is None
    ring_n = segs if closed else segs + 1
    prev_n = None
    for i, p in enumerate(path):
        if i == 0:
            t = path[1] - path[0]
        elif i == n - 1:
            t = path[-1] - path[-2]
        else:
            t = path[i + 1] - path[i - 1]
        nrm, bin_ = frame_from_tangent(t, up_hint)
        # Çerçeve sürekliliği (ani dönme olmasın)
        if prev_n is not None and nrm.dot(prev_n) < 0:
            nrm, bin_ = -nrm, -bin_
        prev_n = nrm
        u = acc[i] / total
        rx, ry = radius_fn(u)
        tw = twist_fn(u) if twist_fn else 0.0
        ring = []
        for k in range(ring_n):
            if closed:
                ang = 2 * math.pi * k / segs + tw
            else:
                ang = lerp(open_arc[0], open_arc[1], k / segs) + tw
            m = shape_fn(u, ang) if shape_fn else 1.0
            off = nrm * (math.cos(ang) * rx * m) + bin_ * (math.sin(ang) * ry * m)
            ring.append(part.add_vert(p + off))
        rings.append(ring)
    for i in range(n - 1):
        a, b = rings[i], rings[i + 1]
        cnt = segs if closed else segs
        for k in range(cnt):
            k2 = (k + 1) % ring_n if closed else k + 1
            part.faces.append((a[k], a[k2], b[k2], b[k]))
    if closed:
        if cap_start:
            _dome(part, rings[0], path[0], -(path[1] - path[0]).normalized(), radius_fn(0.0), segs)
        if cap_end:
            _dome(part, rings[-1], path[-1], (path[-1] - path[-2]).normalized(), radius_fn(1.0), segs, flip=True)
    return rings


def _dome(part, ring, center, direction, radii, segs, flip=False, layers=3):
    """Halka ucunu yarı küresel kubbe ile kapatır (yumuşak uçlar)."""
    r = max(radii[0], radii[1])
    depth = r * 0.85
    prev = ring
    for L in range(1, layers + 1):
        f = L / (layers + 1)
        ang = f * math.pi / 2
        scale = math.cos(ang)
        push = math.sin(ang) * depth
        cur = []
        for idx in ring:
            v = part.verts[idx]
            d = v - center
            cur.append(part.add_vert(center + d * scale + direction * push))
        for k in range(segs):
            k2 = (k + 1) % segs
            if flip:
                part.faces.append((prev[k], prev[k2], cur[k2], cur[k]))
            else:
                part.faces.append((prev[k2], prev[k], cur[k], cur[k2]))
        prev = cur
    tip = part.add_vert(center + direction * depth)
    for k in range(segs):
        k2 = (k + 1) % segs
        if flip:
            part.faces.append((prev[k], prev[k2], tip))
        else:
            part.faces.append((prev[k2], prev[k], tip))


def ellipsoid(part, center, radii, segs=16, rings=10, deform=None, z_min=None, z_max=None):
    """Elipsoit (isteğe bağlı deform(v_local)->v_local ve z aralığı kırpma)."""
    c = Vector(center)
    rx, ry, rz = radii
    grid = []
    for i in range(rings + 1):
        th = math.pi * i / rings  # 0 = üst kutup
        row = []
        for k in range(segs):
            ph = 2 * math.pi * k / segs
            v = Vector((math.sin(th) * math.cos(ph) * rx, math.sin(th) * math.sin(ph) * ry, math.cos(th) * rz))
            if deform:
                v = deform(v)
            row.append(v)
        grid.append(row)
    # Kırpma: z aralığı dışındaki halkaları at
    keep = [i for i in range(rings + 1) if (z_min is None or grid[i][0].z >= z_min - 1e-6 or i == 0) and (z_max is None or grid[i][0].z <= z_max + 1e-6)]
    idx = {}
    for i in keep:
        for k in range(segs):
            if i == 0 and k > 0:
                idx[(i, k)] = idx[(i, 0)]
                continue
            if i == rings and k > 0:
                idx[(i, k)] = idx[(i, 0)]
                continue
            idx[(i, k)] = part.add_vert(c + grid[i][k])
    kept = set(keep)
    for i in range(rings):
        if i not in kept or (i + 1) not in kept:
            continue
        for k in range(segs):
            k2 = (k + 1) % segs
            a, b, cc, d = idx[(i, k)], idx[(i, k2)], idx[(i + 1, k2)], idx[(i + 1, k)]
            face = []
            for q in (a, d, cc, b):  # dışa bakan yönelim
                if q not in face:
                    face.append(q)
            if len(face) >= 3:
                part.faces.append(tuple(face))
    return idx


def strip(part, points, width_fn, normal_fn, thickness=0.0):
    """Nokta dizisi boyunca şerit (kaş, göz çizgisi, kurdele...).
    width_fn(u) genişlik; normal_fn(p) yüzey normali (şerit bu normale dik yayılır)."""
    pts = [Vector(p) for p in points]
    n = len(pts)
    left, right = [], []
    for i, p in enumerate(pts):
        t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
        nr = Vector(normal_fn(p)).normalized()
        side = nr.cross(t).normalized()
        w = width_fn(i / (n - 1 if n > 1 else 1)) * 0.5
        left.append(part.add_vert(p + side * w + nr * thickness))
        right.append(part.add_vert(p - side * w + nr * thickness))
    for i in range(n - 1):
        part.faces.append((left[i], right[i], right[i + 1], left[i + 1]))
    return left, right


def disc(part, center, normal, radius_x, radius_y, segs=16, up=(0, 0, 1), rot=0.0):
    """Yüzeye yerleştirilecek düz elips (iris, rozet...)."""
    c = Vector(center)
    nrm = Vector(normal).normalized()
    upv = Vector(up)
    xa = upv.cross(nrm).normalized()
    if xa.length < 1e-6:
        xa = Vector((1, 0, 0))
    ya = nrm.cross(xa).normalized()
    ci = part.add_vert(c)
    ring = []
    for k in range(segs):
        a = 2 * math.pi * k / segs + rot
        ring.append(part.add_vert(c + xa * (math.cos(a) * radius_x) + ya * (math.sin(a) * radius_y)))
    for k in range(segs):
        part.faces.append((ci, ring[k], ring[(k + 1) % segs]))
    return ci, ring


def polygon(part, pts2d, origin, xa, ya, nrm_off=None):
    """2B poligon (yerel eksenlerde) → yelpaze üçgenleme (dışbükey/yıldız şekiller)."""
    o = Vector(origin)
    xa, ya = Vector(xa), Vector(ya)
    cx = sum(p[0] for p in pts2d) / len(pts2d)
    cy = sum(p[1] for p in pts2d) / len(pts2d)
    ci = part.add_vert(o + xa * cx + ya * cy)
    ids = [part.add_vert(o + xa * p[0] + ya * p[1]) for p in pts2d]
    for k in range(len(ids)):
        part.faces.append((ci, ids[k], ids[(k + 1) % len(ids)]))
    return ids


def box(part, center, size, rot=None):
    c = Vector(center)
    sx, sy, sz = size[0] / 2, size[1] / 2, size[2] / 2
    corners = [Vector((x, y, z)) for z in (-sz, sz) for y in (-sy, sy) for x in (-sx, sx)]
    m = rot if rot is not None else Matrix.Identity(3)
    ids = [part.add_vert(c + m @ v) for v in corners]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    for q in f:
        part.faces.append(tuple(ids[i] for i in reversed(q)))
    return ids


def rounded_box(part, center, size, segs=8, rings=6, power=0.35, rot=None):
    """Süper-elipsoit (yumuşak köşeli kutu): zırh plakaları, ayakkabı tabanı vb."""
    c = Vector(center)
    hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
    m = rot if rot is not None else Matrix.Identity(3)

    def sgnpow(x, p):
        return math.copysign(abs(x) ** p, x)

    def deform(v):
        return v

    grid = []
    for i in range(rings + 1):
        th = math.pi * i / rings
        row = []
        for k in range(segs):
            ph = 2 * math.pi * k / segs
            x = sgnpow(math.sin(th), power) * sgnpow(math.cos(ph), power) * hx
            y = sgnpow(math.sin(th), power) * sgnpow(math.sin(ph), power) * hy
            z = sgnpow(math.cos(th), power) * hz
            row.append(part.add_vert(c + m @ Vector((x, y, z))))
        grid.append(row)
    for i in range(rings):
        for k in range(segs):
            k2 = (k + 1) % segs
            part.faces.append((grid[i][k], grid[i + 1][k], grid[i + 1][k2], grid[i][k2]))
    return grid


def cone_strand(part, path, r0, r1=0.0, segs=6, flat=0.6, up_hint=(0, 0, 1), tip_sharp=1.6):
    """Saç tutamı: kökten uca incelen, yassı kesitli eğri koni."""
    pts = catmull(path, 5) if len(path) > 2 else [Vector(p) for p in path]

    def rf(u):
        r = lerp(r0, r1, u ** (1.0 / tip_sharp)) if r1 > 0 else r0 * (1 - u) ** (1.0 / tip_sharp) + 0.0005
        return (r, r * flat)

    return loft(part, pts, rf, segs=segs, cap_start=True, cap_end=False, up_hint=up_hint)
