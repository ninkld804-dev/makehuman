"""The measurements that ``finish`` reports, in Godot's axes, the notes it adds to them, and which existing files it
may replace. It needs neither Blender nor numpy: ``finish`` measures in Blender and passes plain numbers here, so plain
Python tests the fields, the notes, and the rules."""

import hashlib
import json
import math
import os
import re

from .plan import TILE_SLACK

SIZE_LIMITS = (0.01, 50.0)
"""Smallest and largest size, in meters, of a model that the report does not question."""

GROUND_SLACK = 0.01
"""Meters the lowest point may lie above or below the ground before the report notes it."""

TRIANGLE_NOTE = 20000
"""Triangles above which a model without a budget gets a note."""

DETAIL_SHORTFALL = 0.5
"""Part of the asked texture density under which a model at the largest atlas gets a note: at the default 512 px/m a
2.5 m hearth reaches about 230 px/m, which suits a piece seen from a few meters."""

BIG_GLB = 10 * 1024 * 1024
"""Size in bytes of a .glb above which the report says how to make it smaller."""

RENAMED = re.compile(r'^(.+)\.\d{3}$')

REPORT_FIELDS = ('name', 'seconds', 'blender', 'size', 'triangles', 'glb_bytes', 'parts', 'animations', 'notes')
"""Fields that every report of ``finish`` has: a .json file with all of them is a report, which ``finish`` may
replace."""

OLD_REPORT_SLACK = 2.0
"""Seconds by which a .glb or .blend file may be newer than a report without ``sha256``, which ``finish`` wrote after
them, before the file counts as changed since."""


def length(value):
    """A length in meters rounded to millimeters, without a negative zero."""
    value = round(float(value), 3)
    return 0.0 if value == 0 else value


def godot(point):
    """A point of Blender's axes (x right, y back, z up; the front is -y) in Godot's (x right, y up, the front +z)."""
    x, y, z = point
    return [length(x), length(z), length(-y)]


def size_of(low, high):
    """Width, height, and depth in Godot's axes of the box from ``low`` to ``high`` in Blender's axes."""
    return [length(high[0] - low[0]), length(high[2] - low[2]), length(high[1] - low[1])]


def thousands(count):
    """A count with thousands separators, as the notes print counts."""
    return f'{int(count):,}'


def ground_note(lowest):
    """The note on a model whose lowest point is not on the ground, or None."""
    if abs(lowest) <= GROUND_SLACK:
        return None
    side, move = ('above', 'lower') if lowest > 0 else ('below', 'raise')
    meters = f'{abs(lowest):.2f}'
    return (f'The lowest point is {meters} m {side} the ground (y = 0): {move} the shapes by {meters} m if the model '
            'stands on the floor.')


def size_note(size):
    """The note on a model so large or small that its units are likely wrong, or None."""
    largest = max(size)
    if largest > SIZE_LIMITS[1]:
        return f'The model is {largest:.1f} m across, more than {SIZE_LIMITS[1]:.0f} m: sizes are in meters.'
    if largest < SIZE_LIMITS[0]:
        return f'The model is {largest * 1000:.1f} mm across, less than 1 cm: sizes are in meters.'
    return None


def pivot_note(name, distance, extent):
    """The note on a part whose pivot lies outside the part by more than the part's size, or None."""
    if distance <= max(extent, 0.01):
        return None
    return (f'The pivot of {name} is {distance:.2f} m outside the part: a part turns about its pivot, so put it at the '
            'joint, hinge, or base.')


def name_notes(names):
    """Notes on names that Blender changed because two objects asked for the same one."""
    out = []
    for name in names:
        match = RENAMED.match(name)
        if match and match.group(1) not in out:
            out.append(match.group(1))
    return [f'Two objects were named {base}, so Blender renamed one with a number: give each part and empty its own '
            'name.' for base in out]


def triangle_note(before, after, budget):
    """The note on the triangle count: the simplification that a budget caused, or a large count without one."""
    if budget and before > after:
        return f'Simplified from {thousands(before)} to {thousands(after)} triangles.'
    if not budget and after > TRIANGLE_NOTE:
        return (f'The model has {thousands(after)} triangles: set options(tris=...) to what the game can draw, such '
                'as 4,000 for a prop or 6,000 for a creature.')
    return None


def tuft_note(before, after, budget):
    """The note when tufts were thinned to fit their share of the triangle budget, else None."""
    if after >= before:
        return None
    return (f'Kept {thousands(after)} of {thousands(before)} tufts, as many as fit in half of the {thousands(budget)} '
            'triangles (9 each): raise options(tris=...) or lower count to keep them all.')


def detail_note(pixels_per_meter, density, atlas, max_atlas):
    """The note on texture detail well under the density asked when the atlas is already at its largest size, or
    None."""
    if pixels_per_meter >= density * DETAIL_SHORTFALL or atlas < max_atlas:
        return None
    return (f'Texture detail is {round(pixels_per_meter)} px/m, under the {density} asked, because the atlas is at '
            f'its largest ({max_atlas} px). That suits a piece seen from a few meters; for more, build large plain '
            'parts as models of their own.')


