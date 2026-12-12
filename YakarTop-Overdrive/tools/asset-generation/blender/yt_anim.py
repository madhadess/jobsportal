"""
Prosedürel animasyon kütüphanesi.

Her animasyon, normalize zaman p ∈ [0,1] → poz (kemik → (x,y,z) derece Euler, 'loc' → kalça ofseti) fonksiyonudur.
Poz kuralları yt_rig içindeki eksen kuralını izler:
  x+  : ileri bükülme (kalça fleksiyonu, kolu öne kaldırma, gövdeyi öne eğme, dirseği bükme)
  z   : yana açma — kollar için `ab(s, derece)` yardımcısı (s = +1 sol, -1 sağ); A-duruşuna göre (+ yukarı)
  y   : burulma — gövde için + karakterin soluna döner
Sağ elle atan karakterlerin animasyonları sol elliler için otomatik aynalanır.

Karakter stilleri (koşu, idle, atış, yakalama, zafer) ve yetenek/ultimate pozları karakter verisinden seçilir;
böylece 12 karakterin animasyon setleri birbirinden farklıdır.
"""
import math
import bpy
from mathutils import Euler, Quaternion

FPS = 30
TAU = math.pi * 2


def clamp01(x):
    return max(0.0, min(1.0, x))


def ease(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)


def ease_out(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def ease_in(x):
    x = clamp01(x)
    return x ** 3


def bump(p, a, b):
    """a..b aralığında 0→1→0 yumuşak tümsek."""
    if p <= a or p >= b:
        return 0.0
    return math.sin(math.pi * (p - a) / (b - a))


def seg(p, a, b):
    return ease((p - a) / (b - a)) if b > a else (1.0 if p >= b else 0.0)


def ab(s, deg):
    """Kolu A-duruşundan yukarı (+) / aşağı (-) açma: Z dönüşü (sol/sağ aynalı)."""
    return s * deg


class Pose(dict):
    def r(self, bone, x=0.0, y=0.0, z=0.0):
        v = self.get(bone, (0.0, 0.0, 0.0))
        self[bone] = (v[0] + x, v[1] + y, v[2] + z)
        return self

    def loc(self, x=0.0, y=0.0, z=0.0):
        v = self.get('loc', (0.0, 0.0, 0.0))
        self['loc'] = (v[0] + x, v[1] + y, v[2] + z)
        return self


# ───────────── Yön hedefli kol pozlaması (FK ↔ yön dönüşümü) ─────────────
# Pozlarda 'aim.L' / 'aim.R' = (üst kol yönü, ön kol yönü) — taraf-göreli koordinatlarda (dış, ileri, yukarı).
# Bake sırasında kemik dinlenme matrislerinden yerel kuaterniyonlara çevrilir; harmanlama yön uzayında yapılır.
REST = {}


def set_rest(arm):
    REST.clear()
    for b in arm.data.bones:
        REST[b.name] = b.matrix_local.to_3x3().normalized()


def _side_to_arm(v, side):
    s = 1 if side == 'L' else -1
    from mathutils import Vector
    return Vector((s * v[0], -v[1], v[2])).normalized()


def _arm_to_side(v, side):
    s = 1 if side == 'L' else -1
    return (s * v.x, -v.y, v.z)


def aim(p, side, upper, fore):
    p[f'aim.{side}'] = tuple(upper) + tuple(fore)
    return p


def euler_to_aim(pose, side):
    from mathutils import Vector
    M0 = REST[f'upper_arm.{side}']
    M1 = REST[f'forearm.{side}']
    qu = to_quat(pose.get(f'upper_arm.{side}', (0.0, 0.0, 0.0))).to_matrix()
    qf = to_quat(pose.get(f'forearm.{side}', (0.0, 0.0, 0.0))).to_matrix()
    Y = Vector((0, 1, 0))
    up = M0 @ qu @ Y
    fo = M0 @ qu @ M0.inverted() @ M1 @ qf @ Y
    return _arm_to_side(up, side) + _arm_to_side(fo, side)


def aim_to_quats(a, side):
    """(üst, ön) yönleri → (upper_arm, forearm) yerel kuaterniyonları."""
    from mathutils import Vector, Matrix
    M0 = REST[f'upper_arm.{side}']
    M1 = REST[f'forearm.{side}']
    d1 = _side_to_arm(a[0:3], side)
    f1 = _side_to_arm(a[3:6], side)
    perp = f1 - d1 * f1.dot(d1)
    if perp.length < 1e-3:
        perp = Vector((0, -1, 0)) - d1 * Vector((0, -1, 0)).dot(d1)  # düz kol: dirsek yönü ileri
        if perp.length < 1e-3:
            perp = Vector((0, 0, 1)) - d1 * d1.z
    Zp = perp.normalized()
    Xp = d1.cross(Zp).normalized()
    T = Matrix((Xp, d1, Zp)).transposed()          # hedef dünya çerçevesi (sütunlar X,Y,Z)
    Rw = T @ M0.transposed()                         # dünya dönüşü (dinlenme → hedef)
    qu = (M0.transposed() @ Rw @ M0).to_quaternion()
    F0y = Rw @ M1 @ Vector((0, 1, 0))
    Rd = F0y.rotation_difference(f1).to_matrix()
    qf = (M1.transposed() @ Rw.transposed() @ Rd @ Rw @ M1).to_quaternion()
    return qu, qf


def _norm_arms(a, b):
    """Biri yön hedefli diğeri Euler ise Euler tarafı yöne çevrilir (yumuşak harmanlama için)."""
    if not REST:
        return a, b
    for side in ('L', 'R'):
        k = f'aim.{side}'
        if (k in a) != (k in b):
            if k not in a:
                a = Pose(a); a[k] = euler_to_aim(a, side)
            else:
                b = Pose(b); b[k] = euler_to_aim(b, side)
    return a, b


def blend(a, b, t):
    a, b = _norm_arms(a, b)
    out = Pose()
    for k in set(a) | set(b):
        va = a.get(k, (0.0, 0.0, 0.0))
        vb = b.get(k, (0.0, 0.0, 0.0))
        out[k] = tuple(va[i] + (vb[i] - va[i]) * t for i in range(len(va)))
    return out


def add(*ps):
    out = Pose()
    for p in ps:
        for k, v in p.items():
            if k.startswith('aim.'):
                out[k] = v  # yön hedefleri toplanmaz; son gelen geçerli
                continue
            o = out.get(k, (0.0, 0.0, 0.0))
            out[k] = (o[0] + v[0], o[1] + v[1], o[2] + v[2])
    return out


def scale(p, k):
    return Pose({b: (tuple(c * k for c in v) if not b.startswith('aim.') else v) for b, v in p.items()})


def keys(p, kf):
    """kf: [(zaman, Pose), ...] arasında yumuşak geçiş."""
    if p <= kf[0][0]:
        return kf[0][1]
    for (t0, a), (t1, b) in zip(kf, kf[1:]):
        if t0 <= p <= t1:
            return blend(a, b, ease((p - t0) / (t1 - t0 if t1 > t0 else 1)))
    return kf[-1][1]


def mirror(p):
    out = Pose()
    for k, v in p.items():
        if k == 'loc':
            out[k] = (-v[0], v[1], v[2])
            continue
        if k.startswith('aim.'):
            out['aim.' + ('R' if k.endswith('L') else 'L')] = v  # taraf-göreli: değerler aynı
            continue
        if k.endswith('.L'):
            nk = k[:-2] + '.R'
        elif k.endswith('.R'):
            nk = k[:-2] + '.L'
        else:
            nk = k
        out[nk] = (v[0], -v[1], -v[2])
    return out


# ───────────────────────────── Temel duruşlar ─────────────────────────────
def relaxed(E=0.8):
    p = Pose()
    for s, n in ((1, 'L'), (-1, 'R')):
        p.r(f'upper_arm.{n}', 6, 0, ab(s, -36))
        p.r(f'forearm.{n}', 14)
        p.r(f'hand.{n}', 4)
        p.r(f'thigh.{n}', 0, 0, s * 2)
    return p


def athletic(E=0.8, crouch=0.5):
    """Yakar top hazır duruşu: dizler bükük, gövde hafif öne, kollar önde."""
    p = Pose()
    c = crouch
    p.loc(0, -0.05 * c, 0)
    p.r('spine', 8 * c).r('chest', 6 * c).r('neck', -6 * c).r('head', -4 * c)
    for s, n in ((1, 'L'), (-1, 'R')):
        p.r(f'upper_arm.{n}', 28, 0, ab(s, -22))
        p.r(f'forearm.{n}', 55)
        p.r(f'hand.{n}', 8)
        p.r(f'thigh.{n}', 22 * c, 0, s * 6)
        p.r(f'shin.{n}', -38 * c)
        p.r(f'foot.{n}', 16 * c)
    return p


# ───────────────────────────── İdle stilleri ─────────────────────────────
def idle(style, E):
    def f(p):
        ph = TAU * p
        br = math.sin(ph)
        if style == 'bouncy_boxer':
            base = athletic(E, 0.55)
            bounce = abs(math.sin(ph * 2))
            q = add(base, Pose().loc(0, -0.025 + 0.03 * bounce, 0))
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 22, 0, ab(s, -2)).r(f'forearm.{n}', 70 + 6 * math.sin(ph * 2 + s), 0, 0)
            q.r('spine', 0, 6 * math.sin(ph), 0).r('head', 0, -4 * math.sin(ph), 0)
            return q
        if style == 'proud_stance':
            q = relaxed(E)
            q.r('spine', -4 + 1.5 * br).r('chest', -5).r('head', -5)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', -8, s * 10, ab(s, 4)).r(f'forearm.{n}', 95).r(f'hand.{n}', 0, 0, 0)
                q.r(f'thigh.{n}', 0, 0, s * 7)
            return q
        if style == 'elegant_still':
            q = relaxed(E)
            q.r('spine', -2 + br).r('head', 3, 4 * math.sin(ph * 0.5), 2)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 18, 0, ab(s, -6)).r(f'forearm.{n}', 70).r(f'hand.{n}', 10)
            q.r('thigh.L', 4, 0, -4).r('shin.L', -8)
            return q
        if style == 'crouched_ninja':
            q = athletic(E, 1.0)
            q.loc(0, -0.08, 0)
            q.r('spine', 18 + 2 * br).r('head', -14)
            q.r('upper_arm.L', 50, 0, ab(1, -10)).r('forearm.L', 40)
            q.r('upper_arm.R', -20, 0, ab(-1, -20)).r('forearm.R', 20)
            return q
        if style == 'gentle_sway':
            q = relaxed(E)
            sw = math.sin(ph)
            q.loc(0.015 * sw, 0, 0).r('spine', 0, 0, 3 * sw).r('head', 0, 0, -6 * sw)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 20, 0, ab(s, -14)).r(f'forearm.{n}', 80)
            return q
        if style == 'heavy_breath':
            q = athletic(E, 0.35)
            q.r('spine', 4 + 3 * br).r('chest', -2 - 4 * br)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 10, 0, ab(s, -2 + 3 * br)).r(f'forearm.{n}', 40)
                q.r(f'thigh.{n}', 0, 0, s * 10)
            q.loc(0, -0.02 * br, 0)
            return q
        if style == 'floaty':
            q = relaxed(E)
            q.loc(0, 0.03 + 0.03 * br, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 10, 0, ab(s, 6 + 6 * math.sin(ph + s))).r(f'forearm.{n}', 25)
            q.r('thigh.L', 10).r('shin.L', -25).r('foot.L', -20).r('shin.R', -6).r('foot.R', -20)
            return q
        if style == 'iai_ready':
            q = athletic(E, 0.45)
            q.r('spine', 2 + br, -12, 0).r('head', 0, 12, 0)
            q.r('upper_arm.R', 40, -10, ab(-1, -14)).r('forearm.R', 85)  # el kalçadaki kabzada
            q.r('upper_arm.L', 20, 0, ab(1, -26)).r('forearm.L', 70)
            q.r('thigh.L', 26).r('shin.L', -28).r('thigh.R', -12).r('shin.R', -22)
            return q
        if style == 'fidget_tech':
            q = relaxed(E)
            tap = bump(p, 0.3, 0.42) + bump(p, 0.48, 0.6)
            q.r('upper_arm.L', 35, 0, ab(1, -16)).r('forearm.L', 95)
            q.r('upper_arm.R', 30, 0, ab(-1, -14)).r('forearm.R', 88 + 10 * tap).r('hand.R', 10 * tap)
            q.r('head', 8 + 4 * tap, 0, 4)
            q.r('thigh.R', 0, 0, -6).loc(0, 0.01 * abs(math.sin(ph * 2)), 0)
            return q
        if style == 'zen_balance':
            q = relaxed(E)
            q.r('spine', 0, 0, 2 * br)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 38, s * -18, ab(s, -18)).r(f'forearm.{n}', 70).r(f'hand.{n}', 0, s * 20, 0)
            q.r('thigh.L', 22, 0, 8).r('shin.L', -40)
            return q
        if style == 'feral_hunch':
            q = athletic(E, 0.8)
            q.r('spine', 22 + 3 * br).r('chest', 8).r('neck', -18).r('head', -12 + 4 * math.sin(ph * 2))
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 30, 0, ab(s, -6)).r(f'forearm.{n}', 50).r(f'hand.{n}', -20)
            q.loc(0, -0.04, 0)
            return q
        if style == 'flowing_wave':
            q = relaxed(E)
            for s, n in ((1, 'L'), (-1, 'R')):
                w = math.sin(ph + s * 1.2)
                q.r(f'upper_arm.{n}', 15, 0, ab(s, 10 + 10 * w)).r(f'forearm.{n}', 30 + 15 * w).r(f'hand.{n}', 15 * w)
            q.r('spine', 0, 4 * math.sin(ph), 0).loc(0, 0.01 * br, 0)
            return q
        return relaxed(E)
    return f


