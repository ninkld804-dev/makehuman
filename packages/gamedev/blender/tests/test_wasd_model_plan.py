"""The plain rules of the ``wasd_model`` library, ``py/wasd_model/plan.py``: the masks' ``smoothstep``, the spacing and
radius of a ``limb``'s balls, the stone courses of ``blocks`` with wrapped stones, shared tones, and openings, the boards
of ``planks``, the atlas size rule, the grid of the batch sheet, how ``pbr`` finds the maps of a downloaded texture
set, the colors and numbers that the functions take, refusing those that are not finite, and how much the finishing
step brightens a preset's pattern toward its middle tone. They need no Blender, so any
Python 3 runs them:
``python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'``."""

import importlib.util
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))

from wasd_model import plan  # noqa: E402

HAS_NUMPY = importlib.util.find_spec('numpy') is not None


class SmoothstepTest(unittest.TestCase):
    def test_rises_from_a_to_b(self):
        self.assertEqual(plan.smoothstep(0.0, 1.0, -1.0), 0.0)
        self.assertEqual(plan.smoothstep(0.0, 1.0, 0.0), 0.0)
        self.assertAlmostEqual(plan.smoothstep(0.0, 1.0, 0.5), 0.5)
        self.assertAlmostEqual(plan.smoothstep(0.0, 1.0, 0.25), 0.15625)
        self.assertEqual(plan.smoothstep(0.0, 1.0, 1.0), 1.0)
        self.assertEqual(plan.smoothstep(0.0, 1.0, 7.0), 1.0)

    def test_falls_when_a_is_above_b(self):
        self.assertEqual(plan.smoothstep(0.9, 0.1, 1.0), 0.0)
        self.assertEqual(plan.smoothstep(0.9, 0.1, 0.0), 1.0)
        self.assertAlmostEqual(plan.smoothstep(1.0, 0.0, 0.25), 1.0 - plan.smoothstep(0.0, 1.0, 0.25))

    def test_equal_ends_are_refused(self):
        with self.assertRaisesRegex(ValueError, '^smoothstep: a and b are both 0.5'):
            plan.smoothstep(0.5, 0.5, 0.2)

    @unittest.skipUnless(HAS_NUMPY, 'numpy is not installed')
    def test_works_on_arrays(self):
        values = plan.smoothstep(0.0, 2.0, [-1.0, 1.0, 3.0])
        self.assertEqual([round(float(v), 6) for v in values], [0.0, 0.5, 1.0])


