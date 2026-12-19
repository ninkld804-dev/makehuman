"""Which shape and material the finishing step of ``py/wasd_model/`` gives the texels of an atlas's margin, in the
Blender runtime: ``_margin_sources`` of ``finish.py``, from the texels that a bake of its ``Baker`` without a margin
covers, reaches the texels that the bake's margin fills, gives each texel that the margin copies from one island that
island, and gives each texel where the margins of two islands meet, which the bake fills with a mix of the islands'
values, one of those islands, not the shape or material whose number the mix can equal; and ``_texel_maps`` gives each
texel that the bake fills the shape and material of one island whose color the bake puts there. It runs only where the
runtime is, in ``runtime/<platform>-<arch>/`` beside this folder or at the path in ``WASD_BLENDER_PYTHON``, and is
skipped elsewhere:
``python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'``."""

import glob
import json
import os
import shutil
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LIBRARY = os.path.normpath(os.path.join(HERE, '..', 'py'))


def runtime():
    configured = os.environ.get('WASD_BLENDER_PYTHON')
    if configured:
        return configured if os.path.exists(configured) else None
    found = sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'bin', 'python3.*')))
    found += sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'python.exe')))
    found = [path for path in found if os.access(path, os.X_OK) and not path.endswith('-config')]
    return found[0] if found else None


PYTHON = runtime()

RESULT = 'wasd-margins-result '
"""The start of the line on which the script below prints its result as JSON, among Blender's own output."""

# Run in the runtime's Python with the library folder as its argument. It bakes three triangles, each an island of its
# own material about a texel from the next, into a small image, once without a margin and once with the margin of a
# 512-pixel atlas, then gives the margin's texels their islands with _margin_sources, and also gives them for a row
# of texels whose two ends a face covers, and maps the image's texels to the islands' shapes and materials with
# _texel_maps.
SCRIPT = r'''
import importlib
import json
import sys

library = sys.argv[1]
sys.path.insert(0, library)

import bpy
import numpy as np

finish = importlib.import_module('wasd_model.finish')
common = importlib.import_module('wasd_model.common')

SIZE = 64
MARGIN = 4
ISLANDS = [
    [(0.05, 0.05), (0.48, 0.07), (0.06, 0.93)],
    [(0.50, 0.08), (0.52, 0.95), (0.08, 0.95)],
    [(0.535, 0.05), (0.95, 0.10), (0.56, 0.90)],
]
COLORS = [(1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]
# The islands' shapes, and below the order of their materials, numbered so that where the margins of the first two
# islands meet along the diagonal, the mean of their numbers is the third island's, as the mean of shapes 5 and 7 is 6.
SHAPES = [5, 7, 6]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
me = bpy.data.meshes.new('Islands')
me.from_pydata([(u * 2, v * 2, 0.0) for island in ISLANDS for u, v in island], [], [(0, 1, 2), (3, 4, 5), (6, 7, 8)])
me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(ISLANDS, np.float32).ravel())
mats = []
for i in range(len(ISLANDS)):
    m = bpy.data.materials.new(f'Island{i}')
    m.use_nodes = True
    me.materials.append(m)
    mats.append(m)
me.polygons.foreach_set('material_index', np.arange(len(ISLANDS), dtype=np.int32))
common.face_floats(me, 'wasd_id', np.asarray(SHAPES, np.float32) / 4096.0)
me.update()
ob = bpy.data.objects.new('Islands', me)
scene.collection.objects.link(ob)
image = finish._image('margins', SIZE, True, True)
baker = finish.Baker(scene, [ob], mats)
try:
    baker.target(lambda m: image)
    baked = {}
    for margin in (0, MARGIN):
        baker.emit(lambda m, tree: COLORS[mats.index(m)], 1, margin)
        baked[margin] = finish._pixels(image)[..., :3].reshape(-1, 3)
    order = [mats[0], mats[2], mats[1]]
    maps = finish._texel_maps(baker, order, SIZE, MARGIN, np.zeros(3), np.ones(3))
finally:
    baker.remove()

plain, margined = baked[0] > 1e-6, baked[MARGIN] > 1e-6
covered = plain.any(axis=1)
island = np.where(covered, plain.argmax(axis=1), -1)
source = finish._margin_sources(covered.reshape(SIZE, SIZE), MARGIN)
taken = np.where(source >= 0, island[np.maximum(source, 0)], -1)
margin = margined.any(axis=1) & ~covered
copied = np.flatnonzero(margin & (margined.sum(axis=1) == 1))
mixed = np.flatnonzero(margin & (margined.sum(axis=1) > 1))
# A mixed texel takes one of the islands in its mix when that island's channel is lit there.
from_mix = (taken[mixed] >= 0) & margined[mixed, np.maximum(taken[mixed], 0)]
lit = margined.any(axis=1)
# A texel maps to an island when it takes that island's shape and material and the island's channel is lit there.
mapped = np.zeros(lit.shape, bool)
for i, m in enumerate(mats):
    mapped |= margined[:, i] & (maps['ids'] == SHAPES[i]) & (maps['mats'] == order.index(m))
row = np.zeros((1, 7), bool)
row[0, [0, 6]] = True
print('wasd-margins-result ' + json.dumps({
    'covered': int(covered.sum()), 'own': bool((taken[covered] == island[covered]).all()),
    'filled': np.flatnonzero(lit).tolist(), 'reached': np.flatnonzero(source >= 0).tolist(),
    'copied': len(copied), 'copied_from_island': int((taken[copied] == margined[copied].argmax(axis=1)).sum()),
    'mixed': len(mixed), 'mixed_from_island': int(from_mix.sum()),
    'given': np.flatnonzero(maps['mats'] >= 0).tolist(), 'unlike': int((lit & ~mapped).sum()),
    'row': finish._margin_sources(row, 3).tolist(), 'short_row': finish._margin_sources(row, 2).tolist()}), flush=True)
'''


