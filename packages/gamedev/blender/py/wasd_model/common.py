"""State and mesh helpers that the shapes, edits, materials, parts, and the finishing step share: the model's
options, the identity of each shape's faces, and moving a mesh's points between object and world space."""

import math
import os
import shutil
import tempfile
import zlib

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix

from .plan import parse_color, takes_normals

DEFAULTS = dict(density=512, atlas=None, max_atlas=2048, tris=None, tile=None, ao=0.5, glow_size=256, cull=True)
"""What ``options`` sets, before a script changes it."""

THREADS = int(os.environ.get('WASD_BLENDER_THREADS') or 2)
"""CPU threads of every bake and render: WASD_BLENDER_THREADS, which the Blender server sets to the logical processors
it gives each script run (its scriptCores) or a session's worker (workerCores), or 2 without it."""
if THREADS < 1:
    raise ValueError(f'WASD_BLENDER_THREADS is a whole number of at least 1; got {THREADS}')

OPT = dict(DEFAULTS, name=None)
"""The current model's options; ``name`` is the model's name, which the driver sets from the .glb file's name."""

STATE = {'shape': 0, 'order': 0}
"""Counters: the last shape id given to a shape's faces, and the creation order of objects."""

SHAPE_NAMES = {}
"""The name each shape id was made with, so notes can say which shape they mean."""

TINTS = []
"""Tints that the finishing step paints into the color atlas: dicts with the shape ids they cover, color, mask
function, amount, and the 4x4 matrix that takes a texel's position to where the mask reads it."""

SHAPE = 'wasd_shape'
"""Face attribute that tells which shape made a face: joins keep it, so tints follow the faces they were given to."""

TONE = 'tone'
"""Face attribute from 0 to 1 that varies color and pattern from piece to piece: a stone, a board, a shape."""

SOFT = 'wasd_soft'
"""Custom property of a mesh made of smooth organic shapes, which a triangle budget simplifies first."""


def reset():
    """Forget the options, tints, and counters of the previous model: the driver calls it before each script, and
    ``_forget_model`` after Blender opens a file or starts a new scene."""
    OPT.clear()
    OPT.update(DEFAULTS, name=None)
    TINTS.clear()
    SHAPE_NAMES.clear()
    STATE['shape'] = 0
    STATE['order'] = 0
    STATE.pop('tile_from', None)


@bpy.app.handlers.persistent
def _forget_model(*_):
    """Blender's ``load_post`` handler: a file was opened or a new scene started (new_scene, open_blend, or a script's
    own read_factory_settings or open_mainfile), so the model being built is gone with its scene and the next one
    starts with the default options. An undo keeps them, since the model goes on."""
    reset()


bpy.app.handlers.load_post.append(_forget_model)


def blend_holdings(path):
    """The names of the armatures and of the actions in the .blend file ``path``, read from the file without loading
    anything into the current scene, also when it is the open file; an OSError when Blender cannot read it as a .blend
    file."""
    if bpy.data.filepath and os.path.isfile(path) and os.path.samefile(path, bpy.data.filepath):
        # Blender reads nothing from the open file itself, so the names come from a copy of it.
        with tempfile.TemporaryDirectory() as folder:
            copy = os.path.join(folder, 'open.blend')
            shutil.copyfile(path, copy)
            return blend_holdings(copy)
    with bpy.data.libraries.load(path) as (source, _):
        armatures, actions = list(source.armatures), list(source.actions)
    return armatures, actions


def vector(value, length, what):
    """A tuple of ``length`` finite floats from ``value``, or a ValueError that names ``what``."""
    try:
        out = tuple(float(v) for v in value)
    except (TypeError, ValueError):
        raise ValueError(f'{what} must be {length} numbers; got {value!r}') from None
    if len(out) != length:
        raise ValueError(f'{what} must be {length} numbers; got {len(out)}')
    if not all(math.isfinite(v) for v in out):
        raise ValueError(f'{what} must be finite numbers; got {value!r}')
    return out


def radii3(value, what):
    """A radius given as one number or as (rx, ry, rz)."""
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            raise ValueError(f'{what} must be a finite number; got {value!r}')
        if value <= 0:
            raise ValueError(f'{what} must be above 0; got {value}')
        return (float(value),) * 3
    out = vector(value, 3, what)
    if min(out) <= 0:
        raise ValueError(f'{what} must be above 0; got {value!r}')
    return out


def rotation(rot, what='shape'):
    """A 4x4 rotation matrix from (x, y, z) degrees, applied in X, Y, Z order."""
    rot = vector(rot, 3, f'{what}: rot')
    return Euler([math.radians(a) for a in rot], 'XYZ').to_matrix().to_4x4()


def place(at, rot, what='shape'):
    """The matrix that moves a shape built about the origin to ``at`` turned by ``rot``."""
    return Matrix.Translation(vector(at, 3, f'{what}: at')) @ rotation(rot, what)


def color(value, what):
    """Linear (r, g, b) from 0 to 1, or '#rrggbb' sRGB, as linear (r, g, b)."""
    return parse_color(value, what)


def call_where(fn, points, normals, what):
    """``fn(points, normals)``, or ``fn(points)`` when it takes one argument, as N floats: the mask of a
    where-function. Points are model positions in meters (z up, -y the front); normals are unit vectors."""
    if not callable(fn):
        raise ValueError(f'{what}: where is a function of points (and normals) that returns one value per point')
    out = fn(points, normals) if takes_normals(fn) else fn(points)
    try:
        out = np.broadcast_to(np.asarray(out, np.float64), (len(points),))
    except ValueError:
        raise ValueError(f'{what}: where must return one value per point ({len(points)}); it returned an array of '
                         f'shape {np.shape(out)}') from None
    if not np.isfinite(out).all():
        raise ValueError(f'{what}: where returned a value that is not a finite number')
    return out