class LimbTest(unittest.TestCase):
    def test_a_lone_ball_keeps_its_radius(self):
        # Blender's metaball field 2 (1 - d^2 / R^2)^3 meets the threshold at d = R / BALL_FACTOR.
        x = 1.0 - (1.0 / plan.BALL_FACTOR) ** 2
        self.assertAlmostEqual(plan.METABALL_STIFFNESS * x ** 3, plan.METABALL_THRESHOLD, places=9)

    def test_a_chain_of_balls_has_the_limb_radius(self):
        self.assertLess(plan.CHAIN_FACTOR, plan.BALL_FACTOR)
        self.assertAlmostEqual(plan.chain_field(1.0, plan.CHAIN_FACTOR, plan.LIMB_SPACING), plan.METABALL_THRESHOLD,
                               places=6)
        self.assertGreater(plan.chain_field(0.9, plan.CHAIN_FACTOR, plan.LIMB_SPACING), plan.METABALL_THRESHOLD)
        self.assertLess(plan.chain_field(1.1, plan.CHAIN_FACTOR, plan.LIMB_SPACING), plan.METABALL_THRESHOLD)

    def test_balls_are_spaced_by_the_smaller_radius_of_each_two(self):
        scale = plan.CHAIN_FACTOR / plan.BALL_FACTOR
        balls = plan.limb_balls([(0, 0, 0), (0, 0, 1)], 0.05)
        self.assertEqual(len(balls), 35)       # ceil(1 / (0.6 * 0.05)) = 34 steps, and the end point
        balls = plan.limb_balls([(0, 0, 0), (0, 0, 1)], [0.1, 0.05])
        self.assertEqual(len(balls), 25)       # radii stepping by at most 1 + 0.6 * 0.05 / 1 from 0.1 to 0.05: 24 steps
        self.assertEqual(balls[0][0], (0.0, 0.0, 0.0))
        self.assertEqual(balls[-1][0], (0.0, 0.0, 1.0))
        for (a, r1), (b, r2) in zip(balls, balls[1:]):
            self.assertLessEqual(math.dist(a, b), plan.LIMB_SPACING * min(r1, r2) / scale + 1e-9)
            self.assertGreater(math.dist(a, b), 0.9 * plan.LIMB_SPACING * min(r1, r2) / scale)
        self.assertAlmostEqual(balls[0][1], 0.1 * scale)
        self.assertAlmostEqual(balls[-1][1], 0.05 * scale)
        self.assertTrue(all(r1 >= r2 for (_, r1), (_, r2) in zip(balls, balls[1:])))

    def test_a_tapered_limb_has_the_radius_of_each_place_along_it(self):
        def surface(balls, x):
            """Distance from the axis at ``x`` where the balls' fields fall to the threshold, as Blender meshes it."""
            def field(rho):
                return sum(plan._field((x - c[0]) ** 2 + rho ** 2, (r * plan.BALL_FACTOR) ** 2) for c, r in balls)
            low, high = 0.0, 1.0
            for _ in range(60):
                middle = (low + high) / 2
                low, high = (middle, high) if field(middle) > plan.METABALL_THRESHOLD else (low, middle)
            return low

        for ra, rb, length in ((0.1, 0.05, 1.0), (0.08, 0.01, 0.6), (0.02, 0.06, 0.3)):
            balls = plan.limb_balls([(0, 0, 0), (length, 0, 0)], [ra, rb])
            for t in (0.25, 0.5, 0.75):
                wanted = ra + (rb - ra) * t
                self.assertAlmostEqual(surface(balls, t * length) / wanted, 1.0, delta=0.04, msg=(ra, rb, t))

    def test_radii_equal_but_for_rounding_make_an_even_limb(self):
        leg = [(0, 0, 0.45), (0, 0, 0.05)]
        close = 0.05
        for _ in range(15):
            close = math.nextafter(close, 1)
        for radii in ([0.06 * 0.7, 0.042], [0.3, 0.1 * 3], [0.05, math.nextafter(0.05, 1)], [0.05, close]):
            self.assertEqual(len(plan.limb_balls(leg, radii)), len(plan.limb_balls(leg, min(radii))), msg=radii)
        # Just past rounding, a taper's count is the even one.
        self.assertEqual(len(plan.limb_balls(leg, [0.05, 0.05 * (1 + 1e-8)])), len(plan.limb_balls(leg, 0.05)))

    def test_each_segment_starts_where_the_last_ended(self):
        points = [(0, 0, 0), (0.3, 0, 0), (0.3, 0.2, 0.1)]
        balls = plan.limb_balls(points, 0.04)
        centers = [c for c, _ in balls]
        self.assertEqual(len(centers), len(set(centers)))
        self.assertIn((0.3, 0.0, 0.0), centers)
        self.assertEqual(centers[-1], (0.3, 0.2, 0.1))

    def test_points_closer_than_two_radii_crowd_no_balls(self):
        scale = plan.CHAIN_FACTOR / plan.BALL_FACTOR
        # Eleven points 0.031 m apart on a line of radius 0.05, each segment just over one step: the balls of the
        # line's two ends.
        line = plan.limb_balls([(0.031 * i, 0, 0) for i in range(11)], 0.05)
        ends = plan.limb_balls([(0, 0, 0), (0.31, 0, 0)], 0.05)
        self.assertEqual(len(line), len(ends))
        for (a, ra), (b, rb) in zip(line, ends):
            self.assertLess(math.dist(a, b), 1e-12)
            self.assertAlmostEqual(ra, rb)
        # A quarter circle of radius 0.4 m given a point every 5 degrees, thinner at its end: even steps all along.
        arc = [(0.4 * math.sin(math.radians(a)), 0.4 - 0.4 * math.cos(math.radians(a)), 0) for a in range(0, 91, 5)]
        balls = plan.limb_balls(arc, [0.05 - 0.001 * i for i in range(len(arc))])
        gaps = [math.dist(a, b) / (plan.LIMB_SPACING * min(r1, r2) / scale) for (a, r1), (b, r2) in zip(balls, balls[1:])]
        self.assertLessEqual(max(gaps), 1.0 + 1e-9)
        self.assertGreater(min(gaps), 0.9)

    def test_a_point_given_twice_counts_once_and_steps_the_radius_there(self):
        scale = plan.CHAIN_FACTOR / plan.BALL_FACTOR
        thigh, shin = [(0, 0, 0.5), (0, 0, 0.3)], [(0, 0, 0.3), (0.05, 0, 0.1)]
        once = plan.limb_balls(thigh + shin[1:], [0.05, 0.04, 0.03])
        self.assertEqual(plan.limb_balls(thigh + shin, [0.05, 0.04, 0.04, 0.03]), once)
        # With two radii, each side keeps its own and the point's one ball has the larger.
        joined = plan.limb_balls(thigh + shin, [0.05, 0.045, 0.04, 0.03])
        self.assertIn(((0.0, 0.0, 0.3), 0.045 * scale), joined)
        knee = joined.index(((0.0, 0.0, 0.3), 0.045 * scale))
        self.assertEqual(joined[:knee], plan.limb_balls(thigh, [0.05, 0.045])[:-1])
        self.assertEqual(joined[knee + 1:], plan.limb_balls(shin, [0.04, 0.03])[1:])

        def straight(a, b, r):
            return plan.limb_balls([(a, 0, 0), (b, 0, 0)], r)

        step = [(0, 0, 0), (0.3, 0, 0), (0.3, 0, 0), (0.6, 0, 0)]
        up = straight(0, 0.3, 0.03)[:-1] + straight(0.3, 0.6, 0.06)
        self.assertEqual(plan.limb_balls(step, [0.03, 0.03, 0.06, 0.06]), up)
        down = straight(0, 0.3, 0.06) + straight(0.3, 0.6, 0.03)[1:]
        self.assertEqual(plan.limb_balls(step, [0.06, 0.06, 0.03, 0.03]), down)
        # At an end, and where every point lies within 1e-6 m of the last: one ball of the largest radius there.
        self.assertEqual(plan.limb_balls(step[1:], [0.06, 0.03, 0.03])[0], ((0.3, 0.0, 0.0), 0.06 * scale))
        self.assertEqual(plan.limb_balls(step[:3], [0.03, 0.03, 0.06])[-1], ((0.3, 0.0, 0.0), 0.06 * scale))
        near = [(0, 0, 0.3), (0, 0, 0.3 + 1e-7)]
        self.assertEqual(plan.limb_balls(near, [0.04, 0.03]), [((0.0, 0.0, 0.3 + 1e-7), 0.04)])

    def test_a_point_where_the_radius_peaks_keeps_a_ball(self):
        scale = plan.CHAIN_FACTOR / plan.BALL_FACTOR
        # A collar of radius 0.06 and 4 mm wide on a staff of radius 0.02, wherever the staff's steps fall: a ball at
        # each end of its top.
        for c in (0.3, 0.303, 0.306, 0.309):
            staff = [(0, 0, 0), (0, 0, c), (0, 0, c + 0.001), (0, 0, c + 0.005), (0, 0, c + 0.006), (0, 0, 0.6)]
            balls = plan.limb_balls(staff, [0.02, 0.02, 0.06, 0.06, 0.02, 0.02])
            self.assertIn(((0.0, 0.0, c + 0.001), 0.06 * scale), balls)
            self.assertIn(((0.0, 0.0, c + 0.005), 0.06 * scale), balls)
        bump = plan.limb_balls([(0, 0, 0), (0.1, 0, 0), (0.2, 0, 0)], [0.02, 0.06, 0.02])
        self.assertIn(((0.1, 0.0, 0.0), 0.06 * scale), bump)
        # Radii that change by less than LIMB_PEAK from point to point add no balls.
        line = [(0.031 * i, 0, 0) for i in range(11)]
        self.assertEqual(len(plan.limb_balls(line, [0.05, 0.053] * 5 + [0.05])), len(plan.limb_balls(line, 0.05)))
        # A radius held over two points of a taper is no peak: a bent leg whose knee is given twice, 1 mm apart along
        # the shin, keeps one ball there.
        leg = plan.limb_balls([(0, 0, 0.9), (0, 0, 0.5), (0.0006, 0, 0.4992), (0.3, 0, 0.1)], [0.06, 0.05, 0.05, 0.035])
        self.assertEqual(sum(math.dist(center, (0, 0, 0.5)) < 0.005 for center, _ in leg), 1)

    def test_bad_input_names_the_function(self):
        with self.assertRaisesRegex(ValueError, '^limb: give at least two points'):
            plan.limb_balls([(0, 0, 0)], 0.1)
        with self.assertRaisesRegex(ValueError, '^limb: give one radius per point: 2 points but 3 radii'):
            plan.limb_balls([(0, 0, 0), (1, 0, 0)], [0.1, 0.1, 0.1])
        with self.assertRaisesRegex(ValueError, '^limb: every radius must be above 0'):
            plan.limb_balls([(0, 0, 0), (1, 0, 0)], [0.1, 0.0])
        with self.assertRaisesRegex(ValueError, r'^limb: every radius is a finite number; got \[0\.1, nan\]$'):
            plan.limb_balls([(0, 0, 0), (1, 0, 0)], [0.1, math.nan])
        with self.assertRaisesRegex(ValueError, '^limb: every point is 3 finite numbers; got '):
            plan.limb_balls([(0, 0, 0), (1, 0, math.inf)], 0.1)


