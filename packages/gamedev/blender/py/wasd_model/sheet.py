"""Pictures: the four views of one finished model and the sheet of a batch, rendered with Cycles on the CPU under
the same light, so that every model is seen the same way."""

import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Matrix, Vector

from . import common
from .plan import sheet_grid

BACKGROUND = (0.105, 0.11, 0.12)
STUDIO = ((0.012, 0.012, 0.013), (0.2, 0.2, 0.21), (0.6, 0.6, 0.62))   # below, at the horizon, above
"""Linear color of the backdrop: a neutral dark grey that both dark iron and pale bone stand out from."""

FRONT_LEFT = (-0.72, -1.0, 0.55)
BACK_RIGHT = (0.85, 0.9, 0.5)
"""Directions from a model's center to the camera: the front is -Y, so the first view shows the front and the
model's right side, from above."""

SAMPLES = 16
"""Samples of a picture, which the denoiser then smooths."""

GAME_WORLD = (0.010, 0.012, 0.022)
TORCH = (1.0, 0.52, 0.22)
GROUND = (0.035, 0.032, 0.03)
"""The game view: a dark dungeon lit by two torches, with a dark floor."""

EYE = 1.7
"""Height in meters of the player's eyes, from which the game view sees a model that stands on the floor."""

HELD = 1.0
"""Largest side in meters under which a model off the ground is a held item, seen from arm's length."""

FIGURE = 1.8
"""Height in meters of the figure beside each model of the sheet, for scale."""

MAX_RENDER = 768
"""Largest edge in pixels that a view renders at; a larger cell is scaled up, which keeps the denoiser's memory
within a script run's budget."""

PICTURE_QUALITY = 90
"""JPEG quality of a picture or sheet saved to a .jpg file, about a seventh of a PNG's size."""


def _pixels(image):
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def save_picture(array, path):
    """Write an H x W x 4 array of display values from 0 to 1 (row 0 at the bottom) to ``path``: a JPEG file at
    ``PICTURE_QUALITY`` when the name ends in .jpg, otherwise a PNG file."""
    h, w = array.shape[:2]
    image = bpy.data.images.new('wasd_picture', w, h, alpha=False)
    try:
        image.pixels.foreach_set(np.ascontiguousarray(np.clip(array, 0, 1), np.float32).ravel())
        image.filepath_raw = path
        if path.lower().endswith('.jpg'):
            image.file_format = 'JPEG'
            image.save(filepath=path, quality=PICTURE_QUALITY)
        else:
            image.file_format = 'PNG'
            image.save()
    finally:
        bpy.data.images.remove(image)


def _scale(array, height, width):
    """``array`` (H x W x C) resized to ``height`` x ``width`` by linear steps between pixel centers."""
    h, w = array.shape[:2]
    if (h, w) == (height, width):
        return array
    ys = np.clip((np.arange(height) + 0.5) * h / height - 0.5, 0, h - 1)
    xs = np.clip((np.arange(width) + 0.5) * w / width - 0.5, 0, w - 1)
    y0, x0 = np.floor(ys).astype(int), np.floor(xs).astype(int)
    y1, x1 = np.minimum(y0 + 1, h - 1), np.minimum(x0 + 1, w - 1)
    wy, wx = (ys - y0)[:, None, None], (xs - x0)[None, :, None]
    top = array[y0][:, x0] * (1 - wx) + array[y0][:, x1] * wx
    bottom = array[y1][:, x0] * (1 - wx) + array[y1][:, x1] * wx
    return top * (1 - wy) + bottom * wy


def _setup(scene, samples=SAMPLES):
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
        # The fast prefilter and the balanced network look the same at these sizes and take half the memory.
        scene.cycles.denoising_prefilter = 'FAST'
        scene.cycles.denoising_quality = 'BALANCED'
    except (AttributeError, TypeError):
        pass
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.cycles.transparent_max_bounces = 8
    common.set_threads(scene)
    scene.render.film_transparent = False
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.world = scene.world or bpy.data.worlds.new('wasd_world')
    try:
        scene.world.use_nodes = True
    except AttributeError:
        pass


def _view(scene, transform):
    scene.view_settings.view_transform = transform
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0