@unittest.skipUnless(PYTHON, 'the Blender runtime is not here')
class MarginSourcesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.mkdtemp(prefix='wasd_model_margins_test_')
        cls.addClassCleanup(shutil.rmtree, folder, True)
        done = subprocess.run([PYTHON, '-I', '-B', '-c', SCRIPT, LIBRARY], cwd=folder, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=600)
        log = done.stdout.decode('utf-8', 'replace')
        lines = [line for line in log.splitlines() if line.startswith(RESULT)]
        if done.returncode or not lines:
            raise AssertionError(f'the script failed with exit code {done.returncode}:\n{log[-3000:]}')
        cls.result = json.loads(lines[-1][len(RESULT):])

    def test_reaches_the_texels_that_the_bakes_margin_fills(self):
        self.assertGreater(self.result['covered'], 0)
        self.assertTrue(self.result['own'])
        self.assertEqual(self.result['reached'], self.result['filled'])

    def test_gives_a_texel_that_the_margin_copies_from_one_island_that_island(self):
        self.assertGreater(self.result['copied'], 0)
        self.assertEqual(self.result['copied_from_island'], self.result['copied'])

    def test_gives_a_texel_where_two_margins_meet_one_of_the_islands_that_the_bake_mixes_there(self):
        self.assertGreater(self.result['mixed'], 0)
        self.assertEqual(self.result['mixed_from_island'], self.result['mixed'])

    def test_takes_the_left_island_where_two_margins_meet_and_none_beyond_the_margin(self):
        # A bake's margin would fill the middle texel with the mean of the two ends, which is neither of them.
        self.assertEqual(self.result['row'], [0, 0, 0, 0, 6, 6, 6])
        self.assertEqual(self.result['short_row'], [0, 0, 0, -1, 6, 6, 6])

    def test_maps_each_texel_that_the_bake_fills_to_the_shape_and_material_of_an_island_there(self):
        # A bake of the islands' numbers with a margin would map the texels where the first two islands' margins meet
        # to the third island.
        self.assertEqual(self.result['unlike'], 0)
        self.assertEqual(self.result['given'], self.result['filled'])


if __name__ == '__main__':
    unittest.main()
