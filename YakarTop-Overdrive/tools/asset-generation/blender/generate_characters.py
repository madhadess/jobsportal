"""
YAKAR TOP: OVERDRIVE — karakter üreticisi.

Kullanım:
  blender -b -noaudio -P tools/asset-generation/blender/generate_characters.py -- [--only rai,kaen] [--preview]

Her karakter için:
  1. specs.json'daki model/palet verisinden iskelet (29 kemik) kurulur,
  2. gövde, kafa, yüz, saç, kıyafet, ayakkabı ve aksesuar parçaları koddan üretilir,
  3. parçalar tek mesh'te birleştirilir, köşe ağırlıkları kemik zincirlerinden hesaplanır,
  4. stile özgü animasyon seti (yt_anim) üretilir,
  5. assets/characters/<id>.glb olarak dışa aktarılır; assets/characters/manifest.json güncellenir.
"""
import bpy
import sys
import os
import json
import math
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from mathutils import Vector, Matrix, Euler, Quaternion  # noqa: E402
import yt_mesh  # noqa: E402
from yt_mesh import hex_rgb  # noqa: E402
from yt_rig import Skeleton, BONE_ORDER, part_weights  # noqa: E402
from yt_body import (Head, build_face, build_torso, build_arm, build_leg, build_hand, build_neck)  # noqa: E402
from yt_hair import HairBuilder  # noqa: E402
from yt_outfit import Outfit  # noqa: E402
import yt_anim  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT_DIR = os.path.join(ROOT, 'assets', 'characters')


def argv_opts():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {'only': None, 'preview': False, 'noanim': False}
    for i, x in enumerate(a):
        if x == '--only':
            o['only'] = a[i + 1].split(',')
        if x == '--preview':
            o['preview'] = True
        if x == '--noanim':
            o['noanim'] = True
    return o


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for c in (bpy.data.meshes, bpy.data.materials, bpy.data.armatures, bpy.data.actions, bpy.data.objects):
        for x in list(c):
            c.remove(x)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def material_table(pal):
    """Malzeme adı → (renk, emisyon gücü, ek bilgiler). İstemci adlara göre toon parametrelerini seçer."""
    P = {k: hex_rgb(v) for k, v in pal.items() if isinstance(v, str) and v.startswith('#')}
    dark = P['outline']
    t = {
        'skin': (P['skin'], 0.0),
        'hair': (P['hair'], 0.0),
        'hair_tip': (P['hairShade'], 0.0),
        'eye_white': ((0.95, 0.95, 0.97), 0.0),
        'iris': (P['eye'], 0.6),
        'iris2': (P['eye2'], 0.9),
        'pupil': (mix(dark, P['eye'], 0.15), 0.0),
        'highlight': ((1.0, 1.0, 1.0), 1.5),
        'lash': (mix(dark, P['hairShade'], 0.25), 0.0),
        'brow': (mix(P['hairShade'], dark, 0.35), 0.0),
        'mouth': ((0.36, 0.08, 0.1), 0.0),
        'teeth': ((0.97, 0.96, 0.95), 0.0),
        'blush': (mix(P['skin'], (0.95, 0.35, 0.4), 0.45), 0.0),
        'mark': (mix(P['accent'], P['skin'], 0.2), 0.3),
        'primary': (P['primary'], 0.0),
        'secondary': (P['secondary'], 0.0),
        'accent': (P['accent'], 0.0),
        'emissive': (P['emissive'], 3.0),
        'metal': (mix(P['secondary'], (0.75, 0.77, 0.8), 0.5), 0.0),
        'sole': (mix((0.95, 0.95, 0.95), P['secondary'], 0.15), 0.0),
        'inner': (mix(P['secondary'], (0.95, 0.95, 0.95), 0.35), 0.0),
        'leg': (mix(P['primary'], dark, 0.35), 0.0),
        'belt': (mix(P['primary'], dark, 0.5), 0.0),
        'wrap': (mix((0.92, 0.9, 0.85), P['secondary'], 0.15), 0.0),
        'horn': (mix((0.95, 0.92, 0.85), P['accent'], 0.25), 0.0),
        'visor': (P['emissive'], 1.5),
        'cape': (P['secondary'], 0.0),
        'mask': (mix(P['primary'], dark, 0.3), 0.0),
        'blade': (P['emissive'], 2.0),
    }
    # Pantolon: ikincil renk çok parlak/doygunsa (ör. sarı) ana renge yakın koyu ton kullan
    sec = P['secondary']
    lum = 0.2126 * sec[0] + 0.7152 * sec[1] + 0.0722 * sec[2]
    t['pants'] = (mix(P['primary'], (0.32, 0.33, 0.36), 0.45), 0.0) if lum > 0.35 else (sec, 0.0)
    return t


