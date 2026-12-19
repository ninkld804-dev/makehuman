"""The finishing step: every model of build_models goes through it the same way. It collects the scene's shapes, gives
every part a translation-only pivot, removes faces nothing can see, keeps a triangle budget, lays all baked materials
out in one atlas, bakes color (each preset's pattern brightened toward its middle tone, with tints and crease shading),
roughness and metallic, and normal, keeps glowing materials with their strength, exports the .glb, saves the .blend,
measures the model in Godot's axes, and renders its picture."""

import json
import math
import os
import re
import shutil
import tempfile
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from . import common, materials, sheet
from . import report as reports
from .common import OPT, SHAPE, SOFT, TINTS, TONE
from .plan import LUMINANCE, TONE_PEAK, atlas_size, pixels_per_meter, srgb_hex, takes_normals, tone_gain, whole

COLLISION = ('-colonly', '-convcolonly')
GLOW_MARGIN = 0.02
KEEP = 'wasd_keep'
"""Face attribute of faces the triangle budget leaves alone, such as the spikes of tufts()."""
ROUND = 'wasd_round'
"""Face attribute of the faces of round shapes while the triangle budget simplifies them."""
TUFT_SHARE = 0.5
"""Tufts take at most this share of the triangle budget; past it whole tufts are left out at random."""
TUFT_AO = 0.35
"""Tufts keep this share of their crease shading, so a coat that lies close to the body is not darker than the body."""
HELPERS = (SHAPE, TONE, 'wasd_eye', 'wasd_id', 'wasd_mat', KEEP, ROUND)
PROPS = ('wasd_order', 'wasd_part', SOFT, KEEP)

SHELL_FLOOR = 160
"""Closed shells with fewer triangles than this (eye beads, rivets, teeth) keep all of them under a budget."""

PART_FLOOR = 150
"""Fewest triangles a budget leaves a part."""

PHOTO_DETAIL = 1.25
"""Photo texels per atlas texel that the photo sets behind the presets are shrunk to before the bake, so a 2048 px
photo repeating every meter does not alias into speckle in a 300 px/m atlas."""

JPEG_QUALITY = 90
"""Quality of the color and the roughness+metallic maps, which the .glb carries as JPEG files, a fifth or less of a
PNG's size; the normal map stays a PNG, which JPEG would tilt by 5 degrees on average and blur across island edges."""


def is_collision(ob):
    """True for a mesh that Godot imports only as a collision shape."""
    return ob.name.endswith(COLLISION)


def _pixels(image):
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def _set_pixels(image, array):
    image.pixels.foreach_set(np.ascontiguousarray(array, np.float32).ravel())
    image.update()


def _image(name, size, noncolor, float_buffer=False):
    image = bpy.data.images.new(name, size, size, alpha=False, float_buffer=float_buffer)
    if noncolor:
        image.colorspace_settings.name = 'Non-Color'
    return image


def _to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-9), 1 / 2.4) - 0.055)


def _kind(m):
    """'bake', 'glow', or 'flat': how the finishing step treats the material."""
    if m is None:
        return 'bake'
    kind = m.get('wasd')
    if kind in ('bake', 'glow', 'flat'):
        return kind
    principled = _principled(m)
    if principled is not None:
        strength = principled.inputs['Emission Strength']
        color = principled.inputs['Emission Color']
        lit = color.is_linked or max(tuple(color.default_value)[:3]) > 0
        if lit and (strength.is_linked or strength.default_value > 0):
            m['strength'] = float(strength.default_value) if not strength.is_linked else 1.0
            return 'glow'
    return 'bake'


def _principled(m):
    if m is None or not m.use_nodes:
        return None
    return next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)


def _output(m):
    nodes = m.node_tree.nodes
    active = [n for n in nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output]
    return active[0] if active else next((n for n in nodes if n.type == 'OUTPUT_MATERIAL'), None)


