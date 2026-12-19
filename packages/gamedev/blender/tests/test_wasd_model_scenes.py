"""``py/wasd_model/`` across the scenes of one Blender process, in the Blender runtime, as a Session's worker replaces
its scene: after a new scene (``read_factory_settings``, as ``new_scene`` and a script's own reset do), an opened file
(``open_mainfile``, as ``open_blend`` does), or an undo, ``glow``, ``eye``, and ``planks``, whose grain ``with_axis``
turns, make their materials again instead of returning freed ones, and a new scene or an opened file starts the next
model with the default ``options`` and no tints, while an undo keeps them for the model that goes on. ``blend_holdings``
names the armatures and actions of a .blend file, also the open one, without loading them. It runs only where the runtime is, in
``runtime/<platform>-<arch>/`` beside this folder or at the path in ``WASD_BLENDER_PYTHON``, and is skipped elsewhere:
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

RESULT = 'wasd-scenes-result '
"""The start of the line on which the script below prints its result as JSON, among Blender's own output."""

# Run in the runtime's Python with the library folder and an empty folder as its arguments. Each case starts a model,
# replaces the scene, and makes the glow, eyes, and planks again; then it saves a .blend with an armature and an action
# and reads their names with blend_holdings.
SCRIPT = r'''
import json
import os
import sys

library, folder = sys.argv[1], sys.argv[2]
sys.path.insert(0, library)

import bpy

from wasd_model import box, common, eye, glow, options, planks, tint

saved = os.path.join(folder, 'model.blend')


def make():
    """The names of the materials of a glow, eyes, and planks, or the error that one of them raised."""
    try:
        return [glow('embers', strength=5).name, eye('Eye', (0, 0, 1), 0.05).data.materials[0].name,
                planks('Deck', (1, 0.5, 0.05), along='x').data.materials[0].name]
    except Exception as error:
        return [type(error).__name__, str(error)]


def after(replace):
    """Start a model with options, a tint, a glow, eyes, and planks, replace the scene, and make them again."""
    options(tris=300)
    tint(box('Tinted', (1, 1, 1)), (1, 0, 0))
    first = make()
    replace()
    return {'first': first, 'made': make(), 'tris': common.OPT['tris'], 'tints': len(common.TINTS),
            'materials': sorted(m.name for m in bpy.data.materials)}


def undo():
    bpy.ops.ed.undo_push(message='Made')
    bpy.ops.ed.undo()


bpy.ops.wm.read_factory_settings(use_empty=True)
seen = {'new scene': after(lambda: bpy.ops.wm.read_factory_settings(use_empty=True))}
bpy.ops.wm.save_as_mainfile(filepath=saved, copy=True)
seen['opened file'] = after(lambda: bpy.ops.wm.open_mainfile(filepath=saved, load_ui=False, use_scripts=False))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.ed.undo_push(message='Opened')
seen['undo'] = after(undo)

bpy.ops.wm.read_factory_settings(use_empty=True)
rig = bpy.data.objects.new('Rig', bpy.data.armatures.new('Rig'))
bpy.context.scene.collection.objects.link(rig)
rig.keyframe_insert('location', frame=1)
rig.animation_data.action.name = 'Wave'
rigged = os.path.join(folder, 'rigged.blend')
bpy.ops.wm.save_as_mainfile(filepath=rigged)
opened = list(common.blend_holdings(rigged))
bpy.ops.wm.read_factory_settings(use_empty=True)
holdings = list(common.blend_holdings(rigged))
loaded = [len(bpy.data.armatures), len(bpy.data.actions), len(bpy.data.objects), len(bpy.data.libraries)]
text = os.path.join(folder, 'notes.blend')
with open(text, 'w') as f:
    f.write('not a .blend file')
try:
    common.blend_holdings(text)
    unreadable = None
except OSError as error:
    unreadable = type(error).__name__
print('wasd-scenes-result ' + json.dumps({'seen': seen, 'opened': opened, 'holdings': holdings, 'loaded': loaded,
                                          'unreadable': unreadable}), flush=True)
'''


@unittest.skipUnless(PYTHON, 'the Blender runtime is not here')
class ScenesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.mkdtemp(prefix='wasd_model_scenes_test_')
        cls.addClassCleanup(shutil.rmtree, folder, True)
        done = subprocess.run([PYTHON, '-I', '-B', '-c', SCRIPT, LIBRARY, folder], cwd=folder, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=600)
        log = done.stdout.decode('utf-8', 'replace')
        lines = [line for line in log.splitlines() if line.startswith(RESULT)]
        if done.returncode or not lines:
            raise AssertionError(f'the script failed with exit code {done.returncode}:\n{log[-3000:]}')
        cls.result = json.loads(lines[-1][len(RESULT):])

    def test_makes_its_materials_again_after_the_scene_is_replaced(self):
        for case, seen in self.result['seen'].items():
            with self.subTest(case):
                self.assertEqual(seen['first'], ['GlowEmbers', 'GlowEyes', seen['first'][2]])
                self.assertEqual(seen['made'][:2], ['GlowEmbers', 'GlowEyes'])
                self.assertIn(seen['made'][2], seen['materials'])

    def test_a_new_scene_or_an_opened_file_starts_the_next_model_with_the_default_options(self):
        for case in ('new scene', 'opened file'):
            seen = self.result['seen'][case]
            self.assertEqual((seen['tris'], seen['tints']), (None, 0), case)

    def test_an_undo_keeps_the_options_of_the_model_that_goes_on(self):
        seen = self.result['seen']['undo']
        self.assertEqual((seen['tris'], seen['tints']), (300, 1))

    def test_blend_holdings_reads_names_without_loading_them_also_from_the_open_file(self):
        self.assertEqual(self.result['holdings'], [['Rig'], ['Wave']])
        self.assertEqual(self.result['opened'], [['Rig'], ['Wave']])
        self.assertEqual(self.result['loaded'], [0, 0, 0, 0])
        self.assertEqual(self.result['unreadable'], 'OSError')


if __name__ == '__main__':
    unittest.main()
