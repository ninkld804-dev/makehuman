"""The rules of wasd_model that need neither Blender nor numpy, so plain Python tests them: masks, the balls of a limb,
the stones of coursed blocks and the boards of planks, the atlas size, the sheet's grid, which file of a downloaded
texture set is which map, and how much the finishing step brightens a preset's pattern toward its middle tone. The
modules that build in Blender call these and only apply their numbers to meshes and images."""

import math
import os
import random
import re

METABALL_THRESHOLD = 0.6
"""Field value at a blob's surface."""

METABALL_STIFFNESS = 2.0
"""Stiffness of every metaball element; with the threshold it sets how far a ball's field reaches."""

BALL_FACTOR = 1.0 / math.sqrt(1.0 - (METABALL_THRESHOLD / METABALL_STIFFNESS) ** (1.0 / 3.0))
"""Metaball radius of a lone ball whose surface lies at radius 1."""

LIMB_SPACING = 0.6
"""Largest distance between two neighbouring balls of a limb, as a part of the limb's radius at the thinner one before
``CHAIN_FACTOR`` scales it; two neighbours on either side of a point where the radius changes its slope can stand
further apart, by up to 3 percent where no segment's radius changes by more than 0.5 m per meter, 7 percent up to 1 m
per meter, and more along steeper segments."""

LIMB_TURN = 30.0
"""Degrees by which the polyline of a limb turns at a point past which a ball stays on that point: without one, the
outside of the turn comes out up to about 2 percent of the radius thinner at 30 degrees and 8 percent at 90."""

LIMB_PEAK = 1.1
"""Ratio by which the radius at a point of a limb must exceed one neighbouring point's, while larger than the nearest
radius that differs from it on the other side, for a ball to stay on that point: a bump narrower than the steps around
it, such as a collar or a knee, keeps its height wherever the steps fall, and radii that vary less from point to point
add no balls."""

ATLAS_SIZES = (256, 512, 1024, 2048)
"""Edge lengths an atlas may have, in pixels. A build at 2048 peaks near 1.7 GB, close to the 2 GiB a script run
gets; 4096 would need about four times as much."""

TILE_SLACK = 0.005
"""Meters a tiling piece may reach past its tile before the report notes it."""


def smoothstep(a, b, x):
    """A soft ramp of ``x`` from 0 at ``a`` to 1 at ``b`` (falling when ``a`` > ``b``); ``x`` is a number or, in
    Blender, a numpy array or list of numbers, for masks such as ``smoothstep(0.2, 0.6, p[:, 2])``."""
    if a == b:
        raise ValueError(f'smoothstep: a and b are both {a}; give two different values')
    if isinstance(x, (int, float)):
        t = min(1.0, max(0.0, (float(x) - a) / (b - a)))
        return t * t * (3.0 - 2.0 * t)
    import numpy as np  # Blender ships numpy; plain Python passes numbers.
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _field(distance_squared, radius_squared):
    """Blender's metaball field of one element at a squared distance."""
    x = 1.0 - distance_squared / radius_squared
    return METABALL_STIFFNESS * x * x * x if x > 0.0 else 0.0


def chain_field(rho, radius, spacing):
    """Field at distance ``rho`` from the axis of an endless chain of metaballs of ``radius`` placed ``spacing``
    apart, averaged between a ball's center and the middle between two balls."""
    reach = int(radius / spacing) + 2
    total = 0.0
    for offset in (0.0, 0.5):
        for k in range(-reach, reach + 1):
            along = (k + offset) * spacing
            total += _field(rho * rho + along * along, radius * radius)
    return total / 2.0


def _chain_factor():
    """Metaball radius, per unit of limb radius, that gives a chain of balls ``LIMB_SPACING`` radii apart the limb's
    radius: neighbouring balls add their fields, so a chain of lone-ball radii comes out about 18 percent thicker."""
    low, high = 1.0, BALL_FACTOR
    for _ in range(60):
        middle = (low + high) / 2.0
        if chain_field(1.0, middle, LIMB_SPACING) > METABALL_THRESHOLD:
            high = middle
        else:
            low = middle
    return (low + high) / 2.0


CHAIN_FACTOR = _chain_factor()
"""Metaball radius per unit of limb radius for the balls of a limb."""