def link(ob):
    """Put an object in the scene and give it the next creation number."""
    bpy.context.scene.collection.objects.link(ob)
    STATE['order'] += 1
    ob['wasd_order'] = STATE['order']
    return ob


def new_shape_id():
    """The id of a new shape's faces."""
    STATE['shape'] += 1
    return STATE['shape']


def face_ints(me, name, values):
    """Write an integer face attribute."""
    a = me.attributes.get(name) or me.attributes.new(name, 'INT', 'FACE')
    a.data.foreach_set('value', np.asarray(values, np.int32))


def face_floats(me, name, values):
    """Write a float face attribute."""
    a = me.attributes.get(name) or me.attributes.new(name, 'FLOAT', 'FACE')
    a.data.foreach_set('value', np.asarray(values, np.float32))


def read_face_ints(me, name):
    """An integer face attribute as an array, zeros when the mesh lacks it."""
    a = me.attributes.get(name)
    out = np.zeros(len(me.polygons), np.int32)
    if a is not None and len(out):
        a.data.foreach_get('value', out)
    return out


def name_tone(name):
    """A tone from 0 to 1 that a name always gets."""
    return (zlib.crc32(name.encode()) % 1000) / 1000.0


def mark_shape(me, name, tones=None):
    """Give every face of a new mesh one new shape id and a tone: ``tones`` per face, or one tone from the name."""
    n = len(me.polygons)
    shape = new_shape_id()
    SHAPE_NAMES[shape] = name
    face_ints(me, SHAPE, np.full(n, shape, np.int32))
    if tones is None:
        tones = np.full(n, name_tone(name), np.float32)
    face_floats(me, TONE, tones)


def world_points(ob):
    """The object's vertex positions in world space, as an N x 3 array."""
    me = ob.data
    a = np.empty(len(me.vertices) * 3, np.float64)
    me.vertices.foreach_get('co', a)
    a = a.reshape(-1, 3)
    m = np.array(ob.matrix_world)
    return a @ m[:3, :3].T + m[:3, 3]


def set_world_points(ob, points):
    """Move the object's vertices to ``points`` given in world space."""
    points = np.asarray(points, np.float64)
    if points.shape != (len(ob.data.vertices), 3):
        raise ValueError(f'expected {len(ob.data.vertices)} points of 3 numbers; got an array of shape {points.shape}')
    m = np.array(ob.matrix_world.inverted())
    q = points @ m[:3, :3].T + m[:3, 3]
    ob.data.vertices.foreach_set('co', q.ravel())
    ob.data.update()


def apply_modifiers(ob):
    """Apply the object's modifiers to its mesh, keeping the mesh's name, attributes, and custom properties."""
    if not ob.modifiers:
        return ob
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph)
    old = ob.data
    for key in old.keys():
        me[key] = old[key]
    ob.modifiers.clear()
    ob.data = me
    name = old.name
    if old.users == 0:
        bpy.data.meshes.remove(old)
    me.name = name
    return ob


def shade(ob, angle=35):
    """Smooth shading with edges sharper than ``angle`` degrees kept sharp."""
    if ob.type != 'MESH':
        raise ValueError(f'shade: {ob.name} is a {ob.type.lower()}, not a mesh')
    me = ob.data
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    me.set_sharp_from_angle(angle=math.radians(angle))
    me.update()
    return ob


def new_object(name, bm, mat=None, at=(0, 0, 0), rot=(0, 0, 0), angle=35, tones=None, soft=False, what='shape'):
    """A mesh object from a bmesh built about the origin, moved to ``at`` and turned by ``rot``, with smooth shading,
    a shape id and tone on its faces, and ``mat`` on every face."""
    from .materials import paint  # materials imports this module
    if not isinstance(name, str) or not name:
        bm.free()
        raise ValueError(f'{what}: name is a non-empty string; got {name!r}')
    bmesh.ops.transform(bm, matrix=place(at, rot, what), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if soft:
        me[SOFT] = 1
    ob = link(bpy.data.objects.new(name, me))
    shade(ob, angle)
    mark_shape(me, name, tones)
    if mat is not None:
        paint(ob, mat)
    return ob


def drop_unused_slots(me):
    """Remove the material slots that no face of ``me`` uses, such as the empty slot a boolean leaves."""
    n = len(me.materials)
    if not n:
        return
    index = np.zeros(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', index)
    index = np.minimum(index, n - 1)
    used = sorted(set(index.tolist()))
    if len(used) == n:
        return
    keep = [me.materials[i] for i in used]
    remap = np.zeros(n, np.int32)
    for new, old in enumerate(used):
        remap[old] = new
    me.materials.clear()
    for m in keep:
        me.materials.append(m)
    if len(index):
        me.polygons.foreach_set('material_index', remap[index])
    me.update()


def mesh_object(ob, what):
    """``ob`` when it is a mesh object, else a ValueError that names the function."""
    if not isinstance(ob, bpy.types.Object) or ob.type != 'MESH':
        raise ValueError(f'{what}: expected a mesh object made by a shape; got {ob!r}')
    return ob


def set_threads(scene):
    """Bake and render with ``THREADS`` CPU threads."""
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = THREADS
