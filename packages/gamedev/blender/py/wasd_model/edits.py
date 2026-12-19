"""Edits of a model script: each takes a mesh object, changes it in place, and returns it, keeping its materials and
the shape ids and tones that materials and tints read."""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

from . import common
from .common import SHAPE, SOFT, TINTS, TONE
from .materials import copy_tints
from .plan import number as plan_number
from .plan import seed_number, whole


def bevel(ob, width, segments=2, angle=30):
    """Bevel the edges of ``ob`` sharper than ``angle`` degrees by ``width`` meters in ``segments`` steps."""
    common.mesh_object(ob, 'bevel')
    width = plan_number(width, 'bevel: width', 1e-6)
    segments = whole(segments, 'bevel: segments', 1)
    angle = plan_number(angle, 'bevel: angle')
    modifier = ob.modifiers.new('wasd_bevel', 'BEVEL')
    modifier.width = float(width)
    modifier.segments = segments
    modifier.limit_method = 'ANGLE'
    modifier.angle_limit = math.radians(angle)
    modifier.use_clamp_overlap = True
    return common.shade(common.apply_modifiers(ob), 61)


def smooth(ob, levels=1):
    """Subdivide the surface of ``ob`` ``levels`` times, 1 to 4, into a smoother, rounder one."""
    common.mesh_object(ob, 'smooth')
    if (isinstance(levels, bool) or not isinstance(levels, (int, float)) or not math.isfinite(levels) or
            int(levels) != levels or not 1 <= levels <= 4):
        raise ValueError(f'smooth: levels is a whole number from 1 to 4; got {levels!r}')
    modifier = ob.modifiers.new('wasd_smooth', 'SUBSURF')
    modifier.levels = int(levels)
    modifier.render_levels = int(levels)
    return common.shade(common.apply_modifiers(ob), 50)


def remesh(ob, size=0.02):
    """Rebuild ``ob`` as one closed skin of cells ``size`` meters wide, merging the shapes joined into it; the whole
    object gets its first material."""
    common.mesh_object(ob, 'remesh')
    size = plan_number(size, 'remesh: size', 1e-4)
    old = set(int(i) for i in np.unique(common.read_face_ints(ob.data, SHAPE)))
    modifier = ob.modifiers.new('wasd_remesh', 'REMESH')
    modifier.mode = 'VOXEL'
    modifier.voxel_size = float(size)
    modifier.use_smooth_shade = True
    common.apply_modifiers(ob)
    if not len(ob.data.polygons):
        raise ValueError(f'remesh: {ob.name} became empty: use a size smaller than its thinnest part')
    _renumber(ob, old)
    ob.data[SOFT] = 1
    return common.shade(ob, 180)


def _renumber(ob, old):
    """Give every face of ``ob`` one new shape id that the tints of the ``old`` ids also cover, and a tone."""
    new = common.new_shape_id()
    me = ob.data
    common.face_ints(me, SHAPE, np.full(len(me.polygons), new, np.int32))
    if me.attributes.get(TONE) is None or me.attributes[TONE].domain != 'FACE':
        if me.attributes.get(TONE) is not None:
            me.attributes.remove(me.attributes[TONE])
        common.face_floats(me, TONE, np.full(len(me.polygons), common.name_tone(ob.name), np.float32))
    for entry in TINTS:
        if entry['shapes'] & old:
            entry['shapes'] = entry['shapes'] | {new}


def simplify(ob, tris):
    """Reduce ``ob`` to about ``tris`` triangles."""
    common.mesh_object(ob, 'simplify')
    tris = whole(tris, 'simplify: tris', 4)
    me = ob.data
    me.calc_loop_triangles()
    count = len(me.loop_triangles)
    if count > tris:
        modifier = ob.modifiers.new('wasd_simplify', 'DECIMATE')
        modifier.ratio = float(tris) / count
        common.apply_modifiers(ob)
    return ob