def make_material(name, color, emission):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.8
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = 0.2
    if emission > 0:
        bsdf.inputs['Emission Color'].default_value = (*color, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission
    return m


def build_armature(skel, name):
    arm_data = bpy.data.armatures.new(name + '_rig')
    arm = bpy.data.objects.new(name + '_rig', arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones
    for bn, parent in BONE_ORDER:
        b = eb.new(bn)
        b.head = skel.J[bn]
        b.tail = skel.tail_of(bn)
        if (b.tail - b.head).length < 1e-4:
            b.tail = b.head + Vector((0, 0, 0.02))
        if bn.startswith('eye') or bn in ('foot.L', 'foot.R', 'toe.L', 'toe.R', 'root', 'jaw'):
            b.align_roll(Vector((0, 0, 1)))
        else:
            b.align_roll(Vector((0, -1, 0)))
        if parent:
            b.parent = eb[parent]
            b.use_connect = False
        b.use_deform = bn not in ('root',)
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    return arm


def merge_parts(parts, skel, mats, name):
    """Parçaları tek mesh'e birleştir, malzeme yuvaları + köşe grupları (en fazla 4 kemik)."""
    verts, faces, fmat = [], [], []
    weights = []
    slot = {}
    mat_names = []
    for p in parts:
        if not p.faces:
            continue
        off = len(verts)
        verts.extend(p.verts)
        w = part_weights(p, skel)
        weights.extend(w)
        for fi, f in enumerate(p.faces):
            faces.append(tuple(i + off for i in f))
            mn = p.face_mats.get(fi, p.mat)
            if mn not in slot:
                slot[mn] = len(mat_names)
                mat_names.append(mn)
            fmat.append(slot[mn])
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update(calc_edges=True)
    for mn in mat_names:
        col, em = mats[mn]
        me.materials.append(make_material(mn, col, em))
    me.polygons.foreach_set('material_index', fmat)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.validate(clean_customdata=False)
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    groups = {}
    for bn, _ in BONE_ORDER:
        groups[bn] = obj.vertex_groups.new(name=bn)
    for vi, w in enumerate(weights):
        items = sorted(((k, v) for k, v in w.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
        s = sum(v for _, v in items) or 1.0
        for k, v in items:
            groups[k].add([vi], v / s, 'REPLACE')
    return obj, len(verts), len(faces)


def build_character(spec, opts):
    t0 = time.time()
    reset_scene()
    cid = spec['id']
    skel = Skeleton(spec)
    pal = spec['palette']
    mats = material_table(pal)
    parts = []
    head = Head(skel)
    parts += list(head.build('skin'))
    parts += build_face(head, spec, pal)
    hair = HairBuilder(skel, head, spec, seed=sum(ord(c) for c in cid))
    hair_parts = hair.build()
    parts += hair_parts
    out = Outfit(skel, head, spec)
    out.top()
    out.bottom()
    out.shoes()
    out.accessories(hair_parts)
    if spec['model']['hair']['style'] == 'cropped_band':
        out.headband()
    bm = out.body_mats
    # çıplak gövde parçaları (kıyafet altında kalan bölgeler uygun malzemeyle)
    parts.append(build_neck(skel, 'skin'))
    parts.append(build_torso(skel, bm['torso']))
    for s in ('L', 'R'):
        parts.append(build_arm(skel, s, bm['arms']))
        parts.append(build_hand(skel, s, 'skin'))
        lg = build_leg(skel, s, bm['legs'])
        if bm.get('upper_legs'):
            from yt_outfit import tag_faces
            tag_faces(lg, lambda c: c.z > skel.z_knee + skel.H * 0.1, bm['upper_legs'])
        parts.append(lg)
    parts += out.parts
    arm = build_armature(skel, cid)
    obj, nv, nf = merge_parts(parts, skel, mats, cid)
    obj.parent = arm
    mod = obj.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm
    info = {'id': cid, 'verts': nv, 'faces': nf, 'height': skel.H, 'anims': {}}
    if not opts['noanim']:
        info['anims'] = yt_anim.build_all(arm, spec, skel)
    if opts.get('noexport'):
        info['arm'], info['obj'] = arm, obj
        return info
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f'{cid}.glb')
    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = arm
    kw = dict(filepath=path, export_format='GLB', use_selection=False, export_animations=not opts['noanim'], export_skins=True,
              export_morph=False, export_apply=False, export_yup=True, export_texcoords=False, export_normals=True,
              export_materials='EXPORT', export_colors=False, export_force_sampling=True, export_frame_step=1,
              export_optimize_animation_size=True, export_def_bones=False, export_rest_position_armature=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_animation_mode='ACTIONS', export_anim_single_armature=True, export_reset_pose_bones=True)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    info['bytes'] = os.path.getsize(path)
    info['seconds'] = round(time.time() - t0, 1)
    if opts['preview']:
        info['preview'] = render_preview(arm, obj, cid)
    print(f"[karakter] {cid}: {nv} köşe, {nf} yüz, {len(info['anims'])} animasyon, {info['bytes'] // 1024} KB, {info['seconds']} sn")
    return info


def render_preview(arm, obj, cid):
    """Cycles (CPU) ile hızlı ön izleme: ön ve 3/4 görünüş (yalnızca geliştirme kontrolü)."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 24
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    sc.view_layers[0].cycles.use_denoising = False if hasattr(sc.view_layers[0], 'cycles') else None
    sc.render.resolution_x = 360
    sc.render.resolution_y = 520
    sc.render.film_transparent = False
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.08, 0.09, 0.14, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
    sc.world = world
    light = bpy.data.objects.new('key', bpy.data.lights.new('key', 'SUN'))
    light.data.energy = 3.5
    light.rotation_euler = Euler((math.radians(50), 0, math.radians(-30)))
    sc.collection.objects.link(light)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    H = arm.dimensions.z if arm.dimensions.z > 0.5 else 1.75
    outs = []
    for k, ang in enumerate((0, 35)):
        a = math.radians(ang)
        d = 4.2
        cam.location = Vector((math.sin(a) * -d * -1, -math.cos(a) * d, 1.0))
        cam.rotation_euler = Euler((math.radians(88), 0, a))
        cam.data.lens = 50
        p = os.path.join(ROOT, 'renders', 'characters', f'{cid}_preview_{k}.png')
        os.makedirs(os.path.dirname(p), exist_ok=True)
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        outs.append(p)
    # yüz yakın çekim
    hz = max(v.co.z for v in obj.data.vertices) - 0.14
    cam.location = Vector((0.25, -0.75, hz))
    cam.rotation_euler = Euler((math.radians(90), 0, math.radians(18)))
    cam.data.lens = 70
    sc.render.resolution_x = 400
    sc.render.resolution_y = 400
    p = os.path.join(ROOT, 'renders', 'characters', f'{cid}_preview_face.png')
    sc.render.filepath = p
    bpy.ops.render.render(write_still=True)
    outs.append(p)
    return outs


def main():
    opts = argv_opts()
    specs = json.load(open(os.path.join(HERE, 'specs.json')))
    manifest_path = os.path.join(OUT_DIR, 'manifest.json')
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {'characters': {}}
    for spec in specs:
        if opts['only'] and spec['id'] not in opts['only']:
            continue
        info = build_character(spec, opts)
        manifest['characters'][spec['id']] = info
    manifest['generator'] = 'tools/asset-generation/blender/generate_characters.py'
    manifest['blender'] = bpy.app.version_string
    with open(manifest_path, 'w') as f:
        json.dump(manifest, f, indent=1)


if __name__ == '__main__':
    main()
