// Stand-in for py/wasd_build_model.py in tests: the launch runs it under Node in place of Blender. It reads the spec
// JSON that its first argument after `--` names. A model's script is a JSON plan: `sleepMs` to wait, `error` to write
// as error.json's message with exit code 1, `report` fields over the stand-in's own report, and `exit`, the exit code,
// 0 by default. A built model gets its .glb, .blend, and .json files at the spec's paths, and report.json and
// picture.jpg, whose bytes are a JPEG header and the model's name, in the folder that WASD_OUTPUT_DIR names. A sheet
// writes its PNG at the spec's path, report.json, and sheet.jpg. With FAKE_BUILD_LOG set, the stand-in appends
// `start <name> <time> <process id>` and `end <name> <time>` lines to that file, with `sheet` as a sheet's name.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const args = process.argv.includes('--') ? process.argv.slice(process.argv.indexOf('--') + 1) : []
const spec = JSON.parse(readFileSync(args[0] ?? '', 'utf8'))
const output = process.env.WASD_OUTPUT_DIR ?? ''
const log = process.env.FAKE_BUILD_LOG
const name = spec.mode === 'model' ? spec.name : 'sheet'
const plan = spec.mode === 'model' ? JSON.parse(readFileSync(spec.script, 'utf8')) : {}
const jpeg = text => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(text)])
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

if (log !== undefined) appendFileSync(log, `start ${name} ${String(Date.now())} ${String(process.pid)}\n`)
setTimeout(() => {
  if (log !== undefined) appendFileSync(log, `end ${name} ${String(Date.now())}\n`)
  if (spec.mode === 'sheet') {
    write(spec.png, 'png')
    write(join(output, 'sheet.jpg'), jpeg('sheet'))
    const models = spec.models.map(model => model.name)
    write(join(output, 'report.json'), JSON.stringify({ png: spec.png, width: 1500, height: 750, columns: spec.columns, models }))
  } else if (plan.error !== undefined) {
    write(join(output, 'error.json'), JSON.stringify({ name, type: 'ValueError', message: plan.error, file: spec.script, line: 1, code: null }))
    process.exit(1)
  } else {
    const report = {
      name, seconds: 1, blender: '5.2.3', size: [1, 1, 1], lowest: 0, triangles: 12, glb_bytes: 3, textures: [],
      materials: [{ name, kind: 'atlas' }], colors: [], parts: [], empties: [], collisions: [], tile: null, animations: [], notes: [],
      ...plan.report,
    }
    write(spec.glb, 'glb')
    write(spec.blend, 'blend')
    write(spec.report, JSON.stringify(report))
    write(join(output, 'picture.jpg'), jpeg(name))
    write(join(output, 'report.json'), JSON.stringify(report))
  }
  process.exit(plan.exit ?? 0)
}, plan.sleepMs ?? 0)