# ───────────────────────────── Koşu stilleri ─────────────────────────────
RUN = {
    # lean, stride(kalça açı), knee, arm salınım, dirsek, sıçrama, kol dış açı, burulma
    'sprinter': (16, 40, 70, 55, 85, 0.05, -18, 10),
    'brawler': (12, 32, 60, 30, 100, 0.04, -8, 8),
    'elegant': (4, 30, 50, 22, 35, 0.03, -28, 6),
    'ninja': (26, 36, 62, 0, 10, 0.03, -10, 4),
    'bouncy': (8, 34, 70, 40, 75, 0.08, -18, 10),
    'heavy': (10, 26, 45, 30, 60, 0.035, -6, 6),
    'glide': (14, 30, 50, 18, 25, 0.015, 8, 4),
    'samurai': (14, 34, 58, 35, 70, 0.04, -14, 6),
    'skippy': (6, 34, 75, 38, 70, 0.09, -16, 8),
    'calm': (6, 30, 52, 28, 50, 0.035, -18, 6),
    'feral': (30, 42, 72, 30, 50, 0.05, -4, 12),
    'fluid': (10, 34, 60, 34, 45, 0.04, -20, 12),
}


def run_cycle(style, E, speed=1.0, direction='fwd'):
    lean, stride, knee, armsw, elbow, bob, armout, twist = RUN.get(style, RUN['calm'])
    stride *= speed
    armsw *= speed

    def f(p):
        ph = TAU * p
        q = Pose()
        lw = lean * (1.0 if direction == 'fwd' else 0.3)
        q.r('spine', lw * 0.6).r('chest', lw * 0.4).r('neck', -lw * 0.5).r('head', -lw * 0.3)
        q.loc(0, -0.03 * speed + bob * abs(math.cos(ph)), 0)
        sgn = 1 if direction in ('fwd',) else -1
        for s, n, off in ((1, 'L', 0.0), (-1, 'R', math.pi)):
            a = math.sin(ph + off)
            if direction in ('left', 'right'):
                side = 1 if direction == 'left' else -1
                # yan adım: bacaklar yana açılıp kapanır
                q.r(f'thigh.{n}', 10 + 8 * a, 0, s * (6 + 14 * a * side * s))
                q.r(f'shin.{n}', -(25 + 25 * max(0, math.sin(ph + off + 1.4))))
                q.r(f'upper_arm.{n}', 30, 0, ab(s, -20 + 6 * a)).r(f'forearm.{n}', 60)
                continue
            q.r(f'thigh.{n}', sgn * stride * a + (6 if sgn > 0 else -4))
            kb = max(0.0, math.sin(ph + off + 1.7))
            q.r(f'shin.{n}', -(12 + knee * kb ** 1.4))
            q.r(f'foot.{n}', 12 * math.sin(ph + off - 0.6))
            if style == 'ninja':
                q.r(f'upper_arm.{n}', -55, 0, ab(s, -10)).r(f'forearm.{n}', 10)
            elif style == 'samurai' and n == 'R':
                q.r('upper_arm.R', 35, -10, ab(-1, -14)).r('forearm.R', 85)
            elif style == 'glide':
                q.r(f'upper_arm.{n}', -10, 0, ab(s, 20 + 4 * a)).r(f'forearm.{n}', 20)
            else:
                q.r(f'upper_arm.{n}', -sgn * armsw * a + 12, 0, ab(s, armout))
                q.r(f'forearm.{n}', elbow + 12 * max(0, -a))
        q.r('spine', 0, twist * math.sin(ph) * (1 if direction == 'fwd' else 0.4), 0)
        q.r('hips', 0, -twist * 0.6 * math.sin(ph), 0)
        if style == 'skippy':
            q.loc(0, 0.04 * max(0, math.sin(ph * 2)), 0)
        if style == 'fluid':
            q.r('chest', 0, 0, 4 * math.sin(ph))
        return q
    return f


# ───────────────────────────── Hava / hareket ─────────────────────────────
def jump(E):
    def f(p):
        crouch = athletic(E, 1.0)
        up = Pose().r('spine', -4)
        for s, n in ((1, 'L'), (-1, 'R')):
            up.r(f'upper_arm.{n}', 40, 0, ab(s, 30)).r(f'forearm.{n}', 30)
        up.r('thigh.L', 40).r('shin.L', -70).r('thigh.R', -5).r('shin.R', -20).r('foot.R', -25)
        return keys(p, [(0, crouch), (0.25, add(crouch, Pose().loc(0, -0.05, 0))), (0.55, up), (1.0, up)])
    return f