def _triangles(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


# ---------------------------------------------------------------- collect and normalize

def _convert(scene):
    """Turn curves, text, surfaces, and metaballs into meshes with the same name, place, and parent."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for ob in list(scene.objects):
        if ob.type not in ('CURVE', 'FONT', 'SURFACE', 'META'):
            continue
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(depsgraph))
        name, parent, world = ob.name, ob.parent, ob.matrix_world.copy()
        children = list(ob.children)
        bpy.data.objects.remove(ob, do_unlink=True)
        new = common.link(bpy.data.objects.new(name, me))
        new.matrix_world = world
        if parent is not None:
            new.parent = parent
            new.matrix_parent_inverse = parent.matrix_world.inverted()
            new.matrix_world = world
        for child in children:
            child.parent = new
        common.mark_shape(me, name)


def _normalize(objs):
    """Every mesh gets rotation 0 and scale 1 with its origin kept; parents differ from children by translation only,
    so every glTF node has a translation and nothing else."""
    bpy.context.view_layer.update()
    world = {ob: ob.matrix_world.copy() for ob in objs}
    parents = {ob: ob.parent for ob in objs}
    plain = {}
    for ob in objs:
        ob.parent = None
    for ob in objs:
        m = world[ob]
        location = m.translation.copy()
        if ob.type == 'MESH':
            if ob.data.users > 1:
                ob.data = ob.data.copy()
            rest = Matrix.Translation(-location) @ m
            ob.data.transform(rest)
            if rest.determinant() < 0:
                ob.data.flip_normals()
            ob.data.update()
            plain[ob] = Matrix.Translation(location)
        else:
            plain[ob] = Matrix.Translation(location)
        ob.matrix_parent_inverse = Matrix.Identity(4)
        ob.matrix_basis = plain[ob]
    for ob in objs:
        parent = parents[ob]
        if parent is not None and parent in plain:
            ob.parent = parent
            ob.matrix_parent_inverse = Matrix.Identity(4)
            ob.matrix_basis = plain[parent].inverted() @ plain[ob]
    bpy.context.view_layer.update()


# ---------------------------------------------------------------- hidden faces and triangle budget

WINDING_RAYS = [Vector(v).normalized() for v in ((0.31, 0.47, 0.83), (-0.62, 0.21, -0.75), (0.55, -0.79, 0.27))]


def _winding(tree, p, d, limit=200):
    """How many closed shapes contain ``p``, counted along the ray from ``p`` along ``d``: each face met from behind
    is a shape left, each met from the front a shape entered."""
    count = 0
    origin = p
    for _ in range(limit):
        hit, normal, _, _ = tree.ray_cast(origin, d)
        if hit is None:
            break
        count += 1 if normal.dot(d) > 0 else -1
        origin = hit + d * 1e-5
    return count


def _inside(tree, p):
    """True when the point lies inside a closed shape, such as mortar around the stones of a wall: along most of
    three rays more faces are met from behind than from the front."""
    return sum(_winding(tree, p, d) > 0 for d in WINDING_RAYS) >= 2


def _cull(ob, reach, rays=6):
    """Delete the faces of a part that nothing can see: every ray from them hits the same part closer than ``reach``
    above the face, or the point it starts from lies inside a closed shape. A ray that leaves the part, or that
    meets a face from the front farther away (an interior a camera can enter), sees the face. Returns the number
    deleted."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    if not bm.faces:
        bm.free()
        return 0
    tree = BVHTree.FromBMesh(bm)
    # Sample the triangles the tree holds, not the polygon's corners: the middle of a bent quad can lie under its
    # own surface, and inside a thick shell such as a dented dome, where every ray would call it hidden.
    triangles = {}
    for loops in bm.calc_loop_triangles():
        a, b, c = (loop.vert.co.copy() for loop in loops)
        cross = (b - a).cross(c - a)
        if cross.length > 1e-12:
            triangles.setdefault(loops[0].face.index, []).append((a, b, c, cross.normalized(), cross.length / 2))
    rng = np.random.default_rng(1)
    dead = []
    for f in bm.faces:
        pieces = triangles.get(f.index)
        if not pieces:
            continue
        areas = np.array([piece[4] for piece in pieces])
        count = int(min(400, max(4, 2 * float(areas.sum()) / (reach * reach))))
        pick = rng.choice(len(pieces), size=count, p=areas / areas.sum())
        spots = rng.random((count, 2))
        # Random points by area, then each triangle's corners drawn a little inward: a long thin face that a hoop or
        # a band covers for most of its length, such as the groove between two staves, keeps the end that shows.
        points = []
        for i in range(count):
            a, b, c, n, _ = pieces[int(pick[i])]
            s, w = math.sqrt(spots[i][0]), spots[i][1]
            points.append((a * (1 - s) + b * (s * (1 - w)) + c * (s * w), n))
        for a, b, c, n, _ in pieces:
            middle = (a + b + c) / 3
            points.extend((corner + (middle - corner) * 0.15, n) for corner in (a, b, c))
        r = rng.random((len(points), rays, 2))
        seen = False
        for i, (p, n) in enumerate(points):
            p = p + n * 1e-4
            across = n.orthogonal().normalized()
            other = n.cross(across)
            enclosed = None
            for j in range(rays):
                if j == 0:
                    d = n
                else:
                    radius, phi = math.sqrt(r[i][j][0]), 2 * math.pi * r[i][j][1]
                    d = (across * (radius * math.cos(phi)) + other * (radius * math.sin(phi)) +
                         n * math.sqrt(1 - r[i][j][0]))
                hit, normal, _, _ = tree.ray_cast(p, d)
                if hit is None:
                    seen = True
                elif normal.dot(d) < 0 and (hit - p).dot(n) > reach:
                    if enclosed is None:
                        enclosed = _inside(tree, p)
                    seen = not enclosed
                if seen or enclosed:
                    break
            if seen:
                break
        if not seen:
            dead.append(f)
    if dead:
        bmesh.ops.delete(bm, geom=dead, context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context='VERTS')
        bm.to_mesh(ob.data)
        ob.data.update()
    bm.free()
    return len(dead)


def _protected(ob):
    """Faces of ``ob`` the budget leaves alone: those marked to keep (tufts) and every closed shell of fewer than
    ``SHELL_FLOOR`` triangles. Returns a boolean per face."""
    me = ob.data
    keep = common.read_face_ints(me, KEEP).astype(bool)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    seen = np.zeros(len(bm.faces), bool)
    for f in bm.faces:
        if seen[f.index]:
            continue
        shell, stack, tris = [], [f], 0
        seen[f.index] = True
        while stack:
            g = stack.pop()
            shell.append(g.index)
            tris += len(g.verts) - 2
            for e in g.edges:
                for h in e.link_faces:
                    if not seen[h.index]:
                        seen[h.index] = True
                        stack.append(h)
        if tris < SHELL_FLOOR:
            keep[shell] = True
    bm.free()
    return keep


SMOOTH_ROUND = 80
"""Edges between the faces of round shapes stay smooth after simplifying up to this angle in degrees, so a sphere
simplified to a few dozen triangles shades as a pebble, not as cut glass."""


def _edge_faces(me):
    """The two faces of each edge that has two, as (edges, first faces, second faces)."""
    edges = np.zeros(len(me.loops), np.int32)
    me.loops.foreach_get('edge_index', edges)
    sizes = np.zeros(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', sizes)
    faces = np.repeat(np.arange(len(me.polygons), dtype=np.int32), sizes)
    order = np.argsort(edges, kind='stable')
    edges, faces = edges[order], faces[order]
    count = np.bincount(edges, minlength=len(me.edges))
    first = np.searchsorted(edges, np.arange(len(me.edges)))
    two = np.flatnonzero(count == 2)
    return two, faces[first[two]], faces[first[two] + 1]


def _round_faces(me):
    """1 for each face that shades smooth on every side, such as the faces of a sphere, a blob, or a lathe's sides."""
    n = len(me.polygons)
    smooth = np.zeros(n, bool)
    me.polygons.foreach_get('use_smooth', smooth)
    sharp = np.zeros(len(me.edges), bool)
    attr = me.attributes.get('sharp_edge')
    if attr is not None and attr.domain == 'EDGE' and len(sharp):
        attr.data.foreach_get('value', sharp)
    edges = np.zeros(len(me.loops), np.int32)
    me.loops.foreach_get('edge_index', edges)
    sizes = np.zeros(n, np.int32)
    me.polygons.foreach_get('loop_total', sizes)
    touched = np.zeros(n, np.int32)
    np.add.at(touched, np.repeat(np.arange(n), sizes), sharp[edges].astype(np.int32))
    return (smooth & (touched == 0)).astype(np.int32)


def _shade_simplified(ob):
    """Shade a simplified mesh again: soft shapes all smooth, the rest sharp from 35 degrees, except between the faces
    of round shapes, which stay smooth up to ``SMOOTH_ROUND``."""
    me = ob.data
    if me.get(SOFT):
        common.shade(ob, 180)
        return
    common.shade(ob, 35)
    round_faces = common.read_face_ints(me, ROUND).astype(bool)
    if ROUND in me.attributes:
        me.attributes.remove(me.attributes[ROUND])
    if not round_faces.any():
        return
    edges, f0, f1 = _edge_faces(me)
    normals = np.zeros(len(me.polygons) * 3)
    me.polygons.foreach_get('normal', normals)
    normals = normals.reshape(-1, 3)
    cosine = np.clip((normals[f0] * normals[f1]).sum(1), -1.0, 1.0)
    soft = edges[round_faces[f0] & round_faces[f1] & (cosine > math.cos(math.radians(SMOOTH_ROUND)))]
    attr = me.attributes.get('sharp_edge')
    if attr is None or not len(soft):
        return
    sharp = np.zeros(len(me.edges), bool)
    attr.data.foreach_get('value', sharp)
    sharp[soft] = False
    attr.data.foreach_set('value', sharp)
    me.update()


def _face_tris(me):
    sizes = np.zeros(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', sizes)
    return sizes - 2


def _thin_tufts(meshes, budget):
    """Leave out whole spikes of tufts() at random, the same ones on every run, until they take at most
    ``TUFT_SHARE`` of the triangle budget. Returns (spikes before, spikes after)."""
    spikes = []
    for ob in meshes:
        keep = common.read_face_ints(ob.data, KEEP).astype(np.int64)
        faces = np.flatnonzero(keep)
        if not len(faces):
            continue
        key = common.read_face_ints(ob.data, SHAPE).astype(np.int64)[faces] * (1 << 32) + keep[faces]
        keys, which = np.unique(key, return_inverse=True)
        tris = np.bincount(which, weights=_face_tris(ob.data)[faces], minlength=len(keys))
        spikes.extend((ob, faces[which == k], float(tris[k])) for k in range(len(keys)))
    if not budget or sum(t for _, _, t in spikes) <= TUFT_SHARE * budget:
        return len(spikes), len(spikes)
    room, kept, drop = TUFT_SHARE * budget, 0, {}
    for k in np.random.default_rng(len(spikes)).permutation(len(spikes)):
        ob, faces, tris = spikes[int(k)]
        if tris <= room:
            room -= tris
            kept += 1
        else:
            drop.setdefault(ob, []).extend(faces.tolist())
    for ob, faces in drop.items():
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i] for i in faces], context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context='VERTS')
        bm.to_mesh(ob.data)
        ob.data.update()
        bm.free()
    return len(spikes), kept


def _budget(meshes, budget):
    """Decimate to about ``budget`` triangles in all. Tufts, and small closed shells such as eye beads and rivets,
    keep theirs (the shells only while they take under 60 percent of the budget); the rest of the budget is shared by
    the parts in proportion to their surface area, at least ``PART_FLOOR`` each, and a part that needs less than its
    share keeps what it has and leaves the rest to the others. Returns (before, after)."""
    counts = {ob: _triangles(ob) for ob in meshes}
    before = sum(counts.values())
    if not budget or before <= budget:
        return before, before

    def protect(shells):
        out = {}
        for ob in meshes:
            flags = _protected(ob) if shells else common.read_face_ints(ob.data, KEEP).astype(bool)
            out[ob] = (flags, int(_face_tris(ob.data)[flags].sum()))
        return out

    kept = protect(True)
    if sum(k[1] for k in kept.values()) > 0.6 * budget:
        kept = protect(False)
    areas = {}
    for ob in meshes:
        a = np.empty(len(ob.data.polygons))
        ob.data.polygons.foreach_get('area', a)
        areas[ob] = max(float(a[~kept[ob][0]].sum()), 1e-9)
    left = max(budget - sum(k[1] for k in kept.values()), 0.25 * budget)
    need = {ob: counts[ob] - kept[ob][1] for ob in meshes}
    target = {}
    active = [ob for ob in meshes if need[ob] > 0]
    while active:
        total = sum(areas[ob] for ob in active)
        settled = [ob for ob in active if need[ob] <= left * areas[ob] / total]
        if not settled:
            for ob in active:
                target[ob] = max(left * areas[ob] / total, min(need[ob], PART_FLOOR))
            break
        for ob in settled:
            target[ob] = need[ob]
            left -= need[ob]
            active.remove(ob)
    for ob in meshes:
        if ob not in target or target[ob] >= need[ob]:
            continue
        flags, keep_tris = kept[ob]
        if flags.any():
            me = ob.data
            corners = np.zeros(len(me.loops), np.int32)
            me.loops.foreach_get('vertex_index', corners)
            starts = np.zeros(len(me.polygons), np.int32)
            me.polygons.foreach_get('loop_start', starts)
            sizes = np.zeros(len(me.polygons), np.int32)
            me.polygons.foreach_get('loop_total', sizes)
            verts = set()
            for i in np.flatnonzero(flags):
                verts.update(corners[starts[i]:starts[i] + sizes[i]].tolist())
            ob.vertex_groups.new(name=KEEP).add(sorted(verts), 1.0, 'REPLACE')
        common.face_ints(ob.data, ROUND, _round_faces(ob.data))
        modifier = ob.modifiers.new('wasd_budget', 'DECIMATE')
        modifier.ratio = max(0.01, min(1.0, (target[ob] + keep_tris) / counts[ob]))
        modifier.use_collapse_triangulate = True
        if flags.any():
            modifier.vertex_group = KEEP
            modifier.invert_vertex_group = True
        common.apply_modifiers(ob)
        for group in [g for g in ob.vertex_groups if g.name == KEEP]:
            ob.vertex_groups.remove(group)
        _shade_simplified(ob)
    return before, sum(_triangles(ob) for ob in meshes)


def _weighted_normals(ob):
    """Large flat faces shade flat and bevels carry the curve, as game artists set hard-surface normals."""
    if ob.data.get(SOFT) or not len(ob.data.polygons):
        return
    modifier = ob.modifiers.new('wasd_normals', 'WEIGHTED_NORMAL')
    modifier.mode = 'FACE_AREA'
    modifier.weight = 50
    modifier.keep_sharp = True
    modifier.thresh = 0.01
    common.apply_modifiers(ob)