def limb_balls(points, radii):
    """The balls of a limb along a polyline: ``(center, radius)`` pairs from the first point to the last, the radius
    interpolated between points and scaled by ``CHAIN_FACTOR`` / ``BALL_FACTOR`` so that the merged chain has the
    given radius. Points within 1e-6 m of each other count as one, at the last of them, which the limb reaches with the
    first one's radius and leaves with the last one's, so a point given twice with two radii steps the radius there; a
    limb whose points all lie that close is one ball of their largest radius, unscaled. The balls stand at even steps
    along each stretch between the points that keep a ball: the first and the last, a point where the polyline turns by
    more than ``LIMB_TURN`` degrees, one where the radius steps, whose ball has the larger radius, and one whose radius
    is at least ``LIMB_PEAK`` times one neighbouring point's and larger than the nearest radius that differs from it on
    the other side. The steps run on across the other points, so short segments crowd no balls. A step is
    ``LIMB_SPACING`` times the radius where it is even and, along a taper, a ratio of 1 + ``LIMB_SPACING`` times the
    taper's slope between neighbouring radii, which puts the balls as close for their size at the thick end as at the
    thin one; the chain keeps the radius within about 5 percent along tapers of up to 0.2 m per meter and comes out
    thicker along steeper ones."""
    points = [tuple(float(v) for v in p) for p in points]
    if len(points) < 2:
        raise ValueError(f'limb: give at least two points; got {len(points)}')
    if not all(math.isfinite(v) for p in points for v in p):
        raise ValueError(f'limb: every point is 3 finite numbers; got {points!r}')
    if isinstance(radii, (int, float)):
        radii = [float(radii)] * len(points)
    radii = [float(r) for r in radii]
    if len(radii) != len(points):
        raise ValueError(f'limb: give one radius per point: {len(points)} points but {len(radii)} radii')
    if not all(math.isfinite(r) for r in radii):
        raise ValueError(f'limb: every radius is a finite number; got {radii!r}')
    if min(radii) <= 0:
        raise ValueError('limb: every radius must be above 0')
    runs = []
    for p, r in zip(points, radii):
        if runs and math.dist(p, runs[-1][0]) < 1e-6:
            runs[-1] = (p, runs[-1][1] + [r])
        else:
            runs.append((p, [r]))
    points = [p for p, _ in runs]
    arrive, leave, top = [rs[0] for _, rs in runs], [rs[-1] for _, rs in runs], [max(rs) for _, rs in runs]
    if len(points) == 1:
        return [(points[0], top[0])]
    given, first = [r for _, rs in runs for r in rs], [0]
    for _, rs in runs:
        first.append(first[-1] + len(rs))
    scale = CHAIN_FACTOR / BALL_FACTOR
    straight = math.cos(math.radians(LIMB_TURN))
    stops = [0]
    for i in range(1, len(points) - 1):
        u = [points[i][j] - points[i - 1][j] for j in range(3)]
        v = [points[i + 1][j] - points[i][j] for j in range(3)]
        turns = sum(x * y for x, y in zip(u, v)) < straight * math.hypot(*u) * math.hypot(*v)
        # A radius held over several points peaks only where the radii past them are smaller on both sides.
        beyond = (next((r for r in reversed(given[:first[i]]) if r != top[i]), top[i]),
                  next((r for r in given[first[i + 1]:] if r != top[i]), top[i]))
        peak = top[i] >= LIMB_PEAK * min(leave[i - 1], arrive[i + 1]) and max(beyond) < top[i]
        if turns or peak or min(runs[i][1]) < top[i]:
            stops.append(i)
    stops.append(len(points) - 1)
    out = []
    for s, e in zip(stops, stops[1:]):
        balls = _limb_stretch(points[s:e + 1], [leave[s]] + arrive[s + 1:e + 1], scale, e == len(points) - 1)
        if top[s] != leave[s]:
            balls[0] = (balls[0][0], top[s] * scale)
        out.extend(balls)
    if top[-1] != arrive[-1]:
        out[-1] = (out[-1][0], top[-1] * scale)
    return out