def fall(E):
    def f(p):
        ph = TAU * p
        q = Pose().r('spine', 6)
        for s, n in ((1, 'L'), (-1, 'R')):
            q.r(f'upper_arm.{n}', 20 + 6 * math.sin(ph + s), 0, ab(s, 40 + 8 * math.sin(ph * 2 + s))).r(f'forearm.{n}', 35)
        q.r('thigh.L', 25 + 5 * math.sin(ph)).r('shin.L', -50).r('thigh.R', 5).r('shin.R', -30)
        return q
    return f


def land(E):
    def f(p):
        hard = add(athletic(E, 1.2), Pose().loc(0, -0.1, 0).r('spine', 14))
        return keys(p, [(0, hard), (0.35, hard), (1.0, athletic(E, 0.5))])
    return f


def double_jump(E):
    def f(p):
        tuck = Pose().r('spine', 25).r('head', 10)
        for s, n in ((1, 'L'), (-1, 'R')):
            tuck.r(f'upper_arm.{n}', 60, 0, ab(s, -10)).r(f'forearm.{n}', 100)
            tuck.r(f'thigh.{n}', 85).r(f'shin.{n}', -120)
        spin = Pose().r('hips', -360 * seg(p, 0.1, 0.8))
        open_ = fall(E)(0)
        return add(keys(p, [(0, open_), (0.2, tuck), (0.7, tuck), (1, open_)]), spin)
    return f


def wall_jump(E):
    def f(p):
        push = Pose().r('spine', -10, 0, 12)
        for s, n in ((1, 'L'), (-1, 'R')):
            push.r(f'upper_arm.{n}', 30, 0, ab(s, 55)).r(f'forearm.{n}', 20)
        push.r('thigh.L', 50).r('shin.L', -90).r('thigh.R', -20).r('shin.R', -10)
        return keys(p, [(0, athletic(E, 1)), (0.3, push), (1, fall(E)(0.2))])
    return f


def dash(E, style):
    def f(p):
        lean = Pose().r('spine', 28).r('chest', 8).r('head', -18).loc(0, -0.06, 0.04)
        for s, n in ((1, 'L'), (-1, 'R')):
            lean.r(f'upper_arm.{n}', -60 if style in ('ninja', 'feral', 'sprinter') else -30, 0, ab(s, -8)).r(f'forearm.{n}', 20)
        lean.r('thigh.L', 45).r('shin.L', -60).r('thigh.R', -35).r('shin.R', -30)
        return keys(p, [(0, athletic(E, 0.6)), (0.15, lean), (0.75, lean), (1, athletic(E, 0.6))])
    return f


def roll(E):
    def f(p):
        tuck = Pose().r('spine', 45).r('chest', 18).r('head', 30).loc(0, -0.42 * bump(p, 0.05, 0.95), 0.1 * math.sin(TAU * seg(p, 0.08, 0.85)))
        for s, n in ((1, 'L'), (-1, 'R')):
            tuck.r(f'upper_arm.{n}', 70, 0, ab(s, -15)).r(f'forearm.{n}', 110)
            tuck.r(f'thigh.{n}', 100).r(f'shin.{n}', -130)
        r = Pose().r('hips', 360 * seg(p, 0.08, 0.85))
        return add(keys(p, [(0, athletic(E, 0.8)), (0.15, tuck), (0.8, tuck), (1, athletic(E, 0.7))]), r)
    return f


def slide(E):
    def f(p):
        q = Pose().loc(0, -0.45, 0.0).r('hips', -55).r('spine', 35).r('head', 15)
        q.r('thigh.L', 85).r('shin.L', -15).r('thigh.R', 70).r('shin.R', -80)
        for s, n in ((1, 'L'), (-1, 'R')):
            q.r(f'upper_arm.{n}', -10, 0, ab(s, 20)).r(f'forearm.{n}', 30)
        return q
    return f


# ───────────────────────────── Atış stilleri (sağ el) ─────────────────────────────
def throw_keys(style, E):
    """(kurulma, bırakma, takip) pozları — sağ elle atış. Kollar yön hedefleriyle (dış, ileri, yukarı)."""
    W = athletic(E, 0.5)
    R = athletic(E, 0.5)
    F = athletic(E, 0.5)
    if style == 'overhand_whip':
        aim(W, 'R', (0.8, -0.45, 0.4), (0.0, -0.35, 0.94)); aim(W, 'L', (0.35, 0.8, 0.3), (0.2, 0.92, 0.2))
        W.r('spine', -6, -32, 0).r('thigh.L', 25).r('shin.L', -20).r('thigh.R', -15)
        aim(R, 'R', (0.35, 0.75, 0.55), (0.15, 0.95, 0.25)); aim(R, 'L', (0.5, -0.4, -0.75), (0.3, -0.2, -0.9))
        R.r('spine', 18, 25, 0).r('thigh.L', 30).r('shin.L', -35).r('thigh.R', -20)
        aim(F, 'R', (-0.3, 0.75, -0.6), (-0.5, 0.6, -0.6)); aim(F, 'L', (0.5, -0.5, -0.7), (0.3, -0.1, -0.95))
        F.r('spine', 24, 35, 0)
    elif style == 'sidearm_spin':
        aim(W, 'R', (0.75, -0.6, 0.0), (0.6, -0.8, 0.05)); aim(W, 'L', (0.5, 0.8, 0.0), (0.3, 0.95, 0.0))
        W.r('spine', 4, -45, 0).r('hips', 0, -20, 0).loc(0, -0.04, 0)
        aim(R, 'R', (0.6, 0.8, 0.05), (0.3, 0.95, 0.0)); aim(R, 'L', (0.6, -0.6, -0.4), (0.4, -0.5, -0.7))
        R.r('spine', 12, 40, 0).r('hips', 0, 25, 0)
        aim(F, 'R', (-0.4, 0.9, -0.1), (-0.7, 0.7, 0.0)); F.r('spine', 15, 60, 0).r('hips', 0, 35, 0)
    elif style == 'jump_spike':
        aim(W, 'R', (0.5, -0.4, 0.75), (0.0, -0.5, 0.85)); aim(W, 'L', (0.3, 0.5, 0.8), (0.2, 0.6, 0.75))
        W.loc(0, 0.25, 0).r('spine', -14, -15, 0).r('thigh.L', 50).r('shin.L', -90).r('thigh.R', 20).r('shin.R', -60)
        aim(R, 'R', (0.3, 0.7, 0.65), (0.2, 0.9, 0.4)); aim(R, 'L', (0.5, -0.2, -0.85), (0.3, 0.1, -0.95))
        R.loc(0, 0.2, 0).r('spine', 30, 15, 0).r('thigh.L', 30).r('shin.L', -60).r('thigh.R', 40).r('shin.R', -50)
        aim(F, 'R', (0.0, 0.7, -0.7), (-0.2, 0.6, -0.8)); F.r('spine', 30, 20, 0)
    elif style == 'underhand_flick':
        aim(W, 'R', (0.3, -0.6, -0.75), (0.2, -0.7, -0.65)); W.r('spine', 10, -12, 0).r('thigh.L', 30).r('shin.L', -40)
        aim(R, 'R', (0.25, 0.65, -0.7), (0.15, 0.92, -0.3)); R.r('spine', 4, 10, 0).r('thigh.L', 28).r('shin.L', -30)
        aim(F, 'R', (0.2, 0.75, 0.6), (0.1, 0.7, 0.7)); aim(F, 'L', (0.8, 0.0, -0.3), (0.85, 0.2, 0.0)); F.r('spine', -2, 15, 0)
    elif style == 'spin_360':
        aim(W, 'R', (0.95, 0.0, 0.3), (0.95, 0.2, 0.2)); aim(W, 'L', (0.9, 0.2, 0.2), (0.9, 0.3, 0.1))
        W.r('spine', 6, -60, 0).r('hips', 0, -40, 0)
        aim(R, 'R', (0.7, 0.7, 0.1), (0.4, 0.9, 0.1)); aim(R, 'L', (0.9, -0.3, 0.1), (0.8, -0.4, 0.3))
        R.r('spine', 10, 50, 0).r('hips', 0, 300, 0)
        aim(F, 'R', (-0.2, 0.9, -0.3), (-0.5, 0.8, -0.2)); F.r('spine', 14, 40, 0).r('hips', 0, 360, 0)
    elif style == 'two_hand_heave':
        for sd in ('L', 'R'):
            aim(W, sd, (0.2, -0.2, 0.95), (-0.4, -0.6, 0.6))
            aim(R, sd, (0.2, 0.6, 0.75), (0.0, 0.95, 0.3))
            aim(F, sd, (0.15, 0.8, -0.5), (0.0, 0.9, -0.4))
        W.r('spine', -18).r('chest', -8).r('thigh.L', 30).r('shin.L', -20)
        R.r('spine', 25).r('chest', 8).r('thigh.L', 35).r('shin.L', -45)
        F.r('spine', 30)
    elif style == 'iai_draw':
        aim(W, 'R', (-0.1, 0.45, -0.88), (-0.85, 0.5, -0.15)); aim(W, 'L', (0.2, 0.3, -0.93), (-0.5, 0.8, 0.0))
        W.r('spine', 10, -35, 0).r('thigh.L', 35).r('shin.L', -45).r('thigh.R', -18).r('shin.R', -30).loc(0, -0.08, 0)
        aim(R, 'R', (0.7, 0.65, 0.1), (0.9, 0.4, 0.05)); R.r('spine', 10, 40, 0).r('thigh.L', 45).r('shin.L', -60).loc(0, -0.1, 0)
        aim(F, 'R', (0.95, -0.1, 0.2), (0.95, -0.2, 0.25)); F.r('spine', 8, 50, 0).loc(0, -0.08, 0)
    elif style == 'palm_strike':
        aim(W, 'R', (0.3, -0.6, -0.6), (0.0, 0.9, 0.35)); aim(W, 'L', (0.3, 0.9, 0.2), (0.2, 0.95, 0.2))
        W.r('spine', 2, -30, 0).r('thigh.L', 35).r('shin.L', -45).r('thigh.R', -15).loc(0, -0.08, 0).r('hand.R', -40)
        aim(R, 'R', (0.12, 0.97, 0.12), (0.08, 0.98, 0.12)); aim(R, 'L', (0.3, -0.5, -0.7), (0.0, 0.9, 0.4))
        R.r('spine', 8, 20, 0).r('thigh.L', 45).r('shin.L', -55).r('thigh.R', -25).loc(0, -0.1, 0).r('hand.R', -60)
        F = blend(R, athletic(E, 0.5), 0.3)
    elif style == 'tech_snap':
        aim(W, 'R', (0.85, 0.1, 0.5), (0.2, -0.3, 0.93)); W.r('spine', 0, -15, 0).r('hand.R', 40)
        aim(R, 'R', (0.75, 0.5, 0.4), (0.3, 0.95, 0.1)); R.r('spine', 5, 10, 0).r('hand.R', -40)
        aim(F, 'R', (0.6, 0.6, 0.1), (0.2, 0.7, -0.6)); F.r('hand.R', -20)
    elif style == 'shotput':
        aim(W, 'R', (0.85, -0.3, 0.4), (-0.6, 0.2, 0.75)); aim(W, 'L', (0.4, 0.85, 0.3), (0.3, 0.9, 0.3))
        W.r('spine', 4, -40, 10).loc(0, -0.1, 0).r('thigh.R', 20).r('shin.R', -50).r('thigh.L', -10)
        aim(R, 'R', (0.35, 0.85, 0.4), (0.3, 0.9, 0.35)); aim(R, 'L', (0.6, -0.5, -0.6), (0.4, -0.3, -0.85))
        R.r('spine', 15, 30, -8).loc(0, 0.02, 0).r('thigh.L', 30).r('shin.L', -30).r('thigh.R', -25)
        aim(F, 'R', (0.2, 0.8, 0.1), (0.1, 0.8, -0.3)); F.r('spine', 20, 40, 0)
    elif style == 'dance_twirl':
        aim(W, 'R', (0.95, 0.0, 0.3), (0.9, 0.1, 0.4)); aim(W, 'L', (0.95, 0.0, 0.3), (0.9, 0.1, 0.4))
        W.r('spine', 0, -40, 0).r('hips', 0, -30, 0).r('thigh.L', 10, 0, 10).r('shin.L', -60).r('foot.L', -30)
        aim(R, 'R', (0.6, 0.75, 0.25), (0.4, 0.9, 0.15)); aim(R, 'L', (0.9, -0.3, 0.3), (0.85, -0.2, 0.5))
        R.r('spine', 4, 30, 0).r('hips', 0, 340, 0)
        aim(F, 'R', (0.7, 0.5, 0.4), (0.5, 0.5, 0.7)); aim(F, 'L', (0.8, -0.2, 0.5), (0.6, 0.0, 0.8)); F.r('hips', 0, 360, 0)
    elif style == 'wave_whip':
        aim(W, 'R', (0.6, -0.75, 0.0), (0.3, -0.6, 0.7)); aim(W, 'L', (0.6, 0.7, 0.2), (0.4, 0.85, 0.3))
        W.r('spine', 4, -30, -8).r('hand.R', 30)
        aim(R, 'R', (0.55, 0.75, 0.35), (0.3, 0.85, -0.4)); R.r('spine', 10, 30, 6).r('hand.R', -30)
        aim(F, 'R', (0.6, 0.6, 0.3), (0.4, 0.7, 0.6)); F.r('spine', 10, 35, 0).r('hand.R', 30)
    return W, R, F