# ---------------------------------------------------------------- UV layout

def _flags(ob, pick):
    me = ob.data
    index = np.zeros(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', index)
    slots = np.array([bool(pick(m)) for m in me.materials] or [False], bool)
    return slots[np.minimum(index, len(slots) - 1)]


def _select_faces(ob, flags):
    bm = bmesh.from_edit_mesh(ob.data)
    for seq in (bm.verts, bm.edges, bm.faces):
        for e in seq:
            e.select = False
    bm.faces.ensure_lookup_table()
    for f, chosen in zip(bm.faces, flags):
        if chosen:
            f.select_set(True)
    bmesh.update_edit_mesh(ob.data)


def _face_areas(ob, pick):
    """Total area of the faces of ``ob`` whose material ``pick`` accepts."""
    me = ob.data
    areas = np.empty(len(me.polygons))
    me.polygons.foreach_get('area', areas)
    return float(areas[_flags(ob, pick)].sum()) if len(areas) else 0.0


def _unwrap(meshes, pick, margin):
    """Lay the faces whose material ``pick`` accepts, of all meshes, out in one UV square without overlaps. Returns
    the number of faces that still overlapped after three projections and got one island each, and the shape ids of
    those faces."""
    use = [(ob, flags) for ob, flags in ((ob, _flags(ob, pick)) for ob in meshes) if flags.any()]
    if not use:
        return 0, set()
    for ob in bpy.context.view_layer.objects:
        ob.select_set(False)
    for ob, _ in use:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = use[0][0]
    settings = bpy.context.scene.tool_settings
    settings.mesh_select_mode = (False, False, True)
    settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode='EDIT')
    try:
        for ob, flags in use:
            _select_faces(ob, flags)
        bpy.ops.mesh.hide(unselected=True)

        def overlapping():
            bpy.ops.mesh.select_all(action='DESELECT')
            bpy.ops.uv.select_overlap(extend=False)
            count, shapes = 0, set()
            for ob, _ in use:
                bm = bmesh.from_edit_mesh(ob.data)
                layer = bm.faces.layers.int.get(SHAPE)
                for f in bm.faces:
                    if f.select:
                        count += 1
                        if layer is not None:
                            shapes.add(f[layer])
            overlapping.shapes = shapes
            return count

        def pack():
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.uv.average_islands_scale()
            bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=margin, shape_method='AABB')

        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=margin, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
        pack()
        left = overlapping()
        for angle in (35, 20):
            if not left:
                break
            bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.0,
                                     correct_aspect=True, scale_to_bounds=False)
            pack()
            left = overlapping()
        if left:
            bpy.ops.uv.lightmap_pack(PREF_CONTEXT='SEL_FACES', PREF_PACK_IN_ONE=True, PREF_NEW_UVLAYER=False,
                                     PREF_BOX_DIV=12, PREF_MARGIN_DIV=0.1)
            pack()
        bpy.ops.mesh.reveal(select=False)
    finally:
        bpy.ops.object.mode_set(mode='OBJECT')
    return left, (getattr(overlapping, 'shapes', set()) if left else set())


def _areas(meshes, pick):
    """Surface area in square meters and UV area of the faces ``pick`` accepts."""
    surface = uv_area = 0.0
    for ob in meshes:
        me = ob.data
        me.calc_loop_triangles()
        count = len(me.loop_triangles)
        if not count or not me.uv_layers:
            continue
        loops = np.empty(count * 3, np.int32)
        me.loop_triangles.foreach_get('loops', loops)
        polygon = np.empty(count, np.int32)
        me.loop_triangles.foreach_get('polygon_index', polygon)
        area = np.empty(count, np.float64)
        me.loop_triangles.foreach_get('area', area)
        uv = np.empty(len(me.loops) * 2, np.float64)
        me.uv_layers.active.uv.foreach_get('vector', uv)
        uv = uv.reshape(-1, 2)[loops].reshape(-1, 3, 2)
        keep = _flags(ob, pick)[polygon]
        e1, e2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        uv_area += float((0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]))[keep].sum())
        surface += float(area[keep].sum())
    return surface, uv_area


# ---------------------------------------------------------------- bakes

def _neighbor_mesh(ob, seams):
    """A copy of the mesh of ``ob`` for the copies one tile period away, without the pieces that touch a seam plane:
    the other half of a stone cut at the seam would otherwise cover the cut face and bake it black."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    origin = ob.matrix_world.translation
    start = [v for v in bm.verts if any(abs(v.co[axis] + origin[axis] - low) < 2e-3 or
                                        abs(v.co[axis] + origin[axis] - high) < 2e-3 for axis, low, high in seams)]
    seen = set()
    stack = list(start)
    while stack:
        v = stack.pop()
        if v in seen:
            continue
        seen.add(v)
        stack.extend(e.other_vert(v) for e in v.link_edges if e.other_vert(v) not in seen)
    if seen:
        bmesh.ops.delete(bm, geom=list(seen), context='VERTS')
    me = bpy.data.meshes.new(f'wasd_neighbor_{ob.name}')
    bm.to_mesh(me)
    bm.free()
    for m in ob.data.materials:
        me.materials.append(m)
    return me


class Baker:
    """Bakes of the meshes into images through one image node per material, with each material's surface swapped for
    an emission of the input wanted.

    The meshes are baked as one joined copy, with the originals hidden: Blender bakes several selected objects one
    after another and grows each one's margin over the texels the others already baked, so a dark log beside a clay
    dome in the atlas would paint a dark streak along the dome's seam."""

    def __init__(self, scene, meshes, mats):
        self.scene = scene
        self.meshes = meshes
        self.mats = mats
        self.dummy = _image('wasd_dummy', 8, True)
        self.targets = {}
        for m in mats:
            node = m.node_tree.nodes.new('ShaderNodeTexImage')
            node.label = 'wasd_target'
            self.targets[m] = node
        copies = []
        for ob in meshes:
            data = ob.data.copy()
            data.transform(ob.matrix_world)
            copy = bpy.data.objects.new('wasd_bake', data)
            scene.collection.objects.link(copy)
            copies.append(copy)
        if len(copies) > 1:
            with bpy.context.temp_override(active_object=copies[0], selected_editable_objects=copies,
                                           selected_objects=copies, object=copies[0]):
                bpy.ops.object.join()
        self.joined = copies[0]
        self.hidden = [(ob, ob.hide_render) for ob in meshes]
        for ob in meshes:
            ob.hide_render = True
        for ob in bpy.context.view_layer.objects:
            ob.select_set(False)
        self.joined.select_set(True)
        bpy.context.view_layer.objects.active = self.joined
        scene.render.engine = 'CYCLES'
        scene.cycles.device = 'CPU'
        scene.cycles.use_denoising = False
        scene.cycles.use_adaptive_sampling = False
        scene.render.bake.use_clear = True
        scene.render.bake.target = 'IMAGE_TEXTURES'
        scene.render.bake.margin_type = 'EXTEND'
        if scene.world is None:
            scene.world = bpy.data.worlds.new('wasd_world')

    def target(self, choose):
        for m in self.mats:
            node = self.targets[m]
            node.image = choose(m) or self.dummy
            for other in m.node_tree.nodes:
                other.select = False
            node.select = True
            m.node_tree.nodes.active = node

    def bake(self, kind, samples, margin, **settings):
        self.scene.cycles.samples = samples
        self.scene.render.bake.margin = margin
        bpy.ops.object.bake(type=kind, **settings)

    def emit(self, sources, samples, margin):
        """Bake EMIT with each material's surface replaced by an emission of ``sources(m, nodes)``: a socket or a
        color for materials that take part, None for the others."""
        saved = []
        for m in self.mats:
            tree = m.node_tree
            output = _output(m)
            if output is None:
                continue
            value = sources(m, tree)
            if value is None:
                continue
            emission = tree.nodes.new('ShaderNodeEmission')
            if isinstance(value, bpy.types.NodeSocket):
                tree.links.new(value, emission.inputs['Color'])
            else:
                emission.inputs['Color'].default_value = tuple(value)[:3] + (1.0,)
            old = output.inputs['Surface'].links[0].from_socket if output.inputs['Surface'].is_linked else None
            tree.links.new(emission.outputs[0], output.inputs['Surface'])
            saved.append((m, [emission], old, output))
        try:
            self.bake('EMIT', samples, margin)
        finally:
            self.restore(saved)

    def diffuse(self, keep_normal, samples, margin, kind, **settings):
        """Bake ``kind`` with each material's surface replaced by a plain Diffuse BSDF (with its normal input kept
        when ``keep_normal``)."""
        saved = []
        for m in self.mats:
            tree = m.node_tree
            output = _output(m)
            if output is None:
                continue
            principled = _principled(m)
            node = tree.nodes.new('ShaderNodeBsdfDiffuse')
            if keep_normal and principled is not None and principled.inputs['Normal'].is_linked:
                tree.links.new(principled.inputs['Normal'].links[0].from_socket, node.inputs['Normal'])
            old = output.inputs['Surface'].links[0].from_socket if output.inputs['Surface'].is_linked else None
            tree.links.new(node.outputs[0], output.inputs['Surface'])
            saved.append((m, [node], old, output))
        try:
            self.bake(kind, samples, margin, **settings)
        finally:
            self.restore(saved)

    @staticmethod
    def restore(saved):
        for m, nodes, old, output in saved:
            tree = m.node_tree
            if old is not None:
                tree.links.new(old, output.inputs['Surface'])
            for node in nodes:
                tree.nodes.remove(node)

    def remove(self):
        for m, node in self.targets.items():
            if m.name in bpy.data.materials:
                m.node_tree.nodes.remove(node)
        bpy.data.images.remove(self.dummy)
        data = self.joined.data
        bpy.data.objects.remove(self.joined, do_unlink=True)
        bpy.data.meshes.remove(data)
        for ob, hidden in self.hidden:
            ob.hide_render = hidden