def courses(stones):
    rows = {}
    for s in stones:
        rows.setdefault((round(s['z0'], 6), round(s['z1'], 6)), []).append(s)
    return [sorted(row, key=lambda s: s['x0']) for _, row in sorted(rows.items())]


class CourseLayoutTest(unittest.TestCase):
    SIZE = (4.0, 0.5, 2.7)

    def test_courses_fill_the_wall_without_gaps(self):
        stones = plan.course_layout(self.SIZE, rows=8, cols=6, seed=21)
        rows = courses(stones)
        self.assertEqual(len(rows), 8)
        for row in rows:
            self.assertAlmostEqual(row[0]['x0'], 0.0)
            self.assertAlmostEqual(row[-1]['x1'], 4.0)
            for a, b in zip(row, row[1:]):
                self.assertAlmostEqual(a['x1'], b['x0'])
            self.assertFalse(any(s['wrap'] for s in row))
        self.assertAlmostEqual(rows[0][0]['z0'], 0.0)
        self.assertAlmostEqual(rows[-1][0]['z1'], 2.7)

    def test_courses_are_in_running_bond(self):
        stone = 4.0 / 6
        rows = courses(plan.course_layout(self.SIZE, rows=8, cols=6, seed=3, tile=True))
        for below, above in zip(rows, rows[1:]):
            joints_below = [s['x1'] for s in below if s['x1'] < 4.0 - 1e-6]
            joints_above = [s['x1'] for s in above if s['x1'] < 4.0 - 1e-6]
            for x in joints_above:
                self.assertGreater(min(abs(x - y) for y in joints_below), 0.1 * stone)

    def test_a_tiling_wall_wraps_its_end_stones_with_one_tone(self):
        stone = 4.0 / 6
        stones = plan.course_layout(self.SIZE, rows=8, cols=6, seed=21, tile=True)
        for index, row in enumerate(courses(stones)):
            wrapped = [s for s in row if s['wrap']]
            if index % 2 == 0:
                self.assertEqual(wrapped, [])
                continue
            self.assertEqual(len(wrapped), 2)
            first, last = wrapped
            self.assertAlmostEqual(first['x0'], 0.0)
            self.assertAlmostEqual(last['x1'], 4.0)
            self.assertEqual(first['tone'], last['tone'])
            whole = (first['x1'] - first['x0']) + (last['x1'] - last['x0'])
            self.assertGreater(whole, 0.5 * stone)
            self.assertLess(whole, 1.5 * stone)
            others = [s['tone'] for s in row if not s['wrap']]
            self.assertEqual(len(set(others)), len(others))
            self.assertNotIn(first['tone'], others)

    def test_openings_leave_no_stone_inside_and_set_a_course_on_their_top(self):
        hole = (1.17, 0.0, 2.83, 2.38)
        stones = plan.course_layout((4.0, 0.5, 2.7), rows=8, cols=6, seed=21, tile=True, holes=[hole])
        for s in stones:
            overlap_x = min(s['x1'], hole[2]) - max(s['x0'], hole[0])
            overlap_z = min(s['z1'], hole[3]) - max(s['z0'], hole[1])
            self.assertFalse(overlap_x > 1e-6 and overlap_z > 1e-6, s)
            self.assertGreater(s['x1'] - s['x0'], 0.05)
        self.assertTrue(any(abs(s['z0'] - 2.38) < 1e-9 for s in stones))
        self.assertTrue(any(abs(s['x1'] - hole[0]) < 1e-9 for s in stones))
        self.assertTrue(any(abs(s['x0'] - hole[2]) < 1e-9 for s in stones))

    def test_an_opening_is_framed_by_long_and_short_quoins_without_slivers(self):
        hole = (1.3, 0.0, 2.7, 1.8)
        width, cols = 4.0, 6
        stones = plan.course_layout((width, 0.5, 2.7), rows=8, cols=cols, seed=4, holes=[hole])
        stone = width / cols
        for s in stones:
            self.assertGreaterEqual(s['x1'] - s['x0'], plan.SLIVER * stone - 1e-6, s)
        left = [s for s in stones if abs(s['x1'] - hole[0]) < 1e-9 and s['z1'] <= hole[3] + 1e-9]
        right = [s for s in stones if abs(s['x0'] - hole[2]) < 1e-9 and s['z1'] <= hole[3] + 1e-9]
        for jamb in (left, right):
            self.assertGreaterEqual(len(jamb), 4)
            self.assertTrue(all(s['quoin'] for s in jamb))
            lengths = [round(s['x1'] - s['x0'], 6) for s in sorted(jamb, key=lambda s: s['z0'])]
            for a, b in zip(lengths, lengths[1:]):
                self.assertNotAlmostEqual(a, b, places=3)
            self.assertGreater(max(lengths) / min(lengths), 1.5)

    def test_the_same_seed_gives_the_same_wall(self):
        self.assertEqual(plan.course_layout(self.SIZE, seed=5, tile=True), plan.course_layout(self.SIZE, seed=5, tile=True))
        self.assertNotEqual(plan.course_layout(self.SIZE, seed=5), plan.course_layout(self.SIZE, seed=6))

    def test_bad_input_names_blocks(self):
        with self.assertRaisesRegex(ValueError, '^blocks: rows and cols are whole numbers of at least 1'):
            plan.course_layout(self.SIZE, rows=0)
        with self.assertRaisesRegex(ValueError, '^blocks: jitter is a part of a stone'):
            plan.course_layout(self.SIZE, jitter=1.0)
        with self.assertRaisesRegex(ValueError, r'^blocks: a hole is \(x0, z0, x1, z1\)'):
            plan.course_layout(self.SIZE, holes=[(2.0, 0.0, 1.0, 1.0)])