def charge(style, E):
    W, R, F = throw_keys(style, E)

    def f(p):
        tremble = 1.2 * math.sin(TAU * p * 6)
        return add(W, Pose().r('spine', 0, tremble, 0).r('upper_arm.R', tremble, 0, 0).loc(0, 0.005 * math.sin(TAU * p), 0))
    return f


def throw(style, E):
    W, R, F = throw_keys(style, E)
    base = athletic(E, 0.5)

    def f(p):
        return keys(p, [(0, W), (0.18, R), (0.42, F), (1, base)])
    return f


def throw_air(style, E):
    W, R, F = throw_keys('jump_spike', E)

    def f(p):
        q = keys(p, [(0, W), (0.22, R), (0.5, F), (1, fall(E)(0))])
        return add(q, Pose().loc(0, -q.get('loc', (0, 0, 0))[1], 0))
    return f


def pass_(E):
    def f(p):
        a = athletic(E, 0.45)
        load = add(a, Pose().r('upper_arm.R', 10, 0, ab(-1, -10)).r('forearm.R', 100).r('upper_arm.L', 10, 0, ab(1, -10)).r('forearm.L', 100).r('spine', 0, -10, 0))
        push = add(a, Pose().r('upper_arm.R', 75, 0, ab(-1, -8)).r('forearm.R', 5).r('upper_arm.L', 75, 0, ab(1, -8)).r('forearm.L', 5).r('spine', 8, 6, 0))
        return keys(p, [(0, load), (0.3, push), (1, a)])
    return f


def feint(style, E):
    W, R, F = throw_keys(style, E)

    def f(p):
        half = blend(W, R, 0.55)
        return keys(p, [(0, W), (0.25, half), (0.45, add(W, Pose().r('spine', 0, -10, 0))), (1, athletic(E, 0.5))])
    return f


# ───────────────────────────── Yakalama stilleri ─────────────────────────────
def catch_pose(style, E):
    a = athletic(E, 0.6)
    q = Pose()
    if style == 'two_hand_chest':
        for sd in ('L', 'R'):
            aim(q, sd, (0.25, 0.6, -0.75), (-0.35, 0.9, 0.25))
        q.r('hand.L', -10).r('hand.R', -10)
    elif style == 'one_hand_snatch':
        aim(q, 'R', (0.4, 0.8, 0.45), (0.3, 0.85, 0.42)); aim(q, 'L', (0.3, 0.3, -0.9), (0.0, 0.95, 0.3))
        q.r('hand.R', -25).r('spine', 4, 12, 0)
    elif style == 'spin_catch':
        aim(q, 'R', (0.6, 0.7, 0.3), (0.4, 0.85, 0.35)); aim(q, 'L', (0.8, 0.3, 0.5), (0.6, 0.4, 0.7))
        q.r('hips', 0, 180, 0).r('spine', 0, 20, 0)
    elif style == 'palm_absorb':
        for sd in ('L', 'R'):
            aim(q, sd, (0.25, 0.95, 0.1), (0.1, 0.98, 0.15))
        q.r('hand.L', -60).r('hand.R', -60).loc(0, -0.06, 0)
    elif style == 'hug_heavy':
        for sd in ('L', 'R'):
            aim(q, sd, (0.55, 0.6, -0.55), (-0.5, 0.8, 0.2))
        q.r('spine', 18).loc(0, -0.05, 0)
    elif style == 'backhand_flip':
        aim(q, 'L', (0.7, 0.5, 0.5), (0.7, 0.6, 0.4)); aim(q, 'R', (0.4, -0.3, -0.85), (0.3, 0.2, -0.9))
        q.r('hand.L', 30).r('spine', -6, 25, 0)
    elif style == 'kneel_scoop':
        for sd in ('L', 'R'):
            aim(q, sd, (0.2, 0.8, -0.55), (0.1, 0.9, -0.4))
        q.loc(0, -0.25, 0).r('thigh.L', 70).r('shin.L', -100).r('thigh.R', -20).r('shin.R', -110).r('spine', 20)
    elif style == 'blade_parry':
        aim(q, 'R', (0.6, 0.6, 0.5), (-0.3, 0.6, 0.75)); aim(q, 'L', (0.3, 0.4, -0.85), (0.0, 0.95, 0.3))
        q.r('hand.R', -20).r('spine', 4, 25, 0)
    return add(a, q)


def catch_stance(style, E):
    a = athletic(E, 0.6)
    c = catch_pose(style, E)
    ready = blend(a, c, 0.55)

    def f(p):
        return add(ready, Pose().loc(0, 0.01 * math.sin(TAU * p * 2), 0))
    return f


def catch(style, E):
    def f(p):
        c = catch_pose(style, E)
        absorb = add(c, Pose().r('spine', 10).loc(0, -0.05, 0.0))
        for n in ('upper_arm.L', 'upper_arm.R'):
            absorb.r(n, -15)
        return keys(p, [(0, catch_stance(style, E)(0)), (0.15, c), (0.35, absorb), (1, athletic(E, 0.5))])
    return f