def _studio(scene):
    """The camera sees a plain backdrop; reflections and bounced light see a soft studio, bright above and dark
    below, so that metal reads as metal and the tops of things catch more light than their undersides."""
    _view(scene, 'Standard')
    nodes, links = scene.world.node_tree.nodes, scene.world.node_tree.links
    nodes.clear()
    output = nodes.new('ShaderNodeOutputWorld')
    backdrop = nodes.new('ShaderNodeBackground')
    backdrop.inputs[0].default_value = BACKGROUND + (1.0,)
    studio = nodes.new('ShaderNodeBackground')
    direction = nodes.new('ShaderNodeTexCoord')
    axes = nodes.new('ShaderNodeSeparateXYZ')
    links.new(direction.outputs['Generated'], axes.inputs[0])
    height = nodes.new('ShaderNodeMapRange')
    height.inputs['From Min'].default_value = -1.0
    links.new(axes.outputs['Z'], height.inputs['Value'])
    ramp = nodes.new('ShaderNodeValToRGB')
    links.new(height.outputs['Result'], ramp.inputs['Fac'])
    stops = ramp.color_ramp.elements
    stops[0].position, stops[0].color = 0.0, STUDIO[0] + (1.0,)
    stops[1].position, stops[1].color = 1.0, STUDIO[2] + (1.0,)
    middle = stops.new(0.52)
    middle.color = STUDIO[1] + (1.0,)
    links.new(ramp.outputs['Color'], studio.inputs['Color'])
    path = nodes.new('ShaderNodeLightPath')
    mix = nodes.new('ShaderNodeMixShader')
    links.new(path.outputs['Is Camera Ray'], mix.inputs['Fac'])
    links.new(studio.outputs[0], mix.inputs[1])
    links.new(backdrop.outputs[0], mix.inputs[2])
    links.new(mix.outputs[0], output.inputs['Surface'])


def _dungeon(scene):
    """A dark indigo surround with the game's filmic response."""
    _view(scene, 'AgX')
    nodes, links = scene.world.node_tree.nodes, scene.world.node_tree.links
    nodes.clear()
    output = nodes.new('ShaderNodeOutputWorld')
    background = nodes.new('ShaderNodeBackground')
    background.inputs[0].default_value = GAME_WORLD + (1.0,)
    links.new(background.outputs[0], output.inputs['Surface'])


def _render(scene):
    """Render the scene camera's view and return its pixels."""
    folder = tempfile.mkdtemp(prefix='wasd_render_')
    path = os.path.join(folder, 'view.png')
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path)
    out = _pixels(image).copy()
    bpy.data.images.remove(image)
    os.remove(path)
    os.rmdir(folder)
    return out


class _Temporary:
    """Objects that a view adds to the scene and removes again, with their data when nothing else uses it."""

    def __init__(self, scene):
        self.scene = scene
        self.objects = []

    def add(self, ob):
        self.scene.collection.objects.link(ob)
        self.objects.append(ob)
        return ob

    def remove(self):
        for ob in self.objects:
            data = ob.data
            bpy.data.objects.remove(ob, do_unlink=True)
            if data is None or data.users:
                continue
            for kind in (bpy.data.cameras, bpy.data.lights, bpy.data.meshes):
                if kind.get(data.name) == data:
                    materials = list(getattr(data, 'materials', []))
                    kind.remove(data)
                    for m in materials:
                        if m is not None and m.users == 0:
                            bpy.data.materials.remove(m)
                    break
        self.objects = []