class PlankLayoutTest(unittest.TestCase):
    def test_boards_and_gaps_fill_the_width(self):
        boards = plan.plank_layout(0.6, n=4, gap=0.006, seed=1)
        self.assertEqual(len(boards), 4)
        self.assertAlmostEqual(boards[0][0], 0.0)
        self.assertAlmostEqual(boards[-1][1], 0.6)
        for a, b in zip(boards, boards[1:]):
            self.assertAlmostEqual(b[0] - a[1], 0.006)
        widths = {round(b - a, 9) for a, b, _, _ in boards}
        self.assertEqual(len(widths), 1)
        self.assertTrue(all(0 <= tone <= 1 and 0 <= grain <= 50 for _, _, tone, grain in boards))
        self.assertEqual(boards, plan.plank_layout(0.6, n=4, gap=0.006, seed=1))

    def test_too_many_gaps_are_refused(self):
        with self.assertRaisesRegex(ValueError, '^planks: 11 boards with gaps of 0.1 m do not fit in 1.0 m'):
            plan.plank_layout(1.0, n=11, gap=0.1)
        with self.assertRaisesRegex(ValueError, '^planks: n must be at least 1'):
            plan.plank_layout(1.0, n=0)


class AtlasSizeTest(unittest.TestCase):
    def test_smallest_size_that_reaches_the_density(self):
        # 0.55 of the square for 1 m2: 190, 380, 759, 1519 px/m at 256 to 2048; a size is enough once it reaches
        # 0.7 of the density asked.
        self.assertEqual(plan.atlas_size(0.55, 1.0, density=1024), 1024)
        self.assertEqual(plan.atlas_size(0.55, 1.0, density=1100), 2048)
        self.assertEqual(plan.atlas_size(0.55, 1.0, density=512), 512)
        self.assertEqual(plan.atlas_size(0.55, 1.0, density=700), 1024)
        self.assertEqual(plan.atlas_size(0.55, 1.0, density=150), 256)
        self.assertEqual(plan.atlas_size(0.55, 0.1, density=1024), 512)

    def test_capped_by_max_atlas_and_fixed_by_atlas(self):
        self.assertEqual(plan.atlas_size(0.55, 30.0, density=1024), 2048)
        self.assertEqual(plan.atlas_size(0.55, 30.0, density=1024, max_atlas=1024), 1024)
        self.assertEqual(plan.atlas_size(0.55, 30.0, density=1024, max_atlas=256), 256)
        self.assertEqual(plan.atlas_size(0.55, 0.01, fixed=1024), 1024)

    def test_sizes_outside_the_list_are_refused(self):
        # 4096 is refused too: a build at 2048 already peaks near the 2 GiB of one script run.
        with self.assertRaisesRegex(ValueError, '^options: atlas is one of 256, 512, 1024, 2048; got 1000'):
            plan.atlas_size(0.5, 1.0, fixed=1000)
        with self.assertRaisesRegex(ValueError, '^options: max_atlas is one of 256, 512, 1024, 2048; got 4096'):
            plan.atlas_size(0.5, 1.0, max_atlas=4096)

    def test_pixels_per_meter(self):
        self.assertAlmostEqual(plan.pixels_per_meter(0.25, 1.0, 2048), 1024.0)
        self.assertAlmostEqual(plan.pixels_per_meter(1.0, 4.0, 1024), 512.0)
        self.assertEqual(plan.pixels_per_meter(0.5, 0.0, 1024), 0.0)