def perfect_catch(style, E):
    def f(p):
        c = catch_pose(style, E)
        flourish = add(c, Pose().r('spine', -8, 0, 0).r('upper_arm.R', 40, 0, ab(-1, 50)).r('forearm.R', -20).r('head', -10))
        spin = Pose().r('hips', 0, 360 * seg(p, 0.3, 0.75), 0)
        return add(keys(p, [(0, c), (0.2, c), (0.5, flourish), (0.75, flourish), (1, athletic(E, 0.5))]), spin)
    return f


# ───────────────────────────── Hasar / yenilgi ─────────────────────────────
def hit(E):
    def f(p):
        recoil = Pose().r('spine', -18).r('chest', -10).r('head', -25).loc(0, -0.04, -0.08)
        for s, n in ((1, 'L'), (-1, 'R')):
            recoil.r(f'upper_arm.{n}', 30, 0, ab(s, 25)).r(f'forearm.{n}', 40)
        recoil.r('thigh.L', -10).r('shin.L', -20).r('thigh.R', 20).r('shin.R', -30)
        return keys(p, [(0, athletic(E, 0.5)), (0.12, recoil), (0.45, recoil), (1, athletic(E, 0.5))])
    return f


def knockdown(E):
    def f(p):
        air = Pose().r('hips', -40).r('spine', -20).r('head', -20).loc(0, 0.1, -0.2)
        for s, n in ((1, 'L'), (-1, 'R')):
            air.r(f'upper_arm.{n}', 40, 0, ab(s, 60)).r(f'forearm.{n}', 30).r(f'thigh.{n}', 40).r(f'shin.{n}', -40)
        down = Pose().r('hips', -88).r('spine', -6).r('head', -5).loc(0, -0.78, -0.5)
        for s, n in ((1, 'L'), (-1, 'R')):
            down.r(f'upper_arm.{n}', 10, 0, ab(s, 40)).r(f'forearm.{n}', 20).r(f'thigh.{n}', 8, 0, s * 8).r(f'shin.{n}', -10)
        return keys(p, [(0, athletic(E, 0.5)), (0.25, air), (0.55, down), (1, down)])
    return f


def getup(E):
    def f(p):
        down = knockdown(E)(1.0)
        sit = Pose().loc(0, -0.55, -0.1).r('spine', 30).r('thigh.L', 100).r('shin.L', -120).r('thigh.R', 70).r('shin.R', -60)
        for s, n in ((1, 'L'), (-1, 'R')):
            sit.r(f'upper_arm.{n}', -30, 0, ab(s, -30)).r(f'forearm.{n}', 10)
        return keys(p, [(0, down), (0.4, sit), (1, athletic(E, 0.5))])
    return f


def eliminated(E, style):
    def f(p):
        kneel = Pose().loc(0, -0.42, 0).r('thigh.L', 90).r('shin.L', -95).r('thigh.R', -5).r('shin.R', -100).r('foot.R', 40).r('spine', 25).r('head', 30)
        for s, n in ((1, 'L'), (-1, 'R')):
            kneel.r(f'upper_arm.{n}', 10, 0, ab(s, -35)).r(f'forearm.{n}', 20)
        return keys(p, [(0, hit(E)(0.2)), (0.3, kneel), (1, add(kneel, Pose().r('spine', 5).r('head', 5)))])
    return f


def stunned(E):
    def f(p):
        ph = TAU * p
        q = athletic(E, 0.3)
        q.r('spine', 6, 0, 8 * math.sin(ph)).r('head', 12, 10 * math.sin(ph * 2), 12 * math.cos(ph))
        for s, n in ((1, 'L'), (-1, 'R')):
            q.r(f'upper_arm.{n}', -10, 0, ab(s, -30)).r(f'forearm.{n}', 10)
        q.loc(0.02 * math.sin(ph), 0, 0)
        return q
    return f


def pickup(E):
    def f(p):
        reach = Pose().loc(0, -0.28, 0).r('spine', 35).r('head', -15).r('thigh.L', 70).r('shin.L', -100).r('thigh.R', 40).r('shin.R', -90)
        reach.r('upper_arm.R', 75, 0, ab(-1, -30)).r('forearm.R', 10).r('upper_arm.L', 30, 0, ab(1, -10)).r('forearm.L', 60)
        return keys(p, [(0, athletic(E, 0.5)), (0.4, reach), (1, athletic(E, 0.5))])
    return f


def steal(E):
    def f(p):
        lunge = Pose().loc(0, -0.08, 0.05).r('spine', 20, 15, 0).r('upper_arm.R', 95, 0, ab(-1, 15)).r('forearm.R', 0).r('hand.R', -30)
        lunge.r('thigh.L', 45).r('shin.L', -55).r('thigh.R', -30)
        return keys(p, [(0, athletic(E, 0.5)), (0.25, lunge), (0.5, lunge), (1, athletic(E, 0.5))])
    return f


# ───────────────────────────── Yetenekler ─────────────────────────────
CAST_STYLE = {
    'rai': ['dash', 'project', 'target', 'ult_charge_sky'],
    'kaen': ['buff_fist', 'slam_wave', 'target_ground', 'ult_sun_heave'],
    'yuki': ['project', 'raise_wall', 'buff_glide', 'ult_circle'],
    'kage': ['dash', 'clone', 'buff_fist', 'ult_fan'],
    'akari': ['pray_pulse', 'shield_ally', 'pass_glow', 'ult_open_arms'],
    'goran': ['pull', 'guard', 'slam_ground', 'ult_core'],
    'sora': ['leap', 'project', 'target', 'ult_dive'],
    'ren': ['stance', 'dash', 'target', 'ult_slash'],
    'mika': ['clone', 'drone', 'buff_fist', 'ult_grid'],
    'zen': ['focus', 'slam_wave', 'target', 'ult_palms'],
    'oni': ['dash', 'roar', 'buff_fist', 'ult_rampage'],
    'nami': ['project', 'dash', 'shield_self', 'ult_wave'],
}


def cast_anim(kind, E):
    """Yetenek canlandırması: hazırlık (0–0.35) → etki (0.35–0.6) → toparlanma."""
    a = athletic(E, 0.5)
    P, A = Pose(), Pose()
    if kind in ('dash',):
        P.r('spine', 15).loc(0, -0.08, 0).r('upper_arm.R', -40).r('upper_arm.L', -40).r('thigh.L', 40).r('shin.L', -60)
        A.r('spine', 30).r('head', -20).loc(0, -0.08, 0.1).r('upper_arm.R', -70, 0, ab(-1, -5)).r('upper_arm.L', -70, 0, ab(1, -5)).r('thigh.L', 50).r('shin.L', -40).r('thigh.R', -40)
    elif kind in ('project',):
        P.r('upper_arm.R', -20, 40, ab(-1, 70)).r('forearm.R', 100).r('spine', 0, -25, 0)
        A.r('upper_arm.R', 92, 0, ab(-1, 40)).r('forearm.R', -10).r('hand.R', -40).r('spine', 12, 20, 0).r('thigh.L', 30).r('shin.L', -35)
    elif kind in ('target', 'target_ground'):
        P.r('upper_arm.R', 60, 0, ab(-1, 40)).r('forearm.R', 30).r('head', 8)
        A.r('upper_arm.R', 75, 0, ab(-1, 30)).r('forearm.R', 0).r('hand.R', -50 if kind == 'target_ground' else -10).r('upper_arm.L', 30, 0, ab(1, 20)).r('forearm.L', 90)
    elif kind in ('buff_fist',):
        P.r('upper_arm.R', 30, 0, ab(-1, 10)).r('forearm.R', 140).r('spine', 10)
        A.r('upper_arm.R', 0, 0, ab(-1, 110)).r('forearm.R', 30).r('spine', -10).r('head', -15).r('upper_arm.L', 10, 0, ab(1, -20)).r('forearm.L', 100)
    elif kind in ('slam_wave', 'roar'):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 50, 0, ab(s, -10)).r(f'forearm.{n}', 110)
            A.r(f'upper_arm.{n}', 20, 0, ab(s, 55)).r(f'forearm.{n}', 10).r(f'hand.{n}', -30)
        P.r('spine', 25).loc(0, -0.08, 0)
        A.r('spine', -15).r('chest', -10).r('head', -20 if kind == 'roar' else -5)
    elif kind in ('raise_wall',):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 30, 0, ab(s, -25)).r(f'forearm.{n}', 30).r(f'hand.{n}', 40)
            A.r(f'upper_arm.{n}', 110, 0, ab(s, 10)).r(f'forearm.{n}', 0).r(f'hand.{n}', -50)
        P.loc(0, -0.1, 0).r('spine', 20)
    elif kind in ('buff_glide', 'shield_self'):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 40, 0, ab(s, -10)).r(f'forearm.{n}', 120)
            A.r(f'upper_arm.{n}', 10, 0, ab(s, 50)).r(f'forearm.{n}', 20)
        A.r('spine', -8).r('head', -10)
    elif kind in ('clone', 'drone'):
        P.r('upper_arm.L', 70, 0, ab(1, 20)).r('forearm.L', 60).r('hand.L', 20).r('spine', 0, 20, 0)
        A.r('upper_arm.L', 85, 0, ab(1, 45)).r('forearm.L', -5).r('hand.L', -30).r('spine', 0, -10, 0).r('head', 0, 15, 0)
        if kind == 'drone':
            A.r('upper_arm.R', 30, 0, ab(-1, -10)).r('forearm.R', 100)
    elif kind in ('pray_pulse', 'focus'):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 45, s * -20, ab(s, -15)).r(f'forearm.{n}', 105)
            A.r(f'upper_arm.{n}', 30, 0, ab(s, 60)).r(f'forearm.{n}', 10)
        P.r('head', 20).r('spine', 10)
        A.r('head', -15).r('spine', -10).loc(0, 0.03, 0)
    elif kind in ('shield_ally', 'pass_glow'):
        P.r('upper_arm.R', 30, 0, ab(-1, -10)).r('forearm.R', 120).r('upper_arm.L', 30, 0, ab(1, -10)).r('forearm.L', 120)
        A.r('upper_arm.R', 90, 0, ab(-1, 10)).r('forearm.R', 0).r('hand.R', -40).r('spine', 8, 15, 0)
    elif kind in ('pull',):
        P.r('upper_arm.R', 90, 0, ab(-1, 30)).r('forearm.R', 0).r('hand.R', -60).r('spine', 10, 10, 0)
        A.r('upper_arm.R', 40, 0, ab(-1, 0)).r('forearm.R', 130).r('spine', -10, 25, 0).loc(0, -0.04, -0.04)
    elif kind in ('guard',):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 60, 0, ab(s, -5)).r(f'forearm.{n}', 120)
            A.r(f'upper_arm.{n}', 80, 0, ab(s, 5)).r(f'forearm.{n}', 140)
            A.r(f'thigh.{n}', 30, 0, s * 12).r(f'shin.{n}', -45)
        A.loc(0, -0.12, 0).r('spine', 15).r('head', -10)
    elif kind in ('slam_ground',):
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', 10, 0, ab(s, 120)).r(f'forearm.{n}', 50)
            A.r(f'upper_arm.{n}', 90, 0, ab(s, -30)).r(f'forearm.{n}', 0)
        P.loc(0, 0.12, 0).r('spine', -15)
        A.loc(0, -0.32, 0).r('spine', 50).r('thigh.L', 70).r('shin.L', -100).r('thigh.R', 20).r('shin.R', -110)
    elif kind in ('leap',):
        P.loc(0, -0.15, 0).r('spine', 20).r('thigh.L', 50).r('shin.L', -90).r('thigh.R', 50).r('shin.R', -90)
        A.loc(0, 0.3, 0).r('spine', -10)
        for s, n in ((1, 'L'), (-1, 'R')):
            P.r(f'upper_arm.{n}', -40, 0, ab(s, -20))
            A.r(f'upper_arm.{n}', 20, 0, ab(s, 110)).r(f'forearm.{n}', 10)
        A.r('thigh.L', 30).r('shin.L', -70).r('shin.R', -30).r('foot.R', -40).r('foot.L', -40)
    elif kind in ('stance',):
        P.loc(0, -0.1, 0).r('spine', 10, -30, 0).r('upper_arm.R', 60, -20, ab(-1, -30)).r('forearm.R', 110).r('upper_arm.L', 50, 0, ab(1, -20)).r('forearm.L', 80)
        P.r('thigh.L', 40).r('shin.L', -55).r('thigh.R', -20).r('shin.R', -35)
        A = Pose(P)
        A.r('head', -6)
    if kind.startswith('ult_'):
        return ult_anim(kind, E)
    a2 = add(a, P)
    b2 = add(a, A)

    def f(p):
        return keys(p, [(0, a), (0.3, a2), (0.42, b2), (0.75, b2), (1, a)])
    return f