def _input(tree, principled, name):
    """The socket feeding a Principled input, or its value."""
    socket = principled.inputs[name]
    if socket.is_linked:
        return socket.links[0].from_socket
    value = socket.default_value
    try:
        return tuple(value)[:3]
    except TypeError:
        return (value, value, value)


def _channels(tree, *values):
    """A color socket whose channels are the given sockets or numbers."""
    combine = tree.nodes.new('ShaderNodeCombineColor')
    for socket, value in zip(combine.inputs, values):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, socket)
        else:
            socket.default_value = float(value[0] if isinstance(value, tuple) else value)
    return combine.outputs[0]


def _masks(baker, baked, size, margin):
    """Bake the presets' crease and edge masks once into one image, and make the materials read them from it."""
    labelled = lambda m, label: [n for n in m.node_tree.nodes if n.label == label]
    users = [m for m in baked if labelled(m, 'wasd_cavity') or labelled(m, 'wasd_edge')]
    if not users:
        return None
    mask = _image('wasd_mask', size, True, True)
    baker.target(lambda m: mask if m in users else None)

    def source(m, tree):
        if m not in users:
            return None
        values = []
        for label in ('wasd_cavity', 'wasd_edge'):
            found = labelled(m, label)
            values.append(found[0].outputs[0] if found else 0.0)
        return _channels(tree, values[0], values[1], 0.0)

    baker.emit(source, 4, margin)
    pixels = _pixels(mask)
    for axis in (0, 1):
        pixels[..., :2] = (np.roll(pixels[..., :2], 1, axis) + 2 * pixels[..., :2] + np.roll(pixels[..., :2], -1, axis)) / 4
    _set_pixels(mask, pixels)
    for m in users:
        tree = m.node_tree
        texture = tree.nodes.new('ShaderNodeTexImage')
        texture.image = mask
        texture.interpolation = 'Linear'
        split = tree.nodes.new('ShaderNodeSeparateColor')
        tree.links.new(texture.outputs[0], split.inputs[0])
        for index, label in enumerate(('wasd_cavity', 'wasd_edge')):
            for node in labelled(m, label):
                for link in list(node.outputs[0].links):
                    if link.to_node.type != 'COMBINE_COLOR':
                        tree.links.new(split.outputs[index], link.to_socket)
    return mask


def _margin_sources(covered, steps):
    """For each texel of a square atlas, the flat index of the baked texel whose shape and material it takes, or -1:
    each texel of ``covered`` (a square boolean array, True where a face baked) takes its own, and each texel that a
    bake's Extend margin of ``steps`` texels fills takes a side neighbor's, growing one texel a step as that margin
    does. Where the margins of two islands meet, the bake's margin mixes the islands' values, and a texel here takes
    one island's."""
    flat = np.arange(covered.size, dtype=np.int32).reshape(covered.shape)
    source = np.where(covered, flat, -1)
    for _ in range(steps):
        grown = source.copy()
        for target, near in ((grown[:, 1:], source[:, :-1]), (grown[:, :-1], source[:, 1:]), (grown[1:], source[:-1]),
                             (grown[:-1], source[1:])):
            take = (target < 0) & (near >= 0)
            target[take] = near[take]
        if np.array_equal(grown, source):
            break
        source = grown
    return source.ravel()


def _texel_maps(baker, baked, size, margin, low, high):
    """What each texel of the atlas belongs to: its shape id and its baked material (the index in ``baked``, -1 for
    none), and, for the texels of tinted shapes, their positions and (when a tint asks) normals in the model. A texel
    of the ``margin`` takes all of these from one texel that a face baked beside it (_margin_sources).
    Returns a dict of flat arrays: ``ids``, ``mats``, and ``texels``, ``points``, ``normals`` (None when unused)."""
    ids_image = _image('wasd_ids', size, True, True)
    baker.target(lambda m: ids_image if m in baked else None)

    def which(m, tree):
        if m not in baked:
            return None
        attribute = tree.nodes.new('ShaderNodeAttribute')
        attribute.attribute_name = 'wasd_id'
        return _channels(tree, attribute.outputs['Fac'], (baked.index(m) + 1) / 1024.0, 0.0)

    # No margin: where the margins of two islands meet, the bake's margin mixes their numbers, and a mix of shapes 5
    # and 7 reads as shape 6.
    baker.emit(which, 1, 0)
    pixels = _pixels(ids_image).reshape(-1, 4)
    ids = np.rint(pixels[:, 0] * 4096.0).astype(np.int32)
    mats = (np.rint(pixels[:, 1] * 1024.0) - 1).astype(np.int32)
    del pixels
    bpy.data.images.remove(ids_image)
    source = _margin_sources((mats >= 0).reshape(size, size), margin)
    reached = source >= 0
    ids = np.where(reached, ids[np.maximum(source, 0)], 0)
    mats = np.where(reached, mats[np.maximum(source, 0)], -1)
    out = {'ids': ids, 'mats': mats, 'texels': None, 'points': None, 'normals': None}
    if not TINTS:
        return out
    tinted = set()
    for entry in TINTS:
        tinted |= entry['shapes']
    texels = np.flatnonzero(np.isin(ids, list(tinted)))
    out['texels'] = texels
    span = np.maximum(high - low, 1e-6)

    def bake_vector(name, vector):
        image = _image(name, size, True, True)
        baker.target(lambda m: image if m in baked else None)
        baker.emit(lambda m, tree: vector(tree) if m in baked else None, 1, 0)
        values = _pixels(image).reshape(-1, 4)[source[texels], :3].copy()
        bpy.data.images.remove(image)
        return values

    def position(tree):
        geometry = tree.nodes.new('ShaderNodeNewGeometry')
        shift = tree.nodes.new('ShaderNodeVectorMath')
        shift.operation = 'SUBTRACT'
        tree.links.new(geometry.outputs['Position'], shift.inputs[0])
        shift.inputs[1].default_value = tuple(low)
        scale = tree.nodes.new('ShaderNodeVectorMath')
        scale.operation = 'MULTIPLY'
        tree.links.new(shift.outputs[0], scale.inputs[0])
        scale.inputs[1].default_value = tuple(1.0 / span)
        return scale.outputs[0]

    def normal(tree):
        geometry = tree.nodes.new('ShaderNodeNewGeometry')
        half = tree.nodes.new('ShaderNodeVectorMath')
        half.operation = 'MULTIPLY_ADD'
        tree.links.new(geometry.outputs['Normal'], half.inputs[0])
        half.inputs[1].default_value = (0.5, 0.5, 0.5)
        half.inputs[2].default_value = (0.5, 0.5, 0.5)
        return half.outputs[0]

    out['points'] = bake_vector('wasd_position', position) * span.astype(np.float32) + low.astype(np.float32)
    if any(callable(e['where']) and takes_normals(e['where']) for e in TINTS):
        n = bake_vector('wasd_normal', normal) * 2.0 - 1.0
        out['normals'] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
    return out


TINT_CHUNK = 262144
"""Texels whose tint masks are computed at once, which bounds the memory a mask's arithmetic takes."""

OCCLUDED = (0.85, 0.35)
"""Crease shading values between which a tint with where='occluded' fades in: none on open surfaces at 0.85, full in
hollows at 0.35 and below."""


def _apply_tints(color, maps, ao):
    """Blend each tint's color into the linear color image (N x 4) where its mask says, on the texels of its
    shapes. ``ao`` is the crease shading per texel (N), which where='occluded' reads."""
    texels, points, normals = maps['texels'], maps['points'], maps['normals']
    ids = maps['ids'][texels]
    for entry in TINTS:
        chosen = np.flatnonzero(np.isin(ids, list(entry['shapes'])))
        m = np.asarray(entry['matrix'], np.float32)
        tone = np.asarray(entry['color'], np.float32)
        where = entry['where']
        for start in range(0, len(chosen), TINT_CHUNK):
            pick = chosen[start:start + TINT_CHUNK]
            rows = texels[pick]
            if where is None:
                amount = np.full(len(pick), entry['amount'], np.float32)
            elif where == 'occluded':
                low, high = OCCLUDED[1], OCCLUDED[0]
                t = np.clip((high - ao[rows]) / (high - low), 0.0, 1.0)
                amount = (t * t * (3 - 2 * t)).astype(np.float32) * entry['amount']
            else:
                q = points[pick] @ m[:3, :3].T + m[:3, 3]
                facing = None
                if normals is not None:
                    facing = normals[pick] @ m[:3, :3].T
                    facing /= np.maximum(np.linalg.norm(facing, axis=1, keepdims=True), 1e-6)
                amount = common.call_where(where, q, facing, 'tint').astype(np.float32) * entry['amount']
            amount = np.clip(amount, 0.0, 1.0)[:, None]
            color[rows, :3] = color[rows, :3] * (1 - amount) + tone * amount