class SheetGridTest(unittest.TestCase):
    def test_eight_models_are_four_by_two_cells_of_375_pixels(self):
        self.assertEqual(plan.sheet_grid(8), (4, 2, 375))

    def test_one_to_twenty_models_fit_the_reviewer(self):
        for count in range(1, 21):
            cols, rows, cell = plan.sheet_grid(count)
            with self.subTest(count=count):
                self.assertLessEqual(cols, 4)
                self.assertEqual(cols, min(4, count))
                self.assertGreaterEqual(cols * rows, count)
                self.assertLess((rows - 1) * cols, count)
                self.assertEqual(cell % 5, 0)
                self.assertLessEqual(max(cols, rows) * cell, 1568)
                self.assertLessEqual(cols * rows * cell * cell, 1150000)
                larger = cell + 5
                self.assertTrue(max(cols, rows) * larger > 1568 or cols * rows * larger * larger > 1150000)

    def test_no_models_and_too_many_are_refused(self):
        with self.assertRaisesRegex(ValueError, '^sheet: no models to show'):
            plan.sheet_grid(0)
        with self.assertRaisesRegex(ValueError, '^sheet: 2000 models leave cells of'):
            plan.sheet_grid(2000)


class PbrFilesTest(unittest.TestCase):
    def test_poly_haven_names(self):
        names = ['rock_wall_08_diff_2k.jpg', 'rock_wall_08_nor_gl_2k.exr', 'rock_wall_08_nor_dx_2k.exr',
                 'rock_wall_08_rough_2k.jpg', 'rock_wall_08_disp_2k.png', 'rock_wall_08_arm_2k.jpg',
                 'rock_wall_08_ao_2k.jpg', 'rock_wall_08.blend', 'rock_wall_08_preview.webp']
        self.assertEqual(plan.pbr_files(names), {
            'color': 'rock_wall_08_diff_2k.jpg', 'normal': 'rock_wall_08_nor_gl_2k.exr',
            'normal_dx': 'rock_wall_08_nor_dx_2k.exr', 'rough': 'rock_wall_08_rough_2k.jpg',
            'height': 'rock_wall_08_disp_2k.png', 'arm': 'rock_wall_08_arm_2k.jpg'})

    def test_ambientcg_names(self):
        names = ['Metal054A_2K-JPG_Color.jpg', 'Metal054A_2K-JPG_NormalGL.jpg', 'Metal054A_2K-JPG_NormalDX.jpg',
                 'Metal054A_2K-JPG_Roughness.jpg', 'Metal054A_2K-JPG_Metalness.jpg',
                 'Metal054A_2K-JPG_Displacement.jpg', 'Metal054A.png', 'Metal054A_2K-JPG.usdc']
        self.assertEqual(plan.pbr_files(names), {
            'color': 'Metal054A_2K-JPG_Color.jpg', 'normal': 'Metal054A_2K-JPG_NormalGL.jpg',
            'normal_dx': 'Metal054A_2K-JPG_NormalDX.jpg', 'rough': 'Metal054A_2K-JPG_Roughness.jpg',
            'metal': 'Metal054A_2K-JPG_Metalness.jpg', 'height': 'Metal054A_2K-JPG_Displacement.jpg'})

    def test_paths_and_a_set_without_color(self):
        found = plan.pbr_files(['/sets/Wood060/Wood060_1K-PNG_Color.png', '/sets/Wood060/Wood060_1K-PNG_Roughness.png'])
        self.assertEqual(found['color'], '/sets/Wood060/Wood060_1K-PNG_Color.png')
        self.assertNotIn('color', plan.pbr_files(['bricks_rough_1k.jpg', 'bricks_preview.png']))

    def test_a_set_whose_name_holds_the_name_of_a_map(self):
        # Poly Haven's rusty_metal_02 as polyhaven_download saves it: the occlusion and the other maps are no
        # metalness, which its arm map holds.
        names = [f'rusty_metal_02_{m}_1k.jpg' for m in ('ao', 'arm', 'diff', 'disp', 'nor_gl', 'rough', 'spec')]
        self.assertEqual(plan.pbr_files(names), {
            'color': 'rusty_metal_02_diff_1k.jpg', 'normal': 'rusty_metal_02_nor_gl_1k.jpg',
            'rough': 'rusty_metal_02_rough_1k.jpg', 'height': 'rusty_metal_02_disp_1k.jpg',
            'arm': 'rusty_metal_02_arm_1k.jpg'})
        found = plan.pbr_files(names + ['rusty_metal_02_metal_1k.jpg', 'rusty_metal_02.png'])
        self.assertEqual(found['metal'], 'rusty_metal_02_metal_1k.jpg')
        self.assertEqual(plan.pbr_files(['PaintedMetal009_1K-JPG_Color.jpg', 'PaintedMetal009_1K-JPG_Metalness.jpg',
                                         'PaintedMetal009.png']),
                         {'color': 'PaintedMetal009_1K-JPG_Color.jpg', 'metal': 'PaintedMetal009_1K-JPG_Metalness.jpg'})

    def test_numbered_color_maps_and_a_roughness_map_with_occlusion(self):
        # Poly Haven's fabric_pattern_05 has three color maps and no diff map; defense_wall_02 has a rough_ao map
        # beside its rough map.
        maps = ('ao', 'arm', 'col_01', 'col_02', 'col_03', 'nor_gl', 'rough')
        names = [f'fabric_pattern_05_{m}_1k.jpg' for m in maps]
        self.assertEqual(plan.pbr_files(names), {
            'color': 'fabric_pattern_05_col_01_1k.jpg', 'arm': 'fabric_pattern_05_arm_1k.jpg',
            'normal': 'fabric_pattern_05_nor_gl_1k.jpg', 'rough': 'fabric_pattern_05_rough_1k.jpg'})
        self.assertEqual(plan.pbr_files(['defense_wall_02_rough_ao_1k.jpg', 'defense_wall_02_rough_1k.jpg']),
                         {'rough': 'defense_wall_02_rough_1k.jpg'})
        self.assertEqual(plan.pbr_files(['defense_wall_02_rough_ao_1k.jpg']),
                         {'rough': 'defense_wall_02_rough_ao_1k.jpg'})

    def test_other_separators_and_a_size_after_the_map(self):
        self.assertEqual(plan.pbr_files(['Oak Planks-Albedo.png', 'Oak Planks-Roughness-2K.png']),
                         {'color': 'Oak Planks-Albedo.png', 'rough': 'Oak Planks-Roughness-2K.png'})



