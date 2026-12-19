"""The driver of build_models: one run of this script builds one model or renders the sheet of a batch.

It runs inside Blender through a script run and gets one argument after ``--``: the absolute path of a spec JSON.
A model spec is ``{"mode": "model", "name", "script", "args", "glb", "blend", "report", "replace", "picture":
{"edge"}}``: the driver starts from an empty factory scene, runs the script as ``__main__`` in its folder, which also
comes first on ``sys.path``, with ``sys.argv`` set to the script, ``--``, and ``args``, then finishes the model with
``wasd_model.finish``. Unless ``replace`` is true, it keeps a ``glb`` or ``blend`` file that the report at ``report``
does not show a build wrote, as ``finish`` does, and it checks that before it runs the script too. A sheet spec is
``{"mode": "sheet", "models": [{"name", "glb", "size"?}], "png", "max_edge", "max_pixels", "columns"}``.

Results go into the folder named by ``WASD_OUTPUT_DIR``: ``report.json`` on success, and for a model ``picture.jpg``
(and the same report at the spec's ``report`` path), for a sheet ``sheet.jpg``, a copy of the sheet's PNG; or only
``error.json`` on failure, with exit code 1. A model's ``report.json`` and ``picture.jpg`` move into place together
with its ``glb``, ``blend``, and ``report`` files, all or none, after them; a sheet's ``sheet.jpg`` is written before
its PNG moves into place and its ``report.json`` after. So a ``report.json`` means that every file is in place. The
pictures in ``WASD_OUTPUT_DIR`` are JPEG files, about a seventh of a PNG's size, so that the pictures of a whole batch
and its sheet fit in one tool result. Nothing the agent needs is printed: Blender's output stays in the run's log."""

import json
import os
import runpy
import sys
import time


def _library():
    """Put the wasd_model package on sys.path: the folder named by WASD_MODEL_LIBRARY, else this file's folder."""
    for folder in (os.path.dirname(os.path.abspath(__file__)), os.environ.get('WASD_MODEL_LIBRARY')):
        if folder and os.path.isdir(folder):
            if folder in sys.path:
                sys.path.remove(folder)
            sys.path.insert(0, folder)


def _write(path, data):
    temporary = f'{path}.wasd-{os.getpid()}.part'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(temporary, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=1, allow_nan=False)
    os.replace(temporary, path)


def build(spec, out):
    """Run one model script and finish the model, whose picture and report go into ``out`` with its other files."""
    import bpy
    import wasd_model
    from wasd_model import common
    from wasd_model import report as reports
    started = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    common.reset()
    replace = spec.get('replace') is True
    paths = [path for path in (spec.get('report'), os.path.join(out, 'report.json')) if path]
    refused = reports.refusal(spec['glb'], spec.get('blend'), paths, replace, common.blend_holdings)
    if refused is not None:
        raise FileExistsError(refused)
    common.OPT['name'] = spec['name']
    common.STATE['started'] = started
    script = os.path.abspath(spec['script'])
    folder = os.path.dirname(script)
    if folder in sys.path:
        sys.path.remove(folder)
    sys.path.insert(0, folder)
    # Relative paths in the script, such as a texture folder for pbr, name files beside it, as in a run_script script.
    os.chdir(folder)
    sys.argv = [script, '--', *[str(a) for a in spec.get('args') or []]]
    try:
        runpy.run_path(script, run_name='__main__')
    except SystemExit as end:
        if end.code not in (None, 0):
            raise
    if bpy.context.object is not None and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    edge = int((spec.get('picture') or {}).get('edge', 384))
    wasd_model.finish(spec['glb'], spec.get('blend'), os.path.join(out, 'picture.jpg'), edge, paths, replace)


def sheet(spec, out):
    """Render the sheet of a batch, with its JPEG copy in ``out``, and write its report there once the PNG is in
    place."""
    from wasd_model.sheet import render_sheet
    png = spec['png']
    folder = os.path.dirname(png)
    os.makedirs(folder, exist_ok=True)
    work = f'{png}.wasd-{os.getpid()}.png'
    try:
        result = render_sheet(spec['models'], work, spec.get('max_edge', 1568), spec.get('max_pixels', 1150000),
                              spec.get('columns', 4), jpeg=os.path.join(out, 'sheet.jpg'))
        os.replace(work, png)
    finally:
        if os.path.exists(work):
            os.remove(work)
    result['png'] = png
    _write(os.path.join(out, 'report.json'), result)


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    out = os.environ.get('WASD_OUTPUT_DIR') or os.getcwd()
    os.makedirs(out, exist_ok=True)
    _library()
    from wasd_model import report as reports
    spec = {}
    try:
        if len(args) != 1:
            raise ValueError(f'wasd_build_model.py takes one argument, the path of a spec JSON; got {len(args)}')
        with open(args[0], encoding='utf-8') as f:
            spec = json.load(f)
        if spec.get('mode') == 'model':
            build(spec, out)
        elif spec.get('mode') == 'sheet':
            sheet(spec, out)
        else:
            raise ValueError(f"the spec's mode is 'model' or 'sheet'; got {spec.get('mode')!r}")
    except BaseException as error:  # noqa: BLE001 - every failure becomes error.json and exit code 1.
        import traceback
        traceback.print_exc()
        script = spec.get('script') if isinstance(spec, dict) else None
        record = reports.error_record(spec.get('name') if isinstance(spec, dict) else None, error, script or '<none>')
        # A folder that a script made at one of these names stays, so that error.json is still written.
        for leftover in ('report.json', 'picture.jpg', 'sheet.jpg'):
            path = os.path.join(out, leftover)
            if os.path.isfile(path):
                os.remove(path)
        _write(os.path.join(out, 'error.json'), record)
        sys.exit(1)


if __name__ == '__main__':
    main()