def ult_anim(kind, E):
    a = athletic(E, 0.5)

    def f(p):
        if kind == 'ult_charge_sky':       # RAI: yumruğu göğe kaldırıp yıldırım çağırır
            up = Pose().r('upper_arm.R', 0, 0, ab(-1, 125)).r('forearm.R', 0).r('upper_arm.L', 30, 0, ab(1, -20)).r('forearm.L', 100).r('spine', -14).r('head', -30).loc(0, 0.03, 0)
            crouch = add(a, Pose().loc(0, -0.15, 0).r('spine', 25).r('upper_arm.R', 40, 0, ab(-1, -10)).r('forearm.R', 130))
            return keys(p, [(0, a), (0.25, crouch), (0.45, up), (0.85, add(up, Pose().r('spine', 0, 6 * math.sin(p * 40), 0))), (1, a)])
        if kind == 'ult_sun_heave':        # KAEN: iki elle güneş topu toplayıp fırlatır
            gather = Pose().loc(0, -0.08, 0).r('spine', -20).r('chest', -10)
            for s, n in ((1, 'L'), (-1, 'R')):
                gather.r(f'upper_arm.{n}', 140, 0, ab(s, 40)).r(f'forearm.{n}', 60)
            heave = Pose().r('spine', 35).loc(0, -0.1, 0.05).r('thigh.L', 45).r('shin.L', -60).r('thigh.R', -25)
            for s, n in ((1, 'L'), (-1, 'R')):
                heave.r(f'upper_arm.{n}', 95, 0, ab(s, 5)).r(f'forearm.{n}', -5)
            return keys(p, [(0, a), (0.45, add(a, gather)), (0.62, add(a, heave)), (1, a)])
        if kind == 'ult_circle':           # YUKI: dönerek buz çemberi çizer
            q = Pose().r('upper_arm.L', 20, 0, ab(1, 55)).r('forearm.L', 0).r('upper_arm.R', 20, 0, ab(-1, 55)).r('forearm.R', 0)
            q.r('thigh.L', 15, 0, 10).r('shin.L', -70).r('foot.L', -30)
            spin = Pose().r('hips', 0, 360 * seg(p, 0.1, 0.7), 0)
            kneel = add(a, Pose().loc(0, -0.3, 0).r('thigh.L', 80).r('shin.L', -110).r('thigh.R', -10).r('shin.R', -100).r('upper_arm.R', 80, 0, ab(-1, -30)).r('hand.R', -60))
            return add(keys(p, [(0, a), (0.1, add(a, q)), (0.7, add(a, q)), (0.85, kneel), (1, kneel)]), spin)
        if kind == 'ult_fan':              # KAGE: kollarını yelpaze gibi savurur
            wind = Pose().r('spine', 10, -50, 0).r('upper_arm.L', 50, 0, ab(1, 20)).r('forearm.L', 120).r('upper_arm.R', 50, 0, ab(-1, 10)).r('forearm.R', 120).loc(0, -0.1, 0)
            fan = Pose().r('spine', 15, 30, 0).r('upper_arm.L', 80, 0, ab(1, 60)).r('forearm.L', 0).r('upper_arm.R', 80, 0, ab(-1, 60)).r('forearm.R', 0)
            return keys(p, [(0, a), (0.4, add(a, wind)), (0.55, add(a, fan)), (0.8, add(a, fan)), (1, a)])
        if kind == 'ult_open_arms':        # AKARI: kollarını açıp ışık alanı açar
            pray = Pose().r('head', 25)
            for s, n in ((1, 'L'), (-1, 'R')):
                pray.r(f'upper_arm.{n}', 45, s * -20, ab(s, -15)).r(f'forearm.{n}', 110)
            open_ = Pose().r('spine', -18).r('head', -30).loc(0, 0.12, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                open_.r(f'upper_arm.{n}', 10, 0, ab(s, 80)).r(f'forearm.{n}', 10)
            open_.r('shin.L', -40).r('foot.L', -30).r('shin.R', -20).r('foot.R', -30)
            return keys(p, [(0, relaxed(E)), (0.35, add(relaxed(E), pray)), (0.6, add(relaxed(E), open_)), (0.9, add(relaxed(E), open_)), (1, a)])
        if kind == 'ult_core':             # GORAN: iki eli arasında kara çekirdek sıkıştırır
            for_ = Pose().loc(0, -0.12, 0).r('spine', 15)
            for s, n in ((1, 'L'), (-1, 'R')):
                for_.r(f'upper_arm.{n}', 70, 0, ab(s, 10)).r(f'forearm.{n}', 90).r(f'thigh.{n}', 30, 0, s * 15).r(f'shin.{n}', -50)
            slam = add(for_, Pose().r('upper_arm.R', 40, 0, ab(-1, 0)).r('upper_arm.L', 40, 0, ab(1, 0)).r('forearm.R', 30).r('forearm.L', 30).r('spine', 15))
            return keys(p, [(0, a), (0.4, add(a, for_)), (0.6, add(a, slam)), (0.85, add(a, slam)), (1, a)])
        if kind == 'ult_dive':             # SORA: havada takla atıp aşağı savurur
            up = Pose().loc(0, 0.5, 0).r('hips', -200 * seg(p, 0.2, 0.55)).r('spine', 30)
            for s, n in ((1, 'L'), (-1, 'R')):
                up.r(f'upper_arm.{n}', 60, 0, ab(s, -10)).r(f'forearm.{n}', 100).r(f'thigh.{n}', 80).r(f'shin.{n}', -120)
            strike = Pose().loc(0, 0.35, 0).r('spine', 35)
            for s, n in ((1, 'L'), (-1, 'R')):
                strike.r(f'upper_arm.{n}', 120, 0, ab(s, 20)).r(f'forearm.{n}', 0)
            return keys(p, [(0, a), (0.45, up), (0.62, strike), (1, a)])
        if kind == 'ult_slash':            # REN: zamanı kesen yatay çekiş
            draw = Pose().loc(0, -0.15, 0).r('spine', 15, -40, 0).r('upper_arm.R', 60, -20, ab(-1, -30)).r('forearm.R', 110).r('upper_arm.L', 50, 0, ab(1, -20)).r('forearm.L', 80)
            draw.r('thigh.L', 50).r('shin.L', -70).r('thigh.R', -25).r('shin.R', -40)
            cut = add(draw, Pose().r('spine', 0, 90, 0).r('upper_arm.R', 20, 20, ab(-1, 120)).r('forearm.R', -110))
            return keys(p, [(0, a), (0.4, draw), (0.5, cut), (0.85, cut), (1, a)])
        if kind == 'ult_grid':             # MIKA: hologram ızgarayı iki eliyle açar
            tap = Pose().r('upper_arm.R', 60, 0, ab(-1, 10)).r('forearm.R', 80).r('upper_arm.L', 60, 0, ab(1, 10)).r('forearm.L', 80).r('head', 15)
            spread = Pose().r('upper_arm.R', 80, 0, ab(-1, 70)).r('forearm.R', 0).r('upper_arm.L', 80, 0, ab(1, 70)).r('forearm.L', 0).r('spine', -6).loc(0, 0.05, 0)
            return keys(p, [(0, a), (0.3, add(a, tap)), (0.55, add(a, spread)), (0.85, add(a, spread)), (1, a)])
        if kind == 'ult_palms':            # ZEN: bin avuç — hızlı dönüşümlü itişler
            base = add(a, Pose().loc(0, -0.12, 0).r('thigh.L', 30, 0, 15).r('shin.L', -50).r('thigh.R', 30, 0, -15).r('shin.R', -50))
            k = math.sin(p * TAU * 6)
            q = Pose().r('upper_arm.R', 60 + 30 * k, 0, ab(-1, -4)).r('forearm.R', 40 - 40 * k).r('hand.R', -50)
            q.r('upper_arm.L', 60 - 30 * k, 0, ab(1, -4)).r('forearm.L', 40 + 40 * k).r('hand.L', -50).r('spine', 0, 15 * k, 0)
            return keys(p, [(0, a), (0.2, base), (0.25, add(base, q)), (0.85, add(base, q)), (1, a)])
        if kind == 'ult_rampage':          # ONI: göğsünü döverek kükrer
            roar = Pose().r('spine', -20).r('chest', -12).r('head', -35).loc(0, 0.02, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                roar.r(f'upper_arm.{n}', 10, 0, ab(s, 75)).r(f'forearm.{n}', 70)
            beat = Pose().r('spine', 10)
            k = max(0, math.sin(p * TAU * 4))
            beat.r('upper_arm.R', 40, 0, ab(-1, 10)).r('forearm.R', 120 * k).r('upper_arm.L', 40, 0, ab(1, 10)).r('forearm.L', 120 * (1 - k))
            return keys(p, [(0, a), (0.3, add(a, beat)), (0.5, add(a, roar)), (0.9, add(a, roar)), (1, a)])
        if kind == 'ult_wave':             # NAMI: dalgayı yukarı kaldırıp öne serer
            low = Pose().loc(0, -0.2, 0).r('spine', 30)
            for s, n in ((1, 'L'), (-1, 'R')):
                low.r(f'upper_arm.{n}', 40, 0, ab(s, -30)).r(f'forearm.{n}', 20).r(f'hand.{n}', 40)
            high = Pose().loc(0, 0.05, 0).r('spine', -15)
            for s, n in ((1, 'L'), (-1, 'R')):
                high.r(f'upper_arm.{n}', 10, 0, ab(s, 120)).r(f'forearm.{n}', 0)
            push = Pose().r('spine', 20)
            for s, n in ((1, 'L'), (-1, 'R')):
                push.r(f'upper_arm.{n}', 95, 0, ab(s, 10)).r(f'forearm.{n}', 0).r(f'hand.{n}', -40)
            return keys(p, [(0, a), (0.25, add(a, low)), (0.5, add(a, high)), (0.65, add(a, push)), (0.9, add(a, push)), (1, a)])
        return a
    return f


# ───────────────────────────── Zafer / yenilgi / emote ─────────────────────────────
def victory(style, E):
    def f(p):
        ph = TAU * p
        r = relaxed(E)
        q = Pose()
        if style == 'fist_lightning':
            q.r('upper_arm.R', 0, 0, ab(-1, 125)).r('forearm.R', 10).r('upper_arm.L', 20, 0, ab(1, -10)).r('forearm.L', 110).r('head', -20).r('spine', -8)
            q.loc(0, 0.02 * abs(math.sin(ph * 2)), 0)
        elif style == 'flame_roar':
            q.r('spine', -15).r('head', -30)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 0, 0, ab(s, 70)).r(f'forearm.{n}', 100 + 10 * math.sin(ph * 2))
                q.r(f'thigh.{n}', 20, 0, s * 15).r(f'shin.{n}', -35)
            q.loc(0, -0.08, 0)
        elif style == 'curtsy_snow':
            k = bump(p, 0.15, 0.6)
            q.r('spine', 20 * k).r('head', 15 * k).loc(0, -0.08 * k, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 10, 0, ab(s, -10)).r(f'forearm.{n}', 20).r(f'hand.{n}', 20)
            q.r('thigh.R', -20 * k).r('shin.R', -40 * k).r('thigh.L', 10 * k)
            q.r('upper_arm.L', 0, 0, ab(1, 40 * (1 - k)))
        elif style == 'vanish_pose':
            q.r('upper_arm.L', 90, 0, ab(1, 10)).r('forearm.L', 100).r('hand.L', 0, 0, 0).r('upper_arm.R', -30, 0, ab(-1, -20)).r('head', 10, 20, 0)
            q.r('thigh.L', 20).r('shin.L', -30).loc(0, -0.04, 0)
        elif style == 'prayer_glow':
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 45, s * -20, ab(s, -15)).r(f'forearm.{n}', 110)
            q.r('head', 15).loc(0, 0.05 + 0.03 * math.sin(ph), 0).r('shin.L', -30).r('foot.L', -30).r('foot.R', -20)
        elif style == 'ground_pound':
            k = abs(math.sin(ph))
            q.r('spine', 30 * k).loc(0, -0.15 * k, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 60 + 40 * k, 0, ab(s, 20 - 40 * k)).r(f'forearm.{n}', 40).r(f'thigh.{n}', 40 * k, 0, s * 14).r(f'shin.{n}', -60 * k)
        elif style == 'wind_spin':
            q.r('hips', 0, 360 * p, 0)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 0, 0, ab(s, 50)).r(f'forearm.{n}', 0)
            q.r('thigh.L', 30).r('shin.L', -80).r('foot.R', -30).loc(0, 0.05, 0)
        elif style == 'sheath_bow':
            k = bump(p, 0.3, 0.8)
            q.r('spine', 35 * k).r('head', 10 * k).r('upper_arm.R', 40, -10, ab(-1, -20)).r('forearm.R', 90).r('upper_arm.L', 20, 0, ab(1, -26)).r('forearm.L', 70)
        elif style == 'peace_hologram':
            q.r('upper_arm.R', 80, 0, ab(-1, 50)).r('forearm.R', 90).r('hand.R', 0, 0, 0).r('head', 0, -10, 10).r('spine', 0, 10, 6)
            q.r('thigh.R', 15).r('shin.R', -50).r('foot.R', -20).loc(0, 0.02 * abs(math.sin(ph * 2)), 0)
        elif style == 'meditate_float':
            q.loc(0, 0.12 + 0.04 * math.sin(ph), 0).r('thigh.L', 80, 0, 30).r('shin.L', -140).r('thigh.R', 80, 0, -30).r('shin.R', -140)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 20, 0, ab(s, -15)).r(f'forearm.{n}', 80).r(f'hand.{n}', 0, s * 30, 0)
        elif style == 'horn_flex':
            q.r('spine', -10).r('head', -15)
            for s, n in ((1, 'L'), (-1, 'R')):
                q.r(f'upper_arm.{n}', 0, s * -20, ab(s, 55)).r(f'forearm.{n}', 120 + 8 * math.sin(ph * 2)).r(f'thigh.{n}', 10, 0, s * 15).r(f'shin.{n}', -25)
        elif style == 'wave_dance':
            for s, n in ((1, 'L'), (-1, 'R')):
                w = math.sin(ph * 2 + s)
                q.r(f'upper_arm.{n}', 10, 0, ab(s, 70 + 20 * w)).r(f'forearm.{n}', 30 + 20 * w).r(f'hand.{n}', 20 * w)
            q.r('hips', 0, 20 * math.sin(ph), 0).r('spine', 0, 0, 6 * math.sin(ph * 2)).loc(0.03 * math.sin(ph), 0, 0)
        return add(r, q)
    return f