def _limb_stretch(points, radii, scale, last):
    """The balls of ``limb_balls`` along one stretch of the polyline: its first point, the balls at even steps after
    it, and its last point when ``last``."""
    segments = []
    reached = 0.0
    for a, b, ra, rb in zip(points, points[1:], radii, radii[1:]):
        length = math.dist(a, b)
        low, high = min(ra, rb), max(ra, rb)
        # Radii equal but for rounding, such as 0.06 * 0.7 beside 0.042, make an even segment.
        taper = high - low > 1e-9 * high
        if taper:
            # Two balls whose radii differ by the ratio q stand (q - 1) / slope times the smaller radius apart, where
            # slope is the change of radius per meter, so a ratio of 1 + LIMB_SPACING * slope keeps them LIMB_SPACING
            # times it apart. log1p keeps both logarithms exact for radii that differ little.
            reached += math.log1p((high - low) / low) / math.log1p(LIMB_SPACING * (high - low) / length)
        else:
            reached += length / (low * LIMB_SPACING)
        segments.append((a, b, ra, rb, taper, reached))
    # Ball k stands where the stretch has reached the part k / count of its steps.
    count = max(1, int(math.ceil(reached - 1e-9)))
    out = []
    i, start = 0, 0.0
    for k in range(count + (1 if last else 0)):
        part = k / count
        while i < len(segments) - 1 and part >= segments[i][5] / reached:
            start = segments[i][5] / reached
            i += 1
        a, b, ra, rb, taper, end = segments[i]
        f = (part - start) / (end / reached - start)
        if not taper or k == count:
            t = f
        else:
            t = ra * math.expm1(f * math.log1p((rb - ra) / ra)) / (rb - ra)
        center = tuple(a[j] + (b[j] - a[j]) * t for j in range(3))
        out.append((center, (ra + (rb - ra) * t) * scale))
    return out


def _course_boundaries(height, rows, holes):
    """Heights of the course joints from 0 to ``height``: equal courses, with the joint nearest to each hole's top and
    bottom moved onto that edge so no stone is cut along its length."""
    bounds = [height * k / rows for k in range(rows + 1)]
    minimum = 0.4 * height / rows
    for hole in holes:
        for edge in (hole[1], hole[3]):
            if not 1e-6 < edge < height - 1e-6:
                continue
            k = min(range(1, rows), key=lambda i: abs(bounds[i] - edge), default=None)
            if k is None:
                continue
            if bounds[k - 1] + minimum <= edge <= bounds[k + 1] - minimum:
                bounds[k] = edge
    return bounds


QUOIN_LONG = 1.6
"""Length of the long stones that end the courses at an opening, in course heights (between 0.55 and 1.1 stones); the
short ones are 0.55 as long (never under ``SLIVER``), and they alternate from course to course."""

SLIVER = 0.4
"""Shortest stone of a course, as a part of the ordinary stone's length: a joint that would leave a shorter piece
beside an opening, an end, or another joint is dropped, so the piece joins its neighbour."""


def _runs(width, holes, z0, z1):
    """The stretches of one course between the wall's ends and the openings that cross it: (start, end, opens_left,
    opens_right), where opens_* is True at the edge of an opening."""
    cutting = sorted((h[0], h[2]) for h in holes if h[1] < z1 - 1e-6 and h[3] > z0 + 1e-6)
    runs = []
    start, opened = 0.0, False
    for hx0, hx1 in cutting:
        if hx1 <= start + 1e-9:
            start, opened = max(start, hx1), True
            continue
        if hx0 > start + 1e-6:
            runs.append((start, min(hx0, width), opened, hx0 < width - 1e-6))
        start, opened = max(start, hx1), True
        if start >= width - 1e-6:
            break
    if start < width - 1e-6:
        runs.append((start, width, opened, False))
    return runs


def _lay_run(a, b, candidates, forced, minimum, real_left, real_right):
    """The joints inside the stretch from ``a`` to ``b``: the ``forced`` ones (the ends of quoins) when they leave
    ``minimum`` on each side, then the ``candidates`` of running bond that keep ``minimum`` from every joint and from
    each real end (a wrapping end of a tile is not one)."""
    keep = []
    for f in forced:
        if a + minimum - 1e-9 <= f <= b - minimum + 1e-9 and all(abs(f - k) >= minimum for k in keep):
            keep.append(f)
    for c in candidates:
        if not a + 1e-6 < c < b - 1e-6:
            continue
        if real_left and c - a < minimum or real_right and b - c < minimum:
            continue
        if all(abs(c - k) >= minimum for k in keep):
            keep.append(c)
    return sorted(keep)


