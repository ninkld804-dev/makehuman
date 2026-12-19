"""Parts, empties, and options of a model script."""

import math

import bpy
from mathutils import Matrix, Vector

from . import common
from .common import DEFAULTS, OPT
from .plan import ATLAS_SIZES

GLOW_SIZES = (64, 128, 256, 512, 1024)


def part(ob, pivot=None, parent=None):
    """Make ``ob`` a part the game can move, which follows ``parent`` (an object or its name): its origin goes to
    ``pivot`` (a position in the model, such as the joint of a leg or the hinge of a lid) or, without one, stays where
    it is, which for a shape is the model's origin, while its faces and its children stay where they are in the model,
    so parts can be made in any order. Its node in the .glb has no rotation, so the game turns it about the model's
    axes through its pivot. A mesh object that is not made a part is still a node of the model, with its origin as its
    pivot."""
    return _part(ob, pivot, parent, 'part')


def _part(ob, pivot, parent, what):
    """part() for the function ``what``, which its error messages name."""
    if not isinstance(ob, bpy.types.Object) or ob.type not in ('MESH', 'EMPTY'):
        raise ValueError(f'{what}: expected a mesh object or an empty; got {ob!r}')
    if isinstance(parent, str):
        if parent not in bpy.data.objects:
            raise ValueError(f'{what}: there is no object named {parent!r} to be the parent')
        parent = bpy.data.objects[parent]
    if parent is not None:
        if not isinstance(parent, bpy.types.Object) or parent.type not in ('MESH', 'EMPTY'):
            raise ValueError(f'{what}: parent is a mesh object or an empty; got {parent!r}')
        walk = parent
        while walk is not None:
            if walk == ob:
                raise ValueError(f'{what}: {parent.name} is {ob.name} or one of its children, so it cannot be its parent')
            walk = walk.parent
    bpy.context.view_layer.update()
    if pivot is not None:
        where = Vector(common.vector(pivot, 3, f'{what}: pivot'))
        world = ob.matrix_world.copy()
        # Children follow their parent's origin, so they go back to where they were once it has moved.
        children = [(child, child.matrix_world.copy()) for child in ob.children]
        if ob.type == 'MESH':
            if ob.data.users > 1:
                ob.data = ob.data.copy()
            ob.data.transform(Matrix.Translation(-where) @ world)
            if world.to_3x3().determinant() < 0:
                ob.data.flip_normals()
            ob.data.update()
            ob.matrix_world = Matrix.Translation(where)
        else:
            world.translation = where
            ob.matrix_world = world
        bpy.context.view_layer.update()
        for child, kept in children:
            child.matrix_world = kept
    ob['wasd_part'] = 1
    if parent is not None:
        bpy.context.view_layer.update()
        world = ob.matrix_world.copy()
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
        ob.matrix_world = world
    bpy.context.view_layer.update()
    return ob


def empty(name, at, parent=None):
    """A named point the game can find, such as where fire burns, a hand holds, or a lid's knob is; it follows
    ``parent`` (an object or its name) as a part does."""
    if not isinstance(name, str) or not name:
        raise ValueError(f'empty: name is a non-empty string; got {name!r}')
    location = common.vector(at, 3, 'empty: at')
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.1
    e.location = location
    common.link(e)
    return _part(e, None, parent, 'empty')


def _size(value, choices, what):
    """``value`` as the int of ``choices`` that it equals, such as 1024 for 1024.0, or a ValueError that names the
    option ``what``."""
    if isinstance(value, bool) or value not in choices:
        raise ValueError(f'options: {what} is one of {", ".join(map(str, choices))}; got {value!r}')
    return int(value)


class _Unchanged:
    """The default of every keyword of ``options``: the option keeps its value."""

    def __repr__(self):
        return 'unchanged'


UNCHANGED = _Unchanged()


def options(density=UNCHANGED, atlas=UNCHANGED, max_atlas=UNCHANGED, tris=UNCHANGED, tile=UNCHANGED, ao=UNCHANGED,
            glow_size=UNCHANGED, cull=UNCHANGED):
    """Set how the finishing step treats this model; a call changes only the options it names, so a shared style.py and
    the script can each set some. ``density`` (wanted texture pixels per meter, 512 by default), ``atlas`` (a fixed
    atlas size, or None, the default, for the size that ``density`` picks), ``max_atlas`` (the largest atlas size that
    ``density`` picks, 2048 by default), ``tris`` (a triangle budget for the whole model, met by simplifying the meshes,
    which share it by surface area, or None, the default, which keeps every triangle), ``tile`` (the period in meters of
    a piece that repeats: a number or (x, 0) along x, (0, y) along y, (x, y) on a grid; None by default; the materials
    and the crease shading run on from copy to copy, but dent() does not, nor does a where function unless it repeats
    with the period), ``ao`` (how much crease shading darkens the color, 0 to 1, 0.5 by default), ``glow_size`` (the
    size of glow textures, 256 by default), and ``cull`` (True by default, which removes the faces that an object's own
    faces hide, inside its shapes or close behind them, so join shapes that sink into each other; faces that only the
    ground or another object hides stay; False keeps every face). Returns all the options."""
    settings = dict(density=density, atlas=atlas, max_atlas=max_atlas, tris=tris, tile=tile, ao=ao,
                    glow_size=glow_size, cull=cull)
    for key, value in settings.items():
        if value is UNCHANGED:
            continue
        if key == 'density':
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
                raise ValueError(f'options: density is pixels per meter above 0; got {value!r}')
        elif key == 'atlas' and value is not None:
            value = _size(value, ATLAS_SIZES, 'atlas')
        elif key == 'max_atlas':
            value = _size(value, ATLAS_SIZES, 'max_atlas')
        elif key == 'tris' and value is not None:
            if (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or
                    int(value) != value or value < 12):
                raise ValueError(f'options: tris is a whole number of at least 12, or None; got {value!r}')
            value = int(value)
        elif key == 'tile' and value is not None:
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                value = (value,)
            if not isinstance(value, (tuple, list)) or len(value) not in (1, 2):
                raise ValueError(f'options: tile is a period in meters along x, such as 4, or (x, y) with 0 for an '
                                 f'axis that does not repeat, such as (4, 0); got {value!r}')
            values = common.vector(value, len(value), 'options: tile')
            if min(values) < 0 or max(values) <= 0:
                raise ValueError(f'options: tile is (x, y) in meters with at least one above 0, such as (4, 0); got {value!r}')
            value = tuple(values) + (0.0,) * (2 - len(values))
            common.STATE.pop('tile_from', None)
        elif key == 'ao':
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
                raise ValueError(f'options: ao is from 0 to 1; got {value!r}')
        elif key == 'glow_size':
            value = _size(value, GLOW_SIZES, 'glow_size')
        elif key == 'cull':
            value = bool(value)
        OPT[key] = value
    return {k: OPT[k] for k in DEFAULTS}
