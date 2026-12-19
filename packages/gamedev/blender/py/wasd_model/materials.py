"""Materials of a model script: the presets of ``material`` (most of them backed by CC0 photo texture sets that ship
with the library, under procedural wear and dirt, projected in meters, so any shape takes them without a UV layout),
``pbr`` for downloaded texture sets, ``glow`` and ``flat``, and ``paint`` and ``tint`` to put them on faces. The
finishing step bakes the presets and ``pbr`` into the model's atlas; glow materials keep their own small texture and
their strength; flat materials stay as they are."""

import json
import math
import os

import bpy
import numpy as np
from mathutils import Vector

from . import common
from .common import OPT, TINTS, TONE
from .plan import luminance, number, pbr_files, smoothstep, srgb_hex, unit

KINDS = ('plain', 'stone', 'brick', 'mortar', 'wood', 'bark', 'iron', 'steel', 'brass', 'gold', 'leather', 'cloth',
         'bone', 'fur', 'skin', 'meat', 'gel', 'clay')
"""The kinds of ``material``."""

GLOW_KINDS = ('embers', 'flat')
"""The kinds of ``glow``."""

AXES = ('x', 'y', 'z')

# Dark and light tone (linear RGB), roughness, metalness, and how much a piece's tone varies its brightness.
PRESETS = {
    'plain': dict(color=(0.42, 0.42, 0.42), color2=(0.52, 0.52, 0.52), rough=0.7, metal=0.0, vary=0.06),
    'stone': dict(color=(0.05, 0.052, 0.056), color2=(0.17, 0.17, 0.175), rough=0.84, metal=0.0, vary=0.3),
    'brick': dict(color=(0.09, 0.035, 0.02), color2=(0.26, 0.11, 0.06), rough=0.88, metal=0.0, vary=0.18),
    'mortar': dict(color=(0.055, 0.052, 0.05), color2=(0.115, 0.11, 0.105), rough=0.95, metal=0.0, vary=0.05),
    'wood': dict(color=(0.085, 0.045, 0.022), color2=(0.30, 0.175, 0.085), rough=0.68, metal=0.0, vary=0.24),
    'bark': dict(color=(0.035, 0.024, 0.016), color2=(0.15, 0.105, 0.07), rough=0.92, metal=0.0, vary=0.15),
    'iron': dict(color=(0.07, 0.068, 0.066), color2=(0.2, 0.19, 0.18), rough=0.62, metal=1.0, vary=0.08),
    'steel': dict(color=(0.30, 0.31, 0.32), color2=(0.55, 0.56, 0.58), rough=0.5, metal=1.0, vary=0.05),
    'brass': dict(color=(0.42, 0.27, 0.09), color2=(0.78, 0.57, 0.24), rough=0.34, metal=1.0, vary=0.06),
    'gold': dict(color=(0.62, 0.42, 0.12), color2=(0.98, 0.76, 0.34), rough=0.26, metal=1.0, vary=0.04),
    'leather': dict(color=(0.075, 0.035, 0.016), color2=(0.21, 0.11, 0.05), rough=0.58, metal=0.0, vary=0.12),
    'cloth': dict(color=(0.20, 0.16, 0.11), color2=(0.36, 0.30, 0.22), rough=0.95, metal=0.0, vary=0.08),
    'bone': dict(color=(0.48, 0.42, 0.31), color2=(0.78, 0.73, 0.60), rough=0.55, metal=0.0, vary=0.08),
    'fur': dict(color=(0.06, 0.045, 0.035), color2=(0.25, 0.19, 0.14), rough=0.82, metal=0.0, vary=0.06),
    'skin': dict(color=(0.40, 0.22, 0.17), color2=(0.62, 0.38, 0.31), rough=0.52, metal=0.0, vary=0.05),
    'meat': dict(color=(0.09, 0.03, 0.012), color2=(0.32, 0.12, 0.04), rough=0.6, metal=0.0, vary=0.08),
    'gel': dict(color=(0.01, 0.04, 0.03), color2=(0.06, 0.16, 0.11), rough=0.3, metal=0.0, vary=0.04),
    'clay': dict(color=(0.24, 0.085, 0.035), color2=(0.48, 0.21, 0.10), rough=0.8, metal=0.0, vary=0.12),
}

TEXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'textures')
"""CC0 photo texture sets that ship with the library (``sets.json`` lists their sources and statistics)."""

PHOTOS = {
    # kind: (set, meters per repeat, direction of the grain in the image ('u', 'v', or None), normal strength,
    # how much of the photo's own hue variation to keep (0 keeps only its light and dark))
    'stone': ('rock_01', 1.2, None, 1.0, 0.5),
    'brick': ('medieval_red_brick', 2.2, None, 1.0, 0.6),
    'wood': ('wood_060', 0.9, 'u', 0.55, 0.5),
    'bark': ('bark_014', 1.0, 'v', 1.0, 0.5),
    'iron': ('metal_053c', 1.0, None, 1.0, 0.0),
    'steel': ('metal_054a', 0.6, 'v', 1.0, 0.3),
    'leather': ('leather_030', 0.45, None, 1.0, 0.4),
}
"""The photo set behind each kind that has one; the other kinds are procedural."""

_SETS = {}


def _sets():
    """The statistics of the shipped photo sets, or {} when the textures folder is missing (then every kind is
    procedural)."""
    if not _SETS:
        path = os.path.join(TEXTURES, 'sets.json')
        if os.path.exists(path):
            with open(path, encoding='utf-8') as f:
                _SETS.update(json.load(f))
    return _SETS


def _mul(c, k):
    return tuple(min(1.0, max(0.0, x * k)) for x in c[:3])


def _lerp(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a[:3], b[:3]))


def _color(value, what):
    return common.color(value, what)