def defeat(E):
    def f(p):
        q = relaxed(E)
        q.r('spine', 18).r('head', 30).r('chest', 6)
        for s, n in ((1, 'L'), (-1, 'R')):
            q.r(f'upper_arm.{n}', 0, 0, ab(s, -42)).r(f'forearm.{n}', 6)
        q.loc(0, -0.01 * math.sin(TAU * p), 0)
        return q
    return f


def emote(cid, E, victory_style, idle_style):
    """Karaktere özel kısa selam/hareket (lobi ve oyun içi emote)."""
    def f(p):
        ph = TAU * p
        r = relaxed(E)
        q = Pose()
        if cid in ('rai', 'mika', 'sora'):
            w = math.sin(ph * 3)
            q.r('upper_arm.R', 10, 0, ab(-1, 110)).r('forearm.R', 20 + 25 * w).r('head', 0, 0, 8)
        elif cid in ('kaen', 'oni', 'goran'):
            q.r('upper_arm.R', 40, 0, ab(-1, 30)).r('forearm.R', 130).r('upper_arm.L', 40, 0, ab(1, 30)).r('forearm.L', 130).r('spine', -8 + 6 * math.sin(ph * 2)).r('head', -10)
        elif cid in ('yuki', 'akari', 'nami'):
            k = bump(p, 0.2, 0.7)
            q.r('spine', 25 * k).r('head', 15 * k).r('upper_arm.R', 40, 0, ab(-1, -20)).r('forearm.R', 100).r('upper_arm.L', 40, 0, ab(1, -20)).r('forearm.L', 100)
        else:
            q.r('upper_arm.R', 60, 0, ab(-1, 0)).r('forearm.R', 100).r('hand.R', -40).r('upper_arm.L', 50, 0, ab(1, 0)).r('forearm.L', 100).r('spine', 20 * bump(p, 0.2, 0.7))
        return add(r, q)
    return f


