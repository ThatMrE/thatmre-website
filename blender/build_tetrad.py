"""Build the Tetrad (the four-faced MR. E mask) in Blender and render it.

The head is a procedural mesh. The linework of each face comes from
blender/faces.json (made by extract_faces.py from blender/faces/*.svg) and is
wrapped onto one side of the head as glowing tubes.

Open the result:      blender blender/tetrad.blend
Rebuild the .blend:   blender -b -P blender/build_tetrad.py
Rebuild and render:   blender -b -P blender/build_tetrad.py -- --render OUT_DIR
                      (add --frames 36 --samples 96 --size 480x600 to change the defaults)

It also runs without the Blender app, with the bpy module from PyPI:
    python blender/build_tetrad.py --render OUT_DIR

Frame 0 shows Ego. The head turns a full circle over the frames in the order
Ego, Agape, Justice, Discernment, which is the order the site steps through.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy  # first: the PyPI bpy module only provides bmesh and mathutils after this
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent

# Outward direction of each face. The camera sits on -Y, so Ego faces it.
FACE_DIRS = {
    'ego': Vector((0, -1, 0)),
    'agape': Vector((1, 0, 0)),
    'justice': Vector((0, 1, 0)),
    'discern': Vector((-1, 0, 0)),
}
UNIT = 0.01          # one SVG unit in Blender units
Z_BOTTOM, Z_TOP = -1.30, 1.22
SQUARENESS = 3.0     # superellipse exponent of the cross-section; 2 is round
LINE_GAIN = 1.7      # tube thickness relative to the SVG stroke width
LIFT = 0.006         # how far the linework floats above the surface


def srgb_to_linear(hex_colour):
    out = []
    for i in (1, 3, 5):
        c = int(hex_colour[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


def profile(u):
    """Half-width of the head at height fraction u (0 is the chin, 1 the crown)."""
    return math.sin(math.pi * u ** 1.4) ** 0.55


def bump(amount, value, centre, width):
    return amount * math.exp(-((value - centre) / width) ** 2)


def relief(lateral, z):
    """Brow, nose and eye sockets of one face. lateral is the sideways distance from its centre line."""
    out = 0.0
    if -0.22 < z < 0.42:  # nose ridge, growing towards the tip
        t = (0.42 - z) / 0.64
        out += bump(0.03 + 0.09 * t, lateral, 0.0, 0.085) * min(1.0, (z + 0.22) / 0.07)
    out += bump(-0.055, lateral, 0.27, 0.15) * bump(1, z, 0.46, 0.13)   # eye sockets
    out += bump(-0.055, lateral, -0.27, 0.15) * bump(1, z, 0.46, 0.13)
    out += bump(0.03, abs(lateral), 0.27, 0.22) * bump(1, z, 0.66, 0.07)  # brow
    out += bump(-0.03, lateral, 0.0, 0.2) * bump(1, z, -0.5, 0.07)        # mouth
    return out


def radius(theta, z):
    u = (z - Z_BOTTOM) / (Z_TOP - Z_BOTTOM)
    r = profile(u)
    c, s = abs(math.cos(theta)), abs(math.sin(theta))
    rho = r / (c ** SQUARENESS + s ** SQUARENESS) ** (1 / SQUARENESS)
    for d in FACE_DIRS.values():
        delta = math.atan2(math.sin(theta - math.atan2(d.y, d.x)), math.cos(theta - math.atan2(d.y, d.x)))
        if abs(delta) < 1.0:
            rho += relief(delta * r, z) * min(1.0, r / 0.5)
    return rho


def build_head(rings=120, segments=160):
    bm = bmesh.new()
    rows = []
    for i in range(rings + 1):
        u = 0.006 + 0.988 * i / rings
        z = Z_BOTTOM + u * (Z_TOP - Z_BOTTOM)
        row = []
        for j in range(segments):
            theta = 2 * math.pi * j / segments
            rho = radius(theta, z)
            row.append(bm.verts.new((rho * math.cos(theta), rho * math.sin(theta), z)))
        rows.append(row)
    for a, b in zip(rows, rows[1:]):
        for j in range(segments):
            k = (j + 1) % segments
            bm.faces.new((a[j], a[k], b[k], b[j]))
    bottom = bm.verts.new((0, 0, Z_BOTTOM))
    top = bm.verts.new((0, 0, Z_TOP))
    for j in range(segments):
        k = (j + 1) % segments
        bm.faces.new((bottom, rows[0][k], rows[0][j]))
        bm.faces.new((top, rows[-1][j], rows[-1][k]))
    bm.normal_update()
    mesh = bpy.data.meshes.new('TetradHead')
    bm.to_mesh(mesh)
    for poly in mesh.polygons:
        poly.use_smooth = True
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    return mesh, tree


def head_material():
    mat = bpy.data.materials.new('Mask resin')
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0.05, 0.05, 0.06, 1)
    bsdf.inputs['Metallic'].default_value = 0.55
    bsdf.inputs['Roughness'].default_value = 0.42
    noise = nodes.new('ShaderNodeTexNoise')   # mycelium grain
    noise.inputs['Scale'].default_value = 9.0
    noise.inputs['Detail'].default_value = 8.0
    noise.inputs['Roughness'].default_value = 0.65
    bump_node = nodes.new('ShaderNodeBump')
    bump_node.inputs['Strength'].default_value = 0.22
    bump_node.inputs['Distance'].default_value = 0.05
    links.new(noise.outputs['Fac'], bump_node.inputs['Height'])
    links.new(bump_node.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def glow_material(colour, opacity):
    name = f'Glow {colour} {opacity:.2f}'
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.remove(nodes['Principled BSDF'])
    emit = nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (*srgb_to_linear(colour), 1)
    emit.inputs['Strength'].default_value = 1.9 * (0.3 + 0.7 * opacity)
    links.new(emit.outputs['Emission'], nodes['Material Output'].inputs['Surface'])
    return mat


def wrap(points, direction, tree, lift):
    """Project face-space points onto the head. Returns runs of consecutive hits."""
    right = Vector((-direction.y, direction.x, 0))
    runs, run = [], []
    for x, y in points:
        origin = right * (x * UNIT) + Vector((0, 0, y * UNIT)) + direction * 4
        hit, normal, _, _ = tree.ray_cast(origin, -direction)
        if hit is None:
            if len(run) >= 2:
                runs.append(run)
            run = []
        else:
            run.append(hit + normal * lift)
    if len(run) >= 2:
        runs.append(run)
    return runs


def build_face(name, strokes, tree, parent, collection):
    direction = FACE_DIRS[name]
    curve = bpy.data.curves.new(f'{name} lines', 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = 1.0
    curve.bevel_resolution = 3
    curve.use_fill_caps = True
    slots = {}

    def slot(mat, data):
        if mat.name not in slots:
            data.materials.append(mat)
            slots[mat.name] = len(data.materials) - 1
        return slots[mat.name]

    patches = bmesh.new()
    patch_mats, patch_slots = [], {}
    for stroke in strokes:
        mat = glow_material(stroke['colour'], stroke['opacity'])
        if stroke.get('fill'):
            runs = wrap(stroke['points'], direction, tree, LIFT * 1.5)
            if len(runs) == 1 and len(runs[0]) == len(stroke['points']):
                if mat.name not in patch_slots:
                    patch_slots[mat.name] = len(patch_mats)
                    patch_mats.append(mat)
                face = patches.faces.new([patches.verts.new(p) for p in runs[0]])
                face.material_index = patch_slots[mat.name]
            continue
        runs = wrap(stroke['points'], direction, tree, LIFT)
        whole = len(runs) == 1 and len(runs[0]) == len(stroke['points'])
        for run in runs:
            spline = curve.splines.new('POLY')
            spline.points.add(len(run) - 1)
            for point, co in zip(spline.points, run):
                point.co = (*co, 1)
                point.radius = stroke['width'] * UNIT * LINE_GAIN / 2
            spline.use_cyclic_u = stroke['closed'] and whole
            spline.material_index = slot(mat, curve)

    lines = bpy.data.objects.new(f'{name} lines', curve)
    lines.parent = parent
    collection.objects.link(lines)
    if patches.faces:
        mesh = bpy.data.meshes.new(f'{name} fills')
        patches.to_mesh(mesh)
        for mat in patch_mats:
            mesh.materials.append(mat)
        fills = bpy.data.objects.new(f'{name} fills', mesh)
        fills.parent = parent
        collection.objects.link(fills)
    patches.free()


def add_light(name, location, energy, size, colour, collection):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = energy
    data.size = size
    data.color = colour
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    obj.rotation_euler = (Vector((0, 0, 0.1)) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    collection.objects.link(obj)


def build_scene(frames, samples, size):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    collection = scene.collection

    mesh, tree = build_head()
    mesh.materials.append(head_material())
    head = bpy.data.objects.new('Tetrad', mesh)
    collection.objects.link(head)
    faces = json.loads((HERE / 'faces.json').read_text())
    for name in FACE_DIRS:
        build_face(name, faces[name], tree, head, collection)

    # One full turn. The last frame is one step short of the first, so the loop is seamless.
    head.rotation_euler = (0, 0, 0)
    head.keyframe_insert('rotation_euler', frame=0)
    head.rotation_euler = (0, 0, -2 * math.pi)
    head.keyframe_insert('rotation_euler', frame=frames)
    for fcurve in head.animation_data.action.layers[0].strips[0].channelbag(
            head.animation_data.action_slot).fcurves:
        for key in fcurve.keyframe_points:
            key.interpolation = 'LINEAR'
    scene.frame_start, scene.frame_end = 0, frames - 1

    camera_data = bpy.data.cameras.new('Camera')
    camera_data.lens = 85
    camera = bpy.data.objects.new('Camera', camera_data)
    camera.location = (0, -6.7, -0.04)
    camera.rotation_euler = (math.pi / 2, 0, 0)
    collection.objects.link(camera)
    scene.camera = camera

    add_light('Key', (-3.2, -5.5, 2.6), 380, 4.0, (1.0, 0.95, 0.88), collection)
    add_light('Rim left', (-4.5, 3.5, 1.5), 800, 3.0, (0.75, 0.85, 1.0), collection)
    add_light('Rim right', (4.5, 3.0, 2.0), 800, 3.0, (0.75, 0.85, 1.0), collection)
    add_light('Under', (0.5, -3.5, -3.5), 60, 3.0, (0.8, 0.9, 1.0), collection)

    world = bpy.data.worlds.new('World')
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.004, 0.004, 0.005, 1)
    scene.world = world

    render = scene.render
    render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    render.film_transparent = True
    render.resolution_x, render.resolution_y = size
    render.resolution_percentage = 100
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'Standard'
    return scene


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser()
    parser.add_argument('--render', metavar='OUT_DIR', help='render every frame as OUT_DIR/tetrad_NN.png')
    parser.add_argument('--only', type=int, nargs='*', help='render just these frame numbers')
    parser.add_argument('--frames', type=int, default=36)
    parser.add_argument('--samples', type=int, default=96)
    parser.add_argument('--size', default='480x600')
    parser.add_argument('--no-save', action='store_true', help='do not write tetrad.blend')
    args = parser.parse_args(argv)

    scene = build_scene(args.frames, args.samples, tuple(int(v) for v in args.size.split('x')))
    if not args.no_save:
        bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'tetrad.blend'), compress=True)
    if args.render:
        out = Path(args.render)
        out.mkdir(parents=True, exist_ok=True)
        for frame in (args.only if args.only else range(args.frames)):
            scene.frame_set(frame)
            scene.render.filepath = str(out / f'tetrad_{frame:02d}.png')
            bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
