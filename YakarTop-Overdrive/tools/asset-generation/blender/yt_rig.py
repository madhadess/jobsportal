"""
İnsansı iskelet: eklem noktaları, kemik hiyerarşisi ve köşe ağırlıkları.

Kemik yerel eksen kuralı (tüm kemikler için Z ekseni karakterin önüne (-Y) hizalanır):
  * yerel X etrafında + dönüş  → kemik ileri doğru bükülür (kalça fleksiyonu, kolu öne kaldırma, gövdeyi öne eğme)
  * yerel Z etrafında dönüş    → yana açma (L ve R için işaret aynalanır)
  * yerel Y etrafında dönüş    → kemiğin kendi ekseni etrafında burulma
Bu kural animasyon kütüphanesinin (yt_anim) her karakterde aynı anlamda çalışmasını sağlar.
"""
import math
from mathutils import Vector

BONE_ORDER = [
    # ad, ebeveyn
    ('root', None), ('hips', 'root'), ('spine', 'hips'), ('chest', 'spine'), ('neck', 'chest'), ('head', 'neck'),
    ('eye.L', 'head'), ('eye.R', 'head'), ('jaw', 'head'), ('hair1', 'head'), ('hair2', 'hair1'),
    ('shoulder.L', 'chest'), ('upper_arm.L', 'shoulder.L'), ('forearm.L', 'upper_arm.L'), ('hand.L', 'forearm.L'),
    ('shoulder.R', 'chest'), ('upper_arm.R', 'shoulder.R'), ('forearm.R', 'upper_arm.R'), ('hand.R', 'forearm.R'),
    ('thigh.L', 'hips'), ('shin.L', 'thigh.L'), ('foot.L', 'shin.L'), ('toe.L', 'foot.L'),
    ('thigh.R', 'hips'), ('shin.R', 'thigh.R'), ('foot.R', 'shin.R'), ('toe.R', 'foot.R'),
    ('cape1', 'chest'), ('cape2', 'cape1'),
]


class Skeleton:
    """Model spesifikasyonundan eklem konumları (metre, Blender koordinatları)."""

    def __init__(self, spec):
        m = spec['model']
        H = m['height']
        self.H = H
        hs = m['headScale']
        sh = m['shoulder']
        hip = m['hip']
        build = m['build']
        self.build = build
        self.limb = m['limb']
        self.female = spec.get('gender') == 'f'
        # Anime oranları: ~6.6 baş boyu, uzun bacaklar
        self.head_h = H * 0.153 * hs
        head_top = H
        head_base = H - self.head_h
        self.z_head_base = head_base
        self.z_neck = head_base - H * 0.035
        self.z_chest = H * 0.705
        self.z_waist = H * 0.60
        self.z_hip = H * 0.515
        self.z_crotch = H * 0.47
        self.z_knee = H * 0.275
        self.z_ankle = H * 0.048
        self.shoulder_x = H * (0.088 + 0.062 * sh)
        self.z_shoulder = self.z_neck - H * 0.022
        self.hip_x = H * (0.046 + 0.03 * hip)
        A = math.radians(48)  # A-duruşu: kollar yataydan 48° aşağı
        ua = H * 0.168
        fa = H * 0.148
        hand = H * 0.074
        self.arm_angle = A
        J = {}
        J['root'] = Vector((0, 0, 0))
        J['hips'] = Vector((0, 0, self.z_hip))
        J['spine'] = Vector((0, 0.005, self.z_waist))
        J['chest'] = Vector((0, 0.0, self.z_chest))
        J['neck'] = Vector((0, 0.01, self.z_neck))
        J['head'] = Vector((0, 0.0, head_base + H * 0.012))
        J['head_top'] = Vector((0, 0, head_top))
        for s, sx in (('L', 1), ('R', -1)):
            J[f'shoulder.{s}'] = Vector((sx * H * 0.02, 0.0, self.z_shoulder))
            sp = Vector((sx * self.shoulder_x, 0.01, self.z_shoulder))
            J[f'upper_arm.{s}'] = sp
            d = Vector((sx * math.cos(A), 0.02, -math.sin(A))).normalized()
            el = sp + d * ua
            J[f'forearm.{s}'] = el
            d2 = Vector((sx * math.cos(A + 0.08), -0.08, -math.sin(A + 0.08))).normalized()
            wr = el + d2 * fa
            J[f'hand.{s}'] = wr
            J[f'hand_end.{s}'] = wr + d2 * hand
            hp = Vector((sx * self.hip_x, 0.0, self.z_hip - H * 0.02))
            J[f'thigh.{s}'] = hp
            kn = Vector((sx * self.hip_x * 0.92, -0.012, self.z_knee))
            J[f'shin.{s}'] = kn
            an = Vector((sx * self.hip_x * 0.86, 0.01, self.z_ankle))
            J[f'foot.{s}'] = an
            ball = Vector((sx * self.hip_x * 0.86, -H * 0.075, H * 0.012))
            J[f'toe.{s}'] = ball
            J[f'toe_end.{s}'] = Vector((sx * self.hip_x * 0.86, -H * 0.11, H * 0.01))
        # Yüz: göz merkezleri, çene
        hh = self.head_h
        J['eye.L'] = Vector((hh * 0.2, -hh * 0.36, head_base + hh * 0.42))
        J['eye.R'] = Vector((-hh * 0.2, -hh * 0.36, head_base + hh * 0.42))
        J['jaw'] = Vector((0, -hh * 0.05, head_base + hh * 0.22))
        J['hair1'] = Vector((0, hh * 0.32, head_base + hh * 0.55))
        J['hair2'] = Vector((0, hh * 0.42, head_base + hh * 0.05))
        J['hair_end'] = Vector((0, hh * 0.45, head_base - hh * 0.6))
        J['cape1'] = Vector((0, H * 0.075, self.z_shoulder))
        J['cape2'] = Vector((0, H * 0.10, self.z_waist - H * 0.05))
        J['cape_end'] = Vector((0, H * 0.13, self.z_knee))
        self.J = J

    def tail_of(self, bone):
        J = self.J
        H = self.H
        t = {
            'root': J['root'] + Vector((0, -H * 0.1, 0)),
            'hips': J['spine'], 'spine': J['chest'], 'chest': J['neck'], 'neck': J['head'], 'head': J['head_top'],
            'eye.L': J['eye.L'] + Vector((0, -0.02, 0)), 'eye.R': J['eye.R'] + Vector((0, -0.02, 0)),
            'jaw': J['jaw'] + Vector((0, -self.head_h * 0.3, -self.head_h * 0.1)),
            'hair1': J['hair2'], 'hair2': J['hair_end'],
            'cape1': J['cape2'], 'cape2': J['cape_end'],
        }
        for s in ('L', 'R'):
            t[f'shoulder.{s}'] = J[f'upper_arm.{s}']
            t[f'upper_arm.{s}'] = J[f'forearm.{s}']
            t[f'forearm.{s}'] = J[f'hand.{s}']
            t[f'hand.{s}'] = J[f'hand_end.{s}']
            t[f'thigh.{s}'] = J[f'shin.{s}']
            t[f'shin.{s}'] = J[f'foot.{s}']
            t[f'foot.{s}'] = J[f'toe.{s}']
            t[f'toe.{s}'] = J[f'toe_end.{s}']
        return t[bone]

    def segment(self, bone):
        return self.J[bone], self.tail_of(bone)