class Rig(_Temporary):
    """A temporary orthographic camera with a key, a fill, and a rim sun that turn with it."""

    def __init__(self, scene):
        super().__init__(scene)
        self.camera = self.add(bpy.data.objects.new('wasd_camera', bpy.data.cameras.new('wasd_camera')))
        self.camera.data.type = 'ORTHO'
        self.key = self.add(bpy.data.objects.new('wasd_key', bpy.data.lights.new('wasd_key', 'SUN')))
        self.key.data.energy = 3.4
        self.key.data.angle = math.radians(6)
        self.fill = self.add(bpy.data.objects.new('wasd_fill', bpy.data.lights.new('wasd_fill', 'SUN')))
        self.fill.data.energy = 0.9
        self.fill.data.angle = math.radians(30)
        self.fill.visible_shadow = False
        self.rim = self.add(bpy.data.objects.new('wasd_rim', bpy.data.lights.new('wasd_rim', 'SUN')))
        self.rim.data.energy = 1.6
        self.rim.data.angle = math.radians(10)
        scene.camera = self.camera

    def aim(self, low, high, direction, width, height, margin=1.08, zoom=1.0, focus=None):
        """Frame the box from ``low`` to ``high`` seen along ``direction`` in a picture of ``width`` x ``height``;
        ``zoom`` above 1 frames a part of it around the point ``focus``, kept inside the box's frame."""
        low, high = Vector(low), Vector(high)
        center = (low + high) / 2
        radius = max((high - low).length / 2, 1e-3)
        d = Vector(direction).normalized()
        q = d.to_track_quat('Z', 'Y')
        self.camera.rotation_euler = q.to_euler()
        across, up = q @ Vector((1, 0, 0)), q @ Vector((0, 1, 0))
        corners = [Vector((x, y, z)) for x in (low.x, high.x) for y in (low.y, high.y) for z in (low.z, high.z)]
        xs = [(p - center).dot(across) for p in corners]
        ys = [(p - center).dot(up) for p in corners]
        mid_x, mid_y = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
        half_w, half_h = (max(xs) - min(xs)) / 2, (max(ys) - min(ys)) / 2
        scale = 2 * max(half_w, half_h * width / height) * margin / zoom
        if focus is not None:
            f = Vector(focus) - center
            room_x = max(0.0, half_w - scale / 2)
            room_y = max(0.0, half_h - scale * height / width / 2)
            mid_x = min(max(f.dot(across), mid_x - room_x), mid_x + room_x)
            mid_y = min(max(f.dot(up), mid_y - room_y), mid_y + room_y)
        self.camera.data.ortho_scale = max(scale, 1e-3)
        self.camera.location = center + across * mid_x + up * mid_y + d * (4 * radius + 1)
        self.camera.data.clip_start = 0.001
        self.camera.data.clip_end = 8 * radius + 4
        key = (Matrix.Rotation(math.radians(-48), 3, 'Z') @ d + Vector((0, 0, 0.9))).normalized()
        self.key.rotation_euler = key.to_track_quat('Z', 'Y').to_euler()
        fill = (Matrix.Rotation(math.radians(75), 3, 'Z') @ d + Vector((0, 0, 0.15))).normalized()
        self.fill.rotation_euler = fill.to_track_quat('Z', 'Y').to_euler()
        rim = (Matrix.Rotation(math.radians(160), 3, 'Z') @ d + Vector((0, 0, 0.6))).normalized()
        self.rim.rotation_euler = rim.to_track_quat('Z', 'Y').to_euler()
        self.scene.render.resolution_x = int(width)
        self.scene.render.resolution_y = int(height)

    def render(self):
        return _render(self.scene)