def course_layout(size, rows=4, cols=3, jitter=0.35, seed=0, tile=False, holes=()):
    """The stones of ``blocks``: a list of dicts with ``x0``, ``x1`` (from the left end, 0 to width), ``z0``, ``z1``
    (from the bottom), ``tone`` (0 to 1, shared by the two halves of a stone that wraps), ``wrap`` (True for a
    stone that continues across the end of a tiling piece), and ``quoin`` (True for the stones that end a course at an
    opening, long and short in turn), in running bond with ``cols`` stones a course. ``holes`` are ``(x0, z0, x1,
    z1)`` openings in the same coordinates. No stone is shorter than ``SLIVER`` of an ordinary one unless the
    stretch it fills is."""
    width, _, height = (float(v) for v in size)
    if int(rows) != rows or int(cols) != cols or rows < 1 or cols < 1:
        raise ValueError(f'blocks: rows and cols are whole numbers of at least 1; got rows={rows!r}, cols={cols!r}')
    rows, cols = int(rows), int(cols)
    if not 0 <= jitter < 1:
        raise ValueError(f'blocks: jitter is a part of a stone, from 0 to below 1; got {jitter}')
    holes = [tuple(float(v) for v in hole) for hole in holes]
    for hole in holes:
        if len(hole) != 4 or not (hole[0] < hole[2] and hole[1] < hole[3]):
            raise ValueError(f'blocks: a hole is (x0, z0, x1, z1) with x0 < x1 and z0 < z1; got {tuple(hole)}')
    rng = random.Random(seed)
    stone = width / cols
    minimum = min(SLIVER * stone, 0.3 * width)
    bounds = _course_boundaries(height, rows, holes)
    stones = []
    for r in range(rows):
        z0, z1 = bounds[r], bounds[r + 1]
        cuts = [stone * i for i in range(cols + 1)]
        for i in range(1, cols):
            cuts[i] += rng.uniform(-jitter, jitter) * stone * 0.5
        offset = 0.5 * stone if r % 2 else 0.0
        if tile:
            joints = sorted({round((c + offset) % width, 9) for c in cuts[:-1]})
        else:
            joints = sorted(c + offset for c in cuts[:-1] if 1e-6 < c + offset < width - 1e-6)
        seam_joint = tile and any(j < 1e-6 or j > width - 1e-6 for j in joints)
        long_quoin = min(max(QUOIN_LONG * (z1 - z0), 0.55 * stone), 1.1 * stone)
        quoin = long_quoin if r % 2 == 0 else max(0.55 * long_quoin, minimum + 1e-3)
        runs = _runs(width, holes, z0, z1)
        row = []
        for a, b, open_left, open_right in runs:
            wraps_left = tile and not seam_joint and a < 1e-6
            wraps_right = tile and not seam_joint and b > width - 1e-6
            forced = ([a + quoin] if open_left else []) + ([b - quoin] if open_right else [])
            inner = _lay_run(a, b, joints, forced, minimum, not wraps_left, not wraps_right)
            edges = [a] + inner + [b]
            for i in range(len(edges) - 1):
                p, q = edges[i], edges[i + 1]
                row.append({'x0': p, 'x1': q, 'z0': z0, 'z1': z1, 'tone': rng.random(), 'wrap': False,
                            'quoin': (i == 0 and open_left) or (i == len(edges) - 2 and open_right)})
        if tile and not seam_joint and len(row) > 1 and row[0]['x0'] < 1e-6 and row[-1]['x1'] > width - 1e-6:
            row[0]['wrap'] = row[-1]['wrap'] = True
            row[0]['tone'] = row[-1]['tone']
        stones.extend(row)
    return stones


def plank_layout(width, n=4, gap=0.006, seed=0):
    """The boards of ``planks`` side by side across ``width``: a list of ``(start, end, tone, grain)`` with ``start``
    and ``end`` from one edge, ``gap`` meters between boards, a tone from 0 to 1, and a grain offset in meters."""
    if n < 1:
        raise ValueError(f'planks: n must be at least 1; got {n}')
    if gap < 0 or gap * (n - 1) >= width:
        raise ValueError(f'planks: {n} boards with gaps of {gap} m do not fit in {width} m')
    rng = random.Random(seed)
    board = (width - gap * (n - 1)) / n
    out = []
    for i in range(n):
        start = i * (board + gap)
        out.append((start, start + board, rng.random(), rng.uniform(0.0, 50.0)))
    return out


ATLAS_REACH = 0.7
"""Part of the asked density an atlas size must reach to be chosen: the size is rounded to the nearest one in
``ATLAS_SIZES``, so 512 px/m asked of a model that reaches 400 at 1024 gets 1024, not 2048."""