def seg_dist(p, a, b):
    ab = b - a
    L2 = ab.length_squared
    if L2 < 1e-12:
        return (p - a).length, 0.0
    u = max(0.0, min(1.0, (p - a).dot(ab) / L2))
    return (p - (a + ab * u)).length, (p - a).dot(ab) / L2


def chain_weights(p, chain, skel, blend=0.18, pre=None, pre_blend=0.18):
    """Bir kemik zinciri üzerinde köşe ağırlığı.

    Köşe en yakın segmente atanır; eklem çevresinde (segment uzunluğunun `blend` oranı içinde)
    komşu kemikle yumuşak geçiş yapılır. `pre`: zincirin ilk kemiğinin başında karışacak ebeveyn kemik.
    """
    best = None
    for i, bn in enumerate(chain):
        a, b = skel.segment(bn)
        d, u = seg_dist(p, a, b)
        if best is None or d < best[0] - 1e-9:
            best = (d, i, u)
    _, i, u = best
    w = {}
    bn = chain[i]
    if u > 1 - blend and i + 1 < len(chain):
        t = (u - (1 - blend)) / (2 * blend)
        t = min(1.0, t)
        w[bn] = 1 - t * 0.5
        w[chain[i + 1]] = t * 0.5
    elif u < blend and i > 0:
        t = (blend - u) / (2 * blend)
        t = min(1.0, t)
        w[bn] = 1 - t * 0.5
        w[chain[i - 1]] = t * 0.5
    elif u < pre_blend and i == 0 and pre:
        t = (pre_blend - u) / (2 * pre_blend)
        t = min(1.0, max(0.0, t))
        w[bn] = 1 - t * 0.6
        w[pre] = t * 0.6
    else:
        w[bn] = 1.0
    return w


def part_weights(part, skel):
    """Bir parçanın tüm köşeleri için {kemik: ağırlık} listesi."""
    kind = part.bind[0]
    out = []
    if kind == 'rigid':
        return [{part.bind[1]: 1.0} for _ in part.verts]
    if kind == 'mix':
        return [dict(part.bind[1]) for _ in part.verts]
    if kind == 'perv':
        return part.vweights
    if kind == 'chain':
        chain = part.bind[1]
        opts = part.bind[2] if len(part.bind) > 2 else {}
        for v in part.verts:
            out.append(chain_weights(v, chain, skel, blend=opts.get('blend', 0.2), pre=opts.get('pre'), pre_blend=opts.get('pre_blend', 0.2)))
        return out
    if kind == 'zfall':
        # Yüksekliğe göre kemik karışımı (etek, pelerin, uzun ceket eteği): [(z, {kemik:w}), ...] arası doğrusal
        table = part.bind[1]
        side_split = part.bind[2] if len(part.bind) > 2 else None
        for v in part.verts:
            tb = table
            if side_split:
                tb = side_split['L'] if v.x > 0 else side_split['R']
            out.append(_interp_table(v.z, tb))
        return out
    raise ValueError(kind)


def _interp_table(z, table):
    # table: [(z_üst, {..}), (z_alt, {..})...] z azalan sırada
    if z >= table[0][0]:
        return dict(table[0][1])
    for (z0, w0), (z1, w1) in zip(table, table[1:]):
        if z0 >= z >= z1:
            t = (z0 - z) / (z0 - z1 if z0 != z1 else 1)
            w = {}
            for k in set(w0) | set(w1):
                w[k] = w0.get(k, 0) * (1 - t) + w1.get(k, 0) * t
            return w
    return dict(table[-1][1])