def _game_view(scene, low, high, edge, tile):
    """The model as the player meets it: in perspective from eye height (a held item from arm's length), lit by two
    torches in a dark room with a floor, with the next copies of a tiling piece beside it."""
    low, high = np.asarray(low, float), np.asarray(high, float)
    center = Vector((low + high) / 2)
    radius = max(float(np.linalg.norm(high - low)) / 2, 0.05)
    held = float((high - low).max()) < HELD and abs(float(low[2])) > 0.02
    temporary = _Temporary(scene)
    try:
        if tile:
            for ob in [o for o in scene.objects if o.type == 'MESH' and not o.hide_render]:
                for axis, period in enumerate(list(tile)[:2]):
                    for sign in ((-1, 1) if period else ()):
                        offset = Vector((0, 0, 0))
                        offset[axis] = sign * float(period)
                        twin = temporary.add(bpy.data.objects.new(f'wasd_twin_{ob.name}', ob.data))
                        twin.matrix_world = Matrix.Translation(offset) @ ob.matrix_world
        heading = Vector((FRONT_LEFT[0], FRONT_LEFT[1], 0)).normalized()
        if held:
            eye = center + (heading * 0.95 + Vector((0, 0, 0.45))).normalized() * max(0.6, 1.6 * radius)
        else:
            eye = Vector((center.x, center.y, 0)) + heading * max(2.0, 3.0 * radius)
            eye.z = max(EYE, float(low[2]) + 0.3)
            half = max(20.0, 8 * radius)
            floor = bpy.data.meshes.new('wasd_floor')
            floor.from_pydata([(-half, -half, 0), (half, -half, 0), (half, half, 0), (-half, half, 0)], [],
                              [(0, 1, 2, 3)])
            stone = bpy.data.materials.new('wasd_floor')
            stone.use_nodes = True
            principled = next(n for n in stone.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            principled.inputs['Base Color'].default_value = GROUND + (1.0,)
            principled.inputs['Roughness'].default_value = 0.9
            floor.materials.append(stone)
            ground = temporary.add(bpy.data.objects.new('wasd_floor', floor))
            ground.location = (center.x, center.y, min(0.0, float(low[2])) - 1e-3)
        camera = temporary.add(bpy.data.objects.new('wasd_game_camera', bpy.data.cameras.new('wasd_game_camera')))
        look = center - eye
        camera.matrix_world = Matrix.Translation(eye) @ (-look).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        inverse = camera.matrix_world.inverted()
        spread = 0.0
        for x in (low[0], high[0]):
            for y in (low[1], high[1]):
                for z in (low[2], high[2]):
                    p = inverse @ Vector((x, y, z))
                    depth = max(-p.z, 1e-3)
                    spread = max(spread, abs(p.x) / depth, abs(p.y) / depth)
        camera.data.angle = min(math.radians(100), 2 * math.atan(spread * 1.12))
        camera.data.clip_start = 0.01
        camera.data.clip_end = 10 * (eye - center).length + 100
        scene.camera = camera
        reach = (eye - center).length
        side = look.cross(Vector((0, 0, 1)))
        side = side.normalized() if side.length > 1e-6 else Vector((1, 0, 0))
        torches = ((side * 0.7 + Vector((0, 0, 0.5)), 30.0),
                   (-side * 0.9 + look.normalized() * 1.3 + Vector((0, 0, 0.3)), 12.0))
        for k, (offset, power) in enumerate(torches):
            light = temporary.add(bpy.data.objects.new(f'wasd_torch_{k}',
                                                       bpy.data.lights.new(f'wasd_torch_{k}', 'POINT')))
            spot = center + (eye - center) * 0.6 + offset * max(0.6, 0.5 * reach)
            light.location = spot
            light.data.color = TORCH
            light.data.energy = power * max(0.25, (spot - center).length) ** 2
            light.data.shadow_soft_size = 0.05 * max(1.0, radius)
        scene.render.resolution_x = scene.render.resolution_y = int(edge)
        _dungeon(scene)
        return _render(scene)
    finally:
        temporary.remove()


def _silhouette(alpha, size):
    """The outline in ``alpha`` (H x W) as black on light grey, at most ``size`` pixels on its long edge."""
    h, w = alpha.shape
    k = max(1, -(-max(h, w) // size))
    small = alpha[:h // k * k, :w // k * k].reshape(h // k, k, w // k, k).mean(axis=(1, 3))
    out = np.empty(small.shape + (4,), np.float32)
    shade = 0.8 * (1 - np.clip(small * 1.5 - 0.25, 0, 1)) + 0.02
    out[..., 0] = out[..., 1] = out[..., 2] = shade
    out[..., 3] = 1.0
    return out


def _detail(scene, low, high):
    """Where the model's detail gathers: the mean of its vertices, which crowd where shapes are small and many (a
    sword's hilt, a cauldron over a fire), pulled a quarter of the way up toward the top of the box."""
    total, count = np.zeros(3), 0
    for ob in scene.objects:
        if ob.type != 'MESH' or ob.hide_render or not len(ob.data.vertices):
            continue
        a = np.empty(len(ob.data.vertices) * 3)
        ob.data.vertices.foreach_get('co', a)
        m = np.array(ob.matrix_world)
        p = a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
        total += p.sum(axis=0)
        count += len(p)
    if not count:
        return Vector((np.asarray(low) + np.asarray(high)) / 2)
    point = total / count
    point[2] += 0.25 * (float(high[2]) - point[2])
    return Vector(point)


def model_picture(path, low, high, edge=384, tile=None):
    """Render the finished model into one picture of 2 x 2 views, each ``edge`` pixels, saved to ``path`` (.png or
    .jpg): from the front left and from the back right above in a neutral studio (top); from eye height in
    torchlight, as the player meets it (bottom left); and a close-up of where its detail gathers, with its outline in
    the corner (bottom right)."""
    scene = bpy.context.scene
    _setup(scene)
    _studio(scene)
    rig = Rig(scene)
    try:
        scene.render.film_transparent = True
        rig.aim(low, high, FRONT_LEFT, edge, edge)
        front = rig.render()
        scene.render.film_transparent = False
        rig.aim(low, high, BACK_RIGHT, edge, edge)
        back = rig.render()
        rig.aim(low, high, FRONT_LEFT, edge, edge, zoom=2.6, focus=_detail(scene, low, high))
        close = rig.render()
    finally:
        rig.remove()
    alpha = front[..., 3].copy()
    backdrop = np.array(BACKGROUND, np.float32) ** (1 / 2.2)
    front[..., :3] = front[..., :3] * alpha[..., None] + backdrop * (1 - alpha[..., None])
    front[..., 3] = 1.0
    game = _game_view(scene, low, high, edge, tile)
    inset = _silhouette(alpha, max(48, edge // 3))
    h, w = inset.shape[:2]
    close[edge - h - 4:edge - 1, 1:w + 4, :3] = 0.9
    close[edge - h - 3:edge - 3, 2:w + 2] = inset
    bottom = np.concatenate([game, close], axis=1)
    top = np.concatenate([front, back], axis=1)
    save_picture(np.concatenate([bottom, top], axis=0), path)


# ---------------------------------------------------------------- the sheet of a batch

def _label_layer(labels, width, height, size):
    """Render white text on a transparent layer of ``width`` x ``height``: ``labels`` are (text, x, y) with x, y the
    pixel position of the text's baseline center (y from the bottom)."""
    scene = bpy.data.scenes.new('wasd_labels')
    _setup(scene, 16)
    _view(scene, 'Standard')
    scene.cycles.use_denoising = False
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = width, height
    white = bpy.data.materials.new('wasd_label')
    white.use_nodes = True
    nodes = white.node_tree.nodes
    nodes.clear()
    emission = nodes.new('ShaderNodeEmission')
    emission.inputs['Color'].default_value = (0.92, 0.92, 0.92, 1.0)
    output = nodes.new('ShaderNodeOutputMaterial')
    white.node_tree.links.new(emission.outputs[0], output.inputs[0])
    made = []
    for text, x, y in labels:
        curve = bpy.data.curves.new('wasd_label', 'FONT')
        curve.body = text
        curve.size = size
        curve.align_x = 'CENTER'
        curve.materials.append(white)
        ob = bpy.data.objects.new('wasd_label', curve)
        ob.location = (x, y, 0)
        scene.collection.objects.link(ob)
        made.append((ob, curve))
    camera = bpy.data.objects.new('wasd_label_camera', bpy.data.cameras.new('wasd_label_camera'))
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = max(width, height)
    camera.location = (width / 2, height / 2, 10)
    scene.collection.objects.link(camera)
    scene.camera = camera
    folder = tempfile.mkdtemp(prefix='wasd_labels_')
    path = os.path.join(folder, 'labels.png')
    scene.render.filepath = path
    with bpy.context.temp_override(scene=scene):
        bpy.ops.render.render(write_still=True, scene=scene.name)
    image = bpy.data.images.load(path)
    layer = _pixels(image).copy()
    bpy.data.images.remove(image)
    os.remove(path)
    os.rmdir(folder)
    for ob, curve in made:
        bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.curves.remove(curve)
    data = camera.data
    bpy.data.objects.remove(camera, do_unlink=True)
    bpy.data.cameras.remove(data)
    bpy.data.materials.remove(white)
    bpy.data.scenes.remove(scene)
    return layer


def _bounds(objects):
    low, high = np.full(3, np.inf), np.full(3, -np.inf)
    for ob in objects:
        if ob.type != 'MESH' or not len(ob.data.vertices):
            continue
        a = np.empty(len(ob.data.vertices) * 3)
        ob.data.vertices.foreach_get('co', a)
        m = np.array(ob.matrix_world)
        p = a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
        low, high = np.minimum(low, p.min(axis=0)), np.maximum(high, p.max(axis=0))
    return low, high


def size_text(size):
    return ' x '.join(f'{v:.2f}' for v in size) + ' m'


def _scale_chip(canvas, x0, y0, chip, size):
    """Draw, in the ``chip`` x ``chip`` square whose lower left corner is at ``x0``, ``y0`` (row 0 at the bottom), a
    grey figure 1.8 m tall beside a tan box of the model's width and height (``size`` in meters, Godot's axes),
    both to one scale."""
    width, height = max(float(size[0]), 1e-3), max(float(size[1]), 1e-3)
    margin = max(2, chip // 12)
    gap = 0.25
    meters = max(FIGURE, height, 0.45 + gap + width) / (chip - 2 * margin)
    canvas[y0:y0 + chip, x0:x0 + chip, :3] *= 0.35

    def block(left, bottom, w, h, color):
        w_px, h_px = max(1, round(w / meters)), max(1, round(h / meters))
        canvas[bottom:min(bottom + h_px, y0 + chip - margin), left:min(left + w_px, x0 + chip - margin), :3] = color
        return w_px

    base = y0 + margin
    body = block(x0 + margin, base, 0.45, FIGURE * 0.86, (0.62, 0.62, 0.64))
    block(x0 + margin + round(0.11 / meters), base + round(FIGURE * 0.86 / meters), 0.23, FIGURE * 0.14,
          (0.62, 0.62, 0.64))
    block(x0 + margin + body + max(1, round(gap / meters)), base, width, height, (0.8, 0.6, 0.32))


def render_sheet(models, png, max_edge=1568, max_pixels=1150000, columns=4, jpeg=None):
    """Import each model's .glb, render it framed in its own cell from the front left above, print its name and size
    (width x height x depth in meters, Godot's axes) under it, draw a figure 1.8 m tall beside a box of the model's
    size in the cell's corner, and save the grid to ``png``, and to the .jpg file ``jpeg`` too when given. ``models``
    are dicts with ``name``, ``glb``, and optionally ``size``. Returns the sheet's report."""
    for model in models:
        if not os.path.isfile(model['glb']):
            raise FileNotFoundError(f'sheet: {model["name"]}: {model["glb"]} does not exist')
    cols, rows, cell = sheet_grid(len(models), columns, max_edge, max_pixels)
    width, height = cols * cell, rows * cell
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    _setup(scene)
    _studio(scene)
    canvas = np.zeros((height, width, 4), np.float32)
    canvas[..., :3] = np.array(BACKGROUND) ** (1 / 2.2)
    canvas[..., 3] = 1.0
    label_height = max(18, int(cell * 0.075))
    tall = cell - label_height
    render_width = min(cell, MAX_RENDER)
    render_height = max(8, round(render_width * tall / cell))
    labels = []
    rig = Rig(scene)
    try:
        for i, model in enumerate(models):
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=model['glb'])
            imported = [ob for ob in bpy.data.objects if ob not in before]
            for ob in imported:
                if ob.name.endswith(('-colonly', '-convcolonly')):
                    ob.hide_render = True
            bpy.context.view_layer.update()
            visible = [ob for ob in imported if ob.type == 'MESH' and not ob.hide_render]
            low, high = _bounds(visible)
            if not np.all(np.isfinite(low)):
                low, high = np.zeros(3), np.ones(3) * 0.1
            size = model.get('size') or [float(high[0] - low[0]), float(high[2] - low[2]), float(high[1] - low[1])]
            rig.aim(low, high, FRONT_LEFT, render_width, render_height, margin=1.1)
            view = _scale(rig.render(), tall, cell)
            r, c = divmod(i, cols)
            y0 = height - (r + 1) * cell
            canvas[y0 + label_height:y0 + cell, c * cell:(c + 1) * cell] = view
            canvas[y0:y0 + label_height, c * cell:(c + 1) * cell, :3] *= 0.55
            chip = max(28, int(cell * 0.18))
            _scale_chip(canvas, (c + 1) * cell - chip - 3, y0 + label_height + 3, chip, size)
            labels.append((f'{model["name"]}  {size_text(size)}', c * cell + cell / 2, y0 + label_height * 0.3))
            for ob in imported:
                bpy.data.objects.remove(ob, do_unlink=True)
            bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    finally:
        rig.remove()
    text = _label_layer(labels, width, height, label_height * 0.62)
    alpha = text[..., 3:4]
    canvas[..., :3] = canvas[..., :3] * (1 - alpha) + text[..., :3] * alpha
    for c in range(1, cols):
        canvas[:, c * cell - 1:c * cell + 1, :3] = 0.03
    for r in range(1, rows):
        canvas[height - r * cell - 1:height - r * cell + 1, :, :3] = 0.03
    os.makedirs(os.path.dirname(png), exist_ok=True)
    save_picture(canvas, png)
    if jpeg:
        save_picture(canvas, jpeg)
    return {'png': png, 'width': width, 'height': height, 'columns': cols, 'models': [m['name'] for m in models]}
