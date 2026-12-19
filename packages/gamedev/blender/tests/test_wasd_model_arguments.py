"""Arguments of ``py/wasd_model/`` given in another form than the one they stand for, in the Blender runtime: a seed
given as a string or a numpy integer builds the ``blocks`` and ``planks`` of the whole number it gives; an ``options``
size given as a float, such as ``atlas=1024.0``, is kept as the whole number it equals, while one that is not a size,
or is a bool, is refused; and ``_commit`` of ``finish.py``, which moves a finished model's files into place, as
``finish`` calls it with a ``report`` path given twice, by the same path or by its name in another case, writes that
file once, with no temporary or old copy left beside it. It runs only where the runtime is, in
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

RESULT = 'wasd-arguments-result '
"""The start of the line on which the script below prints its result as JSON, among Blender's own output."""

# Run in the runtime's Python with the library folder and an empty folder as its arguments. It builds blocks and planks
# with each form of a seed, sets options with float sizes, and commits files to a report path given twice.
SCRIPT = r'''
import importlib
import json
import os
import sys

library, folder = sys.argv[1], sys.argv[2]
sys.path.insert(0, library)

import bpy
import numpy as np

from wasd_model import blocks, common, options, planks

finish = importlib.import_module('wasd_model.finish')


def built(make, seed):
    """The rounded vertices of what ``make`` builds with ``seed`` in an empty scene, or the error that it raised."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    common.reset()
    try:
        ob = make(seed)
    except Exception as error:
        return {'error': [type(error).__name__, str(error)]}
    return {'points': [[round(c, 6) for c in v.co] for v in ob.data.vertices]}


seeds = {}
for shape, make in (('planks', lambda seed: planks('Deck', (1.0, 0.5, 0.05), seed=seed)),
                    ('blocks', lambda seed: blocks('Wall', (2.0, 0.3, 1.2), seed=seed))):
    three = built(make, 3)
    seeds[shape] = {'int': three.get('error') or 'built'}
    for form, seed in (('string', '3'), ('numpy', np.int64(3)), ('another', 4)):
        made = built(make, seed)
        seeds[shape][form] = made.get('error') or ('same' if made['points'] == three.get('points') else 'different')

bpy.ops.wm.read_factory_settings(use_empty=True)
common.reset()
given = options(atlas=1024.0, max_atlas=2048.0, glow_size=128.0)
sizes = {key: [given[key], type(given[key]).__name__] for key in ('atlas', 'max_atlas', 'glow_size')}
refused = []
for value in ({'atlas': 1024.5}, {'glow_size': True}):
    try:
        options(**value)
        refused.append(None)
    except ValueError as error:
        refused.append(str(error))


def write(path, text):
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(text)


def read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


game, work = os.path.join(folder, 'game'), os.path.join(folder, 'work')
os.makedirs(game)
os.makedirs(work)
write(os.path.join(work, 'model.glb'), 'new model')
write(os.path.join(work, 'model.json'), 'new report')
glb, report = os.path.join(game, 'model.glb'), os.path.join(game, 'model.json')
commits = {}
for case, again in (('same path', report), ('other case', os.path.join(game, 'MODEL.json'))):
    for name in os.listdir(game):
        os.remove(os.path.join(game, name))
    write(glb, 'old model')
    write(report, 'old report')
    try:
        finish._commit([(os.path.join(work, 'model.glb'), glb), (os.path.join(work, 'model.json'), report),
                        (os.path.join(work, 'model.json'), again)])
        error = None
    except Exception as failure:
        error = [type(failure).__name__, str(failure)]
    files = {name: read(os.path.join(game, name)) for name in sorted(os.listdir(game))}
    commits[case] = {'error': error, 'files': files}
ignores_case = os.path.exists(os.path.join(game, 'MODEL.glb'))
print('wasd-arguments-result ' + json.dumps({'seeds': seeds, 'sizes': sizes, 'refused': refused, 'commits': commits,
                                             'ignores_case': ignores_case}), flush=True)
'''


@unittest.skipUnless(PYTHON, 'the Blender runtime is not here')
class ArgumentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.mkdtemp(prefix='wasd_model_arguments_test_')
        cls.addClassCleanup(shutil.rmtree, folder, True)
        done = subprocess.run([PYTHON, '-I', '-B', '-c', SCRIPT, LIBRARY, folder], cwd=folder, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=600)
        log = done.stdout.decode('utf-8', 'replace')
        lines = [line for line in log.splitlines() if line.startswith(RESULT)]
        if done.returncode or not lines:
            raise AssertionError(f'the script failed with exit code {done.returncode}:\n{log[-3000:]}')
        cls.result = json.loads(lines[-1][len(RESULT):])

    def test_a_seed_given_as_a_string_or_a_numpy_integer_builds_what_its_whole_number_builds(self):
        for shape in ('planks', 'blocks'):
            with self.subTest(shape):
                self.assertEqual(self.result['seeds'][shape],
                                 {'int': 'built', 'string': 'same', 'numpy': 'same', 'another': 'different'})

    def test_an_option_size_given_as_a_float_is_kept_as_a_whole_number(self):
        self.assertEqual(self.result['sizes'], {'atlas': [1024, 'int'], 'max_atlas': [2048, 'int'],
                                                'glow_size': [128, 'int']})
        self.assertEqual(self.result['refused'], ['options: atlas is one of 256, 512, 1024, 2048; got 1024.5',
                                                  'options: glow_size is one of 64, 128, 256, 512, 1024; got True'])

    def test_a_report_path_given_twice_gets_the_new_report_once(self):
        new = {'model.glb': 'new model', 'model.json': 'new report'}
        self.assertEqual(self.result['commits']['same path'], {'error': None, 'files': new})
        # Where the file system tells the cases apart, the other case names another file.
        other = new if self.result['ignores_case'] else dict(new, **{'MODEL.json': 'new report'})
        self.assertEqual(self.result['commits']['other case'], {'error': None, 'files': other})


if __name__ == '__main__':
    unittest.main()