class ColorTest(unittest.TestCase):
    def test_hex_strings_are_srgb_and_numbers_are_linear(self):
        self.assertEqual(plan.parse_color('#ff0000', 'material: color'), (1.0, 0.0, 0.0))
        grey = plan.parse_color('#808080', 'material: color')
        self.assertAlmostEqual(grey[0], 0.2158605, places=5)
        self.assertEqual(plan.parse_color('#fff', 'tint: color'), (1.0, 1.0, 1.0))
        self.assertEqual(plan.parse_color((0.2, 0.3, 0.4, 1.0), 'flat: color'), (0.2, 0.3, 0.4))
        self.assertEqual(plan.srgb_hex(grey), '#808080')

    def test_0_to_255_values_are_refused_with_the_fix(self):
        with self.assertRaisesRegex(ValueError, '^material: color: color channels go from 0 to 1; got .*divide 0-255 '
                                                'values by 255'):
            plan.parse_color((200, 100, 50), 'material: color')
        with self.assertRaisesRegex(ValueError, "^eye: color: a hex color is '#rrggbb'"):
            plan.parse_color('#12345', 'eye: color')
        with self.assertRaisesRegex(ValueError, '^tint: color is \\(r, g, b\\)'):
            plan.parse_color(3, 'tint: color')

    def test_a_channel_that_is_not_a_finite_number_is_refused(self):
        for value in ((1, math.nan, 0), (0.5, 0.5, 0.5, math.inf)):
            with self.assertRaisesRegex(ValueError, '^glow: color: a color channel is not a finite number; got '):
                plan.parse_color(value, 'glow: color')