def atlas_size(uv_area, surface_area, density=512, fixed=None, max_atlas=2048):
    """Edge of the model's atlas: ``fixed`` when given, else the smallest size of ``ATLAS_SIZES`` up to ``max_atlas``
    at which the texture detail, ``sqrt(uv_area * size**2 / surface_area)`` pixels per meter, reaches ``ATLAS_REACH``
    of ``density``."""
    if fixed:
        if fixed not in ATLAS_SIZES:
            raise ValueError(f'options: atlas is one of {", ".join(map(str, ATLAS_SIZES))}; got {fixed}')
        return fixed
    if max_atlas not in ATLAS_SIZES:
        raise ValueError(f'options: max_atlas is one of {", ".join(map(str, ATLAS_SIZES))}; got {max_atlas}')
    size = ATLAS_SIZES[0]
    for size in ATLAS_SIZES:
        if size >= max_atlas or pixels_per_meter(uv_area, surface_area, size) >= ATLAS_REACH * density:
            break
    return min(size, max_atlas)


def pixels_per_meter(uv_area, surface_area, size):
    """Texture detail of an atlas of edge ``size`` whose islands cover ``uv_area`` of the unit square for
    ``surface_area`` square meters."""
    if surface_area <= 0:
        return 0.0
    return math.sqrt(max(uv_area, 0.0) * size * size / surface_area)


