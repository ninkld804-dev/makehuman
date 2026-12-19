"""How much the finishing step of ``py/wasd_model/`` brightens each material, in the Blender runtime:
``_pattern_gains`` of ``finish.py``, called as ``finish`` calls it, after the bake threads are set and the photo sets
shrunk, gives 1 to the texels of no material, to a ``pbr`` set, to a ``flat`` material, to a preset whose Principled
BSDF the script removed, and to a preset whose probe squares bake black because it reads an attribute that only the
model's meshes have; it brightens a dark preset, and a light or saturated one only until the brightest texels of its
largest channel reach 1; it measures luminance, toward ``color`` when it is given alone, also where the light tone
stops at 1, and toward the middle of the preset's own tones when no color is given; and it measures two materials with
the same pattern arguments and a copy turned by ``with_axis`` once, with the same gain, and a pattern whose first
material bakes black on the probe on another of its materials, in one more bake. It leaves no data behind and every
object rendering as before, also when the probe's bake fails. It runs only where the runtime is, in
``runtime/<platform>-<arch>/`` beside this folder or at the path in ``WASD_BLENDER_PYTHON``, and is skipped elsewhere:
``python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'``."""

import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LIBRARY = os.path.normpath(os.path.join(HERE, '..', 'py'))

sys.path.insert(0, LIBRARY)

from wasd_model import plan  # noqa: E402


def runtime():
    configured = os.environ.get('WASD_BLENDER_PYTHON')
    if configured:
        return configured if os.path.exists(configured) else None
    found = sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'bin', 'python3.*')))
    found += sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'python.exe')))
    found = [path for path in found if os.access(path, os.X_OK) and not path.endswith('-config')]
    return found[0] if found else None


PYTHON = runtime()

RESULT = 'wasd-tones-result '
"""The start of the line on which the script below prints its result as JSON, among Blender's own output."""

