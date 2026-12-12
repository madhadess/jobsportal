"""Geliştirme aracı: 12 karakteri idle pozunda önden/3-4 çizip tek sayfada birleştirir (renders/tmp/lineup.png)."""
import bpy, sys, os, math, json
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from mathutils import Vector, Euler
import generate_characters as G, yt_anim
specs = json.load(open(os.path.join(HERE, 'specs.json')))
anim = os.environ.get('POSE', 'idle:0.0').split(':')
out = []
for spec in specs:
    info = G.build_character(spec, {'only': None, 'preview': False, 'noanim': True, 'noexport': True})
    arm = info['arm']; yt_anim.REST.clear()
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 12; sc.cycles.use_denoising = False
    sc.render.resolution_x = 240; sc.render.resolution_y = 380
    w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.1, 0.11, 0.16, 1); sc.world = w
    l = bpy.data.objects.new('k', bpy.data.lights.new('k', 'SUN')); l.data.energy = 3.5; l.rotation_euler = Euler((math.radians(50), 0, math.radians(-30))); sc.collection.objects.link(l)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam
    a = math.radians(float(os.environ.get('CAM_ANG', '20')))
    cam.location = Vector((math.sin(a) * 4.4, -math.cos(a) * 4.4, 1.0)); cam.rotation_euler = Euler((math.radians(88), 0, a)); cam.data.lens = 50
    pose = yt_anim.preview_pose(spec, anim[0], float(anim[1]), arm)
    for bn, v in pose.items():
        if bn == 'loc': arm.pose.bones['hips'].location = v
        elif bn in arm.pose.bones: arm.pose.bones[bn].rotation_quaternion = yt_anim.to_quat(v)
    bpy.context.view_layer.update()
    f = os.path.join(G.ROOT, 'renders', 'tmp', f'line_{spec["id"]}.png'); sc.render.filepath = f
    bpy.ops.render.render(write_still=True); out.append((f, spec['name']))
from PIL import Image, ImageDraw
sheet = Image.new('RGB', (240 * 6, 380 * 2), (20, 20, 30)); d = ImageDraw.Draw(sheet)
for i, (f, n) in enumerate(out):
    x, y = (i % 6) * 240, (i // 6) * 380
    sheet.paste(Image.open(f), (x, y)); d.text((x + 6, y + 6), n, fill=(255, 255, 255))
dst = os.path.join(G.ROOT, 'renders', 'tmp', 'lineup.png'); sheet.save(dst); print('SHEET', dst)