def sheet_grid(count, columns=4, max_edge=1568, max_pixels=1150000):
    """Columns, rows, and square cell edge of a sheet of ``count`` models: at most ``columns`` columns, cells as large
    as fit in ``max_edge`` pixels on the long edge and ``max_pixels`` in all, rounded down to a multiple of 5."""
    if count < 1:
        raise ValueError('sheet: no models to show')
    cols = min(columns, count)
    rows = -(-count // cols)
    cell = min(max_edge / max(cols, rows), math.sqrt(max_pixels / (cols * rows)))
    cell = int(cell // 5 * 5)
    if cell < 40:
        raise ValueError(f'sheet: {count} models leave cells of {cell} pixels; show fewer models')
    return cols, rows, cell


# Downloaded texture sets: Poly Haven names maps like rock_01_diff_2k.jpg, ambientCG like Wood060_2K-JPG_Color.jpg.
PBR_IMAGE = ('.jpg', '.jpeg', '.png', '.tif', '.tiff', '.exr', '.webp')
PBR_KEYS = (
    ('color', ('_diff', '_diffuse', '_col', '_color', '_albedo', '_base_color', 'basecolor')),
    ('normal', ('_nor_gl', '_normalgl', '_normal_gl')),
    ('normal_dx', ('_nor_dx', '_normaldx', '_normal_dx')),
    ('arm', ('_arm',)),
    ('rough', ('_rough', '_roughness', '_rough_ao')),
    ('metal', ('_metal', '_metalness', '_metallic')),
    ('height', ('_disp', '_displacement', '_height')),
)
"""The endings of each map's file names, with ``_`` for any separator, before a size such as ``_2k``; a color map may
also end in a number, as Poly Haven's fabric_pattern_05_col_01_1k.jpg does."""


def pbr_files(names):
    """Which file of a downloaded Poly Haven or ambientCG texture set is which map: a dict from ``color``, ``normal``
    (OpenGL), ``normal_dx``, ``rough``, ``metal``, ``height``, and ``arm`` (occlusion, roughness, metalness in one
    image) to a file name of ``names``. A map's name counts only where it ends the file's name, before a size such as
    ``_2k``, not inside the name of the set, as in Poly Haven's rusty_metal_02_ao_1k.jpg; of two files of one map,
    such as the numbered color maps of a Poly Haven set, the first in sorted order counts, and preview images match
    none."""
    found = {}
    for name in sorted(names):
        low = os.path.basename(name).lower()
        if not low.endswith(PBR_IMAGE):
            continue
        stem = re.sub(r'_\d+k$', '', re.sub(r'[-. ]', '_', low.rsplit('.', 1)[0]))
        stem = re.sub(r'_col_\d+$', '_col', stem)
        for key, endings in PBR_KEYS:
            if stem.endswith(endings):
                if key not in found:
                    found[key] = name
                break
    return found


def _linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_color(value, what):
    """Linear (r, g, b) from 0 to 1 from three or four numbers of linear light, or from an sRGB hex string such as
    '#5b6470' (the form of a design's palette); a ValueError that names ``what`` otherwise."""
    if isinstance(value, str):
        text = value.strip().lstrip('#')
        if len(text) == 3:
            text = ''.join(ch * 2 for ch in text)
        if len(text) != 6 or any(ch not in '0123456789abcdefABCDEF' for ch in text):
            raise ValueError(f"{what}: a hex color is '#rrggbb'; got {value!r}")
        return tuple(_linear(int(text[i:i + 2], 16) / 255.0) for i in (0, 2, 4))
    try:
        values = tuple(float(v) for v in value)
    except (TypeError, ValueError):
        raise ValueError(f"{what} is (r, g, b) of linear light from 0 to 1, or '#rrggbb'; got {value!r}") from None
    if len(values) not in (3, 4):
        raise ValueError(f"{what} is (r, g, b) of linear light from 0 to 1, or '#rrggbb'; got {value!r}")
    if not all(math.isfinite(v) for v in values):
        raise ValueError(f'{what}: a color channel is not a finite number; got {value!r}')
    if min(values[:3]) < 0:
        raise ValueError(f'{what}: a color channel is below 0; got {value!r}')
    if max(values[:3]) > 1:
        raise ValueError(f"{what}: color channels go from 0 to 1; got {value!r}: divide 0-255 values by 255 (that "
                         "gives sRGB, which is lighter than linear), or give the hex string '#rrggbb'")
    return values[:3]


def srgb_hex(color):
    """'#rrggbb' of a linear color, as a design's palette writes it."""
    out = []
    for c in color[:3]:
        c = min(1.0, max(0.0, float(c)))
        s = c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
        out.append(f'{int(round(s * 255)):02x}')
    return '#' + ''.join(out)


LUMINANCE = (0.2126, 0.7152, 0.0722)
"""Weights of linear red, green, and blue in luminance."""


def luminance(color):
    """The luminance of a linear (r, g, b) color."""
    return LUMINANCE[0] * color[0] + LUMINANCE[1] * color[1] + LUMINANCE[2] * color[2]


TONE_GAIN = 2.5
"""Most that the finishing step brightens the pattern of a material that material() made."""

TONE_PEAK = 0.98
"""Quantile of the largest channel of a pattern's texels that the finishing step's brightening raises at most to 1,
where channels stop, so that it takes no more than the brightest 2 percent of them to 1."""


def tone_gain(mean, wanted, peak):
    """The factor by which the finishing step brightens a pattern whose texels average the luminance ``mean`` toward
    ``wanted``, the luminance of its middle tone: ``wanted / mean``, but at least 1, since it never darkens, at most
    ``TONE_GAIN``, and at most ``1 / peak``, where ``peak`` is the largest channel of the pattern's texels at the
    ``TONE_PEAK`` quantile."""
    return max(1.0, min(TONE_GAIN, wanted / max(mean, 1e-6), 1.0 / max(peak, 1e-6)))


def takes_normals(fn):
    """True when the where-function ``fn`` takes two positional arguments (points and normals), False when it takes
    one (points)."""
    import inspect
    try:
        parameters = list(inspect.signature(fn).parameters.values())
    except (TypeError, ValueError):
        return False
    if any(p.kind == p.VAR_POSITIONAL for p in parameters):
        return True
    positional = [p for p in parameters if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)]
    return len(positional) >= 2


def unit(value, what):
    """``value`` as a float from 0 to 1, or a ValueError that names ``what``."""
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise ValueError(f'{what} is a number from 0 to 1; got {value!r}') from None
    if not 0.0 <= value <= 1.0:
        raise ValueError(f'{what} is a number from 0 to 1; got {value!r}')
    return value


def number(value, what, low=None, high=None):
    """``value`` as a finite float within [low, high] (either may be None), or a ValueError that names ``what``."""
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise ValueError(f'{what} is a number; got {value!r}') from None
    if not math.isfinite(value):
        raise ValueError(f'{what} is a finite number; got {value!r}')
    if (low is not None and value < low) or (high is not None and value > high):
        bounds = (f'from {low:g} to {high:g}' if low is not None and high is not None else
                  f'above {low:g}' if low is not None else f'at most {high:g}')
        raise ValueError(f'{what} is a number {bounds}; got {value!r}')
    return value


def whole(value, what, low):
    """``value`` as a whole number of at least ``low``, or a ValueError that names ``what``."""
    if (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or
            int(value) != value or value < low):
        raise ValueError(f'{what} must be a whole number of at least {low}; got {value!r}')
    return int(value)


def seed_number(value, what):
    """``value`` as the whole number that picks a random variation, or a ValueError that names ``what``."""
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f'{what} is a whole number; got {value!r}') from None