def cut(ob, cutter):
    """Carve the shape of ``cutter`` out of ``ob``; the cutter is used up (removed), and the cut faces take ``ob``'s
    material unless the cutter has one."""
    common.mesh_object(ob, 'cut')
    common.mesh_object(cutter, 'cut: cutter')
    if cutter == ob:
        raise ValueError('cut: an object cannot cut itself')
    shapes = common.read_face_ints(ob.data, SHAPE)
    own = int(np.bincount(shapes).argmax()) if len(shapes) else common.new_shape_id()
    tone = common.name_tone(ob.name)
    cutter_shapes = set(int(i) for i in np.unique(common.read_face_ints(cutter.data, SHAPE)))
    keep_material = bool([m for m in cutter.data.materials if m])
    modifier = ob.modifiers.new('wasd_cut', 'BOOLEAN')
    modifier.operation = 'DIFFERENCE'
    modifier.object = cutter
    modifier.solver = 'EXACT'
    modifier.material_mode = 'TRANSFER' if keep_material else 'INDEX'
    common.apply_modifiers(ob)
    bpy.data.objects.remove(cutter, do_unlink=True)
    me = ob.data
    if not len(me.polygons):
        raise ValueError(f'cut: nothing is left of {ob.name}: the cutter covers it, or one of the two is not a closed '
                         'shape (a lathe profile that folds back on itself, an open tube)')
    slots = list(me.materials)
    if not keep_material and any(m is None for m in slots) and any(m is not None for m in slots):
        # The faces the cutter left take the material most of the object has, not the cutter's empty slot.
        index = np.zeros(len(me.polygons), np.int32)
        me.polygons.foreach_get('material_index', index)
        index = np.minimum(index, len(slots) - 1)
        empty = np.array([m is None for m in slots])
        counts = np.bincount(index[~empty[index]], minlength=len(slots))
        index[empty[index]] = int(counts.argmax())
        me.polygons.foreach_set('material_index', index)
    common.drop_unused_slots(me)
    ids = common.read_face_ints(me, SHAPE)
    inside = np.isin(ids, list(cutter_shapes))
    if inside.any():
        ids[inside] = own
        common.face_ints(me, SHAPE, ids)
        tones = np.zeros(len(me.polygons), np.float32)
        if me.attributes.get(TONE) is not None:
            me.attributes[TONE].data.foreach_get('value', tones)
        tones[inside] = tone
        common.face_floats(me, TONE, tones)
    return common.shade(ob, 35)


def _value_noise(p, seed=0):
    """Smooth value noise from -1 to 1 at the N x 3 points ``p``."""
    i = np.floor(p).astype(np.int64)
    f = p - i
    u = f * f * (3 - 2 * f)

    def hashed(x, y, z):
        n = (x * 374761393 + y * 668265263 + z * 1274126177 + seed * 144665) & 0xffffffff
        n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
        return ((n ^ (n >> 16)) & 0xffff) / 32767.5 - 1.0

    total = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                weight = ((u[:, 0] if dx else 1 - u[:, 0]) * (u[:, 1] if dy else 1 - u[:, 1]) *
                          (u[:, 2] if dz else 1 - u[:, 2]))
                total = total + weight * hashed(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz)
    return total


DENT_CELLS = 3
"""Vertices per bump that dent() makes sure a mesh has: it cuts longer edges first, so a box or a low sphere bends."""

DENT_FACES = 40000
"""Faces dent() stops cutting at."""


