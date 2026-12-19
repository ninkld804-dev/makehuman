"""The shapes of a model script. Every shape is built where it belongs in the model, in meters with -Y the front and
+Z up: ``at`` is its center and ``rot`` its turn in degrees about X, Y, and Z. Each returns the new mesh object, smooth
shaded with its sharp edges kept, its faces marked with a shape id and a tone, and ``mat`` on every face."""

import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from . import common
from .common import OPT
from .materials import material, paint, with_axis
from .plan import BALL_FACTOR, METABALL_STIFFNESS, METABALL_THRESHOLD, course_layout, limb_balls, plank_layout
from .plan import number, seed_number, whole

HARD = 61
"""Shading angle of beveled shapes: the 45-degree steps of a two-segment bevel shade smooth, square corners stay
sharp."""

ROUND = 50
"""Shading angle of round shapes: their sides shade smooth, their rims stay sharp."""

MORTAR = (0.062, 0.058, 0.052)
"""Linear color of the mortar of blocks when none is given; it is baked with the stones, so the crease shading
darkens it in the joints."""

CHAMFER = (0.06, 0.002, 0.012)
"""The default bevel of box() and extrude(): this part of the smallest side, between 2 mm and 12 mm, one segment."""


def _positive(value, what):
    return number(value, what, 1e-9)


def _count(value, low, what):
    return whole(value, what, low)


def _chamfer(bevel, smallest, what):
    """The bevel width: ``bevel`` meters when given, else the default chamfer for a shape whose smallest side is
    ``smallest``."""
    if bevel is None:
        part, low, high = CHAMFER
        return min(max(part * smallest, low), high)
    return number(bevel, f'{what}: bevel', 0.0)


def _bevel(bm, edges, width, segments):
    if width > 0 and edges:
        bmesh.ops.bevel(bm, geom=list(edges), offset=width, offset_type='OFFSET', segments=segments, profile=0.5,
                        affect='EDGES', clamp_overlap=True)


def box(name, size, at=(0, 0, 0), rot=(0, 0, 0), bevel=None, segments=1, mat=None):
    """A box of ``size`` (x, y, z) with every edge beveled by ``bevel`` meters in ``segments`` steps; the default is
    a chamfer of 6% of the smallest side, 2 to 12 mm, and 0 keeps the edges sharp."""
    size = common.vector(size, 3, 'box: size')
    if min(size) <= 0:
        raise ValueError(f'box: every side of size must be above 0; got {size}')
    width = _chamfer(bevel, min(size), 'box')
    segments = _count(segments, 1, 'box: segments')
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    _bevel(bm, bm.edges, min(width, 0.49 * min(size)), segments)
    return common.new_object(name, bm, mat, at, rot, HARD, what='box')


def cylinder(name, r, h, at=(0, 0, 0), rot=(0, 0, 0), r2=None, sides=16, bevel=0.0, mat=None):
    """A cylinder of radius ``r`` and height ``h`` along Z, centered on ``at``, with ``sides`` faces around; ``r2`` is
    the top radius (``r`` when None, 0 makes a cone) and ``bevel`` rounds the rims by that many meters."""
    r = _positive(r, 'cylinder: r')
    h = _positive(h, 'cylinder: h')
    top = r if r2 is None else number(r2, 'cylinder: r2')
    if top < 0:
        raise ValueError(f'cylinder: r2 must be 0 or more; got {top:g}')
    sides = _count(sides, 3, 'cylinder: sides')
    bevel = number(bevel, 'cylinder: bevel')
    bm = bmesh.new()
    rings = []
    for radius, z in ((r, -h / 2), (top, h / 2)):
        if radius < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((radius * math.cos(2 * math.pi * i / sides),
                                        radius * math.sin(2 * math.pi * i / sides), z)) for i in range(sides)])
    _bridge(bm, rings[0], rings[1])
    for ring in rings:
        if len(ring) > 2:
            bm.faces.new(ring)
    if bevel > 0:
        rims = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-7 and len(e.link_faces) == 2
                and any(len(f.verts) == sides for f in e.link_faces)]
        _bevel(bm, rims, min(bevel, 0.45 * min(r, h / 2)), 2)
    return common.new_object(name, bm, mat, at, rot, ROUND, what='cylinder')


def _uv_sphere(bm, sides, rings):
    """A unit UV sphere with ``sides`` around and ``rings`` from pole to pole, built in a fixed order (Blender's
    create_uvsphere orders its faces differently from run to run, which changes the atlas)."""
    bottom = bm.verts.new((0.0, 0.0, -1.0))
    layers = []
    for j in range(1, rings):
        polar = math.pi * j / rings
        z, ring = -math.cos(polar), math.sin(polar)
        layers.append([bm.verts.new((ring * math.cos(2 * math.pi * i / sides), ring * math.sin(2 * math.pi * i / sides), z))
                       for i in range(sides)])
    top = bm.verts.new((0.0, 0.0, 1.0))
    _bridge(bm, [bottom], layers[0])
    for a, b in zip(layers, layers[1:]):
        _bridge(bm, a, b)
    _bridge(bm, layers[-1], [top])


