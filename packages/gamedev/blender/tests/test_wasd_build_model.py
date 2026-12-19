"""``py/wasd_build_model.py`` in the Blender runtime: a model script built into a .glb, .blend, report, and picture,
with the .glb's nodes and materials as the game reads them; a failing script, a failure while the files or the
picture are written, or a .glb path that names a folder, each leaving only error.json, and a folder where the picture
goes, which stays beside error.json; a number that is not finite, refused with the argument it was given for; a
rebuild that keeps a .glb changed since the last build unless the spec sets replace, and a .json at the measurements'
path that holds something else, which it never replaces; a script that opens a file beside it by a relative path;
mirrored shapes that face outward; named materials; the same .glb from the same script; and the batch sheet. It runs only where the
runtime is, in ``runtime/<platform>-<arch>/`` beside this folder or at the path in ``WASD_BLENDER_PYTHON``, and is
skipped elsewhere:
``python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'``."""

import glob
import hashlib
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LIBRARY = os.path.normpath(os.path.join(HERE, '..', 'py'))
DRIVER = os.path.join(LIBRARY, 'wasd_build_model.py')
MODELS = os.path.join(HERE, 'fixtures', 'models')


def runtime():
    configured = os.environ.get('WASD_BLENDER_PYTHON')
    if configured:
        return configured if os.path.exists(configured) else None
    found = sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'bin', 'python3.*')))
    found += sorted(glob.glob(os.path.join(HERE, '..', 'runtime', '*', 'python', 'python.exe')))
    found = [path for path in found if os.access(path, os.X_OK) and not path.endswith('-config')]
    return found[0] if found else None


PYTHON = runtime()


def glb_json(path):
    with open(path, 'rb') as file:
        data = file.read()
    length = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + length])


def glb_triangles(path):
    """Each mesh node's triangles in the model, as lists of three (x, y, z) points (glTF axes)."""
    with open(path, 'rb') as file:
        data = file.read()
    length = struct.unpack('<I', data[12:16])[0]
    gltf = json.loads(data[20:20 + length])
    blob = data[20 + length + 8:]

    def read(index):
        accessor = gltf['accessors'][index]
        view = gltf['bufferViews'][accessor['bufferView']]
        kind = {5126: 'f', 5123: 'H', 5125: 'I', 5121: 'B'}[accessor['componentType']]
        width = {'SCALAR': 1, 'VEC3': 3}[accessor['type']]
        start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
        stride = view.get('byteStride', struct.calcsize(kind) * width)
        return [struct.unpack_from('<' + kind * width, blob, start + k * stride) for k in range(accessor['count'])]

    out = {}
    for node in gltf['nodes']:
        if 'mesh' not in node:
            continue
        shift = node.get('translation', [0.0, 0.0, 0.0])
        parent = next((n for n in gltf['nodes'] if gltf['nodes'].index(node) in n.get('children', [])), None)
        while parent is not None:
            shift = [a + b for a, b in zip(shift, parent.get('translation', [0.0, 0.0, 0.0]))]
            parent = next((n for n in gltf['nodes'] if gltf['nodes'].index(parent) in n.get('children', [])), None)
        triangles = []
        for primitive in gltf['meshes'][node['mesh']]['primitives']:
            points = [tuple(a + b for a, b in zip(p, shift)) for p in read(primitive['attributes']['POSITION'])]
            corners = [i[0] for i in read(primitive['indices'])]
            triangles += [tuple(points[i] for i in corners[k:k + 3]) for k in range(0, len(corners), 3)]
        out[node['name']] = triangles
    return out


def signed_volume(triangles):
    """Positive when the triangles of a closed shape face outward."""
    total = 0.0
    for a, b, c in triangles:
        total += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) +
                  a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    return total


def png_size(path):
    with open(path, 'rb') as file:
        head = file.read(24)
    return struct.unpack('>II', head[16:24])


def jpeg_size(path):
    """Width and height of a baseline or progressive JPEG file, from its start-of-frame segment."""
    with open(path, 'rb') as file:
        data = file.read()
    assert data[:2] == b'\xff\xd8', f'{path} is not a JPEG file'
    at = 2
    while at < len(data):
        marker, length = data[at + 1], struct.unpack('>H', data[at + 2:at + 4])[0]
        if marker in (0xc0, 0xc2):
            height, width = struct.unpack('>HH', data[at + 5:at + 9])
            return width, height
        at += 2 + length
    raise AssertionError(f'{path} has no start-of-frame segment')