PROBE_METERS = 2.0
"""Edge of each square of the probe that measures a pattern, in meters at ``scale`` 1; a larger ``scale`` shrinks the
squares with the pattern."""

PROBE_SIDE = 4
"""Squares along each edge of the probe that measures a pattern: PROBE_SIDE**2 squares with piece tones spread evenly
from 0 to 1."""

PROBE_TEXELS = 16
"""Texels along the edge of each square of the probe."""

PROBE_BLACK = 1e-4
"""The largest channel at the ``TONE_PEAK`` quantile of a material's squares of the probe below which they count as
black, as they bake for a material that reads an attribute that only the model's meshes have: they measure nothing, so
the pattern is measured on another of its materials, or else not brightened."""


def _unmasked(m):
    """A copy of ``m`` whose crease and edge masks read 0, as they do on a flat open surface, so that its wear and dirt
    show nowhere."""
    copy = m.copy()
    tree = copy.node_tree
    zero = tree.nodes.new('ShaderNodeValue')
    zero.outputs[0].default_value = 0.0
    for node in [n for n in tree.nodes if n.label in ('wasd_cavity', 'wasd_edge')]:
        for link in list(node.outputs[0].links):
            tree.links.new(zero.outputs[0], link.to_socket)
    return copy


def _probe(scene, meshes, chosen):
    """The linear colors (N x 3) that each material of ``chosen``, a list of (pattern_key, material) pairs, bakes on
    its own PROBE_SIDE**2 squares of a flat, upward-facing probe, PROBE_METERS over the pattern's scale on a side, with
    piece tones spread evenly from 0 to 1 and wear and dirt masked off. The model's meshes are hidden from the bake,
    which must come before _masks rewires the masks; afterwards, also when the bake fails, they render as before, and
    the probe's object, mesh, image, and material copies are gone."""
    per_row = math.ceil(math.sqrt(len(chosen)))
    side = PROBE_SIDE * PROBE_TEXELS
    edge = per_row * side
    verts, faces, uvs, index, tones = [], [], [], [], []
    for k, (key, _) in enumerate(chosen):
        length = PROBE_METERS / float(json.loads(key)['scale'])
        u0, v0 = (k % per_row) * side, (k // per_row) * side
        for j in range(PROBE_SIDE * PROBE_SIDE):
            row, col = divmod(j, PROBE_SIDE)
            x, y = col * length, row * length
            start = len(verts)
            verts += [(x, y, 0.0), (x + length, y, 0.0), (x + length, y + length, 0.0), (x, y + length, 0.0)]
            faces.append((start, start + 1, start + 2, start + 3))
            u, v = u0 + col * PROBE_TEXELS, v0 + row * PROBE_TEXELS
            uvs += [(u, v), (u + PROBE_TEXELS, v), (u + PROBE_TEXELS, v + PROBE_TEXELS), (u, v + PROBE_TEXELS)]
            index.append(k)
            tones.append((j + 0.5) / PROBE_SIDE ** 2)
    me = bpy.data.meshes.new('wasd_probe')
    me.from_pydata(verts, [], faces)
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', (np.asarray(uvs, np.float32) / edge).ravel())
    for _, m in chosen:
        me.materials.append(_unmasked(m))
    me.polygons.foreach_set('material_index', np.asarray(index, np.int32))
    common.face_floats(me, TONE, tones)
    me.update()
    probe = bpy.data.objects.new('wasd_probe', me)
    scene.collection.objects.link(probe)
    image = _image('wasd_probe', edge, False, True)
    hidden = [(ob, ob.hide_render) for ob in meshes]
    try:
        for ob in meshes:
            ob.hide_render = True
        baker = Baker(scene, [probe], list(me.materials))
        try:
            baker.target(lambda m: image)
            baker.emit(lambda m, tree: _input(tree, _principled(m), 'Base Color'), 1, 0)
        finally:
            baker.remove()
        pixels = _pixels(image)[..., :3]
    finally:
        for ob, was in hidden:
            ob.hide_render = was
        copies = list(me.materials)
        bpy.data.objects.remove(probe, do_unlink=True)
        bpy.data.meshes.remove(me)
        bpy.data.images.remove(image)
        for m in copies:
            bpy.data.materials.remove(m)
        bpy.context.view_layer.update()
    blocks = []
    for k in range(len(chosen)):
        u0, v0 = (k % per_row) * side, (k // per_row) * side
        blocks.append(pixels[v0:v0 + side, u0:u0 + side].reshape(-1, 3))
    return blocks


def _pattern_gains(scene, meshes, baked):
    """The factor by which the finishing step brightens each material of ``baked``, after a 1 for the texels of no
    material: for a material that material() made and that has a Principled BSDF, plan.tone_gain of its pattern toward
    materials.middle_luminance, measured once for all such materials with the same materials.PATTERN arguments: on the
    _probe of the first of them, or, when its squares bake black (below ``PROBE_BLACK``), of the first of the others
    whose squares do not, all probed in one more bake. 1 for the other materials, and for a pattern whose materials all
    bake black, since nothing was measured."""
    keys = [materials.pattern_key(m) if _principled(m) is not None else None for m in baked]
    patterns = {}
    for m, key in zip(baked, keys):
        if key is not None:
            patterns.setdefault(key, []).append(m)
    weights = np.asarray(LUMINANCE, np.float32)
    gains = {}

    def measure(chosen):
        for (key, _), texels in zip(chosen, _probe(scene, meshes, chosen)):
            peak = float(np.quantile(texels.max(axis=1), TONE_PEAK))
            if key not in gains and peak >= PROBE_BLACK:
                gains[key] = tone_gain(float((texels @ weights).mean()), materials.middle_luminance(key), peak)

    if patterns:
        measure([(key, patterns[key][0]) for key in sorted(patterns)])
    others = [(key, m) for key in sorted(patterns) if key not in gains for m in patterns[key][1:]]
    if others:
        measure(others)
    return [1.0] + [gains.get(key, 1.0) for key in keys]


def _brighten(color, mats, gains, band):
    """Multiply the texels of each material in the linear color image (N x 4) by its factor in ``gains`` (from
    _pattern_gains; ``mats`` is each texel's index in ``gains`` minus 1), with channels stopping at 1. Works through
    ``band`` texels at a time."""
    gain = np.asarray(gains, np.float32)
    if not (gain > 1.0).any():
        return
    for start in range(0, len(color), band):
        rows = color[start:start + band, :3]
        lift = gain[np.clip(mats[start:start + band] + 1, 0, len(gain) - 1)]
        brighter = lift > 1.0
        rows[brighter] = np.minimum(rows[brighter] * lift[brighter, None], 1.0)


def _soften(values):
    """A 3 x 3 binomial blur of a square image, with the border texels repeated: the crease shading is baked with
    few samples at half size, and this takes out most of their grain before it is scaled up."""
    for axis in (0, 1):
        padded = np.pad(values, [(1, 1) if a == axis else (0, 0) for a in (0, 1)], mode='edge')
        if axis == 0:
            values = (padded[:-2] + 2 * padded[1:-1] + padded[2:]) / 4
        else:
            values = (padded[:, :-2] + 2 * padded[:, 1:-1] + padded[:, 2:]) / 4
    return values


def _upsample(values, size):
    """A square image of ``size`` from a smaller square one, by linear interpolation between texel centers."""
    if values.shape[0] == size:
        return values
    scale = values.shape[0] / size
    x = np.clip((np.arange(size, dtype=np.float32) + 0.5) * scale - 0.5, 0, values.shape[0] - 1)
    i0 = np.floor(x).astype(np.int32)
    i1 = np.minimum(i0 + 1, values.shape[0] - 1)
    w = (x - i0)[:, None]
    rows = values[i0] * (1 - w) + values[i1] * w
    return rows[:, i0] * (1 - w.T) + rows[:, i1] * w.T


def _shrink_photos(density):
    """Scale the photo sets that the presets project down to about ``PHOTO_DETAIL`` texels per atlas texel (a power
    of two), so that a bake that samples each texel once does not alias their fine detail into speckle."""
    for image in bpy.data.images:
        repeat = image.get('wasd_photo')
        if not repeat or not image.has_data and not image.filepath:
            continue
        width, height = image.size
        if not width:
            continue
        wanted = PHOTO_DETAIL * density * float(repeat)
        edge = 64
        while edge < wanted:
            edge *= 2
        if edge < width:
            image.scale(edge, max(1, round(height * edge / width)))


def _jpeg(folder, name, pixels, noncolor):
    """An image named ``name`` read from a JPEG file of ``pixels`` (display values, row 0 at the bottom) written in
    ``folder``, which the .glb then carries as that JPEG."""
    size = pixels.shape[0]
    image = _image(name, size, noncolor)
    _set_pixels(image, pixels)
    path = os.path.join(folder, f'{name}.jpg')
    image.file_format = 'JPEG'
    image.save(filepath=path, quality=JPEG_QUALITY)
    bpy.data.images.remove(image)
    image = bpy.data.images.load(path)
    image.name = name
    if noncolor:
        image.colorspace_settings.name = 'Non-Color'
    return image


# ---------------------------------------------------------------- final materials

SUFFIX = re.compile(r'\.\d{3}$')


def _export_name(m):
    """The name under which the .glb keeps the faces of ``m`` as a material of their own, or None when they join the
    model's material: a material made with ``name=`` or renamed by the script keeps that name, without the number
    Blender adds to a repeated name; a copy turned for grain keeps its source's."""
    source = m.get('wasd_source') or m
    auto = source.get('wasd_auto_name')
    if auto is not None and source.name == auto:
        return None
    return SUFFIX.sub('', source.name) or None


def _final_material(name, color, orm, normal):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    tree.nodes.clear()
    principled = tree.nodes.new('ShaderNodeBsdfPrincipled')
    output = tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(principled.outputs[0], output.inputs[0])
    texture = tree.nodes.new('ShaderNodeTexImage')
    texture.image = color
    tree.links.new(texture.outputs['Color'], principled.inputs['Base Color'])
    packed = tree.nodes.new('ShaderNodeTexImage')
    packed.image = orm
    split = tree.nodes.new('ShaderNodeSeparateColor')
    tree.links.new(packed.outputs['Color'], split.inputs[0])
    tree.links.new(split.outputs[1], principled.inputs['Roughness'])
    tree.links.new(split.outputs[2], principled.inputs['Metallic'])
    bumps = tree.nodes.new('ShaderNodeTexImage')
    bumps.image = normal
    normal_map = tree.nodes.new('ShaderNodeNormalMap')
    tree.links.new(bumps.outputs['Color'], normal_map.inputs['Color'])
    tree.links.new(normal_map.outputs[0], principled.inputs['Normal'])
    m.use_backface_culling = True
    return m


def _final_glow(name, color, emission, strength, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    tree.nodes.clear()
    principled = tree.nodes.new('ShaderNodeBsdfPrincipled')
    output = tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(principled.outputs[0], output.inputs[0])
    base = tree.nodes.new('ShaderNodeTexImage')
    base.image = color
    tree.links.new(base.outputs['Color'], principled.inputs['Base Color'])
    glow = tree.nodes.new('ShaderNodeTexImage')
    glow.image = emission
    tree.links.new(glow.outputs['Color'], principled.inputs['Emission Color'])
    principled.inputs['Emission Strength'].default_value = float(strength)
    principled.inputs['Roughness'].default_value = float(rough)
    m.use_backface_culling = True
    return m


def _replace_materials(meshes, final):
    for ob in meshes:
        me = ob.data
        index = np.zeros(len(me.polygons), np.int32)
        me.polygons.foreach_get('material_index', index)
        new, remap = [], []
        for m in me.materials:
            f = final.get(m, m)
            if f not in new:
                new.append(f)
            remap.append(new.index(f))
        if remap:
            index = np.array(remap, np.int32)[np.minimum(index, len(remap) - 1)]
        me.materials.clear()
        for f in new:
            me.materials.append(f)
        if len(me.polygons):
            me.polygons.foreach_set('material_index', index)
        me.update()


# ---------------------------------------------------------------- measure and write

def _world_bounds(objects):
    low, high = np.full(3, np.inf), np.full(3, -np.inf)
    for ob in objects:
        if len(ob.data.vertices):
            p = common.world_points(ob)
            low, high = np.minimum(low, p.min(axis=0)), np.maximum(high, p.max(axis=0))
    return low, high


def _box_distance(point, low, high):
    return float(np.linalg.norm(np.maximum(np.maximum(low - point, 0), point - high)))


def _commit(pairs):
    """Move each finished work file to its destination, all or none: every file is first copied beside its
    destination, then each replaces its destination; when one step fails, the destinations already replaced get
    their old files back (or are removed) and the error is raised. A destination given twice, by the same path or by
    another path to the same file, such as its name in another case where the file system ignores case, gets the
    last of its files, once."""
    tag = f'.wasd-{os.getpid()}'
    staged = []
    seen = set()
    try:
        for source, destination in pairs:
            os.makedirs(os.path.dirname(destination), exist_ok=True)
            temporary = destination + tag + '.part'
            shutil.copyfile(source, temporary)
            # Two paths to one destination name one temporary file, which this copy has just overwritten. Where a file
            # system gives no file number (0, as some Windows file systems do), the path tells the files apart.
            made = os.stat(temporary)
            identity = (made.st_dev, made.st_ino) if made.st_ino else os.path.normcase(os.path.abspath(temporary))
            if identity in seen:
                continue
            seen.add(identity)
            staged.append((temporary, destination))
    except BaseException:
        for temporary, _ in staged:
            if os.path.exists(temporary):
                os.remove(temporary)
        raise
    done = []
    try:
        for temporary, destination in staged:
            backup = None
            if os.path.exists(destination):
                backup = destination + tag + '.old'
                os.replace(destination, backup)
            done.append((destination, backup))
            os.replace(temporary, destination)
    except BaseException:
        for destination, backup in reversed(done):
            if backup is not None and os.path.exists(backup):
                os.replace(backup, destination)
            elif backup is None and os.path.exists(destination):
                os.remove(destination)
        for temporary, _ in staged:
            if os.path.exists(temporary):
                os.remove(temporary)
        raise
    # Every file is in place now: an old file that cannot be removed stays beside its replacement rather than turning
    # the finished model into a failure.
    for _, backup in done:
        if backup is not None:
            try:
                os.remove(backup)
            except OSError:
                pass


def _refuse_rigs(scene):
    """Refuse a scene with an armature: finishing applies every modifier, so a skinned mesh would freeze in its
    current pose and the .glb would carry a skin that moves nothing."""
    for ob in scene.objects:
        skinned = ob.type == 'MESH' and (any(m.type == 'ARMATURE' for m in ob.modifiers) or
                                         (ob.parent is not None and ob.parent.type == 'ARMATURE'))
        if ob.type == 'ARMATURE' or skinned:
            raise RuntimeError(f'finish: {ob.name} is an armature or skinned to one, and finishing would freeze the '
                               'model in its current pose. Finish the model without the rig first; then rig the '
                               'finished .blend in a session and export it with export_gltf.')


def _startup_cube(scene):
    """Blender's default Cube when the scene still has it as Blender made it: an execute_python session starts with
    Blender's default scene, whose Cube is no part of the model. None otherwise."""
    ob = scene.objects.get('Cube')
    if (ob is None or ob.type != 'MESH' or ob.parent is not None or ob.children or len(ob.modifiers) or ob.keys() or
            not np.allclose(np.array(ob.matrix_world), np.eye(4))):
        return None
    me = ob.data
    if (me.name != 'Cube' or len(me.vertices) != 8 or len(me.polygons) != 6 or me.attributes.get(SHAPE) is not None or
            [m.name if m else None for m in me.materials] != ['Material']):
        return None
    points = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', points)
    return ob if np.allclose(np.abs(points), 1.0) else None


def _clear(scene):
    """Remove the finished model from the scene and the data nothing uses any more, so that the next model in an
    execute_python session starts empty, as each build_models script does."""
    for ob in list(scene.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    common.reset()


def _name_no_folder():
    """Take the folders of this computer out of what the .blend is saved with, since build_models' uploads carry it off
    the computer: the temporary work folder, in the names of the packed images' files, and the user's home folder,
    where Blender starts its file browser. Both then name the .blend's own folder."""
    def put(holder, field, path):
        # Blender saves the whole of a text field, with what a longer text left behind the end of a shorter one.
        setattr(holder, field, path[:1] * 4096)
        setattr(holder, field, path)

    for image in bpy.data.images:
        if image.packed_file and image.filepath_raw:
            put(image, 'filepath_raw', f'//{bpy.path.basename(image.filepath_raw)}')
        for packed in image.packed_files:
            if packed.filepath:
                put(packed, 'filepath', f'//{bpy.path.basename(packed.filepath)}')
    for screen in bpy.data.screens:
        for area in screen.areas:
            for space in area.spaces:
                if space.type == 'FILE_BROWSER' and space.params is not None:
                    put(space.params, 'directory', b'//')


# ---------------------------------------------------------------- the step

def _keep_changed(glb, blend, reports_to, replace):
    """Raise FileExistsError when ``finish`` must not write its files, as ``report.refusal`` decides."""
    message = reports.refusal(glb, blend, reports_to, replace, common.blend_holdings)
    if message is not None:
        raise FileExistsError(message)


def finish(glb, blend=None, picture=None, edge=384, report=None, replace=True):
    """Finish the current scene as one model: bake, export ``glb``, save ``blend``, render a picture of four views
    into ``picture`` (a .png or .jpg file; each view ``edge`` pixels), and write the measurements as JSON to
    ``report`` (a path or a list of paths), each when given, all or none of them; returns the measurements in Godot's
    axes. Blender's default Cube, while the scene still has it as Blender made it, is left out. The scene is empty
    afterwards. It writes nothing and raises FileExistsError when a file at ``report`` holds anything but measurements,
    or, with ``replace=False``, when the .glb or .blend is not the one that the measurements at ``report`` show it
    wrote, such as a .blend rigged since. build_models calls it after each script; call it yourself only in an
    execute_python session."""
    started = common.STATE.get('started') or time.time()
    reports_to = list(report) if isinstance(report, (list, tuple)) else [] if report is None else [report]
    files = [(glb, ('.glb',)), (blend, ('.blend',)), (picture, ('.png', '.jpg'))] + [(r, ('.json',)) for r in reports_to]
    for path, extensions in files:
        if path is None:
            continue
        if not isinstance(path, str) or not os.path.isabs(path) or not path.lower().endswith(extensions):
            raise ValueError(f'finish: {path!r} must be an absolute path ending in {" or ".join(extensions)}')
        if os.path.isdir(path):
            raise ValueError(f'finish: {path} is a folder: give the path of a file')
    if picture is not None:
        edge = whole(edge, 'finish: edge', 64)
    _keep_changed(glb, blend, reports_to, replace)
    scene = bpy.context.scene
    common.set_threads(scene)
    name = OPT.get('name') or os.path.splitext(os.path.basename(glb))[0]
    notes = []
    if bpy.context.object is not None and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    _refuse_rigs(scene)
    cube = _startup_cube(scene)
    if cube is not None:
        mesh, material = cube.data, cube.data.materials[0]
        bpy.data.objects.remove(cube, do_unlink=True)
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
        if material.users == 0:
            bpy.data.materials.remove(material)
        notes.append("Left out Blender's default Cube, which the scene still had as Blender made it.")
    _convert(scene)
    objs = [ob for ob in scene.objects if ob.type in ('MESH', 'EMPTY')]
    for ob in objs:
        if ob.type == 'MESH':
            common.apply_modifiers(ob)
    meshes = [ob for ob in objs if ob.type == 'MESH' and not is_collision(ob) and len(ob.data.polygons)]
    collisions = [ob for ob in objs if ob.type == 'MESH' and is_collision(ob)]
    if not meshes:
        raise RuntimeError('finish: the scene has no mesh with faces: make the model with box(), cylinder(), blob() '
                           'and the other shapes before the script ends.')
    _normalize(objs)

    # Faces nothing can see, then the triangle budget.
    low0, high0 = _world_bounds(meshes)
    culled = 0
    if OPT['cull']:
        reach = max(0.015, 0.02 * float(np.linalg.norm(high0 - low0)))
        for ob in meshes:
            culled += _cull(ob, reach)
        meshes = [ob for ob in meshes if len(ob.data.polygons)]
        if not meshes:
            raise RuntimeError('finish: every face was hidden inside another: set options(cull=False)')
    spikes = _thin_tufts(meshes, OPT['tris'])
    tuft_shapes = set()
    for ob in meshes:
        keep = common.read_face_ints(ob.data, KEEP).astype(bool)
        if keep.any():
            tuft_shapes |= set(np.unique(common.read_face_ints(ob.data, SHAPE)[keep]).tolist())
    before, after = _budget(meshes, OPT['tris'])
    for ob in meshes:
        _weighted_normals(ob)

    # Materials and helper attributes.
    for ob in meshes:
        me = ob.data
        common.drop_unused_slots(me)
        if not [m for m in me.materials if m]:
            me.materials.clear()
            me.materials.append(materials.material('plain'))
            notes.append(f'{ob.name} has no material, so it was baked plain grey: give its shapes mat=material(...).')
        elif None in list(me.materials):
            plain = materials.material('plain')
            for i, m in enumerate(me.materials):
                if m is None:
                    me.materials[i] = plain
        if me.attributes.get(SHAPE) is None:
            common.face_ints(me, SHAPE, np.full(len(me.polygons), common.new_shape_id(), np.int32))
        if me.attributes.get(TONE) is None:
            common.face_floats(me, TONE, np.full(len(me.polygons), common.name_tone(ob.name), np.float32))
        common.face_floats(me, 'wasd_id', common.read_face_ints(me, SHAPE).astype(np.float32) / 4096.0)
        while len(me.uv_layers):
            me.uv_layers.remove(me.uv_layers[0])
        me.uv_layers.new(name='UVMap')
    for ob in collisions:
        ob.data.materials.clear()
        ob.hide_render = True
    mats = []
    for ob in meshes:
        for m in ob.data.materials:
            if m is not None and m not in mats:
                mats.append(m)
    # What each source material is called in the .glb and what colors it asked for, read before a material that
    # options(tile=...) made stale is made again.
    about = {}
    for m in mats:
        if not m.use_nodes:
            m.use_nodes = True
        about[m] = {'export': _export_name(m), 'kind': m.get('wasd_kind') or 'custom',
                    'asked': json.loads(m['wasd_asked']) if 'wasd_asked' in m else []}
    for m in list(mats):
        again = materials.remake(m) if _kind(m) == 'bake' else None
        if again is not None:
            m.user_remap(again)
            about[again] = about.pop(m)
            mats[mats.index(m)] = again
            bpy.data.materials.remove(m)
    baked = [m for m in mats if _kind(m) == 'bake']
    glows = [m for m in mats if _kind(m) == 'glow']
    flats = [m for m in mats if _kind(m) == 'flat']

    # UV layout: one atlas for every baked face, one square for each glow material.
    overlapped, crowded = 0, set()
    size = 0
    density = 0.0
    if baked:
        surface = sum(_face_areas(ob, lambda m: _kind(m) == 'bake') for ob in meshes)
        guess = atlas_size(0.55, max(surface, 1e-6), OPT['density'], OPT['atlas'], OPT['max_atlas'])
        count, shapes = _unwrap(meshes, lambda m: _kind(m) == 'bake', min(0.01, max(0.0015, 4.0 / guess)))
        overlapped += count
        crowded |= shapes
        surface, uv_area = _areas(meshes, lambda m: _kind(m) == 'bake')
        size = atlas_size(uv_area, surface, OPT['density'], OPT['atlas'], OPT['max_atlas'])
        density = pixels_per_meter(uv_area, surface, size)
        _shrink_photos(density)
    for g in glows:
        count, shapes = _unwrap(meshes, lambda m, g=g: m == g, GLOW_MARGIN)
        overlapped += count
        crowded |= shapes
    if overlapped:
        notes.append(reports.overlap_note(overlapped, [common.SHAPE_NAMES.get(i, '') for i in sorted(crowded)]))
    gains = _pattern_gains(scene, meshes, baked) if baked else [1.0]

    # Copies of the model one period away during the bakes, so creases and shading continue across a tile's seam.
    neighbors = []
    tile = OPT.get('tile')
    if tile:
        offsets = []
        if tile[0]:
            offsets += [(tile[0], 0, 0), (-tile[0], 0, 0)]
        if len(tile) > 1 and tile[1]:
            offsets += [(0, tile[1], 0), (0, -tile[1], 0)]
        seams = [(axis, low0[axis], high0[axis]) for axis in range(2) if axis < len(tile) and tile[axis]]
        for ob in meshes:
            data = _neighbor_mesh(ob, seams)
            for offset in offsets:
                c = bpy.data.objects.new(f'wasd_neighbor_{ob.name}', data)
                scene.collection.objects.link(c)
                c.matrix_world = Matrix.Translation(offset) @ ob.matrix_world
                neighbors.append(c)
    work = tempfile.mkdtemp(prefix='wasd_model_')
    try:
        baker = Baker(scene, meshes, mats)
        images = {}
        glow_size = OPT['glow_size']
        glow_images = {g: {'color': _image(f'{name}_{g.name}_color', glow_size, False),
                           'emission': _image(f'{name}_{g.name}_emission', glow_size, False)} for g in glows}
        margin = max(4, size // 128) if size else 4
        maps = None
        try:
            half = max(256, size // 2) if size else 0
            if baked:
                _masks(baker, baked, half, max(4, half // 128))
                maps = _texel_maps(baker, baked, size, margin, low0, high0)
                images['color'] = _image(f'{name}_color_linear', size, False, True)
            baker.target(lambda m: images.get('color') if m in baked else glow_images[m]['color'] if m in glows
                         else None)
            baker.emit(lambda m, tree: _input(tree, _principled(m), 'Base Color') if _principled(m) else None, 1,
                       margin)
            if glows:
                baker.target(lambda m: glow_images[m]['emission'] if m in glows else None)
                baker.emit(lambda m, tree: _input(tree, _principled(m), 'Emission Color')
                           if m in glows and _principled(m) else None, 1, max(4, glow_size // 64))
            if baked:
                images['rm'] = _image(f'{name}_rm', size, True, True)
                baker.target(lambda m: images['rm'] if m in baked else None)
                baker.emit(lambda m, tree: _channels(tree, 0.0, _input(tree, _principled(m), 'Roughness'),
                                                     _input(tree, _principled(m), 'Metallic'))
                           if m in baked and _principled(m) else (0.0, 0.8, 0.0) if m in baked else None, 1, margin)
                images['normal'] = _image(f'{name}_normal', size, True)
                baker.target(lambda m: images['normal'] if m in baked else None)
                baker.diffuse(True, 1, margin, 'NORMAL', normal_space='TANGENT')
                images['ao'] = _image(f'{name}_ao', half, True, True)
                baker.target(lambda m: images['ao'] if m in baked else None)
                largest = float(np.max(high0 - low0))
                scene.world.light_settings.distance = min(0.5, max(0.05, 0.15 * largest))
                baker.diffuse(False, 16, max(4, half // 128), 'AO')
        finally:
            baker.remove()
            for c in neighbors:
                data = c.data
                bpy.data.objects.remove(c, do_unlink=True)
                if data.users == 0:
                    bpy.data.meshes.remove(data)

        # Compose in linear light: each material's color brightened by its pattern's factor, then the tints over it,
        # then the crease shading; then the 8-bit images the game reads.
        final = {}
        textures = []
        colors = {}
        if baked:
            linear = images.pop('color')
            color = _pixels(linear).reshape(-1, 4)
            bpy.data.images.remove(linear)
            ao = _upsample(_soften(np.clip(_pixels(images['ao'])[..., 0], 0, 1)), size).astype(np.float32)
            bpy.data.images.remove(images.pop('ao'))
            if tuft_shapes:
                coat = np.isin(maps['ids'], sorted(tuft_shapes)).reshape(ao.shape)
                ao[coat] = 1.0 - (1.0 - ao[coat]) * TUFT_AO
            band = 256 * size
            _brighten(color, maps['mats'], gains, band)
            if TINTS:
                _apply_tints(color, maps, ao.ravel())
            k = float(OPT['ao'])
            sums = np.zeros((len(baked) + 1, 4))
            for start in range(0, len(color), band):
                rows = color[start:start + band]
                rows[:, :3] *= (1 - k + k * ao.ravel()[start:start + band])[:, None]
                which = maps['mats'][start:start + band] + 1
                for c in range(3):
                    sums[:, c] += np.bincount(np.clip(which, 0, len(baked)), weights=rows[:, c],
                                              minlength=len(baked) + 1)
                sums[:, 3] += np.bincount(np.clip(which, 0, len(baked)), minlength=len(baked) + 1)
                rows[:, :3] = _to_srgb(rows[:, :3])
            color[:, 3] = 1.0
            for i, m in enumerate(baked):
                if sums[i + 1, 3] > 0:
                    colors[m] = (sums[i + 1, :3] / sums[i + 1, 3], sums[i + 1, 3])
            atlas = _jpeg(work, f'{name}_color', color.reshape(size, size, 4), False)
            del color, maps
            orm = _pixels(images['rm'])
            bpy.data.images.remove(images.pop('rm'))
            orm[..., 0] = ao
            np.clip(orm[..., 1], 0.02, 1, out=orm[..., 1])
            np.clip(orm[..., 2], 0, 1, out=orm[..., 2])
            orm[..., 3] = 1.0
            packed = _jpeg(work, f'{name}_roughness_metallic', orm, True)
            del orm, ao
            groups = {}
            for m in baked:
                export = about[m]['export']
                key = None if export in (None, name) else export
                if key not in groups:
                    groups[key] = _final_material(f'wasd_final_{len(groups)}', atlas, packed, images['normal'])
                final[m] = groups[key]
            textures.append({'name': name, 'size': size, 'maps': ['color', 'normal', 'roughness+metallic'],
                             'pixels_per_meter': int(round(density))})
        for g in glows:
            principled = _principled(g)
            strength = float(g.get('strength', principled.inputs['Emission Strength'].default_value
                                   if principled else 1))
            rough = (principled.inputs['Roughness'].default_value
                     if principled and not principled.inputs['Roughness'].is_linked else 0.6)
            final[g] = _final_glow(f'wasd_final_{g.name}', glow_images[g]['color'], glow_images[g]['emission'],
                                   strength, rough)
            textures.append({'name': SUFFIX.sub('', g.name), 'size': glow_size, 'maps': ['color', 'emission'],
                             'strength': round(strength, 2)})
        _replace_materials(meshes, final)
        names = {}
        for m, f in final.items():
            if m in glows:
                names[f] = SUFFIX.sub('', m.name)
            else:
                export = about[m]['export']
                names[f] = name if export in (None, name) else export
        material_rows = ([{'name': n, 'kind': 'atlas'} for n in dict.fromkeys(names[final[m]] for m in baked)] +
                         [{'name': names[final[g]], 'kind': 'glow'} for g in glows] +
                         [{'name': f.name, 'kind': 'flat'} for f in flats])
        color_rows = {}
        for m, (linear, texels) in colors.items():
            info = about[m]
            key = (names[final[m]], info['kind'], tuple(info['asked']))
            total, count = color_rows.get(key, (np.zeros(3), 0.0))
            color_rows[key] = (total + linear * texels, count + texels)
        for m in baked + glows:
            bpy.data.materials.remove(m)
        for m in list(bpy.data.materials):
            if m.users == 0:
                bpy.data.materials.remove(m)
        for f, wanted in names.items():
            f.name = wanted
        for key in ('color', 'rm', 'ao'):
            if key in images:
                bpy.data.images.remove(images.pop(key))
        for image in list(bpy.data.images):
            if image.name.startswith('wasd_mask'):
                bpy.data.images.remove(image)
        for ob in meshes + collisions:
            for attribute in HELPERS:
                if ob.data.attributes.get(attribute) is not None:
                    ob.data.attributes.remove(ob.data.attributes[attribute])
        for m in bpy.data.materials:
            m.use_backface_culling = True
            for key in [key for key in m.keys() if key.startswith('wasd') or key == 'strength']:
                del m[key]
        for image in list(bpy.data.images):
            if image.users == 0:
                bpy.data.images.remove(image)
            else:
                for key in [key for key in image.keys() if key.startswith('wasd')]:
                    del image[key]
        moving = {ob.name for ob in objs if ob.get('wasd_part')}
        for ob in objs:
            for key in PROPS:
                if key in ob:
                    del ob[key]
                if ob.type == 'MESH' and key in ob.data:
                    del ob.data[key]

        # Export and save into the work folder; the files move into place only when everything has worked.
        for ob in collisions:
            ob.hide_render = False
        work_glb = os.path.join(work, 'model.glb')
        bpy.ops.export_scene.gltf(filepath=work_glb, export_format='GLB', use_selection=False, export_apply=True,
                                  export_yup=True, export_animations=bool(bpy.data.actions), export_extras=True,
                                  export_cameras=False, export_lights=False, export_image_format='AUTO',
                                  export_image_quality=JPEG_QUALITY)
        outputs = [(work_glb, glb)]
        if blend:
            for image in bpy.data.images:
                if image.has_data and not image.packed_file and image.size[0] > 0:
                    image.pack()
            _name_no_folder()
            work_blend = os.path.join(work, 'model.blend')
            bpy.ops.wm.save_as_mainfile(filepath=work_blend, compress=True, copy=True)
            outputs.append((work_blend, blend))

        # Measure in Godot's axes.
        low, high = _world_bounds(meshes)
        parts, empties = [], []
        triangles = 0
        for ob in meshes:
            count = _triangles(ob)
            triangles += count
            parts.append({'name': ob.name, 'parent': ob.parent.name if ob.parent else None,
                          'pivot': tuple(ob.matrix_world.translation), 'triangles': count})
            p = common.world_points(ob)
            if len(p) and ob.name in moving:
                notes.append(reports.pivot_note(ob.name, _box_distance(np.array(ob.matrix_world.translation),
                                                                      p.min(axis=0), p.max(axis=0)),
                                               float(np.max(p.max(axis=0) - p.min(axis=0)))))
        for ob in objs:
            if ob.type == 'EMPTY':
                empties.append({'name': ob.name, 'parent': ob.parent.name if ob.parent else None,
                                'position': tuple(ob.matrix_world.translation)})
        boxes = []
        for ob in collisions:
            c_low, c_high = _world_bounds([ob])
            if np.all(np.isfinite(c_low)):
                boxes.append({'name': ob.name, 'low': c_low, 'high': c_high})
        size_godot = reports.size_of(low, high)
        notes.append(reports.ground_note(float(low[2])))
        notes.append(reports.size_note(size_godot))
        notes.extend(reports.name_notes([ob.name for ob in objs]))
        notes.append(reports.triangle_note(before, after, OPT['tris']))
        notes.append(reports.tuft_note(*spikes, OPT['tris']))
        if baked:
            notes.append(reports.detail_note(density, OPT['density'], size, OPT['max_atlas']))
        notes.extend(reports.tile_notes(size_godot, tile))
        if culled:
            notes.append(f'Removed {reports.thousands(culled)} faces that nothing can see; options(cull=False) keeps '
                         'them.')
        notes.append(reports.glb_note(os.path.getsize(work_glb), size, OPT['density']))
        if blend:
            notes.append(reports.gdignore_note(blend))
        color_list = [{'material': key[0], 'kind': key[1], 'asked': list(key[2]),
                       'baked': srgb_hex(total / max(count, 1e-9))} for key, (total, count) in color_rows.items()]
        result = reports.model_report(name, time.time() - started, '.'.join(map(str, bpy.app.version)), low, high,
                                     triangles, os.path.getsize(work_glb), textures, parts, empties,
                                     [a.name for a in bpy.data.actions], notes, materials=material_rows,
                                     colors=color_list, collisions=boxes, tile=tile)
        bad = reports.non_finite(result)
        if bad is not None:
            raise ValueError(f"finish: the model's {bad[0]} is {bad[1]!r}, not a finite number: check the numbers that "
                             'the script gives its shapes, edits, empties, and parts.')
        result['sha256'] = {'glb': reports.sha256_of(work_glb)}
        if blend:
            result['sha256']['blend'] = reports.sha256_of(work_blend)

        if picture:
            for ob in collisions:
                ob.hide_render = True
            work_picture = os.path.join(work, 'picture' + os.path.splitext(picture)[1].lower())
            sheet.model_picture(work_picture, low, high, edge, tile)
            outputs.append((work_picture, picture))
        result['seconds'] = round(time.time() - started, 1)
        if reports_to:
            work_report = os.path.join(work, 'report.json')
            with open(work_report, 'w', encoding='utf-8') as f:
                json.dump(result, f, indent=1, allow_nan=False)
            outputs.extend((work_report, path) for path in reports_to)
        _keep_changed(glb, blend, reports_to, replace)
        _commit(outputs)
        _clear(scene)
        return result
    finally:
        shutil.rmtree(work, ignore_errors=True)