def overlap_note(count, shapes):
    """The note on faces that still overlapped in the atlas, naming the shapes they belong to."""
    names = [s for s in dict.fromkeys(shapes) if s]
    where = ''
    if names:
        shown = ', '.join(names[:4]) + (f' and {len(names) - 4} more' if len(names) > 4 else '')
        where = f' They are on {shown}.'
    return (f'{thousands(count)} faces still overlapped in the atlas after three projections and got one island '
            f'each, which costs texture detail.{where} Split long thin shapes into shorter ones.')


def glb_note(glb_bytes, atlas, density):
    """The note on a large .glb, or None."""
    if glb_bytes <= BIG_GLB:
        return None
    smaller = max(64, density // 2)
    return (f'The .glb is {glb_bytes / 1048576:.1f} MiB, most of it the {atlas} px textures: options(density='
            f'{smaller}) or options(max_atlas={max(256, atlas // 2)}) makes it about a quarter as large.')


def tile_notes(size, tile):
    """Notes on a tiling piece that reaches past its tile along x or along the depth."""
    if not tile:
        return []
    out = []
    period_x = tile[0] if len(tile) > 0 else 0
    period_y = tile[1] if len(tile) > 1 else 0
    for period, extent, axis in ((period_x, size[0], 'wide'), (period_y, size[2], 'deep')):
        if period and extent > period + TILE_SLACK:
            out.append(f'The model is {extent:.2f} m {axis} but repeats every {period:g} m: what reaches past the tile '
                       'overlaps the next copy.')
    return out


def gdignore_note(blend):
    """The note on a .blend file inside a Godot project with no .gdignore file in its folder or a folder above it
    inside the project, so that Godot would import it, or None. Godot ignores a .gdignore file beside project.godot, so
    a .blend file there gets the advice to save it elsewhere. The note names the folder by its ``res://`` path, never
    by its whole one, since build_models' uploads carry the notes off this computer."""
    folder = os.path.dirname(os.path.abspath(blend))
    project = folder
    while not os.path.exists(os.path.join(project, 'project.godot')):
        parent = os.path.dirname(project)
        if parent == project or os.path.exists(os.path.join(project, '.gdignore')):
            return None
        project = parent
    name = os.path.basename(blend)
    if folder == project:
        return (f'{name} is beside project.godot, so Godot imports it too: save it in a folder with an empty .gdignore '
                'file.')
    inside = os.path.relpath(folder, project).replace(os.sep, '/')
    return (f'{name} is in the Godot project in a folder without a .gdignore file, so Godot imports it too: put an '
            f'empty .gdignore file in res://{inside}.')


def model_report(name, seconds, blender, low, high, triangles, glb_bytes, textures, parts, empties, animations, notes,
                 materials=(), colors=(), collisions=(), tile=None):
    """The report of one finished model in the fields build_models reads: sizes and positions in meters in Godot's
    axes. ``low`` and ``high`` are the corners of the model's box in Blender's axes; each part is a dict with
    ``name``, ``parent``, ``pivot`` (Blender's axes), and ``triangles``; each empty has ``name``, ``parent``, and
    ``position`` (Blender's axes). ``materials`` are the .glb's materials (``name``, ``kind``: atlas, glow, or flat);
    ``colors`` the mean baked color of each source material (``material``, ``kind``, ``asked``, ``baked``, as sRGB
    hex); ``collisions`` the collision meshes (``name``, ``low``, ``high`` in Blender's axes); ``tile`` the periods
    along x and y of a tiling piece, in Blender's axes."""
    return {
        'name': name,
        'seconds': round(float(seconds), 1),
        'blender': blender,
        'size': size_of(low, high),
        'lowest': length(low[2]),
        'triangles': int(triangles),
        'glb_bytes': int(glb_bytes),
        'textures': textures,
        'materials': [dict(m) for m in materials],
        'colors': [dict(c) for c in colors],
        'parts': [{'name': p['name'], 'parent': p['parent'], 'pivot': godot(p['pivot']), 'triangles': int(p['triangles'])}
                  for p in parts],
        'empties': [{'name': e['name'], 'parent': e['parent'], 'position': godot(e['position'])} for e in empties],
        'collisions': [{'name': c['name'], 'size': size_of(c['low'], c['high']),
                        'position': godot([(a + b) / 2 for a, b in zip(c['low'], c['high'])])} for c in collisions],
        'tile': tile_periods(tile),
        'animations': list(animations),
        'notes': [n for n in notes if n],
    }


def tile_periods(tile):
    """A tiling piece's periods in Godot's axes, ``[x, z]`` in meters (0 where it does not repeat), or None."""
    if not tile:
        return None
    x = float(tile[0]) if len(tile) > 0 and tile[0] else 0.0
    y = float(tile[1]) if len(tile) > 1 and tile[1] else 0.0
    return [length(x), length(y)]


def _inside(path, script):
    """True when ``path`` is the model script or a file in its folder (such as a shared style.py)."""
    if not path or path.startswith('<'):
        return False
    path = os.path.abspath(path)
    script = os.path.abspath(script)
    folder = os.path.dirname(script)
    try:
        return path == script or os.path.commonpath([path, folder]) == folder
    except ValueError:
        return False


def error_record(name, error, script):
    """The error.json of a model whose script or finishing step raised ``error``: its type and message, and the file,
    line, and code of the deepest frame inside the model script or its folder (all None when the failure is not in
    a script)."""
    import traceback
    where = {'file': None, 'line': None, 'code': None}
    frames = traceback.extract_tb(error.__traceback__) if error.__traceback__ is not None else []
    inside = [f for f in frames if _inside(f.filename, script)]
    if isinstance(error, SyntaxError) and _inside(error.filename, script):
        where = {'file': os.path.abspath(error.filename), 'line': error.lineno,
                 'code': (error.text or '').strip() or None}
    elif inside:
        frame = inside[-1]
        where = {'file': os.path.abspath(frame.filename), 'line': frame.lineno, 'code': (frame.line or '').strip() or None}
    if isinstance(error, SyntaxError):
        message = error.msg
    elif isinstance(error, SystemExit):
        message = f'the script called sys.exit({error.code!r})'
    else:
        message = str(error) or type(error).__name__
    return {'name': name, 'type': type(error).__name__, 'message': message, **where}


def non_finite(value, field=''):
    """The first number in ``value``, a report's dicts and lists, that is not finite, as ``(field, number)`` with a
    field such as ``size[1]`` or ``parts[0].pivot[1]``, or None."""
    if isinstance(value, float):
        return None if math.isfinite(value) else (field, value)
    if isinstance(value, dict):
        items = ((f'{field}.{key}' if field else str(key), item) for key, item in value.items())
    elif isinstance(value, (list, tuple)):
        items = ((f'{field}[{index}]', item) for index, item in enumerate(value))
    else:
        return None
    for name, item in items:
        found = non_finite(item, name)
        if found is not None:
            return found
    return None


def sha256_of(path):
    """The SHA-256 of the file at ``path``, as 64 hex digits."""
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def _read_report(path):
    """The report of ``finish`` in the .json file ``path``, or None when the file holds anything else."""
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and all(key in data for key in REPORT_FIELDS) else None


def _kept(kind, path, found, holdings):
    """Why ``finish`` must keep the existing ``kind`` file ('glb' or 'blend') at ``path``, as a clause, or None when
    the reports in ``found``, ``(path, report)`` pairs, show that a build wrote it as it is now."""
    recorded = [data['sha256'] for _, data in found if isinstance(data.get('sha256'), dict)]
    if recorded:
        if sha256_of(path) in [record.get(kind) for record in recorded]:
            return None
        if kind == 'blend':
            try:
                armatures = holdings(path)[0]
            except OSError:
                armatures = []
            if armatures:
                return f'it holds the armature {armatures[0]}, which builds do not make'
        return f'it is not the .{kind} that the last build of this model wrote'
    if not found:
        return 'no build of this model wrote it'
    report_path, data = found[0]
    if os.path.getmtime(path) > os.path.getmtime(report_path) + OLD_REPORT_SLACK:
        return 'it changed after the last build of this model'
    if kind == 'glb':
        if os.path.getsize(path) != data.get('glb_bytes'):
            return 'it is not the .glb that the last build of this model wrote'
        return None
    try:
        armatures, actions = holdings(path)
    except OSError:
        return 'Blender cannot read it as a .blend file'
    if armatures:
        return f'it holds the armature {armatures[0]}, which builds do not make'
    made = set(data.get('animations') or [])
    extra = [action for action in actions if action not in made]
    if extra:
        return f'it holds the action {extra[0]}, which the last build of this model did not make'
    return None


def refusal(glb, blend, reports, replace, holdings):
    """Why ``finish`` must not write its files, as one message, or None when it may. It never replaces a file in
    ``reports`` that is not a report of ``finish``, and unless ``replace`` it keeps an existing ``glb`` or ``blend``
    file (either may be None) that a build of this model did not write or that changed since: one whose SHA-256 no
    existing report among ``reports`` records in its ``sha256`` field, or, when those reports are older than that
    field, one newer than the report, a .glb of another size than its ``glb_bytes``, or a .blend that holds an
    armature or an action that its ``animations`` do not list. ``holdings(path)`` gives the names of the armatures and
    of the actions in a .blend file, or raises OSError when Blender cannot read it."""
    found = []
    for path in reports:
        if os.path.isfile(path):
            data = _read_report(path)
            if data is None:
                return (f'Kept {path}: it is not a file of measurements that build_models wrote. Give this model '
                        'another blend path, since its measurements go beside the .blend as .json.')
            found.append((path, data))
    if replace:
        return None
    kept = []
    for kind, path in (('glb', glb), ('blend', blend)):
        why = _kept(kind, path, found, holdings) if path and os.path.isfile(path) else None
        if why:
            kept.append(f'Kept {path}: {why}.')
    if not kept:
        return None
    them = 'them' if len(kept) > 1 else 'it'
    return (f'{" ".join(kept)} To keep {them}, give this model other glb and blend paths; to replace {them}, set '
            'replace to true.')