@unittest.skipUnless(PYTHON, 'the Blender runtime is not here')
class BuildModelTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp(prefix='wasd_build_model_test_')
        # Cleanups run after tearDown, which makes the locked folders writable again.
        self.addCleanup(shutil.rmtree, self.folder, True)

    def tearDown(self):
        for root, folders, _ in os.walk(self.folder):
            for folder in folders:
                os.chmod(os.path.join(root, folder), 0o755)

    def run_driver(self, spec, name):
        out = os.path.join(self.folder, name + '-out')
        spec_path = os.path.join(self.folder, name + '.json')
        with open(spec_path, 'w') as file:
            json.dump(spec, file)
        env = dict(os.environ, WASD_OUTPUT_DIR=out, WASD_MODEL_LIBRARY=LIBRARY)
        done = subprocess.run([PYTHON, '-I', '-B', DRIVER, '--', spec_path], env=env, cwd=self.folder,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=600)
        return done.returncode, out, done.stdout.decode('utf-8', 'replace')

    def model_spec(self, name, script):
        base = os.path.join(self.folder, 'game')
        return {'mode': 'model', 'name': name, 'script': script, 'args': [],
                'glb': os.path.join(base, 'assets', 'models', name + '.glb'),
                'blend': os.path.join(base, 'assets', 'blend', name + '.blend'),
                'report': os.path.join(base, 'assets', 'blend', name + '.json'), 'picture': {'edge': 96}}

    def test_a_model_its_glb_and_a_sheet(self):
        spec = self.model_spec('brazier', os.path.join(MODELS, 'brazier.py'))
        code, out, log = self.run_driver(spec, 'brazier')
        self.assertEqual(code, 0, log[-3000:])
        self.assertEqual(sorted(os.listdir(out)), ['picture.jpg', 'report.json'])
        self.assertEqual(jpeg_size(os.path.join(out, 'picture.jpg')), (192, 192))
        for key in ('glb', 'blend', 'report'):
            self.assertTrue(os.path.isfile(spec[key]), key)
        with open(os.path.join(out, 'report.json')) as file:
            data = json.load(file)
        with open(spec['report']) as file:
            self.assertEqual(json.load(file), data)
        self.assertEqual(data['name'], 'brazier')
        self.assertEqual(data['lowest'], 0.0)
        self.assertAlmostEqual(data['size'][1], 0.62, places=2)
        self.assertEqual([(p['name'], p['parent'], p['pivot']) for p in data['parts']],
                         [('Brazier', None, [0.0, 0.0, 0.0]), ('Coals', 'Brazier', [0.0, 0.55, 0.0])])
        self.assertEqual(data['empties'], [{'name': 'FirePoint', 'parent': 'Coals', 'position': [0.0, 0.65, 0.0]}])
        self.assertEqual([(t['name'], t['size']) for t in data['textures']], [('brazier', 256), ('GlowEmbers', 64)])
        self.assertEqual(data['textures'][1]['strength'], 3.0)
        self.assertEqual(data['glb_bytes'], os.path.getsize(spec['glb']))

        gltf = glb_json(spec['glb'])
        nodes = {node['name']: node for node in gltf['nodes']}
        self.assertEqual(sorted(nodes), ['Brazier', 'Coals', 'FirePoint'])
        for node in gltf['nodes']:
            self.assertFalse({'rotation', 'scale', 'matrix'} & set(node), node)
        def children(name):
            return [gltf['nodes'][i]['name'] for i in nodes[name].get('children', [])]
        self.assertEqual(children('Brazier'), ['Coals'])
        self.assertEqual(children('Coals'), ['FirePoint'])
        roots = [gltf['nodes'][i]['name'] for i in gltf['scenes'][gltf.get('scene', 0)]['nodes']]
        self.assertEqual(roots, ['Brazier'])
        for value, wanted in zip(nodes['Coals']['translation'], (0.0, 0.55, 0.0)):
            self.assertAlmostEqual(value, wanted, places=5)
        materials = {m['name']: m for m in gltf['materials']}
        self.assertEqual(sorted(materials), ['GlowEmbers', 'brazier'])
        for material in gltf['materials']:
            self.assertFalse(material.get('doubleSided', False), material['name'])
            self.assertNotIn('extras', material)
        glow = materials['GlowEmbers']
        self.assertEqual(glow['extensions']['KHR_materials_emissive_strength']['emissiveStrength'], 3.0)
        self.assertIn('emissiveTexture', glow)
        model = materials['brazier']
        mr = model['pbrMetallicRoughness']
        self.assertIn('metallicRoughnessTexture', mr)
        self.assertNotIn('metallicFactor', mr)
        self.assertNotIn('roughnessFactor', mr)
        image = gltf['images'][gltf['textures'][mr['metallicRoughnessTexture']['index']]['source']]
        self.assertEqual(image['name'], 'brazier_roughness_metallic')
        self.assertEqual(image['mimeType'], 'image/jpeg')
        color = gltf['images'][gltf['textures'][mr['baseColorTexture']['index']]['source']]
        self.assertEqual(color['mimeType'], 'image/jpeg')
        self.assertIn('normalTexture', model)
        normal = gltf['images'][gltf['textures'][model['normalTexture']['index']]['source']]
        self.assertEqual(normal['mimeType'], 'image/png')
        self.assertEqual(data['materials'], [{'name': 'brazier', 'kind': 'atlas'}, {'name': 'GlowEmbers', 'kind': 'glow'}])
        self.assertEqual([(c['material'], c['kind']) for c in data['colors']], [('brazier', 'iron')])
        self.assertRegex(data['colors'][0]['baked'], '^#[0-9a-f]{6}$')

        sheet = {'mode': 'sheet', 'models': [{'name': 'brazier', 'glb': spec['glb'], 'size': data['size']},
                                             {'name': 'again', 'glb': spec['glb']}],
                 'png': os.path.join(self.folder, 'sheets', 'props.png'), 'max_edge': 1568, 'max_pixels': 1150000,
                 'columns': 4}
        os.makedirs(os.path.dirname(sheet['png']))
        code, out, log = self.run_driver(sheet, 'sheet')
        self.assertEqual(code, 0, log[-3000:])
        with open(os.path.join(out, 'report.json')) as file:
            result = json.load(file)
        self.assertEqual(result, {'png': sheet['png'], 'width': 1510, 'height': 755, 'columns': 2,
                                  'models': ['brazier', 'again']})
        self.assertEqual(png_size(sheet['png']), (1510, 755))
        self.assertEqual(sorted(os.listdir(out)), ['report.json', 'sheet.jpg'])
        self.assertEqual(jpeg_size(os.path.join(out, 'sheet.jpg')), (1510, 755))

    def test_mirrored_shapes_named_materials_and_scattered_copies(self):
        spec = self.model_spec('rules', os.path.join(MODELS, 'rules.py'))
        code, out, log = self.run_driver(spec, 'rules')
        self.assertEqual(code, 0, log[-3000:])
        meshes = glb_triangles(spec['glb'])
        # The mirrored box with a pivot and the join with a mirrored box face outward, as every closed shape does.
        for name in ('Left', 'Joined', 'Wall', 'Ball', 'Eye'):
            self.assertGreater(signed_volume(meshes[name]), 0, name)
        gltf = glb_json(spec['glb'])
        self.assertEqual(sorted(m['name'] for m in gltf['materials']), ['EmitEyes', 'Handle', 'Metal', 'rules'])
        # The studs were built 5 m away, but each copy stands on the ball's upper half.
        ball = [p for t in meshes['Ball'] for p in t]
        low = [min(p[i] for p in ball) for i in range(3)]
        high = [max(p[i] for p in ball) for i in range(3)]
        middle = (low[1] + high[1]) / 2
        for triangle in meshes['Studs']:
            for p in triangle:
                for i in range(3):
                    self.assertTrue(low[i] - 0.03 < p[i] < high[i] + 0.03, (p, low, high))
                self.assertGreater(p[1], middle - 0.01)

    def test_tufts_take_at_most_half_the_budget(self):
        code, out, log = self.run_driver(self.model_spec('coat', os.path.join(MODELS, 'coat.py')), 'coat')
        self.assertEqual(code, 0, log)
        with open(os.path.join(out, 'report.json')) as file:
            report = json.load(file)
        note = next(n for n in report['notes'] if n.startswith('Kept '))
        self.assertIn(' of 200 tufts, as many as fit in half of the 1,200 triangles', note)
        self.assertTrue(60 <= int(note.split()[1]) <= 66, note)
        self.assertLessEqual(report['triangles'], 1500)
        self.assertEqual([p['name'] for p in report['parts']], ['Body', 'Pebble'])

    def test_the_same_script_builds_the_same_glb(self):
        first = self.model_spec('rules', os.path.join(MODELS, 'rules.py'))
        code, _, log = self.run_driver(first, 'first')
        self.assertEqual(code, 0, log[-3000:])
        second = dict(first, glb=os.path.join(self.folder, 'again', 'rules.glb'), blend=None, report=None)
        code, _, log = self.run_driver(second, 'second')
        self.assertEqual(code, 0, log[-3000:])
        with open(first['glb'], 'rb') as a, open(second['glb'], 'rb') as b:
            self.assertEqual(a.read(), b.read())

    def test_a_failure_while_writing_writes_nothing(self):
        spec = self.model_spec('brazier', os.path.join(MODELS, 'brazier.py'))
        folder = os.path.dirname(spec['blend'])
        os.makedirs(folder)
        os.chmod(folder, 0o555)
        code, out, log = self.run_driver(spec, 'locked')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(os.listdir(out), ['error.json'])
        self.assertFalse(os.path.exists(spec['glb']))
        self.assertEqual(os.listdir(folder), [])

    def test_a_picture_that_cannot_be_written_writes_nothing(self):
        spec = self.model_spec('crate', os.path.join(MODELS, 'full_disk.py'))
        code, out, log = self.run_driver(spec, 'full')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(os.listdir(out), ['error.json'])
        with open(os.path.join(out, 'error.json')) as file:
            error = json.load(file)
        self.assertEqual(error['type'], 'OSError')
        self.assertRegex(error['message'], r"^\[Errno 28\] No space left on device: '.*picture\.jpg'$")
        for key in ('glb', 'blend', 'report'):
            self.assertFalse(os.path.exists(spec[key]), key)

    def test_a_glb_path_that_names_a_folder_is_refused(self):
        spec = self.model_spec('crate', os.path.join(MODELS, 'beside.py'))
        os.makedirs(spec['glb'])
        code, out, log = self.run_driver(spec, 'folder')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(os.listdir(out), ['error.json'])
        with open(os.path.join(out, 'error.json')) as file:
            error = json.load(file)
        self.assertEqual((error['type'], error['message']),
                         ('ValueError', f'finish: {spec["glb"]} is a folder: give the path of a file'))
        self.assertTrue(os.path.isdir(spec['glb']))
        self.assertEqual(os.listdir(spec['glb']), [])
        for key in ('blend', 'report'):
            self.assertFalse(os.path.exists(spec[key]), key)

    def test_a_folder_where_the_picture_goes_is_refused_with_its_error(self):
        spec = self.model_spec('crate', os.path.join(MODELS, 'picture_folder.py'))
        code, out, log = self.run_driver(spec, 'picture')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(sorted(os.listdir(out)), ['error.json', 'picture.jpg'])
        with open(os.path.join(out, 'error.json')) as file:
            error = json.load(file)
        picture = os.path.join(out, 'picture.jpg')
        self.assertEqual((error['type'], error['message']),
                         ('ValueError', f'finish: {picture} is a folder: give the path of a file'))
        for key in ('glb', 'blend', 'report'):
            self.assertFalse(os.path.exists(spec[key]), key)

    def test_a_script_opens_files_beside_it_by_relative_paths(self):
        # The driver runs here, in another folder than the script's.
        spec = self.model_spec('block', os.path.join(MODELS, 'beside.py'))
        code, out, log = self.run_driver(spec, 'beside')
        self.assertEqual(code, 0, log[-3000:])
        with open(os.path.join(out, 'report.json')) as file:
            report = json.load(file)
        for value in report['size']:
            self.assertAlmostEqual(value, 0.5, places=2)

    def error_of(self, out):
        self.assertEqual(os.listdir(out), ['error.json'])
        with open(os.path.join(out, 'error.json')) as file:
            return json.load(file)

    def test_a_number_that_is_not_finite_fails_the_model_and_names_the_argument(self):
        cases = [("box('Slab', (2, math.nan, 0.2), at=(0, 0, 0.1))", 'box: size must be finite numbers; got (2, nan, 0.2)'),
                 ("box('Lamp', (0.4, 0.4, 0.6), mat=glow('flat', strength=math.inf))",
                  'glow: strength is a finite number; got inf'),
                 ("empty('Top', at=(0, 0, math.nan))", 'empty: at must be finite numbers; got (0, 0, nan)'),
                 ('options(tile=(math.nan, 0))', 'options: tile must be finite numbers; got (nan, 0)')]
        for index, (line, message) in enumerate(cases):
            with self.subTest(line):
                script = os.path.join(self.folder, f'odd{index}.py')
                with open(script, 'w') as file:
                    file.write(f'from wasd_model import *\n{line}\n')
                spec = self.model_spec(f'odd{index}', script)
                code, out, log = self.run_driver(spec, f'odd{index}')
                self.assertEqual(code, 1, log[-3000:])
                error = self.error_of(out)
                self.assertEqual((error['type'], error['message'], error['line']), ('ValueError', message, 2))
                for key in ('glb', 'blend', 'report'):
                    self.assertFalse(os.path.exists(spec[key]), key)

    def test_a_rebuild_keeps_a_glb_that_changed_since_unless_the_model_may_replace_it(self):
        spec = self.model_spec('block', os.path.join(MODELS, 'beside.py'))
        code, out, log = self.run_driver(spec, 'first')
        self.assertEqual(code, 0, log[-3000:])

        def sha256(path):
            with open(path, 'rb') as file:
                return hashlib.sha256(file.read()).hexdigest()

        with open(spec['report']) as file:
            self.assertEqual(json.load(file)['sha256'], {'glb': sha256(spec['glb']), 'blend': sha256(spec['blend'])})
        code, out, log = self.run_driver(spec, 'again')
        self.assertEqual(code, 0, log[-3000:])
        # A .glb exported over the build's, as a session that rigged the model writes it.
        with open(spec['glb'], 'ab') as file:
            file.write(b'rigged')
        exported = sha256(spec['glb'])
        code, out, log = self.run_driver(spec, 'kept')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(self.error_of(out), {
            'name': 'block', 'type': 'FileExistsError', 'file': None, 'line': None, 'code': None,
            'message': f'Kept {spec["glb"]}: it is not the .glb that the last build of this model wrote. To keep it, '
                       'give this model other glb and blend paths; to replace it, set replace to true.'})
        self.assertEqual(sha256(spec['glb']), exported)
        code, out, log = self.run_driver(dict(spec, replace=True), 'replaced')
        self.assertEqual(code, 0, log[-3000:])
        self.assertNotEqual(sha256(spec['glb']), exported)
        with open(spec['report']) as file:
            self.assertEqual(json.load(file)['sha256']['glb'], sha256(spec['glb']))

    def test_measurements_never_replace_another_json_file(self):
        spec = dict(self.model_spec('block', os.path.join(MODELS, 'beside.py')), replace=True)
        os.makedirs(os.path.dirname(spec['report']))
        with open(spec['report'], 'w') as file:
            json.dump({'height': 1.3}, file)
        code, out, log = self.run_driver(spec, 'data')
        self.assertEqual(code, 1, log[-3000:])
        error = self.error_of(out)
        self.assertEqual((error['type'], error['message']), (
            'FileExistsError', f'Kept {spec["report"]}: it is not a file of measurements that build_models wrote. Give '
                               'this model another blend path, since its measurements go beside the .blend as .json.'))
        with open(spec['report']) as file:
            self.assertEqual(json.load(file), {'height': 1.3})
        for key in ('glb', 'blend'):
            self.assertFalse(os.path.exists(spec[key]), key)

    def test_a_failing_script_leaves_only_its_error(self):
        script = os.path.join(MODELS, 'misspelled.py')
        spec = self.model_spec('cleaver', script)
        code, out, log = self.run_driver(spec, 'cleaver')
        self.assertEqual(code, 1, log[-3000:])
        self.assertEqual(os.listdir(out), ['error.json'])
        with open(os.path.join(out, 'error.json')) as file:
            error = json.load(file)
        self.assertEqual(error['name'], 'cleaver')
        self.assertEqual(error['type'], 'ValueError')
        self.assertTrue(error['message'].startswith("material: unknown kind 'leathr'. Kinds: plain, stone,"),
                        error['message'])
        self.assertEqual((error['file'], error['line']), (script, 4))
        self.assertEqual(error['code'], "blade = box('Blade', (0.2, 0.01, 0.1), at=(0, 0, 0.2), "
                                        "mat=material('leathr'))")
        for key in ('glb', 'blend', 'report'):
            self.assertFalse(os.path.exists(spec[key]), key)


if __name__ == '__main__':
    unittest.main()
