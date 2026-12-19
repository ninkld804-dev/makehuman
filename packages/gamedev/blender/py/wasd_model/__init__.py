"""wasd_model: make a 3D model from a short Python script. ``from wasd_model import *`` gives the shapes, edits,
materials, parts, and options of a model, and also bpy, bmesh, math, np (numpy), Vector, and Matrix. Units are
meters, -Y is the model's front (+Z in Godot), +Z is up, and the ground is z = 0. build_models runs a script in a new
Blender process and then ``finish``, which bakes, exports, saves, measures, and pictures the model.

Without Blender only the plain rules in ``wasd_model.plan`` and ``wasd_model.report`` import, for tests."""

import math

try:
    import bpy
except ModuleNotFoundError:
    bpy = None

if bpy is not None:
    import bmesh
    import numpy as np
    from mathutils import Matrix, Vector

    from .common import OPT, reset
    from .edits import bevel, copy, cut, dent, join, remesh, shade, simplify, smooth, warp
    from .finish import finish
    from .materials import KINDS, eye, flat, glow, material, paint, pbr, tint
    from .parts import empty, options, part
    from .plan import smoothstep
    from .shapes import ball, blob, blocks, box, cylinder, extrude, lathe, limb, planks, rock, scatter, sphere, tube, tufts

    __all__ = [
        'box', 'cylinder', 'sphere', 'lathe', 'tube', 'extrude', 'ball', 'limb', 'blob', 'blocks', 'planks',
        'scatter', 'tufts', 'rock', 'eye',
        'bevel', 'smooth', 'remesh', 'simplify', 'cut', 'dent', 'warp', 'shade', 'join', 'copy',
        'material', 'pbr', 'glow', 'flat', 'paint', 'tint', 'smoothstep',
        'part', 'empty', 'options', 'finish',
        'bpy', 'bmesh', 'math', 'np', 'Vector', 'Matrix',
    ]
else:
    from .plan import smoothstep

    __all__ = ['smoothstep', 'math']