# Run in the runtime's Python with the library folder and an empty folder as its arguments. It builds the model's
# meshes and materials, sets the bake threads and shrinks the photo sets as the finishing step does before it measures
# the patterns, calls _pattern_gains, then calls it again with the probe's bake failing, and prints what it saw.
SCRIPT = r'''
import importlib
import json
import os
import sys

library, folder = sys.argv[1], sys.argv[2]
sys.path.insert(0, library)

import bpy

from wasd_model import box, common, flat, material, pbr
from wasd_model.materials import PRESETS, middle_luminance, pattern_key, with_axis

finish = importlib.import_module('wasd_model.finish')

bpy.ops.wm.read_factory_settings(use_empty=True)
common.reset()
scene = bpy.context.scene
scene.world = bpy.data.worlds.new('World')

# A texture set whose color map is one grey.
textures = os.path.join(folder, 'panel')
os.makedirs(textures)
image = bpy.data.images.new('Panel', 4, 4)
image.pixels[:] = (0.5, 0.5, 0.5, 1.0) * 16
image.filepath_raw = os.path.join(textures, 'panel_color.png')
image.file_format = 'PNG'
image.save()
bpy.data.images.remove(image)


def principled(m):
    return next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def without_principled(m):
    """``m`` with its Principled BSDF swapped for a Diffuse BSDF of the same color."""
    tree = m.node_tree
    old = principled(m)
    diffuse = tree.nodes.new('ShaderNodeBsdfDiffuse')
    tree.links.new(old.inputs['Base Color'].links[0].from_socket, diffuse.inputs['Color'])
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    tree.links.new(diffuse.outputs[0], output.inputs['Surface'])
    tree.nodes.remove(old)
    return m


def shaded_by(m, attribute):
    """``m`` with its color multiplied by the face attribute ``attribute``."""
    tree = m.node_tree
    base = principled(m).inputs['Base Color']
    reader = tree.nodes.new('ShaderNodeAttribute')
    reader.attribute_name = attribute
    multiply = tree.nodes.new('ShaderNodeMix')
    multiply.data_type = 'RGBA'
    multiply.blend_type = 'MULTIPLY'
    multiply.inputs[0].default_value = 1.0
    tree.links.new(base.links[0].from_socket, multiply.inputs[6])
    tree.links.new(reader.outputs['Color'], multiply.inputs[7])
    tree.links.new(multiply.outputs[2], base)
    return m


pelt = material('fur', color='#6e6258', name='Pelt')
dark = material('stone', color='#303030', name='Dark')
baked = [
    # The first material of Dark's pattern, but without a Principled BSDF.
    without_principled(material('stone', color='#303030', name='Stripped')),
    dark,
    pelt,
    material('fur', color='#6e6258', name='Coat'),
    # Pelt with its hair along x, which with_axis names Fur.
    with_axis(pelt, 'x'),
    # The first material of Tawny's pattern, but its color times an attribute that only its own box has.
    shaded_by(material('fur', color='#a08060', name='Patchy'), 'shade'),
    material('fur', color='#a08060', name='Tawny'),
    material('fur', color='#f0f0f0', name='Pale'),
    material('fur', color='#ff3020', name='Red'),
    material('stone', color='#802010', name='Rust'),
    material('gel', color='#f0f0f0', name='Jelly'),
    material('cloth', name='Canvas'),
    pbr(textures, name='Panel'),
    # The finishing step gives _pattern_gains only the materials it bakes; a flat one stands for any other material.
    flat('#4060a0', name='Plain'),
    # Alone with its pattern, and without a Principled BSDF.
    without_principled(material('cloth', color='#505050', name='Bare')),
    # Alone with its pattern, and its color times an attribute that only its own box has.
    shaded_by(material('plain', color='#808080', name='Shaded'), 'shade'),
]
meshes = [box(f'Box{i}', (0.3, 0.3, 0.3), at=(0.5 * i, 0, 0.15), mat=m) for i, m in enumerate(baked)]
for ob, m in zip(meshes, baked):
    if m.name in ('Patchy', 'Shaded'):
        common.face_floats(ob.data, 'shade', [1.0] * len(ob.data.polygons))
# A box hidden from render between the others, so that a mesh that renders is first and another last.
hidden = box('Hidden', (0.3, 0.3, 0.3), at=(0, 1, 0.15), mat=dark)
hidden.hide_render = True
meshes.insert(len(meshes) // 2, hidden)
middles = {
    'alone': [middle_luminance(pattern_key(material('fur', color=c, name='Alone'))) for c in ('#f0f0f0', '#303030')],
    'pair': middle_luminance(pattern_key(material('fur', color='#f0f0f0', color2='#202020', name='Pair'))),
    'preset': [middle_luminance(pattern_key(material('cloth', name='Preset'))), PRESETS['cloth']['color'],
               PRESETS['cloth']['color2']],
}

# What the finishing step has done by the time it measures the patterns: its threads, and the photo sets shrunk to the
# atlas's detail.
common.set_threads(scene)
finish._shrink_photos(float(common.OPT['density']))


def state():
    """The names and user counts of all data, the node and link counts of each material, and each object's
    hide_render."""
    data = {}
    for prop in bpy.data.bl_rna.properties:
        kind = getattr(bpy.types, prop.fixed_type.identifier, None) if prop.type == 'COLLECTION' else None
        if kind is not None and issubclass(kind, bpy.types.ID) and prop.identifier != 'all_ids':
            data[prop.identifier] = sorted([item.name, item.users] for item in getattr(bpy.data, prop.identifier))
    trees = {m.name: [len(m.node_tree.nodes), len(m.node_tree.links)] for m in bpy.data.materials if m.node_tree}
    return {'data': data, 'trees': trees, 'hide_render': {ob.name: ob.hide_render for ob in bpy.data.objects}}


probed = []
unmasked = finish._unmasked


def probe_copy(m):
    probed.append(m.name)
    return unmasked(m)


finish._unmasked = probe_copy
before = state()
gains = finish._pattern_gains(scene, meshes, baked)
after = state()
probed_once = list(probed)


class ProbeFailure(RuntimeError):
    pass


def failing_bake(self, kind, samples, margin, **settings):
    raise ProbeFailure('the probe bake failed')


finish.Baker.bake = failing_bake
# Each object renders as it did before the first call, so that this call's own restoring is what the test sees.
for ob in bpy.data.objects:
    ob.hide_render = before['hide_render'].get(ob.name, ob.hide_render)
failed_before = state()
try:
    finish._pattern_gains(scene, meshes, baked)
    error = None
except Exception as e:
    error = [type(e).__name__, str(e)]
failed_after = state()
print('wasd-tones-result ' + json.dumps({
    'baked': [m.name for m in baked], 'meshes': [ob.name for ob in meshes], 'gains': gains, 'probed': probed_once,
    'middles': middles, 'before': before, 'after': after, 'error': error, 'failed_before': failed_before,
    'failed_after': failed_after}), flush=True)
'''