class NumberTest(unittest.TestCase):
    def test_a_number_that_is_not_finite_is_refused_with_what_it_is(self):
        for value in (math.nan, math.inf, -math.inf, 'nan', 'inf'):
            with self.assertRaisesRegex(ValueError, '^glow: strength is a finite number; got '):
                plan.number(value, 'glow: strength', 1e-6)
            with self.assertRaisesRegex(ValueError, '^cylinder: bevel is a finite number; got '):
                plan.number(value, 'cylinder: bevel')
        self.assertEqual(plan.number('2.5', 'glow: scale', 1e-3), 2.5)
        with self.assertRaisesRegex(ValueError, '^tint: amount is a number from 0 to 1; got 2.0$'):
            plan.number(2, 'tint: amount', 0.0, 1.0)
        with self.assertRaisesRegex(ValueError, '^glow: name is a number; got None$'):
            plan.number(None, 'glow: name')

    def test_whole_numbers_and_seeds(self):
        self.assertEqual(plan.whole(3.0, 'bevel: segments', 1), 3)
        for value in (math.nan, math.inf, 2.5, 0, True, '3'):
            with self.assertRaisesRegex(ValueError, '^bevel: segments must be a whole number of at least 1; got '):
                plan.whole(value, 'bevel: segments', 1)
        self.assertEqual(plan.seed_number(7, 'rock: seed'), 7)
        for value in (math.nan, math.inf, 'stone', None):
            with self.assertRaisesRegex(ValueError, '^rock: seed is a whole number; got '):
                plan.seed_number(value, 'rock: seed')


