"""
Geliştirme aracı: seçili animasyonlardan pozları Cycles (CPU) ile küçük kareler olarak çizip
tek bir temas sayfasında birleştirir. Kullanım:
  blender -b -noaudio -P preview_poses.py -- rai idle:0 run:0.25 throw:0.18 ...
"""
import bpy, sys, os, math
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import json
from mathutils import Vector, Euler
import generate_characters as G
import yt_anim

args = sys.argv[sys.argv.index('--') + 1:]
cid = args[0]
shots = [(a.split(':')[0], float(a.split(':')[1])) for a in args[1:]]
spec = [s for s in json.load(open(os.path.join(HERE, 'specs.json'))) if s['id'] == cid][0]
info = G.build_character(spec, {'only': None, 'preview': False, 'noanim': True, 'noexport': True})
arm, obj = info['arm'], info['obj']
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.samples = 10; sc.cycles.use_denoising = False
sc.render.resolution_x = 220; sc.render.resolution_y = 300
world = bpy.data.worlds.new('w'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.1, 0.11, 0.16, 1)
sc.world = world
light = bpy.data.objects.new('key', bpy.data.lights.new('key', 'SUN')); light.data.energy = 3.5
light.rotation_euler = Euler((math.radians(50), 0, math.radians(-30))); sc.collection.objects.link(light)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
a = math.radians(float(os.environ.get("CAM_ANG", "30")))
cam.location = Vector((math.sin(a) * 4.6, -math.cos(a) * 4.6, 1.0)); cam.rotation_euler = Euler((math.radians(88), 0, a)); cam.data.lens = 50
out = []
tmp = os.path.join(G.ROOT, 'renders', 'tmp'); os.makedirs(tmp, exist_ok=True)
for i, (name, p) in enumerate(shots):
    pose = yt_anim.preview_pose(spec, name, p, arm)
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)
    for bn, v in pose.items():
        if bn == 'loc':
            arm.pose.bones['hips'].location = v
        elif bn in arm.pose.bones:
            arm.pose.bones[bn].rotation_quaternion = yt_anim.to_quat(v)
    bpy.context.view_layer.update()
    f = os.path.join(tmp, f'pose_{i}.png'); sc.render.filepath = f
    bpy.ops.render.render(write_still=True); out.append((f, f'{name}@{p}'))
from PIL import Image, ImageDraw
cols = min(6, len(out)); rows = (len(out) + cols - 1) // cols
sheet = Image.new('RGB', (220 * cols, 300 * rows), (20, 20, 30))
d = ImageDraw.Draw(sheet)
for i, (f, label) in enumerate(out):
    im = Image.open(f); x, y = (i % cols) * 220, (i // cols) * 300
    sheet.paste(im, (x, y)); d.text((x + 4, y + 4), label, fill=(255, 255, 255))
dst = os.path.join(G.ROOT, 'renders', 'tmp', f'{cid}_poses.png'); sheet.save(dst); print('SHEET', dst)