def intro(cid, E, victory_style):
    v = victory(victory_style, E)

    def f(p):
        return keys(p, [(0, athletic(E, 1.0)), (0.35, v(0.25)), (0.8, v(0.5)), (1, athletic(E, 0.5))])
    return f


# ───────────────────────────── Set oluşturma ─────────────────────────────
def animation_set(spec):
    a = spec['anim']
    E = a['energy']
    cid = spec['id']
    th = a['throw']
    ct = a['catch']
    rs = a['run']
    casts = CAST_STYLE.get(cid, ['project', 'target', 'buff_fist', 'ult_charge_sky'])
    speed_k = 0.85 + 0.3 * E
    S = {
        # ad: (fonksiyon, süre sn, döngü, olaylar)
        'idle': (idle(a['idle'], E), 2.4 / (0.8 + 0.4 * E), True, {}),
        'run': (run_cycle(rs, E, 1.0), 0.62 / speed_k, True, {'footL': 0.0, 'footR': 0.5}),
        'sprint': (run_cycle(rs, E, 1.25), 0.5 / speed_k, True, {'footL': 0.0, 'footR': 0.5}),
        'run_back': (run_cycle(rs, E, 0.8, 'back'), 0.66, True, {}),
        'strafe_left': (run_cycle(rs, E, 0.9, 'left'), 0.6, True, {}),
        'strafe_right': (run_cycle(rs, E, 0.9, 'right'), 0.6, True, {}),
        'jump': (jump(E), 0.4, False, {}),
        'fall': (fall(E), 0.8, True, {}),
        'land': (land(E), 0.32, False, {}),
        'double_jump': (double_jump(E), 0.5, False, {}),
        'wall_jump': (wall_jump(E), 0.45, False, {}),
        'dash': (dash(E, rs), 0.32, False, {}),
        'roll': (roll(E), 0.5, False, {}),
        'slide': (slide(E), 0.7, True, {}),
        'charge': (charge(th, E), 0.8, True, {}),
        'throw': (throw(th, E), 0.55, False, {'release': 0.18}),
        'throw_air': (throw_air(th, E), 0.5, False, {'release': 0.22}),
        'pass': (pass_(E), 0.4, False, {'release': 0.3}),
        'feint': (feint(th, E), 0.5, False, {}),
        'catch_stance': (catch_stance(ct, E), 0.6, True, {}),
        'catch': (catch(ct, E), 0.5, False, {'contact': 0.15}),
        'perfect_catch': (perfect_catch(ct, E), 0.7, False, {'contact': 0.15}),
        'hit': (hit(E), 0.42, False, {}),
        'knockdown': (knockdown(E), 0.9, False, {}),
        'getup': (getup(E), 0.8, False, {}),
        'eliminated': (eliminated(E, a['idle']), 1.2, False, {}),
        'stunned': (stunned(E), 1.0, True, {}),
        'pickup': (pickup(E), 0.35, False, {}),
        'steal': (steal(E), 0.42, False, {}),
        'ability1': (cast_anim(casts[0], E), 0.6, False, {'cast': 0.42}),
        'ability2': (cast_anim(casts[1], E), 0.6, False, {'cast': 0.42}),
        'ability3': (cast_anim(casts[2], E), 0.6, False, {'cast': 0.42}),
        'ultimate': (cast_anim(casts[3], E), 1.4, False, {'cast': 0.55}),
        'victory': (victory(a['victory'], E), 2.4, True, {}),
        'defeat': (defeat(E), 2.4, True, {}),
        'emote': (emote(cid, E, a['victory'], a['idle']), 1.8, False, {}),
        'intro': (intro(cid, E, a['victory']), 1.6, False, {}),
    }
    return S, a['handed'] == 'L'


ANIM_BONES = ['hips', 'spine', 'chest', 'neck', 'head',
              'shoulder.L', 'upper_arm.L', 'forearm.L', 'hand.L', 'shoulder.R', 'upper_arm.R', 'forearm.R', 'hand.R',
              'thigh.L', 'shin.L', 'foot.L', 'toe.L', 'thigh.R', 'shin.R', 'foot.R', 'toe.R']


def to_quat(rot):
    if isinstance(rot, Quaternion):
        return rot.copy()
    return Euler((math.radians(rot[0]), math.radians(rot[1]), math.radians(rot[2])), 'XYZ').to_quaternion()


def resolve_aims(pose):
    """aim.* girdilerini upper_arm/forearm kuaterniyonlarına çevirir (Euler değerlerinin yerine geçer)."""
    out = Pose()
    for k, v in pose.items():
        if not k.startswith('aim.'):
            out[k] = v
    for side in ('L', 'R'):
        a = pose.get(f'aim.{side}')
        if a is not None:
            qu, qf = aim_to_quats(a, side)
            out[f'upper_arm.{side}'] = qu
            out[f'forearm.{side}'] = qf
    return out


def bake_action(arm, name, fn, dur, loop, mirror_it):
    frames = max(2, int(round(dur * FPS)))
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    samples = []
    for i in range(frames + 1):
        p = i / frames
        if loop and i == frames:
            p = 0.0  # döngü: son kare = ilk kare
        pose = fn(p)
        if mirror_it:
            pose = mirror(pose)
        samples.append(resolve_aims(pose))
    for bn in ANIM_BONES:
        path = f'pose.bones["{bn}"].rotation_quaternion'
        qs = []
        prev = None
        for pose in samples:
            qv = to_quat(pose.get(bn, (0.0, 0.0, 0.0)))
            if prev is not None and prev.dot(qv) < 0:
                qv = -qv
            qs.append(qv)
            prev = qv
        for c in range(4):
            fc = act.fcurves.new(path, index=c, action_group=bn)
            fc.keyframe_points.add(len(qs))
            co = []
            for i, qv in enumerate(qs):
                co += [i + 1, qv[c]]
            fc.keyframe_points.foreach_set('co', co)
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'
    # kalça ofseti (kemik yerel uzayı: x sol, y yukarı, z ileri)
    for c in range(3):
        fc = act.fcurves.new('pose.bones["hips"].location', index=c, action_group='hips')
        fc.keyframe_points.add(len(samples))
        co = []
        for i, pose in enumerate(samples):
            co += [i + 1, pose.get('loc', (0.0, 0.0, 0.0))[c]]
        fc.keyframe_points.foreach_set('co', co)
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    tr = arm.animation_data.nla_tracks.new()
    tr.name = name
    strip = tr.strips.new(name, 1, act)
    strip.extrapolation = 'NOTHING'
    tr.mute = True
    return frames


def blink_action(arm):
    act = bpy.data.actions.new('blink')
    act.use_fake_user = True
    vals = [1.0, 0.5, 0.08, 0.5, 1.0, 1.0]
    for bn in ('eye.L', 'eye.R'):
        for c in range(3):
            fc = act.fcurves.new(f'pose.bones["{bn}"].scale', index=c, action_group=bn)
            fc.keyframe_points.add(len(vals))
            co = []
            for i, v in enumerate(vals):
                co += [i + 1, (v if c == 2 else 1.0)]
            fc.keyframe_points.foreach_set('co', co)
    tr = arm.animation_data.nla_tracks.new()
    tr.name = 'blink'
    tr.strips.new('blink', 1, act)
    tr.mute = True


def build_all(arm, spec, skel):
    set_rest(arm)
    if arm.animation_data is None:
        arm.animation_data_create()
    S, mirror_it = animation_set(spec)
    info = {}
    for name, (fn, dur, loop, ev) in S.items():
        frames = bake_action(arm, name, fn, dur, loop, mirror_it)
        info[name] = {'duration': round(frames / FPS, 4), 'loop': loop, 'events': ev}
    blink_action(arm)
    info['blink'] = {'duration': round(5 / FPS, 4), 'loop': False, 'events': {}, 'additive': True}
    arm.animation_data.action = None
    return info


def preview_pose(spec, name, p, arm=None):
    if arm is not None and not REST:
        set_rest(arm)
    S, mirror_it = animation_set(spec)
    pose = S[name][0](p)
    return resolve_aims(mirror(pose) if mirror_it else pose)