def sphere(name, r, at=(0, 0, 0), rot=(0, 0, 0), sides=16, mat=None):
    """A sphere of radius ``r``, or an ellipsoid when ``r`` is (rx, ry, rz); ``sides`` around, half as many rings."""
    radii = common.radii3(r, 'sphere: r')
    sides = _count(sides, 4, 'sphere: sides')
    bm = bmesh.new()
    _uv_sphere(bm, sides, max(3, sides // 2))
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    return common.new_object(name, bm, mat, at, rot, 180, what='sphere')


def _bridge(bm, a, b):
    """Faces between two rings of vertices (a ring of one vertex makes a fan)."""
    n = max(len(a), len(b))
    made = []
    for i in range(n):
        j = (i + 1) % n
        try:
            if len(a) == 1 and len(b) > 1:
                made.append(bm.faces.new((a[0], b[j], b[i])))
            elif len(b) == 1 and len(a) > 1:
                made.append(bm.faces.new((a[i], a[j], b[0])))
            elif len(a) > 1:
                made.append(bm.faces.new((a[i], a[j], b[j], b[i])))
        except ValueError:
            continue
    return made


def _profile(profile, what):
    out = []
    try:
        for radius, z in profile:
            out.append((float(radius), float(z)))
    except (TypeError, ValueError):
        raise ValueError(f'{what}: profile is a list of (radius, z) pairs; got {profile!r}') from None
    if not all(math.isfinite(v) for point in out for v in point):
        raise ValueError(f'{what}: profile has a point that is not two finite numbers; got {profile!r}')
    if len(out) < 2:
        raise ValueError(f'{what}: profile needs at least 2 points; got {len(out)}')
    if min(r for r, _ in out) < 0:
        raise ValueError(f'{what}: a radius in profile is below 0')
    return out


def lathe(name, profile, at=(0, 0, 0), rot=(0, 0, 0), sides=24, staves=0, mat=None):
    """``profile`` [(radius, z), ...] spun about Z in ``sides`` steps around (more with ``staves``); a radius of 0
    closes an end, going up the outside and down the inside makes a vessel with walls, and a profile that ends where
    it starts makes a closed ring or shell (a dome with thickness). ``staves`` splits the surface into that many boards
    of about ``sides`` / ``staves`` steps (at least 2) with a groove of two more steps between them, each with its own
    tone: a barrel, a bucket, a tub."""
    points = _profile(profile, 'lathe')
    closed = len(points) > 3 and abs(points[0][0] - points[-1][0]) < 1e-9 and abs(points[0][1] - points[-1][1]) < 1e-9
    if closed:
        points = points[:-1]
    sides = _count(sides, 3, 'lathe: sides')
    staves = _count(staves, 0, 'lathe: staves')
    angles, depth = _angles(sides, staves)
    bm = bmesh.new()
    rings = []
    largest = max(r for r, _ in points)
    for radius, z in points:
        if radius < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            groove = min(0.004 * largest / 0.3, 0.25 * radius)
            rings.append([bm.verts.new(((radius - groove * d) * math.cos(a), (radius - groove * d) * math.sin(a), z))
                          for a, d in zip(angles, depth)])
    for a, b in zip(rings, rings[1:] + (rings[:1] if closed else [])):
        _bridge(bm, a, b)
    tones = None
    if staves:
        rng = random.Random(len(points) * 7919 + staves)
        tone_of = [rng.random() for _ in range(staves)]
        tones = []
        for f in bm.faces:
            c = f.calc_center_median()
            tones.append(tone_of[int((math.atan2(c.y, c.x) % (2 * math.pi)) / (2 * math.pi) * staves) % staves])
        tones = np.array(tones, np.float32)
    return common.new_object(name, bm, mat, at, rot, 35 if staves else ROUND, tones=tones, what='lathe')


def _angles(sides, staves):
    """Angles around a lathe and how deep each sits in a groove (1 at a stave's edge)."""
    if not staves:
        return [2 * math.pi * i / sides for i in range(sides)], [0.0] * sides
    per = max(2, int(round(sides / staves)))
    gap = 0.18 / per
    angles, depth = [], []
    for k in range(staves):
        a0 = 2 * math.pi * k / staves
        span = 2 * math.pi / staves
        angles.append(a0)
        depth.append(1.0)
        for i in range(per + 1):
            t = gap + (1 - 2 * gap) * i / per
            angles.append(a0 + span * t)
            depth.append(0.0)
    return angles, depth


def tube(name, points, radii, sides=8, closed=False, mat=None):
    """A round section of ``sides`` sides swept along ``points`` (x, y, z) in the model; ``radii`` is one number or one
    per point, and 0 at an end makes a tip, while another radius closes the end flat; ``closed`` joins the last point
    to the first."""
    pts = [Vector(common.vector(p, 3, 'tube: a point')) for p in points]
    n = len(pts)
    if n < 2:
        raise ValueError(f'tube: needs at least 2 points; got {n}')
    rad = [float(radii)] * n if isinstance(radii, (int, float)) else [float(r) for r in radii]
    if len(rad) != n:
        raise ValueError(f'tube: radii is one number or one per point: {n} points, {len(rad)} radii')
    if not all(math.isfinite(r) for r in rad):
        raise ValueError(f'tube: radii must be finite numbers; got {radii!r}')
    if min(rad) < 0:
        raise ValueError('tube: a radius is below 0')
    sides = _count(sides, 3, 'tube: sides')
    tangents = []
    for i in range(n):
        a = pts[(i - 1) % n] if closed else pts[max(i - 1, 0)]
        b = pts[(i + 1) % n] if closed else pts[min(i + 1, n - 1)]
        t = b - a
        tangents.append(t.normalized() if t.length > 1e-9 else Vector((0, 0, 1)))
    up = Vector((0, 0, 1)) if abs(tangents[0].z) < 0.9 else Vector((1, 0, 0))
    normal = tangents[0].cross(up).normalized()
    bm = bmesh.new()
    rings = []
    for p, t, r in zip(pts, tangents, rad):
        normal = (normal - t * normal.dot(t))
        normal = normal.normalized() if normal.length > 1e-9 else t.orthogonal().normalized()
        b = t.cross(normal)
        if r < 1e-6:
            rings.append([bm.verts.new(p)])
        else:
            rings.append([bm.verts.new(p + (normal * math.cos(2 * math.pi * i / sides) +
                                            b * math.sin(2 * math.pi * i / sides)) * r) for i in range(sides)])
    pairs = list(zip(rings, rings[1:])) + ([(rings[-1], rings[0])] if closed else [])
    for a, b in pairs:
        _bridge(bm, a, b)
    if not closed:
        for end in (rings[0], rings[-1]):
            if len(end) > 2:
                bm.faces.new(end)
    return common.new_object(name, bm, mat, angle=ROUND)


def extrude(name, outline, depth, at=(0, 0, 0), rot=(0, 0, 0), bevel=None, segments=1, mat=None):
    """``outline`` [(x, z), ...] in the XZ plane (either winding) given a thickness of ``depth`` along Y, centered on
    ``at`` along Y: a blade, a plate, a sign, a door; ``bevel`` rounds the edges sharper than 30 degrees by that many
    meters in ``segments`` steps; the default is a chamfer of 6% of the smallest of ``depth`` and the outline's width
    and height, 2 to 12 mm (2 mm on a 6 mm blade), and 0 keeps the edges sharp."""
    pts = []
    for p in outline:
        x, z = common.vector(p, 2, 'extrude: a point of outline')
        if not pts or (abs(pts[-1][0] - x) > 1e-7 or abs(pts[-1][1] - z) > 1e-7):
            pts.append((x, z))
    if len(pts) > 2 and abs(pts[0][0] - pts[-1][0]) < 1e-7 and abs(pts[0][1] - pts[-1][1]) < 1e-7:
        pts.pop()
    if len(pts) < 3:
        raise ValueError(f'extrude: outline needs at least 3 different points; got {len(pts)}')
    depth = _positive(depth, 'extrude: depth')
    bm = bmesh.new()
    front = [bm.verts.new((x, -depth / 2, z)) for x, z in pts]
    back = [bm.verts.new((x, depth / 2, z)) for x, z in pts]
    bm.faces.new(front)
    bm.faces.new(list(reversed(back)))
    k = len(pts)
    for i in range(k):
        j = (i + 1) % k
        bm.faces.new((front[i], front[j], back[j], back[i]))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    xs, zs = [p[0] for p in pts], [p[1] for p in pts]
    width = _chamfer(bevel, min(depth, max(xs) - min(xs), max(zs) - min(zs)), 'extrude')
    sharp = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(30)]
    _bevel(bm, sharp, min(width, 0.49 * depth), _count(segments, 1, 'extrude: segments'))
    return common.new_object(name, bm, mat, at, rot, HARD, what='extrude')


def ball(at, r, hole=False, rot=None):
    """One element of ``blob``: a ball of radius ``r`` at ``at``, an ellipsoid when ``r`` is (rx, ry, rz) turned by
    ``rot`` degrees; ``hole=True`` carves instead of adding: a hollow about as deep as the ball reaches, but 1.5 ``r``
    in radius where it meets the surface and still two thirds of ``r`` deep at ``r`` from its center, so carve a socket
    or a mouth with a ball two thirds of its width."""
    radius = _positive(r, 'ball: r') if isinstance(r, (int, float)) else common.radii3(r, 'ball: r')
    turn = None if rot is None else common.vector(rot, 3, 'ball: rot')
    return {'at': common.vector(at, 3, 'ball: at'), 'r': radius, 'hole': bool(hole), 'rot': turn}


def limb(points, radii):
    """Balls along the polyline ``points`` with ``radii``, one radius per point or one for all, close enough to merge
    into a smooth limb, tail, or neck of that radius in ``blob``; a point given twice with two radii steps the radius
    there. Where the radius changes along the limb, it comes out thicker: along a taper by about 8% at 0.3 m per meter
    of length, 25% at 0.5, and 35% at 0.7, most of it toward the thin end, up to 85% there at 0.7 (make a pointed tip
    with tube()), and at a narrowest point between two tapers by about 12% at 0.2 and 30% at 0.4; a widest point comes
    out 3 to 8% thinner."""
    pts = [common.vector(p, 3, 'limb: a point') for p in points]
    return [ball(at, r) for at, r in limb_balls(pts, radii)]


def blob(name, parts, res=0.02, mat=None):
    """One smooth mesh from balls and limbs that merge where they meet or nearly meet (two balls of radius r join across
    a gap of up to about a third of r): a lone ball of radius r keeps radius r, but where balls meet the surface swells
    past them, to about r / 5 outside both between two balls of radius r (r / 5 to r / 2 outside the circle where their
    surfaces cross, more the further apart they are), so set what sits on it there, such as eyes or ties, that much
    further out. ``parts`` is a list of ball() and limb() results; ``res`` is the mesh's cell size in meters (0.005 for
    any smaller res), which gives about 3 triangles per square of side ``res`` on the surface (950 for a ball of radius
    0.1 at the default res, 3,800 at res 0.01), all kept unless options(tris) sets a budget."""
    res = _positive(res, 'blob: res')
    elements = []
    for p in parts:
        elements.extend(p if isinstance(p, (list, tuple)) and p and isinstance(p[0], dict) else [p])
    if not elements or not all(isinstance(e, dict) and 'r' in e for e in elements):
        raise ValueError('blob: parts is a list of ball(...) and limb(...) results')
    data = bpy.data.metaballs.new('wasd_blob')
    data.resolution = res
    data.render_resolution = res
    data.threshold = METABALL_THRESHOLD
    temporary = bpy.data.objects.new(f'wasdblob{len(bpy.data.objects)}x{common.new_shape_id()}', data)
    bpy.context.scene.collection.objects.link(temporary)
    for e in elements:
        radius = e['r']
        if isinstance(radius, (int, float)):
            radius = _positive(radius, 'ball: r')
            element = data.elements.new(type='BALL')
            element.radius = radius * BALL_FACTOR
        else:
            rx, ry, rz = common.radii3(radius, 'ball: r')
            largest = max(rx, ry, rz)
            element = data.elements.new(type='ELLIPSOID')
            element.radius = largest * BALL_FACTOR
            element.size_x, element.size_y, element.size_z = rx / largest, ry / largest, rz / largest
        if e.get('rot') is not None:
            element.rotation = Euler([math.radians(a) for a in common.vector(e['rot'], 3, 'ball: rot')]).to_quaternion()
        element.co = e['at']
        element.stiffness = METABALL_STIFFNESS
        element.use_negative = e['hole']
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(temporary.evaluated_get(depsgraph))
    bpy.data.objects.remove(temporary, do_unlink=True)
    bpy.data.metaballs.remove(data)
    if not len(me.polygons):
        bpy.data.meshes.remove(me)
        raise ValueError('blob: the balls made no surface: check their radii and that holes do not carve them away')
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return common.new_object(name, bm, mat, angle=180, soft=True)


def _stone(stone_bm, s, x0, x1, sy, gap, bevel, recess, rng):
    """One stone of ``blocks`` into ``stone_bm``: a beveled box from x0 to x1 and z0 to z1 of the wall's layout
    (centered on its middle), ``sy`` deep, chipped now and then and tilted a little. Returns False when the stone is
    too small to make."""
    sx, sz = x1 - x0 - gap, s['z1'] - s['z0'] - gap
    if sx <= 0.002 or sz <= 0.002:
        return False
    bmesh.ops.create_cube(stone_bm, size=1.0)
    bmesh.ops.scale(stone_bm, vec=Vector((sx, sy, sz)), verts=stone_bm.verts)
    _bevel(stone_bm, stone_bm.edges, min(bevel * rng.uniform(0.7, 1.4), 0.3 * min(sx, sy, sz)), 2)
    if rng.random() < 0.45:
        _chip(stone_bm, rng, sx, sy, sz)
    # Each turn is measured on the longer of the two sides it swings, so it moves every face by at most 0.3 ``gap``
    # (0.4 ``recess`` about Z): a flag of a thin floor or a short stone of a thick wall stays as close to its box.
    tilt = (math.atan(0.3 * gap / max(sy / 2, sz / 2, 1e-3)), math.atan(0.3 * gap / max(sx / 2, sz / 2, 1e-3)),
            math.atan(0.4 * recess / max(sx / 2, sy / 2, 1e-3)))
    turn = Euler([rng.uniform(-1, 1) * a for a in tilt]).to_matrix().to_4x4()
    bmesh.ops.transform(stone_bm, matrix=turn, verts=stone_bm.verts)
    return True


def _wall(bm, tones, stones, w, d, h, gap, bevel, recess, seed, tile, holes, matrix, openings=True, up=1.0):
    """The stones of one coursed wall of ``blocks``, ``w`` wide, ``d`` deep, and ``h`` high about its center, moved by
    ``matrix``, with their mortar slab behind them. Appends a tone per new face. ``holes`` are openings, or without
    ``openings`` the corners of a block of sides=4 that the stones of the next wall fill. ``up`` is the Z component, in
    the model, of the direction of the wall's height: above 0 when its top is the model's top, below 0 when its bottom
    is, and 0 when the height runs level, as in a floor laid flat."""
    wrapped = {}
    for s in stones:
        if s['wrap']:
            wrapped.setdefault((round(s['z0'], 6), s['tone']), []).append(s)
    for s in stones:
        x0, x1, clip = s['x0'], s['x1'], None
        if s['wrap']:
            pair = wrapped.get((round(s['z0'], 6), s['tone']), [])
            other = next((o for o in pair if o is not s), None)
            if other is not None:
                if x1 >= w - 1e-6:
                    x1, clip = x1 + (other['x1'] - other['x0']), (x0, w)
                else:
                    x0, clip = x0 - (other['x1'] - other['x0']), (0.0, x1)
        rng = random.Random(hash((int(seed), round(s['z0'], 4), round(s['tone'], 9))))
        stone = bmesh.new()
        proud = 0.7 * recess if s.get('quoin') else 0.0
        sy = d + rng.uniform(-0.5, 0.6) * recess + 2 * proud
        if not _stone(stone, s, x0, x1, sy, gap, bevel, recess, rng):
            stone.free()
            continue
        bmesh.ops.translate(stone, vec=((x0 + x1) / 2 - w / 2, rng.uniform(-0.3, 0.3) * recess,
                                        (s['z0'] + s['z1']) / 2 - h / 2), verts=stone.verts)
        for y in (-(d / 2 - recess - 0.002), d / 2 - recess - 0.002):
            geom = list(stone.verts) + list(stone.edges) + list(stone.faces)
            bmesh.ops.bisect_plane(stone, geom=geom, plane_co=(0, y, 0), plane_no=(0, 1, 0))
        if clip is not None:
            for x, sign in ((clip[0] - w / 2, -1), (clip[1] - w / 2, 1)):
                geom = list(stone.verts) + list(stone.edges) + list(stone.faces)
                result = bmesh.ops.bisect_plane(stone, geom=geom, plane_co=(x, 0, 0), plane_no=(sign, 0, 0),
                                                clear_outer=True)
                cut = [e for e in result['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
                if cut:
                    bmesh.ops.holes_fill(stone, edges=cut)
        bmesh.ops.transform(stone, matrix=matrix, verts=stone.verts)
        _merge(bm, stone)
        tones.extend([s['tone']] * (len(bm.faces) - len(tones)))
    # A wall's mortar stops at least 12 mm behind the stones along its edges and openings, past the few millimeters a
    # stone leans, so seen from above a wall shows stone. A tile's stops 1 mm short of its ends, so its end faces never
    # share a plane with the stones cut there, and of its top and bottom unless that side is the model's top: a floor
    # laid flat keeps mortar to the edges where copies on a grid meet, and a standing wall to its foot. At the corners
    # of a block of sides=4 it reaches behind the next wall's stones.
    clear = gap / 2 + max(bevel, 0.012)
    edge = 0.001 if tile else clear
    low, high = (clear if up < -1e-6 else edge), (clear if up > 1e-6 else edge)
    margin = clear if openings else gap / 2 + bevel
    return _mortar(stones, holes, w, h, max(d - 2 * recess, 0.3 * d), edge, low, high, margin, gap / 2 + 1.3 * bevel,
                   openings)


def blocks(name, size, at=(0, 0, 0), rot=(0, 0, 0), rows=4, cols=3, gap=0.012, bevel=0.012, jitter=0.35, seed=0,
           tile=False, holes=(), sides=2, mat=None, mortar=None):
    """Coursed, beveled stones in running bond filling a box of ``size`` (w, d, h), with recessed mortar between them:
    ``rows`` courses, each ``cols`` stones long, the stones ``gap`` meters apart, every stone with its own tone and its
    edges rounded by about ``bevel`` meters. The stones stand out of the coursed faces by up to about 2 cm, 3 cm beside
    ``holes`` and with sides=4 (more with a larger ``bevel``), so the model is that much larger than ``size``.
    ``jitter``, from 0 to 0.99, moves each joint along its course by up to that part of half a stone, so the stones'
    lengths vary (0 makes them even). ``sides=2`` lays a wall: stones through the depth, coursed on the front and back
    (-Y and +Y) faces, with the joints open through it within about 2 cm of its edges and openings (with ``tile``, of
    its openings and an edge that faces up). ``sides=4`` lays a solid block coursed on all four sides, with the corners
    bonded in turn, around a core of mortar that shows on top, a little below the stones (cap a top that is seen): a
    base, a plinth, a pillar, a chimney stack; it takes no ``tile`` or ``holes``. ``tile=True`` wraps the courses along
    X so copies placed w apart continue the pattern, and makes w the model's tile along that axis unless options() or
    an earlier blocks() set one. ``holes`` are openings (x0, z0, x1, z1) in meters from the box's left bottom corner
    (its lowest x and z), such as a doorway; courses end at them with long and short stones in turn, and each opening's
    top and bottom take the nearest course joint, so keep the edges of openings level with each other or at least a
    course (h / ``rows``) apart, and half a course from the wall's top and bottom unless on them, or an edge moves out
    to a joint further on and its opening grows by up to 1.6 courses (3 with two openings, more with three or more).
    cut() takes away the mortar, leaving gaps between the stones, so make openings with ``holes``, and in a block of
    sides=4 from separate pieces. ``mat`` is the stones' material (stone by default) and ``mortar`` a color or a
    material (a dark mortar by default), baked with the stones."""
    w, d, h = common.vector(size, 3, 'blocks: size')
    if min(w, d, h) <= 0:
        raise ValueError(f'blocks: every side of size must be above 0; got {(w, d, h)}')
    if sides not in (2, 4):
        raise ValueError(f'blocks: sides is 2 (a wall coursed front and back) or 4 (a block coursed all round); '
                         f'got {sides!r}')
    holes = [common.vector(hole, 4, 'blocks: a hole') for hole in holes]
    if sides == 4 and (tile or holes):
        raise ValueError('blocks: sides=4 makes a solid block without tile or holes; build one with an opening from '
                         'several blocks(), since cut() takes away the mortar')
    rows = _count(rows, 1, 'blocks: rows')
    cols = _count(cols, 1, 'blocks: cols')
    seed = seed_number(seed, 'blocks: seed')
    gap = number(gap, 'blocks: gap', 0.0)
    bevel = number(bevel, 'blocks: bevel', 0.0)
    jitter = number(jitter, 'blocks: jitter', 0.0, 0.99)
    recess = max(1.5 * bevel, 0.012)
    if mortar is None:
        mortar = material('mortar', MORTAR)
    elif not isinstance(mortar, bpy.types.Material):
        mortar = material('mortar', common.color(mortar, 'blocks: mortar'))
    bm = bmesh.new()
    tones = []
    slabs = []
    if sides == 2:
        stones = course_layout((w, d, h), rows, cols, jitter, seed, tile, holes)
        up = (common.rotation(rot, 'blocks').to_3x3() @ Vector((0, 0, 1))).z
        slabs.append(_wall(bm, tones, stones, w, d, h, gap, bevel, recess, seed, tile, holes, Matrix.Identity(4),
                           up=up))
    else:
        t = min(max(0.75 * h / rows, 0.12), 0.3 * min(w, d))
        bounds = [h * k / rows for k in range(rows + 1)]
        turn = Matrix.Rotation(math.pi / 2, 4, 'Z')
        side_cols = max(1, int(round(cols * d / w)))
        walls = (
            (w, cols, 1, Matrix.Translation((0, -d / 2 + t / 2, 0))),
            (w, cols, 1, Matrix.Translation((0, d / 2 - t / 2, 0))),
            (d, side_cols, 0, Matrix.Translation((-w / 2 + t / 2, 0, 0)) @ turn),
            (d, side_cols, 0, Matrix.Translation((w / 2 - t / 2, 0, 0)) @ turn),
        )
        for i, (length, count, parity, matrix) in enumerate(walls):
            corners = [hole for r in range(rows) if r % 2 == parity
                       for hole in ((0.0, bounds[r], t, bounds[r + 1]), (length - t, bounds[r], length, bounds[r + 1]))]
            stones = course_layout((length, t, h), rows, count, jitter, int(seed) * 7 + i, False, corners)
            slab = _wall(bm, tones, stones, length, t, h, gap, bevel, recess, int(seed) * 7 + i, False, corners, matrix,
                         openings=False)
            if slab is not None:
                bmesh.ops.transform(slab, matrix=matrix, verts=slab.verts)
                slabs.append(slab)
        core = bmesh.new()
        bmesh.ops.create_cube(core, size=1.0)
        bmesh.ops.scale(core, vec=Vector((w - 2 * t + 2 * recess, d - 2 * t + 2 * recess, h - recess)),
                        verts=core.verts)
        bmesh.ops.translate(core, vec=(0, 0, -recess / 2), verts=core.verts)
        slabs.append(core)
    stone_faces = len(tones)
    for slab in slabs:
        if slab is not None:
            _merge(bm, slab)
    tones.extend([0.5] * (len(bm.faces) - len(tones)))
    bm.faces.ensure_lookup_table()
    for i, f in enumerate(bm.faces):
        f.material_index = 0 if i < stone_faces else 1
    # Unbeveled stones keep the edges of their chipped corners sharp, so the shading does not spread across a face: a
    # chip meets a face at 24 degrees or more, and their other edges are flat or square.
    ob = common.new_object(name, bm, None, at, rot, HARD if bevel > 0 else 20, tones=np.array(tones, np.float32),
                           what='blocks')
    ob.data.materials.append(mat if mat is not None else material('stone'))
    ob.data.materials.append(mortar)
    if tile and not OPT.get('tile'):
        axis = Matrix(common.rotation(rot)).to_3x3() @ Vector((1, 0, 0))
        OPT['tile'] = (w, 0.0) if abs(axis.x) >= abs(axis.y) else (0.0, w)
        common.STATE['tile_from'] = 'blocks'
    return ob


def _mortar(stones, holes, w, h, depth, inset, low, high, margin, pad, openings=True):
    """The mortar behind the stones of one wall of ``blocks``, as a new bmesh about the wall's center: one closed slab
    ``depth`` deep filling the wall's face less ``inset`` at its ends, ``low`` at its bottom, ``high`` at its top, and
    the ``holes``, split along every joint and course line (``pad`` to each side) so that the faces behind stones are
    removed as hidden and only the strips in the gaps remain. With ``openings`` each hole reaches to the joints of the
    courses it crosses and is widened by ``margin``, so the slab stops behind the stones that end there; without, the
    holes are the corners of a block of sides=4, narrowed by ``margin`` on each side within the slab, so that the slab
    reaches behind the next wall's stones and fills the course joints across the corner. Built in a fixed order, so
    every build makes the same mesh."""
    xs = {inset, w - inset}
    zs = {low, h - high}
    side = margin if openings else -margin
    joints = sorted({round(v, 6) for s in stones for v in (s['x0'], s['x1'])})
    courses = sorted({round(v, 6) for s in stones for v in (s['z0'], s['z1'])})
    cutouts = []
    for hx0, hz0, hx1, hz1 in holes:
        if openings:
            # No stone crosses an opening in any course it reaches into, so its mortar stops at those courses' joints.
            hz0 = max((z for z in courses if z <= hz0 + 1e-6), default=hz0)
            hz1 = min((z for z in courses if z >= hz1 - 1e-6), default=hz1)
        box_ = (max(inset, hx0 - side), max(low, hz0 - (side if hz0 > 1e-6 else 0.0)),
                min(w - inset, hx1 + side), min(h - high, hz1 + side))
        if box_[2] - box_[0] > 1e-3 and box_[3] - box_[1] > 1e-3:
            cutouts.append(box_)
            xs.update((box_[0], box_[2]))
            zs.update((box_[1], box_[3]))
    xs.update(x + sign * pad for x in joints for sign in (-1, 1) if inset + 1e-3 < x + sign * pad < w - inset - 1e-3)
    zs.update(z + sign * pad for z in courses for sign in (-1, 1) if low + 1e-3 < z + sign * pad < h - high - 1e-3)
    xs = sorted({round(x, 7) for x in xs if inset - 1e-9 <= x <= w - inset + 1e-9})
    zs = sorted({round(z, 7) for z in zs if low - 1e-9 <= z <= h - high + 1e-9})
    cells = set()
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
            if not any(o[0] < cx < o[2] and o[1] < cz < o[3] for o in cutouts):
                cells.add((i, j))
    if not cells:
        return None
    slab = bmesh.new()
    grid = {}

    def vert(i, j, side):
        key = (i, j, side)
        if key not in grid:
            grid[key] = slab.verts.new((xs[i] - w / 2, (side - 0.5) * depth, zs[j] - h / 2))
        return grid[key]

    for i, j in sorted(cells):
        slab.faces.new((vert(i, j, 0), vert(i + 1, j, 0), vert(i + 1, j + 1, 0), vert(i, j + 1, 0)))
        slab.faces.new((vert(i, j + 1, 1), vert(i + 1, j + 1, 1), vert(i + 1, j, 1), vert(i, j, 1)))
        # Sides where the next cell is missing: the slab's rim, as a quad across its depth.
        for (di, dj), (a, b) in (((0, -1), ((i, j), (i + 1, j))), ((1, 0), ((i + 1, j), (i + 1, j + 1))),
                                 ((0, 1), ((i + 1, j + 1), (i, j + 1))), ((-1, 0), ((i, j + 1), (i, j)))):
            if (i + di, j + dj) not in cells:
                slab.faces.new((vert(*a, 0), vert(*b, 0), vert(*b, 1), vert(*a, 1)))
    bmesh.ops.recalc_face_normals(slab, faces=list(slab.faces))
    return slab


def _chip(bm, rng, sx, sy, sz):
    """Knock a corner or an edge off a stone of size (sx, sy, sz) centered at the origin: a cut by a random plane
    near one of its front or back corners."""
    corner = Vector((rng.choice((-1, 1)) * sx / 2, rng.choice((-1, 1)) * sy / 2, rng.choice((-1, 1)) * sz / 2))
    depth = rng.uniform(0.06, 0.16) * min(sx, sz)
    normal = Vector((corner.x / sx * rng.uniform(0.6, 1.4), corner.y / sy * rng.uniform(0.2, 0.9),
                     corner.z / sz * rng.uniform(0.6, 1.4))).normalized()
    point = corner - normal * depth
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    result = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=point, plane_no=normal, clear_outer=True)
    cut = [e for e in result['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
    if cut:
        bmesh.ops.holes_fill(bm, edges=cut)


def _merge(bm, other):
    """Move the faces of the bmesh ``other`` into ``bm`` and free ``other``."""
    me = bpy.data.meshes.new('wasd_merge')
    other.to_mesh(me)
    other.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


AXES = {'x': 0, 'y': 1, 'z': 2}


def planks(name, size, n=4, at=(0, 0, 0), rot=(0, 0, 0), along='x', gap=0.006, bevel=0.004, seed=0, mat=None):
    """``n`` boards side by side with ``gap`` meters between them, filling a box of ``size`` (x, y, z): each board runs
    along the axis ``along``, the thinnest other side of the box is the boards' thickness, each board has its own tone
    and its edges rounded by ``bevel`` meters, and the grain of ``mat`` (wood by default) follows the boards (a pbr()
    material keeps its own ``axis``). For crate sides, doors, table tops, shelves, and floors."""
    size = common.vector(size, 3, 'planks: size')
    if min(size) <= 0:
        raise ValueError(f'planks: every side of size must be above 0; got {size}')
    if along not in AXES:
        raise ValueError(f"planks: along is 'x', 'y', or 'z'; got {along!r}")
    n = _count(n, 1, 'planks: n')
    gap = number(gap, 'planks: gap')
    bevel = number(bevel, 'planks: bevel')
    seed = seed_number(seed, 'planks: seed')
    length_axis = AXES[along]
    others = [i for i in range(3) if i != length_axis]
    thick_axis = min(others, key=lambda i: size[i])
    across_axis = next(i for i in others if i != thick_axis)
    boards = plank_layout(size[across_axis], n, gap, seed)
    rng = random.Random(seed * 31 + n)
    bm = bmesh.new()
    tones = []
    for start, end, tone, _ in boards:
        board = bmesh.new()
        bmesh.ops.create_cube(board, size=1.0)
        extent = [0.0, 0.0, 0.0]
        extent[length_axis] = size[length_axis] * (1 - 0.01 * rng.random())
        extent[across_axis] = end - start
        extent[thick_axis] = size[thick_axis] * (1 - 0.12 * rng.random())
        bmesh.ops.scale(board, vec=Vector(extent), verts=board.verts)
        _bevel(board, board.edges, min(bevel, 0.3 * min(extent)), 2)
        center = [0.0, 0.0, 0.0]
        center[across_axis] = (start + end) / 2 - size[across_axis] / 2
        center[thick_axis] = (size[thick_axis] - extent[thick_axis]) / 2 * (1 if rng.random() > 0.5 else -1)
        bmesh.ops.translate(board, vec=center, verts=board.verts)
        _merge(bm, board)
        tones.extend([tone] * (len(bm.faces) - len(tones)))
    along_axis = Vector([1.0 if i == length_axis else 0.0 for i in range(3)])
    world_axis = Matrix(common.rotation(rot, 'planks')).to_3x3() @ along_axis
    grain = 'xyz'[max(range(3), key=lambda i: abs(world_axis[i]))]
    chosen = mat if mat is not None else material('wood')
    return common.new_object(name, bm, with_axis(chosen, grain), at, rot, HARD, tones=np.array(tones, np.float32),
                             what='planks')


def _surface(on, what):
    """The triangles of a mesh object in model space: corners (N x 3 each), unit normals, and areas."""
    me = on.data
    me.calc_loop_triangles()
    points = common.world_points(on)
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', tri)
    tri = tri.reshape(-1, 3)
    if not len(tri):
        raise ValueError(f'{what}: {on.name} has no faces')
    a, b, c = points[tri[:, 0]], points[tri[:, 1]], points[tri[:, 2]]
    normals = np.cross(b - a, c - a)
    area = np.linalg.norm(normals, axis=1) / 2
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    return a, b, c, normals, area


def _spots(on, count, rng, where, what, tries=6):
    """Up to ``count`` random places on the surface of ``on``, spread by area: positions, unit normals, and the
    where-function's value at each (1 without one). Places where it is 0 are skipped; others are kept with that
    chance."""
    a, b, c, normals, area = _surface(on, what)
    total = area.sum()
    if total <= 0:
        raise ValueError(f'{what}: {on.name} has no surface')
    n = count * tries if where is not None else count
    pick = rng.choice(len(area), size=n, p=area / total)
    u, v = rng.random(n), rng.random(n)
    flip = u + v > 1
    u[flip], v[flip] = 1 - u[flip], 1 - v[flip]
    spots = a[pick] + (b[pick] - a[pick]) * u[:, None] + (c[pick] - a[pick]) * v[:, None]
    up = normals[pick]
    value = np.ones(n)
    if where is not None:
        value = np.clip(common.call_where(where, spots, up, what), 0.0, 1.0)
        keep = value > rng.random(n)
        spots, up, value = spots[keep], up[keep], value[keep]
    return spots[:count], up[:count], value[:count]


def _tipped(normal, toward, degrees):
    """The unit direction ``degrees`` away from ``normal`` toward ``toward`` (seen along the surface)."""
    n = Vector(normal).normalized()
    if degrees == 0:
        return n
    t = Vector(toward) - n * n.dot(Vector(toward))
    if t.length < 1e-6:
        t = n.orthogonal()
    t.normalize()
    angle = math.radians(degrees)
    return (n * math.cos(angle) + t * math.sin(angle)).normalized()


def scatter(name, on, piece, count, seed=0, scale=(0.7, 1.3), where=None, lean=0, toward=(0, 0, -1), mat=None):
    """Up to ``count`` copies of ``piece`` on the surface of ``on``, spread by area: build the piece upright (+Z up)
    anywhere; each copy stands on the surface by the piece's bottom center, sunk a little, turned to the surface,
    tipped ``lean`` degrees toward the direction ``toward``, spun, and scaled by a random factor in ``scale``: rivets,
    studs, pebbles, moss, bristles. ``where(points, normals)`` is the chance from 0 to 1 at each of six places tried
    per copy, so a mask averaging under a sixth over the surface places fewer than ``count``: ask for more. ``piece``
    is used up (removed); the copies keep its materials, or ``mat`` paints every copy. Returns the copies as one new
    object; join it with ``on``."""
    common.mesh_object(on, 'scatter: on')
    common.mesh_object(piece, 'scatter: piece')
    count = _count(count, 1, 'scatter: count')
    low, high = common.vector(scale, 2, 'scatter: scale')
    if not 0 < low <= high:
        raise ValueError(f'scatter: scale is (smallest, largest) factors above 0; got {scale!r}')
    if isinstance(lean, (tuple, list)):
        toward, lean = lean, 45.0
    lean = number(lean, 'scatter: lean', 0.0, 90.0)
    toward = common.vector(toward, 3, 'scatter: toward')
    rng = np.random.default_rng(seed_number(seed, 'scatter: seed'))
    spots, up, _ = _spots(on, count, rng, where, 'scatter')
    shape = common.world_points(piece)
    if not len(shape):
        raise ValueError(f'scatter: {piece.name} has no vertices')
    low_corner, high_corner = shape.min(axis=0), shape.max(axis=0)
    base = np.array([(low_corner[0] + high_corner[0]) / 2, (low_corner[1] + high_corner[1]) / 2, low_corner[2]])
    sink = 0.12 * (high_corner[2] - low_corner[2])
    shape = shape - base - np.array([0.0, 0.0, sink])
    pme = piece.data
    faces = [tuple(p.vertices) for p in pme.polygons]
    materials = np.zeros(len(pme.polygons), np.int32)
    pme.polygons.foreach_get('material_index', materials)
    verts, all_faces, tones, slots = [], [], [], []
    for p, nrm in zip(spots, up):
        z = _tipped(nrm, toward, lean * rng.uniform(0.8, 1.2) if lean else 0.0)
        turn = Vector((0, 0, 1)).rotation_difference(z).to_matrix() @ Matrix.Rotation(rng.uniform(0, 2 * math.pi), 3, 'Z')
        start = len(verts) * len(shape)
        verts.append(shape @ (np.array(turn).T * rng.uniform(low, high)) + p)
        all_faces.extend(tuple(i + start for i in f) for f in faces)
        tones.extend([rng.random()] * len(faces))
        slots.extend(materials.tolist())
    out = bpy.data.meshes.new(name)
    out.from_pydata(np.concatenate(verts).tolist() if verts else [], [], all_faces)
    out.update()
    for m in pme.materials:
        out.materials.append(m)
    if len(out.polygons):
        out.polygons.foreach_set('material_index', np.array(slots, np.int32))
    ob = common.link(bpy.data.objects.new(name, out))
    common.shade(ob, 40)
    common.mark_shape(out, name, np.array(tones, np.float32) if tones else None)
    bpy.data.objects.remove(piece, do_unlink=True)
    if mat is not None:
        paint(ob, mat)
    return ob


TUFT_SIDES = 3
"""Sides of a tuft's spike: three keep a coat of a few hundred spikes within a creature's triangle budget."""


def tufts(name, on, count, length, comb=(0, 1, -0.6), clump=4, where=None, seed=0, width=None, mat=None):
    """Fur, bristles, a mane, or grass: ``count`` tapered spikes about ``length`` meters long (0.75 to 1.2 times) grown
    from the surface of ``on`` in clumps of ``clump``, each curving over until its tip leans 60 to 75 degrees from the
    surface's normal toward the part of ``comb`` along the surface (``comb`` is a direction in the model's axes; the
    default lies back and down along a body whose front is -Y), so the coat lies along the body and breaks its outline.
    ``where(points, normals)``, from 0 to 1, is the chance at each of six places tried per clump and scales the spikes'
    length there (a ridge along the back, a mane), so a mask averaging under a sixth over the surface grows fewer than
    ``count``: ask for more. ``width`` is a spike's base width (a sixth of ``length`` by default); ``mat`` defaults to
    the first material of ``on``. A spike is 9 triangles, and under options(tris) spikes past half of the budget are
    left out at random. Returns one new object; join it with ``on``."""
    common.mesh_object(on, 'tufts: on')
    count = _count(count, 1, 'tufts: count')
    length = _positive(length, 'tufts: length')
    clump = _count(clump, 1, 'tufts: clump')
    comb = Vector(common.vector(comb, 3, 'tufts: comb'))
    if comb.length < 1e-9:
        raise ValueError('tufts: comb is a direction and must not be (0, 0, 0)')
    half = (length / 6 if width is None else _positive(width, 'tufts: width')) / 2
    rng = np.random.default_rng(seed_number(seed, 'tufts: seed'))
    centers, normals, values = _spots(on, -(-count // clump), rng, where, 'tufts')
    verts, faces, tones = [], [], []
    ring = [(math.cos(2 * math.pi * k / TUFT_SIDES), math.sin(2 * math.pi * k / TUFT_SIDES)) for k in range(TUFT_SIDES)]
    made = 0
    for center, normal, value in zip(centers, normals, values):
        n = Vector(normal)
        across = (comb - n * n.dot(comb))
        across = across.normalized() if across.length > 1e-6 else n.orthogonal().normalized()
        side = n.cross(across).normalized()
        tone = rng.random()
        for _ in range(clump):
            if made >= count:
                break
            made += 1
            offset = (across * rng.normal(0, 0.35) + side * rng.normal(0, 0.35)) * length * 0.35
            root = Vector(center) + offset - n * half * 0.8
            size = length * max(0.15, value) * rng.uniform(0.75, 1.2)
            bend = math.radians(rng.uniform(60, 75))
            twist = rng.normal(0, 0.18)
            heading = (across + side * twist).normalized()
            # Three joints along the spike: it leaves the skin at a third of the bend and lies over toward the comb.
            spine, rings = [], []
            for k, (t, angle) in enumerate(((0.0, bend * 0.35), (0.5, bend * 0.8), (1.0, bend))):
                direction = (n * math.cos(angle) + heading * math.sin(angle)).normalized()
                point = root if k == 0 else spine[-1] + direction * size * 0.5
                spine.append(point)
                if k < 2:
                    u = direction.orthogonal().normalized()
                    v = direction.cross(u).normalized()
                    r = half * (1.0 - 0.55 * t) * rng.uniform(0.8, 1.2)
                    rings.append([point + (u * x + v * y) * r for x, y in ring])
            start = len(verts)
            for loop in rings:
                verts.extend(tuple(p) for p in loop)
            verts.append(tuple(spine[-1]))
            tip = len(verts) - 1
            for k in range(TUFT_SIDES):
                j = (k + 1) % TUFT_SIDES
                a0, a1, b0, b1 = start + k, start + j, start + TUFT_SIDES + k, start + TUFT_SIDES + j
                faces.extend([(a0, a1, b1, b0), (b0, b1, tip)])
            tones.extend([tone] * (2 * TUFT_SIDES))
    if not faces:
        raise ValueError('tufts: where is 0 everywhere on the surface, so nothing grew')
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = common.link(bpy.data.objects.new(name, me))
    common.shade(ob, 180)
    common.mark_shape(me, name, np.array(tones, np.float32))
    # Each spike's faces carry its number, so the finishing step can leave out whole spikes.
    common.face_ints(me, 'wasd_keep', np.arange(len(me.polygons), dtype=np.int32) // (2 * TUFT_SIDES) + 1)
    chosen = mat if mat is not None else next((m for m in on.data.materials if m), None)
    if chosen is not None:
        paint(ob, chosen)
    return ob


def rock(name, size, at=(0, 0, 0), rot=(0, 0, 0), seed=0, mat=None):
    """A rough stone of ``size`` (x, y, z) meters, or one number across: a lumpy hull of jittered points, chipped
    into facets and dented, flatter underneath: fieldstones, rubble, a boulder, cobbles."""
    if isinstance(size, (int, float)) and not isinstance(size, bool):
        size = (size, size, size)
    size = common.vector(size, 3, 'rock: size')
    if min(size) <= 0:
        raise ValueError(f'rock: every side of size must be above 0; got {size}')
    turn = np.array(common.rotation(rot, 'rock'))[:3, :3]
    where = np.array(common.vector(at, 3, 'rock: at'))
    seed = seed_number(seed, 'rock: seed')
    rng = random.Random(seed * 7919 + 17)
    bm = bmesh.new()
    count = 28
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(count):
        z = 1 - 2 * (i + 0.5) / count
        r = math.sqrt(1 - z * z)
        a = golden * i + rng.uniform(-0.3, 0.3)
        k = rng.uniform(0.72, 1.0)
        bm.verts.new((r * math.cos(a) * k, r * math.sin(a) * k, max(z * k, -0.55)))
    bmesh.ops.convex_hull(bm, input=list(bm.verts))
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(9), verts=list(bm.verts), edges=list(bm.edges))
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    low = np.array([min(v.co[i] for v in bm.verts) for i in range(3)])
    high = np.array([max(v.co[i] for v in bm.verts) for i in range(3)])
    for v in bm.verts:
        q = (np.array(v.co) - (low + high) / 2) / np.maximum(high - low, 1e-6)
        v.co = Vector(q * np.array(size))
    _bevel(bm, list(bm.edges), 0.035 * min(size), 1)
    ob = common.new_object(name, bm, mat, (0, 0, 0), (0, 0, 0), 38, what='rock')
    from .edits import dent
    dent(ob, 0.045 * min(size), 0.45 * max(size), seed)
    common.set_world_points(ob, common.world_points(ob) @ turn.T + where)
    return ob