@unittest.skipUnless(PYTHON, 'the Blender runtime is not here')
class PatternGainsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.mkdtemp(prefix='wasd_model_tones_test_')
        cls.addClassCleanup(shutil.rmtree, folder, True)
        done = subprocess.run([PYTHON, '-I', '-B', '-c', SCRIPT, LIBRARY, folder], cwd=folder, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=600)
        log = done.stdout.decode('utf-8', 'replace')
        lines = [line for line in log.splitlines() if line.startswith(RESULT)]
        if done.returncode or not lines:
            raise AssertionError(f'the script failed with exit code {done.returncode}:\n{log[-3000:]}')
        cls.result = json.loads(lines[-1][len(RESULT):])
        cls.gains = dict(zip(cls.result['baked'], cls.result['gains'][1:]))

    def test_a_gain_for_each_material_after_a_1_for_the_texels_of_no_material(self):
        self.assertEqual(len(self.result['gains']), len(self.result['baked']) + 1)
        self.assertEqual(self.result['gains'][0], 1.0)

    def test_materials_whose_pattern_it_does_not_measure_keep_their_color(self):
        # A pbr() set, a flat material, a preset without its Principled BSDF, alone with its pattern or the first of
        # its pattern, and a preset whose probe squares bake black, since the probe lacks the attribute it reads.
        for name in ('Panel', 'Plain', 'Bare', 'Stripped', 'Shaded'):
            self.assertEqual(self.gains[name], 1.0, name)

    def test_brightens_a_dark_preset_measured_once_for_all_its_materials(self):
        self.assertGreater(self.gains['Dark'], 1.0)
        self.assertGreater(self.gains['Pelt'], 1.0)
        # Two materials of one pattern and a copy that with_axis turned, measured once on the first of them.
        self.assertEqual(self.gains['Coat'], self.gains['Pelt'])
        self.assertEqual(self.gains['Fur'], self.gains['Pelt'])

    def test_measures_a_pattern_on_its_first_material_whose_probe_squares_do_not_bake_black(self):
        # Patchy's squares bake black, so its pattern is measured on Tawny.
        self.assertGreater(self.gains['Tawny'], 1.0)
        self.assertEqual(self.gains['Patchy'], self.gains['Tawny'])
        # The first material with a Principled BSDF of each pattern, then, in one more bake, the others of Patchy's.
        probed = self.result['probed']
        self.assertEqual(sorted(probed[:-1]),
                         ['Canvas', 'Dark', 'Jelly', 'Pale', 'Patchy', 'Pelt', 'Red', 'Rust', 'Shaded'])
        self.assertEqual(probed[-1:], ['Tawny'])

    def test_brightens_a_light_or_saturated_preset_only_until_the_brightest_texels_of_its_largest_channel_reach_1(self):
        # A light fur's brightest 2 percent reach 1 at about 1.38 times, short of the 1.83 times that would bring its
        # pattern to the luminance of its color.
        self.assertGreater(self.gains['Pale'], 1.2)
        self.assertLess(self.gains['Pale'], 1.5)
        # A red fur's brightest 2 percent reach 1 in the red channel at about 1.34 times, short of the 1.89 times that
        # would bring it to the luminance of its color; by luminance, its brightest 2 percent would reach 1 only at
        # about 5.5 times.
        self.assertGreater(self.gains['Red'], 1.2)
        self.assertLess(self.gains['Red'], 1.5)

    def test_measures_luminance_toward_the_color_given_alone_or_the_middle_of_the_preset_tones(self):
        # A dark red stone averages 0.93 of the luminance of its color, which takes about 1.07 times. By the mean of the
        # channels instead of luminance, the pattern would take none, and the color about 1.49 times.
        self.assertGreater(self.gains['Rust'], 1.02)
        self.assertLess(self.gains['Rust'], 1.2)
        # A light gel averages 0.73 of the luminance of its color, '#f0f0f0', which takes about 1.37 times, though its
        # light tone stops at 1: the middle of its two tones would take about 1.06 times.
        self.assertGreater(self.gains['Jelly'], 1.3)
        self.assertLess(self.gains['Jelly'], 1.45)
        # A cloth without colors averages 0.8 of the middle of the preset's two tones, which takes about 1.25 times; its
        # dark tone would take none.
        self.assertGreater(self.gains['Canvas'], 1.1)
        self.assertLess(self.gains['Canvas'], 1.4)

    def test_leaves_no_data_behind_and_every_object_rendering_as_before(self):
        before, after = self.result['before'], self.result['after']
        meshes = self.result['meshes']
        self.assertEqual(before['hide_render']['Hidden'], True)
        self.assertNotIn('Hidden', (meshes[0], meshes[-1]))
        self.assertEqual(before['hide_render'][meshes[0]], False)
        self.assertEqual(before['hide_render'][meshes[-1]], False)
        self.assertEqual(after, before)

    def test_leaves_no_data_behind_and_every_object_rendering_as_before_when_the_bake_fails(self):
        self.assertEqual(self.result['error'], ['ProbeFailure', 'the probe bake failed'])
        self.assertEqual(self.result['failed_before']['hide_render']['Hidden'], True)
        self.assertEqual(self.result['failed_after'], self.result['failed_before'])

    def test_the_middle_tone_is_a_color_given_alone_the_linear_mean_of_two_or_the_middle_of_the_preset_tones(self):
        light, black = (plan.luminance(plan.parse_color(c, 'color')) for c in ('#f0f0f0', '#202020'))
        # A fur's light tone from '#f0f0f0' alone stops at 1, so the middle of its two tones is darker than the color.
        alone = self.result['middles']['alone']
        self.assertAlmostEqual(alone[0], light)
        self.assertAlmostEqual(alone[1], plan.luminance(plan.parse_color('#303030', 'color')))
        self.assertAlmostEqual(self.result['middles']['pair'], (light + black) / 2)
        preset, dark, bright = self.result['middles']['preset']
        self.assertAlmostEqual(preset, plan.luminance([(a + b) / 2 for a, b in zip(dark, bright)]))


if __name__ == '__main__':
    unittest.main()