def _densify(ob, spacing):
    """Cut the edges of ``ob`` longer than ``spacing`` in half until none is, or the mesh has ``DENT_FACES`` faces.
    New faces keep the shape id, tone, and material of the face they came from."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for _ in range(8):
        long = [e for e in bm.edges if e.calc_length() > spacing]
        if not long or len(bm.faces) * 2 > DENT_FACES:
            break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=True, use_only_quads=False)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def dent(ob, amount, size=0.1, seed=0):
    """Push the surface of ``ob`` in and out along its normals by up to ``amount`` meters of smooth noise whose bumps
    are ``size`` meters across: worn stone, lumpy dough, a beaten pot. Edges longer than a third of ``size`` are cut
    first, until the mesh has over 20,000 faces, so a box or a coarse sphere bends too."""
    common.mesh_object(ob, 'dent')
    amount = plan_number(amount, 'dent: amount')
    size = plan_number(size, 'dent: size', 1e-4)
    seed = seed_number(seed, 'dent: seed')
    common.apply_modifiers(ob)
    _densify(ob, size / DENT_CELLS)
    me = ob.data
    points = common.world_points(ob)
    normals = np.empty(len(me.vertices) * 3, np.float64)
    me.vertices.foreach_get('normal', normals)
    normals = normals.reshape(-1, 3) @ np.array(ob.matrix_world)[:3, :3].T
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    scaled = points / float(size)
    k = (_value_noise(scaled, seed) + 0.5 * _value_noise(scaled * 2.1 + 7.3, seed + 1)) / 1.5
    common.set_world_points(ob, points + normals * (float(amount) * k)[:, None])
    return ob


def warp(ob, fn):
    """Move the vertices of ``ob`` to ``fn(points)``: ``fn`` gets an N x 3 array of positions in the model and returns
    the new ones, to taper, bend, twist, or bulge a shape. It adds no vertices: before bending a box or an extrude, call
    dent(ob, 0, size), which only cuts their edges longer than size / 3 (until the mesh has over 20,000 faces)."""
    common.mesh_object(ob, 'warp')
    if not callable(fn):
        raise ValueError('warp: fn is a function of an N x 3 array of points that returns the moved points')
    points = common.world_points(ob)
    moved = np.asarray(fn(points.copy()), np.float64)
    if moved.shape != points.shape:
        raise ValueError(f'warp: fn must return an array of shape {points.shape}; it returned one of shape '
                         f'{moved.shape}')
    if not np.isfinite(moved).all():
        raise ValueError('warp: fn returned a point that is not three finite numbers')
    common.set_world_points(ob, moved)
    return ob


def shade(ob, angle=35):
    """Shade ``ob`` smooth with the edges sharper than ``angle`` degrees kept sharp; 180 shades everything smooth.
    Shapes come shaded so, at angles that suit them, and bevel(), smooth(), remesh(), and cut() shade again: call it
    only to change that, after them."""
    return common.shade(common.mesh_object(ob, 'shade'), plan_number(angle, 'shade: angle'))


def join(name, objs):
    """One object named ``name`` from the mesh objects ``objs``, keeping their materials, tints, and tones: the first
    object becomes it, keeping its origin and following its nearest parent that is not in ``objs``, which must not
    follow one that is, and the others are used up, so ``name`` may be one of theirs; the parts and empties that
    followed any of them follow it, staying where they are."""
    if isinstance(objs, bpy.types.Object) or not isinstance(objs, (list, tuple)):
        raise ValueError(f'join: objs is a list of mesh objects; got {objs!r}')
    objs = [o for o in objs if o is not None]
    if not objs:
        raise ValueError('join: objs is a list of at least one mesh object')
    for o in objs:
        common.mesh_object(o, 'join')
    joined = {o.name for o in objs}
    if len(joined) != len(objs):
        raise ValueError('join: an object is in objs twice')
    first = objs[0]
    # The result follows the nearest parent of the first object that is not joined into it. A parent that follows a
    # joined object would follow the result too, which Blender refuses as a loop. The join works with the highest
    # joined object above that parent first, or with every object between them joined too, which only meshes can be.
    parent = first.parent
    while parent is not None and parent.name in joined:
        parent = parent.parent
    highest, between, passed, above = None, [], [], parent
    while above is not None:
        if above.name in joined:
            highest, between, passed = above, between + passed, []
        else:
            passed.append(above)
        above = above.parent
    if highest is not None:
        remedy = f'put {highest.name} first in objs'
        if all(o.type == 'MESH' for o in between):
            names = [o.name for o in between]
            listed = f'{", ".join(names[:-1])} and {names[-1]}' if len(names) > 1 else names[0]
            remedy += f', or add {listed} to them'
        raise ValueError(f'join: {first.name} follows {parent.name}, which follows {highest.name}, also in objs, so '
                         f'the result cannot follow {parent.name}: {remedy}')
    for o in objs:
        common.apply_modifiers(o)
    counts = []
    for o in objs:
        o.data.calc_loop_triangles()
        counts.append(len(o.data.loop_triangles))
    soft = sum(c for o, c in zip(objs, counts) if o.data.get(SOFT)) > 0.5 * max(1, sum(counts))
    bpy.context.view_layer.update()
    origin = first.matrix_world.translation.copy()
    # Every place is read before any object moves, since moving an object moves what follows it; the objects that
    # followed any of the joined ones follow the result from where they are.
    worlds = [o.matrix_world.copy() for o in objs]
    children = [(child, child.matrix_world.copy()) for o in objs for child in o.children if child.name not in joined]
    # Every mesh goes into the model's axes about the first object's origin, with a mirrored one's faces turned
    # back out: Blender's join keeps a mesh's winding even when its object was mirrored by a negative scale.
    for o, world in zip(objs, worlds):
        if o.data.users > 1:
            o.data = o.data.copy()
        o.data.transform(Matrix.Translation(-origin) @ world)
        if world.to_3x3().determinant() < 0:
            o.data.flip_normals()
        o.data.update()
        o.parent = None
        o.matrix_world = Matrix.Translation(origin)
    if parent is not None:
        first.parent = parent
        first.matrix_parent_inverse = parent.matrix_world.inverted()
        first.matrix_world = Matrix.Translation(origin)
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=first, selected_editable_objects=objs, selected_objects=objs,
                                       object=first):
            bpy.ops.object.join()
    for child, world in children:
        child.parent = first
        child.matrix_parent_inverse = first.matrix_world.inverted()
        child.matrix_world = world
    bpy.context.view_layer.update()
    first.name = name
    first.data.name = name
    if soft:
        first.data[SOFT] = 1
    elif SOFT in first.data:
        del first.data[SOFT]
    return first


def copy(ob, name, move=(0, 0, 0), mirror=None):
    """A copy of ``ob`` named ``name``, mirrored when ``mirror`` is 'x', 'y', or 'z' across the model's plane where
    that coordinate is 0 (no mirror by default), then moved by ``move``; it keeps the parent, materials, and tints of
    ``ob``, and its origin, a part's pivot, is mirrored and moved with it."""
    common.mesh_object(ob, 'copy')
    move = np.array(common.vector(move, 3, 'copy: move'))
    if mirror not in (None, 'x', 'y', 'z'):
        raise ValueError(f"copy: mirror is 'x', 'y', 'z', or None; got {mirror!r}")
    duplicate = ob.copy()
    duplicate.data = ob.data.copy()
    duplicate.name = name
    common.link(duplicate)
    for key in ('wasd_part',):
        if key in duplicate:
            del duplicate[key]
    flip = np.ones(3)
    if mirror:
        flip['xyz'.index(mirror)] = -1
    points = common.world_points(ob) * flip + move
    origin = np.array(ob.matrix_world.translation) * flip + move
    world = ob.matrix_world.copy()
    world.translation = origin
    duplicate.matrix_world = world
    bpy.context.view_layer.update()
    common.set_world_points(duplicate, points)
    if mirror:
        duplicate.data.flip_normals()
    old = common.read_face_ints(duplicate.data, SHAPE)
    old_ids = sorted(set(int(i) for i in old))
    new_ids = [common.new_shape_id() for _ in old_ids]
    lookup = dict(zip(old_ids, new_ids))
    common.face_ints(duplicate.data, SHAPE, np.array([lookup[int(i)] for i in old], np.int32))
    back = Matrix.Diagonal(list(flip) + [1.0]) @ Matrix.Translation(-move)
    copy_tints(old_ids, new_ids, np.array(back))
    duplicate.data.update()
    return duplicate