class Nodes:
    """A material's node tree under construction: a Principled BSDF on the output, texture coordinates in meters that
    each piece offsets by its tone and that repeat with the model's tile, and helpers that wire nodes."""

    def __init__(self, name, kind='bake', auto=False):
        self.m = bpy.data.materials.new(name)
        if auto:
            self.m['wasd_auto_name'] = self.m.name
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.t.nodes.clear()
        self.P = self.t.nodes.new('ShaderNodeBsdfPrincipled')
        self.O = self.t.nodes.new('ShaderNodeOutputMaterial')
        self.t.links.new(self.P.outputs[0], self.O.inputs[0])
        self.m['wasd'] = kind
        geometry = self.t.nodes.new('ShaderNodeNewGeometry')
        self.pos, self.normal = geometry.outputs['Position'], geometry.outputs['Normal']
        tone = self.t.nodes.new('ShaderNodeAttribute')
        tone.attribute_name = TONE
        self.tone = tone.outputs['Fac']
        self.w = None
        offset = self.n('ShaderNodeVectorMath', operation='SCALE')
        self.put(offset.inputs[0], (17.31, 31.73, 7.93))
        self.put(offset.inputs['Scale'], self.tone)
        base = self.n('ShaderNodeVectorMath', operation='ADD')
        self.put(base.inputs[0], self.pos)
        self.put(base.inputs[1], offset.outputs[0])
        self.vec = base.outputs[0]
        self.flat = base.outputs[0]
        tile = OPT.get('tile')
        if tile:
            self._periodic(tile, offset.outputs[0])

    def _periodic(self, tile, offset):
        """Texture coordinates that repeat every tile period along x (and y): the position goes around a circle of
        the period's length in an extra dimension, so 4D noise continues across the seam."""
        sep = self.n('ShaderNodeSeparateXYZ')
        self.put(sep.inputs[0], self.pos)
        px = float(tile[0])
        py = float(tile[1]) if len(tile) > 1 else 0.0
        kx = 2 * math.pi / px
        cos_x = self.math('MULTIPLY', self.math('COSINE', self.math('MULTIPLY', sep.outputs[0], kx)), 1 / kx)
        sin_x = self.math('MULTIPLY', self.math('SINE', self.math('MULTIPLY', sep.outputs[0], kx)), 1 / kx)
        combine = self.n('ShaderNodeCombineXYZ')
        if py:
            ky = 2 * math.pi / py
            cos_y = self.math('MULTIPLY', self.math('COSINE', self.math('MULTIPLY', sep.outputs[1], ky)), 1 / ky)
            sin_y = self.math('MULTIPLY', self.math('SINE', self.math('MULTIPLY', sep.outputs[1], ky)), 1 / ky)
            z = sep.outputs[2]
            self.put(combine.inputs[0], self.math('ADD', cos_x, self.math('MULTIPLY', z, 0.37)))
            self.put(combine.inputs[1], self.math('ADD', sin_x, self.math('MULTIPLY', z, 0.61)))
            self.put(combine.inputs[2], self.math('ADD', cos_y, self.math('MULTIPLY', z, -0.5)))
            self.w = self.math('ADD', sin_y, self.math('MULTIPLY', z, 0.43))
        else:
            self.put(combine.inputs[0], cos_x)
            self.put(combine.inputs[1], sep.outputs[1])
            self.put(combine.inputs[2], sep.outputs[2])
            self.w = sin_x
        moved = self.n('ShaderNodeVectorMath', operation='ADD')
        self.put(moved.inputs[0], combine.outputs[0])
        self.put(moved.inputs[1], offset)
        self.vec = moved.outputs[0]

    def n(self, kind, **props):
        node = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(node, k, v)
        return node

    def put(self, sock, v):
        if v is None:
            return
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, sock)
        elif isinstance(v, (int, float)):
            try:
                sock.default_value = v
            except TypeError:
                sock.default_value = (v, v, v, 1.0)[:len(sock.default_value)]
        else:
            v = tuple(v)
            size = len(sock.default_value)
            sock.default_value = (v + (1.0,))[:size] if len(v) < size else v[:size]

    def math(self, op, a, b=None, c=None, clamp=False):
        node = self.n('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            self.put(node.inputs[i], v)
        return node.outputs[0]

    def scaled(self, scale, stretch=None):
        mapping = self.n('ShaderNodeMapping')
        self.put(mapping.inputs[0], self.vec)
        s = [scale, scale, scale]
        if stretch:
            s[AXES.index(stretch[0])] *= stretch[1]
        mapping.inputs['Scale'].default_value = s
        return mapping.outputs[0]

    def noise(self, scale, detail=3.0, rough=0.5, stretch=None, distortion=0.0, out='Fac'):
        node = self.n('ShaderNodeTexNoise', noise_dimensions='4D' if self.w is not None else '3D')
        self.put(node.inputs['Vector'], self.scaled(scale, stretch))
        if self.w is not None:
            self.put(node.inputs['W'], self.math('MULTIPLY', self.w, scale))
        node.inputs['Scale'].default_value = 1.0
        node.inputs['Detail'].default_value = detail
        node.inputs['Roughness'].default_value = rough
        node.inputs['Distortion'].default_value = distortion
        return node.outputs[out]

    def scaled_axis(self, index, scale):
        """One coordinate of the texture coordinates, times ``scale``."""
        sep = self.n('ShaderNodeSeparateXYZ')
        self.put(sep.inputs[0], self.vec)
        return self.math('MULTIPLY', sep.outputs[index], scale)

    def voronoi(self, scale, feature='F1', out='Distance', stretch=None, randomness=1.0):
        node = self.n('ShaderNodeTexVoronoi', voronoi_dimensions='4D' if self.w is not None else '3D', feature=feature)
        self.put(node.inputs['Vector'], self.scaled(scale, stretch))
        if self.w is not None:
            self.put(node.inputs['W'], self.math('MULTIPLY', self.w, scale))
        node.inputs['Scale'].default_value = 1.0
        node.inputs['Randomness'].default_value = randomness
        return node.outputs[out]

    def ramp(self, fac, stops):
        node = self.n('ShaderNodeValToRGB')
        elements = node.color_ramp.elements
        while len(elements) < len(stops):
            elements.new(0.5)
        for e, (p, c) in zip(elements, stops):
            e.position = p
            e.color = (c, c, c, 1.0) if isinstance(c, (int, float)) else tuple(c)[:3] + (1.0,)
        self.put(node.inputs[0], fac)
        return node.outputs[0]

    def mix(self, fac, a, b, blend='MIX'):
        node = self.n('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        self.put(node.inputs[0], fac)
        self.put(node.inputs[6], a)
        self.put(node.inputs[7], b)
        return node.outputs[2]

    def mixf(self, fac, a, b):
        node = self.n('ShaderNodeMix', data_type='FLOAT')
        self.put(node.inputs[0], fac)
        self.put(node.inputs[2], a)
        self.put(node.inputs[3], b)
        return node.outputs[0]

    def step(self, a, b, x):
        node = self.n('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
        self.put(node.inputs[0], x)
        node.inputs[1].default_value, node.inputs[2].default_value = a, b
        return node.outputs[0]

    def value(self, col, amount):
        """``col`` with its brightness scaled by ``amount`` (a socket or number)."""
        hsv = self.n('ShaderNodeHueSaturation')
        self.put(hsv.inputs['Color'], col)
        self.put(hsv.inputs['Value'], amount)
        return hsv.outputs[0]

    def hue(self, col, shift, saturation=1.0):
        hsv = self.n('ShaderNodeHueSaturation')
        self.put(hsv.inputs['Color'], col)
        self.put(hsv.inputs['Hue'], shift)
        self.put(hsv.inputs['Saturation'], saturation)
        return hsv.outputs[0]

    def cavity(self, dist):
        """1 in creases and corners, 0 on open surfaces: the mask that dirt reads. The finishing step bakes it once."""
        node = self.n('ShaderNodeAmbientOcclusion', samples=8)
        node.inputs['Distance'].default_value = dist
        out = self.math('SUBTRACT', 1.0, node.outputs['AO'])
        out.node.label = 'wasd_cavity'
        return out

    def edge(self, radius):
        """1 on convex edges, 0 on flat surfaces: the mask that wear reads. The finishing step bakes it once."""
        bevel = self.n('ShaderNodeBevel', samples=6)
        bevel.inputs['Radius'].default_value = radius
        dot = self.n('ShaderNodeVectorMath', operation='DOT_PRODUCT')
        self.put(dot.inputs[0], bevel.outputs[0])
        self.put(dot.inputs[1], self.normal)
        out = self.math('SUBTRACT', 1.0, dot.outputs['Value'])
        out.node.label = 'wasd_edge'
        return out

    def axis_of(self, vec, index):
        if not hasattr(self, '_split') or self._split[0] is not vec:
            sep = self.n('ShaderNodeSeparateXYZ')
            self.put(sep.inputs[0], vec)
            self._split = (vec, sep)
        return self._split[1].outputs[index]

    def weights(self, sharpness=4.0):
        """Blend weights of the three projections, from the normal: |n|^k, summing to 1."""
        if getattr(self, '_weights', None) is None:
            normal = self.n('ShaderNodeSeparateXYZ')
            self.put(normal.inputs[0], self.normal)
            powers = [self.math('POWER', self.math('ABSOLUTE', normal.outputs[i]), sharpness) for i in range(3)]
            total = self.math('ADD', self.math('ADD', powers[0], powers[1]), self.math('ADD', powers[2], 1e-6))
            self._weights = [self.math('DIVIDE', p, total) for p in powers]
            self._normal_axes = normal
            self._signs = [self.math('SIGN', normal.outputs[i]) for i in range(3)]
            for i in range(3):
                # SIGN gives 0 on a face exactly in a plane: count it as facing +.
                self._signs[i] = self.math('ADD', self._signs[i], self.math('LESS_THAN', self.math('ABSOLUTE', normal.outputs[i]), 1e-6))
        return self._weights

    def planes(self, grain_axis, image_grain):
        """For each projection (the plane facing x, y, z) the indices of the coordinates that become the image's u
        and v: the grain axis runs along the image's grain on the two planes that contain it."""
        out = []
        for a in range(3):
            u, v = [i for i in range(3) if i != a]
            if image_grain and grain_axis is not None and grain_axis != a:
                other = u if v == grain_axis else v
                u, v = (grain_axis, other) if image_grain == 'u' else (other, grain_axis)
            out.append((u, v))
        return out

    def triplanar(self, path, noncolor, repeat, planes, channels=3):
        """An image projected along the three axes and blended by the normal: one repeat every ``repeat`` (x, y, z)
        meters, the u axis mirrored on faces that look the other way so nothing reads mirrored. Returns the blended
        output and the three samples."""
        image = bpy.data.images.load(path, check_existing=True)
        if noncolor:
            image.colorspace_settings.name = 'Non-Color'
        image['wasd_photo'] = max(float(image.get('wasd_photo', 0.0)), max(repeat))
        weights = self.weights()
        samples = []
        for a, (u, v) in enumerate(planes):
            combine = self.n('ShaderNodeCombineXYZ')
            self.put(combine.inputs[0], self.math('MULTIPLY', self.math('MULTIPLY', self.axis_of(self.flat, u), 1.0 / repeat[u]), self._signs[a]))
            self.put(combine.inputs[1], self.math('MULTIPLY', self.axis_of(self.flat, v), 1.0 / repeat[v]))
            node = self.n('ShaderNodeTexImage')
            node.image = image
            node.interpolation = 'Linear'
            self.put(node.inputs[0], combine.outputs[0])
            samples.append(node.outputs['Color'])
        if channels == 1:
            out = None
            for s, wgt in zip(samples, weights):
                gray = self.n('ShaderNodeSeparateColor')
                self.put(gray.inputs[0], s)
                term = self.math('MULTIPLY', gray.outputs[0], wgt)
                out = term if out is None else self.math('ADD', out, term)
            return out, samples
        out = None
        for s, wgt in zip(samples, weights):
            scaled = self.n('ShaderNodeVectorMath', operation='SCALE')
            self.put(scaled.inputs[0], s)
            self.put(scaled.inputs['Scale'], wgt)
            if out is None:
                out = scaled.outputs[0]
            else:
                add = self.n('ShaderNodeVectorMath', operation='ADD')
                self.put(add.inputs[0], out)
                self.put(add.inputs[1], scaled.outputs[0])
                out = add.outputs[0]
        return out, samples

    def triplanar_normal(self, path, repeat, planes, strength):
        """A tangent-space normal map projected along the three axes and blended into one world-space normal (the
        whiteout blend of each projection with the surface normal)."""
        _, samples = self.triplanar(path, True, repeat, planes)
        weights = self.weights()
        axes = self._normal_axes
        total = None
        for a, ((u, v), sample) in enumerate(zip(planes, samples)):
            t = self.n('ShaderNodeSeparateColor')
            self.put(t.inputs[0], sample)
            tx = self.math('MULTIPLY', self.math('MULTIPLY_ADD', t.outputs[0], 2.0, -1.0), strength)
            ty = self.math('MULTIPLY', self.math('MULTIPLY_ADD', t.outputs[1], 2.0, -1.0), strength)
            tz = self.math('ABSOLUTE', self.math('MULTIPLY_ADD', t.outputs[2], 2.0, -1.0))
            world = [None, None, None]
            world[u] = self.math('ADD', self.math('MULTIPLY', tx, self._signs[a]), axes.outputs[u])
            world[v] = self.math('ADD', ty, axes.outputs[v])
            world[a] = self.math('MULTIPLY', tz, axes.outputs[a])
            combine = self.n('ShaderNodeCombineXYZ')
            for i in range(3):
                self.put(combine.inputs[i], world[i])
            unit_vector = self.n('ShaderNodeVectorMath', operation='NORMALIZE')
            self.put(unit_vector.inputs[0], combine.outputs[0])
            scaled = self.n('ShaderNodeVectorMath', operation='SCALE')
            self.put(scaled.inputs[0], unit_vector.outputs[0])
            self.put(scaled.inputs['Scale'], weights[a])
            if total is None:
                total = scaled.outputs[0]
            else:
                add = self.n('ShaderNodeVectorMath', operation='ADD')
                self.put(add.inputs[0], total)
                self.put(add.inputs[1], scaled.outputs[0])
                total = add.outputs[0]
        result = self.n('ShaderNodeVectorMath', operation='NORMALIZE')
        self.put(result.inputs[0], total)
        return result.outputs[0]

    def finish(self, col, rough, metal, height, bump, bump_distance, normal=None):
        """Wire color, roughness, metalness, and a height for the normal (on top of ``normal``, a world-space normal
        from a photo set) into the Principled BSDF."""
        self.put(self.P.inputs['Base Color'], col)
        self.put(self.P.inputs['Roughness'], rough)
        self.put(self.P.inputs['Metallic'], metal)
        if height is not None and bump > 0:
            node = self.n('ShaderNodeBump')
            node.inputs['Strength'].default_value = min(1.0, 0.6 * bump)
            node.inputs['Distance'].default_value = bump_distance
            self.put(node.inputs['Height'], height)
            if normal is not None:
                self.put(node.inputs['Normal'], normal)
            self.put(self.P.inputs['Normal'], node.outputs[0])
        elif normal is not None:
            self.put(self.P.inputs['Normal'], normal)
        return self.m


def _layers(n, col, rough, metal, c1, c2, kind, scale, wear, dirt, metallic, rough0):
    """Dirt in creases and wear on edges, shared by every preset and pbr(): rust and bare metal on metals; on wood,
    leather, cloth, and fur, darker handled edges with a few light chips; on stone, bone, and clay, paler chipped
    edges."""
    s = scale
    if dirt > 0:
        breakup = n.step(0.3, 0.65, n.noise(5 * s, 3, 0.6))
        cavity = n.math('MULTIPLY', n.step(0.12, 0.7, n.cavity(0.1 / s)), n.math('ADD', 0.35, n.math('MULTIPLY', breakup, 0.65)))
        cavity = n.math('MULTIPLY', cavity, min(1.0, dirt * 1.4), clamp=True)
        if metallic:
            rust = n.ramp(n.noise(9 * s, 4, 0.65), [(0.35, (0.10, 0.035, 0.012)), (0.7, (0.22, 0.085, 0.03))])
            col = n.mix(cavity, col, rust)
            metal = n.mixf(cavity, metal, 0.0)
            rough = n.mixf(cavity, rough, 0.9)
        else:
            grime = _mul(c1, 0.35)
            col = n.mix(cavity, col, grime)
            rough = n.mixf(n.math('MULTIPLY', cavity, 0.5), rough, min(1.0, rough0 + 0.15))
    if wear > 0:
        chip_noise = n.noise(11 * s, 4, 0.7)
        edge = n.step(0.04, 0.32, n.edge(0.012 / s))
        amount = min(1.0, wear * 1.5)
        if metallic:
            chips = n.step(0.42, 0.62, chip_noise)
            edges = n.math('MULTIPLY', n.math('MULTIPLY', edge, chips), amount, clamp=True)
            bare = _lerp(c2, (0.62, 0.62, 0.64), 0.45) if kind in ('iron', 'steel') else _mul(c2, 1.25)
            col = n.mix(edges, col, bare)
            rough = n.mixf(edges, rough, max(0.2, rough0 - 0.2))
            metal = n.mixf(edges, metal, 1.0)
        elif kind in ('wood', 'bark', 'leather', 'cloth', 'fur', 'meat'):
            # Hands and use darken and polish the edges of wood and leather; only the top of the chip noise
            # breaks through to a lighter fresh surface.
            handled = n.math('MULTIPLY', n.math('MULTIPLY', edge, n.step(0.35, 0.6, chip_noise)), amount * 0.7, clamp=True)
            col = n.mix(handled, col, _mul(c1, 0.6))
            rough = n.mixf(handled, rough, max(0.3, rough0 - 0.15))
            fresh = n.math('MULTIPLY', n.math('MULTIPLY', edge, n.step(0.66, 0.74, chip_noise)), amount, clamp=True)
            col = n.mix(fresh, col, _lerp(c2, (0.55, 0.45, 0.33), 0.2))
        else:
            chips = n.step(0.58, 0.7, chip_noise)
            edges = n.math('MULTIPLY', n.math('MULTIPLY', edge, chips), amount, clamp=True)
            col = n.mix(edges, col, _lerp(c2, (0.9, 0.86, 0.8), 0.2 if kind in ('stone', 'brick', 'bone', 'plain', 'clay') else 0.1))
    return col, rough, metal


def _photo(n, kind, c1, c2, axis, scale, rough0, metal0):
    """Color, roughness, metalness, and a world-space normal from the photo set behind ``kind``, tinted so that its
    mean is the middle of ``c1`` and ``c2`` and its contrast is theirs, or None when the set is missing."""
    key, meters, image_grain, strength, hue = PHOTOS[kind]
    info = _sets().get(key)
    folder = os.path.join(TEXTURES, key)
    if not info or not os.path.exists(os.path.join(folder, 'color.jpg')):
        return None
    repeat = _tile_scale(meters / float(scale))
    planes = n.planes(AXES.index(axis), image_grain)
    photo, _ = n.triplanar(os.path.join(folder, 'color.jpg'), False, repeat, planes)
    mean = Vector(info['mean'])
    middle = _lerp(c1, c2, 0.5)
    spread = (info['p90'] - info['p10']) / max(info['lum'], 1e-4)
    wanted = (luminance(c2) - luminance(c1)) / max(luminance(middle), 1e-4)
    contrast = min(1.6, max(0.25, wanted / max(spread, 1e-4)))
    # The photo over its mean is 1 on average (its light and dark, with part of its own hue); its swing about 1 is
    # scaled to the wanted contrast, then times the middle tone.
    gray = n.n('ShaderNodeRGBToBW')
    n.put(gray.inputs[0], photo)
    light = n.n('ShaderNodeCombineXYZ')
    level = n.math('DIVIDE', gray.outputs[0], max(info['lum'], 1e-4))
    for i in range(3):
        n.put(light.inputs[i], level)
    relative = n.n('ShaderNodeVectorMath', operation='DIVIDE')
    n.put(relative.inputs[0], photo)
    n.put(relative.inputs[1], tuple(max(c, 1e-4) for c in mean))
    blend = n.n('ShaderNodeMix', data_type='VECTOR')
    n.put(blend.inputs[0], hue)
    n.put(blend.inputs[4], light.outputs[0])
    n.put(blend.inputs[5], relative.outputs[0])
    swing = n.n('ShaderNodeVectorMath', operation='MULTIPLY_ADD')
    n.put(swing.inputs[0], blend.outputs[1])
    n.put(swing.inputs[1], (contrast,) * 3)
    n.put(swing.inputs[2], (1 - contrast,) * 3)
    floor = n.n('ShaderNodeVectorMath', operation='MAXIMUM')
    n.put(floor.inputs[0], swing.outputs[0])
    n.put(floor.inputs[1], (0.05, 0.05, 0.05))
    tinted = n.n('ShaderNodeVectorMath', operation='MULTIPLY')
    n.put(tinted.inputs[0], floor.outputs[0])
    n.put(tinted.inputs[1], middle)
    col = tinted.outputs[0]
    rough = rough0
    if os.path.exists(os.path.join(folder, 'rough.jpg')):
        r, _ = n.triplanar(os.path.join(folder, 'rough.jpg'), True, repeat, planes, channels=1)
        rough = n.math('ADD', rough0, n.math('MULTIPLY', n.math('SUBTRACT', r, info.get('rough_mean', 0.5)), 0.8), clamp=True)
    metal = metal0
    if metal0 > 0 and os.path.exists(os.path.join(folder, 'metal.jpg')):
        m, _ = n.triplanar(os.path.join(folder, 'metal.jpg'), True, repeat, planes, channels=1)
        metal = n.math('MULTIPLY_ADD', m, 0.6 * metal0, 0.4 * metal0)
    normal = None
    if os.path.exists(os.path.join(folder, 'normal.jpg')):
        normal = n.triplanar_normal(os.path.join(folder, 'normal.jpg'), repeat, planes, strength)
    return col, rough, metal, normal


def _tones(kind, color, color2):
    """The dark and light tone of a material: the preset's, both as given, or, from ``color`` alone, tones around it
    as far apart as the preset's."""
    d = PRESETS[kind]
    if color is None and color2 is None:
        return d['color'], d['color2']
    if color is None:
        raise ValueError('material: give color2 together with color')
    c = _color(color, 'material: color')
    if color2 is not None:
        return c, _color(color2, 'material: color2')
    middle = luminance(_lerp(d['color'], d['color2'], 0.5))
    return _mul(c, luminance(d['color']) / middle), _mul(c, luminance(d['color2']) / middle)


def _remember(m, maker, args):
    """Store how a source material was made, so that the finishing step can make it again when options(tile=...)
    came after it and the planks can turn its grain."""
    m['wasd_maker'] = maker
    m['wasd_args'] = json.dumps(args)
    m['wasd_tile'] = json.dumps(_tile_key())


def _tile_key():
    tile = OPT.get('tile')
    return [float(v) for v in tile] if tile else None


def remake(m):
    """The source material ``m`` made again under the current options, or None when it was not made by material()
    or pbr() or needs no change."""
    if 'wasd_args' not in m or json.loads(m['wasd_tile']) == _tile_key():
        return None
    args = json.loads(m['wasd_args'])
    return material(**args) if m['wasd_maker'] == 'material' else pbr(**args)


PATTERN = ('kind', 'color', 'color2', 'scale')
"""The arguments of material() that draw its pattern, which the finishing step measures once for all the materials
made with the same ones."""


def pattern_key(m):
    """The arguments in ``PATTERN`` that made ``m``, as a JSON string, when material() made it; None otherwise."""
    if m.get('wasd_maker') != 'material':
        return None
    args = json.loads(m['wasd_args'])
    return json.dumps({key: args[key] for key in PATTERN}, sort_keys=True)


def middle_luminance(key):
    """The luminance of the middle tone of the pattern whose pattern_key is ``key``: of ``color`` when it was given
    alone, also where its light tone stops at 1, so that the middle of the two tones is darker; of the linear mean of
    ``color`` and ``color2`` when both were; and of the middle of the preset's two tones when neither was."""
    args = json.loads(key)
    if args['color'] is not None and args['color2'] is None:
        return luminance(_color(args['color'], 'material: color'))
    return luminance(_lerp(*_tones(args['kind'], args['color'], args['color2']), 0.5))


GRAINED = ('wood', 'bark', 'fur', 'leather', 'iron', 'steel', 'brass', 'gold', 'cloth', 'meat')

def with_axis(m, axis):
    """``m`` with its grain along ``axis``: the same material when it has no grain or already runs that way. The
    turned copy keeps the name ``m`` exports under, and a later call for ``m`` and ``axis`` returns it while it is among
    the scene's materials."""
    if m is None or 'wasd_args' not in m or m.get('wasd_maker') != 'material':
        return m
    args = json.loads(m['wasd_args'])
    if args.get('kind') not in GRAINED or args.get('axis') == axis:
        return m
    # Found by its properties, not kept in Python, which would hold a freed material after a new scene or an undo.
    for turned in bpy.data.materials:
        if turned.get('wasd_turned') == axis and turned.get('wasd_turned_from') == m:
            return turned
    turned = material(**dict(args, axis=axis, name=None))
    turned['wasd_source'] = m.get('wasd_source') or m
    turned['wasd_turned_from'] = m
    turned['wasd_turned'] = axis
    return turned


def material(kind='plain', color=None, color2=None, scale=1.0, wear=0.3, dirt=0.5, rough=None, bump=1.0, axis='z',
             name=None):
    """A source material that the finishing step bakes into the model's atlas. ``kind`` picks a preset; ``color`` is its
    middle tone, or with ``color2`` its dark and light tones, in linear RGB from 0 to 1 or as an sRGB '#rrggbb', as a
    color picker gives it. The finishing step brightens the preset's pattern toward the middle tone (with ``color2``,
    the linear mean of the two tones) by up to 2.5 times, as measured on a flat surface without wear or dirt; it never
    darkens a pattern, and it stops where the pattern's brightest 2 percent reach 1, where channels stop, so a light or
    saturated color bakes darker. Piece tones, wear, dirt, tints, and the crease shading vary the color from there.
    ``scale`` above 1 makes the pattern smaller; ``wear`` marks exposed edges (bare metal on metals); ``dirt`` darkens
    creases (rust on metals); ``rough`` sets the roughness; ``bump`` scales the relief that the preset draws, up to
    about 1.7 (stone, brick, wood, bark, iron, steel, and leather keep their photo's relief even at 0); ``axis`` is the
    grain or hair direction, 'x', 'y', or 'z'; ``name`` keeps the material under that name in the .glb, for a game that
    finds it by name (unnamed materials share one material named after the model). 'brick' draws brickwork on any shape,
    courses about 7 cm high of bricks 10 to 25 cm long with their mortar; 'skin' is a hide of raised cells about 1 cm
    across, as on a snout or a lizard; 'clay' is dried clay, cracked in places into plates about 14 cm across (5 cm at
    ``scale`` 3). A material that no face has is left out."""
    if kind not in PRESETS:
        raise ValueError(f'material: unknown kind {kind!r}. Kinds: {", ".join(KINDS)}.')
    if axis not in AXES:
        raise ValueError(f"material: axis is 'x', 'y', or 'z'; got {axis!r}")
    scale = number(scale, 'material: scale', 1e-3)
    wear = unit(wear, 'material: wear')
    dirt = unit(dirt, 'material: dirt')
    bump = number(bump, 'material: bump', 0.0)
    if rough is not None:
        rough = unit(rough, 'material: rough')
    if name is not None and (not isinstance(name, str) or not name):
        raise ValueError(f'material: name is a non-empty string; got {name!r}')
    d = PRESETS[kind]
    c1, c2 = _tones(kind, color, color2)
    r0 = d['rough'] if rough is None else float(rough)
    metallic = d['metal'] > 0
    n = Nodes(name or kind.capitalize(), auto=name is None)
    n.m['wasd_kind'] = kind
    n.m['wasd_asked'] = json.dumps([srgb_hex(c) for c in ((c1, c2) if color2 is not None or color is None else
                                                         (_color(color, 'material: color'),))])
    _remember(n.m, 'material', dict(kind=kind, color=_plain(color), color2=_plain(color2), scale=scale, wear=wear,
                                     dirt=dirt, rough=rough, bump=bump, axis=axis, name=name))
    s = float(scale)
    tone = n.tone
    big = n.noise(1.3 * s, 4, 0.55)
    mid = n.noise(5.5 * s, 3, 0.55)
    fine = n.noise(38 * s, 3, 0.62)
    rgh, met = r0, float(d['metal'])
    bump_distance = 0.003 / s
    photo = _photo(n, kind, c1, c2, axis, s, r0, float(d['metal'])) if kind in PHOTOS else None
    normal = None
    if photo is not None:
        col, rgh, met, normal = photo
        # The photo carries the fine detail; slow noise adds the large patches a repeat would not.
        col = n.mix(n.math('MULTIPLY', n.step(0.42, 0.75, big), 0.35), col, _mul(c1, 0.8))
        height = n.math('ADD', n.math('MULTIPLY', big, 0.4), n.math('MULTIPLY', mid, 0.2))
        bump_distance = 0.004 / s
        if kind == 'stone':
            cast = n.mix(n.math('FRACT', n.math('MULTIPLY', tone, 13.7)), (0.97, 0.99, 1.04), (1.03, 1.0, 0.96))
            col = n.mix(1.0, col, cast, 'MULTIPLY')
            stain = n.step(0.56, 0.78, n.noise(2.2 * s, 3, 0.55, ('z', 0.22)))
            col = n.mix(n.math('MULTIPLY', stain, 0.3), col, _mul(c1, 0.55))
            bump_distance = 0.012 / s
        elif kind == 'iron':
            pits = n.step(0.1, 0.01, n.voronoi(30 * s))
            col = n.mix(n.math('MULTIPLY', pits, 0.45), col, _mul(c1, 0.45))
            height = n.math('SUBTRACT', height, n.math('MULTIPLY', pits, 0.5))
        elif kind == 'steel':
            stains = n.step(0.5, 0.72, n.noise(3.5 * s, 4, 0.6))
            spots = n.step(0.06, 0.0, n.voronoi(18 * s, randomness=1.0))
            col = n.mix(n.math('MULTIPLY', n.math('ADD', stains, n.math('MULTIPLY', spots, 0.6)), 0.3, clamp=True), col, _mul(c1, 0.6))
            rgh = n.mixf(stains, rgh, min(1.0, r0 + 0.15))
    else:
        col = n.ramp(n.math('ADD', n.math('MULTIPLY', big, 0.75), n.math('MULTIPLY', mid, 0.25)), [(0.32, c1), (0.68, c2)])
        height = n.math('ADD', n.math('MULTIPLY', big, 0.15), n.math('MULTIPLY', fine, 0.25))
        if kind in ('stone', 'brick', 'mortar', 'plain', 'bone', 'clay'):
            patches = n.ramp(n.noise(3.2 * s, 2, 0.5), [(0.4, (1.0, 1.0, 1.0)), (0.75, _lerp(c1, c2, 0.15))])
            if kind in ('stone', 'brick'):
                blot = n.noise(3.0 * s, 6, 0.62)
                col = n.ramp(n.math('ADD', n.math('MULTIPLY', blot, 0.7), n.math('MULTIPLY', mid, 0.3)),
                             [(0.36, c1), (0.5, _lerp(c1, c2, 0.5)), (0.64, c2)])
                cast = n.mix(n.math('FRACT', n.math('MULTIPLY', tone, 13.7)), (0.97, 0.99, 1.04), (1.03, 1.0, 0.96))
                col = n.mix(1.0, col, cast, 'MULTIPLY')
                stain = n.step(0.56, 0.78, n.noise(2.2 * s, 3, 0.55, ('z', 0.22)))
                col = n.mix(n.math('MULTIPLY', stain, 0.35), col, _mul(c1, 0.55))
                grain = n.noise(55 * s, 2, 0.6)
                col = n.mix(n.math('MULTIPLY', n.math('SUBTRACT', grain, 0.5), 0.7, clamp=True), col, _mul(c2, 1.3))
                col = n.mix(n.math('MULTIPLY', n.math('SUBTRACT', 0.5, grain), 0.7, clamp=True), col, _mul(c1, 0.6))
                pits = n.step(0.1, 0.01, n.voronoi(24 * s))
                col = n.mix(n.math('MULTIPLY', pits, 0.5), col, _mul(c1, 0.4))
                relief = n.noise(3.0 * s, 6, 0.6)
                rough_face = n.noise(14 * s, 4, 0.65)
                height = n.math('ADD', n.math('MULTIPLY', relief, 1.2), n.math('MULTIPLY', rough_face, 0.45))
                height = n.math('SUBTRACT', n.math('ADD', height, n.math('MULTIPLY', grain, 0.3)), n.math('MULTIPLY', pits, 0.45))
                rgh = n.mixf(grain, r0 - 0.1, min(1.0, r0 + 0.08))
                bump_distance = 0.012 / s
            elif kind == 'clay':
                col = n.mix(0.35, col, patches, 'MULTIPLY')
                pores = n.step(0.08, 0.0, n.voronoi(60 * s))
                col = n.mix(n.math('MULTIPLY', pores, 0.35), col, _mul(c1, 0.6))
                cracks = n.step(0.035, 0.0, n.voronoi(7 * s, 'DISTANCE_TO_EDGE', randomness=0.9))
                cracks = n.math('MULTIPLY', cracks, n.step(0.4, 0.6, n.noise(2.5 * s, 3, 0.5)))
                col = n.mix(n.math('MULTIPLY', cracks, 0.8), col, _mul(c1, 0.35))
                height = n.math('SUBTRACT', n.math('ADD', n.math('MULTIPLY', mid, 0.4), n.math('MULTIPLY', fine, 0.3)),
                                n.math('MULTIPLY', cracks, 0.8))
                rgh = n.mixf(fine, r0 - 0.06, min(1.0, r0 + 0.06))
                bump_distance = 0.004 / s
            else:
                col = n.mix(0.25 if kind != 'mortar' else 0.4, col, patches, 'MULTIPLY')
                col = n.mix(n.math('MULTIPLY', fine, 0.3), col, _mul(c2, 1.15))
                if kind == 'mortar':
                    grit = n.step(0.1, 0.0, n.voronoi(90 * s))
                    col = n.mix(n.math('MULTIPLY', grit, 0.4), col, _mul(c2, 1.4))
                    height = n.math('ADD', n.math('MULTIPLY', fine, 0.6), n.math('MULTIPLY', grit, 0.3))
                rgh = n.mixf(fine, r0 - 0.05, min(1.0, r0 + 0.05))
        elif kind in ('wood', 'bark'):
            long = (axis, 0.06)
            rings = n.math('PINGPONG', n.math('MULTIPLY', n.noise(2.2 * s, 3, 0.5, long, distortion=0.25), 7.0), 1.0)
            streak = n.noise(55 * s, 4, 0.62, (axis, 0.035))
            fibre = n.noise(160 * s, 2, 0.5, (axis, 0.02))
            grain = n.math('ADD', n.math('MULTIPLY', rings, 0.55), n.math('ADD', n.math('MULTIPLY', streak, 0.35), n.math('MULTIPLY', fibre, 0.1)))
            col = n.ramp(grain, [(0.18, c1), (0.5, _lerp(c1, c2, 0.62)), (0.82, c2)])
            col = n.mix(n.math('MULTIPLY', n.step(0.45, 0.7, big), 0.45), col, _mul(c1, 0.75))
            knots = n.step(0.07, 0.0, n.voronoi(2.6 * s, 'F1', stretch=(axis, 0.45), randomness=1.0))
            col = n.mix(n.math('MULTIPLY', knots, 0.75), col, _mul(c1, 0.55))
            height = n.math('ADD', n.math('MULTIPLY', streak, 0.8), n.math('ADD', n.math('MULTIPLY', rings, 0.2), n.math('MULTIPLY', fibre, 0.3)))
            height = n.math('SUBTRACT', height, n.math('MULTIPLY', knots, 0.4))
            rgh = n.mixf(streak, r0 - 0.08, min(1.0, r0 + 0.1))
            bump_distance = 0.002 / s
            if kind == 'bark':
                ridge = n.step(0.0, 0.3, n.voronoi(9 * s, 'DISTANCE_TO_EDGE', stretch=(axis, 0.22)))
                col = n.mix(ridge, _mul(c1, 0.45), col)
                moss = n.step(0.55, 0.75, n.noise(3 * s, 3, 0.6))
                col = n.mix(n.math('MULTIPLY', moss, 0.3), col, (0.05, 0.06, 0.025))
                height = n.math('ADD', n.math('MULTIPLY', height, 0.3), n.math('MULTIPLY', ridge, 2.0))
                bump_distance = 0.008 / s
        elif kind in ('iron', 'steel', 'brass', 'gold'):
            hammer = n.voronoi(16 * s, 'SMOOTH_F1')
            scratch = n.noise(90 * s, 2, 0.5, (axis, 0.04))
            blotch = n.noise(4 * s, 4, 0.6)
            col = n.ramp(n.math('ADD', n.math('MULTIPLY', blotch, 0.7), n.math('MULTIPLY', scratch, 0.3)), [(0.3, c1), (0.75, c2)])
            height = n.math('ADD', n.math('MULTIPLY', hammer, 0.9 if kind == 'iron' else 0.25), n.math('MULTIPLY', scratch, 0.2))
            rgh = n.mixf(n.math('ADD', n.math('MULTIPLY', blotch, 0.6), n.math('MULTIPLY', scratch, 0.4)), r0 - 0.12, min(1.0, r0 + 0.14))
            bump_distance = 0.0025 / s
        elif kind == 'leather':
            cells = n.step(0.0, 0.1, n.voronoi(70 * s, 'DISTANCE_TO_EDGE'))
            creases = n.step(0.02, 0.0, n.voronoi(9 * s, 'DISTANCE_TO_EDGE', stretch=(axis, 0.5)))
            col = n.mix(n.math('MULTIPLY', n.math('SUBTRACT', 1.0, cells), 0.35), col, _mul(c1, 0.6))
            col = n.mix(n.math('MULTIPLY', creases, 0.5), col, _mul(c1, 0.5))
            col = n.mix(n.math('MULTIPLY', n.step(0.55, 0.8, mid), 0.35), col, _mul(c2, 1.25))
            height = n.math('SUBTRACT', n.math('ADD', n.math('MULTIPLY', cells, 0.6), n.math('MULTIPLY', mid, 0.3)), n.math('MULTIPLY', creases, 0.6))
            rgh = n.mixf(cells, min(1.0, r0 + 0.12), r0 - 0.1)
            bump_distance = 0.0015 / s
        elif kind == 'cloth':
            warp_threads = n.math('SINE', n.math('MULTIPLY', n.scaled_axis(0, 320 * s), 1.0))
            weft_threads = n.math('SINE', n.math('MULTIPLY', n.scaled_axis(2 if axis != 'z' else 1, 320 * s), 1.0))
            weave = n.math('ADD', n.math('MULTIPLY', n.math('ADD', warp_threads, weft_threads), 0.25), 0.5)
            fuzz = n.noise(120 * s, 2, 0.5)
            col = n.mix(n.math('MULTIPLY', weave, 0.35), n.value(col, 0.75), col)
            col = n.mix(n.math('MULTIPLY', n.step(0.5, 0.8, fuzz), 0.25), col, _mul(c2, 1.15))
            height = n.math('ADD', weave, n.math('MULTIPLY', fuzz, 0.3))
            bump_distance = 0.0008 / s
        elif kind == 'fur':
            strands = n.noise(150 * s, 3, 0.7, (axis, 0.06))
            locks = n.noise(14 * s, 4, 0.6, (axis, 0.3))
            tips = n.noise(320 * s, 2, 0.6, (axis, 0.1))
            fur = n.math('ADD', n.math('MULTIPLY', strands, 0.5), n.math('ADD', n.math('MULTIPLY', locks, 0.4), n.math('MULTIPLY', tips, 0.1)))
            col = n.ramp(fur, [(0.3, _mul(c1, 0.45)), (0.45, c1), (0.6, _lerp(c1, c2, 0.6)), (0.72, c2)])
            col = n.mix(n.math('MULTIPLY', n.step(0.55, 0.8, big), 0.3), col, _mul(c2, 1.15))
            height = n.math('ADD', n.math('MULTIPLY', strands, 1.5), n.math('ADD', n.math('MULTIPLY', locks, 1.0), n.math('MULTIPLY', tips, 0.4)))
            rgh = n.mixf(strands, min(1.0, r0 + 0.08), r0 - 0.2)
            bump_distance = 0.006 / s
        elif kind == 'skin':
            pores = n.step(0.0, 0.12, n.voronoi(110 * s, 'DISTANCE_TO_EDGE'))
            flush = n.step(0.45, 0.75, n.noise(6 * s, 3, 0.5))
            col = n.mix(n.math('MULTIPLY', flush, 0.35), col, _lerp(c1, (0.55, 0.12, 0.1), 0.35))
            col = n.mix(n.math('MULTIPLY', n.math('SUBTRACT', 1.0, pores), 0.25), col, _mul(c1, 0.75))
            height = n.math('ADD', n.math('MULTIPLY', pores, 0.4), n.math('MULTIPLY', mid, 0.4))
            bump_distance = 0.0012 / s
        elif kind == 'meat':
            # Seared crust with charred patches, fibres along the axis, and glossy fat on about a tenth of it.
            fibres = n.noise(45 * s, 3, 0.6, (axis, 0.08))
            col = n.ramp(n.math('ADD', n.math('MULTIPLY', mid, 0.6), n.math('MULTIPLY', fibres, 0.4)),
                         [(0.3, c1), (0.55, _lerp(c1, c2, 0.6)), (0.75, c2)])
            char = n.step(0.25, 0.08, n.voronoi(6 * s, randomness=1.0))
            char = n.math('MULTIPLY', char, n.step(0.45, 0.65, n.noise(3 * s, 3, 0.6)))
            col = n.mix(char, col, (0.015, 0.01, 0.008))
            fat = n.step(0.68, 0.76, n.noise(4.5 * s, 3, 0.55))
            col = n.mix(n.math('MULTIPLY', fat, 0.8), col, _lerp(c2, (0.75, 0.55, 0.3), 0.45))
            rgh = n.mixf(fat, n.mixf(char, r0, 0.85), 0.25)
            height = n.math('SUBTRACT', n.math('ADD', n.math('MULTIPLY', fibres, 0.6), n.math('MULTIPLY', mid, 0.5)),
                            n.math('MULTIPLY', char, 0.3))
            bump_distance = 0.004 / s
        elif kind == 'gel':
            # A dark core, lighter on the bulges and the top, with flecks suspended inside.
            convex = n.step(0.02, 0.25, n.edge(0.05 / s))
            up = n.n('ShaderNodeSeparateXYZ')
            n.put(up.inputs[0], n.normal)
            light = n.math('ADD', n.math('MULTIPLY', convex, 0.6), n.math('MULTIPLY', n.math('MAXIMUM', up.outputs[2], 0.0), 0.5), clamp=True)
            col = n.mix(light, c1, c2)
            col = n.mix(n.math('MULTIPLY', n.step(0.45, 0.7, mid), 0.35), col, _mul(c1, 0.6))
            flecks = n.step(0.06, 0.0, n.voronoi(25 * s, randomness=1.0))
            col = n.mix(n.math('MULTIPLY', flecks, 0.5), col, _mul(c2, 1.6))
            height = n.math('MULTIPLY', mid, 0.3)
            rgh = n.mixf(mid, r0 - 0.08, r0 + 0.08)
            bump_distance = 0.002 / s
    vary = d['vary']
    col = n.value(col, n.math('ADD', 1.0 - vary, n.math('MULTIPLY', tone, 2 * vary)))
    if kind in ('wood', 'clay', 'brick'):
        col = n.hue(col, n.math('ADD', 0.49, n.math('MULTIPLY', n.math('FRACT', n.math('MULTIPLY', tone, 7.13)), 0.02)))
    col, rgh, met = _layers(n, col, rgh, met, c1, c2, kind, s, float(wear), float(dirt), metallic, r0)
    return n.finish(col, rgh, met, height, float(bump), bump_distance, normal)


def _plain(color):
    """A color argument as JSON keeps it: a hex string, or a list of numbers."""
    if color is None or isinstance(color, str):
        return color
    return [float(v) for v in color]


def _tile_scale(scale):
    """Per-axis repeat lengths of a photo texture: ``scale``, changed slightly along the axes a tiling piece repeats
    on so that the texture repeats a whole number of times per tile."""
    tile = OPT.get('tile') or ()
    out = [scale, scale, scale]
    for i, period in enumerate(tuple(tile)[:2]):
        if period:
            out[i] = period / max(1, round(period / scale))
    return out


def pbr(folder, scale=1.0, tint=None, wear=0.3, dirt=0.5, axis=None, name=None):
    """A source material from a downloaded Poly Haven or ambientCG texture set in ``folder``: the color, roughness,
    metalness, and normal maps found by file name, projected from three sides with one repeat every ``scale``
    meters (an image whose grain runs across it follows ``axis`` when given), under the ``wear`` and ``dirt`` layers
    of material(); ``tint`` multiplies the color, and ``name`` keeps the material under that name in the .glb, as
    material()'s does."""
    if not isinstance(folder, str) or not os.path.isdir(folder):
        raise ValueError(f'pbr: {folder} is not a folder')
    names = sorted(os.listdir(folder))
    files = pbr_files(names)
    if 'color' not in files:
        raise ValueError(f'pbr: no color map in {folder}; its image files: {", ".join(f for f in names if "." in f) or "none"}')
    scale = number(scale, 'pbr: scale', 1e-3)
    wear = unit(wear, 'pbr: wear')
    dirt = unit(dirt, 'pbr: dirt')
    if axis is not None and axis not in AXES:
        raise ValueError(f"pbr: axis is 'x', 'y', 'z', or None; got {axis!r}")
    path = {key: os.path.join(folder, value) for key, value in files.items()}
    n = Nodes(name or os.path.basename(os.path.normpath(folder)), auto=name is None)
    n.m['wasd_kind'] = 'pbr'
    _remember(n.m, 'pbr', dict(folder=folder, scale=scale, tint=_plain(tint), wear=wear, dirt=dirt, axis=axis,
                               name=name))
    repeat = _tile_scale(scale)
    planes = n.planes(None if axis is None else AXES.index(axis), 'u' if axis is not None else None)
    col, _ = n.triplanar(path['color'], False, repeat, planes)
    if tint is not None:
        col = n.mix(1.0, col, _color(tint, 'pbr: tint'), 'MULTIPLY')
        n.m['wasd_asked'] = json.dumps([srgb_hex(_color(tint, 'pbr: tint'))])
    if 'arm' in path:
        arm, _ = n.triplanar(path['arm'], True, repeat, planes)
        split = n.n('ShaderNodeSeparateColor')
        n.put(split.inputs[0], arm)
        rgh, met = split.outputs[1], split.outputs[2]
    else:
        rgh = n.triplanar(path['rough'], True, repeat, planes, channels=1)[0] if 'rough' in path else 0.8
        met = n.triplanar(path['metal'], True, repeat, planes, channels=1)[0] if 'metal' in path else 0.0
    metallic = 'metal' in path or 'arm' in path
    normal = n.triplanar_normal(path['normal'], repeat, planes, 1.0) if 'normal' in path else None
    height = None
    if normal is None:
        gray = n.n('ShaderNodeRGBToBW')
        n.put(gray.inputs[0], col)
        height = gray.outputs[0]
    c1 = (0.08, 0.07, 0.06)
    col, rgh, met = _layers(n, col, rgh, met, c1, (0.6, 0.58, 0.54), 'pbr', 1.0, float(wear), float(dirt), metallic, 0.7)
    return n.finish(col, rgh, met, height, 1.0, 0.01 * float(scale), normal)


def glow(kind='embers', color=(1.0, 0.33, 0.06), strength=5.0, scale=1.0, name=None):
    """An emissive material: ``kind`` is ``'embers'`` (glowing cracks and hot spots over charcoal) or ``'flat'`` (one
    glowing color), and it glows ``color`` times ``strength``, so the brighter it is, the paler it shows, in the picture
    as in the game: (1, 0.22, 0.04) is orange at 1 and pale yellow to peach at 5, and a deep red needs green and blue
    near 0 and a strength of 1 or less. It keeps its own small texture and its strength in the game, and its name in the
    .glb (GlowEmbers or GlowFlat unless ``name`` is given, with .001 added for each further glow of that name);
    ``scale`` above 1 makes the embers' pattern smaller, as material()'s does."""
    if kind not in GLOW_KINDS and kind != 'eye':
        raise ValueError(f'glow: unknown kind {kind!r}. Kinds: {", ".join(GLOW_KINDS)}.')
    color = _color(color, 'glow: color')
    strength = number(strength, 'glow: strength', 1e-6)
    scale = number(scale, 'glow: scale', 1e-3)
    if name is not None and (not isinstance(name, str) or not name):
        raise ValueError(f'glow: name is a non-empty string; got {name!r}')
    key = json.dumps([kind, list(color), float(strength), float(scale), name])
    # Found by its property, not kept in Python, which would hold a freed material after a new scene or an undo.
    for m in bpy.data.materials:
        if m.get('wasd_glow') == key:
            return m
    n = Nodes(name or ('Glow' + kind.capitalize()), 'glow')
    n.m['strength'] = float(strength)
    n.m['wasd_kind'] = kind
    n.m['wasd_glow'] = key
    s = float(scale)
    if kind == 'embers':
        cracks = n.step(0.07, 0.0, n.voronoi(8 * s, 'DISTANCE_TO_EDGE'))
        fine = n.step(0.05, 0.0, n.voronoi(22 * s, 'DISTANCE_TO_EDGE'))
        heat = n.noise(3.0 * s, 4, 0.6)
        hot = n.step(0.42, 0.66, heat)
        glow_amount = n.math('ADD', n.math('MULTIPLY', cracks, hot), n.math('MULTIPLY', fine, n.math('MULTIPLY', hot, 0.5)))
        glow_amount = n.math('ADD', glow_amount, n.math('MULTIPLY', n.step(0.58, 0.8, heat), 0.6), clamp=True)
        emission = n.ramp(glow_amount, [(0.0, (0.0, 0.0, 0.0)), (0.2, _mul(color, 0.12)), (0.6, color),
                                        (0.95, _lerp(color, (1.0, 0.85, 0.5), 0.6))])
        base = n.ramp(n.noise(14 * s, 3, 0.6), [(0.35, (0.012, 0.010, 0.009)), (0.75, (0.05, 0.042, 0.036))])
        base = n.mix(glow_amount, base, _mul(color, 0.6))
        n.put(n.P.inputs['Roughness'], 0.85)
    elif kind == 'eye':
        attribute = n.n('ShaderNodeAttribute', attribute_name='wasd_eye')
        normal = n.n('ShaderNodeVectorMath', operation='NORMALIZE')
        n.put(normal.inputs[0], attribute.outputs['Vector'])
        sep = n.n('ShaderNodeSeparateXYZ')
        n.put(sep.inputs[0], normal.outputs[0])
        d = sep.outputs[2]
        emission = n.ramp(d, [(0.45, (0, 0, 0)), (0.62, _mul(color, 0.45)), (0.86, color), (0.93, _lerp(color, (1, 1, 0.8), 0.3)), (0.95, (0, 0, 0))])
        base = n.ramp(d, [(0.4, (0.03, 0.02, 0.015)), (0.8, _mul(color, 0.45)), (0.95, (0.0, 0.0, 0.0))])
        n.put(n.P.inputs['Roughness'], 0.15)
    else:
        emission = color
        base = _mul(color, 0.5)
        n.put(n.P.inputs['Roughness'], 0.5)
    n.put(n.P.inputs['Base Color'], base)
    n.put(n.P.inputs['Emission Color'], emission)
    n.P.inputs['Emission Strength'].default_value = float(strength)
    return n.m


def flat(color, rough=0.5, metal=0.0, alpha=1.0, name='Flat'):
    """One constant ``color`` that the model keeps without a texture, as its own material named ``name`` (with .001
    added for each further flat of that name in other settings), with the roughness ``rough`` and the metalness
    ``metal``, from 0 to 1; ``alpha`` below 1 blends, for glass and liquids."""
    color = _color(color, 'flat: color')
    rough = unit(rough, 'flat: rough')
    metal = unit(metal, 'flat: metal')
    alpha = unit(alpha, 'flat: alpha')
    if not isinstance(name, str) or not name:
        raise ValueError(f'flat: name is a non-empty string; got {name!r}')
    key = json.dumps([list(color), float(rough), float(metal), float(alpha), str(name)])
    for m in bpy.data.materials:
        if m.get('wasd_flat') == key:
            return m
    n = Nodes(name, 'flat')
    n.m['wasd_flat'] = key
    n.put(n.P.inputs['Base Color'], color)
    n.P.inputs['Roughness'].default_value = float(rough)
    n.P.inputs['Metallic'].default_value = float(metal)
    n.P.inputs['Alpha'].default_value = float(alpha)
    if alpha < 1.0:
        n.m.surface_render_method = 'BLENDED'
    return n.m


def paint(ob, mat, where=None):
    """Give ``ob`` the material ``mat``, or only the faces for which ``where(points, normals)`` is true or above 0.5:
    N x 3 arrays of the faces' centers and normals in the model (meters, z up)."""
    common.mesh_object(ob, 'paint')
    if not isinstance(mat, bpy.types.Material):
        raise ValueError(f'paint: expected a material from material(), pbr(), glow(), or flat(); got {mat!r}')
    me = ob.data
    if mat.name not in [m.name for m in me.materials if m]:
        me.materials.append(mat)
    index = [m.name if m else None for m in me.materials].index(mat.name)
    count = len(me.polygons)
    current = np.zeros(count, np.int32)
    me.polygons.foreach_get('material_index', current)
    if where is None:
        current[:] = index
    else:
        centers = np.empty(count * 3)
        me.polygons.foreach_get('center', centers)
        normals = np.empty(count * 3)
        me.polygons.foreach_get('normal', normals)
        m = np.array(ob.matrix_world)
        centers = centers.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
        normals = normals.reshape(-1, 3) @ m[:3, :3].T
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
        chosen = common.call_where(where, centers, normals, 'paint') > 0.5
        current[chosen] = index
    me.polygons.foreach_set('material_index', current)
    me.update()
    return ob


def tint(ob, color, where=None, amount=1.0):
    """Blend ``color`` into the baked color of ``ob``, everywhere or where ``where(points, normals)`` is above 0 (1 is
    full), times ``amount``: soot, a pale belly, blood, moss. Points are positions in the model (meters, z up) and
    normals unit vectors, one per texel, so the mask is as sharp as the texture. ``where='occluded'`` puts the color
    in the creases and hollows that the crease shading finds, such as inside a firebox. It blends linear colors, where
    a dark color is near black, so a dark tint at an ``amount`` below 1 mostly darkens: for red blood, give a brighter
    red or an ``amount`` near 1. Later tints blend over earlier ones."""
    common.mesh_object(ob, 'tint')
    color = _color(color, 'tint: color')
    amount = number(amount, 'tint: amount', 0.0)
    if where is not None and where != 'occluded' and not callable(where):
        raise ValueError("tint: where is 'occluded' or a function of points (and normals) that returns one value "
                         'from 0 to 1 per point')
    shapes = set(int(i) for i in np.unique(common.read_face_ints(ob.data, common.SHAPE)))
    TINTS.append({'shapes': shapes, 'color': color, 'where': where, 'amount': float(amount),
                  'matrix': np.eye(4), 'object': ob.name})
    return ob


def copy_tints(old_shapes, new_shapes, matrix):
    """Give the faces of a copy the tints of the faces it copied: ``old_shapes`` maps to ``new_shapes`` and
    ``matrix`` takes a point of the copy back to where it came from."""
    for entry in list(TINTS):
        hit = entry['shapes'] & set(old_shapes)
        if not hit:
            continue
        mapped = {new_shapes[old_shapes.index(s)] for s in hit}
        TINTS.append(dict(entry, shapes=mapped, matrix=np.asarray(entry['matrix']) @ np.asarray(matrix)))


def eye(name, at, r, look=(0, -1, 0), color=(1.0, 0.6, 0.1), strength=4.0, mat_name='GlowEyes'):
    """A glowing eyeball of radius ``r`` at ``at`` whose pupil faces ``look``, glowing ``color`` at ``strength`` as
    glow() does; every eye of one color and strength shares one glow material named ``mat_name``, which the .glb keeps
    (eyes of another color or strength get another, named ``mat_name``.001 and so on)."""
    from .shapes import sphere  # shapes imports this module
    r = number(r, 'eye: r', 1e-6)
    look = Vector(common.vector(look, 3, 'eye: look'))
    if look.length < 1e-9:
        raise ValueError('eye: look is a direction and must not be (0, 0, 0)')
    where = np.array(common.vector(at, 3, 'eye: at'))
    color = _color(color, 'eye: color')
    strength = number(strength, 'eye: strength', 1e-6)
    if not isinstance(mat_name, str) or not mat_name:
        raise ValueError(f'eye: mat_name is a non-empty string; got {mat_name!r}')
    ob = sphere(name, r, sides=16)
    turn = look.normalized().rotation_difference(Vector((0, 0, 1))).to_matrix()
    points = common.world_points(ob) / r
    attribute = ob.data.attributes.new('wasd_eye', 'FLOAT_VECTOR', 'POINT')
    attribute.data.foreach_set('vector', (points @ np.array(turn).T).astype(np.float32).ravel())
    common.set_world_points(ob, common.world_points(ob) + where)
    paint(ob, glow('eye', color, strength, name=mat_name))
    return ob


__all__ = ['material', 'pbr', 'glow', 'flat', 'paint', 'tint', 'eye', 'smoothstep']