class ToneTest(unittest.TestCase):
    def test_luminance_weighs_linear_red_green_and_blue(self):
        self.assertAlmostEqual(plan.luminance((1.0, 1.0, 1.0)), 1.0)
        self.assertAlmostEqual(plan.luminance((1.0, 0.0, 0.0)), 0.2126)
        self.assertAlmostEqual(plan.luminance((0.0, 1.0, 0.0)), 0.7152)
        self.assertAlmostEqual(plan.luminance((0.0, 0.0, 1.0)), 0.0722)

    def test_the_gain_brings_the_mean_to_the_middle_tone(self):
        self.assertAlmostEqual(plan.tone_gain(0.06, 0.12, 0.3), 2.0)
        self.assertAlmostEqual(0.05 * plan.tone_gain(0.05, 0.11, 0.2), 0.11)
        self.assertEqual(plan.tone_gain(0.1, 0.1, 0.3), 1.0)

    def test_the_gain_never_darkens(self):
        self.assertEqual(plan.tone_gain(0.3, 0.12, 0.6), 1.0)
        self.assertEqual(plan.tone_gain(1.0, 0.001, 1.0), 1.0)
        self.assertEqual(plan.tone_gain(0.05, 0.0, 0.2), 1.0)

    def test_the_gain_is_at_most_tone_gain(self):
        self.assertEqual(plan.TONE_GAIN, 2.5)
        self.assertEqual(plan.tone_gain(0.04, 0.12, 0.1), 2.5)
        self.assertEqual(plan.tone_gain(0.0, 0.12, 0.0), 2.5)

    def test_the_gain_takes_the_brightest_texels_at_most_to_1(self):
        self.assertEqual(plan.TONE_PEAK, 0.98)
        # The pattern of a fur of '#f0f0f0' averages a luminance of 0.477 under the 0.871 of its middle tone, but its
        # largest channel at the 98th percentile is 0.726, which about 1.38 times takes to 1: the 1.83 times that would
        # bring it to its middle tone would take more than a quarter of its texels to 1.
        self.assertAlmostEqual(plan.tone_gain(0.477, 0.871, 0.726), 1 / 0.726)
        # A pattern whose texels at the 98th percentile already have a channel at 1 or more keeps its color.
        self.assertEqual(plan.tone_gain(0.19, 0.21, 1.0), 1.0)
        self.assertEqual(plan.tone_gain(0.5, 0.87, 1.3), 1.0)


class WhereTest(unittest.TestCase):
    def test_functions_of_points_and_of_points_and_normals(self):
        self.assertFalse(plan.takes_normals(lambda points: points[:, 2]))
        self.assertTrue(plan.takes_normals(lambda points, normals: normals[:, 2]))
        self.assertTrue(plan.takes_normals(lambda *a: a[0][:, 2]))

        def mask(points, normals=None):
            return points

        self.assertTrue(plan.takes_normals(mask))


if __name__ == '__main__':
    unittest.main()
